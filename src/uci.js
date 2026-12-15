#!/usr/bin/env node
// UCI front-end: `node src/uci.js` speaks the Universal Chess Interface on stdin/stdout, so the engine can
// play in Cute Chess / Arena / lichess-bot etc. Searches run in a worker thread so `stop` is always heard.
import readline from 'node:readline';
import { Worker } from 'node:worker_threads';
import { START_FEN, parseFen, toFen, makeMove, unmakeMove } from './engine/position.js';
import { perft, legalMoves } from './engine/movegen.js';
import { moveFromUci, toUci } from './engine/san.js';
import { MATE, MAX_PLY } from './engine/search.js';

const NAME = 'ChessEvaluator 1.0', AUTHOR = 'Chess Position Evaluator project';
const out = (line) => process.stdout.write(line + '\n');

const stopBuffer = new SharedArrayBuffer(4);
const stopFlag = new Int32Array(stopBuffer);
const worker = new Worker(new URL('./uci-worker.js', import.meta.url), { workerData: { stopBuffer } });

let pos = parseFen(START_FEN);
let history = [];                       // [lo, hi] hash keys of the positions before `pos`
let options = { multiPv: 1, hashMb: 16 };
let search = null;                      // { infinite, stopRequested, root, startedAt } while thinking

const ttBitsFor = (mb) => Math.max(10, Math.min(24, Math.floor(Math.log2((mb * 1024 * 1024) / 12))));

function formatScore(score) {
  if (Math.abs(score) > MATE - MAX_PLY * 2) {
    const n = Math.ceil((MATE - Math.abs(score)) / 2);
    return `mate ${score > 0 ? n : -n}`;
  }
  return `cp ${score}`;
}

function handlePosition(tokens) {
  let i = 1;
  let p;
  if (tokens[i] === 'startpos') { p = parseFen(START_FEN); i++; }
  else if (tokens[i] === 'fen') { p = parseFen(tokens.slice(i + 1, i + 7).join(' ')); i += 7; }
  else return;
  const keys = [];
  if (tokens[i] === 'moves') {
    for (const u of tokens.slice(i + 1)) {
      keys.push([p.hashLo, p.hashHi]);
      makeMove(p, moveFromUci(p, u));
    }
  }
  pos = p; history = keys;
}

function handleGo(tokens) {
  if (search) return;
  const t = {};
  const num = new Set(['depth', 'movetime', 'wtime', 'btime', 'winc', 'binc', 'movestogo', 'nodes', 'mate']);
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i] === 'perft') { t.perft = +tokens[++i]; }
    else if (tokens[i] === 'infinite' || tokens[i] === 'ponder') t.infinite = true;
    else if (num.has(tokens[i])) t[tokens[i]] = +tokens[++i];
  }
  if (t.perft !== undefined) {
    let total = 0;
    for (const m of legalMoves(pos)) {
      makeMove(pos, m);
      const c = t.perft <= 1 ? 1 : perft(pos, t.perft - 1);
      unmakeMove(pos, m);
      total += c; out(`${toUci(m)}: ${c}`);
    }
    out(`\nNodes searched: ${total}`);
    return;
  }

  if (legalMoves(pos).length === 0) { out('bestmove 0000'); return; } // checkmate or stalemate
  const white = pos.side === 1;
  const clock = white ? t.wtime : t.btime, inc = (white ? t.winc : t.binc) || 0;
  let depth = t.depth || MAX_PLY, timeMs = 1e9, softMs = Infinity;
  if (t.movetime) timeMs = t.movetime;
  else if (clock !== undefined && !t.infinite) {
    const alloc = clock / (t.movestogo || 30) + inc * 0.75;
    softMs = Math.max(20, alloc);
    timeMs = Math.max(20, Math.min(alloc * 3, clock * 0.8));
  }
  search = { infinite: !!t.infinite, stopRequested: false, finished: null };
  worker.postMessage({
    fen: toFen(pos), history, depth, timeMs, softMs, multiPv: options.multiPv, ttBits: ttBitsFor(options.hashMb),
  });
}

function finishSearch() {
  const done = search.finished;
  out(`bestmove ${done.best}` + (done.ponder ? ` ponder ${done.ponder}` : ''));
  search = null;
}

worker.on('message', (msg) => {
  if (msg.type === 'info') {
    const nps = msg.elapsedMs > 0 ? Math.round((msg.nodes * 1000) / msg.elapsedMs) : msg.nodes;
    msg.lines.forEach((l, k) => out(
      `info depth ${msg.depth} multipv ${k + 1} score ${formatScore(l.score)} nodes ${msg.nodes} nps ${nps} time ${msg.elapsedMs} pv ${l.pv.join(' ')}`));
  } else if (msg.type === 'info-string') {
    out(`info string ${msg.text}`);
  } else if (msg.type === 'done' && search) {
    search.finished = msg;
    // after `go infinite` the GUI expects bestmove only once it has sent `stop`
    if (!search.infinite || search.stopRequested) finishSearch();
  }
});
worker.on('error', (e) => { out(`info string engine error: ${e.message}`); search = null; });

function handleSetOption(tokens) {
  const nameAt = tokens.indexOf('name'), valueAt = tokens.indexOf('value');
  const name = tokens.slice(nameAt + 1, valueAt === -1 ? undefined : valueAt).join(' ').toLowerCase();
  const value = valueAt === -1 ? '' : tokens.slice(valueAt + 1).join(' ');
  if (name === 'multipv') options.multiPv = Math.max(1, Math.min(10, parseInt(value, 10) || 1));
  else if (name === 'hash') options.hashMb = Math.max(1, Math.min(256, parseInt(value, 10) || 16));
}

function handle(line) {
  const tokens = line.trim().split(/\s+/);
  try {
    switch (tokens[0]) {
      case 'uci':
        out(`id name ${NAME}`); out(`id author ${AUTHOR}`);
        out('option name Hash type spin default 16 min 1 max 256');
        out('option name MultiPV type spin default 1 min 1 max 10');
        out('uciok'); break;
      case 'isready': out('readyok'); break;
      case 'ucinewgame': pos = parseFen(START_FEN); history = []; break;
      case 'setoption': handleSetOption(tokens); break;
      case 'position': handlePosition(tokens); break;
      case 'go': handleGo(tokens); break;
      case 'stop':
        if (search) { search.stopRequested = true; Atomics.store(stopFlag, 0, 1); if (search.finished) finishSearch(); }
        break;
      case 'quit': Atomics.store(stopFlag, 0, 1); process.exit(0); break;
      case 'd': out(toFen(pos)); break;
      default: break; // unknown commands are ignored, as the protocol requires
    }
  } catch (e) {
    out(`info string error: ${e.message}`);
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', handle);
rl.on('close', () => process.exit(0));
