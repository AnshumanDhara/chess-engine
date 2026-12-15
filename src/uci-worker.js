// Search thread for the UCI engine: keeps the main thread free to read `stop` / `isready` while thinking.
import { parentPort, workerData } from 'node:worker_threads';
import { parseFen } from './engine/position.js';
import { search } from './engine/search.js';
import { toUci } from './engine/san.js';

const stopFlag = new Int32Array(workerData.stopBuffer);

parentPort.on('message', (job) => {
  Atomics.store(stopFlag, 0, 0);
  try { runJob(job); } catch (e) { // never leave the GUI waiting for a bestmove
    parentPort.postMessage({ type: 'info-string', text: `search failed: ${e.message}` });
    parentPort.postMessage({ type: 'done', nodes: 0, best: '0000', ponder: null });
  }
});

function runJob(job) {
  const pos = parseFen(job.fen);
  const history = job.history.map(([lo, hi]) => ({ lo, hi }));
  const res = search(pos, {
    n: job.multiPv, depth: job.depth, timeMs: job.timeMs, softMs: job.softMs,
    history, ttBits: job.ttBits, stopFlag,
    onDepth: (info) => parentPort.postMessage({
      type: 'info', depth: info.depth, nodes: info.nodes, elapsedMs: info.elapsedMs,
      lines: info.moves.map((r) => ({ score: r.score, pv: r.pv.map(toUci) })),
    }),
  });
  parentPort.postMessage({ type: 'done', nodes: res.nodes, best: toUci(res.moves[0].move), ponder: res.moves[0].pv[1] ? toUci(res.moves[0].pv[1]) : null });
}
