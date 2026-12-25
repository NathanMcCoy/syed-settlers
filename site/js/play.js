// The game page. With no game in the address it shows "New game"; with ?g=ID it shows that game,
// live. The server runs every game and sends this page its seat's view (server/games.mjs); the page
// only draws it and sends moves as text. On your turn, the moves the server lists as legal light up.
//
// Your seat's key comes in the link's #k=... part (never sent to the server in the address), then is
// kept in this browser (localStorage) so a reload finds your seat again.
import { islandSvg, dressHex, el, centre, point, hexPoints, terrainName, marketTag, CORNERS, TERRAIN_RESOURCE, RESOURCES, SIZE } from './board.js';
import { icon, piece, pieceIcon } from './art.js';
import { still, fly, bump, floatText, glide, forget, ring, shine, callout, cube, throwCube, confetti, PIPS } from './fx.js';

const $ = id => document.getElementById(id);
const COLOURS = ['Red', 'Blue', 'Orange', 'Purple', 'Green', 'Brown'];
// Titles and tokens by the names the engine uses (titles.rs, tokens.rs); unknown ones show their name
const TITLE_NAMES = { longestPath: 'Longest Path', mostPilots: 'Most Pilots', strongestPorts: 'Strongest Ports' };
const TOKEN_NAMES = { renown: ['Renown token', 'Renown tokens'], trade: ['trade token', 'trade tokens'], cloth: ['cloth', 'cloth'] };
// Event cards (the variants box)
const EVENT_NAMES = {
  beautifulDay: ['A beautiful day', 'Nothing happens.'],
  squallAttacks: ['The squall attacks', 'A 7: big hands lose half, the squall moves.'],
  squallFlees: ['The squall flees', 'It goes to the Dunes.'],
  conflict: ['Conflict', 'The player with Most Pilots (or the most played) robs anyone.'],
  tradeAdvantage: ['Trade advantage', 'Longest Path robs anyone.'],
  calmSeas: ['Calm seas', 'The most buildings on markets: a resource of their choice.'],
  tournament: ['Tournament', 'The most Pilots played: a resource of their choice.'],
  plentifulYear: ['A plentiful year', 'Everyone takes a resource of their choice.'],
  goodNeighbours: ['Good neighbours', 'Everyone gives a card to the player on their left.'],
  helpfulNeighbour: ['A helpful neighbour', 'The leader gives a card to someone behind.'],
  epidemic: ['Epidemic', 'Lodges produce 1, not 2.'],
  earthquake: ['Earthquake', 'Everyone damages one of their Paths: repair it before building Paths.'],
  newYear: ['New Year', 'The deck is shuffled again.'],
};
const PROJECTS = { pilot: 'Pilot', lighthouse: 'Lighthouse', roadCrew: 'Road Crew', harvest: 'Good Harvest', marketDay: 'Market Day' };
const PROJECT_HELP = {
  pilot: 'Move the squall to any land hex, then steal',
  lighthouse: '1 Renown, counted at once',
  roadCrew: '2 free Paths',
  harvest: 'Take any 2 resources',
  marketDay: 'Name a resource: everyone else gives you all of theirs',
};

// The city expansion (city.rs): commodities, tracks, progress cards [name, what it does]
const COMMODITIES = ['Paper', 'Cloth', 'Coin'];
const CARD_NAMES = [...RESOURCES, ...COMMODITIES];
const TRACKS = [
  ['Science', 'Paper', 'a resource of your choice when a roll gives you nothing (not a 7)'],
  ['Trade', 'Cloth', 'commodities 2:1 with the bank'],
  ['Politics', 'Coin', 'promote strong knights to mighty'],
];
const DECKS = ['Science', 'Trade', 'Politics'];
const KNIGHT_NAMES = ['', 'basic', 'strong', 'mighty'];
const PROGRESS = {
  fixedRoll: ['Fixed Roll', 'Before rolling: choose the production dice'],
  crane: ['Crane', 'Your next improvement costs 1 commodity less'],
  engineer: ['Engineer', 'A wall for free'],
  numberSwap: ['Number Swap', 'Swap two number discs (not 2, 6, 8 or 12)'],
  irrigation: ['Irrigation', '2 Grain for each Fields hex by your buildings'],
  medicine: ['Medicine', 'Your next Lodge this turn costs 2 Stone + 1 Grain'],
  quarrying: ['Quarrying', '2 Stone for each Quarry hex by your buildings'],
  printingPress: ['Printing Press', '1 Renown'],
  pathBuilders: ['Path Builders', '2 free Paths'],
  smithing: ['Smithing', 'Promote up to 2 knights for free'],
  harbourDeal: ['Harbour Deal', 'Give each player with commodities a resource; they give you a commodity'],
  guildDues: ['Guild Dues', 'Take 2 cards of your choice from a player with more Renown'],
  merchant: ['Merchant', 'Place the merchant by your building: 1 Renown, its resource 2:1'],
  tradeFleet: ['Trade Fleet', 'Name a card kind: 2:1 with the bank this turn'],
  monopoly: ['Monopoly', 'Name a resource: everyone gives you 2 (or their 1)'],
  goodsMonopoly: ['Goods Monopoly', 'Name a commodity: everyone gives you 1'],
  charter: ['Charter', '1 Renown'],
  diplomacy: ['Diplomacy', 'Remove an open Path (your own: build one free)'],
  rally: ['Rally', 'Activate all your knights for free'],
  spy: ['Spy', "Look at a player's progress cards and take one"],
  intrigue: ['Intrigue', "Push off another player's knight touching your routes"],
  taxes: ['Taxes', 'Move the squall and take a card from everyone there'],
  treason: ['Treason', 'A player removes a knight; you may place one of yours no stronger'],
  wedding: ['Wedding', 'Everyone with more Renown gives you 2 cards of their choice'],
  sabotage: ['Sabotage', 'Everyone with as much Renown or more discards half'],
};
const cardName = k => PROGRESS[k]?.[0] ?? k;
// A card of yours by kind: resources from the hand, commodities from the city part of the view
const held = (v, k) => (k < 5 ? v.hand[k] : v.city?.goods?.[k - 5] ?? 0);
const rateOf = (v, k) => (k < 5 ? v.rates[k] : v.city.goodsRates[k - 5]);
// A game with the sea (ships), whether or not the pirate is on the board yet
const seaGame = () => /(^|;)sea=true/.test(board.settings);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode: the link still works */ } },
};

// ---------- New game ----------
// Three steps: who's playing, which game (with its scenario), and house rules folded away. Choices
// the server would refuse (Settings::parse_for) are greyed out with the reason, so Start always works.

// [id, name, what it is, rules anchor]
const GAMES = [
  ['classic', 'Classic', 'Build, trade and race to Renown on one island. Start here if you\'re new.', ''],
  ['sea', 'Sea', 'Ships, islands, gold and the pirate. Nine scenarios.', 'sea'],
  ['box', 'Classic twists', 'The classic island with one new idea: fishing, rivers, wagons or raiders.', 'variant-scenarios'],
  ['explore', 'Exploration', 'Sail an unknown sea, settle new land and finish missions. Its own game.', 'exploration'],
];
// Each game's scenarios: [number, name, what it is, Renown to win]
const SCENARIOS = {
  sea: ['Sea scenario', [
    [1, 'New Shores', 'A main island and small islands nearby. The best first sea game.', 14],
    [2, 'Four Islands', 'Start on one or two islands and reach the rest.', 13],
    [3, 'Fog Islands', 'Hidden hexes are revealed as you sail.', 12],
    [4, 'Through the Desert', 'A strip of land beyond the desert, and gold islands.', 14],
    [5, 'The Forgotten Tribe', 'Sail for prizes around the tribe\'s islands.', 13],
    [6, 'Cloth', 'Trade with villages on small islands.', 14],
    [7, 'The Pirate Islands', 'A line of ships to your pirate fortress, warships and a fleet. Win with a fortress and 10.', 10],
    [8, 'Wonders', 'Claim a wonder and build it first. Win with 10 and the highest wonder.', 10],
    [9, 'New World', 'Random islands every game.', 12],
  ]],
  box: ['Which twist', [
    [1, 'Fishing', 'A lake and fishing grounds catch fish tokens to spend. Beware the old boot.', 10],
    [2, 'Rivers', 'Bridges and coins: the richest gain 1 Renown, the poorest lose 2.', 10],
    [3, 'Merchant trains', 'Every building earns a wagon, placed by a vote. Buildings between wagons are worth more.', 12],
    [4, 'Raider attack', 'Every building lands raiders on the coast. Knights drive them off and take prisoners.', 12],
    [5, 'Traders and raiders', 'Your wagon carries goods between three works.', 13],
  ]],
  explore: ['Exploration scenario', [
    [1, 'Land Ho!', 'Sail, explore and settle. The best first exploration game.', 8],
    [2, 'Pirate lairs', 'Crews capture gold fields; pirate ships.', 12],
    [3, 'Fish', 'Hauls from the shoals to the Council.', 15],
    [4, 'Spices', 'Crews on spice farms, sacks to the Council.', 15],
    [5, 'The full game', 'Every mission at once.', 17],
  ]],
};

// "bot", or how well it plays when that isn't the usual
const botTag = seat => (!seat.level || seat.level === 'normal' ? 'bot' : `${seat.level} bot`);

function home() {
  $('home').hidden = false;
  const form = $('new-game');
  const f = form.elements;
  // The seats besides yours: { kind: 'bot' | 'person', level (a bot's) }; and the bot in yours (Just watch)
  const seats = [{ kind: 'bot', level: 'normal' }, { kind: 'bot', level: 'normal' }];
  const first = { kind: 'bot', level: 'normal' };
  const pick = { mode: 'play', game: 'classic', sea: 1, box: 1, explore: 1 };
  let winTouched = false;

  const players = () => seats.length + 1;
  const scenario = () => (pick.game === 'classic' ? 0 : pick[pick.game]);
  // The Renown to win the server would use for this game (settings.rs), before Strongest Ports' +1
  const defaultWin = () => {
    const s = SCENARIOS[pick.game]?.[1].find(x => x[0] === scenario());
    const base = s ? s[3] : 10;
    if (!f.city.checked || f.city.disabled) return base;
    return pick.game === 'sea' ? base + 2 : 13;
  };

  // ----- Step 1: seats -----
  const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  // Easy, Normal or Hard, for the bot in seat i
  function levelPick(s, i) {
    const group = make('div', { className: 'pick seg level' });
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', `How well the bot in seat ${i + 1} plays`);
    for (const level of ['easy', 'normal', 'hard']) {
      const b = make('button', { type: 'button', textContent: level[0].toUpperCase() + level.slice(1) });
      b.dataset.level = level;
      b.dataset.seat = i;
      b.setAttribute('aria-pressed', String(s.level === level));
      b.addEventListener('click', () => { s.level = level; update(); });
      group.append(b);
    }
    return group;
  }
  function drawSeats() {
    $('watch-level').replaceChildren(levelPick(first, 0));
    const list = $('seat-rows');
    list.replaceChildren();
    seats.forEach((s, j) => {
      const i = j + 1;   // seat 0 is you
      const row = make('li', { className: `seat ${s.kind}` });
      const icon = make('span', { className: 'seat-icon', textContent: s.kind === 'bot' ? '🤖' : '🙂' }); icon.setAttribute('aria-hidden', 'true');
      const who = make('div', { className: 'seat-name' });
      if (s.kind === 'person') {
        const friends = seats.slice(0, j + 1).filter(x => x.kind === 'person').length;
        who.append(make('span', { className: 'bot-name', textContent: `Friend ${friends}` }),
          make('span', { className: 'note', textContent: 'An open seat: a friend takes it with the invite link and types their name.' }));
      } else {
        who.append(make('span', { className: 'bot-name', textContent: `Bot ${seats.slice(0, j + 1).filter(x => x.kind === 'bot').length + (pick.mode === 'watch' ? 1 : 0)}` }));
      }
      const kind = make('div', { className: 'pick seg', hidden: pick.mode === 'watch' });
      kind.setAttribute('role', 'group');
      kind.setAttribute('aria-label', `Seat ${i + 1}`);
      for (const [k, text] of [['bot', 'Bot'], ['person', 'Friend']]) {
        const b = make('button', { type: 'button', textContent: text, hidden: k === 'person' && pick.mode === 'watch' });
        b.dataset.kind = k;
        b.dataset.seat = i;
        b.setAttribute('aria-pressed', String(s.kind === k));
        b.addEventListener('click', () => { s.kind = k; s.level ??= 'normal'; update(); });
        kind.append(b);
      }
      const remove = make('button', { type: 'button', className: 'remove', textContent: '✕', disabled: seats.length === 1, title: 'Remove this seat' });
      remove.dataset.remove = i;
      remove.setAttribute('aria-label', `Remove seat ${i + 1}`);
      remove.addEventListener('click', () => { seats.splice(j, 1); update(); });
      row.append(icon, who, ...(s.kind === 'bot' ? [levelPick(s, i)] : []), kind, remove);
      list.append(row);
    });
    const full = players() >= 6;
    $('add-bot').disabled = full;
    $('add-friend').disabled = full;
    $('add-friend').hidden = pick.mode === 'watch';
    const n = players();
    $('players-note').textContent = [
      `${n} players.`,
      full ? 'That\'s the most a game can have.' : '',
      n >= 5 ? 'With 5 or 6 the island is bigger, and players build in pairs of turns.' : '',
      n === 2 && pick.mode === 'play' ? 'Just two? The two-player rules (step 3) make it play better.' : '',
    ].filter(Boolean).join(' ');
  }
  $('add-bot').addEventListener('click', () => { // as good as the last one
    seats.push({ kind: 'bot', level: seats.findLast(s => s.kind === 'bot')?.level ?? 'normal' });
    update();
  });
  $('add-friend').addEventListener('click', () => { seats.push({ kind: 'person' }); update(); });

  // ----- Step 2: the game and its scenario -----
  const radio = (group, value, title, text, extra) => {
    const b = make('button', { type: 'button', className: 'choice' });
    b.setAttribute('role', 'radio');
    b.dataset[group] = value;
    b.append(make('strong', { textContent: title }));
    if (extra) b.append(make('span', { className: 'chip', textContent: extra }));
    b.append(make('span', { className: 'choice-text', textContent: text }));
    return b;
  };
  for (const [g, name, text] of GAMES) {
    const b = radio('game', g, name, text, g === 'classic' ? 'Start here' : '');
    b.addEventListener('click', () => { pick.game = g; winTouched = false; update(); });
    $('games').append(b);
  }
  function drawScenarios() {
    const box = $('scenario-box');
    const list = SCENARIOS[pick.game];
    box.hidden = !list;
    if (!list) return;
    const anchor = GAMES.find(g => g[0] === pick.game)[3];
    $('scenario-title').replaceChildren(list[0], ' ', make('a', { href: `/rules.html#${anchor}`, textContent: 'rules', className: 'small' }));
    const wrap = $('scenarios');
    wrap.replaceChildren();
    for (const [n, name, text, win] of list[1]) {
      const b = radio(pick.game, n, name, text, `${win} Renown`);
      b.classList.add('scenario');
      b.setAttribute('aria-checked', String(pick[pick.game] === n));
      b.addEventListener('click', () => { pick[pick.game] = n; winTouched = false; update(); });
      wrap.append(b);
    }
  }

  // ----- Step 3: house rules (and what can't be combined) -----
  // Why a rule can't be used with what's picked; '' when it can
  const why = {
    city: () => (pick.game === 'explore' ? 'Exploration is played on its own.'
      : pick.game === 'box' ? 'A twist is played on its own.'
      : pick.game === 'sea' && pick.sea === 7 ? 'The Pirate Islands need Pilot projects, which the city expansion replaces.' : ''),
    events: () => (pick.game === 'explore' ? 'Not with Exploration.' : pick.game === 'box' ? 'Not with a twist.' : f.city.checked ? 'Not with the city expansion.' : ''),
    two: () => (players() !== 2 ? 'Only for exactly 2 players.' : pick.game === 'explore' ? 'Not with Exploration.' : f.city.checked ? 'Not with the city expansion.' : ''),
    faceUp: () => (pick.game === 'explore' || f.city.checked || (pick.game === 'box' && pick.box === 4) ? 'This game has no projects.' : ''),
    friendly: () => '',
    ports: () => (pick.game === 'explore' ? 'Exploration has no markets.' : ''),
  };
  function drawRules() {
    // The city expansion first: the others depend on it
    const cityWhy = why.city();
    f.city.disabled = !!cityWhy;
    if (cityWhy) f.city.checked = false;
    $('city-row').classList.toggle('off', !!cityWhy);
    $('city-why').hidden = !cityWhy;
    $('city-why').textContent = cityWhy;
    for (const label of document.querySelectorAll('[data-rule]')) {
      const rule = label.dataset.rule;
      const reason = why[rule]();
      const input = f[rule];
      input.disabled = !!reason;
      if (reason) input.checked = false;
      label.classList.toggle('off', !!reason);
      let note = label.querySelector('.why');
      if (!note) { note = make('em', { className: 'why' }); label.querySelector('span').append(note); }
      note.textContent = reason ? ` ${reason}` : '';
    }
    if (!winTouched) f.win.value = defaultWin();
    const target = Number(f.win.value) + (f.ports.checked ? 1 : 0);
    $('win-note').textContent = (Number(f.win.value) === defaultWin() ? 'The usual target for this game.' : `This game usually plays to ${defaultWin()}.`)
      + (f.ports.checked ? ` With Strongest Ports: ${target}.` : '');
  }

  // ----- The summary over the Start button -----
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  function gameName() {
    const g = GAMES.find(x => x[0] === pick.game)[1];
    const s = SCENARIOS[pick.game]?.[1].find(x => x[0] === scenario());
    return (s ? `${g}: ${s[1]}` : g) + (f.city.checked ? ' with cities' : '');
  }
  function drawSummary() {
    const bots = seats.filter(s => s.kind === 'bot').length;
    const friends = seats.length - bots;
    const who = pick.mode === 'watch' ? plural(players(), 'bot', 'bots')
      : ['You', bots && plural(bots, 'bot', 'bots'), friends && plural(friends, 'friend', 'friends')].filter(Boolean).join(' + ');
    const target = Number(f.win.value) + (f.ports.checked ? 1 : 0);
    $('summary').replaceChildren(make('strong', { textContent: who }), ` · ${gameName()} · ${target} Renown to win`);
    form.querySelector('.start').textContent = pick.mode === 'watch' ? 'Start watching' : friends ? 'Start and get the invite link' : 'Start game';
    // House rules, folded: what's set, in a line
    const changed = [];
    if (Number(f.over.value) !== 7) changed.push(`hand limit ${f.over.value}`);
    if (Number(f.rounds.value) > 0) changed.push(`${f.rounds.value} rounds`);
    for (const [r, text] of [['faceUp', 'projects face up'], ['friendly', 'friendly squall'], ['ports', 'Strongest Ports'], ['events', 'event cards'], ['two', 'two-player rules']]) {
      if (f[r].checked) changed.push(text);
    }
    $('options-summary').textContent = `${target} Renown to win · ${changed.length ? changed.join(' · ') : 'standard rules'}`;
  }

  function update() {
    for (const b of form.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === pick.mode));
    for (const b of $('games').children) b.setAttribute('aria-checked', String(b.dataset.game === pick.game));
    $('name-row').hidden = pick.mode === 'watch';
    $('watch-row').hidden = pick.mode !== 'watch';
    drawSeats();
    drawScenarios();
    drawRules();
    drawSummary();
  }

  for (const b of form.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => {
      pick.mode = b.dataset.mode;
      if (pick.mode === 'watch') for (const s of seats) { s.kind = 'bot'; s.level ??= 'normal'; }
      update();
    });
  }
  $('more-options').addEventListener('click', () => {
    const open = $('options').hidden;
    $('options').hidden = !open;
    $('more-options').setAttribute('aria-expanded', String(open));
    $('more-options').querySelector('.disclose-word').textContent = open ? 'Hide' : 'Change';
  });
  for (const b of form.querySelectorAll('[data-step]')) {
    b.addEventListener('click', () => {
      const input = f[b.dataset.step];
      input.value = Math.min(Number(input.max), Math.max(Number(input.min), Number(input.value) + Number(b.dataset.by)));
      if (input === f.win) winTouched = true;
      update();
    });
  }
  f.win.addEventListener('input', () => { winTouched = true; update(); });
  for (const name of ['over', 'rounds']) f[name].addEventListener('input', drawSummary);
  for (const name of ['city', 'faceUp', 'friendly', 'ports', 'events', 'two']) {
    f[name].addEventListener('change', () => { if (name === 'city') winTouched = false; update(); });
  }

  const saved = store.get('settlers.name');
  if (saved) f.name.value = saved;
  update();

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const watch = pick.mode === 'watch';
    const name = f.name.value.trim();
    if (!watch) store.set('settlers.name', name);
    const all = [watch ? first : { kind: 'person', name }];
    // A friend's seat goes without a name: it's open until someone joins through the invite link
    for (const s of seats) all.push(s.kind === 'bot' ? s : { kind: 'person' });
    const settings = {};
    if (winTouched && Number(f.win.value) !== defaultWin()) settings.win = Number(f.win.value);
    if (Number(f.over.value) !== 7) settings['discard.over'] = Number(f.over.value);
    if (Number(f.rounds.value) !== 0) settings.rounds = Number(f.rounds.value);
    if (f.faceUp.checked) settings['projects.faceUp'] = true;
    if (pick.game === 'explore') settings.explore = pick.explore;
    if (pick.game === 'box') settings['box.scenario'] = pick.box;
    if (pick.game === 'sea') {
      settings.sea = true;
      settings['sea.scenario'] = pick.sea;
    }
    for (const [box, key] of [['friendly', 'variant.friendly'], ['ports', 'variant.ports'], ['events', 'variant.events'], ['two', 'variant.two'], ['city', 'city']]) {
      if (f[box].checked) settings[key] = true;
    }
    $('home-error').textContent = '';
    const start = form.querySelector('.start');
    start.disabled = true;
    try {
      const res = await fetch('/api/games', { method: 'POST', body: JSON.stringify({ seats: all, settings }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      store.set(`settlers.key.${data.id}`, data.key);
      location.href = `/?g=${data.id}`;
    } catch (err) {
      $('home-error').textContent = `Couldn't start the game: ${err.message}`;
      start.disabled = false;
    }
  });
}

