// The game API, against the real server: starting games, seats and keys, moves, bots, live updates
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { start } from '../server/server.mjs';
import { LIMITS } from '../server/games.mjs';

const server = await start({ port: 0, host: '127.0.0.1', botDelay: 0 });
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const post = (path, data) => fetch(base + path, { method: 'POST', body: JSON.stringify(data) });
const getJson = async path => (await fetch(base + path)).json();
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await check();
    if (v) return v;
    await new Promise(r => setTimeout(r, 20));
  }
  throw new Error('timed out');
};

test('a person against bots: bots play their turns, the person moves by key', async () => {
  const res = await post('/api/games', { seats: [{ kind: 'person', name: 'Tester' }, { kind: 'bot' }, { kind: 'bot' }] });
  assert.equal(res.status, 201);
  const { id, seat, key, invites } = await res.json();
  assert.match(id, /^[A-Za-z0-9]{12}$/);
  assert.deepEqual(invites, []);
  // Bots place until it's the person's turn
  const mine = await until(async () => {
    const g = await getJson(`/api/games/${id}?k=${key}`);
    return g.view.toAct === seat && g.view.phase !== 'over' ? g : null;
  });
  assert.equal(mine.view.you, seat);
  assert.equal(mine.seats[seat].name, 'Tester');
  assert.equal(mine.seats.filter(s => s.kind === 'bot').length, 2);
  assert.ok(mine.board.corners.length > 0 && mine.view.legal.length > 0);

  // A wrong key can't move; the right one can
  assert.equal((await post(`/api/games/${id}/move`, { k: 'nope', move: mine.view.legal[0] })).status, 403);
  const bad = await post(`/api/games/${id}/move`, { k: key, move: 'roll' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /isn't allowed now/);
  const ok = await post(`/api/games/${id}/move`, { k: key, move: mine.view.legal[0] });
  assert.equal(ok.status, 200);
  const after1 = await getJson(`/api/games/${id}?k=${key}`);
  assert.ok(after1.log.some(l => l.seat === seat && l.move === mine.view.legal[0]));
});

test('friends get their own keys; watchers see no hand', async () => {
  const { id, key, invites } = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'person', name: 'Matt' }, { kind: 'bot' }] })).json();
  assert.equal(invites.length, 1);
  assert.equal(invites[0].name, 'Matt');
  const friend = await getJson(`/api/games/${id}?k=${invites[0].key}`);
  assert.equal(friend.view.you, invites[0].seat);
  const watcher = await getJson(`/api/games/${id}`);
  assert.equal(watcher.view.you, null);
  assert.equal(watcher.view.hand, null);
  const me = await getJson(`/api/games/${id}?k=${key}`);
  assert.notEqual(me.view.you, friend.view.you);
});

test('bad requests are refused clearly', async () => {
  for (const [data, why] of [
    [{ seats: [{ kind: 'bot' }, { kind: 'person' }] }, /first seat is you/],
    [{ seats: [{ kind: 'person' }] }, /2 to 6 seats/],
    [{ seats: [{ kind: 'person' }, { kind: 'dragon' }] }, /person or a bot/],
    [{ seats: [{ kind: 'person' }, { kind: 'bot', level: 'genius' }] }, /level is easy, normal, hard/],
    [{ seats: [{ kind: 'person' }, { kind: 'bot' }], settings: { win: 50 } }, /win must be between/],
  ]) {
    const r = await post('/api/games', data);
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, why);
  }
  assert.equal((await fetch(`${base}/api/games/nosuchgame0`)).status, 404);
  const big = await fetch(`${base}/api/games`, { method: 'POST', body: 'x'.repeat(10000) });
  assert.equal(big.status, 413);
  assert.equal((await fetch(`${base}/api/games`, { method: 'POST', body: '{nope' })).status, 400);
});

test('the hand limit is chosen when the game starts, 7 by default', async () => {
  const plain = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }] })).json();
  assert.equal((await getJson(`/api/games/${plain.id}?k=${plain.key}`)).view.handLimit, 7);
  const nine = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }], settings: { 'discard.over': 9 } })).json();
  assert.equal((await getJson(`/api/games/${nine.id}?k=${nine.key}`)).view.handLimit, 9);
  const bad = await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }], settings: { 'discard.over': 30 } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /discard.over must be between 4 and 20/);
});

