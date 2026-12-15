// Game review: analyse every position of a game, grade each move by how much winning chance it lost,
// and produce an evaluation curve. Pure function, no DOM: the UI runs it in a worker.
import { parseFen, toFen, makeMove, FenError } from './position.js';
import { legalMoves } from './movegen.js';
import { moveFromUci, toSan, toUci } from './san.js';
import { analyze } from './index.js';

export const MATE_CP = 10000;
/** Winning chances in percent (0-100) for a centipawn score from one side's point of view. */
export const winPercent = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
/** Per-move accuracy (0-100) from the winning chances lost. */
export const moveAccuracy = (loss) => Math.min(100, Math.max(0, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));

// Winning-chance losses that make a move an inaccuracy / mistake / blunder.
export const THRESHOLDS = { inaccuracy: 10, mistake: 20, blunder: 30 };
export const classify = (loss, playedBest) =>
  playedBest ? 'best' : loss >= THRESHOLDS.blunder ? 'blunder' : loss >= THRESHOLDS.mistake ? 'mistake' : loss >= THRESHOLDS.inaccuracy ? 'inaccuracy' : 'good';

/** What the engine thinks of one position, from the side to move's point of view. */
function evalPosition(fen, depth, timeMs) {
  const r = analyze(fen, { n: 1, depth, timeMs });
  if (r.status === 'checkmate') return { cp: -MATE_CP, best: null, over: true };
  if (r.status !== 'ok') return { cp: 0, best: null, over: true };
  const m = r.moves[0];
  const cp = m.mate != null ? Math.sign(m.mate) * (MATE_CP - 10 * Math.abs(m.mate)) : m.scoreCp;
  return { cp, best: m.uci, bestSan: m.san, over: false };
}

/**
 * reviewGame(startFen, ['e2e4', ...], { depth, timeMs, onProgress(done, total) })
 * -> { evals[], moves[], accuracy: { w, b }, counts: { w, b } }
 *   evals[i]  : centipawns from White's point of view for the position after i moves (i = 0..N)
 *   moves[i]  : { ply, san, uci, color, cls, loss, bestUci, bestSan, cpBefore, cpAfter }
 *               cls: best | good | inaccuracy | mistake | blunder;  loss in winning-chance percent
 */
export function reviewGame(startFen, uciMoves, { depth = 4, timeMs = 500, onProgress = null } = {}) {
  const pos = parseFen(startFen);
  const fens = [toFen(pos)], sans = [];
  for (const u of uciMoves) {
    const m = moveFromUci(pos, u);   // throws on an illegal move
    sans.push(toSan(pos, m));
    makeMove(pos, m);
    fens.push(toFen(pos));
  }

  const total = fens.length;
  const ev = fens.map((fen, i) => {
    const e = evalPosition(fen, depth, timeMs);
    if (onProgress) onProgress(i + 1, total);
    return e;
  });
  const white = (i) => fens[i].split(' ')[1] === 'w';
  const evals = ev.map((e, i) => (white(i) ? e.cp : 0 - e.cp)); // `0 -` avoids -0

  const moves = [], sums = { w: [0, 0], b: [0, 0] };
  const counts = { w: { inaccuracy: 0, mistake: 0, blunder: 0 }, b: { inaccuracy: 0, mistake: 0, blunder: 0 } };
  uciMoves.forEach((uci, i) => {
    const color = white(i) ? 'w' : 'b';
    const before = ev[i], after = ev[i + 1];
    const cpBefore = before.cp, cpAfter = 0 - after.cp;        // both from the mover's point of view
    const playedBest = before.best === uci;
    const loss = playedBest ? 0 : Math.max(0, winPercent(cpBefore) - winPercent(cpAfter));
    const cls = classify(loss, playedBest);
    moves.push({ ply: i + 1, san: sans[i], uci, color, cls, loss, bestUci: before.best, bestSan: before.bestSan, cpBefore, cpAfter });
    sums[color][0] += moveAccuracy(loss); sums[color][1]++;
    if (counts[color][cls] !== undefined) counts[color][cls]++;
  });
  const avg = ([s, n]) => (n ? s / n : null);
  return { startFen, evals, moves, accuracy: { w: avg(sums.w), b: avg(sums.b) }, counts };
}