// ---------- The game ----------

let id, key, board, snap, layers, sending = false;
// What the player picked in the Build shop ('path', 'hut', 'lodge'): only those spots light up
let mode = null;
// Moving a ship (the sea expansion): the edge of the ship picked to move, before picking where it goes
let moveFrom = null;

async function game(gameId) {
  id = gameId;
  const fromHash = new URLSearchParams(location.hash.slice(1));
  const fromLink = fromHash.get('k');
  // The game's invite link (#join=...): a name takes the next open seat (showJoin)
  const invite = fromHash.get('join');
  if (fromLink) store.set(`settlers.key.${id}`, fromLink);
  if (fromLink || invite) history.replaceState(null, '', `/?g=${id}`);
  key = store.get(`settlers.key.${id}`) || '';
  $('game').hidden = false;
  document.body.classList.add('in-game');
  const res = await fetch(`/api/games/${id}?k=${encodeURIComponent(key)}`);
  const data = await res.json();
  if (!res.ok) {
    $('status').textContent = data.error;
    return;
  }
  board = data.board;
  isHost = !!data.host;
  setupPace();
  drawBoard();
  render(data);
  // Through the invite link, with no seat here yet (someone already seated just carries on)
  if (invite && data.view.you === null && !isHost) showJoin(invite, data);
  $('invite-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('invite-link').value); $('invite-copy').textContent = 'Copied'; } catch { $('invite-link').select(); }
  });
  $('invite-link').addEventListener('focus', () => $('invite-link').select());
  $('invite-share').hidden = !navigator.share;
  $('invite-share').addEventListener('click', () => {
    navigator.share({ title: 'Syed Settlers', text: 'Join my game of Syed Settlers', url: $('invite-link').value }).catch(() => { /* closed */ });
  });
  connect();
  $('trade').addEventListener('click', () => {
    if (trade.give !== null && trade.get !== null) send(`trade ${trade.give} ${trade.get}`);
  });
  $('make-offer').addEventListener('click', () => {
    const to = deal.to.reduce((mask, s) => mask | (1 << s), 0);
    send(`offer ${countsText(deal.give)} ${countsText(deal.get)} ${to}${$('deal-open').checked ? ' open' : ''}`);
  });
  // A counter-offer is written from the offerer's side, as the engine keeps it: what they'd give
  // (counter.theirs, what you get) and get (counter.mine, what you give)
  $('send-counter').addEventListener('click', () => {
    if (counter) send(`counter ${snap.view.you} ${countsText(counter.theirs)} ${countsText(counter.mine)}`).then(() => { counter = null; render(snap); });
  });
  $('cancel-counter').addEventListener('click', () => { counter = null; render(snap); });
  // Esc puts away what was picked in the shop
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && mode) { mode = null; moveFrom = null; render(snap); }
  });
  for (const t of document.querySelectorAll('[role="tab"]')) t.addEventListener('click', () => showTab(t.dataset.tab));
  $('shop').addEventListener('pointerdown', dragFromShop);
  $('tab-trade').addEventListener('click', openTrade);
  $('trade-close').addEventListener('click', () => $('trade-window').close());
  // A click outside the window closes it (its content is all inside .trade-inner)
  $('trade-window').addEventListener('click', e => { if (e.target === $('trade-window')) $('trade-window').close(); });
  $('ask-away').addEventListener('click', () => { askAway = snap.view.phase; placeChoices(snap.view); });
  // The end-of-game popup: closed by its button or Escape (shown once per game, see showGameOver)
  $('game-over-close').addEventListener('click', () => $('game-over').close());
  // A game you just started with friends opens on its invite links, once
  if (!$('tab-invite').hidden && !store.get(`settlers.shown.${id}`)) {
    store.set(`settlers.shown.${id}`, '1');
    showTab('invite', false);
  } else {
    showTab(store.get('settlers.tab') || 'build', false);
  }
}

// Live updates. A server restart or update (a few seconds; games are saved) ends the stream. The browser
// retries by itself, but not after an error page (Cloudflare's, while the server is down), so this does.
const RECONNECTING = 'Reconnecting to the game…';
let retry = 1000;
function connect() {
  const live = new EventSource(`/api/games/${id}/live?k=${encodeURIComponent(key)}`);
  live.onmessage = e => {
    retry = 1000;
    if ($('move-error').textContent === RECONNECTING) $('move-error').textContent = '';
    render(JSON.parse(e.data));
  };
  live.onerror = async () => {
    $('move-error').textContent = RECONNECTING;
    if (live.readyState !== EventSource.CLOSED) return;   // the browser is already retrying
    live.close();
    // Gone for good (removed after a day idle): say so and stop
    try {
      const res = await fetch(`/api/games/${id}?k=${encodeURIComponent(key)}`);
      if (res.status === 404) { $('move-error').textContent = (await res.json()).error; return; }
    } catch { /* still down */ }
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 15_000);
  };
}

// ---------- A bots-only game's pace ----------

// Milliseconds between bot moves for each speed (1× is the server's usual 0.7 s; the server allows 100 ms at least)
const SPEEDS = [['¼×', 2800], ['½×', 1400], ['1×', 700], ['2×', 350], ['4×', 175], ['Max', 100]];
let isHost = false;

async function setPace(change) {
  $('move-error').textContent = '';
  try {
    const res = await fetch(`/api/games/${id}/pace`, { method: 'POST', body: JSON.stringify({ k: key, ...change }) });
    if (!res.ok) throw new Error((await res.json()).error);
  } catch (err) {
    $('move-error').textContent = err.message;
  }
}

function setupPace() {
  $('pace-controls').hidden = !isHost;
  if (!isHost) return;
  $('pace-speeds').replaceChildren(...SPEEDS.map(([text, delay]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.dataset.delay = delay;
    b.addEventListener('click', () => setPace({ delay }));
    return b;
  }));
  $('pace-pause').addEventListener('click', () => setPace({ paused: !snap.pace.paused }));
  $('pace-step').addEventListener('click', () => setPace({ step: true }));
}

// The speed nearest the game's delay (another page of the host's may have set it)
const speedOf = delay => SPEEDS.reduce((best, s) => (Math.abs(s[1] - delay) < Math.abs(best[1] - delay) ? s : best));

function drawPace(data) {
  $('pace').hidden = !data.pace;
  if (!data.pace) return;
  const { delay, paused } = data.pace;
  const over = data.view.phase === 'over';
  const [speed] = speedOf(delay);
  $('pace-text').textContent = over ? 'Bots only: the game is over.'
    : paused ? 'Bots only: paused.' : `Bots only, at ${speed} speed.`;
  if (!isHost) return;
  $('pace-pause').textContent = paused ? 'Play' : 'Pause';
  $('pace-pause').disabled = over;
  $('pace-step').disabled = !paused || over;
  for (const b of $('pace-speeds').children) {
    b.setAttribute('aria-pressed', String(b.textContent === speed));
    b.disabled = over;
  }
}

// ---------- Tabs (Build, Projects, City, Log, Invite; Trade opens its own window) ----------

function showTab(name, remember = true) {
  if (name === 'trade' || $(`tab-${name}`)?.hidden) name = 'build';   // ('trade': saved when it was a tab)
  for (const t of document.querySelectorAll('[role="tab"]')) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(`panel-${t.dataset.tab}`).hidden = !on;
  }
  if (remember) store.set('settlers.tab', name);
  if (name === 'log') $('log').scrollTop = $('log').scrollHeight;   // opens at the newest move
}
const currentTab = () => document.querySelector('[role="tab"][aria-selected="true"]')?.dataset.tab;

function drawBoard() {
  const svg = islandSvg(board.island);
  // Rivers (the variants box): each river from its mouth through its 3 hexes, and its bridge sites
  const rivers = board.island.rivers ?? [];
  for (let r = 0; r * 3 < rivers.length; r++) {
    const [a, b] = edgeEnds(board.island.bridgeSites[3 * r]);
    const pts = [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, ...rivers.slice(3 * r, 3 * r + 3).map(h => centre(board.island.hexes[h]))];
    const line = el('polyline', { points: pts.map(p => `${p.x},${p.y}`).join(' '), class: 'river', 'data-river': r });
    line.append(el('title', {}, 'A river: building on its hexes earns coins; cross it only by a bridge'));
    svg.append(line);
  }
  // With no 2 of its own, the 12's hex pays on a 2 too
  if (rivers.length && !board.island.hexes.some(h => h.number === 2)) {
    board.island.hexes.forEach(h => {
      if (h.number !== 12) return;
      const c = centre(h);
      svg.append(el('text', { x: c.x + SIZE * 0.5, y: c.y - SIZE * 0.35, class: 'marker', 'data-shares': 2 }, '+2'));
    });
  }
  for (const e of board.island.bridgeSites ?? []) {
    const [a, b] = edgeEnds(e);
    const site = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'bridge-site', 'data-bridge-site': e });
    site.append(el('title', {}, 'A bridge site: only a bridge goes here (Timber + 2 Copper, 3 coins)'));
    svg.append(site);
  }
  // From the bottom up. The clickable spots stay on top; the preview of a piece and the effects never take a click
  layers = Object.fromEntries(['roads', 'walls', 'buildings', 'knights', 'squall', 'ghost', 'fx', 'targets'].map(n => [n, el('g', { class: `layer-${n}` })]));
  svg.append(...Object.values(layers));
  $('board').replaceChildren(svg);
  previewPieces();
}

const cornerAt = c => point(board.corners[c]);
const edgeEnds = e => board.edges[e].map(cornerAt);
// (Owners past the seats are the two-player variant's neutral colours)
const nameOf = s => snap.seats[s]?.name ?? (s >= snap.seats.length ? 'Neutral' : `Seat ${s + 1}`);
// The server sends only this seat's moves: on your turn everything you can do, otherwise only your
// answers to a trade offer made to you
const legal = () => snap.view.legal;

