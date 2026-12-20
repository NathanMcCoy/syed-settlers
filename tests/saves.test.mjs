// Saved games: a restart or an update keeps every game (server/games.mjs with a data folder). A save is
// how the game started and every move; loading replays them in the engine (engine.restore).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEngine } from '../site/js/engine.js';
import { makeGames, LIMITS } from '../server/games.mjs';
import { start } from '../server/server.mjs';

const engine = await loadEngine(readFileSync(new URL('../site/js/settlers.wasm', import.meta.url)));
const folder = () => mkdtempSync(join(tmpdir(), 'settlers-saves-'));

// One bot move (answers to an open offer first, as the server does)
function botStep(id) {
  const w = engine.view(id, null);
  if (w.offer && w.offer.to.some(s => w.offer.answers[s] === null)) {
    const s = w.offer.to.find(t => w.offer.answers[t] === null);
    engine.botAnswer(id, s);
  } else {
    engine.bot(id);
  }
}
const views = (id, players) => [null, ...Array.from({ length: players }, (_, s) => s)].map(s => engine.view(id, s));

for (const [label, players, settings] of [
  ['the base game', 3, {}],
  ['6 players', 6, {}],
  ['event cards and Strongest Ports', 4, { 'variant.events': true, 'variant.ports': true }],
  ['two players', 2, { 'variant.two': true }],
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [`sea scenario ${n}`, 3, { sea: true, 'sea.scenario': n }]),
  ['the city expansion', 3, { city: true }],
  ['the city expansion on the sea', 4, { city: true, sea: true, 'sea.scenario': 1 }],
  ...[1, 2, 3, 4, 5].map(n => [`variants box scenario ${n}`, 3, { 'box.scenario': n }]),
  ['exploration: Land Ho!', 3, { explore: 1 }],
  ['exploration: the full game', 4, { explore: 5 }],
]) {
  test(`a replayed game is exactly the game played: ${label}`, () => {
    const seed = `save-${label}`;
    const id = engine.newGame(seed, players, settings);
    // Snapshots along the way; each one must come back from the moves up to it
    const checks = [];
    for (let i = 1; i <= 400 && engine.view(id, null).phase !== 'over'; i++) {
      botStep(id);
      if (i % 100 === 0) checks.push({ moves: engine.moves(id), views: views(id, players) });
    }
    checks.push({ moves: engine.moves(id), views: views(id, players) });
    for (const { moves, views: want } of checks) {
      const back = engine.restore(seed, players, settings, moves);
      assert.deepEqual(views(back, players), want, `after ${moves.split('\n').length - 1} moves`);
      assert.equal(engine.moves(back), moves, 'the rebuilt game lists the same moves');
      engine.free(back);
    }
    engine.free(id);
  });
}

test('a move the rules no longer allow stops the restore with which move it was', () => {
  const id = engine.newGame('save-bad', 3);
  for (let i = 0; i < 30; i++) botStep(id);
  const lines = engine.moves(id).split('\n');
  lines[5] = `${lines[5].split(' ')[0]} lodge 0`;
  assert.throws(() => engine.restore('save-bad', 3, {}, lines.join('\n')), /move 6/);
});

