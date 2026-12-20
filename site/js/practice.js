// Opening practice: an island, a random table, and the setup only: you place two Huts and two Paths in
// turn order, against opponents who pick sensibly. Each choice is then judged by trial games
// (practice-worker.js), which start as soon as it's your turn, and explained (openings.js).
// Everything runs in the browser; the server only sends the files.
//   ?seed=...&players=4&seat=2   the same island, table and place (seat 0 places first)
import { loadEngine } from './engine.js';
import { islandSvg, el, point, CORNERS, TERRAIN_RESOURCE } from './board.js';
import { dots, verdict, snake, placeAdvice, hutReasons, hutStrengths, pathReasons, marketName, progress } from './openings.js';

const $ = id => document.getElementById(id);
const COLOURS = ['Red', 'Blue', 'Orange', 'Purple', 'Green', 'Brown'];
const SIZES = { small: [2, 4], large: [5, 6] };
const BOT_DELAY = 450;
// The trial games: every choice on the shortlist plays the first round, the leaders the next ones.
// The last four end with 800 games each.
const ROUNDS = [{ keep: 16, games: 100 }, { keep: 6, games: 200 }, { keep: 4, games: 500 }];
const FULL = ROUNDS.reduce((n, r) => n + r.games, 0);
const CHUNK = 50;

const engine = await loadEngine(await (await fetch('/js/settlers.wasm')).arrayBuffer());

// Errors inside clicks and timers are shown, not lost
const guard = f => (...args) => { try { return f(...args); } catch (e) { showError(e); } };
function showError(e) {
  $('error').textContent = e ? `Something went wrong: ${e.message}` : '';
  if (e) console.error(e);
}

// ---- The trial games, shared out over a few background workers ----

const workers = [];
let queue = [], jobs = new Map(), lastJob = 0;
for (let i = 0; i < Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)); i++) {
  const w = new Worker('/js/practice-worker.js', { type: 'module' });
  w.idle = true;
  w.onmessage = ({ data }) => {
    w.idle = true;
    const job = jobs.get(data.job);
    jobs.delete(data.job);
    if (data.error) job?.fail(new Error(data.error)); else job?.done(data.wins);
    share();
  };
  w.onerror = () => showError(new Error("the analysis couldn't start in this browser"));
  workers.push(w);
}

function share() {
  for (const w of workers) {
    if (!w.idle || !queue.length) continue;
    const { job, work } = queue.shift();
    w.idle = false;
    w.postMessage({ job, ...work });
  }
}

const tryout = work => new Promise((done, fail) => {
  jobs.set(++lastJob, { done, fail });
  queue.push({ job: lastJob, work });
  share();
});

// One choice being judged: `options` in the engine's order (most promising first), each with the
// trial games it won and played so far
function makeChoice(kind, round) {
  const moves = engine.moves(game.id);
  const choice = {
    kind, round, table: game, pick: null, hinted: false, settled: false,
    view: engine.view(game.id, game.seat),
    options: engine.spots(game.id).map(o => ({ ...o, move: kind === 'hut' ? `hut ${o.corner}` : `path ${o.edge}`, wins: 0, games: 0 })),
    position: { key: `${game.seed}/${game.players}/${moves}`, seed: game.seed, players: game.players, moves },
  };
  choice.ranked = judge(choice);
  choice.ranked.catch(showError);
  return choice;
}

async function play(choice, option, upTo) {
  const work = [];
  for (let from = option.games; from < upTo; from += CHUNK) {
    work.push(tryout({ position: choice.position, move: option.move, from, games: Math.min(CHUNK, upTo - from) }));
  }
  option.games = Math.max(option.games, upTo);
  option.wins += (await Promise.all(work)).reduce((a, b) => a + b, 0);
}

const chance = o => 100 * o.wins / o.games;
const byChance = (a, b) => chance(b) - chance(a);

async function judge(choice) {
  let field = choice.options, upTo = 0;
  for (const { keep, games } of ROUNDS) {
    field = field.slice(0, keep);
    upTo += games;
    await Promise.all(field.map(o => play(choice, o, upTo)));
    field = [...field].sort(byChance);
  }
  choice.top = field;
}

// After your pick: it gets as many games as the leaders, so the comparison is fair
async function settle(choice) {
  await choice.ranked;
  if (choice.pick.games < FULL) await play(choice, choice.pick, FULL);
  if (!choice.top.includes(choice.pick)) choice.top = [...choice.top, choice.pick].sort(byChance);
  choice.loss = chance(choice.top[0]) - chance(choice.pick);
  choice.settled = true;
}

// ---- The table ----

let game = null, board = null, layers = null, timer = null;