// A move goes to the server. A second click is ignored only while the game hasn't changed since the
// first (a double click); once a newer state has arrived, the next click is a new move, even if the
// server's reply to the last one is still on its way (live updates can arrive first).
let version = 0, sentAt = -1;
async function send(move) {
  if (sending && sentAt === version) return;
  sending = true;
  sentAt = version;
  $('move-error').textContent = '';
  $('trade-error').textContent = '';
  lastMove = move;
  try {
    const res = await fetch(`/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: key, move }) });
    if (!res.ok) $('trade-error').textContent = $('move-error').textContent = (await res.json()).error;
    if (res.ok && /^(trade|deal|accept) |^answer \S+ no/.test(move)) $('trade-window').close();
    if (res.ok && /^(hut|lodge|path|ship|moveship|wall|recruit|promote|activate|knightmove|displace|chase) /.test(move)) { mode = null; moveFrom = null; }
  } catch {
    $('trade-error').textContent = $('move-error').textContent = 'Couldn\'t reach the server. Check your connection and try again.';
  } finally {
    sending = false;
  }
}

let previous = null;   // the last snapshot drawn, to show what changed since
function render(data) {
  const before = previous;
  snap = data;
  previous = data;
  version++;
  const v = snap.view;
  // A pick in the shop lasts while it can still be built
  if (mode && !legal().some(m => m.startsWith(`${mode} `))) { mode = null; moveFrom = null; }
  applyRevealed(v);
  drawPieces(v, before?.view);
  drawTargets(v);
  const offered = v.offer && v.legal.some(m => m.startsWith('answer '));
  const picking = mode === 'moveship'
    ? (moveFrom === null ? 'Click a lit ship to move it (Esc to cancel).' : 'Click where the ship goes (Esc to cancel).')
    : mode && `Click a lit spot to build your ${SHOP.find(s => s.key === mode).name} (Esc to cancel).`;
  $('status').textContent = mode ? picking
    : offered ? `${nameOf(v.offer.by)} offers you a trade.` : status(v);
  $('trade-badge').hidden = !offered;
  drawDice(v);
  rollNoteDone(v);
  showRoll(v, before);
  showMoves(v, before);
  showBought(v, before);
  drawChoices(v);
  placeChoices(v);
  drawPlayers(v);
  showInvites(snap);
  drawHand(v);
  drawShop(v);
  drawOffer(v);
  drawTrade(v);
  drawDeal(v);
  drawProjects(v);
  drawCity(v);
  drawCoins(v);
  drawTradeWindow(v, before?.view, offered);
  drawLog();
  drawPace(data);
  showGameOver(v);
  document.body.dataset.phase = v.phase;
  document.body.dataset.myTurn = String(v.toAct === v.you && v.phase !== 'over');
  document.body.dataset.offered = String(!!offered);
  if (v.you !== null) document.body.style.setProperty('--me', `var(--p${v.you})`);
}

// Fog Islands: hexes revealed since the island was drawn get their terrain and number
function applyRevealed(v) {
  for (const [h, terrain, number] of v.revealed ?? []) {
    const hex = board.island.hexes[h];
    if (hex.terrain === terrain) continue;
    hex.terrain = terrain;
    hex.number = number;
    const poly = document.querySelector(`#board polygon[data-hex="${h}"]`);
    if (!poly) continue;
    poly.setAttribute('class', `hex t-${terrain} revealed`);
    poly.dataset.terrain = terrain;
    const resource = TERRAIN_RESOURCE[terrain];
    poly.querySelector('title').textContent = terrain === 'sea' ? 'Sea' : `${terrainName(terrain)}${resource ? ` (${resource})` : ''}${number ? `, ${number}` : ''}`;
    dressHex($('board').firstElementChild, hex, h);
  }
}

// Pieces placed since the last update glow for a moment, so other players' moves are easy to follow
function drawPieces(v, before) {
  const had = new Set(before ? [...before.roads.map(r => `e${r[0]}:${r[2]}`), ...before.buildings.map(b => `c${b[0]}:${b[2]}`)] : []);
  const glow = k => (before && !had.has(k) ? ' new' : '');
  const road = ([e, p, kind]) => {
    const broken = (v.damaged ?? []).includes(e) ? ' damaged' : '';
    const bridge = (v.rivers?.bridges ?? []).includes(e);
    const war = (v.warships ?? []).includes(e) ? ' warship' : '';
    const cls = `${kind === 2 ? ' ship' : ''}${bridge ? ' bridge' : ''}${war}${broken} p${p}`;
    return [`e${e}${cls}`, () => {
      const [a, b] = edgeEnds(e);
      const fresh = glow(`e${e}:${kind}`);
      const ends = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
      const g = el('g');
      const line = el('line', { ...ends, class: `road${cls}${fresh}`, 'data-edge': e });
      if (fresh && kind !== 2 && !broken) line.setAttribute('pathLength', 1);   // (it's drawn from end to end)
      line.append(el('title', {}, `${nameOf(p)}'s ${bridge ? 'bridge' : kind === 2 ? 'ship' : 'Path'}`));
      g.append(line);
      if (kind === 2) g.append(piece('ship', (a.x + b.x) / 2, (a.y + b.y) / 2 - 2, `figure p${p}${fresh}`));
      return g;
    }];
  };
  // A piece that hasn't changed stays exactly where it is on the page: taking it off and putting it back,
  // even the same element, would play its dropping-in again
  const kept = (layer, pieces) => {
    const old = new Map([...layer.children].map(n => [n.dataset.key, n]));
    for (const [k, make] of pieces) {
      if (old.delete(k)) continue;
      const node = make();
      node.dataset.key = k;
      layer.append(node);
    }
    for (const gone of old.values()) gone.remove();
  };
  // Each player's white borders lie under all of their Paths, so Paths that meet join into one shape; between
  // two players the border stays
  const owners = new Set([...v.roads.map(r => String(r[1])), ...[...layers.roads.children].map(g => g.dataset.owner)]);
  for (const owner of owners) {
    let g = layers.roads.querySelector(`[data-owner="${owner}"]`);
    if (!g) {
      g = el('g', { 'data-owner': owner });
      g.append(el('g', { class: 'borders' }), el('g', { class: 'lines' }));
      layers.roads.append(g);
    }
    const own = v.roads.filter(r => String(r[1]) === owner);
    kept(g.firstElementChild, own.filter(r => r[2] !== 2).map(([e]) => {
      const bridge = (v.rivers?.bridges ?? []).includes(e) ? ' bridge' : '';
      return [`e${e}${bridge}`, () => {
        const [a, b] = edgeEnds(e);
        return el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `road-edge${bridge}` });
      }];
    }));
    kept(g.lastElementChild, own.map(road));
  }
  kept(layers.buildings, v.buildings.map(([c, p, kind]) => {
    const name = kind === 2 ? 'lodge' : 'hut';
    return [`c${c}:${kind}:${p}`, () => {
      const { x, y } = cornerAt(c);
      const fresh = glow(`c${c}:${kind}`);
      const g = piece(name, x, y, `building ${name} p${p}${fresh}`, { 'data-corner': c });
      g.append(el('title', {}, `${nameOf(p)}'s ${kind === 2 ? 'Lodge' : 'Hut'}`));
      if (fresh) ring(layers.fx, x, y + 4, '', 260);
      return g;
    }];
  }));
  drawCityPieces(v);
  layers.squall.replaceChildren();
  // Raider attack: raiders on the coast (conquered at 3: the hex greys), knights on edges
  if (v.raiders) {
    for (const p of document.querySelectorAll('#board polygon.conquered')) p.classList.remove('conquered');
    v.raiders.coast.forEach((h, i) => {
      const n = v.raiders.on[i];
      if (!n) return;
      const c = centre(board.island.hexes[h]);
      if (n >= 3) document.querySelector(`#board polygon[data-hex="${h}"]`)?.classList.add('conquered');
      const t = el('text', { x: c.x - SIZE * 0.45, y: c.y - SIZE * 0.3, class: 'marker raiders', 'data-raiders': h }, `☗${n}`);
      t.append(el('title', {}, n >= 3 ? 'Conquered by 3 raiders: no production, no building here; more knights than raiders on its edges free it' : `${n} raider${n === 1 ? '' : 's'}: 3 conquer the hex`));
      layers.squall.append(t);
    });
    for (const [e, p] of v.raiders.knights) {
      const [a, b] = edgeEnds(e);
      const k = el('circle', { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, r: 6, class: `edge-knight p${p}`, 'data-guard': e });
      k.append(el('title', {}, `${nameOf(p)}'s knight`));
      layers.squall.append(k);
    }
  }
  // The exploration expansion: ships (cargo letters), pirate ships, lairs, farms, shoals, hauls, the Council
  if (v.explore) {
    const x = v.explore;
    const perEdge = {};
    if (before?.explore && before.explore.ships.length !== x.ships.length) forget('boat');   // (numbered anew)
    x.ships.forEach(([owner, e, cargo], i) => {
      const [a, b] = edgeEnds(e);
      const k = (perEdge[e] = (perEdge[e] ?? -1) + 1);
      const mx = (a.x + b.x) / 2 + (k ? 7 : -3), my = (a.y + b.y) / 2 + (k ? 5 : -3);
      const g = el('g', { class: `boat p${owner}`, 'data-boat': i });
      const letters = cargo.filter(c => c).map(c => ' SCFP'[c]).join('');
      g.append(el('rect', { x: mx - 9, y: my - 6, width: 18, height: 12, rx: 5 }), el('text', { x: mx, y: my + 4 }, letters));
      g.append(el('title', {}, `${nameOf(owner)}'s ship${letters ? ` carrying ${cargo.filter(c => c).map(c => ['', 'a settler', 'a crew', 'a fish haul', 'a spice sack'][c]).join(' and ')}` : ''}`));
      layers.squall.append(g);
      glide(g, `boat${i}`, mx, my);
    });
    for (const [owner, h] of x.pirates) {
      const c = centre(board.island.hexes[h]);
      const t = el('text', { x: c.x, y: c.y + 6, class: `marker pirate-ship p${owner}`, 'data-pirate-ship': h }, '☠');
      t.append(el('title', {}, `${nameOf(owner)}'s pirate ship: moving a ship from or to its hex costs a coin`));
      layers.squall.append(t);
    }
    const label = (h, text, title, cls = '') => {
      const c = centre(board.island.hexes[h]);
      const t = el('text', { x: c.x, y: c.y - SIZE * 0.45, class: `marker ${cls}` }, text);
      t.append(el('title', {}, title));
      layers.squall.append(t);
    };
    for (const [h, crews, taken] of x.lairs) label(h, taken ? '' : `⚔${crews.length}/3`, taken ? 'A captured gold field: 2 coins a building on its number' : `A pirate lair: ${crews.length} of 3 crews to capture it`);
    for (const [h, kind, crews] of x.farms) label(h, ['Swift', 'Bonus', 'Gold'][kind], `A spice farm (${['Swift Voyage: +1 move for your ships', 'Pirate Bonus: chase pirates on a 5 or 6', 'Fast Gold: a resource for a coin each turn'][kind]})${crews.length ? `; crews: ${crews.map(nameOf).join(', ')}` : ''}`);
    for (const [h, n] of x.shoals) label(h, x.hauls.includes(h) ? `≋${n}` : `${n}`, x.hauls.includes(h) ? `A fish haul waiting (shoal ${n})` : `Fish shoal ${n}: a fish die of ${n} brings a haul`);
    label(x.council, 'Council', 'The Council: deliver fish hauls and spice sacks at its corners');
  }
  // Traders and raiders: raiders on edges, and each wagon (its cargo's first letter)
  if (v.traders) {
    for (const e of v.traders.barbarians) {
      const [a, b] = edgeEnds(e);
      const t = el('text', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 4, class: 'marker raiders', 'data-barbarian': e }, '☗');
      t.append(el('title', {}, 'A raider: 2 more move points to pass; a wagon may try to drive it off'));
      layers.squall.append(t);
    }
    v.traders.wagons.forEach(([c, level, cargo, delivered], s) => {
      if (c === 65535) return;
      const { x, y } = cornerAt(c);
      const g = el('g', { class: `cart p${s}`, 'data-cart': s });
      g.append(el('rect', { x: x - 8 + s * 2, y: y + 6, width: 16, height: 10, rx: 2 }), el('text', { x: x + s * 2, y: y + 14 }, cargo ? cargo[0].toUpperCase() : ''));
      g.append(el('title', {}, `${nameOf(s)}'s wagon (level ${level}${cargo ? `, carrying ${cargo}` : ', empty'}, ${delivered} delivered)`));
      layers.squall.append(g);
      glide(g, `cart${s}`, x, y);
    });
  }
  // Merchant trains: each wagon, a short block along its edge
  for (const e of v.trains?.wagons ?? []) {
    const [a, b] = edgeEnds(e);
    const w = el('line', { x1: a.x + (b.x - a.x) * 0.25, y1: a.y + (b.y - a.y) * 0.25, x2: a.x + (b.x - a.x) * 0.75, y2: a.y + (b.y - a.y) * 0.75, class: 'wagon', 'data-wagon': e });
    w.append(el('title', {}, 'A wagon: buildings with 2 wagons at their corner are worth 1 more; a Path under it counts 1 more'));
    layers.squall.append(w);
  }
  // (The Pirate Islands has no squall)
  if (board.island.hexes[v.squall]) {
    const sq = centre(board.island.hexes[v.squall]);
    // Dashes that fit the circle exactly (bug report 11: 3 + 3 left a longer dash where it closes)
    const around = 2 * Math.PI * SIZE * 0.6;
    const dash = around / (2 * Math.round(around / 6));
    const storm = el('g', { class: 'storm' });
    storm.append(
      el('circle', { cx: sq.x, cy: sq.y, r: SIZE * 0.6, class: 'squall-cloud' }),
      el('circle', { cx: sq.x, cy: sq.y, r: SIZE * 0.6, 'stroke-dasharray': `${dash} ${dash}`, class: `squall${before && before.squall !== v.squall ? ' new' : ''}` }),
    );
    // Three curling arms, turning slowly
    const arms = el('g', { transform: `translate(${sq.x} ${sq.y})` });
    const turning = el('g', { class: 'squall-arms' });
    turning.style.animationDelay = `${-(performance.now() % 9000)}ms`;   // drawn anew on each update: carry on turning
    for (const turn of [0, 120, 240]) turning.append(el('path', { d: 'M15 0 A15 15 0 0 1 -4 14.5 Q3 21 14 17', transform: `rotate(${turn})` }));
    arms.append(turning);
    storm.append(arms);
    layers.squall.append(storm);
    glide(storm, 'squall', sq.x, sq.y);
  }
  // The Pirate Islands: the fleet, each fortress (lairs left) and beachhead, and warships
  if (v.fleet !== null && v.fleet !== undefined) {
    const fc = centre(board.island.hexes[v.fleet]);
    const fleet = el('rect', { x: fc.x - 11, y: fc.y - 11, width: 22, height: 22, rx: 4, class: `fleet${before && before.fleet !== v.fleet ? ' new' : ''}`, 'data-fleet': v.fleet });
    fleet.append(el('title', {}, 'The pirate fleet: it sails by the lower die and attacks the players with buildings on its hex'));
    layers.squall.append(fleet);
    glide(fleet, 'fleet', fc.x, fc.y);
  }
  (v.forts ?? []).forEach(([fort, lairs, taken, beach], s) => {
    const f = cornerAt(fort);
    if (!taken) {
      const mark = el('text', { x: f.x, y: f.y - 10, class: `marker fort p${s}` }, `☠${lairs}`);
      mark.append(el('title', {}, `${nameOf(s)}'s pirate fortress: ${lairs} lair${lairs === 1 ? '' : 's'} left`));
      layers.squall.append(mark);
    }
    const b = cornerAt(beach);
    const flag = el('text', { x: b.x + 9, y: b.y - 6, class: `marker beach p${s}` }, '⚑');
    flag.append(el('title', {}, `${nameOf(s)}'s beachhead: a Hut may go here once their line reaches it`));
    layers.squall.append(flag);
  });
  // Wonders: the wall (W), bridge (B) and no-setup (×) markers on their corners
  for (const [c, kind] of v.markers ?? []) {
    const { x, y } = cornerAt(c);
    const mark = el('text', { x: x + 9, y: y - 6, class: 'marker' }, ['', 'W', 'B', '×'][kind]);
    mark.append(el('title', {}, ['', 'Wall marker (the Great Wall)', 'Bridge marker (the Great Bridge)', 'No setup Hut here'][kind]));
    layers.squall.append(mark);
  }
  // The Forgotten Tribe: prizes on sea edges (R a Renown token, P a project, M a market), and markets
  // placed during the game
  for (const [e, kind] of v.prizes ?? []) {
    const [a, b] = edgeEnds(e);
    const label = kind === 1 ? 'R' : kind === 2 ? 'P' : 'M';
    const mark = el('text', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 4, class: 'marker prize', 'data-prize': e }, label);
    mark.append(el('title', {}, kind === 1 ? 'A Renown token for the first ship here' : kind === 2 ? 'A project for the first ship here' : 'A market for the first ship here'));
    layers.squall.append(mark);
  }
  for (const [hex, side, kind] of (v.markets ?? []).slice(board.island.markets.length)) {
    layers.squall.append(...marketTag(board.island, { hex, side, kind }));
  }
  // Cloth: what each village has left, and who trades with it
  for (const [h, cloth, linked] of v.villages ?? []) {
    const c = centre(board.island.hexes[h]);
    const label = el('text', { x: c.x, y: c.y + SIZE * 0.72, class: 'village-cloth', 'data-village': h }, `${cloth} cloth`);
    label.append(el('title', {}, linked.length ? `Trades with ${linked.map(nameOf).join(', ')}` : 'Nobody trades with this village yet'));
    layers.squall.append(label);
  }
  // The sea expansion: the pirate
  if (v.pirate !== null && v.pirate !== undefined) {
    const pc = centre(board.island.hexes[v.pirate]);
    const pirate = el('circle', { cx: pc.x, cy: pc.y, r: SIZE * 0.45, class: `pirate${before && before.pirate !== v.pirate ? ' new' : ''}`, 'data-pirate': v.pirate });
    pirate.append(el('title', {}, 'The pirate: no ships may be built or moved on this hex\'s edges'));
    layers.squall.append(pirate);
    glide(pirate, 'pirate', pc.x, pc.y);
  }
}

// The city expansion on the board: walls round Lodges, metropolises (★), knights (their level, filled
// when active) and the merchant
function drawCityPieces(v) {
  if (!v.city) return;
  layers.walls.replaceChildren();
  layers.knights.replaceChildren();
  for (const c of v.city.walls) {
    const { x, y } = cornerAt(c);
    const owner = v.buildings.find(b => b[0] === c)?.[1] ?? 0;
    const wall = el('rect', { x: x - 15, y: y - 18, width: 31, height: 30, rx: 4, class: `wall p${owner}`, 'data-wall': c });
    wall.append(el('title', {}, `${nameOf(owner)}'s wall: +2 to their hand limit`));
    layers.walls.append(wall);
  }
  v.city.metro.forEach((m, t) => {
    if (!m) return;
    const { x, y } = cornerAt(m[0]);
    const star = el('text', { x, y: y + 4, class: 'metro', 'data-metro': t }, '★');
    star.append(el('title', {}, `${nameOf(m[1])}'s ${TRACKS[t][0]} metropolis: +2 Renown, can't be pillaged`));
    layers.knights.append(star);
  });
  for (const [c, p, level, active, fresh] of v.city.knights) {
    const { x, y } = cornerAt(c);
    const g = el('g', { class: `knight p${p}${active ? ' active' : ''}`, 'data-knight': c });
    g.append(el('circle', { cx: x, cy: y, r: 8 }), el('text', { x, y: y + 4 }, String(level)));
    g.append(el('title', {}, `${nameOf(p)}'s ${KNIGHT_NAMES[level]} knight (${active ? (fresh ? 'active from next turn' : 'active') : 'inactive'})`));
    layers.knights.append(g);
  }
  if (v.city.merchant) {
    const [h, owner] = v.city.merchant;
    const c = centre(board.island.hexes[h]);
    const m = el('text', { x: c.x + SIZE * 0.42, y: c.y - SIZE * 0.3, class: `marker merchant p${owner}`, 'data-merchant': h }, 'M');
    m.append(el('title', {}, `${nameOf(owner)}'s merchant: 1 Renown, this hex's resource 2:1 for them`));
    layers.squall.append(m);
  }
}

// The last roll as two dice faces (pips on a 3 × 3 grid)
function dieFace(die, n) {
  die.replaceChildren(...Array.from({ length: 9 }, (_, i) => {
    const pip = document.createElement('span');
    if (PIPS[n].includes(i)) pip.className = 'pip';
    return pip;
  }));
  die.dataset.face = n;
}

// A new roll, big over the board (bug report 10: the turn bar's small dice went unnoticed). The dice tumble
// for a moment, land on the real faces with the total under them in the roller's colour, then fade. It never
// takes a click (pointer-events: none) and, with reduced motion, simply appears and fades.
const ROLL_TUMBLE_MS = 850;
const ROLL_SHOW_MS = 2600;
let rollTimers = [];
function rollShow(seat, dice, total, who) {
  const box = $('roll-show');
  for (const t of rollTimers) clearTimeout(t);
  rollTimers = [];
  askFrom = Date.now() + ROLL_TUMBLE_MS + 900;
  const quiet = still();
  const faces = dice.map(cube);
  const sum = Object.assign(document.createElement('span'), { className: `roll-total p${seat}`, textContent: total });
  const line = Object.assign(document.createElement('span'), { className: 'roll-who', textContent: total === 7 ? `${who} rolled 7: the squall moves!` : `${who} rolled` });
  const row = Object.assign(document.createElement('span'), { className: 'roll-dice' });
  row.append(...faces);
  box.replaceChildren(row, sum, line);
  box.className = `roll-show${total === 7 ? ' seven' : ''}`;
  box.dataset.total = total;
  box.hidden = false;
  // Until the dice land, the turn bar and the text over the board keep the result to themselves
  const land = () => {
    delete document.body.dataset.rolling;
    box.classList.add('landed');
  };
  if (quiet) land();
  else {
    box.classList.add('tumbling');
    document.body.dataset.rolling = 'true';
    faces.forEach((f, k) => throwCube(f, k, ROLL_TUMBLE_MS));
    rollTimers.push(setTimeout(() => { box.classList.remove('tumbling'); land(); }, ROLL_TUMBLE_MS));
  }
  rollTimers.push(setTimeout(() => box.classList.add('leaving'), ROLL_SHOW_MS - 400));
  rollTimers.push(setTimeout(() => { box.hidden = true; box.className = 'roll-show'; }, ROLL_SHOW_MS));
}

function drawDice(v) {
  const box = $('dice');
  const parts = [];
  if (v.event) {
    const [title, text] = EVENT_NAMES[v.event.name] ?? [v.event.name, ''];
    const card = Object.assign(document.createElement('span'), { className: 'event-card', title: text });
    card.append(Object.assign(document.createElement('strong'), { textContent: v.event.number }), ` ${title}`);
    parts.push(card);
    box.setAttribute('aria-label', `Event card: ${v.event.number}, ${title}. ${text}`);
  } else if (v.dice) {
    box.setAttribute('aria-label', `Last roll: ${v.dice[0]} and ${v.dice[1]}, ${v.dice[0] + v.dice[1]}`);
    parts.push(...v.dice.map(n => {
      const die = document.createElement('span');
      die.className = 'die';
      dieFace(die, n);
      return die;
    }), Object.assign(document.createElement('span'), { className: 'total', textContent: v.dice[0] + v.dice[1] }));
    // The city expansion's event die: a ship (the raiders come closer) or a track's gate
    if (v.city && v.city.eventDie !== null) {
      const ship = v.city.eventDie < 3;
      const face = Object.assign(document.createElement('span'), {
        className: `event-die${ship ? ' ship' : ` gate t${v.city.eventDie - 3}`}`,
        textContent: ship ? '⛵' : DECKS[v.city.eventDie - 3][0],
        title: ship ? 'Event die: the raiders come a step closer' : `Event die: the ${DECKS[v.city.eventDie - 3]} gate (red die ${v.dice[0]})`,
      });
      parts.push(face);
    }
  }
  // With a round limit, where the game stands ("15 rounds" during setup)
  if (v.roundLimit) {
    const text = v.round ? `Round ${Math.min(v.round, v.roundLimit)} of ${v.roundLimit}` : `${v.roundLimit} rounds`;
    parts.push(Object.assign(document.createElement('span'), { className: 'round', textContent: text }));
  }
  box.replaceChildren(...parts);
  box.hidden = parts.length === 0;
}

