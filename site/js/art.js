// The pictures: terrain, resource icons and pieces, all drawn as SVG shapes in code (no image files).
// A shape is [tag, attributes]. Player colours come from the stylesheet (.p0 to .p5 set the fill).
const SVG = 'http://www.w3.org/2000/svg';

export function el(name, attrs = {}, text) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}
const shapes = list => list.map(([tag, attrs]) => el(tag, attrs));
const poly = (points, fill, more = {}) => ['polygon', { points, fill, ...more }];
const line = (d, stroke, width, more = {}) => ['path', { d, fill: 'none', stroke, 'stroke-width': width, 'stroke-linecap': 'round', ...more }];

// ---------- Card icons, on a 24 x 24 square ----------

const ear = (x, y, turn) => ['ellipse', { cx: x, cy: y, rx: 2, ry: 3.4, fill: '#f3c63f', stroke: '#a87a10', 'stroke-width': 0.7, transform: `rotate(${turn} ${x} ${y})` }];
const ICONS = {
  Timber: [
    ['rect', { x: 2, y: 13, width: 19, height: 7, rx: 3.5, fill: '#8a5a33' }], ['ellipse', { cx: 18.4, cy: 16.5, rx: 2.8, ry: 3.5, fill: '#e2b27c' }], ['ellipse', { cx: 18.4, cy: 16.5, rx: 1.2, ry: 1.7, fill: '#b98350' }],
    ['rect', { x: 4, y: 5, width: 18, height: 7, rx: 3.5, fill: '#a06b3f' }], ['ellipse', { cx: 19.4, cy: 8.5, rx: 2.8, ry: 3.5, fill: '#ecc391' }], ['ellipse', { cx: 19.4, cy: 8.5, rx: 1.2, ry: 1.7, fill: '#b98350' }],
  ],
  Stone: [poly('2,19 5,9 12,4 20,8 22,19', '#8b949f'), poly('5,9 12,4 13.5,11 8,14', '#c3cad2'), poly('12,4 20,8 18,14 13.5,11', '#a7b0ba'), poly('8,14 13.5,11 18,14 16,19 7,19', '#76808c')],
  Grain: [line('M12 22 V8', '#a87a10', 1.6), ear(12, 5, 0), ear(8.6, 9, -28), ear(15.4, 9, 28), ear(8.6, 14, -28), ear(15.4, 14, 28)],
  Copper: [poly('2,19 5,10 16,10 19,19', '#c46a35'), poly('5,10 8,6 19,6 16,10', '#f0a470'), poly('16,10 19,6 22,15 19,19', '#96481f')],
  Fish: [poly('16,12 22,7 21,12 22,17', '#3f86b5'), ['ellipse', { cx: 10.5, cy: 12, rx: 8, ry: 5, fill: '#58a6d6' }], ['path', { d: 'M3 13.5 Q10 19 17.5 13.5 Q10 15.5 3 13.5Z', fill: '#d8eefa' }], ['circle', { cx: 6.4, cy: 11, r: 1.1, fill: '#14222e' }], line('M10 9 Q12 12 10 15', '#3f86b5', 1)],
  Paper: [poly('5,3 15,3 20,8 20,21 5,21', '#fffdf5', { stroke: '#8d8364', 'stroke-width': 1 }), poly('15,3 15,8 20,8', '#d6cdb0'), line('M8 11 H17 M8 14 H17 M8 17 H14', '#8d8364', 1.2)],
  Cloth: [['path', { d: 'M3 7 Q12 2 21 7 V17 Q12 12 3 17Z', fill: '#b65fa2' }], ['path', { d: 'M3 13 Q12 8 21 13 V20 Q12 15 3 20Z', fill: '#8e3f7c' }], line('M5 9.5 Q12 6 19 9.5', '#e9b9de', 1)],
  Coin: [['circle', { cx: 12, cy: 12, r: 9, fill: '#e3ab25', stroke: '#93690a', 'stroke-width': 1.2 }], ['circle', { cx: 12, cy: 12, r: 5.8, fill: 'none', stroke: '#fbe08a', 'stroke-width': 1.4 }], poly('12,8 15,12 12,16 9,12', '#93690a')],
  shield: [['path', { d: 'M12 2 L20 5 V12 Q20 19 12 22 Q4 19 4 12 V5Z', fill: '#8b98a6', stroke: '#4f5a66', 'stroke-width': 1.2 }], ['path', { d: 'M12 2 L20 5 V12 Q20 19 12 22Z', fill: 'rgba(0,0,0,.18)' }], line('M12 6 V17 M8 10.5 H16', '#fffaf0', 2)],
  wall: [['rect', { x: 2, y: 8, width: 20, height: 12, fill: '#a58d6f' }], ...[2, 9, 16].map(x => ['rect', { x, y: 4, width: 6, height: 5, fill: '#a58d6f' }]), line('M2 13 H22 M9 9 V13 M16 9 V13 M5 13 V20 M12 13 V20 M19 13 V20', '#6b563c', 1)],
  star: [poly('12,2 15,9 22,9.5 16.6,14 18.5,21.5 12,17.3 5.5,21.5 7.4,14 2,9.5 9,9', '#ffcf3a', { stroke: '#a87a10', 'stroke-width': 1 })],
  // A card seen from behind, and a project card
  back: [['rect', { x: 5, y: 2, width: 14, height: 20, rx: 2.5, fill: '#2c5a80', stroke: '#fff', 'stroke-width': 1.4 }], poly('12,7 16,9.5 16,14.5 12,17 8,14.5 8,9.5', 'none', { stroke: '#bfe0f5', 'stroke-width': 1.3 })],
  project: [['rect', { x: 5, y: 2, width: 14, height: 20, rx: 2.5, fill: '#6b4aa0', stroke: '#fff', 'stroke-width': 1.4 }], poly('12,6.5 13.6,10.2 17,10.6 14.5,13.2 15.2,17 12,15 8.8,17 9.5,13.2 7,10.6 10.4,10.2', '#ffd95c')],
};

