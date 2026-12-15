// Public API of the engine. Pure functions, no DOM/Node dependencies:
//   analyze(fen, { n, depth, timeMs }) -> { sideToMove, status, moves[], ... }
import { parseFen, toFen, inCheck, makeMove, unmakeMove, FenError, START_FEN, sqName, mFrom, mTo, mPromo } from './position.js';
import { legalMoves, perft } from './movegen.js';
import { search, MATE, MAX_PLY } from './search.js';
import { insufficientMaterial } from './eval.js';
import { toSan, toUci, moveFromUci } from './san.js';

export { START_FEN, FenError, parseFen, toFen, perft, legalMoves };

const clamp = (v, lo, hi, dflt) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : dflt);

/** { ok: true } or { ok: false, error: 'readable message' } */
export function validateFen(fen) {
  try { parseFen(fen); return { ok: true }; }
  catch (e) { if (e instanceof FenError) return { ok: false, error: e.message }; throw e; }
}

/** All legal moves for the UI (highlighting): [{ from, to, uci, san }] */
export function legalMovesFor(fen) {
  const pos = parseFen(fen);
  const legal = legalMoves(pos);
  return legal.map((m) => ({ from: sqName(mFrom(m)), to: sqName(mTo(m)), uci: toUci(m), san: toSan(pos, m, legal) }));
}

/** Play a UCI move on a FEN and return the new FEN. */
export function playUci(fen, uci) {
  const pos = parseFen(fen);
  makeMove(pos, moveFromUci(pos, uci));
  return toFen(pos);
}

/**
 * Game-level status for a position. `history` = FENs of the game so far (including `fen`) so that
 * threefold repetition can be detected; the search itself does not track repetitions.
 * -> { over: false } | { over: true, result: '1-0'|'0-1'|'1/2-1/2', reason, winner? }
 */
export function gameStatus(fen, history = []) {
  const pos = parseFen(fen);
  const white = pos.side === 1;
  if (legalMoves(pos).length === 0) {
    return inCheck(pos)
      ? { over: true, result: white ? '0-1' : '1-0', winner: white ? 'b' : 'w', reason: 'Checkmate' }
      : { over: true, result: '1/2-1/2', reason: 'Stalemate' };
  }
  if (insufficientMaterial(pos)) return { over: true, result: '1/2-1/2', reason: 'Insufficient material' };
  if (pos.halfmove >= 100) return { over: true, result: '1/2-1/2', reason: 'Fifty-move rule' };
  const key = (f) => f.split(' ').slice(0, 3).join(' '); // placement, side, castling (en passant ignored)
  const k = key(fen);
  if (history.filter((f) => key(f) === k).length >= 3) return { over: true, result: '1/2-1/2', reason: 'Threefold repetition' };
  return { over: false };
}

function describeScore(score) {
  if (Math.abs(score) > MATE - MAX_PLY * 2) {
    const n = Math.ceil((MATE - Math.abs(score)) / 2);
    return { scoreCp: null, mate: score > 0 ? n : -n };
  }
  return { scoreCp: score === 0 ? 0 : score, mate: null }; // avoid -0
}

function pvToStrings(pos, line, maxPlies = 5) {
  const uci = [], san = [], played = [];
  for (const m of line.slice(0, maxPlies)) {
    uci.push(toUci(m));
    san.push(toSan(pos, m));
    makeMove(pos, m);
    played.push(m);
  }
  while (played.length) unmakeMove(pos, played.pop());
  return { uci, san };
}

/**
 * Analyse a position. Throws FenError for invalid/illegal FENs.
 * options.history = FENs of the positions played before `fen` (so repetitions are recognised).
 * Scores are centipawns from the side-to-move's perspective; `mate` is +N (side to move mates in N)
 * or -N (side to move gets mated in N).
 */
export function analyze(fen, options = {}) {
  const n = clamp(options.n, 1, 10, 3);
  const depth = clamp(options.depth, 1, 30, 4);
  const timeMs = clamp(options.timeMs, 50, 600000, 3000);
  const pos = parseFen(fen);
  const sideToMove = pos.side === 1 ? 'w' : 'b';
  const base = { sideToMove, moves: [], depth: 0, nodes: 0 };

  const legal = legalMoves(pos);
  if (legal.length === 0) return { ...base, status: inCheck(pos) ? 'checkmate' : 'stalemate' };
  if (pos.halfmove >= 100) return { ...base, status: 'draw', reason: 'Fifty-move rule (halfmove clock is 100 or more)' };
  if (insufficientMaterial(pos)) return { ...base, status: 'draw', reason: 'Insufficient material' };

  const started = Date.now();
  const history = (options.history || []).map((f) => { const h = parseFen(f); return { lo: h.hashLo, hi: h.hashHi }; });
  const res = search(pos, { n, depth, timeMs, history, tt: options.tt !== false });
  const moves = res.moves.map((r) => {
    const line = pvToStrings(pos, r.pv);
    return {
      san: line.san[0], uci: line.uci[0], ...describeScore(r.score),
      depth: res.depth, pv: line.uci, pvSan: line.san,
    };
  });
  const out = { ...base, status: 'ok', moves, depth: res.depth, nodes: res.nodes, elapsedMs: Date.now() - started };
  if (legal.length < n) out.note = `Only ${legal.length} legal move${legal.length === 1 ? '' : 's'} available.`;
  return out;
}