// Right after a roll: the hexes that produced flash, and you see what you got
function showRoll(v, before) {
  // Only for a roll that's new in this update (the same snapshot can be sent again, e.g. when
  // someone opens the page)
  const last = snap.log[snap.log.length - 1];
  const prevLast = before?.log[before.log.length - 1];
  const same = prevLast && JSON.stringify(prevLast) === JSON.stringify(last) && before.log.length === snap.log.length;
  if (!before || !last || last.move !== 'roll' || same) return;
  const total = last.roll;
  for (const t of document.querySelectorAll('.token.flash')) t.classList.remove('flash');
  if (total !== 7) {
    for (const t of document.querySelectorAll(`.token[data-number="${total}"]`)) {
      if (Number(t.dataset.token) === v.squall) continue;
      void t.getBoundingClientRect();   // restart the animation
      t.classList.add('flash');
      shine(layers.fx, hexPoints(board.island.hexes[t.dataset.token]), ROLL_TUMBLE_MS);
    }
  }
  const who = last.seat === v.you ? 'You' : nameOf(last.seat);
  if (v.dice && v.dice[0] + v.dice[1] === total) rollShow(last.seat, v.dice, total, who);
  let text = `${who} rolled ${total}.`;
  if (v.city) text += cityRollText(v, before.view);
  if (total === 7) text += v.city && !v.city.landed ? ' Big hands lose half (no squall before the raiders land).' : ' The squall moves.';
  else if (v.hand && before.view.hand) {
    const cards = view => [...view.hand, ...(view.city?.goods ?? [])];
    const was = cards(before.view);
    const got = cards(v).map((n, k) => n - was[k]);
    const parts = got.map((n, k) => (n > 0 ? `+${n} ${CARD_NAMES[k]}` : null)).filter(Boolean);
    text += parts.length ? ` You got ${parts.join(', ')}.` : ' Nothing for you this time.';
  }
  if (v.short?.length) {
    text += ` The bank ran short of ${v.short.map(r => RESOURCES[r]).join(' and ')}: nobody got ${v.short.length > 1 ? 'those' : 'it'}, unless only one player was owed it (they got what was left).`;
  }
  rollToast(text, last);
  dealOut(v, before.view, total);
}

// ---------- What just happened, as movement ----------

const seatCard = s => document.querySelector(`#players [data-seat="${s}"]`);
// Where a player's cards of a kind are: in your hand, or at anyone else's name
const cardsOf = (s, kind) => (s === snap.view.you && document.querySelector(`#hand .card.r${kind}`)) || seatCard(s);
// A place on the board, in window pixels
function onScreen({ x, y }) {
  const m = $('board').firstElementChild.getScreenCTM();
  return { x: m.a * x + m.e, y: m.d * y + m.f };
}
const cornerHexes = c => {
  const [x, y] = board.corners[c];
  return board.island.hexes.filter(h => CORNERS.some(([dx, dy]) => 2 * h.q + h.r + dx === x && 3 * h.r + dy === y));
};

// Cards on their way to your hand: its counts wait for them to land ({ kind: how many })
let arriving = {};

// After a roll, a card flies from each hex that paid to whoever got it. How many each player got is read from
// the hands (the bank may have run out, a Lodge may have been paid less), never worked out from the board alone.
function dealOut(v, was, total) {
  if (still() || total === 7) return;
  const cards = view => [...view.hand, ...(view.city?.goods ?? [])];
  const mine = v.hand && was.hand ? cards(v).map((n, k) => Math.max(0, n - cards(was)[k])) : null;
  const left = v.players.map((p, s) => Math.max(0, p.cards - was.players[s].cards));
  const paid = [];
  for (const [c, s, kind] of v.buildings) {
    if (!left[s]) continue;
    for (const h of cornerHexes(c)) {
      const k = RESOURCES.indexOf(TERRAIN_RESOURCE[h.terrain]);
      if (h.number !== total || k < 0 || board.island.hexes[v.squall] === h) continue;
      for (let i = 0; i < kind && left[s] > 0; i++) {
        let what = k;
        if (s === v.you && mine) {
          if (!mine[k]) what = mine.findIndex((n, j) => j > 4 && n > 0);   // (a Lodge's second card in a city game)
          if (what < 0) break;
          mine[what]--;
        } else if (v.city && i > 0) what = null;   // which one it was isn't known here: its back
        left[s]--;
        paid.push([s, what, onScreen(centre(h))]);
      }
    }
  }
  arriving = {};
  if (v.hand) for (const [s, k] of paid) if (s === v.you) arriving[k] = (arriving[k] ?? 0) + 1;
  // Once the hand and the players are drawn, further down this update
  queueMicrotask(() => paid.forEach(([s, k, from], i) => {
    fly(from, cardsOf(s, k), k === null ? 'back' : CARD_NAMES[k], {
      delay: ROLL_TUMBLE_MS + 150 + Math.min(i * 90, 900),
      landed: () => {
        if (s === snap.view.you && arriving[k]) { arriving[k]--; drawHand(snap.view); }
        bump(cardsOf(s, k));
      },
    });
  }));
}

// Everything else since the last update: what was paid for a piece, trades, thefts, titles and Renown
function showMoves(v, before) {
  if (!before || still()) return;
  const was = before.view;
  const seen = before.log.at(-1)?.n ?? 0;
  const names = counts => counts.flatMap((n, k) => Array.from({ length: Math.min(n, 4) }, () => k));
  const send = (kinds, from, to, delay = 0) => kinds.forEach((k, i) => fly(from(k), to(k), k === null ? 'back' : CARD_NAMES[k], { delay: delay + i * 80, landed: () => bump(to(k)?.isConnected ? to(k) : null) }));
  // (After this update is drawn, so a card flies to where things are now)
  queueMicrotask(() => {
    const middle = () => $('board').firstElementChild;
    const bank = () => $('tab-trade');
    for (const e of snap.log.filter(x => x.n > seen).slice(-6)) {
      const [word, a, b] = e.move.split(' ');
      const me = e.seat, other = Number(a);
      const swap = (by, to, give, get) => { send(names(give), k => cardsOf(by, k), k => cardsOf(to, k)); send(names(get), k => cardsOf(to, k), k => cardsOf(by, k), 150); };
      const o = was.offer;
      if (['hut', 'lodge', 'path', 'ship'].includes(word) && was.phase === 'main') {
        const at = word === 'hut' || word === 'lodge' ? cornerAt(other) : edgeEnds(other)[0];
        send(names(SHOP.find(i => i.key === word).cost), k => cardsOf(me, k), () => onScreen(at));
      } else if (word === 'trade') {
        send([Number(a)], k => cardsOf(me, k), bank);
        send([Number(b)], bank, k => cardsOf(me, k), 300);
      } else if (word === 'deal' && o) swap(o.by, other, o.give, o.get);
      else if (word === 'accept' && o?.counters[other]) swap(o.by, other, o.counters[other].give, o.counters[other].get);
      else if (word === 'answer' && b === 'yes' && o?.open) swap(o.by, other, o.give, o.get);
      else if (word === 'steal' || word === 'rob') send([null], () => seatCard(other), () => seatCard(me));
      else if (word === 'discard') send(Object.keys(e.lost ?? { [a]: 1 }).map(Number), k => cardsOf(me, k), middle);
      else if (word === 'take' && a < 5) send([Number(a)], middle, k => cardsOf(me, k));
      else if (word === 'buy') fly($('tab-build'), seatCard(me), 'project', { landed: () => bump(seatCard(me)) });
      else if (word === 'play') callout(`${me === v.you ? 'You' : nameOf(me)} played ${projectName(v, a)}`, `p${me}`);
    }
    v.players.forEach((p, s) => {
      const more = p.renown - (was.players[s]?.renown ?? p.renown);
      if (more) floatText(seatCard(s)?.querySelector('.renown'), `${more > 0 ? '+' : '−'}${Math.abs(more)} ★`, more > 0 ? 'good' : 'bad');
    });
    for (const t of v.titles ?? []) {
      const had = (was.titles ?? []).find(x => x.name === t.name)?.holder;
      if (t.holder !== null && t.holder !== undefined && t.holder !== had) callout(`${t.holder === v.you ? 'You take' : `${nameOf(t.holder)} takes`} ${TITLE_NAMES[t.name] ?? t.name}`, `p${t.holder}`);
    }
  });
}

// The event die's news: the raiders' step or landing, and who drew progress cards
function cityRollText(v, was) {
  const c = v.city;
  if (c.eventDie === null) return '';
  if (c.eventDie < 3) {
    if (c.raiders === 0 && was.city && was.city.raiders > 0) {
      const [strength, defence, won] = c.lastRaid ?? [0, 0, 0];
      return won
        ? ` The raiders landed (${strength} against ${defence}) and pillaged the weakest defenders.`
        : ` The raiders landed (${strength} against ${defence}) and were driven off.`;
    }
    return ` The raiders came closer (${c.raiders} of ${c.raidersAt}).`;
  }
  const deck = DECKS[c.eventDie - 3];
  const who = c.drawn.map(([s]) => (s === v.you ? 'you' : nameOf(s)));
  return who.length ? ` ${deck} gate: ${who.join(', ')} drew a progress card.` : ` ${deck} gate: nobody drew.`;
}

let toastTimer = null;
// The last roll's text stays over the board until that player ends the turn (bug report 17): { text, n, seat },
// n being the roll's log number
let rollNote = null;

// A passing note, for 4 s; then the roll's text again while its turn lasts
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastTimer = null;
    if (rollNote) t.textContent = rollNote.text;
    else t.hidden = true;
  }, 4000);
}

function rollToast(text, entry) {
  rollNote = { text, n: entry.n, seat: entry.seat };
  clearTimeout(toastTimer);
  toastTimer = null;
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
}

// The roll's turn is over once the roller ends it (or the game ends): its text goes
function rollNoteDone(v) {
  if (!rollNote) return;
  if (v.phase !== 'over' && !snap.log.some(e => e.n > rollNote.n && e.seat === rollNote.seat && e.move === 'end')) return;
  rollNote = null;
  if (!toastTimer) $('toast').hidden = true;   // (a passing note still showing goes at its own time)
}

// Clickable spots for the legal moves that are places on the board
function drawTargets(v) {
  layers.targets.replaceChildren();
  layers.ghost.replaceChildren();
  // On your main turn, only what you picked in the shop lights up; in setup, Road Crew's free
  // Paths and squall moves, every spot does
  // (Placing a market you took is always shown: it isn't bought in the shop)
  const moves = v.phase === 'main' ? legal().filter(m => (mode && m.startsWith(`${mode} `)) || m.startsWith('placemarket ')) : legal();
  // Two-step moves: first what moves (a ship, a knight, a number), then where it goes. A decision with
  // only one starting point (a displaced knight) skips the first step.
  // The exploration expansion's movement phase: pick a ship, then its edge; settling, crews and pickups
  if (v.explore && moves.some(m => m.startsWith('sail '))) {
    const sails = moves.filter(m => m.startsWith('sail ')).map(m => m.split(' ').slice(1).map(Number));
    if (moveFrom !== null && !sails.some(([i]) => i === moveFrom)) moveFrom = null; // (that ship has sailed)
    if (moveFrom === null) {
      for (const i of [...new Set(sails.map(([i]) => i))]) {
        const t = targetShape('edge', v.explore.ships[i][1], ' from', true);
        t.dataset.sail = i;
        t.append(el('title', {}, 'Move this ship'));
        t.addEventListener('click', () => { moveFrom = i; render(snap); });
        layers.targets.append(t);
      }
    } else {
      for (const [, e] of sails.filter(([i]) => i === moveFrom)) {
        const t = targetShape('edge', e, '', true);
        t.dataset.move = `sail ${moveFrom} ${e}`;
        t.append(el('title', {}, 'Sail here'));
        layers.targets.append(t);
      }
    }
  }
  if (v.explore) {
    for (const m of moves) {
      const [w, a, b] = m.split(' ');
      if (w === 'settle') {
        const t = targetShape('corner', Number(b));
        t.dataset.move = m;
        t.append(el('title', {}, 'Found a Hut here (the settler and ship go home)'));
        layers.targets.append(t);
      } else if (w === 'crewashore' || w === 'takehaul' || w === 'takesack' || w === 'pirateplace') {
        const t = targetShape('hex', Number(w === 'pirateplace' ? a : b));
        t.dataset.move = m;
        t.append(el('title', {}, { crewashore: 'Put a crew ashore here', takehaul: 'Take the fish haul', takesack: 'Take your spice sack', pirateplace: 'Put your pirate ship here' }[w]));
        layers.targets.append(t);
      } else if (w === 'buildship' || w === 'harbour') {
        const t = w === 'harbour' ? targetShape('corner', Number(a)) : targetShape('edge', Number(a), '', true);
        if (v.phase === 'main' && mode !== w) continue;
        t.dataset.move = m;
        t.append(el('title', {}, w === 'harbour' ? 'A harbour here' : 'A ship here'));
        layers.targets.append(t);
      }
    }
  }
  // (A knight's Grain run counts as the same move; Skip isn't a place)
  const fam = w => (w === 'guardrun' ? 'guardmove' : w);
  const placed = moves.filter(m => m !== 'skip');
  const word = TWO_STEP[mode] ? mode : placed.length && placed.every(m => TWO_STEP[fam(m.split(' ')[0])] && fam(m.split(' ')[0]) === fam(placed[0].split(' ')[0])) ? fam(placed[0].split(' ')[0]) : null;
  if (word) {
    const pairs = placed.filter(m => fam(m.split(' ')[0]) === word).map(m => m.split(' ').slice(1).map(Number));
    const sent = (a, b) => (placed.includes(`${word} ${a} ${b}`) ? word : 'guardrun');
    const starts = [...new Set(pairs.map(([a]) => a))];
    const from = moveFrom ?? (starts.length === 1 && word !== 'swap' ? starts[0] : null);
    const lit = from === null ? starts : pairs.filter(([a]) => a === from).map(([, b]) => b);
    const [kind, first, second] = TWO_STEP[word];
    for (const n of lit) {
      const t = targetShape(kind, n, from === null ? ' from' : '', word === 'moveship');
      t.dataset[word] = n;
      t.append(el('title', {}, from === null ? first : second));
      const pick = () => {
        if (from === null) { moveFrom = n; render(snap); } else { moveFrom = null; send(`${sent(from, n)} ${from} ${n}`); }
      };
      t.addEventListener('click', pick);
      t.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') pick(); });
      layers.targets.append(t);
    }
    return;
  }
  for (const m of moves) {
    const [word, n] = m.split(' ');
    if (word === 'hut' || word === 'lodge') {
      const { x, y } = cornerAt(Number(n));
      // A Lodge spot is a ring big enough to surround the Hut it upgrades
      const t = el('circle', { cx: x, cy: y, r: word === 'lodge' ? 13 : 9, class: `target corner ${word}`, 'data-move': m, tabindex: 0 });
      t.append(el('title', {}, word === 'hut' ? 'Build a Hut here' : 'Upgrade to a Lodge'));
      layers.targets.append(t);
    } else if (word === 'path') {
      const [a, b] = edgeEnds(Number(n));
      const t = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'target edge', 'data-move': m, 'data-edge-target': n, tabindex: 0 });
      t.append(el('title', {}, 'Build a Path here'));
      layers.targets.append(t);
    } else if (word === 'neutralhut') {
      const { x, y } = cornerAt(Number(m.split(' ')[2]));
      const t = el('circle', { cx: x, cy: y, r: 9, class: 'target corner', 'data-move': m, tabindex: 0 });
      t.append(el('title', {}, 'A Hut for the neutral colour'));
      layers.targets.append(t);
    } else if (word === 'placemarket') {
      const [a, b] = edgeEnds(Number(n));
      const t = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'target edge', 'data-move': m, tabindex: 0 });
      t.append(el('title', {}, 'Place your market here'));
      layers.targets.append(t);
    } else if (word === 'neutralpath' || word === 'damage' || word === 'repair') {
      const e = Number(m.split(' ')[word === 'neutralpath' ? 2 : 1]);
      const [a, b] = edgeEnds(e);
      const t = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'target edge', 'data-move': m, 'data-edge-target': e, tabindex: 0 });
      t.append(el('title', {}, word === 'damage' ? 'Damage this Path' : word === 'repair' ? 'Repair this Path' : 'A Path for the neutral colour'));
      layers.targets.append(t);
    } else if (word === 'ship') {
      // Drawn a little toward the sea, so a coastal edge's Path and ship spots don't overlap
      const [a, b] = seaEdgeEnds(Number(n));
      const t = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'target edge sea', 'data-move': m, 'data-edge-target': n, tabindex: 0 });
      t.append(el('title', {}, 'Build a ship here'));
      layers.targets.append(t);
    } else if (CORNER_WORDS[word]) {
      const t = targetShape('corner', Number(n));
      t.dataset.move = m;
      t.append(el('title', {}, CORNER_WORDS[word]));
      layers.targets.append(t);
    } else if (word === 'capture') {
      const t = targetShape('hex', Number(n));
      t.dataset.move = m;
      t.append(el('title', {}, 'Take a raider prisoner here'));
      layers.targets.append(t);
    } else if (word === 'placeguard') {
      const t = targetShape('edge', Number(n));
      t.dataset.move = m;
      t.append(el('title', {}, 'Place a knight here'));
      layers.targets.append(t);
    } else if (word === 'wagon') {
      const t = targetShape('edge', Number(n));
      t.dataset.move = m;
      t.append(el('title', {}, 'Put the wagon here'));
      layers.targets.append(t);
    } else if (word === 'bridge') {
      const t = targetShape('edge', Number(n));
      t.dataset.move = m;
      t.append(el('title', {}, 'Build a bridge here'));
      layers.targets.append(t);
    } else if (word === 'removepath') {
      const t = targetShape('edge', Number(n));
      t.dataset.move = m;
      t.append(el('title', {}, 'Remove this Path'));
      layers.targets.append(t);
    } else if (word === 'merchant') {
      const t = targetShape('hex', Number(n));
      t.dataset.move = m;
      t.append(el('title', {}, 'Place the merchant here'));
      layers.targets.append(t);
    } else if (word === 'squall' || word === 'pirate') {
      const h = board.island.hexes[Number(n)];
      const t = el('polygon', { points: hexPoints(h), class: 'target hex-target', 'data-move': m, tabindex: 0 });
      t.append(el('title', {}, word === 'squall' ? 'Move the squall here' : 'Move the pirate here'));
      layers.targets.append(t);
    }
  }
  for (const t of layers.targets.querySelectorAll('[data-move]')) {
    t.addEventListener('click', () => send(t.dataset.move));
    t.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') send(t.dataset.move); });
  }
}

// ---------- Placing a piece: a preview under the pointer, and dragging from the shop ----------

const PLACED = { hut: 'corner', lodge: 'corner', path: 'edge', ship: 'edge' };

