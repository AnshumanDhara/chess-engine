// Search: iterative deepening negamax + alpha-beta, quiescence, MVV-LVA + killer ordering,
// check extensions, and MultiPV at the root (returns the N best moves with exact scores).
import { mFrom, mTo, mPromo, mFlag, F_EP, makeMove, unmakeMove, isAttacked, inCheck } from './position.js';
import { genMoves, legalMoves } from './movegen.js';
import { evaluate } from './eval.js';

export const INF = 32000, MATE = 30000, MAX_PLY = 64;
const EMPTY = Object.freeze([]);

export function search(pos, { n = 3, depth: maxDepth = 4, timeMs = 3000 } = {}) {
  const b = pos.board;
  const deadline = Date.now() + timeMs;
  let nodes = 0, stopped = false, curDepth = 1;
  const killers = Array.from({ length: MAX_PLY + 2 }, () => [0, 0]);
  const pv = Array.from({ length: MAX_PLY + 2 }, () => EMPTY);

  // Move ordering score: captures by MVV-LVA, then promotions/killers, then quiet moves.
  const moveScore = (m, ply) => {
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
  const checkTime = () => { if (curDepth > 1 && Date.now() > deadline) stopped = true; };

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
    if (pos.halfmove >= 100) return 0; // fifty-move rule
    const checked = inCheck(pos);
    if (checked && ply < MAX_PLY - 1) depth++; // check extension
    if (depth <= 0 || ply >= MAX_PLY) return quiesce(alpha, beta, ply);

    const us = pos.side, k = us === 1 ? 0 : 1;
    const moves = genMoves(pos);
    const sc = moves.map((m) => moveScore(m, ply));
    let best = -INF, legal = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = pick(moves, sc, i);
      const quiet = b[mTo(m)] === 0 && !mPromo(m) && mFlag(m) !== F_EP;
      makeMove(pos, m);
      if (isAttacked(b, pos.king[k], -us)) { unmakeMove(pos, m); continue; }
      legal++;
      const score = -negamax(depth - 1, -beta, -alpha, ply + 1);
      unmakeMove(pos, m);
      if (stopped) return 0;
      if (score > best) {
        best = score;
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
    return best;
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
      const score = -negamax(d - 1, -INF, -alpha, 1);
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
    if (n === 1 && Math.abs(found[0].score) > MATE - MAX_PLY && MATE - Math.abs(found[0].score) <= d) break;
  }
  return { depth: completed.depth, nodes, moves: completed.moves };
}