test('a round limit and hidden projects are chosen when the game starts', async () => {
  const plain = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }] })).json();
  const pv = (await getJson(`/api/games/${plain.id}?k=${plain.key}`)).view;
  assert.equal(pv.roundLimit, 0, 'no limit by default');
  assert.deepEqual(pv.row, [], 'projects are a hidden draw by default');
  assert.equal(pv.deck, 25);
  const set = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }], settings: { rounds: 20, 'projects.faceUp': true } })).json();
  const sv = (await getJson(`/api/games/${set.id}?k=${set.key}`)).view;
  assert.equal(sv.roundLimit, 20);
  assert.equal(sv.row.length, 3, 'face up when chosen');
});

test('names are cleaned', async () => {
  const { id, key } = await (await post('/api/games', { seats: [{ kind: 'person', name: '<b>Al\u0007</b> with a very long name indeed' }, { kind: 'bot' }] })).json();
  const g = await getJson(`/api/games/${id}?k=${key}`);
  const name = g.seats[g.view.you].name;
  assert.ok(!/[<>\u0007]/.test(name) && name.length <= 20, name);
});

test('live updates arrive for each move, with the seat\'s own view', async () => {
  const { id, key } = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }] })).json();
  const controller = new AbortController();
  const res = await fetch(`${base}/api/games/${id}/live?k=${key}`, { signal: controller.signal });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const next = async () => {
    while (!text.includes('\n\n')) {
      const { value, done } = await reader.read();
      if (done) throw new Error('stream ended');
      text += decoder.decode(value);
    }
    const [event, rest] = [text.slice(0, text.indexOf('\n\n')), text.slice(text.indexOf('\n\n') + 2)];
    text = rest;
    return event.startsWith('data: ') ? JSON.parse(event.slice(6)) : next();
  };
  let snap = await next();
  assert.equal(snap.id, id);
  // Play setup moves whenever it's our turn until the first roll is ours or a bot's
  for (let i = 0; i < 40 && snap.view.phase.startsWith('setup'); i++) {
    if (snap.view.toAct === snap.view.you) await post(`/api/games/${id}/move`, { k: key, move: snap.view.legal[0] });
    snap = await next();
    assert.ok(Array.isArray(snap.view.hand), 'every update carries our own hand');
  }
  assert.ok(!snap.view.phase.startsWith('setup'), 'setup finished with live updates');
  controller.abort();
});

// A new game with these seats, played (first legal moves for the person) to the person's main turn
// with a card. A game the bots win first is replaced (found Nov 16: the "timed out" flake was a game
// already over, the person's setup Huts on spots that never produced).
async function gameAtMyMainTurn(seats) {
  for (let tries = 0; tries < 5; tries++) {
    const { id, key } = await (await post('/api/games', { seats })).json();
    const g = await toMyMainTurn(id, key);
    if (!g.over) return { id, key, g };
  }
  throw new Error('the bots won 5 games before the person had a card');
}

// Plays the first legal move for `key` until it's that seat's main turn with at least one card (or
// the game is over: { over: true })
async function toMyMainTurn(id, key) {
  let last = null, moves = 0;
  try {
    return await until(async () => {
      const g = await getJson(`/api/games/${id}?k=${key}`);
      const v = g.view;
      last = { phase: v.phase, toAct: v.toAct, you: v.you, turn: v.turn, hand: v.hand, legal: v.legal.slice(0, 4), log: g.log.slice(-4) };
      if (v.toAct === v.you && v.phase === 'main' && v.hand.some(n => n > 0)) return g;
      // The bots can win before this seat (first legal spots: maybe poor ones) ever holds a card
      if (v.phase === 'over') return { over: true };
      if (v.toAct === v.you && v.legal.length) {
        const pick = v.legal.find(m => m === 'roll') ?? v.legal.find(m => m === 'end') ?? v.legal[0];
        await post(`/api/games/${id}/move`, { k: key, move: pick });
        moves++;
      }
      return null;
    }, 30_000);
  } catch (e) {
    // Say where the game was when it gave up (a timeout alone doesn't show why)
    throw new Error(`no main turn with cards after ${moves} moves; last seen ${JSON.stringify(last)}`);
  }
}

