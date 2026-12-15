import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, legalMovesFor, playUci, gameStatus, START_FEN, FenError } from '../src/engine/index.js';

test('mate in 1 is ranked first and reported as mate', () => {
  const r = analyze('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { n: 3, depth: 4 });
  assert.equal(r.status, 'ok');
  assert.equal(r.moves[0].uci, 'a1a8');
  assert.equal(r.moves[0].san, 'Ra8#');
  assert.equal(r.moves[0].mate, 1);
  assert.equal(r.moves[0].scoreCp, null);
});

test('finds mate in 2 (two-rook ladder)', () => {
  const r = analyze('7k/8/8/8/8/8/R7/1R4K1 w - - 0 1', { n: 1, depth: 5 });
  assert.equal(r.moves[0].mate, 2);
});

test('takes a hanging queen', () => {
  const r = analyze('rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', { n: 1, depth: 4 });
  assert.equal(r.moves[0].uci, 'f3h4');
});

test('does not leave its queen en prise to a pawn', () => {
  const r = analyze('rnbqkbnr/pp1ppppp/8/2p5/3Q4/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1', { n: 1, depth: 4 });
  assert.ok(r.moves[0].uci.startsWith('d4'), `expected a queen move, got ${r.moves[0].san}`);
});

test('black to move: mate in 1 is negated correctly', () => {
  const r = analyze('r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', { n: 1, depth: 3 }); // Ra1# available
  assert.equal(r.moves[0].uci, 'a8a1');
  assert.equal(r.moves[0].mate, 1);
});

test('MultiPV: N distinct legal moves sorted by score', () => {
  const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
  const legal = new Set(legalMovesFor(fen).map((m) => m.uci));
  const r = analyze(fen, { n: 5, depth: 3 });
  assert.equal(r.moves.length, 5);
  assert.equal(new Set(r.moves.map((m) => m.uci)).size, 5);
  for (const m of r.moves) { assert.ok(legal.has(m.uci)); assert.ok(m.pv.length >= 1 && m.pv[0] === m.uci); }
  for (let i = 1; i < r.moves.length; i++) assert.ok(r.moves[i - 1].scoreCp >= r.moves[i].scoreCp);
});

test('checkmate and stalemate are reported instead of moves', () => {
  assert.deepEqual([analyze('R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1').status, analyze('R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1').moves.length], ['checkmate', 0]);
  assert.equal(analyze('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').status, 'stalemate');
});

test('fifty-move rule and insufficient material are draws', () => {
  assert.equal(analyze('4k3/8/8/8/8/8/4P3/4K3 w - - 100 80').status, 'draw');
  assert.equal(analyze('4k3/8/8/8/8/8/8/4KB2 w - - 0 1').status, 'draw');
});

test('fewer legal moves than N: returns what exists with a note', () => {
  const r = analyze('7k/8/8/8/8/8/5r2/4K3 w - - 0 1', { n: 10, depth: 2 }); // Ke1 has few moves
  assert.ok(r.moves.length < 10 && r.moves.length >= 1);
  assert.match(r.note, /legal move/);
});

test('respects the time limit and still returns a result', () => {
  const t = Date.now();
  const r = analyze(START_FEN, { n: 3, depth: 30, timeMs: 300 });
  assert.ok(Date.now() - t < 1500);
  assert.ok(r.depth >= 1 && r.moves.length === 3);
});

test('performance: depth 4, N=3 on a middlegame position is under 3 s', () => {
  const t = Date.now();
  analyze('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', { n: 3, depth: 4, timeMs: 60000 });
  assert.ok(Date.now() - t < 3000);
});

test('invalid FEN throws FenError', () => {
  assert.throws(() => analyze('nonsense'), FenError);
});

test('legalMovesFor / playUci helpers', () => {
  assert.equal(legalMovesFor(START_FEN).length, 20);
  assert.equal(playUci(START_FEN, 'e2e4'), 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1');
  assert.throws(() => playUci(START_FEN, 'e2e5'), /Illegal/);
});

test('SAN: disambiguation, castling, promotion, en passant', () => {
  const san = (fen, uci) => legalMovesFor(fen).find((m) => m.uci === uci).san;
  assert.equal(san('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'e1g1'), 'O-O');
  assert.equal(san('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'e1c1'), 'O-O-O');
  assert.equal(san('4k3/8/8/8/8/8/K7/R6R w - - 0 1', 'a1d1'), 'Rad1');
  assert.equal(san('8/P6k/8/8/8/8/8/K7 w - - 0 1', 'a7a8q'), 'a8=Q');
  assert.equal(san('rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3', 'e5f6'), 'exf6');
});

test('gameStatus: mate, stalemate, draws and threefold repetition', () => {
  assert.deepEqual(gameStatus('R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1'), { over: true, result: '1-0', winner: 'w', reason: 'Checkmate' });
  assert.equal(gameStatus('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').reason, 'Stalemate');
  assert.equal(gameStatus('4k3/8/8/8/8/8/8/4KB2 w - - 0 1').reason, 'Insufficient material');
  const f = '4k3/8/8/8/8/8/8/R3K3 w - - 0 1';
  assert.equal(gameStatus(f, [f, f]).over, false);
  assert.equal(gameStatus(f, [f, f, f]).reason, 'Threefold repetition');
});
