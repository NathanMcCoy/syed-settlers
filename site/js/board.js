// Drawing the island, shared by the game, the opening practice and the island viewer. The pictures
// themselves are in art.js. Positions follow engine/src/hex.rs: a hex's centre is (2q + r, 3r) on a
// lattice, corners are at fixed offsets from it, and the lattice is scaled by X and Y to pixels.
import { el, terrainArt, boardIcon } from './art.js';
export { el };

export const SIZE = 34;                                                    // pixels, centre to corner
export const X = SIZE * Math.sqrt(3) / 2, Y = SIZE / 2;
export const CORNERS = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]];
export const RESOURCES = ['Timber', 'Stone', 'Grain', 'Copper', 'Fish'];
export const TERRAIN_RESOURCE = { forest: 'Timber', quarry: 'Stone', fields: 'Grain', mine: 'Copper', paddy: 'Fish', gold: 'any resource', village: 'cloth, to players linked to it', fog: 'hidden: reach it with a Path or ship', lake: 'fish tokens on 2, 3, 11 and 12', oasis: 'the watering hole: merchant trains start here', keep: 'the Keep (Traders and raiders: wants Marble and Glass, supplies Tools and Sand)', glassworks: 'the Glassworks: wants Sand, supplies Glass and Tools', stoneworks: 'the Stoneworks: wants Tools, supplies Sand and Marble', spice: 'a spice farm: a crew here gives its ability and a sack to deliver', shoal: 'a fish shoal: fish hauls appear here', council: 'the Council: deliver fish hauls and spice sacks here' };
// Fishing: the Lake pays on these four numbers (engine fishing.rs LAKE_NUMBERS)
const LAKE_NUMBERS = [2, 3, 11, 12];
const MARKET_ICON = { timber: 'Timber', stone: 'Stone', grain: 'Grain', copper: 'Copper', fish: 'Fish' };

export const pips = n => 6 - Math.abs(7 - n);
export const centre = h => ({ x: (2 * h.q + h.r) * X, y: 3 * h.r * Y });
export const point = ([x, y]) => ({ x: x * X, y: y * Y });
export const hexPoints = h => {
  const c = centre(h);
  return CORNERS.map(([dx, dy]) => `${c.x + dx * X},${c.y + dy * Y}`).join(' ');
};

// A market's tag and the line to its edge (also for markets placed during a game: the Forgotten Tribe)
export function marketTag(island, m) {
  const c = centre(island.hexes[m.hex]);
  const [a, b] = [CORNERS[m.side], CORNERS[(m.side + 1) % 6]];
  const mid = { x: c.x + (a[0] + b[0]) / 2 * X, y: c.y + (a[1] + b[1]) / 2 * Y };
  // Far enough out that the tag never covers the edge's corners (where Huts go)
  const out = { x: c.x + (mid.x - c.x) * 1.9, y: c.y + (mid.y - c.y) * 1.9 };
  // A pier from each corner that uses the market, meeting at its sign
  const line = el('path', { d: [a, b].map(([dx, dy]) => `M${c.x + dx * X} ${c.y + dy * Y} L${out.x} ${out.y}`).join(' '), class: 'market-line' });
  const g = el('g', { 'data-market': m.kind, class: 'market-sign' });
  const ratio = MARKET_ICON[m.kind] ? '2:1' : '3:1';
  g.append(el('rect', { x: out.x - 21, y: out.y - 9, width: 42, height: 18, rx: 9, class: 'market' }));
  g.append(el('text', { x: out.x - 8.5, y: out.y + 0.5, class: 'market-text' }, ratio));
  if (MARKET_ICON[m.kind]) g.append(boardIcon(MARKET_ICON[m.kind], out.x + 9, out.y, 13));
  else g.append(el('text', { x: out.x + 9, y: out.y + 0.5, class: 'market-text' }, 'any'));
  g.append(el('title', {}, m.kind === 'any' ? 'Market: 3 of anything for 1' : `Market: 2 ${m.kind} for 1`));
  return [line, g];
}

export function terrainName(t) {
  return `${t[0].toUpperCase()}${t.slice(1)}`;
}

// The island as an SVG element: hexes, numbers, markets. Layers for pieces go on top of it.
// Which sea hexes to draw: one clean ring around the land, plus any sea hex mostly surrounded by
// drawn hexes (in the bays of a random-shaped island), so the sea has no holes
export function shownHexes(island) {
  const key = h => `${h.q},${h.r}`;
  const at = new Map(island.hexes.map((h, i) => [key(h), i]));
  const near = h => [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].map(([dq, dr]) => at.get(`${h.q + dq},${h.r + dr}`)).filter(i => i !== undefined);
  const shown = new Set();
  island.hexes.forEach((h, i) => {
    if (h.terrain !== 'sea' || near(h).some(n => island.hexes[n].terrain !== 'sea')) shown.add(i);
  });
  for (let added = true; added;) {
    added = false;
    island.hexes.forEach((h, i) => {
      if (!shown.has(i) && near(h).filter(n => shown.has(n)).length >= 4) { shown.add(i); added = true; }
    });
  }
  return shown;
}

