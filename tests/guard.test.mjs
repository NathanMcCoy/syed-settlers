// One bad game or one busy visitor must never take the others down: found on Dec 22, when a game with
// 1 Path a player crashed the whole server (and its save would have crashed it again at every start)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadEngine } from '../site/js/engine.js';
import { makeGames, LIMITS } from '../server/games.mjs';
import { start, NEW_GAMES } from '../server/server.mjs';

const load = async () => loadEngine(readFileSync(new URL('../site/js/settlers.wasm', import.meta.url)));
const folder = () => mkdtempSync(join(tmpdir(), 'settlers-guard-'));
const wait = ms => new Promise(r => setTimeout(r, ms));
const people = { seats: [{ kind: 'person' }, { kind: 'person', name: 'Matt' }] };
const bots = { seats: [{ kind: 'person' }, { kind: 'bot' }, { kind: 'bot' }, { kind: 'bot' }] };
const quiet = async run => {   // these failures are logged on purpose
  const was = console.error;
  const said = [];
  console.error = (...a) => said.push(a.join(' '));
  try { await run(said); } finally { console.error = was; }
};
// A response that remembers what a page would get
const page = () => ({ sent: 0, ended: false, writableLength: 0, on(e, f) { if (e === 'close') this.close = f; }, writeHead() {}, write() { this.sent++; }, end() { this.ended = true; this.close?.(); }, destroy() { this.destroyed = true; } });

test('too few Paths to set up with is refused, on every map', async () => {
  const engine = await load();
  for (const settings of [{}, { sea: true }, { sea: true, 'sea.scenario': 7 }, { 'box.scenario': 2 }]) {
    for (const n of [1, 2]) assert.throws(() => engine.newGame('few', 3, { ...settings, 'pieces.path': n }), /pieces\.path must be between 3/);
  }
});

test('a bot that fails stops only its own game: the save is kept aside and the rest play on', () => quiet(async said => {
  const dir = folder();
  const engine = await load();
  let broken = null;
  const faulty = { ...engine, bot: id => { if (id === broken) throw new WebAssembly.RuntimeError('unreachable'); return engine.bot(id); } };
  const games = makeGames(faulty, { botDelay: 20, dataDir: dir });
  try {
    const bad = games.create(bots);
    broken = games._games.get(bad.id).engineId;
    const good = games.create(people);
    const watching = page();
    games.listen(bad.id, null, watching);
    // Enough for a bot to be asked for a move, whichever seat is first
    const v = games.open(bad.id, bad.key).view;
    if (v.toAct === v.you) { games.act(bad.id, bad.key, v.legal[0]); const w = games.open(bad.id, bad.key).view; games.act(bad.id, bad.key, w.legal[0]); }
    await wait(700);   // past SAVE_DELAY too
    assert.throws(() => games.open(bad.id), /no such game/);
    assert.equal(watching.ended, true, 'its pages are let go');
    assert.ok(games.open(good.id, good.key).view, 'the other game is fine');
    assert.match(said.join('\n'), new RegExp(`game ${bad.id} stopped`));
    assert.ok(readdirSync(dir).includes(`${good.id}.json`));
    assert.ok(!readdirSync(dir).includes(`${bad.id}.json`), 'it can\'t fail again at the next start');
  } finally {
    games.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}));

test('a flood of new games never pushes out one played in the last hour; finished and old ones make room', async () => {
  const engine = await load();
  const kept = LIMITS.games;
  let t = 1e9;
  const games = makeGames(engine, { botDelay: 0, now: () => t });
  try {
    LIMITS.games = 5;
    const mine = games.create(people);
    for (let i = 0; i < 4; i++) games.create(people);
    assert.throws(() => games.create(people), /full/);
    assert.ok(games.open(mine.id));
    t += LIMITS.roomMs + 1;
    const next = games.create(people);
    assert.ok(games.open(next.id));
    assert.equal(games.count(), 5);
  } finally {
    LIMITS.games = kept;
    games.stop();
  }
});

test('a page that stops reading is let go, and a game takes only so many pages', async () => {
  const engine = await load();
  const games = makeGames(engine, { botDelay: 0 });
  const { id } = games.create(people);
  const stuck = page();
  games.listen(id, null, stuck);
  stuck.writableLength = LIMITS.backlog + 1;
  const pages = [];
  for (let i = 1; i < LIMITS.watchers; i++) games.listen(id, null, pages[pages.push(page()) - 1]);
  assert.equal(stuck.destroyed, true);
  assert.throws(() => games.listen(id, null, page()), /too many/);
  for (const p of [stuck, ...pages]) p.close();   // ends their keep-alive timers
  games.stop();
});

test('a save that fails is tried again', () => quiet(async () => {
  const engine = await load();
  const dir = folder();
  const games = makeGames(engine, { botDelay: 0, dataDir: dir });
  try {
    const { id } = games.create(people);
    mkdirSync(join(dir, `${id}.json.tmp`));   // in the way: the write fails, as on a full disk
    await wait(700);
    assert.ok(!readdirSync(dir).includes(`${id}.json`));
    rmSync(join(dir, `${id}.json.tmp`), { recursive: true });
    games.stop();   // the next save, whatever starts it, includes it
    assert.ok(readdirSync(dir).includes(`${id}.json`));
  } finally {
    games.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}));

test('the API: one visitor starts only so many games an hour; odd bodies get a clear answer', async () => {
  const server = await start({ port: 0, host: '127.0.0.1', botDelay: 0 });
  const post = (body, who) => fetch(`http://127.0.0.1:${server.address().port}/api/games`, { method: 'POST', body, headers: who ? { 'cf-connecting-ip': who } : {} });
  const most = NEW_GAMES.most;
  try {
    NEW_GAMES.most = 3;
    const wanted = JSON.stringify(people);
    for (let i = 0; i < 3; i++) assert.equal((await post(wanted, '203.0.113.5')).status, 201);
    const no = await post(wanted, '203.0.113.5');
    assert.equal(no.status, 429);
    assert.match((await no.json()).error, /too many new games/);
    assert.equal((await post(wanted, '203.0.113.6')).status, 201, 'someone else still can');
    for (const body of ['null', '[]', '7', '"x"', '{']) {
      const r = await post(body);
      assert.equal(r.status, 400, body);
      assert.match((await r.json()).error, /not a JSON object/, body);
    }
  } finally {
    NEW_GAMES.most = most;
    server.closeAllConnections();
    await new Promise(r => server.close(r));
  }
});