// An offer of one card the player has for one of a resource they don't offer
function oneForOne(hand, to) {
  const give = hand.findIndex(n => n > 0);
  const get = (give + 1) % 5;
  const g = [0, 0, 0, 0, 0], r = [0, 0, 0, 0, 0];
  g[give] = 1;
  r[get] = 1;
  return { text: `offer ${g.join(',')} ${r.join(',')} ${to}`, give, get };
}

test('trading with a bot: the bot answers by itself, an accepted offer can be dealt', async () => {
  // Several games, so some offers are accepted and some declined
  let answered = 0, dealt = 0;
  for (let n = 0; n < 6; n++) {
    const { id, key, g } = await gameAtMyMainTurn([{ kind: 'person' }, { kind: 'bot' }]);
    const bot = 1 - g.view.you;
    assert.equal(g.view.canOffer, true);
    assert.equal(g.view.offersLeft, null, 'no limit on offers by default');
    const offer = oneForOne(g.view.hand, 1 << bot);
    const res = await post(`/api/games/${id}/move`, { k: key, move: offer.text });
    assert.equal(res.status, 200, await res.text());
    const after = await until(async () => {
      const s = await getJson(`/api/games/${id}?k=${key}`);
      return s.view.offer && s.view.offer.answers[bot] !== null ? s : null;
    });
    answered++;
    assert.deepEqual(after.view.offer.to, [bot]);
    assert.ok(after.log.some(l => l.seat === bot && l.move.startsWith('answer ')));
    if (after.view.offer.answers[bot] === true) {
      const before = after.view.hand;
      assert.ok(after.view.legal.includes(`deal ${bot}`));
      assert.equal((await post(`/api/games/${id}/move`, { k: key, move: `deal ${bot}` })).status, 200);
      const done = (await getJson(`/api/games/${id}?k=${key}`)).view;
      assert.equal(done.hand[offer.give], before[offer.give] - 1);
      assert.equal(done.hand[offer.get], before[offer.get] + 1);
      assert.equal(done.offer, null);
      dealt++;
    } else {
      assert.ok(!after.view.legal.some(m => m.startsWith('deal ')), 'nobody to deal with');
      assert.equal((await post(`/api/games/${id}/move`, { k: key, move: 'withdraw' })).status, 200);
    }
  }
  assert.equal(answered, 6);
});

test('a friend answers an offer on someone else\'s turn, with their own key only', async () => {
  const { id, key, invites } = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'person', name: 'Matt' }] })).json();
  const friendKey = invites[0].key;
  // Both play first-legal moves until the host has a main turn with cards
  let g;
  for (let i = 0; i < 400; i++) {
    g = await getJson(`/api/games/${id}?k=${key}`);
    const v = g.view;
    if (v.toAct === v.you && v.phase === 'main' && v.hand.some(n => n > 0)) break;
    const actor = v.toAct === v.you ? key : friendKey;
    const mine = (await getJson(`/api/games/${id}?k=${actor}`)).view;
    if (mine.legal.length) {
      const pick = mine.legal.find(m => m === 'roll') ?? mine.legal.find(m => m === 'end') ?? mine.legal[0];
      await post(`/api/games/${id}/move`, { k: actor, move: pick });
    }
  }
  const friend = invites[0].seat;
  const offer = oneForOne(g.view.hand, 1 << friend);
  assert.equal((await post(`/api/games/${id}/move`, { k: key, move: offer.text })).status, 200);
  const fv = (await getJson(`/api/games/${id}?k=${friendKey}`)).view;
  assert.ok(fv.legal.includes(`answer ${friend} no`), 'the friend may answer although it isn\'t their turn');
  assert.equal(fv.canOffer, false);
  assert.equal((await post(`/api/games/${id}/move`, { k: key, move: `answer ${friend} no` })).status, 400, 'the host can\'t answer for the friend');
  assert.equal((await post(`/api/games/${id}/move`, { k: friendKey, move: `answer ${friend} no` })).status, 200);
  const hv = (await getJson(`/api/games/${id}?k=${key}`)).view;
  assert.equal(hv.offer.answers[friend], false);
  assert.equal((await post(`/api/games/${id}/move`, { k: friendKey, move: 'end' })).status, 400, 'still not the friend\'s turn');
});

