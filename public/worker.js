// Runs the engine off the main thread so the UI never freezes during a search.
import { analyze } from '/src/engine/index.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ id: data.id, ok: true, result: analyze(data.fen, data.opts) });
  } catch (e) {
    self.postMessage({ id: data.id, ok: false, error: e.message });
  }
};