// The piece as it would stand on a lit spot, see-through
function preview(target) {
  layers.ghost.replaceChildren();
  const [word, n] = (target?.dataset.move ?? '').split(' ');
  if (!PLACED[word] || snap.view.you === null) return;
  const mine = `p${snap.view.you}`;
  if (PLACED[word] === 'corner') {
    const { x, y } = cornerAt(Number(n));
    layers.ghost.append(piece(word, x, y, `figure ${mine}`));
    return;
  }
  const [a, b] = edgeEnds(Number(n));
  if (word === 'ship') layers.ghost.append(piece('ship', (a.x + b.x) / 2, (a.y + b.y) / 2 - 2, `figure ${mine}`));
  else layers.ghost.append(el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `figure-line ${mine}` }));
}
function previewPieces() {
  const show = e => preview(e.target.closest('.target'));
  layers.targets.addEventListener('pointerover', show);
  layers.targets.addEventListener('focusin', show);
  layers.targets.addEventListener('pointerout', () => layers.ghost.replaceChildren());
  layers.targets.addEventListener('focusout', () => layers.ghost.replaceChildren());
}

// Dragging with a mouse or pen: the spots light up as the piece leaves the shop, it snaps to the nearest one, and
// letting go there builds it. Let go over the shop to put it back; anywhere else the piece stays picked, to
// click a spot. By touch the shop scrolls instead, and a tap on Build, then on a spot, does the same.
const DRAG_FROM = 7, SNAP = 46;   // pixels
function dragFromShop(down) {
  const row = down.target.closest('.shop-item');
  const key = row?.querySelector('[data-build]:enabled')?.dataset.build;
  if (!key || TWO_STEP[key] || down.button !== 0 || down.pointerType === 'touch' || mode === key) return;
  let held = null, near = null;
  const nearest = e => {
    let best = null, least = SNAP;
    for (const t of layers.targets.querySelectorAll('[data-move]')) {
      const r = t.getBoundingClientRect();
      const d = Math.hypot(r.x + r.width / 2 - e.clientX, r.y + r.height / 2 - e.clientY);
      if (d < least) { least = d; best = t; }
    }
    return best;
  };
  const move = e => {
    if (!held) {
      if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < DRAG_FROM) return;
      mode = key;
      moveFrom = null;
      render(snap);
      held = Object.assign(document.createElement('div'), { className: 'held-piece' });
      held.append(shopIcon(key));
      $('fx').append(held);
      document.body.classList.add('dragging');
    }
    near = nearest(e);
    for (const t of layers.targets.children) t.classList.toggle('near', t === near);
    preview(near);
    held.classList.toggle('snapped', !!near);
    held.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -70%)`;
  };
  const end = (e, dropped) => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', cancel);
    if (!held) return;
    held.remove();
    document.body.classList.remove('dragging');
    // The click that follows letting go isn't one on the shop's button
    const swallow = c => { c.stopPropagation(); c.preventDefault(); };
    document.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener('click', swallow, { capture: true }), 0);
    near = dropped && mode === key ? nearest(e) : null;
    if (near) send(near.dataset.move);
    else if (!dropped || document.elementFromPoint(e.clientX, e.clientY)?.closest('.dock')) mode = null;
    render(snap);
  };
  const up = e => end(e, true), cancel = e => end(e, false);
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', cancel);
}

// Moves picked in two steps: [what kind of spot, the first step's tip, the second's]
const TWO_STEP = {
  moveship: ['edge', 'Move this ship', 'Move the ship here'],
  knightmove: ['corner', 'Move this knight', 'Move the knight here'],
  displace: ['corner', 'Use this knight', 'Push off this knight'],
  swap: ['hex', 'Swap this number', 'with this one'],
  moveraider: ['hex', 'Move a raider from here', 'Move it here'],
  guardmove: ['edge', 'Move this knight', 'Move it here (4 or 5 steps cost a Grain)'],
  barbarianto: ['edge', 'Move this raider', 'Put it here'],
};
// Moves on a corner (the city expansion), with their tips
const CORNER_WORDS = {
  wall: 'Build a wall under this Lodge',
  recruit: 'A knight here',
  promote: 'Promote this knight',
  activate: 'Activate this knight',
  chase: 'This knight chases the squall',
  pillage: 'The raiders take this Lodge',
  expel: 'Push off this knight',
  removeknight: 'Remove this knight',
  wagonstep: 'Move your wagon here',
};
function targetShape(kind, n, extra = '', sea = false) {
  if (kind === 'corner') {
    const { x, y } = cornerAt(n);
    return el('circle', { cx: x, cy: y, r: 11, class: `target corner${extra}`, tabindex: 0 });
  }
  if (kind === 'hex') return el('polygon', { points: hexPoints(board.island.hexes[n]), class: `target hex-target${extra}`, tabindex: 0 });
  const [a, b] = sea ? seaEdgeEnds(n) : edgeEnds(n);
  return el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `target edge${sea ? ' sea' : ''}${extra}`, tabindex: 0 });
}

// An edge's ends moved a few pixels toward its sea hex (ship spots next to a Path spot on the coast)
function seaEdgeEnds(e) {
  const [a, b] = edgeEnds(e);
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  let near = null, best = Infinity;
  for (const h of board.island.hexes) {
    if (h.terrain !== 'sea') continue;
    const c = centre(h);
    const d = (c.x - mid.x) ** 2 + (c.y - mid.y) ** 2;
    if (d < best) { best = d; near = c; }
  }
  if (!near) return [a, b];
  const len = Math.hypot(near.x - mid.x, near.y - mid.y) || 1;
  const dx = (near.x - mid.x) / len * 5, dy = (near.y - mid.y) / len * 5;
  return [{ x: a.x + dx, y: a.y + dy }, { x: b.x + dx, y: b.y + dy }];
}

function status(v) {
  if (v.phase === 'over') {
    const limit = v.byRounds ? `The ${v.roundLimit} rounds are up. ` : v.clothEnded ? 'Five villages have run out of cloth. ' : '';
    if (v.winner === null) return `${limit}It's a draw: equal ${v.clothEnded ? 'Renown and cloth' : 'Renown and Lodges'} at the top.`;
    return limit + (v.winner === v.you ? `You win with ${v.players[v.winner].renown} Renown!` : `${nameOf(v.winner)} wins with ${v.players[v.winner].renown} Renown.`);
  }
  const who = v.toAct === v.you ? 'You' : nameOf(v.toAct);
  const mine = v.toAct === v.you;
  switch (v.phase) {
    case 'setupHut': return mine ? 'Setup: place a Hut on a lit corner.' : `Setup: ${who} is placing a Hut.`;
    case 'setupPath': return mine ? (v.pirate !== null ? 'Setup: place a Path next to your new Hut, or a ship on the coast (dashed spots).' : 'Setup: place a Path next to your new Hut.') : `Setup: ${who} is placing a Path.`;
    case 'preRoll': return mine ? (v.city ? `Your turn: roll the dice${legal().some(m => m.startsWith('fixedroll')) ? ' (or use Fixed Roll in the City tab)' : ''}.` : 'Your turn: roll the dice (or play a project first).') : `${who}'s turn.`;
    case 'discard': return mine ? (v.lastRoll === 7 ? `A 7! You hold too many cards: choose ${v.players[v.you].discard} more to lose.` : `Choose ${v.players[v.you].discard} more cards to lose.`) : `${who} is choosing cards to lose.`;
    case 'moveSquall': return mine ? (v.pirate !== null ? 'Move the squall (a lit land hex) or the pirate (a lit sea hex).' : 'Move the squall: click a lit hex.') : `${who} is moving the ${v.pirate !== null ? 'squall or the pirate' : 'squall'}.`;
    case 'gold': return mine ? 'A gold field paid you: choose a resource.' : `${who} is choosing resources from a gold field.`;
    case 'pick': return mine ? 'The event card gives you a resource: choose one.' : `${who} is choosing a resource.`;
    case 'gift': return mine ? 'The event card: choose a card to give.' : `${who} is choosing a card to give.`;
    case 'rob': return mine ? 'The event card lets you rob someone: choose who.' : `${who} is choosing who to rob.`;
    case 'damage': return mine ? 'Earthquake: click one of your Paths to damage.' : `${who} is choosing a Path to damage.`;
    case 'neutral': return mine ? 'Now build one for a neutral colour: click a lit spot.' : `${who} is building for a neutral colour.`;
    case 'secondRoll': return mine ? 'Roll again: two productions a turn (the second a different number).' : `${who} is rolling again.`;
    case 'steal': return mine ? 'Choose who to steal a card from.' : `${who} is choosing who to steal from.`;
    // 5-6 players: the player 3 seats on builds after each turn (no roll, no trading with players)
    case 'main': if (v.paired) return mine ? `Your extra build phase (after ${nameOf(v.turnOf)}'s turn): build, buy or play a project, trade with the bank or markets (not with players), then end it.` : `${who} has an extra build phase after ${nameOf(v.turnOf)}'s turn.`;
      if (mine && v.city && !legal().includes('end')) return 'You hold more than 4 progress cards: play or drop one in the City tab before ending your turn.';
      return mine ? `You rolled ${v.lastRoll}. Pick something to build, trade or buy, then end your turn.` : `${who} rolled ${v.lastRoll}.`;
    case 'freeBuild': return mine ? (v.pirate !== null ? 'Road Crew: place a free Path or ship.' : 'Road Crew: place a free Path.') : `${who} is placing free Paths.`;
    case 'harvest': return mine ? 'Good Harvest: take a resource.' : `${who} is taking resources.`;
    case 'marketDay': return mine ? 'Market Day: choose the resource everyone else hands over.' : `${who} is calling a Market Day.`;
    // The city expansion's decisions
    case 'dropProgress': return mine ? 'You hold more than 4 progress cards: drop one.' : `${who} is dropping a progress card.`;
    case 'pillage': return mine ? 'The raiders won: click the Lodge they take (it becomes a Hut).' : `The raiders are pillaging ${who === 'You' ? 'you' : `${who}'s`} Lodge.`;
    case 'displaced': return mine ? 'Your knight was pushed off: click where it goes.' : `${who} is moving a displaced knight.`;
    case 'drawCard': return mine ? 'You tied as the best defender: draw a progress card from a deck.' : `${who} is drawing a progress card.`;
    case 'name': return mine ? 'Name a card kind for your progress card.' : `${who} is naming a card kind.`;
    case 'target': return mine ? 'Choose a player for your progress card.' : `${who} is choosing a player.`;
    case 'takeCards': return mine ? 'Guild Dues: take cards of your choice.' : `${who} is taking cards (Guild Dues).`;
    case 'spy': return mine ? `Spy: their progress cards are ${v.city.spied.map(cardName).join(', ')}. Take one, or none.` : `${who} is spying.`;
    case 'harbour': return mine ? 'Harbour Deal: offer a resource to each player with commodities (they pay a commodity), or stop.' : `${who} is making Harbour Deals.`;
    case 'payGoods': return mine ? 'Harbour Deal: give a commodity of your choice back.' : `${who} is paying a commodity.`;
    case 'smith': return mine ? 'Smithing: click a knight to promote for free, or stop.' : `${who} is promoting knights.`;
    case 'freeWall': return mine ? 'Engineer: click a Lodge for a free wall.' : `${who} is building a free wall.`;
    case 'swap': return mine ? 'Number Swap: click two hexes to swap their numbers.' : `${who} is swapping numbers.`;
    case 'placeMerchant': return mine ? 'Merchant: click a hex by your building.' : `${who} is placing the merchant.`;
    case 'removePath': return mine ? 'Diplomacy: click an open Path to remove.' : `${who} is removing a Path.`;
    case 'expel': return mine ? 'Intrigue: click a knight touching your Paths to push it off.' : `${who} is pushing off a knight.`;
    case 'giveUpKnight': return mine ? 'Treason: click one of your knights to remove.' : `${who} is removing a knight (Treason).`;
    case 'treasonKnight': return mine ? 'Treason: place a knight of yours (no stronger), or skip.' : `${who} is placing a knight.`;
    // Merchant trains
    case 'bid': return mine ? `A wagon to place: bid Fish and Grain (spent) for the say in where it goes. Bids so far: ${v.trains.bids.map((b, s) => `${nameOf(s)} ${b}`).join(', ')}.` : `Wagon vote: ${who} is bidding.`;
    case 'placeWagon': return mine ? 'You won the vote: click where the wagon goes.' : `${who} is placing the wagon.`;
    // Raider attack
    case 'capture': return mine ? 'Capture: click a coastal hex to take a raider prisoner.' : `${who} is capturing a raider.`;
    case 'placeGuard': return mine ? 'Click an edge for your new knight.' : `${who} is placing a knight.`;
    case 'moveRaider': return mine ? 'Turncoat: move a raider from one coastal hex to another (click the two hexes).' : `${who} is moving raiders.`;
    case 'sail': return mine ? 'Movement phase: click a ship, then where it sails (4 edges; a ship by a hidden hex explores it). Ships act where they are: settle, crews ashore, take or deliver cargo. Then end the phase.' : `${who} is sailing.`;
    case 'piratePlace': return mine ? 'Put your pirate ship on a sea hex (not by the start island); you rob a ship owner there.' : `${who} is placing their pirate ship.`;
    case 'drive': return mine ? `End of turn: move your wagon (click a lit corner; ${v.traders.mp} move points left). A works ends the move: deliver what it wants, take one of its goods.` : `${who} is moving their wagon.`;
    case 'moveBarbarian': return mine ? 'Move a raider: click it, then a free edge (landing on a Path robs its owner, unless you drove it off).' : `${who} is moving a raider.`;
    case 'moveGuards': return mine ? 'End of turn: move your knights (click one, then where it goes), then Done. Knights on the Keep must move.' : `${who} is moving knights.`;
    default: return '';
  }
}

function button(text, move, extra = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (extra) b.className = extra;
  const kind = /^card r(\d)$/.exec(extra)?.[1];
  if (kind) b.prepend(icon(CARD_NAMES[kind]));
  b.dataset.move = move;
  b.addEventListener('click', () => send(move));
  return b;
}

// Buttons for the legal moves that aren't places on the board
function drawChoices(v) {
  const box = $('choices');
  box.replaceChildren();
  const moves = legal();
  for (const m of moves) {
    const [word, n] = m.split(' ');
    if (word === 'roll') box.append(button('Roll the dice', m, 'primary'));
    if (word === 'discard') box.append(button(`Lose ${CARD_NAMES[n]} (${held(v, Number(n))})`, m, `card r${n}`));
    if (word === 'take') box.append(button(v.phase === 'marketDay' ? `Take everyone's ${RESOURCES[n]}` : `Take ${RESOURCES[n]}`, m, `card r${n}`));
    // The city expansion
    if (word === 'choose') box.append(button(chooseLabel(v, Number(n)), m));
    if (word === 'takecard') box.append(button(`Take a ${CARD_NAMES[m.split(' ')[2]]}`, m));
    if (word === 'takeprogress') box.append(button(`Take ${cardName(m.split(' ')[2])}`, m));
    if (word === 'dropcard' && v.phase !== 'main') box.append(button(`Drop ${cardName(n)}`, m));
    if (word === 'skip') box.append(button(v.phase === 'treasonKnight' ? 'Place no knight' : v.phase === 'spy' ? 'Take nothing' : v.phase === 'moveGuards' ? 'Done moving knights' : v.phase === 'drive' ? 'Stop the wagon' : v.phase === 'sail' ? 'End the movement phase' : 'Done', m));
    // The exploration expansion
    if (word === 'cargo') {
      const [, i, k] = m.split(' ').map(Number);
      box.append(button(`${k === 1 ? 'Settler (Timber, Grain, Copper, Fish)' : 'Crew (Fish, Stone)'} onto ship ${i + 1}`, m));
    }
    if (word === 'fastgold') box.append(button(`Fast Gold: a ${RESOURCES[n]} for a coin`, m));
    if (word === 'dropcargo') box.append(button(`Send ship ${Number(n) + 1}'s cargo home`, m));
    if (word === 'deliver') box.append(button(`Deliver at the Council (ship ${Number(n) + 1})`, m, 'primary'));
    if (word === 'fishdie') box.append(button('Roll for a fish haul', m));
    if (word === 'sailfar') box.append(button(`A Fish: ship ${Number(n) + 1} sails 6`, m));
    if (word === 'chase-pirate') box.append(button(`Ship ${Number(n) + 1}: try to chase the pirate ship (a 6)`, m));
    // Traders and raiders: the wagon
    if (word === 'driveoff') box.append(button(`Try to drive off the raider (a die of ${DRIVE_FROM[v.traders.wagons[v.you][1]]} or more)`, m));
    if (word === 'boost') box.append(button('Spend a Grain: 2 more move points', m));
    if (word === 'upgradewagon') box.append(button(`Upgrade your wagon (${cardsText(WAGON_UPGRADES[v.traders.wagons[v.you][1]])})`, m));
    // Merchant trains' vote: pick a bid of Fish and Grain (drawn once, below)
    if (word === 'bid' && !box.querySelector('.bid-pick')) box.append(bidPicker(v));
    // Fishing: spend fish, pass the old boot
    if (word === 'fish') box.append(button(`${v.fishing.costs[n]} fish: ${FISH_ACTIONS[n]}`, m));
    if (word === 'giveboot') box.append(button(`Give ${nameOf(Number(n))} the old boot`, m));
    if (word === 'steal') box.append(button(`Steal from ${nameOf(Number(n))} (${v.players[n].cards} cards)`, m));
    // Event cards and the two-player variant
    if (word === 'gift') box.append(button(v.phase === 'harbour' ? `Offer ${nameOf(Number(n))} a ${CARD_NAMES[m.split(' ')[2]]}` : `Give ${nameOf(Number(n))} a ${CARD_NAMES[m.split(' ')[2]]}`, m));
    if (word === 'rob') box.append(button(`Rob ${nameOf(Number(n))} (${v.players[n].cards} cards)`, m));
    if (word === 'cashpilot') box.append(button('Cash in a played Pilot (+2 trade tokens)', m));
    if (word === 'forcetrade') box.append(button(`Forced trade (${v.players[v.you].renown <= v.players[1 - v.you].renown ? 1 : 2} token)`, m));
    if (word === 'squallhome') box.append(button('Send the squall to the Dunes (trade tokens)', m));
    // Projects are played from Your projects, under the hand (drawMyProjects)
  }
  if (moves.includes('end')) box.append(button('End turn', 'end', 'primary'));
  // An offer to you, or yours: back to its window, if you closed it
  if (v.offer && v.you !== null && (v.offer.by === v.you || moves.some(m => m.startsWith('answer ')))) {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: v.offer.by === v.you ? 'See your offer' : 'See the trade offer' });
    if (v.offer.by !== v.you) b.className = 'primary';
    b.addEventListener('click', () => { offerPane = true; openTrade(); });
    box.prepend(b);
  }
}