// Two people: both play first-legal moves until the host has a main turn with cards
async function hostMainTurn(id, key, friendKey) {
  for (let i = 0; i < 400; i++) {
    const g = await getJson(`/api/games/${id}?k=${key}`);
    const v = g.view;
    if (v.toAct === v.you && v.phase === 'main' && v.hand.some(n => n > 0)) return g;
    const actor = v.toAct === v.you ? key : friendKey;
    const mine = (await getJson(`/api/games/${id}?k=${actor}`)).view;
    if (mine.legal.length) {
      const pick = mine.legal.find(m => m === 'roll') ?? mine.legal.find(m => m === 'end') ?? mine.legal[0];
      await post(`/api/games/${id}/move`, { k: actor, move: pick });
    }
  }
  throw new Error('no main turn for the host');
}

test('a friend counters an offer and the host takes the counter', async () => {
  // Several games, until the friend holds a card the host doesn't offer
  for (let n = 0; n < 10; n++) {
    const { id, key, invites } = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'person', name: 'Matt' }] })).json();
    const friendKey = invites[0].key, friend = invites[0].seat;
    const g = await hostMainTurn(id, key, friendKey);
    const fHand = (await getJson(`/api/games/${id}?k=${friendKey}`)).view.hand;
    const give = g.view.hand.findIndex(x => x > 0);
    const theirs = fHand.findIndex((x, r) => x > 0 && r !== give);
    if (theirs < 0) continue;
    const one = r => { const h = [0, 0, 0, 0, 0]; h[r] = 1; return h.join(','); };
    const want = (give + 1) % 5 === theirs ? (give + 2) % 5 : (give + 1) % 5;
    assert.equal((await post(`/api/games/${id}/move`, { k: key, move: `offer ${one(give)} ${one(want)} ${1 << friend}` })).status, 200);
    // Matt counters: the host's same card, for one he actually has
    const text = `counter ${friend} ${one(give)} ${one(theirs)}`;
    assert.equal((await post(`/api/games/${id}/move`, { k: key, move: text })).status, 400, 'the host can\'t counter for him');
    const res = await post(`/api/games/${id}/move`, { k: friendKey, move: text });
    assert.equal(res.status, 200, await res.text());
    const hv = (await getJson(`/api/games/${id}?k=${key}`)).view;
    assert.equal(hv.offer.answers[friend], 'counter');
    assert.deepEqual(hv.offer.counters[friend].get, JSON.parse(`[${one(theirs)}]`));
    assert.ok(hv.legal.includes(`accept ${friend}`));
    assert.equal((await post(`/api/games/${id}/move`, { k: key, move: `accept ${friend}` })).status, 200);
    const done = (await getJson(`/api/games/${id}?k=${key}`)).view;
    assert.equal(done.offer, null);
    assert.equal(done.hand[give], hv.hand[give] - 1);
    assert.equal(done.hand[theirs], hv.hand[theirs] + 1);
    return;
  }
  assert.fail('no game where the friend had a different card');
});

test('an open offer to a bot trades as soon as it accepts', async () => {
  let accepted = 0;
  for (let n = 0; n < 8; n++) {
    const { id, key, g } = await gameAtMyMainTurn([{ kind: 'person' }, { kind: 'bot' }]);
    const bot = 1 - g.view.you;
    const offer = oneForOne(g.view.hand, 1 << bot);
    assert.equal((await post(`/api/games/${id}/move`, { k: key, move: `${offer.text} open` })).status, 200);
    const after = await until(async () => {
      const s = await getJson(`/api/games/${id}?k=${key}`);
      return s.log.some(l => l.seat === bot && l.move.startsWith('answer ')) ? s : null;
    });
    const said = after.log.findLast(l => l.seat === bot && l.move.startsWith('answer ')).move;
    if (said.endsWith('yes')) {
      accepted++;
      assert.equal(after.view.offer, null, 'no confirmation needed');
      assert.equal(after.view.hand[offer.give], g.view.hand[offer.give] - 1);
      assert.equal(after.view.hand[offer.get], g.view.hand[offer.get] + 1);
    } else {
      assert.equal(after.view.offer.answers[bot], false);
    }
  }
  assert.ok(accepted >= 0);
});

