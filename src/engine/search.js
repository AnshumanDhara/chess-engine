// Search: iterative deepening negamax + alpha-beta with a transposition table, quiescence,
// repetition detection, MVV-LVA + killer + hash-move ordering, check extensions, and MultiPV at the root
// (returns the N best moves with exact scores).
import { mFrom, mTo, mPromo, mFlag, F_EP, makeMove, unmakeMove, isAttacked, inCheck } from './position.js';
import { genMoves, legalMoves } from './movegen.js';
import { evaluate } from './eval.js';

export const INF = 32000, MATE = 30000, MAX_PLY = 64;
const MATE_BOUND = MATE - 1000; // |score| above this is a mate score
const EMPTY = Object.freeze([]);
const TT_EXACT = 1, TT_LOWER = 2, TT_UPPER = 3;

/**
 * options: n (MultiPV), depth, timeMs,
 *   history: keys {lo, hi} of the positions played BEFORE the root (enables repetition detection across the game),
 *   tt: use the transposition table (default true), ttBits: log2 of table entries (default 20),
 *   softMs: don't START a new iteration after this much time (clock-based play; timeMs stays the hard limit),
 *   stopFlag: Int32Array (can be shared with another thread); the search stops once stopFlag[0] is non-zero,
 *   onDepth: called after every completed iteration with { depth, nodes, elapsedMs, moves: [{ move, score, pv }] }.
 */
