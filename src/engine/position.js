// Board representation, FEN parsing/validation, make/unmake and attack detection.
//
// Board: 0x88 layout in an Int8Array(128). Square = rank*16 + file (a1 = 0, h8 = 119).
// Pieces: +1..+6 for white (P N B R Q K), -1..-6 for black. 0 = empty.
// Moves are packed ints: from | to<<7 | promo<<14 | flag<<17.

export const WHITE = 1, BLACK = -1;
export const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const FILES = 'abcdefgh';
export const PIECE_LETTERS = 'PNBRQK';

export const F_DOUBLE = 1, F_EP = 2, F_CASTLE_K = 3, F_CASTLE_Q = 4;
export const mkMove = (from, to, promo = 0, flag = 0) => from | (to << 7) | (promo << 14) | (flag << 17);
export const mFrom = (m) => m & 127;
export const mTo = (m) => (m >> 7) & 127;
export const mPromo = (m) => (m >> 14) & 7;
export const mFlag = (m) => (m >> 17) & 7;

export const sqName = (sq) => FILES[sq & 7] + ((sq >> 4) + 1);
export const sqFromName = (s) => (s.charCodeAt(1) - 49) * 16 + FILES.indexOf(s[0]);

export const KNIGHT_OFFSETS = [33, 31, 18, 14, -33, -31, -18, -14];
export const KING_OFFSETS = [1, -1, 16, -16, 17, 15, -17, -15];
export const BISHOP_OFFSETS = [17, 15, -17, -15];
export const ROOK_OFFSETS = [16, -16, 1, -1];

export class FenError extends Error {}

const PIECE_BY_CHAR = { p: 1, n: 2, b: 3, r: 4, q: 5, k: 6 };

// ---- Zobrist hashing: 64-bit key kept as two int32 halves (lo/hi), updated incrementally ----
let _seed = 0x2545f491;
const rnd = () => { _seed ^= _seed << 13; _seed ^= _seed >>> 17; _seed ^= _seed << 5; return _seed | 0; };
const table = (n) => Int32Array.from({ length: n }, rnd);
const PZ_LO = table(13 * 128), PZ_HI = table(13 * 128); // index (piece + 6) * 128 + square
const CZ_LO = table(16), CZ_HI = table(16);             // castling rights
const EZ_LO = table(8), EZ_HI = table(8);               // en passant file
const SIDE_LO = rnd(), SIDE_HI = rnd();                 // black to move

/** Recompute the hash from scratch (used when parsing a FEN, and by tests to verify the incremental one). */
export function computeHash(pos) {
  let lo = 0, hi = 0;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = pos.board[sq];
    if (p) { const k = (p + 6) * 128 + sq; lo ^= PZ_LO[k]; hi ^= PZ_HI[k]; }
  }
  lo ^= CZ_LO[pos.castling]; hi ^= CZ_HI[pos.castling];
  if (pos.ep >= 0) { lo ^= EZ_LO[pos.ep & 7]; hi ^= EZ_HI[pos.ep & 7]; }
  if (pos.side === -1) { lo ^= SIDE_LO; hi ^= SIDE_HI; }
  return { lo, hi };
}

/** Is `sq` attacked by any piece of colour `by` (+1 white / -1 black)? */
export function isAttacked(board, sq, by) {
  const pawnOffsets = by === 1 ? [-15, -17] : [15, 17];
  for (const d of pawnOffsets) {
    const s = sq + d;
    if (!(s & 0x88) && board[s] === by * PAWN) return true;
  }
  for (const d of KNIGHT_OFFSETS) {
    const s = sq + d;
    if (!(s & 0x88) && board[s] === by * KNIGHT) return true;
  }
  for (const d of KING_OFFSETS) {
    const s = sq + d;
    if (!(s & 0x88) && board[s] === by * KING) return true;
  }
  for (const d of BISHOP_OFFSETS) {
    for (let s = sq + d; !(s & 0x88); s += d) {
      const p = board[s];
      if (p) { if (p === by * BISHOP || p === by * QUEEN) return true; break; }
    }
  }
  for (const d of ROOK_OFFSETS) {
    for (let s = sq + d; !(s & 0x88); s += d) {
      const p = board[s];
      if (p) { if (p === by * ROOK || p === by * QUEEN) return true; break; }
    }
  }
  return false;
}

export const inCheck = (pos) => isAttacked(pos.board, pos.king[pos.side === 1 ? 0 : 1], -pos.side);

