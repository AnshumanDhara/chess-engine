import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewGame, winPercent, moveAccuracy, classify } from '../src/engine/review.js';
import { START_FEN } from '../src/engine/position.js';

const opts = { depth: 3, timeMs: 2000 };

test('winning-chance and accuracy formulas', () => {
  assert.ok(Math.abs(winPercent(0) - 50) < 1e-9);
  assert.ok(winPercent(300) > 70 && winPercent(300) < 80);
  assert.ok(winPercent(-300) + winPercent(300) - 100 < 1e-9);
  assert.ok(winPercent(10000) > 99.9);
  assert.ok(moveAccuracy(0) > 99 && moveAccuracy(50) < 20 && moveAccuracy(1000) === 0);
  assert.equal(classify(0, true), 'best'); assert.equal(classify(5, false), 'good');
  assert.equal(classify(12, false), 'inaccuracy'); assert.equal(classify(25, false), 'mistake'); assert.equal(classify(40, false), 'blunder');
});

test('a queen thrown away for a pawn is a blunder; sound moves are not', () => {
  // 1.e4 e5 2.Qh5 Nc6 3.Qxe5+?? Nxe5
  const r = reviewGame(START_FEN, ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'h5e5', 'c6e5'], opts);
  assert.equal(r.evals.length, 7);
  assert.equal(r.moves.length, 6);
  assert.equal(r.moves[4].san, 'Qxe5+');
  assert.equal(r.moves[4].cls, 'blunder');
  assert.ok(r.moves[4].bestUci && r.moves[4].bestUci !== 'h5e5', 'suggests a better move');
  assert.ok(r.moves[4].loss > 30);
  assert.ok(r.moves[0].loss < 10, 'e4 is fine');
  assert.ok(r.evals[5] < -200 && r.evals[4] > -200, 'eval curve drops after the blunder (White POV)');
  assert.ok(r.accuracy.w < r.accuracy.b, 'White played worse');
  assert.equal(r.counts.w.blunder, 1);
});

test('walking into mate: the losing move is flagged and the final position is a White win', () => {
  // Scholar's mate: 1.e4 e5 2.Bc4 Nc6 3.Qh5 Nf6?? 4.Qxf7#
  const r = reviewGame(START_FEN, ['e2e4', 'e7e5', 'f1c4', 'b8c6', 'd1h5', 'g8f6', 'h5f7'], opts);
  assert.equal(r.moves[5].san, 'Nf6');
  assert.equal(r.moves[5].cls, 'blunder');
  assert.equal(r.moves[5].bestSan !== 'Nf6', true);
  assert.equal(r.moves[6].san, 'Qxf7#');
  assert.equal(r.moves[6].cls, 'best');
  assert.ok(r.evals[7] >= 9000, 'checkmate evaluates as a decisive White win');
  assert.ok(r.counts.b.blunder >= 1);
});

test('playing the engine\'s own best move is graded "best" with zero loss', () => {
  const r = reviewGame(START_FEN, ['e2e4'], opts);
  const again = reviewGame(START_FEN, [r.moves[0].bestUci], opts);
  assert.equal(again.moves[0].cls, 'best'); assert.equal(again.moves[0].loss, 0);
});

test('progress callback, empty game and bad input', () => {
  const seen = [];
  reviewGame(START_FEN, ['e2e4', 'e7e5'], { ...opts, onProgress: (d, t) => seen.push([d, t]) });
  assert.deepEqual(seen, [[1, 3], [2, 3], [3, 3]]);
  const empty = reviewGame(START_FEN, [], opts);
  assert.equal(empty.moves.length, 0); assert.equal(empty.evals.length, 1); assert.equal(empty.accuracy.w, null);
  assert.throws(() => reviewGame(START_FEN, ['e2e5'], opts), /Illegal/);
});

test('stalemate and draws evaluate as 0', () => {
  // ...Qf7 stalemates Black: 1.Kg6?? is not needed; start one move before: White Qf7+? use Qg6-f7 from position
  const r = reviewGame('7k/8/5KQ1/8/8/8/8/8 w - - 0 1', ['g6f7'], opts); // Qf7 = stalemate
  assert.equal(r.evals[1], 0);
  assert.ok(r.moves[0].loss > 30, 'throwing away a won game by stalemate is a blunder');
});