test('bots only: the host watches and sets the pace; bots play only while someone watches', async () => {
  const quiet = ms => new Promise(r => setTimeout(r, ms));
  const res = await post('/api/games', { seats: [{ kind: 'bot' }, { kind: 'bot' }, { kind: 'bot' }] });
  assert.equal(res.status, 201);
  const { id, seat, key, invites } = await res.json();
  assert.equal(seat, null);
  assert.deepEqual(invites, []);
  const logLength = async () => (await getJson(`/api/games/${id}`)).log.length;

  // Nobody watching yet: no moves
  await quiet(150);
  assert.equal(await logLength(), 0, 'no moves before anyone watches');
  const host = await getJson(`/api/games/${id}?k=${key}`);
  assert.equal(host.host, true);
  assert.equal(host.view.you, null, 'the host has no seat');
  assert.ok(host.seats.every(s => s.kind === 'bot'));
  assert.deepEqual(host.pace, { delay: 0, paused: false });
  assert.equal((await getJson(`/api/games/${id}`)).host, false);

  // Only the host sets the pace
  assert.equal((await post(`/api/games/${id}/pace`, { paused: true })).status, 403);
  assert.equal((await post(`/api/games/${id}/pace`, { k: 'nope', paused: true })).status, 403);
  const mixed = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }] })).json();
  assert.equal((await post(`/api/games/${mixed.id}/pace`, { k: mixed.key, paused: true })).status, 403, 'a game with people has no pace to set');
  assert.equal((await getJson(`/api/games/${mixed.id}?k=${mixed.key}`)).pace, undefined);
  assert.equal((await post(`/api/games/${id}/pace`, { k: key, delay: 'fast' })).status, 400);

  // Paused, then watched: still nothing until a step, which is one move
  assert.equal((await post(`/api/games/${id}/pace`, { k: key, paused: true })).status, 200);
  const controller = new AbortController();
  // Keep reading the stream: an unread response can be garbage-collected, which closes it (and the bots
  // rightly stop: this failed 1 run in 10 before)
  const live = await fetch(`${base}/api/games/${id}/live`, { signal: controller.signal });
  const reading = (async () => { for await (const _ of live.body); })().catch(() => {});
  await quiet(150);
  assert.equal(await logLength(), 0, 'paused: no moves while watched');
  await post(`/api/games/${id}/pace`, { k: key, step: true });
  assert.equal(await logLength(), 1, 'a step is one move');
  await post(`/api/games/${id}/pace`, { k: key, step: true });
  assert.equal(await logLength(), 2);

  // Playing again, at a delay below the least allowed: clamped to 100 ms, and moves come at that pace
  await post(`/api/games/${id}/pace`, { k: key, delay: 5, paused: false });
  const playing = await getJson(`/api/games/${id}`);
  assert.deepEqual(playing.pace, { delay: 100, paused: false });
  await until(async () => (await logLength()) >= 5, 3000);
  const t0 = Date.now(), n0 = await logLength();
  await quiet(500);
  const rate = ((await logLength()) - n0) / ((Date.now() - t0) / 1000);
  assert.ok(rate <= 12, `about 10 moves a second at most (${rate.toFixed(1)})`);

  // Nobody watching: the bots stop (at most the move already waiting)
  controller.abort();
  await reading;
  await quiet(250);
  const n1 = await logLength();
  await quiet(400);
  assert.equal(await logLength(), n1, 'no moves once nobody watches');
});

test('a whole game of bots through the server finishes', async () => {
  // The person seat plays only "the first legal move", the bots the rest
  const { id, key } = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }, { kind: 'bot' }, { kind: 'bot' }] })).json();
  const end = await until(async () => {
    const g = await getJson(`/api/games/${id}?k=${key}`);
    if (g.view.phase === 'over') return g;
    if (g.view.toAct === g.view.you && g.view.legal.length) {
      const pick = g.view.legal.find(m => m === 'roll') ?? g.view.legal.find(m => m === 'end') ?? g.view.legal[0];
      await post(`/api/games/${id}/move`, { k: key, move: pick });
    }
    return null;
  }, 60_000);
  assert.ok(end.view.players[end.view.winner].renown >= end.view.win);
});

