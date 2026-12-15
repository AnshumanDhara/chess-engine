import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFen, toFen, START_FEN, FenError } from '../src/engine/position.js';
import { validateFen } from '../src/engine/index.js';

test('valid FENs round-trip', () => {
  for (const fen of [
    START_FEN,
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
    '6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 12 40',
  ]) assert.equal(toFen(parseFen(fen)), fen);
});

const bad = [
  ['empty string', '', /empty/i],
  ['wrong field count', '8/8/8/8/8/8/8/8 w', /6 fields/],
  ['missing white king', '8/8/8/8/8/8/8/k7 w - - 0 1', /Missing white king/],
  ['missing black king', '7K/8/8/8/8/8/8/8 w - - 0 1', /Missing black king/],
  ['two white kings', 'k7/8/8/8/8/8/8/KK6 w - - 0 1', /More than one white king/],
  ['rank with 9 squares', 'rnbqkbnr/ppppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', /Invalid rank 7: 9 squares/],
  ['bad character', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNX w KQkq - 0 1', /Invalid character 'X'/],
  ['pawn on back rank', 'P6k/8/8/8/8/8/8/K7 w - - 0 1', /Pawn on rank 1 or 8/],
  ['adjacent kings', '8/8/8/8/8/8/k7/K7 w - - 0 1', /adjacent/i],
  ['side not to move in check', '4k3/8/8/8/8/8/4R3/4K3 w - - 0 1', /side not to move/i],
  ['bad side to move', '4k3/8/8/8/8/8/8/4K3 x - - 0 1', /Side to move/],
  ['castling without rook', '4k3/8/8/8/8/8/8/4K3 w K - 0 1', /Castling right 'K'/],
  ['bad en passant', '4k3/8/8/8/8/8/8/4K3 w - e6 0 1', /en passant/i],
  ['bad clock', '4k3/8/8/8/8/8/8/4K3 w - - x 1', /halfmove/i],
];
for (const [name, fen, re] of bad) {
  test(`rejects: ${name}`, () => {
    assert.throws(() => parseFen(fen), (e) => e instanceof FenError && re.test(e.message));
    const v = validateFen(fen);
    assert.equal(v.ok, false);
    assert.match(v.error, re);
  });
}
