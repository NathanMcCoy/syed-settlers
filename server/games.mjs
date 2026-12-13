// Games on the server: every game runs here, even one person against bots, so the server holds the
// dice and the cards, and bots keep playing whoever is connected. The engine (settlers.wasm) decides
// what's legal; this file handles seats, links, bots' pace and live updates.
//
// A seat is a person or a bot. A person's seat can start open: the game's one invite link lets whoever
// opens it give a name and take the next open seat (join). Each taken seat has a secret key; the server keeps
// only its SHA-256, so the keys can't be read back from memory dumps or logs. Games live in memory: a
// restart ends them (saving games comes later).
import { createHash, randomBytes } from 'node:crypto';

export const LIMITS = {
  games: 200,              // most games at once; the oldest finished/idle one goes first
  idleMs: 24 * 3600e3,     // a game nobody touched for a day is removed
  log: 300,                // recent moves kept for the page (bug report 12: 40 was too few; ~15 KB per update)
  nameLength: 20,
};

const hash = key => createHash('sha256').update(key).digest('hex');
const newKey = () => randomBytes(18).toString('base64url');
const ID_CHARS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newId = () => Array.from(randomBytes(12), b => ID_CHARS[b % ID_CHARS.length]).join('');

// A bots-only game's pace: milliseconds between bot moves (every move sends each watcher an update of
// ~15 KB, so not much faster than 10 a second)
export const PACE = { min: 100, max: 10_000 };

export const BOT_NAMES =['Coral', 'Kelp', 'Pebble', 'Driftwood', 'Heron', 'Lagoon'];

