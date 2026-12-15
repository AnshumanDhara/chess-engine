// Move notation helpers: UCI (g1f3) and SAN (Nf3, exd5, O-O, e8=Q#).
import {
  PAWN, FILES, PIECE_LETTERS, F_EP, F_CASTLE_K, F_CASTLE_Q,
  mFrom, mTo, mPromo, mFlag, sqName, makeMove, unmakeMove, inCheck,
} from './position.js';
import { legalMoves } from './movegen.js';

export const toUci = (m) => sqName(mFrom(m)) + sqName(mTo(m)) + (mPromo(m) ? 'pnbrqk'[mPromo(m) - 1] : '');

export function moveFromUci(pos, uci) {
  const m = legalMoves(pos).find((x) => toUci(x) === uci);
  if (m === undefined) throw new Error(`Illegal move: ${uci}`);
  return m;
}

export function toSan(pos, m, legal = legalMoves(pos)) {
  const from = mFrom(m), to = mTo(m), promo = mPromo(m), flag = mFlag(m);
  const t = Math.abs(pos.board[from]);
  let s;
  if (flag === F_CASTLE_K) s = 'O-O';
  else if (flag === F_CASTLE_Q) s = 'O-O-O';
  else {
    const capture = pos.board[to] !== 0 || flag === F_EP;
    s = '';
    if (t === PAWN) {
      if (capture) s += FILES[from & 7];
    } else {
      s += PIECE_LETTERS[t - 1];
      const others = legal.filter((o) => o !== m && mTo(o) === to && Math.abs(pos.board[mFrom(o)]) === t);
      if (others.length) {
        const sameFile = others.some((o) => (mFrom(o) & 7) === (from & 7));
        const sameRank = others.some((o) => (mFrom(o) >> 4) === (from >> 4));
        if (!sameFile) s += FILES[from & 7];
        else if (!sameRank) s += (from >> 4) + 1;
        else s += sqName(from);
      }
    }
    if (capture) s += 'x';
    s += sqName(to);
    if (promo) s += '=' + PIECE_LETTERS[promo - 1];
  }
  makeMove(pos, m);
  if (inCheck(pos)) s += legalMoves(pos).length ? '+' : '#';
  unmakeMove(pos, m);
  return s;
}