// Castling rights are bits: 1 = K, 2 = Q, 4 = k, 8 = q. Moving from/to these squares clears rights.
const CASTLE_MASK = new Int8Array(128).fill(15);
CASTLE_MASK[0] = 13; CASTLE_MASK[4] = 12; CASTLE_MASK[7] = 14;
CASTLE_MASK[112] = 7; CASTLE_MASK[116] = 3; CASTLE_MASK[119] = 11;

export function makeMove(pos, m) {
  const b = pos.board, us = pos.side;
  const from = mFrom(m), to = mTo(m), promo = mPromo(m), flag = mFlag(m);
  const piece = b[from];
  let captured = b[to], capSq = to;
  if (flag === F_EP) {
    capSq = to - 16 * us;
    captured = b[capSq];
    b[capSq] = 0;
  }
  pos.hist.push(captured, pos.castling, pos.ep, pos.halfmove, pos.hashLo, pos.hashHi);
  const placed = promo ? us * promo : piece;
  const kFrom = (piece + 6) * 128 + from, kTo = (placed + 6) * 128 + to;
  let lo = pos.hashLo ^ SIDE_LO ^ PZ_LO[kFrom] ^ PZ_LO[kTo];
  let hi = pos.hashHi ^ SIDE_HI ^ PZ_HI[kFrom] ^ PZ_HI[kTo];
  if (captured) { const k = (captured + 6) * 128 + capSq; lo ^= PZ_LO[k]; hi ^= PZ_HI[k]; }
  b[to] = placed;
  b[from] = 0;
  if (Math.abs(piece) === KING) {
    pos.king[us === 1 ? 0 : 1] = to;
    if (flag === F_CASTLE_K || flag === F_CASTLE_Q) {
      const rookFrom = flag === F_CASTLE_K ? to + 1 : to - 2, rookTo = flag === F_CASTLE_K ? to - 1 : to + 1;
      const rook = ROOK * us;
      b[rookTo] = rook; b[rookFrom] = 0;
      const k1 = (rook + 6) * 128 + rookFrom, k2 = (rook + 6) * 128 + rookTo;
      lo ^= PZ_LO[k1] ^ PZ_LO[k2]; hi ^= PZ_HI[k1] ^ PZ_HI[k2];
    }
  }
  const oldC = pos.castling, newC = oldC & CASTLE_MASK[from] & CASTLE_MASK[to];
  pos.castling = newC;
  lo ^= CZ_LO[oldC] ^ CZ_LO[newC]; hi ^= CZ_HI[oldC] ^ CZ_HI[newC];
  if (pos.ep >= 0) { lo ^= EZ_LO[pos.ep & 7]; hi ^= EZ_HI[pos.ep & 7]; }
  pos.ep = flag === F_DOUBLE ? (from + to) >> 1 : -1;
  if (pos.ep >= 0) { lo ^= EZ_LO[pos.ep & 7]; hi ^= EZ_HI[pos.ep & 7]; }
  pos.halfmove = (Math.abs(piece) === PAWN || captured) ? 0 : pos.halfmove + 1;
  if (us === -1) pos.fullmove++;
  pos.side = -us;
  pos.hashLo = lo; pos.hashHi = hi;
}

export function unmakeMove(pos, m) {
  const b = pos.board, us = -pos.side;
  const from = mFrom(m), to = mTo(m), promo = mPromo(m), flag = mFlag(m);
  const h = pos.hist;
  pos.hashHi = h.pop(); pos.hashLo = h.pop();
  pos.halfmove = h.pop(); pos.ep = h.pop(); pos.castling = h.pop();
  const captured = h.pop();
  pos.side = us;
  if (us === -1) pos.fullmove--;
  const piece = promo ? us * PAWN : b[to];
  b[from] = piece;
  if (flag === F_EP) { b[to] = 0; b[to - 16 * us] = captured; }
  else b[to] = captured;
  if (Math.abs(piece) === KING) {
    pos.king[us === 1 ? 0 : 1] = from;
    if (flag === F_CASTLE_K) { b[to + 1] = b[to - 1]; b[to - 1] = 0; }
    else if (flag === F_CASTLE_Q) { b[to - 2] = b[to + 1]; b[to + 1] = 0; }
  }
}