export function makeGames(engine, { botDelay = 700, offerWait = botDelay ? 20_000 : 0, now = () => Date.now() } = {}) {
  const games = new Map();

  function cleanName(name, fallback) {
    const text = String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, LIMITS.nameLength);
    return text || fallback;
  }

  // seats: [{ kind: 'person' | 'bot', name? }], the first being whoever creates the game, or every
  // seat a bot (bots only: whoever creates it watches, and holds the host key that sets the pace).
  // Another person's seat with a name is kept for them (its own link, in invites); without a name it's
  // open, for whoever comes in through the invite link first.
  // Returns the game's id, the creator's seat and key, keys for named seats, and the invite token (or null).
  function create({ seats, settings = {} }) {
    if (!Array.isArray(seats) || seats.length < 2 || seats.length > 6) throw new Error('a game has 2 to 6 seats');
    const botsOnly = seats.every(s => s?.kind === 'bot');
    if (seats[0]?.kind !== 'person' && !botsOnly) throw new Error('the first seat is you (or every seat is a bot)');
    if (!seats.every(s => s?.kind === 'person' || s?.kind === 'bot')) throw new Error('each seat is a person or a bot');
    if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) throw new Error('settings must be an object');
    prune();
    if (games.size >= LIMITS.games) throw new Error('the server is full; try again later');

    // Seat order is random (RULES.md): shuffle who sits where
    const order = seats.map((s, i) => ({ s, i, r: randomBytes(4).readUInt32LE() })).sort((a, b) => a.r - b.r);
    const id = newId();
    const seed = newId();
    const engineId = engine.newGame(seed, seats.length, settings);
    const bots = [...BOT_NAMES].sort(() => randomBytes(1)[0] - 128);
    const keys = [];
    const table = order.map(({ s, i }, seat) => {
      if (s.kind === 'bot') return { kind: 'bot', name: bots.pop(), key: null, from: i };
      if (i !== 0 && !cleanName(s.name, '')) return { kind: 'person', open: true, name: 'Open seat', key: null, from: i };
      const key = newKey();
      keys.push({ from: i, seat, key });
      // A blank name: "Host" for whoever started the game ("You" would read wrong on friends' screens)
      return { kind: 'person', name: cleanName(s.name, i === 0 ? 'Host' : `Friend ${i}`), key: hash(key), from: i };
    });
    const game = { id, engineId, seats: table, log: [], moves: 0, listeners: new Set(), timer: null, touched: now(), created: now() };
    // One invite for the open seats; anyone seated can see it while a seat is open (snapshot)
    game.invite = table.some(t => t.open) ? newKey() : null;
    if (botsOnly) {
      const host = newKey();
      Object.assign(game, { botsOnly: true, host: hash(host), delay: botDelay, paused: false });
      games.set(id, game);
      return { id, seat: null, key: host, invites: [], invite: null };   // the bots start once someone watches (schedule)
    }
    games.set(id, game);
    schedule(game);
    const mine = keys.find(k => k.from === 0);
    return {
      id,
      seat: mine.seat,
      key: mine.key,
      invites: keys.filter(k => k.from !== 0).map(({ seat, key }) => ({ seat, name: table[seat].name, key })),
      invite: game.invite,
    };
  }

  function get(id) {
    const game = games.get(id);
    if (!game) throw Object.assign(new Error('no such game (it may have ended or the server restarted)'), { status: 404 });
    return game;
  }

  // Which seat a key belongs to, or null (watching)
  function seatOf(game, key) {
    if (!key) return null;
    const h = hash(String(key));
    const seat = game.seats.findIndex(s => s.key === h);
    return seat < 0 ? null : seat;
  }

  function seatsPublic(game) {
    return game.seats.map(s => ({ kind: s.kind, name: s.name, open: !!s.open, online: s.kind === 'bot' || [...game.listeners].some(l => l.seat === game.seats.indexOf(s)) }));
  }

  // Everything a page needs about a game, from one seat's point of view (a bots-only game: its pace too)
  function snapshot(game, seat) {
    const pace = game.botsOnly ? { delay: game.delay, paused: game.paused } : undefined;
    // The invite link, for the players (not watchers) while a seat is open
    const invite = seat !== null && game.seats.some(s => s.open) ? game.invite : undefined;
    return { id: game.id, seats: seatsPublic(game), view: engine.view(game.engineId, seat), log: game.log, pace, invite };
  }

  // Through the invite link: a name for the next open seat (in seat order). Returns that seat and its key.
  function join(id, invite, name) {
    const game = get(id);
    if (!game.invite || typeof invite !== 'string' || hash(invite) !== hash(game.invite)) {
      throw Object.assign(new Error('that invite link is not for this game'), { status: 403 });
    }
    const seat = game.seats.findIndex(s => s.open);
    if (seat < 0) throw Object.assign(new Error('every seat is taken'), { status: 409 });
    let clean = cleanName(name, `Friend ${seat + 1}`);
    // Two players with one name would be confusing: the second gets a number
    const taken = new Set(game.seats.filter(s => !s.open).map(s => s.name.toLowerCase()));
    for (let n = 2; taken.has(clean.toLowerCase()); n++) clean = `${cleanName(name, 'Friend').slice(0, LIMITS.nameLength - 3)} ${n}`;
    const key = newKey();
    Object.assign(game.seats[seat], { open: false, name: clean, key: hash(key) });
    game.touched = now();
    changed(game);
    return { seat, key, name: clean };
  }

  const isHost = (game, key) => !!(game.host && key && hash(String(key)) === game.host);

  function open(id, key) {
    const game = get(id);
    const seat = seatOf(game, key);
    return { ...snapshot(game, seat), board: engine.board(game.engineId), host: isHost(game, key) };
  }

  // A bots-only game's pace, set by its host: delay (ms between bot moves), paused, or step (one
  // move now, while paused)
  function pace(id, key, { delay, paused, step } = {}) {
    const game = get(id);
    if (!isHost(game, key)) throw Object.assign(new Error('only whoever started this bots-only game can change its pace'), { status: 403 });
    if (delay !== undefined) {
      if (typeof delay !== 'number' || !Number.isFinite(delay)) throw new Error('delay is a number of milliseconds');
      game.delay = Math.round(Math.min(PACE.max, Math.max(PACE.min, delay)));
    }
    if (paused !== undefined) game.paused = !!paused;
    // Whatever was waiting goes: a new speed takes effect at once, and a pause stops the next move
    clearTimeout(game.timer);
    game.timer = null;
    game.touched = now();
    const next = step ? nextBot(game) : null;
    if (next) botMove(game, next.answering);
    else changed(game);   // every page shows the new pace; schedule picks up from here
  }

  function act(id, key, move) {
    const game = get(id);
    const seat = seatOf(game, key);
    if (seat === null) throw Object.assign(new Error('that link has no seat in this game'), { status: 403 });
    if (typeof move !== 'string' || move.length > 40) throw new Error('a move is short text');
    const before = engine.view(game.engineId, null).phase;
    engine.act(game.engineId, seat, move);
    record(game, seat, move, before);
    changed(game);
  }

  // `before`: the phase the move was made in (a Market Day pick also logs how many cards it took)
  function record(game, seat, move, before) {
    const v = engine.view(game.engineId, null);
    const got = before === 'marketDay' ? v.lastTake.reduce((a, b) => a + b, 0) : undefined;
    // A discard is one move per card: cards one player loses in a row are one log line, `lost` counting each
    // kind ({ card index: count }), so a 7 that costs 4 cards reads "lost 3 Timber, 1 Grain"
    const lostCard = move.startsWith('discard ') ? Number(move.slice(8)) : null;
    const last = game.log.at(-1);
    if (lostCard !== null && last?.lost && last.seat === seat) {
      last.lost[lostCard] = (last.lost[lostCard] ?? 0) + 1;
      game.touched = now();
      return;
    }
    // n: the entry's number since the game began, so the page numbers the log truly once older ones drop off
    game.log.push({ n: ++game.moves, seat, move, roll: move === 'roll' ? v.lastRoll : undefined, got, lost: lostCard !== null ? { [lostCard]: 1 } : undefined });
    if (game.log.length > LIMITS.log) game.log.shift();
    game.touched = now();
  }

  // Tell every open page, then let bots move if it's their turn
  function changed(game) {
    for (const l of game.listeners) send(l, snapshot(game, l.seat));
    schedule(game);
  }

  // What a bot does next, if anything: first answers to an open offer made to bots (one at a time, so
  // people see them come in), then the move of a bot whose turn it is. null: nothing for a bot to do.
  function nextBot(game) {
    const v = engine.view(game.engineId, null);
    if (v.phase === 'over') return null;
    const answering = v.offer ? v.offer.to.find(s => game.seats[s].kind === 'bot' && v.offer.answers[s] === null) : undefined;
    if (answering === undefined && game.seats[v.toAct].kind !== 'bot') return null;
    return { v, answering };
  }

  function botMove(game, answering) {
    if (answering !== undefined) {
      const move = engine.botAnswer(game.engineId, answering);
      if (move) record(game, answering, move);
    } else {
      const { toAct: seat, phase } = engine.view(game.engineId, null);
      record(game, seat, engine.bot(game.engineId), phase);
    }
    changed(game);
  }

  // Bots' next step, after a pause. A bots-only game runs only while someone watches, and not while paused.
  function schedule(game) {
    if (game.timer) return;
    if (game.botsOnly && (game.paused || game.listeners.size === 0)) return;
    const next = nextBot(game);
    if (!next) return;
    const { v, answering } = next;
    // A bot's own offer: give the people it's made to time to answer (up to 20 s) before it moves on
    if (answering === undefined && v.offer && game.seats[v.offer.by].kind === 'bot') {
      const waiting = v.offer.to.some(s => game.seats[s].kind === 'person' && v.offer.answers[s] === null);
      game.offerSince ??= now();
      if (waiting && now() - game.offerSince < offerWait) {
        game.timer = setTimeout(() => { game.timer = null; schedule(game); }, Math.min(1000, offerWait));
        return;
      }
    } else {
      game.offerSince = null;
    }
    game.timer = setTimeout(() => {
      game.timer = null;
      if (!games.has(game.id)) return;
      botMove(game, answering);
    }, game.delay ?? botDelay);
  }

  // Live updates: Server-Sent Events. Each listener gets its own seat's view.
  function listen(id, key, res) {
    const game = get(id);
    const listener = { seat: seatOf(game, key), res };
    game.listeners.add(listener);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    send(listener, snapshot(game, listener.seat));
    for (const l of game.listeners) if (l !== listener) send(l, snapshot(game, l.seat));   // "online" changed
    schedule(game);   // a bots-only game (re)starts when someone watches
    const ping = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
    res.on('close', () => {
      clearInterval(ping);
      game.listeners.delete(listener);
      for (const l of game.listeners) send(l, snapshot(game, l.seat));
    });
  }

  function send(listener, data) {
    listener.res.write(`data: ${JSON.stringify(data)}\n\n`);
  }

  // Remove idle games, and make room when full (finished games first, then the longest idle)
  function prune() {
    const t = now();
    for (const g of games.values()) if (t - g.touched > LIMITS.idleMs && g.listeners.size === 0) remove(g);
    if (games.size < LIMITS.games) return;
    const list = [...games.values()].filter(g => g.listeners.size === 0);
    const over = g => engine.view(g.engineId, null).phase === 'over';
    list.sort((a, b) => (over(b) - over(a)) || a.touched - b.touched);
    if (list[0]) remove(list[0]);
  }

  function remove(game) {
    clearTimeout(game.timer);
    engine.free(game.engineId);
    games.delete(game.id);
  }

  function stop() {
    for (const g of games.values()) {
      clearTimeout(g.timer);
      for (const l of g.listeners) l.res.end();
    }
  }

  return { create, open, join, act, pace, listen, stop, count: () => games.size, _games: games };
}