// An icon for a page (not the board): a small <svg> that screen readers skip (its name is beside it)
export function icon(name, cls = '') {
  const svg = el('svg', { viewBox: '0 0 24 24', class: `icon ${cls}`.trim(), 'aria-hidden': 'true' });
  svg.append(...shapes(ICONS[name] ?? ICONS.back));
  return svg;
}
// The same on the board, `size` across, centred on x, y
export function boardIcon(name, x, y, size) {
  const g = el('g', { transform: `translate(${x - size / 2} ${y - size / 2}) scale(${size / 24})`, class: 'art' });
  g.append(...shapes(ICONS[name] ?? ICONS.back));
  return g;
}

// ---------- Terrain, around a hex's centre (its number sits in the middle, so the art goes round it) ----------

const tree = (x, y, s = 1) => [
  ['rect', { x: x - s, y: y + 3 * s, width: 2 * s, height: 4 * s, fill: '#5d3d22' }],
  poly(`${x},${y - 8 * s} ${x + 5.5 * s},${y + 4 * s} ${x - 5.5 * s},${y + 4 * s}`, '#1f5a33'),
  poly(`${x},${y - 8 * s} ${x},${y + 4 * s} ${x - 5.5 * s},${y + 4 * s}`, '#2f7a45'),
];
const rock = (x, y, s = 1) => [
  poly(`${x - 7 * s},${y + 4 * s} ${x - 5 * s},${y - 3 * s} ${x},${y - 6 * s} ${x + 6 * s},${y - 2 * s} ${x + 7 * s},${y + 4 * s}`, '#6c7682'),
  poly(`${x - 5 * s},${y - 3 * s} ${x},${y - 6 * s} ${x + s},${y} ${x - 3 * s},${y + 2 * s}`, '#c5ccd4'),
];
const peak = (x, y, s = 1) => [
  poly(`${x - 9 * s},${y + 6 * s} ${x},${y - 9 * s} ${x + 9 * s},${y + 6 * s}`, '#7d3f20'),
  poly(`${x - 9 * s},${y + 6 * s} ${x},${y - 9 * s} ${x + s},${y + 6 * s}`, '#9c5430'),
  poly(`${x - 3 * s},${y - 4 * s} ${x},${y - 9 * s} ${x + 3 * s},${y - 4 * s} ${x},${y - 2.5 * s}`, '#ffd9b8'),
];
const sheaf = (x, y, s = 1) => [
  line(`M${x} ${y + 5 * s} V${y - 4 * s} M${x} ${y + 4 * s} L${x - 4 * s} ${y - 3 * s} M${x} ${y + 4 * s} L${x + 4 * s} ${y - 3 * s}`, '#a8740f', 1.3 * s),
  ...[[0, -6], [-4.6, -4.5], [4.6, -4.5]].map(([dx, dy]) => ['ellipse', { cx: x + dx * s, cy: y + dy * s, rx: 1.5 * s, ry: 2.8 * s, fill: '#fff0a6' }]),
];
const sprout = (x, y) => line(`M${x} ${y + 3} V${y - 1} M${x} ${y} L${x - 2.6} ${y - 3.4} M${x} ${y} L${x + 2.6} ${y - 3.4}`, '#2f7a34', 1.3);
const wave = (x, y, w, stroke = 'rgba(255,255,255,.7)') => line(`M${x - w} ${y} q${w / 2} -3 ${w} 0 t${w} 0`, stroke, 1.4);

