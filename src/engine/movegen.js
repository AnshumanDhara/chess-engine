// Move generation. genMoves() is pseudo-legal (may leave own king in check);
// legalMoves() filters it. Castling legality (not through/into/out of check) is handled here.
import {
  PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING,
  F_DOUBLE, F_EP, F_CASTLE_K, F_CASTLE_Q,
  KNIGHT_OFFSETS, KING_OFFSETS, BISHOP_OFFSETS, ROOK_OFFSETS,
  mkMove, isAttacked, makeMove, unmakeMove,
} from './position.js';

const PROMOS = [QUEEN, ROOK, BISHOP, KNIGHT];

export function genMoves(pos, capturesOnly = false) {
  const moves = [];
  const b = pos.board, us = pos.side;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = b[sq];
    if (!p || (p > 0) !== (us > 0)) continue;
    const t = Math.abs(p);

    if (t === PAWN) {
      const dir = 16 * us, rank = sq >> 4;
      const lastStep = us === 1 ? 6 : 1, startRank = us === 1 ? 1 : 6;
      const one = sq + dir;
      if (b[one] === 0) {
        if (rank === lastStep) {
          for (const pr of PROMOS) if (!capturesOnly || pr === QUEEN) moves.push(mkMove(sq, one, pr));
        } else if (!capturesOnly) {
          moves.push(mkMove(sq, one));
          if (rank === startRank && b[one + dir] === 0) moves.push(mkMove(sq, one + dir, 0, F_DOUBLE));
        }
      }
      for (let k = -1; k <= 1; k += 2) {
        const to = sq + dir + k;
        if (to & 0x88) continue;
        const target = b[to];
        if (target !== 0 && (target > 0) !== (us > 0)) {
          if (rank === lastStep) for (const pr of PROMOS) moves.push(mkMove(sq, to, pr));
          else moves.push(mkMove(sq, to));
        } else if (target === 0 && to === pos.ep) {
          moves.push(mkMove(sq, to, 0, F_EP));
        }
      }
      continue;
    }

    if (t === KNIGHT || t === KING) {
      for (const d of (t === KNIGHT ? KNIGHT_OFFSETS : KING_OFFSETS)) {
        const to = sq + d;
        if (to & 0x88) continue;
        const target = b[to];
        if (target === 0) { if (!capturesOnly) moves.push(mkMove(sq, to)); }
        else if ((target > 0) !== (us > 0)) moves.push(mkMove(sq, to));
      }
      if (t === KING && !capturesOnly && sq === (us === 1 ? 4 : 116)) {
        const rights = us === 1 ? pos.castling & 3 : pos.castling >> 2;
        const them = -us;
        if (rights && !isAttacked(b, sq, them)) {
          if ((rights & 1) && b[sq + 1] === 0 && b[sq + 2] === 0 && b[sq + 3] === ROOK * us &&
              !isAttacked(b, sq + 1, them) && !isAttacked(b, sq + 2, them)) {
            moves.push(mkMove(sq, sq + 2, 0, F_CASTLE_K));
          }
          if ((rights & 2) && b[sq - 1] === 0 && b[sq - 2] === 0 && b[sq - 3] === 0 && b[sq - 4] === ROOK * us &&
              !isAttacked(b, sq - 1, them) && !isAttacked(b, sq - 2, them)) {
            moves.push(mkMove(sq, sq - 2, 0, F_CASTLE_Q));
          }
        }
      }
      continue;
    }

    const offsets = t === BISHOP ? BISHOP_OFFSETS : t === ROOK ? ROOK_OFFSETS : KING_OFFSETS; // queen = all 8
    for (const d of offsets) {
      for (let to = sq + d; !(to & 0x88); to += d) {
        const target = b[to];
        if (target === 0) { if (!capturesOnly) moves.push(mkMove(sq, to)); continue; }
        if ((target > 0) !== (us > 0)) moves.push(mkMove(sq, to));
        break;
      }
    }
  }
  return moves;
}

export function legalMoves(pos) {
  const out = [], us = pos.side, k = us === 1 ? 0 : 1;
  for (const m of genMoves(pos)) {
    makeMove(pos, m);
    if (!isAttacked(pos.board, pos.king[k], -us)) out.push(m);
    unmakeMove(pos, m);
  }
  return out;
}

/** Count leaf nodes of the legal move tree (for move generator verification). */
export function perft(pos, depth) {
  if (depth === 0) return 1;
  const us = pos.side, k = us === 1 ? 0 : 1;
  let nodes = 0;
  for (const m of genMoves(pos)) {
    makeMove(pos, m);
    if (!isAttacked(pos.board, pos.king[k], -us)) nodes += depth === 1 ? 1 : perft(pos, depth - 1);
    unmakeMove(pos, m);
  }
  return nodes;
}
