// One background worker of the opening practice (practice.js starts a few): tries a setup move in
// whole games played by bots, off the page's own thread, and answers how many were won.
//   in:  {job, position: {key, seed, players, moves}, move, from, games}
//   out: {job, wins} or {job, error}
import { loadEngine } from './engine.js';

const ready = fetch('/js/settlers.wasm').then(r => r.arrayBuffer()).then(loadEngine);
let at = null;                      // the position set up last: {key, id}

onmessage = async ({ data: { job, position, move, from, games } }) => {
  try {
    const engine = await ready;
    if (at?.key !== position.key) {
      if (at) engine.free(at.id);
      at = null;
      at = { key: position.key, id: engine.restore(position.seed, position.players, {}, position.moves) };
    }
    postMessage({ job, wins: engine.tryout(at.id, move, from, games) });
  } catch (e) {
    postMessage({ job, error: e.message });
  }
};