/** Parse and validate a 6-field FEN. Throws FenError with a readable message. */
export function parseFen(fen) {
  if (typeof fen !== 'string' || fen.trim() === '') throw new FenError('FEN is empty');
  const parts = fen.trim().split(/\s+/);
  if (parts.length !== 6) throw new FenError(`FEN needs 6 fields, found ${parts.length}`);
  const [placement, stm, castle, ep, half, full] = parts;

  const rows = placement.split('/');
  if (rows.length !== 8) throw new FenError(`Piece placement needs 8 ranks, found ${rows.length}`);
  const board = new Int8Array(128);
  const kings = [[], []];
  const pawns = [0, 0], pieces = [0, 0];
  rows.forEach((row, i) => {
    const rank = 7 - i;
    let file = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') { file += +ch; continue; }
      const t = PIECE_BY_CHAR[ch.toLowerCase()];
      if (!t) throw new FenError(`Invalid character '${ch}' in rank ${rank + 1}`);
      if (file < 8) {
        const color = ch === ch.toUpperCase() ? 1 : -1, ci = color === 1 ? 0 : 1;
        const sq = rank * 16 + file;
        board[sq] = color * t;
        pieces[ci]++;
        if (t === PAWN) { pawns[ci]++; if (rank === 0 || rank === 7) throw new FenError('Pawn on rank 1 or 8'); }
        if (t === KING) kings[ci].push(sq);
      }
      file++;
    }
    if (file !== 8) throw new FenError(`Invalid rank ${rank + 1}: ${file} squares`);
  });

  for (const [ci, name] of [[0, 'white'], [1, 'black']]) {
    if (kings[ci].length === 0) throw new FenError(`Missing ${name} king`);
    if (kings[ci].length > 1) throw new FenError(`More than one ${name} king`);
    if (pawns[ci] > 8) throw new FenError(`Too many ${name} pawns`);
    if (pieces[ci] > 16) throw new FenError(`Too many ${name} pieces`);
  }
  const king = [kings[0][0], kings[1][0]];

  if (stm !== 'w' && stm !== 'b') throw new FenError(`Side to move must be 'w' or 'b', got '${stm}'`);
  const side = stm === 'w' ? 1 : -1;

  if (!/^(-|K?Q?k?q?)$/.test(castle)) throw new FenError(`Invalid castling field '${castle}'`);
  let castling = 0;
  if (castle !== '-') {
    const need = { K: [4, 6, 7, 4], Q: [4, 6, 0, 4], k: [116, -6, 119, -4], q: [116, -6, 112, -4] };
    for (const [c, bit] of [['K', 1], ['Q', 2], ['k', 4], ['q', 8]]) {
      if (!castle.includes(c)) continue;
      const [ks, kp, rs, rp] = need[c];
      if (board[ks] !== kp || board[rs] !== rp) {
        throw new FenError(`Castling right '${c}' is set but the king/rook are not on their home squares`);
      }
      castling |= bit;
    }
  }

  let epSq = -1;
  if (ep !== '-') {
    if (!/^[a-h][36]$/.test(ep)) throw new FenError(`Invalid en passant square '${ep}'`);
    epSq = sqFromName(ep);
    const wrongRank = side === 1 ? ep[1] !== '6' : ep[1] !== '3';
    const pawnSq = epSq - 16 * side;
    if (wrongRank || board[pawnSq] !== -side * PAWN || board[epSq] !== 0 || board[epSq + 16 * side] !== 0) {
      throw new FenError(`Invalid en passant square '${ep}' for this position`);
    }
  }

  if (!/^\d+$/.test(half)) throw new FenError(`Invalid halfmove clock '${half}'`);
  if (!/^\d+$/.test(full) || +full < 1) throw new FenError(`Invalid fullmove number '${full}'`);

  if (Math.max(Math.abs((king[0] >> 4) - (king[1] >> 4)), Math.abs((king[0] & 7) - (king[1] & 7))) <= 1) {
    throw new FenError('Kings are adjacent');
  }
  const idle = -side; // the side that is NOT to move must not be in check
  if (isAttacked(board, king[idle === 1 ? 0 : 1], side)) {
    throw new FenError('The side not to move is in check (illegal position)');
  }

  const pos = { board, side, castling, ep: epSq, halfmove: +half, fullmove: +full, king, hist: [], hashLo: 0, hashHi: 0 };
  const h = computeHash(pos);
  pos.hashLo = h.lo; pos.hashHi = h.hi;
  return pos;
}

export function toFen(pos) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let s = '', empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = pos.board[r * 16 + f];
      if (!p) { empty++; continue; }
      if (empty) { s += empty; empty = 0; }
      const c = PIECE_LETTERS[Math.abs(p) - 1];
      s += p > 0 ? c : c.toLowerCase();
    }
    if (empty) s += empty;
    rows.push(s);
  }
  const cs = (pos.castling & 1 ? 'K' : '') + (pos.castling & 2 ? 'Q' : '') + (pos.castling & 4 ? 'k' : '') + (pos.castling & 8 ? 'q' : '');
  return `${rows.join('/')} ${pos.side === 1 ? 'w' : 'b'} ${cs || '-'} ${pos.ep >= 0 ? sqName(pos.ep) : '-'} ${pos.halfmove} ${pos.fullmove}`;
}
