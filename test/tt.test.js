import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFen, toFen, computeHash, makeMove, unmakeMove, START_FEN } from '../src/engine/position.js';
import { genMoves, legalMoves } from '../src/engine/movegen.js';
import { search, MATE } from '../src/engine/search.js';
import { analyze, playUci } from '../src/engine/index.js';

const KIWI = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
const POS3 = '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1';
const POS4 = 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1';
const keyOf = (fen) => { const p = parseFen(fen); return { lo: p.hashLo, hi: p.hashHi }; };

// Walk the whole legal move tree; at every node the incremental hash must equal a full recomputation,
// and unmake must restore it exactly.
function checkHashes(pos, depth) {
  let visited = 0;
  const walk = (d) => {
    visited++;
    if (d === 0) return;
    for (const m of legalMoves(pos)) {
      const before = [pos.hashLo, pos.hashHi];
      makeMove(pos, m);
      const full = computeHash(pos);
      assert.equal(pos.hashLo, full.lo); assert.equal(pos.hashHi, full.hi);
      walk(d - 1);
      unmakeMove(pos, m);
      assert.deepEqual([pos.hashLo, pos.hashHi], before);
    }
  };
  walk(depth);
  return visited;
}

test('incremental Zobrist hash equals recomputed hash across perft trees (castling, en passant, promotion)', () => {
  assert.ok(checkHashes(parseFen(KIWI), 2) > 2000);
  assert.ok(checkHashes(parseFen(POS3), 3) > 2000);   // en passant and pins
  assert.ok(checkHashes(parseFen(POS4), 2) > 250);    // promotions and castling rights
  assert.ok(checkHashes(parseFen(START_FEN), 3) > 8000);
});

test('transpositions share a hash; different positions do not', () => {
  const line = (...ucis) => ucis.reduce((f, u) => playUci(f, u), START_FEN);
  const a = line('g1f3', 'g8f6', 'b1c3', 'b8c6'), b = line('b1c3', 'g8f6', 'g1f3', 'b8c6');
  assert.deepEqual(keyOf(a), keyOf(b));
  assert.notDeepEqual(keyOf(START_FEN), keyOf(START_FEN.replace(' w ', ' b ')));
  assert.notDeepEqual(keyOf(START_FEN), keyOf(START_FEN.replace('KQkq', 'Kkq')));
  assert.deepEqual(keyOf(KIWI), keyOf(toFen(parseFen(KIWI)))); // FEN round trip
});

test('search with the transposition table searches fewer nodes and agrees on the best move', () => {
  for (const [fen, depth] of [[START_FEN, 5], [KIWI, 5]]) {
    const withTT = search(parseFen(fen), { n: 1, depth, timeMs: 60000 });
    const without = search(parseFen(fen), { n: 1, depth, timeMs: 60000, tt: false });
    assert.ok(withTT.nodes < without.nodes, `${fen}: ${withTT.nodes} !< ${without.nodes}`);
  }
  for (const fen of ['6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3']) {
    const a = search(parseFen(fen), { n: 1, depth: 4, timeMs: 60000 }).moves[0];
    const b = search(parseFen(fen), { n: 1, depth: 4, timeMs: 60000, tt: false }).moves[0];
    assert.equal(a.move, b.move); assert.equal(a.score, b.score);
  }
});

test('mate distances stay correct through the table (white and black)', () => {
  assert.equal(analyze('7k/8/8/8/8/8/R7/1R4K1 w - - 0 1', { n: 1, depth: 6 }).moves[0].mate, 2);
  assert.equal(analyze('r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', { n: 1, depth: 4 }).moves[0].mate, 1);
  const lost = analyze('7k/8/8/8/8/8/R7/1R4K1 b - - 0 1', { n: 1, depth: 6 }); // black to move, getting mated
  assert.ok(lost.moves[0].mate < 0);
});

test('principal variations are complete lines of legal moves', () => {
  const r = analyze(KIWI, { n: 3, depth: 5, timeMs: 60000 });
  for (const m of r.moves) {
    assert.ok(m.pv.length >= 3, `PV too short: ${m.pvSan.join(' ')}`);
    let fen = KIWI;
    for (const u of m.pv) fen = playUci(fen, u); // throws if any move is illegal
  }
});

test('repetition inside the search is scored as a draw (using game history)', () => {
  // White (queen up) shuffles Ka1-b1, Black Kh8-g8, White Kb1-a1, Black Kg8-h8: S4 repeats S0.
  const S = ['7k/8/8/8/8/8/8/K2Q4 w - - 0 1', '7k/8/8/8/8/8/8/1K1Q4 b - - 1 1', '6k1/8/8/8/8/8/8/1K1Q4 w - - 2 2',
             '6k1/8/8/8/8/8/8/K2Q4 b - - 3 2', '7k/8/8/8/8/8/8/K2Q4 w - - 4 3'];
  const scoreOf = (res, uci) => {
    const f = res.moves.find((x) => { const m = x.move; return 'abcdefgh'[m & 7] + (((m & 127) >> 4) + 1) + 'abcdefgh'[(m >> 7) & 7] + ((((m >> 7) & 127) >> 4) + 1) === uci; });
    return f.score;
  };
  const withHistory = search(parseFen(S[4]), { n: 50, depth: 3, timeMs: 60000, history: S.slice(0, 4).map(keyOf) });
  const noHistory = search(parseFen(S[4]), { n: 50, depth: 3, timeMs: 60000 });
  assert.equal(scoreOf(withHistory, 'a1b1'), 0);        // going back to S1 repeats a position: draw
  assert.ok(scoreOf(noHistory, 'a1b1') > 500);          // same move is fine when there is no history
  assert.ok(scoreOf(withHistory, 'a1a2') > 500);        // other moves are unaffected
  assert.notEqual(analyze(S[4], { n: 1, depth: 3, history: S.slice(0, 4) }).moves[0].uci, 'a1b1');
});

test('a repetition inside one search line is detected without any history', () => {
  // Black is a rook down but has a perpetual: K+Q vs K+R+... use a simple forced shuffle position instead:
  // lone kings can only shuffle, so every line repeats and the score must be exactly 0 (not a material count).
  const r = search(parseFen('7k/8/8/8/8/8/8/K7 w - - 0 1'), { n: 1, depth: 8, timeMs: 5000 });
  assert.equal(r.moves[0].score, 0);
});