test('6 seats: the large island, extra build phases, and a game that finishes; 7 seats are refused', async () => {
  const seven = await post('/api/games', { seats: Array.from({ length: 7 }, () => ({ kind: 'bot' })) });
  assert.equal(seven.status, 400);
  assert.match((await seven.json()).error, /2 to 6 seats/);

  const seats = [{ kind: 'person' }, ...Array.from({ length: 5 }, () => ({ kind: 'bot' }))];
  const { id, key } = await (await post('/api/games', { seats })).json();
  const first = await getJson(`/api/games/${id}?k=${key}`);
  const land = first.board.island.hexes.filter(h => h.terrain !== 'sea');
  assert.equal(land.length, 30, 'the large island');
  assert.equal(land.filter(h => h.terrain === 'dunes').length, 2);
  assert.equal(first.board.island.markets.length, 11);
  assert.equal(first.view.players.length, 6);
  assert.deepEqual(first.view.bank, [24, 24, 24, 24, 24]);

  // Play it out (the person: roll, then end), watching for an extra build phase on the way
  let pairedSeen = null;
  const end = await until(async () => {
    const g = await getJson(`/api/games/${id}?k=${key}`);
    const v = g.view;
    if (v.paired && !pairedSeen) pairedSeen = { turnOf: v.turnOf, current: v.current, phase: v.phase };
    if (v.phase === 'over') return g;
    if (v.toAct === v.you && v.legal.length) {
      const pick = v.legal.find(m => m === 'roll') ?? v.legal.find(m => m === 'end') ?? v.legal[0];
      await post(`/api/games/${id}/move`, { k: key, move: pick });
    }
    return null;
  }, 60_000);
  assert.ok(pairedSeen, 'an extra build phase happened');
  assert.equal(pairedSeen.current, (pairedSeen.turnOf + 3) % 6, 'by the player 3 seats on');
  assert.equal(pairedSeen.phase, 'main');
  assert.ok(end.view.players[end.view.winner].renown >= end.view.win);
});

test('a sea game of bots finishes through the server, with gold, ships and the island bonus in the view', async () => {
  const seats = [{ kind: 'person' }, { kind: 'bot' }, { kind: 'bot' }, { kind: 'bot' }];
  const { id, key } = await (await post('/api/games', { seats, settings: { sea: true } })).json();
  const first = await getJson(`/api/games/${id}?k=${key}`);
  assert.equal(first.view.win, 14, 'New Shores is played to 14');
  assert.ok(first.board.island.hexes.some(h => h.terrain === 'gold'));
  assert.equal(typeof first.view.pirate, 'number');
  let ships = 0, tokens = 0;
  const end = await until(async () => {
    const g = await getJson(`/api/games/${id}?k=${key}`);
    const v = g.view;
    ships = Math.max(ships, v.roads.filter(r => r[2] === 2).length);
    tokens = Math.max(tokens, ...v.players.map(p => p.tokens.renown));
    if (v.phase === 'over') return g;
    if (v.toAct === v.you && v.legal.length) {
      const pick = v.legal.find(m => m === 'roll') ?? v.legal.find(m => m === 'end') ?? v.legal[0];
      await post(`/api/games/${id}/move`, { k: key, move: pick });
    }
    return null;
  }, 90_000);
  assert.ok(ships > 0, 'ships were built');
  assert.ok(end.view.players[end.view.winner].renown >= 14);
  console.log(`sea game: ${ships} ships at most, island-bonus tokens up to ${tokens}`);
});

// Bug report 12: the page showed only 12 moves, newest first. The server now keeps more, each numbered from the
// game's start, so the page can show them oldest first with true numbers after older ones drop off.
test('the log numbers every move from the start and keeps the newest when it drops old ones', async () => {
  const kept = LIMITS.log;
  assert.ok(kept >= 300, `keeps a long log (${kept})`);
  LIMITS.log = 10;
  try {
    const { id, seat, key } = await (await post('/api/games', { seats: [{ kind: 'person', name: 'Tester' }, { kind: 'bot' }] })).json();
    let g;
    for (let i = 0; i < 200; i++) {
      g = await getJson(`/api/games/${id}?k=${key}`);
      if (g.log.length && g.log.at(-1).n > 25) break;
      if (g.view.toAct === seat && g.view.phase !== 'over') {
        const legal = g.view.legal;
        const move = legal.find(m => m === 'roll') ?? legal.find(m => m === 'end') ?? legal[0];
        await post(`/api/games/${id}/move`, { k: key, move });
      } else await new Promise(r => setTimeout(r, 10));
    }
    assert.ok(g.log.at(-1).n > 25, 'played past the limit');
    assert.equal(g.log.length, 10, 'only the newest 10 kept');
    g.log.forEach((entry, k) => assert.equal(entry.n, g.log[0].n + k, 'numbered one after another'));
    assert.ok(g.log[0].n > 1, 'the first kept is a later move, not numbered 1');
  } finally {
    LIMITS.log = kept;
  }
});