test('saved games come back after a restart: seats, keys, log, invite and pace', () => {
  const dir = folder();
  try {
    const before = makeGames(engine, { botDelay: 0, dataDir: dir });
    const made = before.create({ seats: [{ kind: 'person', name: 'Ann' }, { kind: 'person' }, { kind: 'bot' }] });
    const friend = before.join(made.id, made.invite, 'Matt');
    const watch = before.create({ seats: [{ kind: 'bot' }, { kind: 'bot' }] });
    before.pace(watch.id, watch.key, { delay: 2800, paused: true });
    // Setup by both people (the bot moves in between, at once)
    const keyOf = { [made.seat]: made.key, [friend.seat]: friend.key };
    for (let i = 0; i < 12; i++) {
      const v = before.open(made.id).view;
      if (!(v.toAct in keyOf)) break;
      const mine = before.open(made.id, keyOf[v.toAct]).view;
      before.act(made.id, keyOf[v.toAct], mine.legal[0]);
    }
    const was = before.open(made.id, made.key);
    before.stop();
    assert.ok(readdirSync(dir).includes(`${made.id}.json`), 'written on stop');
    assert.throws(() => before.act(made.id, made.key, 'end'), /restarting/, 'nothing moves while it shuts down');

    const after = makeGames(engine, { botDelay: 0, dataDir: dir });
    const back = after.open(made.id, made.key);
    assert.deepEqual(back.view, was.view, 'the same game, from Ann\'s seat');
    assert.deepEqual(back.log, JSON.parse(JSON.stringify(was.log)), 'the log, as pages get it');
    assert.deepEqual(back.seats.map(s => s.name), was.seats.map(s => s.name));
    assert.equal(after.open(made.id, friend.key).view.you, friend.seat, 'Matt\'s key still opens his seat');
    assert.deepEqual(after.open(watch.id, watch.key).pace, { delay: 2800, paused: true }, 'a bots-only game keeps its pace');
    assert.equal(after.open(watch.id, watch.key).host, true);
    // And it carries on
    const v = after.open(made.id).view;
    if (v.toAct in keyOf) after.act(made.id, keyOf[v.toAct], after.open(made.id, keyOf[v.toAct]).view.legal[0]);
    after.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each bot plays at its seat\'s level, also after a restart; a save from before levels is normal', () => {
  const dir = folder();
  const set = [];
  const watched = { ...engine, setBot: (id, seat, level) => { set.push([seat, level]); engine.setBot(id, seat, level); } };
  try {
    const before = makeGames(watched, { botDelay: 0, dataDir: dir });
    const { id, key } = before.create({ seats: [{ kind: 'person' }, { kind: 'bot', level: 'easy' }, { kind: 'bot' }, { kind: 'bot', level: 'hard' }] });
    const levels = g => g.open(id, key).seats.map((s, i) => [i, s.level]).filter(x => x[1]);
    const was = levels(before);
    assert.deepEqual(was.map(x => x[1]).sort(), ['easy', 'hard', 'normal'], 'everyone sees them; none for a person');
    assert.deepEqual(set, was, 'and the engine plays them');
    before.stop();
    set.length = 0;
    const after = makeGames(watched, { botDelay: 0, dataDir: dir });
    assert.deepEqual(levels(after), was);
    assert.deepEqual(set, was);
    after.stop();
    const path = join(dir, `${id}.json`);
    const s = JSON.parse(readFileSync(path, 'utf8'));
    for (const seat of s.seats) delete seat.level;
    writeFileSync(path, JSON.stringify(s));
    set.length = 0;
    const old = makeGames(watched, { botDelay: 0, dataDir: dir });
    assert.deepEqual(set.map(x => x[1]), ['normal', 'normal', 'normal']);
    old.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a save that no longer loads is kept aside, and idle games are removed with their saves', () => {
  const dir = folder();
  const kept = LIMITS.idleMs;
  try {
    let t = 1_000_000;
    const before = makeGames(engine, { botDelay: 0, dataDir: dir, now: () => t });
    const good = before.create({ seats: [{ kind: 'person' }, { kind: 'bot' }] });
    const old = before.create({ seats: [{ kind: 'person' }, { kind: 'bot' }] });
    before.stop();
    // One save made unloadable, one game idle for longer than the limit
    const path = join(dir, `${good.id}.json`);
    const s = JSON.parse(readFileSync(path, 'utf8'));
    s.played += '0 lodge 0\n';
    writeFileSync(path, JSON.stringify(s));
    const oldPath = join(dir, `${old.id}.json`);
    writeFileSync(oldPath, JSON.stringify({ ...JSON.parse(readFileSync(oldPath, 'utf8')), touched: 0 }));
    t = LIMITS.idleMs + 10;
    const after = makeGames(engine, { botDelay: 0, dataDir: dir, now: () => t });
    assert.equal(after.count(), 0);
    assert.deepEqual(readdirSync(dir).sort(), [`${good.id}.json.failed`], 'the broken save is kept, the idle one is gone');
    after.stop();
  } finally {
    LIMITS.idleMs = kept;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the real server: a restart in the middle of a game keeps it, and play goes on', async () => {
  const dir = folder();
  try {
    let server = await start({ port: 0, host: '127.0.0.1', botDelay: 0, dataDir: dir });
    const base = () => `http://127.0.0.1:${server.address().port}`;
    const post = (p, b) => fetch(base() + p, { method: 'POST', body: JSON.stringify(b) });
    const { id, key, seat } = await (await post('/api/games', { seats: [{ kind: 'person', name: 'Ann' }, { kind: 'bot' }, { kind: 'bot' }] })).json();
    const view = async () => (await (await fetch(`${base()}/api/games/${id}?k=${key}`)).json());
    // Play to the first roll of ours
    for (let i = 0; i < 200; i++) {
      const g = await view();
      if (g.view.toAct !== seat) { await new Promise(r => setTimeout(r, 2)); continue; }
      if (g.view.legal.includes('roll')) break;
      await post(`/api/games/${id}/move`, { k: key, move: g.view.legal[0] });
    }
    const was = await view();
    assert.ok(was.view.legal.includes('roll'), 'our turn to roll');
    // Stop as the container does (save, then close), and start again on the same folder
    server.games.stop();
    await new Promise(r => { server.close(r); server.closeAllConnections(); });
    server = await start({ port: 0, host: '127.0.0.1', botDelay: 0, dataDir: dir });
    const back = await view();
    assert.deepEqual(back.view, was.view);
    assert.equal((await post(`/api/games/${id}/move`, { k: key, move: 'roll' })).status, 200, 'and we roll');
    server.games.stop();
    await new Promise(r => { server.close(r); server.closeAllConnections(); });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