export function search(pos, { n = 3, depth: maxDepth = 4, timeMs = 3000, history = [], tt: useTT = true, ttBits = 20,
                              softMs = Infinity, stopFlag = null, onDepth = null } = {}) {
  const b = pos.board;
  const startedAt = Date.now();
  const deadline = startedAt + timeMs;
  let nodes = 0, stopped = false, curDepth = 1;
  const killers = Array.from({ length: MAX_PLY + 2 }, () => [0, 0]);
  const pv = Array.from({ length: MAX_PLY + 2 }, () => EMPTY);

  // Transposition table: parallel typed arrays, indexed by the low hash bits and verified with the high 32 bits.
  const ttMask = (1 << ttBits) - 1, ttSize = useTT ? ttMask + 1 : 1;
  const ttKey = new Int32Array(ttSize), ttMove = new Int32Array(ttSize), ttScore = new Int16Array(ttSize);
  const ttDepth = new Int8Array(ttSize), ttFlag = new Uint8Array(ttSize); // flag 0 = empty

  // Keys of every position on the current line (game history, then the search path) for repetition detection.
  const stackLo = history.map((h) => h.lo), stackHi = history.map((h) => h.hi);
  if (stackLo.length && stackLo[stackLo.length - 1] === pos.hashLo && stackHi[stackHi.length - 1] === pos.hashHi) {
    stackLo.pop(); stackHi.pop(); // caller included the root position
  }
  stackLo.push(pos.hashLo); stackHi.push(pos.hashHi);
  const isRepetition = () => {
    const len = stackLo.length, limit = Math.min(pos.halfmove, len - 1); // nothing repeats across a capture/pawn move
    for (let d = 2; d <= limit; d += 2) {
      if (stackLo[len - 1 - d] === pos.hashLo && stackHi[len - 1 - d] === pos.hashHi) return true;
    }
    return false;
  };
  const enter = () => { stackLo.push(pos.hashLo); stackHi.push(pos.hashHi); };
  const leave = () => { stackLo.pop(); stackHi.pop(); };

  // Move ordering score: hash move, captures by MVV-LVA, promotions/killers, then quiet moves.
  const moveScore = (m, ply, hashMove = 0) => {
    if (m === hashMove) return 200000;
    const victim = Math.abs(b[mTo(m)]), promo = mPromo(m);
    let s = 0;
    if (victim) s = 100000 + victim * 10 - Math.abs(b[mFrom(m)]);
    else if (mFlag(m) === F_EP) s = 100009;
    else if (!promo) s = m === killers[ply][0] ? 80000 : m === killers[ply][1] ? 79000 : 0;
    if (promo) s += 90000 + promo;
    return s;
  };
  const pick = (moves, sc, i) => {
    let bi = i;
    for (let j = i + 1; j < moves.length; j++) if (sc[j] > sc[bi]) bi = j;
    if (bi !== i) {
      [moves[i], moves[bi]] = [moves[bi], moves[i]];
      [sc[i], sc[bi]] = [sc[bi], sc[i]];
    }
    return moves[i];
  };
  const checkTime = () => {
    if (curDepth > 1 && (Date.now() > deadline || (stopFlag !== null && Atomics.load(stopFlag, 0) !== 0))) stopped = true;
  };

  function quiesce(alpha, beta, ply) {
    if ((++nodes & 2047) === 0) checkTime();
    if (stopped) return 0;
    const stand = evaluate(pos);
    if (ply >= MAX_PLY || stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    const us = pos.side, k = us === 1 ? 0 : 1;
    const moves = genMoves(pos, true);
    const sc = moves.map((m) => moveScore(m, ply));
    for (let i = 0; i < moves.length; i++) {
      const m = pick(moves, sc, i);
      makeMove(pos, m);
      if (isAttacked(b, pos.king[k], -us)) { unmakeMove(pos, m); continue; }
      const score = -quiesce(-beta, -alpha, ply + 1);
      unmakeMove(pos, m);
      if (stopped) return 0;
      if (score >= beta) return score;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  function negamax(depth, alpha, beta, ply) {
    pv[ply] = EMPTY;
    if ((++nodes & 2047) === 0) checkTime();
    if (stopped) return 0;
    if (pos.halfmove >= 100 || isRepetition()) return 0; // fifty-move rule / repetition = draw
    const checked = inCheck(pos);
    if (checked && ply < MAX_PLY - 1) depth++; // check extension
    if (depth <= 0 || ply >= MAX_PLY) return quiesce(alpha, beta, ply);

    // Transposition table probe
    const alphaOrig = alpha;
    let hashMove = 0;
    if (useTT) {
      const i = pos.hashLo & ttMask;
      if (ttFlag[i] !== 0 && ttKey[i] === pos.hashHi) {
        hashMove = ttMove[i];
        if (ttDepth[i] >= depth) {
          let s = ttScore[i];
          if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply; // mate scores are stored node-relative
          const f = ttFlag[i];
          if (f === TT_EXACT || (f === TT_LOWER && s >= beta) || (f === TT_UPPER && s <= alpha)) return s;
        }
      }
    }

    const us = pos.side, k = us === 1 ? 0 : 1;
    const moves = genMoves(pos);
    const sc = moves.map((m) => moveScore(m, ply, hashMove));
    let best = -INF, bestMove = 0, legal = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = pick(moves, sc, i);
      const quiet = b[mTo(m)] === 0 && !mPromo(m) && mFlag(m) !== F_EP;
      makeMove(pos, m);
      if (isAttacked(b, pos.king[k], -us)) { unmakeMove(pos, m); continue; }
      legal++;
      enter();
      const score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      leave();
      unmakeMove(pos, m);
      if (stopped) return 0;
      if (score > best) {
        best = score; bestMove = m;
        if (score > alpha) {
          alpha = score;
          pv[ply] = [m].concat(pv[ply + 1]);
          if (score >= beta) {
            if (quiet && killers[ply][0] !== m) { killers[ply][1] = killers[ply][0]; killers[ply][0] = m; }
            break;
          }
        }
      }
    }
    if (legal === 0) return checked ? -MATE + ply : 0; // checkmate : stalemate

    if (useTT) {
      const i = pos.hashLo & ttMask;
      if (ttFlag[i] === 0 || ttKey[i] !== pos.hashHi || depth >= ttDepth[i]) {
        let s = best;
        if (s > MATE_BOUND) s += ply; else if (s < -MATE_BOUND) s -= ply;
        const flag = best <= alphaOrig ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
        ttKey[i] = pos.hashHi; ttScore[i] = s; ttDepth[i] = depth; ttFlag[i] = flag;
        ttMove[i] = flag === TT_UPPER ? 0 : bestMove;
      }
    }
    return best;
  }

  // A TT hit can cut a line short, so complete the displayed PV by following the table's best moves.
  function extendPv(line, minLen = 6) {
    if (!useTT || line.length >= minLen) return line;
    const out = line.slice(), played = [];
    for (const m of line) { makeMove(pos, m); played.push(m); }
    const seen = new Set();
    while (out.length < 8) {
      const i = pos.hashLo & ttMask, key = pos.hashLo + ':' + pos.hashHi;
      if (ttFlag[i] === 0 || ttKey[i] !== pos.hashHi || ttFlag[i] === TT_UPPER || !ttMove[i] || seen.has(key)) break;
      seen.add(key);
      const m = ttMove[i];
      if (!legalMoves(pos).includes(m)) break;
      makeMove(pos, m); played.push(m); out.push(m);
    }
    while (played.length) unmakeMove(pos, played.pop());
    return out;
  }

  // ---- Root: iterative deepening with MultiPV ----
  const rootMoves = legalMoves(pos);
  const rootScore = new Map();
  rootMoves.forEach((m) => rootScore.set(m, moveScore(m, 0)));
  rootMoves.sort((x, y) => rootScore.get(y) - rootScore.get(x));

  let completed = null;
  for (let d = 1; d <= maxDepth; d++) {
    curDepth = d;
    const found = []; // sorted by score, best first
    for (const m of rootMoves) {
      const alpha = found.length < n ? -INF : found[n - 1].score;
      makeMove(pos, m);
      enter();
      const score = -negamax(d - 1, -INF, -alpha, 1) || 0; // `|| 0` turns -0 into 0
      leave();
      const line = [m].concat(pv[1]);
      unmakeMove(pos, m);
      if (stopped) break;
      rootScore.set(m, score);
      if (found.length < n || score > alpha) {
        let i = found.length;
        while (i > 0 && found[i - 1].score < score) i--;
        found.splice(i, 0, { move: m, score, pv: line });
        if (found.length > n) found.pop();
      }
    }
    if (stopped) break; // discard the unfinished iteration, keep the last completed one
    completed = { depth: d, moves: found };
    rootMoves.sort((x, y) => rootScore.get(y) - rootScore.get(x));
    if (onDepth) onDepth({ depth: d, nodes, elapsedMs: Date.now() - startedAt, moves: found.map((r) => ({ move: r.move, score: r.score, pv: extendPv(r.pv) })) });
    if (Date.now() - startedAt > softMs || (stopFlag !== null && Atomics.load(stopFlag, 0) !== 0)) break;
    if (n === 1 && Math.abs(found[0].score) > MATE - MAX_PLY && MATE - Math.abs(found[0].score) <= d) break;
  }
  for (const r of completed.moves) r.pv = extendPv(r.pv);
  return { depth: completed.depth, nodes, moves: completed.moves };
}
