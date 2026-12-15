import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { parseFen, START_FEN } from '../src/engine/position.js';
import { legalMoves } from '../src/engine/movegen.js';
import { toUci } from '../src/engine/san.js';

const UCI = new URL('../src/uci.js', import.meta.url).pathname;

// Minimal GUI stand-in: sends commands, collects the engine's output lines.
function startEngine() {
  const proc = spawn(process.execPath, [UCI], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = [], waiters = [];
  let buf = '';
  proc.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) { lines.push(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
    waiters.slice().forEach((w) => w());
  });
  const send = (l) => proc.stdin.write(l + '\n');
  const waitFor = (re, ms = 10000) => new Promise((resolve, reject) => {
    const check = () => { const hit = lines.find((l, k) => k >= waitFor.from && re.test(l)); if (hit !== undefined) { waiters.splice(waiters.indexOf(check), 1); clearTimeout(t); waitFor.from = lines.indexOf(hit) + 1; resolve(hit); } };
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${re}; got:\n${lines.slice(waitFor.from).join('\n')}`)), ms);
    waiters.push(check); check();
  });
  waitFor.from = 0;
  const since = () => lines.slice(waitFor.from);
  return { proc, send, waitFor, lines, since, quit: () => { send('quit'); return new Promise((r) => proc.on('exit', r)); } };
}

test('handshake: uci -> id/options/uciok, isready -> readyok', async () => {
  const e = startEngine();
  e.send('uci');
  await e.waitFor(/^uciok$/);
  assert.ok(e.lines.some((l) => l.startsWith('id name')));
  assert.ok(e.lines.some((l) => /^option name MultiPV type spin/.test(l)));
  e.send('isready'); await e.waitFor(/^readyok$/);
  await e.quit();
});

test('go depth from startpos + moves returns a legal bestmove with info lines', async () => {
  const e = startEngine();
  e.send('uci'); e.send('ucinewgame'); e.send('position startpos moves e2e4 e7e5 g1f3');
  e.send('go depth 4');
  const best = await e.waitFor(/^bestmove /);
  const pos = parseFen('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
  assert.ok(legalMoves(pos).map(toUci).includes(best.split(' ')[1]), best);
  assert.ok(e.lines.some((l) => /^info depth 4 multipv 1 score cp -?\d+ nodes \d+ nps \d+ time \d+ pv \S+/.test(l)));
  await e.quit();
});

test('mate in 1 is reported as "score mate 1" and played', async () => {
  const e = startEngine();
  e.send('position fen 6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'); e.send('go depth 3');
  assert.equal(await e.waitFor(/^bestmove /), 'bestmove a1a8');
  assert.ok(e.lines.some((l) => /score mate 1 /.test(l)));
  await e.quit();
});

test('go movetime respects the time limit', async () => {
  const e = startEngine();
  e.send('position startpos'); const t = Date.now(); e.send('go movetime 300');
  await e.waitFor(/^bestmove /);
  assert.ok(Date.now() - t < 1500, `took ${Date.now() - t} ms`);
  await e.quit();
});

test('go wtime/btime allocates a sensible slice of the clock', async () => {
  const e = startEngine();
  e.send('position startpos'); const t = Date.now(); e.send('go wtime 20000 btime 20000 winc 0 binc 0 movestogo 40');
  await e.waitFor(/^bestmove /);
  assert.ok(Date.now() - t < 3000, `took ${Date.now() - t} ms`);
  await e.quit();
});

test('go infinite keeps thinking until stop, then answers with bestmove', async () => {
  const e = startEngine();
  e.send('position fen r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
  e.send('go infinite');
  await e.waitFor(/^info depth 3 /);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!e.since().some((l) => l.startsWith('bestmove')), 'must not answer before stop');
  e.send('stop');
  const best = await e.waitFor(/^bestmove /, 5000);
  assert.match(best, /^bestmove [a-h][1-8][a-h][1-8]/);
  await e.quit();
});

test('stop is heard promptly even deep in a long search', async () => {
  const e = startEngine();
  e.send('position startpos'); e.send('go depth 30');
  await new Promise((r) => setTimeout(r, 500));
  const t = Date.now(); e.send('stop');
  await e.waitFor(/^bestmove /, 3000);
  assert.ok(Date.now() - t < 1500);
  await e.quit();
});

test('MultiPV option yields numbered lines', async () => {
  const e = startEngine();
  e.send('setoption name MultiPV value 3'); e.send('position startpos'); e.send('go depth 3');
  await e.waitFor(/^bestmove /);
  for (const k of [1, 2, 3]) assert.ok(e.lines.some((l) => l.startsWith(`info depth 3 multipv ${k} `)), `multipv ${k}`);
  await e.quit();
});

test('go perft matches the known node counts', async () => {
  const e = startEngine();
  e.send('position startpos'); e.send('go perft 4');
  assert.equal(await e.waitFor(/^Nodes searched: /), 'Nodes searched: 197281');
  await e.quit();
});

test('checkmated side gets bestmove 0000; bad input is survived', async () => {
  const e = startEngine();
  e.send('position fen R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1'); e.send('go depth 2');
  assert.equal(await e.waitFor(/^bestmove /), 'bestmove 0000');
  e.send('position startpos moves e2e5'); await e.waitFor(/^info string error/);   // illegal move reported, no crash
  e.send('banana'); e.send('isready'); await e.waitFor(/^readyok$/);
  await e.quit();
});

test('repetition history reaches the engine (it avoids repeating when winning)', async () => {
  const e = startEngine();
  // White is a queen up and shuffled kings; going back with Kb1 would repeat the position.
  e.send('position fen 7k/8/8/8/8/8/8/K2Q4 w - - 0 1 moves a1b1 h8g8 b1a1 g8h8');
  e.send('go depth 4');
  const best = await e.waitFor(/^bestmove /);
  assert.notEqual(best.split(' ')[1], 'a1b1');
  await e.quit();
});
