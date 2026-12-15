import { parseFen } from '../src/engine/position.js';
import { perft } from '../src/engine/movegen.js';
export const perftOf = (fen, depth) => perft(parseFen(fen), depth);