const TERRAIN = {
  forest: [...tree(-9, -20, 0.95), ...tree(8, -21, 1), ...tree(-21, -8, 0.9), ...tree(21, -7, 0.95), ...tree(-20, 10, 0.95), ...tree(20, 11, 0.9), ...tree(-8, 22, 0.95), ...tree(8, 23, 0.95)],
  quarry: [...rock(-9, -19, 0.9), ...rock(9, -21, 0.8), ...rock(-20, 11, 0.85), ...rock(20, 12, 0.75), ...rock(1, 23, 1)],
  fields: [line('M-25 -8 Q0 -30 25 -8 M-26 12 Q0 32 26 12', 'rgba(150,100,10,.35)', 1.6), ...sheaf(-10, -20, 0.9), ...sheaf(10, -20, 0.9), ...sheaf(-21, 8, 0.9), ...sheaf(21, 8, 0.9), ...sheaf(-8, 23, 0.85), ...sheaf(8, 23, 0.85)],
  mine: [...peak(-9, -18, 0.85), ...peak(8, -20, 1), ...peak(-19, 12, 0.8), ...peak(19, 13, 0.75), ...[[-3, 24], [4, 26], [9, 23]].map(([cx, cy]) => ['circle', { cx, cy, r: 2, fill: '#ffb27a' }])],
  paddy: [
    ['ellipse', { cx: 0, cy: -21, rx: 14, ry: 5.5, fill: '#5bb0d8' }], ['ellipse', { cx: 0, cy: 23, rx: 13, ry: 5, fill: '#5bb0d8' }],
    ['ellipse', { cx: -21.5, cy: 2, rx: 5, ry: 9, fill: '#5bb0d8' }], ['ellipse', { cx: 21.5, cy: 2, rx: 5, ry: 9, fill: '#5bb0d8' }],
    sprout(-7, -21), sprout(0, -22), sprout(7, -21), sprout(-6, 23), sprout(1, 23), sprout(8, 22), sprout(-22, 2), sprout(22, 2),
  ],
  dunes: [
    line('M-24 -4 Q-12 -14 0 -6 T24 -8 M-22 10 Q-8 0 6 9 T25 6 M-12 23 Q0 14 13 22', '#c9b27a', 1.8),
    ['rect', { x: -2, y: -24, width: 4, height: 14, rx: 2, fill: '#5b9a57' }], line('M-1 -15 H-6 V-19 M1 -13 H6 V-18', '#5b9a57', 2.6),
  ],
  gold: [[-10, -19], [9, -20], [-20, 9], [20, 10], [0, 23]].flatMap(([x, y]) => [['circle', { cx: x, cy: y, r: 4.2, fill: '#f7c93a', stroke: '#8a6a12', 'stroke-width': 1 }], ['circle', { cx: x - 1.2, cy: y - 1.2, r: 1.2, fill: '#fff6c9' }]]),
  fog: [['path', { d: 'M-19 4 a7 7 0 0 1 4 -12 a10 10 0 0 1 18 -4 a8 8 0 0 1 12 7 a6 6 0 0 1 0 11 Z', fill: 'rgba(255,255,255,.55)' }], line('M-14 13 H10 M-6 19 H16', 'rgba(255,255,255,.6)', 2.4)],
  lake: [wave(-6, -17, 7), wave(9, -12, 6), wave(-8, 18, 6), wave(9, 16, 7)],
  shoal: [wave(-10, -14, 6), wave(11, -10, 5), wave(-9, 19, 6), wave(10, 17, 5)],
  oasis: [['ellipse', { cx: 0, cy: 5, rx: 14, ry: 7, fill: '#4fa9d6' }], ...tree(-13, -9, 0.9), ...tree(14, -7, 0.8)],
  spice: [[-14, 12], [14, 12], [0, 21], [-19, -2], [19, -2]].flatMap(([x, y]) => [['circle', { cx: x, cy: y, r: 3.2, fill: '#b5371f' }], ['circle', { cx: x + 3, cy: y + 2, r: 2.4, fill: '#e0672c' }]]),
  village: [[-13, -12], [12, -14], [0, 17]].flatMap(([x, y]) => [['rect', { x: x - 4, y: y - 2, width: 8, height: 6, fill: '#fff4dc' }], poly(`${x - 6},${y - 2} ${x},${y - 8} ${x + 6},${y - 2}`, '#9b5a2c')]),
  keep: [['rect', { x: -11, y: -8, width: 22, height: 20, fill: '#6f6655' }], ...[-11, -3, 5].map(x => ['rect', { x, y: -14, width: 6, height: 7, fill: '#6f6655' }]), ['path', { d: 'M-4 12 V4 a4 4 0 0 1 8 0 V12Z', fill: '#33302a' }]],
  council: [poly('-15,-4 0,-14 15,-4', '#a27a3c'), ...[-11, -4, 3, 10].map(x => ['rect', { x: x - 1, y: -3, width: 3, height: 13, fill: '#fffaf0' }]), ['rect', { x: -15, y: 10, width: 30, height: 4, fill: '#a27a3c' }]],
  glassworks: [poly('-14,12 -14,-4 -5,-11 -5,-4 4,-11 4,-4 13,-11 13,12', '#4a7f91'), ...[-10, -2, 6].map(x => ['rect', { x, y: 2, width: 4, height: 5, fill: '#e8fbff' }])],
  stoneworks: [...rock(-9, 4, 1.2), ...rock(9, 6, 1.1), ...rock(0, -8, 1)],
};