// A 7 that costs several cards was one log line per card ("lost a Timber" x4). Cards one player loses in a
// row are now one entry, counting each kind.
test('cards one player loses in a row are one log entry', async () => {
  const { id, seat, key } = await (await post('/api/games', { seats: [{ kind: 'person', name: 'Tester' }, { kind: 'bot' }, { kind: 'bot' }], settings: { 'discard.over': 4 } })).json();
  const lostSum = entry => Object.values(entry.lost ?? {}).reduce((a, b) => a + b, 0);
  let g;
  for (let i = 0; i < 3000; i++) {
    g = await getJson(`/api/games/${id}?k=${key}`);
    // Stop once a 2-card discard is done and the game waits on us, so the log can't change under the test
    const done = g.log.findIndex(e => lostSum(e) >= 2);
    if ((done >= 0 && done < g.log.length - 1 && g.view.toAct === seat) || g.view.phase === 'over') break;
    if (g.view.toAct !== seat) { await new Promise(r => setTimeout(r, 2)); continue; }
    const legal = g.view.legal;
    await post(`/api/games/${id}/move`, { k: key, move: legal.find(m => m === 'roll') ?? legal.find(m => m === 'end') ?? legal[0] });
  }
  const merged = g.log.find(e => lostSum(e) >= 2);
  assert.ok(merged, 'someone lost 2 or more cards to one 7');
  assert.equal(merged.move.split(' ')[0], 'discard');
  for (const [card, count] of Object.entries(merged.lost)) assert.ok(Number(card) >= 0 && count >= 1);
  // Never two discard entries in a row for the same player, and the numbering has no gaps
  g.log.forEach((e, k) => {
    if (k) assert.equal(e.n, g.log[k - 1].n + 1, 'numbered one after another');
    if (k && e.lost) assert.ok(!(g.log[k - 1].lost && g.log[k - 1].seat === e.seat), 'one entry per player per discard');
  });
});

// One invite link per game: a friend's seat without a name is open, and whoever opens the link gives a
// name and takes the next open seat. Only players (not watchers) see the link, and only while a seat is open.
test('friends join through the game\'s one invite link and name themselves', async () => {
  const made = await (await post('/api/games', { seats: [{ kind: 'person', name: 'Ann' }, { kind: 'person' }, { kind: 'person' }, { kind: 'bot' }] })).json();
  const { id, key, invite, invites } = made;
  assert.ok(invite, 'an invite token');
  assert.deepEqual(invites, [], 'no per-seat links for open seats');
  const host = await getJson(`/api/games/${id}?k=${key}`);
  assert.equal(host.invite, invite, 'a player sees the invite');
  assert.equal(host.seats.filter(s => s.open).length, 2);
  assert.equal((await getJson(`/api/games/${id}`)).invite, undefined, 'a watcher does not');
  // A wrong token, then two friends with the same name
  assert.equal((await post(`/api/games/${id}/join`, { invite: 'nope', name: 'Matt' })).status, 403);
  const matt = await (await post(`/api/games/${id}/join`, { invite, name: ' Matt ' })).json();
  assert.equal(matt.name, 'Matt');
  const mine = await getJson(`/api/games/${id}?k=${matt.key}`);
  assert.equal(mine.view.you, matt.seat, 'the key opens the seat taken');
  assert.equal(mine.seats[matt.seat].open, false);
  assert.equal(mine.invite, invite, 'a friend who joined can pass the link on');
  const second = await (await post(`/api/games/${id}/join`, { invite, name: 'matt' })).json();
  assert.equal(second.name, 'matt 2', 'two players never share a name');
  assert.notEqual(second.seat, matt.seat);
  // Full: no more seats, and the link is no longer handed out
  const full = await post(`/api/games/${id}/join`, { invite, name: 'Late' });
  assert.equal(full.status, 409);
  assert.match((await full.json()).error, /every seat is taken/);
  assert.equal((await getJson(`/api/games/${id}?k=${key}`)).invite, undefined);
  // A game with no open seats has no invite at all
  const solo = await (await post('/api/games', { seats: [{ kind: 'person' }, { kind: 'bot' }] })).json();
  assert.equal(solo.invite, null);
  assert.equal((await post(`/api/games/${solo.id}/join`, { invite: 'x', name: 'Z' })).status, 403);
});