// A hex's beach, art and number (again when a hidden hex is revealed: Fog Islands, Exploration)
export function dressHex(svg, h, i) {
  for (const old of svg.querySelectorAll(`[data-dress="${i}"]`)) old.remove();
  const into = name => svg.querySelector(`[data-layer="${name}"]`);
  const c = centre(h);
  if (h.terrain !== 'sea' && h.terrain !== 'fog' && h.terrain !== 'shoal') {
    into('shallows').append(el('polygon', { points: hexPoints(h), class: 'shallows', 'data-dress': i }));
    into('beach').append(el('polygon', { points: hexPoints(h), class: 'beach', 'data-dress': i }));
  }
  const art = terrainArt(h.terrain, (h.q * 7 + h.r * 3) % 2 !== 0);
  if (art) {
    const g = el('g', { transform: `translate(${c.x} ${c.y})`, 'data-dress': i, class: 'dress' });
    g.append(art);
    into('art').append(g);
  }
  if (h.number) {
    const g = el('g', { 'data-dress': i, class: 'disc' });
    g.append(el('circle', { cx: c.x, cy: c.y + 1.6, r: SIZE * 0.42, class: 'token-shade' }));
    g.append(el('circle', { cx: c.x, cy: c.y, r: SIZE * 0.42, class: 'token', 'data-number': h.number, 'data-token': i }));
    g.append(el('text', { x: c.x, y: c.y - 2, class: `number${pips(h.number) === 5 ? ' strong' : ''}` }, h.number));
    g.append(el('text', { x: c.x, y: c.y + 12, class: `pips${pips(h.number) === 5 ? ' strong' : ''}` }, '•'.repeat(pips(h.number))));
    into('numbers').append(g);
  }
}

export function islandSvg(island) {
  // Frame exactly the hexes drawn (land and one ring of sea), with a little room around them
  const shown = shownHexes(island);
  const xs = [], ys = [];
  for (const i of shown) {
    const c = centre(island.hexes[i]);
    xs.push(c.x);
    ys.push(c.y);
  }
  const padX = X + 4, padY = SIZE + 4;
  const minX = Math.min(...xs) - padX, minY = Math.min(...ys) - padY;
  const svg = el('svg', { viewBox: `${minX} ${minY} ${Math.max(...xs) + padX - minX} ${Math.max(...ys) + padY - minY}`, role: 'img', 'aria-label': `Island ${island.seed}` });
  // Gold fields (the sea expansion): striped, so they can't be mistaken for Fields
  const stripes = el('pattern', { id: 'gold-stripes', width: 8, height: 8, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' });
  stripes.append(el('rect', { width: 8, height: 8, class: 'gold-base' }), el('rect', { width: 3, height: 8, class: 'gold-stripe' }));
  const defs = el('defs');
  defs.append(stripes);
  svg.append(defs);

  // Bottom to top: the sea, the shallows and beach round the land, the land, its art, the numbers
  const layer = Object.fromEntries(['sea', 'shallows', 'beach', 'land', 'art', 'numbers'].map(n => [n, el('g', { 'data-layer': n })]));
  svg.append(...Object.values(layer));
  island.hexes.forEach((h, i) => {
    if (!shown.has(i)) return;
    const c = centre(h);
    const resource = TERRAIN_RESOURCE[h.terrain];
    // (A numbered sea hex is a fishing ground: Fishing)
    const title = h.terrain === 'sea'
      ? (h.number ? `Fishing ground (fish tokens), ${h.number}` : 'Sea')
      : `${terrainName(h.terrain)}${resource ? ` (${resource})` : ''}${h.number ? `, ${h.number}` : ''}`;
    const poly = el('polygon', { points: hexPoints(h), class: `hex t-${h.terrain}`, 'data-terrain': h.terrain, 'data-hex': i });
    poly.append(el('title', {}, title));
    layer[h.terrain === 'sea' ? 'sea' : 'land'].append(poly);
    dressHex(svg, h, i);
    if (h.terrain === 'lake') {
      layer.numbers.append(el('text', { x: c.x, y: c.y + 4, class: 'lake-numbers', 'data-lake': i }, LAKE_NUMBERS.join(' ')));
    }
  });

  // Markets: a tag just out to sea from the middle of their edge
  for (const m of island.markets) svg.append(...marketTag(island, m));
  return svg;
}
