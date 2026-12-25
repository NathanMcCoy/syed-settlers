// The animations: things that move between the board, the hands and the players. For the look only: the
// page always shows the real state at once, and nothing here takes a click or holds up a move. With
// "reduce motion" on (or in a hidden tab) none of it runs.
import { el, icon } from './art.js';

const $ = id => document.getElementById(id);
export const still = () => document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches;

const MOST = 36;      // flying cards at once; past that (bots at full speed) the rest are skipped
let flying = 0;

// The middle of an element, or { x, y } as given; kept inside the window, so a card for something
// scrolled out of sight flies off towards it instead of from nowhere
function spot(at) {
  let { x, y } = at;
  if (at instanceof Element) {
    const r = at.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    x = r.x + r.width / 2;
    y = r.y + r.height / 2;
  }
  return { x: Math.min(innerWidth - 10, Math.max(10, x)), y: Math.min(innerHeight - 10, Math.max(10, y)) };
}

// A card (or coin...) flies from one place to another in an arc. `landed` runs when it arrives, also when
// there's no animation to wait for.
export function fly(from, to, name, { delay = 0, landed = () => {}, size = 34, ms = 620 } = {}) {
  const a = from && spot(from), b = to && spot(to);
  if (still() || !a || !b || flying >= MOST) { landed(); return; }
  flying++;
  const card = document.createElement('div');
  card.className = 'flyer';
  card.append(icon(name));
  $('fx').append(card);
  const at = (p, scale, turn) => `translate(${p.x - size / 2}px, ${p.y - size / 2}px) scale(${scale}) rotate(${turn}deg)`;
  const lift = Math.min(120, 30 + Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
  const top = { x: (a.x + b.x) / 2, y: Math.max(20, (a.y + b.y) / 2 - lift) };
  const go = card.animate([
    { transform: at(a, 0.3, -20), opacity: 0 },
    { transform: at(a, 1.15, -8), opacity: 1, offset: 0.18, easing: 'ease-in-out' },
    { transform: at(top, 1.2, 6), opacity: 1, offset: 0.6, easing: 'ease-in' },
    { transform: at(b, 0.7, 0), opacity: 1 },
  ], { duration: ms, delay, fill: 'both' });
  const done = () => { flying--; card.remove(); landed(); };
  go.onfinish = done;
  go.oncancel = done;
}

// A quick squeeze on something that just changed
export function bump(node) {
  if (!node || still()) return;
  node.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' });
}

// "+1" floating up from something
export function floatText(at, text, cls = '', delay = 0) {
  const p = at && spot(at);
  if (still() || !p) return;
  const t = document.createElement('div');
  t.className = `floater ${cls}`;
  t.textContent = text;
  $('fx').append(t);
  const pos = dy => `translate(${p.x}px, ${p.y + dy}px) translate(-50%, -50%)`;
  t.animate([{ transform: pos(6), opacity: 0 }, { transform: pos(-12), opacity: 1, offset: 0.2 }, { transform: pos(-26), opacity: 1, offset: 0.7 }, { transform: pos(-44), opacity: 0 }],
    { duration: 1500, delay, fill: 'both', easing: 'ease-out' }).onfinish = () => t.remove();
}

// Pieces that move (the squall, the pirate, wagons...) slide from where they were. The board is drawn
// again on every update, so a slide that's under way carries on in the new drawing.
const places = new Map();
const GLIDE_MS = 750;
export function glide(node, key, x, y) {
  const now = performance.now();
  let p = places.get(key);
  if (!p) places.set(key, p = { x, y, fromX: x, fromY: y, start: -Infinity });
  else if (p.x !== x || p.y !== y) places.set(key, p = { x, y, fromX: p.x, fromY: p.y, start: now });
  const gone = now - p.start;
  if (gone >= GLIDE_MS || still()) return;
  const dx = p.fromX - x, dy = p.fromY - y;
  node.animate([
    { transform: `translate(${dx}px, ${dy}px)` },
    { transform: `translate(${dx / 2}px, ${dy / 2 - 14}px)`, offset: 0.5 },
    { transform: 'translate(0px, 0px)' },
  ], { duration: GLIDE_MS, easing: 'ease-in-out' }).currentTime = gone;
}
// Forget where these were (ships that are numbered anew when one leaves the board)
export function forget(prefix) {
  for (const k of [...places.keys()]) if (k.startsWith(prefix)) places.delete(k);
}

// A ring spreading on the board, where a piece lands
export function ring(layer, x, y, cls = '', delay = 0) {
  if (still()) return;
  const c = el('circle', { cx: x, cy: y, r: 5, class: `fx-ring ${cls}` });
  layer.append(c);
  c.animate([{ transform: 'scale(1)', opacity: 0.9 }, { transform: 'scale(5)', opacity: 0 }], { duration: 650, delay, easing: 'ease-out', fill: 'both' }).onfinish = () => c.remove();
}

// Light washing over a hex that produced
export function shine(layer, points, delay = 0) {
  if (still()) return;
  const p = el('polygon', { points, class: 'fx-shine' });
  layer.append(p);
  p.animate([{ opacity: 0 }, { opacity: 0.6, offset: 0.2 }, { opacity: 0.2, offset: 0.5 }, { opacity: 0.45, offset: 0.7 }, { opacity: 0 }], { duration: 1500, delay, fill: 'both' }).onfinish = () => p.remove();
}

// News across the board for a moment: a title taken, a project played
export function callout(text, cls = '', delay = 0) {
  if (still()) return;
  const c = document.createElement('div');
  c.className = `callout ${cls}`;
  c.textContent = text;
  $('callouts').replaceChildren(c);
  c.animate([
    { opacity: 0, transform: 'scaleX(.3)' }, { opacity: 1, transform: 'scaleX(1.04)', offset: 0.1 }, { opacity: 1, transform: 'scaleX(1)', offset: 0.16 },
    { opacity: 1, transform: 'scaleX(1)', offset: 0.85 }, { opacity: 0, transform: 'translateY(-16px)' },
  ], { duration: 2200, delay, fill: 'both', easing: 'ease-out' }).onfinish = () => c.remove();
}

// ---------- Dice ----------

// How far to turn a cube so face n is at the front ([about x, about y] in degrees)
const FACING = { 1: [0, 0], 2: [90, 0], 3: [0, -90], 4: [0, 90], 5: [-90, 0], 6: [0, 180] };
export const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

// A cube showing n. Only the face that ends at the front has the real roll's .pip spots (the others'
// are .spot), so the page's text and the tests read one number from it.
export function cube(n) {
  const die = document.createElement('span');
  die.className = 'die big';
  die.dataset.face = n;
  const box = document.createElement('span');
  box.className = 'cube';
  for (let f = 1; f <= 6; f++) {
    const side = document.createElement('span');
    side.className = `face face-${f}${f === n ? ' front' : ''}`;
    side.append(...Array.from({ length: 9 }, (_, i) => {
      const s = document.createElement('span');
      if (PIPS[f].includes(i)) s.className = f === n ? 'pip' : 'spot';
      return s;
    }));
    box.append(side);
  }
  const [x, y] = FACING[n];
  box.style.transform = `rotateX(${x}deg) rotateY(${y}deg)`;
  die.append(box);
  return die;
}

// Thrown in from the lower left, bouncing twice, and turning until it shows its face
export function throwCube(die, k, ms) {
  const [x, y] = FACING[Number(die.dataset.face)];
  const spin = 720 + 180 * k;
  die.firstElementChild.animate([
    { transform: `rotateX(${x - spin}deg) rotateY(${y + spin + 270}deg)` }, { transform: `rotateX(${x}deg) rotateY(${y}deg)` },
  ], { duration: ms, easing: 'cubic-bezier(.2,.6,.3,1)' });
  die.animate([
    { transform: `translate(${-260 - 60 * k}px, 140px) scale(.6)`, easing: 'ease-out' },
    { transform: 'translate(-90px, -70px) scale(1.15)', offset: 0.35, easing: 'ease-in' },
    { transform: 'translate(-30px, 0) scale(1)', offset: 0.62, easing: 'ease-out' },
    { transform: 'translate(-10px, -18px) scale(1.04)', offset: 0.8, easing: 'ease-in' },
    { transform: 'none' },
  ], { duration: ms });
}

// ---------- The winner's confetti ----------

export function confetti(canvas, colours) {
  if (still()) return;
  const g = canvas.getContext('2d');
  const w = canvas.width = innerWidth, h = canvas.height = innerHeight;
  const bits = Array.from({ length: 160 }, (_, i) => ({
    x: w / 2 + (Math.random() - 0.5) * w * 0.3, y: h * 0.35, vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 15 - 3,
    size: 5 + Math.random() * 7, turn: Math.random() * 6, spin: (Math.random() - 0.5) * 0.3, colour: colours[i % colours.length],
  }));
  let last = performance.now();
  const from = last;
  const frame = now => {
    const dt = Math.min(3, (now - last) / 16.7);
    last = now;
    g.clearRect(0, 0, w, h);
    if (now - from > 5000 || !canvas.isConnected) return;
    for (const b of bits) {
      b.vy += 0.28 * dt;
      b.vx *= 0.985;
      b.vy = Math.min(b.vy, 4.5);
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.turn += b.spin * dt;
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.turn);
      g.fillStyle = b.colour;
      g.fillRect(-b.size / 2, -b.size / 4, b.size, b.size / 2 * Math.abs(Math.cos(b.turn * 2)) + 1);
      g.restore();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