// Where the choices show: in the middle of the screen (#ask) when the game waits for an answer that is
// only buttons, in the turn bar when the answer is on the board (the popup would cover it) or when you're
// free to do other things first (these phases). "Look at the board" puts a question in the bar until the next one.
const BAR_PHASES = new Set(['main', 'sail', 'drive', 'moveGuards']);
const ASK_TITLES = { preRoll: 'Your turn!', secondRoll: 'Roll again!', discard: 'Lose cards', steal: 'Steal a card', rob: 'Rob someone', gold: 'Take a resource', pick: 'Take a resource', harvest: 'Good Harvest', marketDay: 'Market Day', bid: 'Wagon vote' };
let askAway = '';     // the phase whose question was put away
let askFrom = 0;      // no question before this time: the last roll is still being shown
let askTimer = null;
function placeChoices(v) {
  clearTimeout(askTimer);
  const box = $('choices'), ask = $('ask');
  const rolling = v.phase === 'preRoll' || v.phase === 'secondRoll';
  const wanted = v.toAct === v.you && v.phase !== 'over' && box.childElementCount > 0 && !BAR_PHASES.has(v.phase)
    && (rolling || !layers.targets.childElementCount);
  if (!wanted || askAway !== v.phase) askAway = '';
  const popup = wanted && !askAway;
  const home = popup ? $('ask-choices') : $('turnbar');
  if (box.parentElement !== home) home.append(box);
  const wait = askFrom - Date.now();
  ask.hidden = !popup || wait > 0;
  if (!popup) return;
  if (wait > 0) { askTimer = setTimeout(() => placeChoices(snap.view), wait); return; }
  $('roll-show').hidden = true;
  $('ask-title').textContent = ASK_TITLES[v.phase] ?? 'Your decision';
  $('ask-text').textContent = status(v).replace(/^Your turn: r/, 'R');
  ask.dataset.phase = v.phase;
  $('ask-dice').hidden = !rolling || !!v.event;
  if (rolling && !$('ask-dice').childElementCount) {
    $('ask-dice').append(...[5, 6].map(n => {
      const die = Object.assign(document.createElement('span'), { className: 'die' });
      dieFace(die, n);
      return die;
    }));
  }
}

// Merchant trains: the vote's bid, as Fish and Grain steppers and a Bid button
const bidPick = { f: 0, g: 0 };
function bidPicker(v) {
  const moves = legal().filter(m => m.startsWith('bid '));
  const max = [0, 0];
  for (const m of moves) {
    const [, f, g] = m.split(' ').map(Number);
    max[0] = Math.max(max[0], f);
    max[1] = Math.max(max[1], g);
  }
  bidPick.f = Math.min(bidPick.f, max[0]);
  bidPick.g = Math.min(bidPick.g, max[1]);
  const wrap = document.createElement('span');
  wrap.className = 'bid-pick';
  const n = bidPick.f + bidPick.g;
  wrap.append(button(n ? `Bid ${n}` : 'Bid nothing', `bid ${bidPick.f} ${bidPick.g}`, 'primary'));
  for (const [k, name, i] of [['f', 'Fish', 0], ['g', 'Grain', 1]]) {
    const less = Object.assign(document.createElement('button'), { type: 'button', textContent: '−', disabled: bidPick[k] === 0 });
    less.setAttribute('aria-label', `One less ${name}`);
    less.addEventListener('click', () => { bidPick[k]--; drawChoices(snap.view); });
    const more = Object.assign(document.createElement('button'), { type: 'button', textContent: '+', disabled: bidPick[k] >= max[i] });
    more.setAttribute('aria-label', `One more ${name}`);
    more.addEventListener('click', () => { bidPick[k]++; drawChoices(snap.view); });
    wrap.append(less, Object.assign(document.createElement('span'), { textContent: ` ${name} ${bidPick[k]} ` }), more);
  }
  return wrap;
}

// Traders and raiders' wagon board (engine traders.rs DRIVE_FROM, UPGRADES)
const DRIVE_FROM = [7, 6, 5, 4, 3];
const WAGON_UPGRADES = [[1, 1, 0, 0, 1], [1, 1, 0, 0, 0], [2, 1, 0, 0, 1], [2, 1, 0, 0, 1]];

// Raider attack's orders (engine raiders.rs ORDERS)
const ORDER_NAMES = { capture: 'Capture', knighthood: 'Knighthood', swiftKnight: 'Swift Knight', turncoat: 'Turncoat' };

// Fishing's spending (engine fishing.rs FISH_COSTS order)
const FISH_ACTIONS = ['send the squall off the island', 'steal a card', 'take a resource', 'a free Path', 'a free project'];

// What a "choose" picks, by the decision: a deck, a card kind or a player
function chooseLabel(v, x) {
  switch (v.phase) {
    case 'drawCard': return `Draw a ${DECKS[x]} card (${v.city.decks[x]} left)`;
    case 'name': return `Name ${CARD_NAMES[x]}`;
    default: return `Choose ${nameOf(x)}`;
  }
}

// Your projects, under your hand: each one, and a Use button on those you can play now. Projects
// bought this turn wait for your next turn; a Lighthouse is never played, it counts at once.
// Traders and raiders call the projects by their own names
const projectName = (v, k) => (v.traders ? { pilot: 'Knight', harvest: 'Swift Journey', lighthouse: 'Renown', roadCrew: 'Path Builders' }[k] ?? PROJECTS[k] : PROJECTS[k]);
function drawMyProjects(v) {
  const held = v.players[v.you].projects;
  const any = held && held.some(n => n > 0);
  $('my-projects').hidden = !any;
  if (!any) return;
  const keys = Object.keys(PROJECTS);
  const items = [];
  keys.forEach((k, i) => {
    for (let n = 0; n < held[i]; n++) {
      const li = document.createElement('li');
      li.className = `my-project ${k}`;
      const name = document.createElement('strong');
      name.textContent = projectName(v, k);
      const when = document.createElement('span');
      const fresh = n < (v.bought?.[i] ?? 0);
      const usable = !fresh && legal().includes(`play ${k}`);
      if (k === 'lighthouse') when.textContent = '1 Renown, counted';
      else if (usable) when.textContent = PROJECT_HELP[k];
      else if (fresh) when.textContent = 'Playable from your next turn';
      else when.textContent = 'Playable on your turn (one project a turn)';
      when.className = 'when';
      li.title = PROJECT_HELP[k];
      const text = document.createElement('div');
      text.className = 'text';
      text.append(name, when);
      li.append(text);
      if (usable) {
        li.classList.add('usable');
        li.append(button('Use', `play ${k}`, 'use'));
      }
      items.push(li);
    }
  });
  $('my-projects-list').replaceChildren(...items);
}

// Right after you buy a project: what you drew
function showBought(v, before) {
  if (!before || v.you === null) return;
  const now = v.players[v.you].projects, was = before.view.players[v.you]?.projects;
  if (!now || !was) return;
  const last = snap.log[snap.log.length - 1];
  if (!last || last.seat !== v.you || !last.move.startsWith('buy ')) return;
  const i = now.findIndex((n, r) => n > was[r]);
  if (i < 0) return;
  const k = Object.keys(PROJECTS)[i];
  toast(k === 'lighthouse'
    ? 'You drew a Lighthouse: +1 Renown, counted now.'
    : `You drew a ${projectName(v, k)}: ${PROJECT_HELP[k].toLowerCase()}. Playable from your next turn.`);
}

// ---------- The Build shop ----------

const SHOP = [
  { key: 'path', name: 'Path', cost: [1, 0, 0, 1, 0], piece: 0, note: 'Joins your buildings' },
  { key: 'hut', name: 'Hut', cost: [1, 0, 1, 1, 1], piece: 1, note: '1 Renown' },
  { key: 'lodge', name: 'Lodge', cost: [0, 3, 2, 0, 0], piece: 2, note: '2 Renown, upgrades a Hut' },
  // The sea expansion only
  { key: 'repair', name: 'Repair a Path', cost: [1, 0, 0, 1, 0], piece: 0, note: 'An earthquake damaged it: no new Paths until it\'s repaired', repair: true },
  { key: 'ship', name: 'Ship', cost: [1, 0, 0, 0, 1], piece: 3, note: 'Sails on from your buildings and ships', sea: true },
  { key: 'moveship', name: 'Move a ship', cost: [0, 0, 0, 0, 0], piece: 3, note: 'Once a turn: a ship with an open end, not built this turn', sea: true, free: true },
  // The exploration expansion only
  { key: 'harbour', name: 'Harbour', cost: [0, 2, 2, 0, 0], note: 'Replaces your coastal Hut: 2 Renown, ships are built by it (4 at most)', explore: true, why: 'No coastal Hut of yours, or no harbour left' },
  { key: 'buildship', name: 'Ship', cost: [1, 0, 0, 0, 1], note: 'On a sea edge by your harbour; carries settlers, crews, hauls and sacks (3 at most)', explore: true, why: 'No free sea edge by your harbours, or 3 ships out' },
  // Rivers only
  { key: 'bridge', name: 'Bridge', cost: [1, 0, 0, 2, 0], note: 'On a bridge site where a river crosses: 3 coins, counts as a Path', rivers: true, why: 'No bridge site by your Paths, or no bridge left' },
  // The city expansion only
  { key: 'wall', name: 'Wall', cost: [0, 0, 0, 2, 0], note: 'Under a Lodge: +2 to your hand limit (3 at most)', city: true, why: 'No Lodge without a wall' },
  { key: 'recruit', name: 'Knight', cost: [0, 1, 0, 0, 1], note: 'A basic knight on a free corner by your Path (starts inactive)', city: true, why: 'No free corner by your Paths, or no basic knight left' },
  { key: 'activate', name: 'Activate a knight', cost: [0, 0, 1, 0, 0], note: 'Active knights defend against the raiders, and can act from next turn', city: true, why: 'No inactive knight' },
  { key: 'promote', name: 'Promote a knight', cost: [0, 1, 0, 0, 1], note: 'Basic to strong; strong to mighty needs Politics 3. Once a turn each', city: true, why: 'No knight can be promoted' },
  { key: 'knightmove', name: 'Move a knight', cost: [0, 0, 0, 0, 0], note: 'An active knight along your Paths (it becomes inactive)', city: true, free: true, verb: 'Move', why: 'No knight ready (active since before this turn)' },
  { key: 'displace', name: 'Displace a knight', cost: [0, 0, 0, 0, 0], note: 'Push a weaker knight off with an active one', city: true, free: true, verb: 'Pick', why: 'No weaker knight in reach' },
  { key: 'chase', name: 'Chase the squall', cost: [0, 0, 0, 0, 0], note: 'An active knight by the squall moves it, then steals', city: true, free: true, verb: 'Pick', why: 'No ready knight by the squall' },
];

// Why an item can't be built now, or null if it can
function shopReason(v, item) {
  if (v.you === null) return 'Watching';
  if (legal().some(m => m.startsWith(`${item.key} `))) return null;
  if (v.toAct !== v.you || v.phase === 'over') return 'Not your turn';
  if (v.phase === 'preRoll') return 'After you roll';
  if (v.phase !== 'main') return 'Not now';
  if (item.key === 'moveship') return v.shipMoved ? 'Already moved one this turn' : 'No ship can move';
  if (item.piece !== undefined && v.players[v.you].pieces[item.piece] === 0) return 'None left';
  const short = item.cost.map((n, r) => Math.max(0, n - v.hand[r]));
  if (short.some(n => n)) return `Need ${short.map((n, r) => (n ? `${n} ${RESOURCES[r]}` : null)).filter(Boolean).join(', ')}`;
  if (item.why) return item.why;
  return item.key === 'lodge' ? (v.city?.medicine ? 'No Hut to upgrade' : 'No Hut to upgrade') : 'No spot you can reach';
}

function drawShop(v) {
  if (v.you === null) {
    const li = document.createElement('li');
    li.className = 'note';
    li.textContent = 'You\'re watching this game.';
    $('shop').replaceChildren(li);
    return;
  }
  const myDamaged = (v.damaged ?? []).some(e => v.roads.some(([re, p]) => re === e && p === v.you));
  const pieces = SHOP.filter(item => (!item.sea || seaGame()) && (!item.city || v.city) && (!item.rivers || v.rivers) && (!item.explore || v.explore) && !(v.explore && item.key === 'lodge') && (!item.repair || myDamaged)).map(item => {
    const reason = shopReason(v, item);
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.build = item.key;
    if (mode === item.key) {
      b.textContent = 'Cancel';
      b.addEventListener('click', () => { mode = null; render(snap); });
    } else {
      b.textContent = item.verb ?? (item.free ? 'Move' : 'Build');
      b.disabled = reason !== null;
      b.addEventListener('click', () => { mode = item.key; moveFrom = null; render(snap); });
    }
    return shopRow(v, { key: item.key, name: item.name, note: item.note, cost: item.cost, picked: mode === item.key }, b, reason);
  });
  $('shop').replaceChildren(...pieces, ...wonderItems(v), ...projectItems(v));
}

// One row of the shop: name, note, cost chips (greyed where you're short), its button, and why not
// Wonders (the sea scenario): each wonder with its requirement, owner and level, and Claim or Build
const WONDER_TEXT = {
  greatBridge: ['Great Bridge', 'Needs a building on a bridge marker (B)'],
  grandTheater: ['Grand Theater', 'Needs 2 Lodges'],
  greatWall: ['Great Wall', 'Needs a building on a wall marker (W)'],
  grandMonument: ['Grand Monument', 'Needs a Lodge on a market and a line of 5 Paths or ships'],
  grandCastle: ['Grand Castle', 'Needs a Lodge and 6 Renown'],
};
function wonderItems(v) {
  return (v.wonders ?? []).map(([name, owner, level, cost], w) => {
    const [title, need] = WONDER_TEXT[name] ?? [name, ''];
    const claim = `claimwonder ${w}`;
    const mineNow = owner === v.you;
    const move = mineNow ? 'buildwonder' : claim;
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = mineNow ? `Build level ${level + 1}` : 'Claim';
    b.dataset.move = move;
    const ok = legal().includes(move);
    b.disabled = !ok;
    b.addEventListener('click', () => send(move));
    const state = owner === null ? need : `${owner === v.you ? 'Yours' : nameOf(owner)}: level ${level} of 4`;
    const reason = ok ? null : owner !== null && !mineNow ? 'Claimed' : mineNow && level === 4 ? 'Finished' : mineNow ? 'Need the cards' : 'Requirement not met';
    return shopRow(v, { key: `wonder-${name}`, name: title, note: `${state}. Each of 4 levels costs:`, cost, picked: false }, b, reason);
  });
}

// The picture beside a shop item, in your colour where it's a piece
const SHOP_ART = { repair: 'path', bridge: 'path', moveship: 'ship', buildship: 'ship', harbour: 'lodge', wall: 'wall', recruit: 'shield', activate: 'shield', promote: 'shield', knightmove: 'shield', displace: 'shield', chase: 'shield' };
const shopIcon = key => pieceIcon(/^(project|order)/.test(key) ? 'project' : key.startsWith('wonder') ? 'star' : SHOP_ART[key] ?? key, `p${snap.view.you ?? 0}`);

function shopRow(v, item, button, reason) {
  const li = document.createElement('li');
  li.className = `shop-item${item.picked ? ' picked' : ''}${item.project ? ' project-item' : ''}`;
  li.dataset.item = item.key;
  // A click anywhere on the row does what its button does
  if (!button.disabled) {
    li.classList.add('ready');
    li.addEventListener('click', e => { if (!e.target.closest('button')) button.click(); });
  }
  const name = document.createElement('strong');
  name.textContent = item.name;
  const note = document.createElement('span');
  note.className = 'note';
  note.textContent = item.note;
  const cost = document.createElement('span');
  cost.className = 'cost-chips';
  item.cost.forEach((n, r) => {
    for (let i = 0; i < n; i++) {
      const chip = document.createElement('span');
      chip.className = `chip r${r}${(v.hand?.[r] ?? 0) > i ? '' : ' short'}`;
      chip.title = RESOURCES[r];
      chip.append(icon(RESOURCES[r]), Object.assign(document.createElement('span'), { className: 'sr', textContent: RESOURCES[r] }));
      cost.append(chip);
    }
  });
  const why = document.createElement('span');
  why.className = 'why';
  why.textContent = reason && v.toAct === v.you && v.phase === 'main' ? reason : '';
  li.append(shopIcon(item.key), name, note, cost, button, why);
  return li;
}

// Project cards in the shop: hidden (the default), one card drawn unseen; face up, each card showing
const PROJECT_COST = [0, 1, 1, 0, 1];   // Stone + Grain + Fish (engine: PROJECT_COST)
function projectItems(v) {
  if (v.city || v.explore) return []; // no projects in the city or exploration expansions
  // Raider attack: the order deck, used as soon as it's bought
  if (v.raiders) {
    const card = { key: 'order', move: 'buy 0', name: 'Order', note: `Used at once: Knighthood (a knight on the Keep), Swift Knight (a knight anywhere), Capture or Turncoat${v.raiders.lastOrder ? ` · last: ${ORDER_NAMES[v.raiders.lastOrder]}` : ''}` };
    const reason = projectReason(v, card.move);
    const b = button('Buy', card.move);
    b.dataset.buy = card.move;
    b.disabled = reason !== null;
    return [shopRow(v, { ...card, cost: PROJECT_COST, project: true }, b, reason)];
  }
  const cards = v.row.length
    ? v.row.map((k, slot) => ({ key: `project-${slot}`, move: `buy ${slot}`, name: projectName(v, k), note: PROJECT_HELP[k] }))
    : [{
        key: 'project', move: 'buy 0', name: 'Project card',
        note: v.traders
          ? `Drawn unseen: Knight (move a raider), Path Builders, Swift Journey (the wagon moves twice) or Renown · ${v.deck} left`
          : `Drawn unseen: Pilot, Lighthouse, Road Crew, Good Harvest or Market Day · ${v.deck} left`,
      }];
  return cards.map(card => {
    const reason = projectReason(v, card.move);
    const b = button('Buy', card.move);
    b.dataset.buy = card.move;
    b.disabled = reason !== null;
    return shopRow(v, { ...card, cost: PROJECT_COST, project: true }, b, reason);
  });
}

function projectReason(v, move) {
  if (legal().includes(move)) return null;
  if (v.toAct !== v.you || v.phase === 'over') return 'Not your turn';
  if (v.phase === 'preRoll') return 'After you roll';
  if (v.phase !== 'main') return 'Not now';
  if (!v.deck && !v.row.length) return 'None left';
  const short = PROJECT_COST.map((n, r) => Math.max(0, n - v.hand[r]));
  if (short.some(n => n)) return `Need ${short.map((n, r) => (n ? `${n} ${RESOURCES[r]}` : null)).filter(Boolean).join(', ')}`;
  return 'Not now';
}

// ---------- Trading with players ----------

const hasCards = h => h.some(n => n > 0);
const cardsText = h => h.map((n, r) => (n ? `${n} ${CARD_NAMES[r]}` : null)).filter(Boolean).join(' + ');
// Counts as move text: 5 (resources), or 8 when commodities are in it (the city expansion)
const countsText = h => (h.slice(5).some(n => n) ? h : h.slice(0, 5)).join(',');