// A hex's art as one group (or null for plain sea). `flip` mirrors it, so neighbours don't look stamped.
export function terrainArt(terrain, flip = false) {
  if (!TERRAIN[terrain]) return null;
  const g = el('g', { class: `art art-${terrain}` });
  if (flip) g.setAttribute('transform', 'scale(-1 1)');
  g.append(...shapes(TERRAIN[terrain]));
  return g;
}

// ---------- Pieces, standing on 0, 0 ----------

// A Hut: a small house. A Lodge: a hall with a tower and a flag. Walls and roofs take the player's colour.
const DARK = 'rgba(0,0,0,.28)', LIGHT = 'rgba(255,255,255,.9)';
const PIECES = {
  hut: [
    ['path', { d: 'M-6.5 7 V-1 L-8.6 -1 L0 -9 L8.6 -1 H6.5 V7 Z' }],
    ['path', { d: 'M0 -9 L8.6 -1 H6.5 V7 H0Z', fill: DARK, stroke: 'none' }],
    ['rect', { x: -4.6, y: 1, width: 3.4, height: 6, fill: LIGHT, stroke: 'none' }],
  ],
  lodge: [
    ['path', { d: 'M-11 9 V-3 L-6 -9 L-1 -3 V-10 L5.5 -17 L12 -10 V9 Z' }],
    ['path', { d: 'M5.5 -17 L12 -10 V9 H5.5Z M-6 -9 L-1 -3 V9 H-6Z', fill: DARK, stroke: 'none' }],
    ['rect', { x: 1.4, y: -7.5, width: 3, height: 4, fill: LIGHT, stroke: 'none' }],
    ['rect', { x: -9.4, y: 2, width: 3, height: 7, fill: LIGHT, stroke: 'none' }],
  ],
  ship: [
    ['path', { d: 'M-8 2 H8 L5 7 H-5 Z' }],
    ['path', { d: 'M-1 0 V-10 L-7 0 Z M1 0 V-10 L7 0 Z', fill: '#fffaf0', stroke: 'rgba(0,0,0,.45)', 'stroke-width': 0.8 }],
  ],
};
// kind: hut, lodge or ship; cls: more classes (the player's p0-p5). The inner group is the one that
// animates, so the outer one's place on the board is never touched.
export function piece(kind, x, y, cls, attrs = {}) {
  const g = el('g', { class: cls, transform: `translate(${x} ${y})`, ...attrs });
  const body = el('g', { class: 'piece' });
  body.append(...shapes(PIECES[kind]));
  g.append(body);
  return g;
}

// A piece for a button or the pointer while dragging: the same drawing in a little <svg>
export function pieceIcon(kind, cls) {
  const svg = el('svg', { viewBox: '-15 -19 30 30', class: `piece-icon ${cls}`, 'aria-hidden': 'true' });
  if (kind === 'path') svg.append(el('line', { x1: -10, y1: 5, x2: 10, y2: -11, class: `figure-line ${cls}` }));
  else if (PIECES[kind]) svg.append(piece(kind, 0, kind === 'lodge' ? 0 : -3, `figure ${cls}`));
  else svg.append(boardIcon(kind, 0, -4, 25));
  return svg;
}
