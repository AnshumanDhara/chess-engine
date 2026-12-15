// Static evaluation: material + piece-square tables (+ bishop pair, tapered king table).
// Tables are the classic "simplified evaluation function", written from White's view with
// the first row = rank 8.
import { PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING } from './position.js';

export const PIECE_VALUE = [0, 100, 320, 330, 500, 900, 0];
const PHASE = [0, 0, 1, 1, 2, 4, 0];

const PST = [null,
  [ 0, 0, 0, 0, 0, 0, 0, 0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10,  5, 5,10,25,25,10, 5, 5,
    0, 0, 0,20,20, 0, 0, 0,  5,-5,-10,0, 0,-10,-5, 5,  5,10,10,-20,-20,10,10, 5,  0, 0, 0, 0, 0, 0, 0, 0],
  [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
   -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
  [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10,
   -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
  [ 0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
   -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
  [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5,
   0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
];
const KING_MG = [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
  -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20];
const KING_EG = [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30, -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30,
  -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30, -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50];

/** K v K, K+minor v K, or only same-coloured bishops: nobody can mate. */
const isDeadDraw = (heavy, minors, lightB, darkB) =>
  heavy === 0 && (minors <= 1 || minors === lightB || minors === darkB);

export function insufficientMaterial(pos) {
  let heavy = 0, minors = 0, lightB = 0, darkB = 0;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const t = Math.abs(pos.board[sq]);
    if (t === PAWN || t === ROOK || t === QUEEN) heavy++;
    else if (t === KNIGHT) minors++;
    else if (t === BISHOP) { minors++; if (((sq >> 4) + (sq & 7)) & 1) lightB++; else darkB++; }
  }
  return isDeadDraw(heavy, minors, lightB, darkB);
}

/** Score in centipawns from the point of view of the side to move. */
export function evaluate(pos) {
  const b = pos.board;
  let score = 0, kmg = 0, keg = 0, phase = 0;
  let heavy = 0, minors = 0, lightB = 0, darkB = 0, bishops = 0, bishopsB = 0;
  for (let sq = 0; sq < 128; sq++) {
    if (sq & 0x88) { sq += 7; continue; }
    const p = b[sq];
    if (!p) continue;
    const t = p > 0 ? p : -p, c = p > 0 ? 1 : -1;
    const idx = c === 1 ? (7 - (sq >> 4)) * 8 + (sq & 7) : (sq >> 4) * 8 + (sq & 7);
    if (t === KING) { kmg += c * KING_MG[idx]; keg += c * KING_EG[idx]; continue; }
    score += c * (PIECE_VALUE[t] + PST[t][idx]);
    phase += PHASE[t];
    if (t === PAWN || t === ROOK || t === QUEEN) heavy++;
    else if (t === KNIGHT) minors++;
    else {
      minors++;
      if (((sq >> 4) + (sq & 7)) & 1) lightB++; else darkB++;
      if (c === 1) bishops++; else bishopsB++;
    }
  }
  if (isDeadDraw(heavy, minors, lightB, darkB)) return 0;
  if (bishops >= 2) score += 30;
  if (bishopsB >= 2) score -= 30;
  phase = Math.min(24, phase);
  score += Math.trunc((kmg * phase + keg * (24 - phase)) / 24);
  return pos.side === 1 ? score : -score;
}