function read(key) { try { return localStorage.getItem(key); } catch { return null; } }
function write(key, value) { try { localStorage.setItem(key, value); } catch { /* private browsing */ } }
const pastBoards = () => { try { return JSON.parse(read('settlers.practice.boards')) ?? []; } catch { return []; } };
let size = read('settlers.practice.size') === 'large' ? 'large' : 'small';

function randomSeed() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), b => chars[b % chars.length]).join('');
}
const below = n => Math.floor(Math.random() * n);

// `repeat`: an island seen before, so it doesn't count towards your progress
function newTable(seed, players, seat, repeat = false) {
  clearTimeout(timer);
  // Work for the last island is dropped (what a worker is on now finishes unheard)
  queue = [];
  jobs = new Map();
  showError(null);
  const id = engine.newGame(seed, players);
  if (game) engine.free(game.id);
  game = { id, seed, players, seat, repeat, choices: [], step: null, counted: false };
  history.replaceState(null, '', `?${new URLSearchParams({ seed, players, seat })}`);
  board = engine.board(game.id);
  const svg = islandSvg(board.island);
  layers = { roads: el('g'), buildings: el('g'), marks: el('g') };
  svg.append(layers.roads, layers.buildings, layers.marks);
  $('board').replaceChildren(svg);
  $('review').hidden = true;
  delete document.body.dataset.review;
  next();
}

function next() {
  const v = engine.view(game.id, game.seat);
  const setup = v.phase === 'setupHut' || v.phase === 'setupPath';
  document.body.dataset.phase = !setup ? 'review' : v.toAct === game.seat ? 'yours' : 'others';
  drawPieces(v);
  layers.marks.replaceChildren();
  drawOrder(v, setup);
  $('turn').hidden = !setup;
  $('hint').hidden = $('hint-note').hidden = true;
  $('hint-list').replaceChildren();
  if (!setup) return review();
  const kind = v.phase === 'setupHut' ? 'hut' : 'path';
  const mine = v.buildings.filter(b => b[1] === game.seat).length;
  if (v.toAct !== game.seat) {
    $('status').textContent = `${COLOURS[v.toAct]} is placing a ${kind === 'hut' ? 'Hut' : 'Path'}…`;
    $('turn-title').textContent = `You're ${COLOURS[game.seat]}, number ${game.seat + 1} of ${game.players}`;
    $('turn-advice').textContent = mine ? 'Watch what the others take, and what they leave.' : placeAdvice(game.seat, game.players, 1);
    timer = setTimeout(guard(() => { engine.setupBot(game.id); next(); }), BOT_DELAY);
    return;
  }
  const choice = makeChoice(kind, kind === 'hut' ? mine + 1 : mine);
  game.choices.push(choice);
  const what = nameOfChoice(choice);
  $('status').textContent = `Your turn: place your ${what}`;
  $('turn-title').textContent = `Your ${what}`;
  $('turn-advice').textContent = kind === 'hut' ? placeAdvice(game.seat, game.players, choice.round) : 'Point it at the corner where you want your next Hut.';
  $('hint').hidden = false;
  drawTargets(choice);
}

const nameOfChoice = c => `${c.round === 1 ? 'first' : 'second'} ${c.kind === 'hut' ? 'Hut' : 'Path'}`;

function take(choice, option) {
  if (choice.pick || choice.table !== game) return;
  engine.act(game.id, game.seat, option.move);
  choice.pick = option;
  settle(choice).then(() => { if (choice.table === game && document.body.dataset.phase === 'review') review(); }).catch(showError);
  next();
}

// ---- Drawing ----

const cornerAt = c => point(board.corners[c]);
const edgeEnds = e => board.edges[e].map(cornerAt);
const nameOf = p => (p === game.seat ? 'You' : COLOURS[p]);

// The numbered hexes around a corner, as "8 Stone", most dots first
function hexesAt(c) {
  const [x, y] = board.corners[c];
  return board.island.hexes
    .filter(h => h.number && CORNERS.some(([dx, dy]) => 2 * h.q + h.r + dx === x && 3 * h.r + dy === y))
    .sort((a, b) => Math.abs(7 - a.number) - Math.abs(7 - b.number))
    .map(h => `${h.number} ${TERRAIN_RESOURCE[h.terrain]}`);
}

function drawPieces(v) {
  layers.roads.replaceChildren(...v.roads.map(([e, p]) => {
    const [a, b] = edgeEnds(e);
    const line = el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `road p${p}`, 'data-edge': e });
    line.append(el('title', {}, `${nameOf(p)}: Path`));
    return line;
  }));
  layers.buildings.replaceChildren(...v.buildings.map(([c, p]) => {
    const { x, y } = cornerAt(c);
    const hut = el('circle', { cx: x, cy: y, r: 7.5, class: `building hut p${p}`, 'data-corner': c });
    hut.append(el('title', {}, `${nameOf(p)}: Hut`));
    return hut;
  }));
}

