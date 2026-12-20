// What the opening practice says (site/js/openings.js), without a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snake, verdict, placeAdvice, hutReasons, hutStrengths, pathReasons, progress } from '../site/js/openings.js';

// pips: Timber, Stone, Grain, Copper, Fish
const spot = (pips, more = {}) => ({ pips, market: null, room: 3, next: 8, ...more });
const kinds = (...args) => hutReasons(...args).map(r => r.kind);

test('the order and what each place in it means', () => {
  assert.deepEqual(snake(3), [0, 1, 2, 2, 1, 0]);
  assert.match(placeAdvice(0, 4, 1), /first, then 6 Huts/);
  assert.match(placeAdvice(2, 4, 1), /number 3 of 4, and 2 Huts/);
  assert.match(placeAdvice(3, 4, 1), /last, so you place both Huts in a row/);
  assert.match(placeAdvice(0, 4, 2), /last of all/);
  assert.match(placeAdvice(1, 4, 2), /1 more Hut will/);
  assert.match(placeAdvice(3, 4, 2), /3 more Huts will/);
});

test('verdicts: within luck of the best counts as the best', () => {
  assert.deepEqual([0, 2.9, 3, 7, 14].map(l => verdict(l).level), ['best', 'best', 'good', 'meh', 'bad']);
});

test('reasons name what the pick lacked, heaviest first', () => {
  assert.equal(kinds(spot([0, 0, 5, 0, 5]), spot([4, 0, 4, 4, 0]))[0], 'grow');
  assert.ok(kinds(spot([3, 0, 0, 0, 3]), spot([4, 5, 4, 0, 0])).includes('dots'));
  // The second Hut: filling a gap beats everything else
  const reasons = hutReasons(spot([5, 0, 5, 0, 0]), spot([0, 4, 0, 5, 0]), [5, 0, 5, 0, 2]);
  assert.equal(reasons[0].kind, 'variety');
  assert.match(reasons[0].text, /make 3 of the 5 resources; with the best corner it would be 5\. You'd also have Stone and Copper/);
  assert.match(hutReasons(spot([0, 4, 0, 0, 4]), spot([0, 4, 0, 0, 4], { market: 1 }), [0, 3, 3, 0, 0])[0].text, /2:1 Stone market, and you'd make plenty of Stone/);
  assert.deepEqual(kinds(spot([4, 0, 4, 0, 0], { room: 0, next: 0 }), spot([4, 0, 4, 0, 0])), ['room']);
});

test('a pick that looks as good on paper, or better, is explained honestly', () => {
  assert.deepEqual(kinds(spot([4, 0, 4, 0, 0]), spot([4, 0, 4, 0, 0])), ['close']);
  assert.deepEqual(kinds(spot([5, 0, 5, 0, 3]), spot([5, 0, 5, 0, 0])), ['close', 'trap']);
});

test('strengths and Paths', () => {
  assert.deepEqual(hutStrengths(spot([4, 0, 0, 5, 0], { market: 'any' }), null), ['9 dots', '2 resources', 'plenty of Timber and Copper to expand', 'a 3:1 market']);
  const path = (pips, more) => ({ edge: 1, spot: 2, pips, market: null, room: 2, ...more });
  assert.match(pathReasons(path(null, { spot: null, room: 0 }), path([5, 0, 5, 0, 0]))[0], /leads nowhere/);
  assert.match(pathReasons(path([2, 0, 0, 0, 0]), path([5, 0, 5, 0, 0]))[0], /10-dot corner/);
  assert.match(pathReasons(path([5, 0, 0, 0, 0]), path(null, { spot: null, room: 0 }))[0], /no free corner either/);
});

test('progress over past islands', () => {
  assert.equal(progress([]), null);
  const board = (loss, ...k) => ({ huts: [loss, loss], kinds: k });
  assert.deepEqual(progress([board(8, 'dots')]), { boards: 1, loss: 8, before: null, advice: null });
  const p = progress([...Array(10).fill(board(12, 'room')), ...Array(10).fill(board(4, 'variety'))]);
  assert.deepEqual([p.loss, p.before], [4, 12]);
  assert.match(p.advice, /too few resources/);
});