// +/− steppers for the five resources (and the city expansion's commodities): obj[side][r] counts, at
// most max(r); raising one clears the same kind on the other side (a kind is on one side of a trade only)
function steppers(box, obj, side, other, max, redraw, own = false) {
  box.replaceChildren(...(snap.view.city ? CARD_NAMES : RESOURCES).map((name, r) => {
    const row = document.createElement('span');
    row.className = `stepper card r${r}`;
    const less = document.createElement('button');
    less.type = 'button';
    less.textContent = '−';
    less.setAttribute('aria-label', `One less ${name}`);
    less.disabled = obj[side][r] === 0;
    less.addEventListener('click', () => { obj[side][r]--; redraw(); });
    const count = document.createElement('span');
    count.textContent = `${name} ${obj[side][r]}${own ? ` of ${max(r)}` : ''}`;   // own: out of how many you hold
    const more = document.createElement('button');
    more.type = 'button';
    more.textContent = '+';
    more.setAttribute('aria-label', `One more ${name}`);
    more.disabled = obj[side][r] >= max(r);
    more.addEventListener('click', () => { obj[side][r]++; obj[other][r] = 0; redraw(); });
    count.prepend(icon(name));
    row.append(less, count, more);
    return row;
  }));
}

// Cards as tiles: a big count and the name
function cardTiles(counts) {
  const tiles = [...counts].map((n, r) => {
    if (!n) return null;
    const t = Object.assign(document.createElement('span'), { className: `tile card r${r}` });
    t.append(icon(CARD_NAMES[r]), Object.assign(document.createElement('b'), { textContent: n }), ' ', Object.assign(document.createElement('span'), { textContent: CARD_NAMES[r] }));
    return t;
  }).filter(Boolean);
  return tiles.length ? tiles : [Object.assign(document.createElement('span'), { className: 'note', textContent: 'Nothing yet' })];
}

// A trade, seen at a glance: what goes on the left, what comes on the right
function swapView(give, get, giveLabel = 'You give', getLabel = 'You get') {
  const side = (cls, label, counts) => {
    const d = Object.assign(document.createElement('div'), { className: `swap-side ${cls}` });
    const cards = Object.assign(document.createElement('div'), { className: 'swap-cards' });
    cards.append(...cardTiles(counts));
    d.append(Object.assign(document.createElement('p'), { className: 'swap-label', textContent: label }), cards);
    return d;
  };
  const arrow = Object.assign(document.createElement('span'), { className: 'swap-arrow', textContent: '⇄' });
  arrow.setAttribute('aria-hidden', 'true');
  const box = Object.assign(document.createElement('div'), { className: 'swap' });
  box.append(side('give', giveLabel, give), arrow, side('get', getLabel, get));
  return box;
}

// The trade window: one part at a time (an offer, players, the bank, coins), with buttons to switch
const PANES = { offer: ['offer-box', 'Offer'], players: ['deal-box', 'Players'], bank: ['trade-box', 'Bank'], coins: ['coin-box', 'Coins'] };
let pane = 'players';      // the part last picked
let offerPane = true;      // while there's an offer, show it (until another part is picked)
let lastMove = '';
const offerKey = o => (o ? JSON.stringify([o.by, o.give, o.get, o.to, o.open]) : '');

function openTrade() {
  drawTradeWindow(snap.view);
  if (!$('trade-window').open) $('trade-window').showModal();
}

// Called with the view before on a live update: a new offer to you opens the window, and one that's gone
// closes it (unless you withdrew yours, to write another)
function drawTradeWindow(v, was, offered = false) {
  const box = $('trade-window');
  if (was !== undefined || offered) {
    const isNew = v.offer && offerKey(v.offer) !== offerKey(was?.offer);
    if (isNew) { offerPane = true; lastMove = ''; }
    if (box.open && (v.phase === 'over' || (was?.offer && !v.offer && lastMove !== 'withdraw'))) box.close();
    if (isNew && offered && !box.open) box.showModal();
  }
  const have = Object.keys(PANES).filter(p => !$(PANES[p][0]).hidden);
  const show = v.offer && offerPane ? 'offer' : have.includes(pane) ? pane : have[0];
  box.dataset.show = show ?? '';
  $('trade-title').textContent = show !== 'offer' ? 'Trade' : v.offer.by === v.you ? 'Your offer' : v.offer.to.includes(v.you) ? `${nameOf(v.offer.by)} offers you a trade` : `${nameOf(v.offer.by)}'s offer`;
  $('trade-panes').hidden = have.length < 2;
  $('trade-panes').replaceChildren(...have.map(p => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: PANES[p][1] });
    b.dataset.pick = p;
    b.setAttribute('aria-pressed', String(p === show));
    b.addEventListener('click', () => {
      offerPane = p === 'offer';
      if (p !== 'offer') pane = p;
      drawTradeWindow(snap.view);
    });
    return b;
  }));
  $('trade-empty').hidden = have.length > 0;
}

// The counter-offer being written by this player (null: none). mine = what I give, theirs = what
// the offerer gives me.
let counter = null;

// The open offer: what it is, everyone's answers and counter-offers, and your buttons (answer,
// counter, or as the offerer: trade with someone who accepted, take a counter, withdraw)
function drawOffer(v) {
  const o = v.offer;
  $('offer-box').hidden = !o;
  if (!o) { counter = null; $('counter-box').hidden = true; return; }
  const by = o.by === v.you ? 'You offer' : `${nameOf(o.by)} offers`;
  const to = o.to.map(s => (s === v.you ? 'you' : nameOf(s))).join(', ');
  $('offer-text').textContent = `${by} ${cardsText(o.give)} for ${cardsText(o.get)}, to ${to}.${o.open ? ' Open offer: the first to accept gets it.' : ''}`;
  // The same from the reader's side; someone it isn't for sees it from the offerer's
  const forMe = o.to.includes(v.you);
  $('offer-swap').replaceChildren(o.by === v.you ? swapView(o.give, o.get)
    : forMe ? swapView(o.get, o.give)
    : swapView(o.give, o.get, `${nameOf(o.by)} gives`, `${nameOf(o.by)} gets`));
  const short = forMe && o.answers[v.you] === null && o.get.some((n, r) => n > held(v, r));
  $('offer-short').hidden = !short;
  $('offer-short').textContent = short ? 'You don\'t hold all of these cards, so you can only decline or counter.' : '';
  $('offer-answers').replaceChildren(...o.to.map(s => {
    const li = document.createElement('li');
    li.className = `p${s}`;
    const who = s === v.you ? 'You' : nameOf(s);
    const c = o.counters[s];
    if (o.answers[s] === 'counter' && c) {
      // Said from the reader's side: the offerer reads "you give", the others read names
      li.textContent = o.by === v.you
        ? `${who} counters: you give ${cardsText(c.give)} for ${cardsText(c.get)}`
        : `${who} countered: ${cardsText(c.get)} for ${nameOf(o.by)}'s ${cardsText(c.give)}`;
      if (o.by === v.you) li.append(swapView(c.give, c.get));
    } else {
      li.textContent = `${who}: ${o.answers[s] === true ? 'accepted' : o.answers[s] === false ? 'declined' : 'thinking…'}`;
    }
    return li;
  }));
  const box = $('offer-buttons');
  box.replaceChildren();
  let canCounter = false;
  for (const m of v.legal) {
    const [word, a, b] = m.split(' ');
    if (word === 'answer' && b === 'yes') box.append(button(o.open ? 'Accept (trades now)' : 'Accept', m, 'primary'));
    if (word === 'answer' && b === 'no') { box.append(button('Decline', m)); canCounter = true; }
    if (word === 'deal') box.append(button(`Trade with ${nameOf(Number(a))}`, m, 'primary'));
    if (word === 'accept') box.append(button(`Take ${nameOf(Number(a))}'s counter`, m, 'primary'));
    if (word === 'withdraw') box.append(button('Withdraw offer', m));
  }
  // A counter-offer: start from the offer as it stands, seen from your side
  if (canCounter && !counter) {
    const c = document.createElement('button');
    c.type = 'button';
    c.textContent = 'Counter…';
    c.addEventListener('click', () => { counter = { mine: [...o.get], theirs: [...o.give] }; render(snap); });
    box.append(c);
  }
  $('counter-box').hidden = !counter;
  $('offer-swap').hidden = $('offer-buttons').hidden = !!counter;   // (the text above still says what was offered)
  if (counter) {
    counter.mine = counter.mine.map((n, r) => Math.min(n, held(v, r)));
    const redraw = () => drawOffer(snap.view);
    $('counter-mine-cards').replaceChildren(...cardTiles(counter.mine));
    $('counter-theirs-cards').replaceChildren(...cardTiles(counter.theirs));
    steppers($('counter-mine'), counter, 'mine', 'theirs', r => held(v, r), redraw, true);
    steppers($('counter-theirs'), counter, 'theirs', 'mine', () => 9, redraw);
    $('send-counter').disabled = !hasCards(counter.mine) || !hasCards(counter.theirs);
  }
}

// Building an offer: steppers for what you give (up to your hand) and get, and who it's to
const deal = { give: [0, 0, 0, 0, 0, 0, 0, 0], get: [0, 0, 0, 0, 0, 0, 0, 0], to: [] };
function drawDeal(v) {
  const show = v.canOffer && !v.offer;
  $('deal-box').hidden = !show;
  if (!show) return;
  $('offers-left').textContent = v.offersLeft === null ? '' : `${v.offersLeft} offer${v.offersLeft === 1 ? '' : 's'} left this turn`;
  deal.give = deal.give.map((n, r) => Math.min(n, held(v, r)));
  const others = v.players.map((_, s) => s).filter(s => s !== v.you);
  deal.to = deal.to.filter(s => others.includes(s));
  if (!deal.to.length) deal.to = [...others];
  $('deal-give-cards').replaceChildren(...cardTiles(deal.give));
  $('deal-get-cards').replaceChildren(...cardTiles(deal.get));
  steppers($('deal-give'), deal, 'give', 'get', r => held(v, r), () => drawDeal(snap.view), true);
  steppers($('deal-get'), deal, 'get', 'give', () => 9, () => drawDeal(snap.view));
  $('deal-to').replaceChildren(...others.map(s => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = nameOf(s);
    b.className = `p${s}`;
    b.setAttribute('aria-pressed', String(deal.to.includes(s)));
    b.addEventListener('click', () => {
      deal.to = deal.to.includes(s) ? deal.to.filter(x => x !== s) : [...deal.to, s];
      drawDeal(snap.view);
    });
    return b;
  }));
  $('make-offer').disabled = !hasCards(deal.give) || !hasCards(deal.get) || !deal.to.length;
}

// Players as compact cards: name, a Renown bar toward the win, cards held, titles as badges
function drawPlayers(v) {
  $('players').replaceChildren(...v.players.map((p, s) => {
    const seat = snap.seats[s];
    const li = document.createElement('li');
    li.className = `player p${s}${v.toAct === s && v.phase !== 'over' ? ' acting' : ''}${v.winner === s ? ' winner' : ''}`;
    li.title = COLOURS[s];
    li.dataset.seat = s;
    const top = document.createElement('div');
    top.className = 'player-top';
    const dot = document.createElement('span');
    dot.className = `dot p${s}`;
    const name = document.createElement('strong');
    name.textContent = `${seat.name}${s === v.you ? ' (you)' : ''}`;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = seat.kind === 'bot' ? botTag(seat) : seat.open ? '' : seat.online || s === v.you ? '' : 'away';
    if (seat.open) li.classList.add('open-seat');
    const renown = document.createElement('span');
    renown.className = 'renown';
    renown.textContent = `${p.renown}/${v.win}`;
    top.append(dot, name, tag, renown);
    // The bar's width is set through the style object, which the security policy allows
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('div');
    fill.className = `fill p${s}`;
    fill.style.width = `${Math.min(100, (100 * p.renown) / v.win)}%`;
    bar.append(fill);
    const info = document.createElement('div');
    info.className = 'info';
    const facts = [`${p.cards} card${p.cards === 1 ? '' : 's'}`];
    if (p.projectCount) facts.push(`${p.projectCount} project${p.projectCount === 1 ? '' : 's'}`);
    if (p.pilots) facts.push(`${p.pilots} Pilot${p.pilots === 1 ? '' : 's'} played`);
    // The city expansion: knights' strength, the three tracks, progress cards held
    if (v.city) {
      facts.push(`tracks ${v.city.levels[s].join('/')}`);
      facts.push(`knights ${v.city.defence[s]} active`);
      if (v.city.progressCounts[s]) facts.push(`${v.city.progressCounts[s]} progress`);
    }
    // The exploration expansion: coins, ships, mission tracks
    if (v.explore) {
      const x = v.explore;
      const ships = x.ships.filter(([o]) => o === s).length;
      facts.push(`${x.coins[s]} coins`, `${ships} ship${ships === 1 ? '' : 's'}`);
      const names = ['lairs', 'fish', 'spices'];
      const on = [x.scenario === 2 || x.scenario === 5, x.scenario === 3 || x.scenario === 5, x.scenario === 4 || x.scenario === 5];
      const t = names.map((n, m) => (on[m] ? `${n} ${x.tracks[m][s]}${x.leaders[m] === s && x.tracks[m][s] ? '★' : ''}` : null)).filter(Boolean);
      if (t.length) facts.push(t.join(' · '));
    }
    // Traders and raiders: the wagon and its deliveries, coins
    if (v.traders) {
      const [, level, cargo, delivered] = v.traders.wagons[s];
      facts.push(`wagon level ${level}`, cargo ? `carrying ${cargo}` : 'empty wagon', `${delivered} delivered`, `${v.traders.coins[s]} coins`);
    }
    // Raider attack: knights out, prisoners (2 = 1 Renown), coins
    if (v.raiders) {
      const k = v.raiders.knights.filter(([, o]) => o === s).length;
      facts.push(`${k} knight${k === 1 ? '' : 's'}`, `${v.raiders.prisoners[s]} prisoner${v.raiders.prisoners[s] === 1 ? '' : 's'}`, `${v.raiders.coins[s]} coins`);
    }
    // Rivers: coins, and the Wealthiest / Poor tiles
    if (v.rivers) {
      facts.push(`${v.rivers.coins[s]} coin${v.rivers.coins[s] === 1 ? '' : 's'}`);
      if (v.rivers.wealthiest === s) facts.push('Wealthiest +1');
      if (v.rivers.poor.includes(s)) facts.push('Poor −2');
    }
    // Fishing: fish tokens held (their values only for your own), and the old boot
    if (v.fishing) {
      const n = v.fishing.tokens[s];
      if (n) facts.push(s === v.you ? `${v.fishing.fish} fish (${n} token${n === 1 ? '' : 's'})` : `${n} fish token${n === 1 ? '' : 's'}`);
      if (v.fishing.boot === s) facts.push('the old boot (+1 to win)');
    }
    const wonder = (v.wonders ?? []).find(([, owner]) => owner === s);
    if (wonder) facts.push(`${(WONDER_TEXT[wonder[0]] ?? [wonder[0]])[0]} ${wonder[2]}/4`);
    for (const [kind, n] of Object.entries(p.tokens ?? {})) {
      const [one, many] = TOKEN_NAMES[kind] ?? [`${kind} token`, `${kind} tokens`];
      if (n) facts.push(`${n} ${n === 1 ? one : many}`);
    }
    info.append(...facts.flatMap((f, i) => [...(i ? [' '] : []), Object.assign(document.createElement('span'), { className: 'fact', textContent: f })]));
    info.firstElementChild.prepend(icon('back'));
    (v.city?.metro ?? []).forEach((m, t) => {
      if (m?.[1] !== s) return;
      const badge = Object.assign(document.createElement('span'), { className: 'title-badge', textContent: `★ ${TRACKS[t][0]}`, title: `${TRACKS[t][0]} metropolis: 2 Renown` });
      info.append(' ', badge);
    });
    for (const t of v.titles ?? []) {
      if (t.holder !== s) continue;
      const badge = document.createElement('span');
      badge.className = 'title-badge';
      badge.textContent = TITLE_NAMES[t.name] ?? t.name;
      badge.title = `${badge.textContent}: ${t.renown} Renown`;
      info.append(' ', badge);
    }
    li.append(top, bar, info);
    return li;
  }));
  // The Renown bars grow from where they were
  v.players.forEach((p, s) => {
    const from = shownRenown[s];
    shownRenown[s] = p.renown;
    if (from === undefined || from === p.renown || still()) return;
    const fill = seatCard(s).querySelector('.fill');
    fill.animate([{ width: `${Math.min(100, (100 * from) / v.win)}%` }, { width: fill.style.width }], { duration: 700, easing: 'ease-out' });
  });
}
const shownRenown = [];

// Your hand as cards (count big, name small), and what you could build with it right now
function drawHand(v) {
  $('hand-box').hidden = v.hand === null;
  if (v.hand === null) return;
  const kinds = v.city ? CARD_NAMES : RESOURCES;
  $('hand').replaceChildren(...kinds.map((r, i) => {
    const li = document.createElement('li');
    const count = held(v, i);
    li.className = `card r${i}${count ? '' : ' none'}`;
    li.dataset.count = count;
    li.dataset.resource = r;
    const n = document.createElement('b');
    const shown = Math.max(0, count - (arriving[i] ?? 0));   // (cards still in the air come when they land)
    n.textContent = shown;
    const label = document.createElement('span');
    label.textContent = r;
    li.dataset.stack = Math.min(shown, 4);
    li.append(icon(r), n, label);
    return li;
  }));
  const affordable = SHOP.filter(item => !item.free && !item.repair && (!item.sea || seaGame()) && (!item.city || v.city) && (!item.rivers || v.rivers) && (!item.explore || v.explore) && !(v.explore && item.key === 'lodge') && item.cost.every((n, r) => v.hand[r] >= n)).map(item => item.name);
  if (v.row.length || v.deck) {
    if (PROJECT_COST.every((n, r) => v.hand[r] >= n)) affordable.push('a project');
  }
  $('can-build').textContent = affordable.length ? `Enough for: ${affordable.join(', ')}` : 'Not enough for anything yet.';
  drawMyProjects(v);
  const total = v.hand.reduce((a, b) => a + b, 0) + (v.city?.goods ?? []).reduce((a, b) => a + b, 0);
  const limit = v.city ? v.city.handLimits[v.you] : v.handLimit;
  $('hand-limit').textContent = `On a 7, holding more than ${limit} cards loses half${total > limit ? ` (you hold ${total})` : ''}.`;
  $('hand-limit').classList.toggle('warn', total > limit);
}

