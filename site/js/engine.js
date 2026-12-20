// The Rust engine as WebAssembly (settlers.wasm, built from engine/src by tools/build-engine.mjs),
// the same code the server and the simulations run. Works in the browser and in Node:
//   const engine = await loadEngine(bytes)
//   engine.island('betta', { 'island.dunes': 2 })  -> the island (engine/src/island.rs to_json)
//   engine.settingsTable()                          -> [{name, kind, default, min, max, about}]
// Text goes in and out through the module's memory (engine/src/wasm.rs).
export const BOT_LEVELS = ['easy', 'normal', 'hard'];

export async function loadEngine(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const x = instance.exports;
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const read = n => decoder.decode(new Uint8Array(x.memory.buffer, x.out(), n));
  const call = (fn, text) => {
    const bytes = encoder.encode(text);
    const p = x.alloc(bytes.length);
    new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
    const n = fn(p, bytes.length);
    x.free(p, bytes.length);
    const answer = read(n);
    if (answer.startsWith('error ')) throw new Error(answer.slice(6));
    return answer;
  };
  return {
    // settings: {name: value} for the ones that differ from the defaults
    island(seed, settings = {}) {
      if (String(seed).includes('\n')) throw new Error('a seed is one line');
      const text = Object.entries(settings).map(([k, v]) => `${k}=${v}`).join('\n');
      return JSON.parse(call(x.island, `${seed}\n${text}`));
    },
    settingsTable: () => JSON.parse(read(x.settings_table())),
    sourceHash: () => read(x.source_hash()),

    // Games, kept inside the engine by number (engine/src/wasm.rs). The server uses these; moves
    // are text (engine/src/protocol.rs), e.g. "hut 12", "trade 0 3", "end".
    newGame(seed, players, settings = {}) {
      if (String(seed).includes('\n')) throw new Error('a seed is one line');
      const text = Object.entries(settings).map(([k, v]) => `${k}=${v}`).join('\n');
      return Number(call(x.game_new, `${seed}\n${players}\n${text}`));
    },
    board: id => JSON.parse(check(read(x.game_board(id)))),
    // seat: a number, or null for someone watching
    view: (id, seat) => JSON.parse(check(read(x.game_view(id, seat ?? 255)))),
    // Throws with the reason if the move isn't allowed
    act(id, seat, move) {
      call((p, n) => x.game_act(id, seat, p, n), move);
    },
    // How well the bot in `seat` plays: 'easy', 'normal' (as every game starts) or 'hard'
    setBot(id, seat, level) { check(read(x.game_set_bot(id, seat, BOT_LEVELS.indexOf(level)))); },
    // The bot for the seat to act moves; returns its move as text
    bot: id => check(read(x.game_bot(id))),
    // The bot in `seat` answers an open offer made to it: its move as text, or null if nothing to answer
    botAnswer(id, seat) {
      const move = check(read(x.game_bot_answer(id, seat)));
      return move === 'none' ? null : move;
    },
    free: id => x.game_free(id),
    // Opening practice (engine/src/practice.rs): the choices of the seat to act in setup, with the
    // facts about each; an opponent's setup move; and a choice tried in `games` games from number `from`: how many it won
    spots: id => JSON.parse(check(read(x.game_spots(id)))),
    setupBot: id => check(read(x.game_setup_bot(id))),
    tryout: (id, move, from, games) => Number(call((p, n) => x.game_tryout(id, from, games, p, n), move)),
    // Every move so far, one "<seat> <move>" a line: with the seed, players and settings, enough to
    // rebuild the game (restore). Saved games keep this.
    moves: id => check(read(x.game_moves(id))),
    // The same game rebuilt from newGame's arguments and moves(): its new number. Throws if a move
    // isn't allowed any more (the rules changed since it was saved).
    restore(seed, players, settings, moves) {
      if (String(seed).includes('\n')) throw new Error('a seed is one line');
      const text = Object.entries(settings).map(([k, v]) => `${k}=${v}`).join('\n');
      return Number(call(x.game_restore, `${seed}\n${players}\n${text}\n--\n${moves}`));
    },
  };
}

function check(answer) {
  if (answer.startsWith('error ')) throw new Error(answer.slice(6));
  return answer;
}