function drawOrder(v, setup) {
  const at = setup ? v.roads.length : -1;
  $('order').replaceChildren(...snake(game.players).map((p, i) => {
    const li = node('li', p === game.seat ? 'You' : p + 1, `p${p}${i === at ? ' now' : ''}${!setup || i < at ? ' done' : ''}`);
    li.title = nameOf(p);
    if (i === at) li.setAttribute('aria-current', 'step');
    return li;
  }));
}

function shapeFor(option, cls) {
  if (option.corner !== undefined) {
    const { x, y } = cornerAt(option.corner);
    return el('circle', { cx: x, cy: y, r: 9, class: `${cls} corner` });
  }
  const [a, b] = edgeEnds(option.edge);
  return el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `${cls} edge` });
}

function drawTargets(choice) {
  layers.marks.replaceChildren(...choice.options.map(o => {
    const t = shapeFor(o, 'target');
    t.setAttribute('data-move', o.move);
    t.setAttribute('tabindex', 0);
    t.append(el('title', {}, choice.kind === 'hut' ? 'Put your Hut here' : 'Put your Path here'));
    const pick = guard(() => take(choice, o));
    t.addEventListener('click', pick);
    t.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
    return t;
  }));
}

// Numbers 1-3 on the best choices, and a ring round yours
function rankMarks(choice) {
  const at = o => {
    if (o.corner !== undefined) return cornerAt(o.corner);
    const [a, b] = edgeEnds(o.edge);
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const out = [];
  if (choice.pick) {
    const { x, y } = at(choice.pick);
    out.push(choice.kind === 'path' ? shapeFor(choice.pick, `road p${game.seat}`) : el('circle', { cx: x, cy: y, r: 7.5, class: `building hut p${game.seat}` }));
    out.push(el('circle', { cx: x, cy: y, r: 14, class: 'your-pick', 'data-yours': choice.pick.move }));
  }
  choice.top.slice(0, 3).forEach((o, i) => {
    const { x, y } = at(o);
    const g = el('g', { class: `rank rank-${i + 1}`, 'data-rank': i + 1 });
    g.append(el('circle', { cx: x, cy: y, r: 10 }), el('text', { x, y }, i + 1), el('title', {}, `Number ${i + 1}: wins ${chance(o).toFixed(0)}%`));
    out.push(g);
  });
  return out;
}

function node(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}

// A choice in words: [its hexes, its dots and market]
function describe(choice, o) {
  const corner = choice.kind === 'hut' ? o.corner : o.spot;
  if (corner === null) return ['Leads to no free corner', ''];
  const extra = [`${dots(o)} dots`, o.market !== null && marketName(o.market)].filter(Boolean).join(', ');
  return [`${choice.kind === 'hut' ? '' : 'Toward '}${hexesAt(corner).join(' · ')}`, extra];
}

function ranking(choice) {
  const ol = node('ol', undefined, 'ranking');
  ol.append(...choice.top.slice(0, 3).map((o, i) => {
    const li = node('li');
    li.dataset.move = o.move;
    const [main, extra] = describe(choice, o);
    const text = node('span', undefined, 'rank-text');
    text.append(node('strong', main), node('span', extra, 'note'));
    if (o === choice.pick) text.append(node('span', 'Your pick', 'chip'));
    li.append(node('span', i + 1, `rank-n rank-${i + 1}`), text, node('span', `${chance(o).toFixed(0)}%`, 'rank-chance'));
    return li;
  }));
  return ol;
}

$('hint').addEventListener('click', async () => {
  const choice = game.choices.at(-1);
  choice.hinted = true;
  $('hint').hidden = true;
  $('hint-note').hidden = false;
  $('hint-note').textContent = 'Playing the trial games…';
  try { await choice.ranked; } catch { return; }           // (makeChoice shows it)
  if (choice.pick || choice.table !== game) return;
  $('hint-note').textContent = 'How often each one went on to win from your place:';
  $('hint-list').replaceChildren(ranking(choice));
  const marks = rankMarks(choice);
  for (const m of marks) m.classList.add('over-targets');  // clicks go through to the spots
  layers.marks.append(...marks);
});

// ---- The review ----

function review() {
  const all = game.choices;
  game.step ??= 0;
  const waiting = all.some(c => !c.settled);
  if (!waiting && !game.counted) count();
  $('review').hidden = false;
  $('status').textContent = waiting ? 'Setup done. Playing the trial games…' : summary(all);
  document.body.dataset.review = waiting ? 'waiting' : 'ready';
  $('steps').replaceChildren(...all.map((c, i) => {
    const b = node('button', `${c.round === 1 ? '1st' : '2nd'} ${c.kind === 'hut' ? 'Hut' : 'Path'}`, c.settled ? verdict(c.loss).level : '');
    b.type = 'button';
    b.setAttribute('aria-pressed', i === game.step);
    b.addEventListener('click', guard(() => { game.step = i; review(); }));
    return b;
  }));
  drawLesson(all[game.step]);
  drawProgress();
}

function summary(all) {
  const worst = [...all].sort((a, b) => b.loss - a.loss)[0];
  if (worst.loss < 3) return 'A great opening: every choice was as good as the best.';
  return `Your ${nameOfChoice(worst)} cost the most: ${Math.round(chance(worst.top[0])) - Math.round(chance(worst.pick))} points of win chance.`;
}

// Your first Hut's dots per resource, when judging the second Hut
const firstDots = c => (c.kind === 'hut' && c.round === 2 ? game.choices[0].pick.pips : null);

function drawLesson(c) {
  drawPieces(c.view);                     // the board as it was when you chose
  const box = $('lesson');
  if (!c.settled) {
    layers.marks.replaceChildren();
    box.replaceChildren(node('p', 'Playing the trial games for this choice…', 'note'));
    return;
  }
  layers.marks.replaceChildren(...rankMarks(c));
  const best = c.top[0], first = firstDots(c), { level, text } = verdict(c.loss);
  const out = [];
  if (c.kind === 'hut') out.push(node('p', placeAdvice(game.seat, game.players, c.round), 'note'));
  const head = node('p', undefined, `verdict ${level}`);
  head.append(node('strong', text), node('span', c.pick === best
    ? `You found number 1: it wins ${chance(best).toFixed(0)}% of games.`
    : `Yours wins ${chance(c.pick).toFixed(0)}% of games, the best ${chance(best).toFixed(0)}%. An even share is ${(100 / game.players).toFixed(0)}%.`));
  out.push(head);
  if (level === 'best') {
    if (c.kind === 'hut') out.push(node('p', `What makes it strong: ${hutStrengths(c.pick, first).join(', ')}.`));
  } else {
    const reasons = c.kind === 'hut' ? hutReasons(c.pick, best, first).map(r => r.text) : pathReasons(c.pick, best);
    const ul = node('ul', undefined, 'reasons');
    ul.append(...reasons.map(r => node('li', r)));
    out.push(node('h3', 'What to think about'), ul);
  }
  out.push(node('h3', c.kind === 'hut' ? 'The top 3 from your place' : 'The choices, best first'), ranking(c));
  if (!c.top.slice(0, 3).includes(c.pick)) {
    const [main, extra] = describe(c, c.pick);
    out.push(node('p', `Yours (ringed): ${main}${extra ? `, ${extra}` : ''}: ${chance(c.pick).toFixed(0)}%`, 'note'));
  }
  box.replaceChildren(...out);
}

// Each island counts once, and only if you didn't look at the top 3 first
function count() {
  game.counted = true;
  const huts = game.choices.filter(c => c.kind === 'hut');
  if (game.repeat || huts.some(c => c.hinted)) return;
  const kinds = huts.filter(c => c.loss >= 7).map(c => hutReasons(c.pick, c.top[0], firstDots(c))[0].kind);
  write('settlers.practice.boards', JSON.stringify([...pastBoards(), { huts: huts.map(c => c.loss), kinds }].slice(-50)));
}

function drawProgress() {
  const p = progress(pastBoards());
  $('progress').hidden = !p;
  if (!p) return;
  const span = p.boards === 1 ? 'On your last island' : `Over your last ${p.boards} islands`;
  const before = p.before === null ? '' : ` In the 10 before: ${p.before.toFixed(0)}.`;
  $('progress-text').textContent = `${span}, a Hut cost you ${p.loss.toFixed(0)} points of win chance on average.${before}${p.advice ? ` Most often, ${p.advice}.` : ''}`;
}

// ---- The controls ----

function drawSize() {
  for (const b of $('size').children) b.setAttribute('aria-pressed', b.dataset.size === size);
}
const fresh = guard(() => {
  const [min, max] = SIZES[size];
  const players = min + below(max - min + 1);
  newTable(randomSeed(), players, below(players));
});
$('size').addEventListener('click', ev => {
  const b = ev.target.closest('button');
  if (!b || b.dataset.size === size) return;
  size = b.dataset.size;
  write('settlers.practice.size', size);
  drawSize();
  fresh();
});
$('new').addEventListener('click', fresh);
$('again').addEventListener('click', guard(() => newTable(game.seed, game.players, game.seat, true)));

const asked = new URLSearchParams(location.search);
const players = Number(asked.get('players')), seat = Number(asked.get('seat'));
if (asked.get('seed') && players >= 2 && players <= 6 && Number.isInteger(players) && seat >= 0 && seat < players && Number.isInteger(seat)) {
  size = players > 4 ? 'large' : 'small';
  guard(newTable)(asked.get('seed'), players, seat, true);
} else {
  fresh();
}
drawSize();
drawProgress();
