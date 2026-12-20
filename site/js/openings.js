// What the opening practice says about a pick: the facts (from the engine, practice.rs) and the win
// chances (from the trial games) turned into advice. No page here, so tests can call it directly.
import { RESOURCES } from './board.js';

export const dots = s => s.pips.reduce((a, b) => a + b, 0);
const kinds = pips => pips.map((n, r) => (n ? r : -1)).filter(r => r >= 0);
const named = list => list.map(r => RESOURCES[r]).join(list.length === 2 ? ' and ' : ', ');
export const marketName = m => (m === 'any' ? '3:1 market' : `2:1 ${RESOURCES[m]} market`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// How a pick did: `loss` is the best choice's win chance minus the pick's, in points. With 800 games
// each, differences under about 3 points are luck.
export function verdict(loss) {
  if (loss < 3) return { level: 'best', text: 'As good as the best' };
  if (loss < 7) return { level: 'good', text: 'A good pick' };
  if (loss < 14) return { level: 'meh', text: 'There was better' };
  return { level: 'bad', text: 'A costly pick' };
}

// The order Huts go down in: 0, 1, 2, 2, 1, 0
export const snake = n => [...Array(n).keys(), ...[...Array(n).keys()].reverse()];

// What your place in the order means, before your first (round 1) or second Hut
export function placeAdvice(seat, players, round) {
  const between = 2 * (players - 1 - seat);
  if (round === 2) {
    return seat === 0
      ? 'You place last of all: nobody can take anything from you now. Fill the gaps your first Hut left.'
      : `After this Hut, ${plural(seat, 'more Hut')} will still go down. Fill the gaps your first Hut left.`;
  }
  if (between === 0) return 'You pick last, so you place both Huts in a row. Nobody can get in between: choose two corners that complete each other.';
  if (seat === 0) return `You pick first, then ${between} Huts go down before your second. Take the strongest corner outright: your second will be what's left, so don't count on a particular one.`;
  return `You pick number ${seat + 1} of ${players}, and ${between} Huts go down before your second. ${between <= 2 ? 'Little will change by then, so already look for two corners that work together.' : 'Take a strong corner now, and expect the good corners near it to be gone.'}`;
}

// Why the best Hut beat yours: [{kind, text}], the heaviest reason first. `first`: the dots per
// resource of your first Hut, for the second one (null before it).
export function hutReasons(pick, best, first) {
  const out = [];
  const add = (weight, kind, text) => out.push({ weight, kind, text });
  const gap = dots(best) - dots(pick);
  if (gap >= 2) add(gap * 2, 'dots', `Yours has ${dots(pick)} dots, the best has ${dots(best)}. Each dot is about one card every 36 rolls, so that's some ${gap} cards fewer by then.`);
  // Which resources the dots are: what grows you (Paths and Huts), and what Lodges cost
  const grow = s => s.pips[0] + s.pips[3], lodge = s => s.pips[1] + s.pips[2];
  if (grow(best) - grow(pick) >= 3) add((grow(best) - grow(pick)) * 1.5, 'grow', `The best makes more Timber and Copper (${grow(best)} dots against your ${grow(pick)}). Every Path and Hut costs both, so they decide who reaches the next good corner first.`);
  if (lodge(best) - lodge(pick) >= 3) add((lodge(best) - lodge(pick)) * 1.5, 'lodges', `The best makes more Stone and Grain (${lodge(best)} dots against your ${lodge(pick)}). They build Lodges, and Lodges bring most of a winner's Renown.`);
  const had = first ? kinds(first) : [];
  const all = s => [...new Set([...had, ...kinds(s.pips)])].sort();
  const mine = all(pick), theirs = all(best);
  if (theirs.length > mine.length) {
    const missing = theirs.filter(r => !mine.includes(r));
    add((theirs.length - mine.length) * (first ? 6 : 1.5), 'variety', first
      ? `Your two Huts make ${mine.length} of the 5 resources; with the best corner it would be ${theirs.length}. You'd also have ${named(missing)}, without having to trade for it.`
      : `Yours makes ${mine.length === 1 ? 'only 1 resource' : `${mine.length} different resources`}, the best makes ${theirs.length}. Variety means fewer trades to get going.`);
  }
  if (best.market !== null && pick.market === null) {
    const own = best.market === 'any' ? 0 : best.pips[best.market] + (first?.[best.market] ?? 0);
    add(own >= 4 ? 5 : 3, 'market', `The best sits on a ${marketName(best.market)}${own >= 4 ? `, and you'd make plenty of ${RESOURCES[best.market]} to trade there` : ''}. A market turns spare cards into what you're missing.`);
  }
  if (best.next - pick.next >= 3 || (pick.room === 0 && best.room > 0)) {
    add(2, 'room', pick.room === 0
      ? 'Yours is boxed in: no free spot for your next Hut two Paths away.'
      : `The best has more to grow into: a ${best.next}-dot corner two Paths away, against ${pick.next} dots from yours.`);
  }
  out.sort((a, b) => b.weight - a.weight);
  const reasons = out.slice(0, 3).map(({ kind, text }) => ({ kind, text }));
  if (!reasons.length) {
    reasons.push({ kind: 'close', text: 'On paper the best has no clear edge. The difference came out in the games: how well the numbers and resources work together, and what others leave you.' });
  }
  // More dots that still lost: the classic trap, worth saying
  if (gap <= -2) reasons.push({ kind: 'trap', text: `Yours has more dots (${dots(pick)} against ${dots(best)}), but dots aren't everything: which resources they are counts too.` });
  return reasons;
}

// What's strong about a corner, for a pick that was right
export function hutStrengths(s, first) {
  const all = new Set([...(first ? kinds(first) : []), ...kinds(s.pips)]);
  const out = [`${dots(s)} dots`, first ? `${all.size} of the 5 resources between your two Huts` : plural(all.size, 'resource')];
  if (s.pips[0] + s.pips[3] >= 6) out.push('plenty of Timber and Copper to expand');
  if (s.pips[1] + s.pips[2] >= 6) out.push('plenty of Stone and Grain for Lodges');
  if (s.market !== null) out.push(`a ${marketName(s.market)}`);
  return out;
}

// Why the best Path beat yours
export function pathReasons(pick, best) {
  if (best.spot === null) return ['The best leads to no free corner either, so this is mostly about where your line can go later.'];
  if (pick.spot === null) return [`Yours leads nowhere: no free Hut spot one Path further on. The best heads for a ${dots(best)}-dot corner.`];
  if (dots(best) - dots(pick) >= 2) return [`The best heads for a ${dots(best)}-dot corner; the best one beyond yours has ${dots(pick)}. Point your starting Paths at your third Hut.`];
  if (best.market !== null && pick.market === null) return [`The best heads for a ${marketName(best.market)}.`];
  if (best.room > pick.room) return [`The best leaves ${plural(best.room, 'spot')} open for your next Hut, yours ${pick.room}. If someone takes one, you still have another.`];
  return ['They lead to much the same corners. The difference came out in the games: who gets in your way, and where your line can go on.'];
}

// What to work on, from past islands: [{huts: [loss, loss], kinds: [...]}], newest last
export const KIND_ADVICE = {
  dots: 'you pass over a corner that simply has more dots',
  grow: 'you take too little Timber and Copper, which build Paths and Huts',
  lodges: 'you take too little Stone and Grain, which build Lodges',
  variety: 'your Huts cover too few resources',
  market: 'you pass over a market',
  room: 'you leave yourself little room to grow',
};
export function progress(boards) {
  if (!boards.length) return null;
  const average = list => list.reduce((a, b) => a + b, 0) / list.length;
  const last = boards.slice(-10), before = boards.slice(-20, -10);
  const count = {};
  for (const k of last.flatMap(b => b.kinds)) if (KIND_ADVICE[k]) count[k] = (count[k] ?? 0) + 1;
  const [most] = Object.entries(count).sort((a, b) => b[1] - a[1]);
  return {
    boards: last.length,
    loss: average(last.flatMap(b => b.huts)),
    before: before.length === 10 ? average(before.flatMap(b => b.huts)) : null,
    advice: most && most[1] >= 2 ? KIND_ADVICE[most[0]] : null,
  };
}