// Trading: pick what to give (only what you can afford, at your rate) and what to get
const trade = { give: null, get: null };
function drawTrade(v) {
  // What's left in the bank (a game has 19 of each resource; null: it never runs out)
  $('bank-left').textContent = v.bank ? `Left in the bank: ${v.bank.map((n, r) => `${RESOURCES[r]} ${n}`).join(' · ')}` : '';
  $('bank-left').hidden = !v.bank;
  const trades = legal().filter(m => m.startsWith('trade '));
  $('trade-box').hidden = trades.length === 0;
  if (!trades.length) return;
  const gives = [...new Set(trades.map(m => Number(m.split(' ')[1])))];
  if (!gives.includes(trade.give)) trade.give = gives[0];
  const kinds = v.city ? CARD_NAMES : RESOURCES;
  if (trade.get === trade.give || trade.get === null) trade.get = kinds.findIndex((_, i) => i !== trade.give);
  const only = (r, n) => kinds.map((_, i) => (i === r ? n : 0));
  $('bank-swap').replaceChildren(swapView(only(trade.give, rateOf(v, trade.give)), only(trade.get, 1)));
  const pick = (box, list, chosen, label, onPick) => {
    box.replaceChildren(...list.map(r => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label(r);
      b.className = `card r${r}`;
      b.prepend(icon(kinds[r]));
      b.setAttribute('aria-pressed', String(r === chosen));
      b.addEventListener('click', () => { onPick(r); drawTrade(v); });
      return b;
    }));
  };
  pick($('give'), gives, trade.give, r => `${rateOf(v, r)} ${kinds[r]}`, r => { trade.give = r; });
  pick($('get'), kinds.map((_, i) => i).filter(r => r !== trade.give), trade.get, r => kinds[r], r => { trade.get = r; });
}

function drawProjects(v) {
  const buys = legal().filter(m => m.startsWith('buy '));
  $('row').replaceChildren(...v.row.map((k, slot) => {
    const li = document.createElement('li');
    li.className = 'project';
    const name = document.createElement('strong');
    name.textContent = projectName(v, k);
    const help = document.createElement('span');
    help.textContent = PROJECT_HELP[k];
    li.append(name, help);
    if (buys.includes(`buy ${slot}`)) li.append(button('Buy', `buy ${slot}`));
    return li;
  }));
  if (!v.row.length && buys.includes('buy 0')) $('row').append(button('Buy a project (unseen)', 'buy 0'));
  const mine = v.you === null ? null : v.players[v.you].projects;
  $('held').textContent = mine
    ? `Yours: ${Object.keys(PROJECTS).map((k, i) => (mine[i] ? `${projectName(v, k)} ×${mine[i]}` : null)).filter(Boolean).join(', ') || 'none'} · ${v.deck} left in the deck`
    : `${v.deck} left in the deck`;
}

// Rivers' coins, in the trade window: buy one with a resource (at your rate), or spend 2 for a resource
function drawCoins(v) {
  const r = v.rivers ?? v.raiders ?? v.traders ?? v.explore;
  $('coin-box').hidden = !r || v.you === null;
  if (!r || v.you === null) return;
  const standing = r.wealthiest === v.you ? ' You are the Wealthiest (+1 Renown).' : (r.poor ?? []).includes(v.you) ? ' You are Poor (−2 Renown): get more coins than someone.' : '';
  $('coin-note').textContent = `You have ${r.coins[v.you]} coin${r.coins[v.you] === 1 ? '' : 's'}.${standing} Spend 2 for a resource, ${r.coinBuysLeft} more this turn.`;
  const buys = legal().filter(m => m.startsWith('buycoin '));
  const spends = legal().filter(m => m.startsWith('spendcoins '));
  $('coin-buy').replaceChildren(...buys.map(m => { const k = Number(m.split(' ')[1]); return button(`${v.rates[k]} ${RESOURCES[k]} → 1 coin`, m); }));
  $('coin-spend').replaceChildren(...spends.map(m => button(`2 coins → ${RESOURCES[Number(m.split(' ')[1])]}`, m)));
}

// The City tab (the city expansion): the raiders, your tracks, Fixed Roll and your progress cards
let fixed = [1, 1];
function drawCity(v) {
  $('tab-city').hidden = !v.city;
  $('tab-projects').hidden = !!(v.city || v.explore); // no projects in the city or exploration expansions
  if (!v.city) return;
  const c = v.city;
  const raid = c.lastRaid ? ` Last landing: ${c.lastRaid[0]} against ${c.lastRaid[1]}, ${c.lastRaid[2] ? 'the raiders won' : 'driven off'}.` : '';
  $('raiders').textContent = `Raiders: ${c.raiders} of ${c.raidersAt} steps. Strength ${c.strength} (Lodges on the board) against ${c.defence.reduce((a, b) => a + b, 0)} (active knights).${c.landed ? '' : ' The squall waits until they first land.'}${raid}`;
  $('tracks').replaceChildren(...TRACKS.map(([name, goods, power], t) => {
    const li = document.createElement('li');
    li.className = 'track';
    const level = v.you === null ? 0 : c.levels[v.you][t];
    const holder = c.metro[t] ? ` · ★ ${nameOf(c.metro[t][1])}` : '';
    const head = Object.assign(document.createElement('strong'), { textContent: `${name}: level ${level} of 5${holder}` });
    const help = Object.assign(document.createElement('span'), {
      textContent: `${level < 5 && c.improveCost ? `Next: ${c.improveCost[t]} ${goods}. ` : ''}Level 3: ${power}. First to 4: the metropolis.`,
    });
    li.append(head, help);
    if (legal().includes(`improve ${t}`)) li.append(button('Improve', `improve ${t}`));
    return li;
  }));
  // Fixed Roll, before rolling: the red and the yellow die
  const canFix = legal().some(m => m.startsWith('fixedroll '));
  $('fixed-roll').hidden = !canFix;
  if (canFix) {
    const row = (i, label) => {
      const g = document.createElement('div');
      g.className = 'pick';
      g.append(Object.assign(document.createElement('span'), { textContent: label }));
      for (let n = 1; n <= 6; n++) {
        const b = Object.assign(document.createElement('button'), { type: 'button', textContent: n });
        b.setAttribute('aria-pressed', String(fixed[i] === n));
        b.addEventListener('click', () => { fixed[i] = n; drawCity(snap.view); });
        g.append(b);
      }
      return g;
    };
    $('fixed-dice').replaceChildren(row(0, 'Red'), row(1, 'Yellow'));
    $('fixed-go').textContent = `Roll with ${fixed[0] + fixed[1]}`;
    $('fixed-go').onclick = () => send(`fixedroll ${fixed[0]} ${fixed[1]}`);
  }
  const mine = c.progress ?? [];
  $('progress-cards').replaceChildren(...mine.map(k => {
    const li = document.createElement('li');
    li.className = 'project';
    li.append(Object.assign(document.createElement('strong'), { textContent: cardName(k) }), Object.assign(document.createElement('span'), { textContent: PROGRESS[k]?.[1] ?? '' }));
    if (legal().includes(`card ${k}`)) li.append(button('Play', `card ${k}`));
    if (legal().includes(`dropcard ${k}`)) li.append(button('Drop', `dropcard ${k}`));
    return li;
  }));
  $('progress-note').textContent = `${mine.length ? '' : 'No progress cards. '}At most 4 in hand. Decks: ${DECKS.map((d, t) => `${d} ${c.decks[t]}`).join(' · ')}.${c.crane ? ' Crane: your next improvement is 1 cheaper.' : ''}${c.medicine ? ' Medicine: your next Lodge costs 2 Stone + 1 Grain.' : ''}${c.fleet !== null ? ` Trade Fleet: ${CARD_NAMES[c.fleet]} 2:1 this turn.` : ''}`;
}

function describe(entry) {
  const who = entry.seat === snap.view.you ? 'You' : nameOf(entry.seat);
  const [word, a, b] = entry.move.split(' ');
  switch (word) {
    case 'hut': return `${who} built a Hut`;
    case 'lodge': return `${who} built a Lodge`;
    case 'path': return `${who} built a Path`;
    case 'ship': return `${who} built a ship`;
    case 'moveship': return `${who} moved a ship`;
    case 'pirate': return `${who} moved the pirate`;
    case 'gift': return `${who} gave ${Number(a) === snap.view.you ? 'you' : nameOf(Number(a))} a card`;
    case 'rob': return `${who} robbed ${Number(a) === snap.view.you ? 'you' : nameOf(Number(a))}`;
    case 'damage': return `${who}'s Path was damaged by the earthquake`;
    case 'repair': return `${who} repaired a Path`;
    case 'claimwonder': return `${who} claimed a wonder`;
    case 'placemarket': return `${who} placed a market`;
    case 'buildwonder': return `${who} built a wonder level`;
    case 'neutralhut': return `${who} built a neutral Hut`;
    case 'neutralpath': return `${who} built a neutral Path`;
    case 'cashpilot': return `${who} cashed in a Pilot for trade tokens`;
    case 'forcetrade': return `${who} forced a trade`;
    case 'squallhome': return `${who} sent the squall to the Dunes`;
    case 'roll': return `${who} rolled ${entry.roll}`;
    case 'discard': {
      // Cards lost in a row are one entry (server/games.mjs): "lost a Timber", "lost 3 Timber, 1 Grain"
      const lost = entry.lost ?? { [a]: 1 };
      const kinds = Object.keys(lost).map(Number).sort((x, y) => x - y);
      if (kinds.length === 1 && lost[kinds[0]] === 1) return `${who} lost a ${CARD_NAMES[kinds[0]]}`;
      return `${who} lost ${kinds.map(k => `${lost[k]} ${CARD_NAMES[k]}`).join(', ')}`;
    }
    case 'squall': return `${who} moved the squall`;
    case 'steal': return `${who} stole a card from ${Number(a) === snap.view.you ? 'you' : nameOf(Number(a))}`;
    case 'trade': return `${who} traded ${CARD_NAMES[a]} for ${CARD_NAMES[b]}`;
    case 'buy': return `${who} bought a project`;
    case 'play': return `${who} played ${projectName(snap.view, a)}`;
    case 'take': return entry.got === undefined
      ? `${who} took ${RESOURCES[a]}`
      : `${who} called a Market Day and took ${entry.got} ${RESOURCES[a]} from the others`;
    case 'end': return `${who} ended the turn`;
    case 'offer': return `${who} offered ${cardsText(a.split(',').map(Number))} for ${cardsText(b.split(',').map(Number))}`;
    case 'answer': return `${Number(a) === snap.view.you ? 'You' : nameOf(Number(a))} ${b === 'yes' ? 'accepted' : 'declined'} the offer`;
    case 'deal': return `${who} traded with ${Number(a) === snap.view.you ? 'you' : nameOf(Number(a))}`;
    case 'counter': return `${Number(a) === snap.view.you ? 'You' : nameOf(Number(a))} made a counter-offer`;
    case 'accept': return `${who} took ${Number(a) === snap.view.you ? 'your' : `${nameOf(Number(a))}'s`} counter-offer`;
    case 'withdraw': return `${who} withdrew the offer`;
    case 'wall': return `${who} built a wall`;
    case 'improve': return `${who} improved ${TRACKS[a][0]}`;
    case 'recruit': return `${who} placed a knight`;
    case 'promote': return `${who} promoted a knight`;
    case 'activate': return `${who} activated a knight`;
    case 'knightmove': return `${who} moved a knight`;
    case 'displace': return `${who} displaced a knight`;
    case 'chase': return `${who} chased the squall`;
    case 'card': return `${who} played ${cardName(a)}`;
    case 'fixedroll': return `${who} played Fixed Roll`;
    case 'dropcard': return `${who} dropped a progress card`;
    case 'choose': return `${who} chose`;
    case 'takecard': return `${who} took a card from ${Number(a) === snap.view.you ? 'you' : nameOf(Number(a))}`;
    case 'takeprogress': return `${who} took a progress card from ${Number(a) === snap.view.you ? 'you' : nameOf(Number(a))}`;
    case 'swap': return `${who} swapped two numbers`;
    case 'removepath': return `${who} removed a Path`;
    case 'merchant': return `${who} placed the merchant`;
    case 'expel': return `${who} pushed off a knight`;
    case 'removeknight': return `${who} removed a knight`;
    case 'pillage': return `The raiders pillaged ${who === 'You' ? 'your' : `${who}'s`} Lodge`;
    case 'skip': return `${who} finished`;
    case 'fish': return `${who} spent fish: ${FISH_ACTIONS[a]}`;
    case 'bridge': return `${who} built a bridge (3 coins)`;
    case 'bid': return `${who} bid ${Number(a) + Number(b)} for the wagon`;
    case 'wagon': return `${who} placed a wagon`;
    case 'capture': return `${who} took a raider prisoner`;
    case 'wagonstep': return `${who} moved their wagon`;
    case 'harbour': return `${who} built a harbour`;
    case 'buildship': return `${who} built a ship`;
    case 'cargo': return `${who} loaded a ${b === '1' ? 'settler' : 'crew'}`;
    case 'sail': return `${who} sailed a ship`;
    case 'sailfar': return `${who} paid a Fish to sail further`;
    case 'settle': return `${who}'s settler founded a Hut`;
    case 'crewashore': return `${who} put a crew ashore`;
    case 'takehaul': return `${who} took a fish haul`;
    case 'takesack': return `${who} took a spice sack`;
    case 'deliver': return `${who} delivered at the Council`;
    case 'fishdie': return `${who} rolled for fish`;
    case 'pirateplace': return `${who} placed their pirate ship`;
    case 'chase-pirate': return `${who} tried to chase a pirate ship`;
    case 'dropcargo': return `${who} sent cargo home`;
    case 'fastgold': return `${who} used Fast Gold`;
    case 'driveoff': return `${who} tried to drive off a raider`;
    case 'boost': return `${who} spent a Grain on the wagon`;
    case 'barbarianto': return `${who} moved a raider`;
    case 'upgradewagon': return `${who} upgraded their wagon`;
    case 'placeguard': return `${who} placed a knight`;
    case 'moveraider': return `${who} moved a raider`;
    case 'guardmove': case 'guardrun': return `${who} moved a knight`;
    case 'buycoin': return `${who} bought a coin with ${RESOURCES[a]}`;
    case 'spendcoins': return `${who} spent 2 coins on ${RESOURCES[a]}`;
    case 'giveboot': return `${who} gave ${Number(a) === snap.view.you ? 'you' : nameOf(Number(a))} the old boot`;
    default: return `${who}: ${entry.move}`;
  }
}

// The end of the game, announced over the page (bug report 13: a line in the turn bar went unnoticed). Shown
// when the game ends, or when a finished game is opened, once per game in this browser.
function showGameOver(v) {
  const box = $('game-over');
  if (v.phase !== 'over' || box.open || store.get(`settlers.over.${id}`)) return;
  const won = v.winner;
  $('game-over-title').textContent = won === null ? 'It’s a draw!' : won === v.you ? 'You win!' : `${nameOf(won)} wins!`;
  $('game-over-title').className = won === null ? '' : `p${won}`;
  $('game-over-trophy').hidden = won === null;
  $('game-over-text').textContent = status(v);
  // Final standings: Renown, highest first (ties in seat order), with each one's titles
  const order = v.players.map((p, s) => s).sort((a, b) => v.players[b].renown - v.players[a].renown || a - b);
  $('game-over-standings').replaceChildren(...order.map(s => {
    const li = document.createElement('li');
    li.className = s === won ? 'top' : '';
    const dot = Object.assign(document.createElement('span'), { className: `dot p${s}` });
    const name = Object.assign(document.createElement('strong'), { textContent: `${nameOf(s)}${s === v.you ? ' (you)' : ''}` });
    const renown = Object.assign(document.createElement('span'), { className: 'renown', textContent: `${v.players[s].renown} Renown` });
    li.append(dot, name, renown);
    for (const t of v.titles ?? []) {
      if (t.holder === s) li.append(Object.assign(document.createElement('span'), { className: 'title-badge', textContent: TITLE_NAMES[t.name] ?? t.name }));
    }
    return li;
  }));
  store.set(`settlers.over.${id}`, '1');   // announced: a reload of the finished game doesn't repeat it
  box.showModal();
  $('game-over-close').focus();
  // Once the popup has stopped growing (while it grows, the confetti would be cut to its size)
  if (won !== null) setTimeout(() => confetti($('confetti'), ['#ffd400', '#d23c32', '#2a64d6', '#2f9a4e', '#ef8f12', '#8b3fb0']), 450);
}

// The log, oldest at the top and newest at the bottom, numbered from the game's start (bug report 12). It
// follows new moves unless you've scrolled up to read older ones.
function drawLog() {
  const box = $('log');
  const following = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
  box.start = snap.log[0]?.n ?? 1;
  box.replaceChildren(...snap.log.map(entry => {
    const li = document.createElement('li');
    li.className = `p${entry.seat}`;
    li.textContent = describe(entry);
    return li;
  }));
  if (following) box.scrollTop = box.scrollHeight;
}

// The Invite tab: the game's one link, for the players while a seat is open (the server sends it then)
function showInvites(data) {
  const open = data.seats.filter(s => s.open).length;
  const had = !$('tab-invite').hidden;
  $('tab-invite').hidden = !data.invite;
  if (!data.invite) {
    if (had && currentTab() === 'invite') showTab('build', false);
    return;
  }
  $('invite-link').value = `${location.origin}/?g=${id}#join=${data.invite}`;
  $('invite-open').textContent = `${open === 1 ? '1 seat is' : `${open} seats are`} still open. When it's an open seat's turn, the game waits for someone to take it.`;
}

// Opened through the invite link: who's playing, and a name to take the next open seat
function showJoin(invite, data) {
  const dialog = $('join');
  const full = () => {
    $('join-title').textContent = 'This game is full';
    $('join-text').textContent = 'Every seat is taken, but you can still watch.';
    $('join-name-row').hidden = true;
    $('join-go').hidden = true;
    $('join-watch').textContent = 'Watch';
  };
  const open = data.seats.filter(s => s.open).length;
  $('join-text').textContent = `${open === 1 ? '1 seat is' : `${open} seats are`} open. Type your name to take one.`;
  $('join-players').replaceChildren(...data.seats.map((s, i) => {
    const li = document.createElement('li');
    li.className = `p${i}${s.open ? ' open-seat' : ''}`;
    li.textContent = s.open ? 'Open seat' : `${s.name}${s.kind === 'bot' ? ` (${botTag(s)})` : ''}`;
    return li;
  }));
  if (!open) full();
  $('join-name').value = store.get('settlers.name') || '';
  $('join-watch').addEventListener('click', () => dialog.close());
  $('join-form').addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('join-name').value.trim();
    if (!name) { $('join-error').textContent = 'Type a name first.'; return; }
    $('join-go').disabled = true;
    $('join-error').textContent = '';
    try {
      const res = await fetch(`/api/games/${id}/join`, { method: 'POST', body: JSON.stringify({ invite, name }) });
      const out = await res.json();
      if (res.status === 409) { full(); return; }
      if (!res.ok) throw new Error(out.error);
      store.set(`settlers.key.${id}`, out.key);
      store.set('settlers.name', name);
      location.reload();   // the page opens again, now with your seat
    } catch (err) {
      $('join-error').textContent = `Couldn't join: ${err.message}`;
      $('join-go').disabled = false;
    }
  });
  dialog.showModal();
  if (open) $('join-name').focus();
}

const gameId = new URLSearchParams(location.search).get('g');
if (gameId) game(gameId); else home();
