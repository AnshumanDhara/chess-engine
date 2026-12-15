// Runs the engine off the main thread so the UI never freezes during a search or a game review.
import { analyze } from '../src/engine/index.js';
import { reviewGame } from '../src/engine/review.js';

self.onmessage = ({ data }) => {
  try {
    if (data.review) {
      const review = reviewGame(data.startFen, data.moves, {
        ...data.opts, onProgress: (done, total) => self.postMessage({ id: data.id, progress: [done, total] }),
      });
      self.postMessage({ id: data.id, ok: true, review });
    } else {
      self.postMessage({ id: data.id, ok: true, result: analyze(data.fen, data.opts) });
    }
  } catch (e) {
    self.postMessage({ id: data.id, ok: false, error: e.message });
  }
};
