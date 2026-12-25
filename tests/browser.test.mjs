// The pages in real browsers: WebKit (Safari's engine, as on iPhones) and Chromium (Android, desktop).
// A person plays against bots only by clicking what the page lights up; the invite link gives each friend
// a seat; nothing logs an error (including the security policy refusing something); phones don't
// scroll sideways.
import { test as nodeTest, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { start } from '../server/server.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const server = await start({ port: 0, host: '127.0.0.1', botDelay: 20, offerWait: 300 });
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

// A second server whose bots move without a pause, for games set up through the API
const fast = await start({ port: 0, host: '127.0.0.1', botDelay: 0 });
const fastBase = `http://127.0.0.1:${fast.address().port}`;
after(() => fast.close());

// CI splits these across machines: BROWSER=webkit runs one browser's tests, and SHARD=2/3 every
// third test from the second on (in the order they're written). BROWSER=none runs none (CI's unit
// job runs every other test file). Unset: everything, as locally.
const [part, parts] = (process.env.SHARD || '1/1').split('/').map(Number);
if (!(parts >= 1 && part >= 1 && part <= parts)) throw new Error(`SHARD must look like 2/3, not ${process.env.SHARD}`);
let written = 0, registered = 0;
const test = (...args) => { if (written++ % parts === part - 1) { registered++; nodeTest(...args); } };
const ALL_BROWSERS = { chromium, webkit };
if (process.env.BROWSER && process.env.BROWSER !== 'none' && !ALL_BROWSERS[process.env.BROWSER]) throw new Error(`BROWSER must be ${Object.keys(ALL_BROWSERS).join(', ')} or none`);
const BROWSERS = Object.fromEntries(Object.entries(ALL_BROWSERS).filter(([n]) => !process.env.BROWSER || n === process.env.BROWSER));

// A game against a bot where it's your turn and you can play a project, reached through the API:
// buy project cards whenever possible, trade with the bank for a missing Stone, Grain or Fish, build
// Huts and Lodges for more cards. A simple strategy that usually gets there within 150 of the tester's
// turns (median ~35 with a bot opponent, measured Nov 16; 30 was too few), so start a fresh game when
// one doesn't (8 tries). The budget is turns, not seconds: a time
// budget failed whenever other test files kept the CPU busy (Nov 16: all 8 tries timed out in
// Chromium while the 6-seat API game ran alongside).
// Settings: win at 20 Renown (the most allowed) and a big deck without Lighthouses (never played).
// `deck`: other deck settings (e.g. only Market Days). `passive`: the other seat is a friend this
// helper plays (roll, end, nothing else) instead of a bot. Needed with a Market-Day-only deck: the
// bot buys Market Days and takes the tester's cards with them, so the tester then got a project in
// only ~27% of tries (11 of 40, measured Nov 16) and all 8 tries failed now and then. With any deck,
// a bot opponent sometimes buys the whole deck first (9 of 40 tries never got a project).
async function gameWithPlayableProject(deck = {}, passive = false) {
  const settings = { win: 20, 'projects.deck.pilot': 30, 'projects.deck.lighthouse': 0, 'projects.deck.roadCrew': 10, 'projects.deck.harvest': 10, 'projects.deck.marketDay': 10, ...deck };
  const PROJECT = [1, 2, 4];
  const tries = [];
  for (let attempt = 0; attempt < 8; attempt++) {
    const other = passive ? { kind: 'person', name: 'Friend' } : { kind: 'bot' };
    const { id, key, invites } = await (await fetch(fastBase + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, other], settings }) })).json();
    assert.ok(id, 'the game was made with these settings');
    const friend = passive ? invites[0].key : null;
    let turns = 0;
    for (const end = Date.now() + 60_000; turns < 150 && Date.now() < end; ) {
      const v = (await (await fetch(`${fastBase}/api/games/${id}?k=${key}`)).json()).view;
      if (v.phase === 'over') break;
      if (passive && v.toAct !== v.you) {
        // The friend's move: setup spots, rolling, discarding, ending; never building or buying
        const fv = (await (await fetch(`${fastBase}/api/games/${id}?k=${friend}`)).json()).view;
        const move = fv.legal.find(m => m === 'roll') ?? fv.legal.find(m => m === 'end') ?? fv.legal[0];
        if (move) await fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: friend, move }) });
        continue;
      }
      if (v.toAct !== v.you || !v.legal.length) { await new Promise(r => setTimeout(r, 2)); continue; }
      if (v.legal.some(m => m.startsWith('play '))) return { id, key, v };
      const need = PROJECT.find(r => v.hand[r] === 0);
      const spare = a => v.hand[a] - (PROJECT.includes(a) ? 1 : 0) >= 4;
      const trade = need === undefined ? undefined
        : v.legal.find(m => { const [w, a, b] = m.split(' '); return w === 'trade' && Number(b) === need && spare(Number(a)); });
      const pick = v.legal.find(m => m.startsWith('buy ')) ?? trade ?? v.legal.find(m => m.startsWith('lodge ')) ?? v.legal.find(m => m.startsWith('hut '))
        ?? v.legal.find(m => m === 'roll') ?? v.legal.find(m => m === 'end') ?? v.legal[0];
      const res = await fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: key, move: pick }) });
      assert.equal(res.status, 200, `the server took the legal move ${pick}`);
      if (pick === 'roll') turns++;
    }
    tries.push(`${id} (${turns} turns)`);
  }
  assert.fail(`no playable project in ${tries.length} games`);
}

async function open(type, viewport = { width: 1200, height: 900 }) {
  const browser = await type.launch();
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  return { browser, page, errors };
}

for (const [name, type] of Object.entries(BROWSERS)) {
  test(`${name}: start a game against bots and play it by clicking`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(base + '/');
      await page.fill('input[name="name"]', 'Tester');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      const clicks = { corner: 0, edge: 0, hex: 0, roll: 0, trade: 0, end: 0, other: 0 };
      for (let i = 0; i < 600 && clicks.roll < 8; i++) {
        const state = await page.evaluate(() => ({ phase: document.body.dataset.phase, mine: document.body.dataset.myTurn === 'true' }));
        if (state.phase === 'over') break;
        if (!state.mine) { await page.waitForTimeout(25); continue; }
        const before = await page.evaluate(() => document.querySelector('#log').textContent);
        // The board first (lit corners, edges, hexes), then the buttons
        if (await page.locator('.target.corner').count()) { await page.locator('.target.corner').first().click({ force: true }); clicks.corner++; }
        else if (await page.locator('.target.edge').count()) { await page.locator('.target.edge').first().click({ force: true }); clicks.edge++; }
        else if (await page.locator('.target.hex-target').count()) { await page.locator('.target.hex-target').first().click({ force: true }); clicks.hex++; }
        else if (await page.locator('#choices button', { hasText: 'Roll' }).count()) { await page.locator('#choices button', { hasText: 'Roll' }).click(); clicks.roll++; }
        else if (clicks.trade < 2 && await page.locator('#trade-box:not([hidden]) #trade').count()) {
          // The bank, in the trade window: it shows the swap, and closes once it's done
          await page.click('[data-tab="trade"]');
          await page.locator('#trade-panes [data-pick="bank"]').click();
          assert.deepEqual(await page.locator('#bank-swap .swap-label').allTextContents(), ['You give', 'You get']);
          assert.equal(await page.locator('#bank-swap .get .tile b').textContent(), '1');
          await page.click('#trade');
          await page.locator('#trade-window').waitFor({ state: 'hidden' });
          clicks.trade++;
        }
        else if (await page.locator('#choices button', { hasText: 'End turn' }).count()) { await page.locator('#choices button', { hasText: 'End turn' }).click(); clicks.end++; }
        else if (await page.locator('#choices button').count()) { await page.locator('#choices button').first().click(); clicks.other++; }
        // Each click is a move the server accepted: the log changes
        try {
          await page.waitForFunction(b => document.querySelector('#log').textContent !== b || document.querySelector('#move-error').textContent, before, { timeout: 5000 });
        } catch {
          const seen = await page.evaluate(() => ({
            status: document.querySelector('#status').textContent,
            choices: [...document.querySelectorAll('#choices button')].map(b => b.textContent),
            targets: document.querySelectorAll('.target').length,
            myTurn: document.body.dataset.myTurn,
            phase: document.body.dataset.phase,
            log: [...document.querySelectorAll('#log li')].slice(0, 3).map(l => l.textContent),
          }));
          assert.fail(`no move after a click (clicks so far ${JSON.stringify(clicks)}): ${JSON.stringify(seen)}`);
        }
        assert.equal(await page.textContent('#move-error'), '', 'the server accepted every click');
      }
      assert.equal(clicks.corner, 2, 'two setup Huts');
      assert.ok(clicks.edge >= 2, 'two setup Paths');
      assert.ok(clicks.roll >= 8, `rolled 8 times (${JSON.stringify(clicks)})`);
      assert.ok(await page.locator('.building').count() >= 6, 'everyone\'s setup Huts are drawn');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: a sea game: gold, the pirate, the Ship shop, and a setup ship placed by clicking`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(base + '/');
      await page.fill('input[name="name"]', 'Tester');
      await page.click('[data-game="sea"]');   // New Shores is picked first
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      assert.ok(await page.locator('polygon.t-gold').count() >= 2, 'gold fields');
      assert.equal(await page.locator('[data-pirate]').count(), 1, 'the pirate');
      assert.equal(await page.locator('#shop [data-build="ship"]').count(), 1, 'the Ship in the shop');
      assert.equal(await page.locator('#shop [data-build="moveship"]').count(), 1, 'Move a ship in the shop');
      const clicks = { hut: 0, ship: 0, path: 0, roll: 0, other: 0 };
      for (let i = 0; i < 600 && clicks.roll < 8; i++) {
        const state = await page.evaluate(() => ({ phase: document.body.dataset.phase, mine: document.body.dataset.myTurn === 'true' }));
        if (state.phase === 'over') break;
        if (!state.mine) { await page.waitForTimeout(25); continue; }
        const before = await page.evaluate(() => document.querySelector('#log').textContent);
        if (await page.locator('.target.corner').count()) {
          // In setup, the lit corner nearest the sea (a coastal spot, so a ship can follow)
          const k = await page.evaluate(() => {
            const seas = [...document.querySelectorAll('polygon.t-sea')].map(p => {
              const pts = p.getAttribute('points').split(' ').map(s => s.split(',').map(Number));
              return [pts.reduce((a, q) => a + q[0], 0) / pts.length, pts.reduce((a, q) => a + q[1], 0) / pts.length];
            });
            const corners = [...document.querySelectorAll('.target.corner')];
            const d = c => Math.min(...seas.map(([x, y]) => Math.hypot(x - c.cx.baseVal.value, y - c.cy.baseVal.value)));
            return corners.reduce((best, c, i) => (d(c) < d(corners[best]) ? i : best), 0);
          });
          await page.locator('.target.corner').nth(k).click({ force: true });
          clicks.hut++;
        } else if (await page.locator('.target.edge.sea').count()) { await page.locator('.target.edge.sea').first().click({ force: true }); clicks.ship++; }
        else if (await page.locator('.target.edge').count()) { await page.locator('.target.edge').first().click({ force: true }); clicks.path++; }
        else if (await page.locator('.target.hex-target').count()) { await page.locator('.target.hex-target').first().click({ force: true }); clicks.other++; }
        else if (await page.locator('#choices button', { hasText: 'Roll' }).count()) { await page.locator('#choices button', { hasText: 'Roll' }).click(); clicks.roll++; }
        else if (await page.locator('#choices button', { hasText: 'End turn' }).count()) { await page.locator('#choices button', { hasText: 'End turn' }).click(); }
        else if (await page.locator('#choices button').count()) { await page.locator('#choices button').first().click(); clicks.other++; }
        await page.waitForFunction(b => document.querySelector('#log').textContent !== b || document.querySelector('#move-error').textContent, before, { timeout: 5000 });
        assert.equal(await page.textContent('#move-error'), '', 'the server accepted every click');
      }
      assert.equal(clicks.hut, 2, 'two setup Huts');
      assert.ok(clicks.ship >= 1, `a setup ship (${JSON.stringify(clicks)})`);
      assert.ok(await page.locator('.road.ship').count() >= 1, 'ships are drawn dashed');
      assert.ok(clicks.roll >= 8);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  for (const [label, seats, settings] of [
    ['event cards, the friendly squall and Strongest Ports', 3, { 'variant.events': true, 'variant.friendly': true, 'variant.ports': true }],
    ['the two-player variant', 2, { 'variant.two': true }],
    ['the sea scenario Cloth', 3, { sea: true, 'sea.scenario': 6 }],
    ['the sea scenario Fog Islands', 3, { sea: true, 'sea.scenario': 3 }],
    ['the sea scenario Wonders', 3, { sea: true, 'sea.scenario': 8 }],
    ['the sea scenario The Forgotten Tribe', 3, { sea: true, 'sea.scenario': 5 }],
    ['the sea scenario The Pirate Islands', 3, { sea: true, 'sea.scenario': 7 }],
    ['the variants box scenario Fishing', 3, { 'box.scenario': 1 }],
    ['the variants box scenario Rivers', 3, { 'box.scenario': 2 }],
    ['the variants box scenario Merchant trains', 3, { 'box.scenario': 3 }],
    ['the variants box scenario Raider attack', 3, { 'box.scenario': 4 }],
    ['the variants box scenario Traders and raiders', 3, { 'box.scenario': 5 }],
    ['Raider attack with the two-player variant', 2, { 'box.scenario': 4, 'variant.two': true }],
    ['Merchant trains with the two-player variant', 2, { 'box.scenario': 3, 'variant.two': true }],
    ['the exploration expansion: Land Ho!', 3, { explore: 1 }],
    ['the exploration expansion: the full game', 3, { explore: 5 }],
    ['the city expansion', 3, { city: true }],
    ['the city expansion and the sea (New Shores)', 3, { city: true, sea: true, 'sea.scenario': 1 }],
  ]) {
    test(`${name}: a game with ${label}, played by clicking`, async () => {
      const others = Array.from({ length: seats - 1 }, () => ({ kind: 'bot' }));
      const { id, key } = await (await fetch(base + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, ...others], settings }) })).json();
      assert.ok(id, 'the game was made');
      const { browser, page, errors } = await open(type);
      try {
        await page.goto(`${base}/?g=${id}#k=${key}`);
        await page.waitForSelector('#board svg');
        let rolls = 0;
        for (let i = 0; i < 800 && rolls < 10; i++) {
          const state = await page.evaluate(() => ({ phase: document.body.dataset.phase, mine: document.body.dataset.myTurn === 'true' }));
          if (state.phase === 'over') break;
          if (!state.mine) { await page.waitForTimeout(25); continue; }
          const before = await page.evaluate(() => document.querySelector('#log').textContent);
          if (await page.locator('.target').count()) {
            // A two-step pick (a ship, knight or raider, then where it goes): the first click only selects
            const from = await page.locator('.target').first().evaluate(t => t.classList.contains('from'));
            await page.locator('.target').first().click({ force: true });
            if (from) await page.locator('.target').first().click({ force: true });
          } else if (await page.locator('#choices button', { hasText: 'Roll' }).count()) { await page.locator('#choices button', { hasText: 'Roll' }).click(); rolls++; }
          else if (await page.locator('#choices button', { hasText: 'End turn' }).count()) await page.locator('#choices button', { hasText: 'End turn' }).click();
          else if (await page.locator('#choices button').count()) await page.locator('#choices button').first().click();
          await page.waitForFunction(b => document.querySelector('#log').textContent !== b || document.querySelector('#move-error').textContent, before, { timeout: 5000 });
          assert.equal(await page.textContent('#move-error'), '', 'the server accepted every click');
        }
        assert.ok(rolls >= 10 || (await page.evaluate(() => document.body.dataset.phase)) === 'over', `rolled ${rolls} times`);
        if (settings['variant.events']) assert.equal(await page.locator('#dice .event-card').count(), 1, 'an event card instead of dice');
        if (settings['variant.two']) assert.ok(await page.locator('.building title', { hasText: 'Neutral' }).count() >= 2, 'the neutral Huts');
        if (settings['sea.scenario'] === 6) assert.equal(await page.locator('.village-cloth').count(), 8, 'eight villages with their cloth');
        if (settings['sea.scenario'] === 3) assert.ok(await page.locator('polygon.t-fog').count() > 0, 'fog');
        if (settings['sea.scenario'] === 7) {
          assert.equal(await page.locator('#board [data-fleet]').count(), 1, 'the fleet');
          assert.equal(await page.locator('#board .squall').count(), 0, 'no squall');
        }
        if (settings.explore) {
          assert.equal(await page.locator('#board polygon[data-terrain="council"]').count(), 1, 'the Council');
          assert.ok(await page.locator('#board polygon[data-terrain="fog"]').count() >= 1 || (await page.evaluate(() => document.body.dataset.phase)) === 'over', 'hidden hexes');
          // Every ship in the game is drawn. (There may be none just then: a ship that settles goes home.) Asked
          // again for a moment, in case a bot moves between the two looks
          let drawn, ships;
          for (let i = 0; i < 50 && (ships === undefined || drawn !== ships); i++) {
            if (i) await page.waitForTimeout(50);
            ships = (await (await fetch(`${base}/api/games/${id}`)).json()).view.explore.ships.length;
            drawn = await page.locator('#board [data-boat]').count();
          }
          assert.equal(drawn, ships, 'ships');
          assert.equal(await page.locator('#shop [data-build="lodge"]').count(), 0, 'no Lodges');
        }
        if (settings['box.scenario'] === 5) {
          assert.equal(await page.locator('#board polygon[data-terrain="glassworks"]').count(), 1, 'the Glassworks');
          assert.equal(await page.locator('#board [data-barbarian]').count(), 3, 'three raiders');
          assert.equal(await page.locator('#board [data-cart]').count(), 3, 'a wagon each');
        }
        if (settings['box.scenario'] === 4) {
          assert.equal(await page.locator('#board polygon[data-terrain="keep"]').count(), 1, 'the Keep');
          // (Raiders on the board depend on the island and the game: a coastal 2 or 12 isn't certain)
          assert.equal(await page.locator('#board polygon.hex').count() > 0, true);
        }
        if (settings['box.scenario'] === 3) assert.equal(await page.locator('#board polygon[data-terrain="oasis"]').count(), 1, 'the watering hole');
        if (settings['box.scenario'] === 2) {
          assert.equal(await page.locator('#board .river').count(), 2, 'two rivers');
          assert.equal(await page.locator('#board .bridge-site').count(), 6, 'six bridge sites');
          assert.match(await page.textContent('#players'), /coin/, 'coins shown');
          assert.ok(await page.locator('#shop [data-build="bridge"]').count() === 1, 'bridges in the shop');
        }
        if (settings['box.scenario'] === 1) {
          assert.equal(await page.locator('#board [data-lake]').count(), 1, 'the Lake with its numbers');
          assert.equal(await page.locator('#board polygon.t-sea title', { hasText: 'Fishing ground' }).count(), 6, 'six fishing grounds');
        }
        if (settings.city) {
          assert.equal(await page.locator('#tab-city').isHidden(), false, 'the City tab');
          await page.click('#tab-city');
          assert.match(await page.textContent('#raiders'), /Raiders: \d of 7 steps/);
          assert.equal(await page.locator('#tracks li').count(), 3, 'three improvement tracks');
          assert.equal(await page.locator('#hand li').count(), 8, 'resources and commodities in the hand');
          if ((await page.evaluate(() => document.body.dataset.phase)) !== 'over') assert.equal(await page.locator('#dice .event-die').count(), 1, 'the event die');
          await page.click('#tab-build');
          assert.ok(await page.locator('#shop [data-build="recruit"]').count() === 1, 'knights in the shop');
          if (settings.sea) assert.ok(await page.locator('#shop [data-build="ship"]').count() === 1, 'ships in the shop before the pirate arrives');
        }
        if (settings['sea.scenario'] === 5) assert.ok(await page.locator('#board .prize').count() > 0, 'prizes on the sea');
        if (settings['sea.scenario'] === 8) {
          assert.equal(await page.locator('#shop [data-item^="wonder-"]').count(), 5, 'the five wonders in the shop');
          assert.ok(await page.locator('#board .marker').count() >= 9, 'wall, bridge and no-setup markers');
        }
        assert.deepEqual(errors, []);
      } finally {
        await browser.close();
      }
    });
  }

  test(`${name}: one invite link: each friend who opens it types a name and takes an open seat; once full, others watch`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(base + '/');
      await page.fill('input[name="name"]', 'Ann');
      await page.click('[data-seat="1"][data-kind="person"]');
      await page.click('[data-seat="2"][data-kind="person"]');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#invite-link');
      assert.equal(await page.locator('.player.open-seat').count(), 2, 'two open seats');
      const link = await page.inputValue('#invite-link');
      assert.match(link, /\/\?g=[A-Za-z0-9]{12}#join=/);
      // Two friends, the same link
      const join = async name => {
        const friend = await (await browser.newContext()).newPage();
        friend.on('pageerror', e => errors.push(e.message));
        await friend.goto(link);
        await friend.locator('#join[open]').waitFor();
        assert.ok(!friend.url().includes('#join='), 'the invite leaves the address');
        await friend.fill('#join-name', name);
        await friend.click('#join-go');
        await friend.waitForFunction(n => [...document.querySelectorAll('.player strong')].some(s => s.textContent === `${n} (you)`), name);
        return friend;
      };
      const matt = await join('Matt');
      await page.waitForFunction(() => document.querySelectorAll('.player.open-seat').length === 1);
      await join('Todd');
      // Full: the host's Invite tab goes, both friends show as online, and a latecomer can only watch
      await page.waitForSelector('#tab-invite[hidden]', { state: 'attached' });
      await page.waitForFunction(() => ['Matt', 'Todd'].every(n => [...document.querySelectorAll('.player')].some(p => p.textContent.includes(n) && !p.textContent.includes('away'))));
      assert.equal(await matt.locator('#tab-invite').isHidden(), true);
      const late = await (await browser.newContext()).newPage();
      late.on('pageerror', e => errors.push(e.message));
      await late.goto(link);
      await late.locator('#join[open]').waitFor();
      assert.equal(await late.textContent('#join-title'), 'This game is full');
      await late.click('#join-watch');
      await late.locator('#join[open]').waitFor({ state: 'detached' }).catch(() => {});
      assert.equal(await late.locator('#join').evaluate(d => d.open), false);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  // An update restarts the server: games are saved, and an open page reconnects by itself. While the server
  // is down Cloudflare answers with an error page, after which browsers stop retrying on their own.
  test(`${name}: a server restart mid-game: the page says it's reconnecting, comes back by itself, and play goes on`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'settlers-restart-'));
    let own = await start({ port: 0, host: '127.0.0.1', botDelay: 0, dataDir: dir });
    const port = own.address().port;
    const { browser, page, errors } = await open(type);
    try {
      const { id, key } = await (await fetch(`http://127.0.0.1:${port}/api/games`, { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Ann' }, { kind: 'bot' }] }) })).json();
      await page.goto(`http://127.0.0.1:${port}/?g=${id}#k=${key}`);
      await page.waitForSelector('.target.corner');
      // Down: the live stream gets an error page, as from Cloudflare
      let refused = 0;
      await page.route('**/live?**', route => { refused++; return route.fulfill({ status: 502, body: 'Bad gateway' }); });
      own.games.stop();
      await new Promise(r => { own.close(r); own.closeAllConnections(); });
      await page.waitForFunction(() => document.querySelector('#move-error').textContent.startsWith('Reconnecting'));
      // Up again on the same folder and port
      // The browser's own retry must meet the error page (after which only the page's retry brings it back)
      for (let i = 0; i < 100 && !refused; i++) await page.waitForTimeout(100);
      assert.ok(refused > 0, 'the stream met the error page');
      own = await start({ port, host: '127.0.0.1', botDelay: 0, dataDir: dir });
      await page.unroute('**/live?**');
      await page.waitForFunction(() => document.querySelector('#move-error').textContent === '', null, { timeout: 20_000 });
      // The same game: our setup Hut goes down, and the bot answers with its own
      const before = await page.locator('.building').count();
      await page.locator('.target.corner').first().click({ force: true });
      await page.waitForFunction(n => document.querySelectorAll('.building').length > n, before);
      // The refused stream and the failed reconnects are logged by the browser; nothing else may be
      assert.deepEqual(errors.filter(e => !/502|Bad Gateway|EventSource|ERR_CONNECTION_REFUSED|Could not connect|Failed to load resource/i.test(e)), []);
    } finally {
      await browser.close();
      own.games.stop();
      await new Promise(r => { own.close(r); own.closeAllConnections(); });
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Bug report 10: the roll in the turn bar was too small to notice. Each roll now shows big over the board.
  for (const still of [false, true]) {
    test(`${name}: your roll shows big over the board, lands on the real dice and never takes a click${still ? ' (reduced motion: no tumble)' : ''}`, async () => {
      const { browser, page, errors } = await open(type);
      try {
        if (still) await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto(base + '/');
        await page.click('[data-remove="2"]');   // you and one bot
        await page.click('button[type="submit"]');
        await page.waitForSelector('#board svg');
        // Through setup by clicking, to the first time it's ours to roll
        for (let i = 0; i < 100; i++) {
          const mine = await page.evaluate(() => document.body.dataset.myTurn === 'true');
          if (!mine) { await page.waitForTimeout(25); continue; }
          if (await page.locator('#choices button', { hasText: 'Roll' }).count()) break;
          const before = await page.evaluate(() => document.querySelector('#log').textContent);
          if (await page.locator('.target.corner').count()) await page.locator('.target.corner').first().click({ force: true });
          else if (await page.locator('.target.edge').count()) await page.locator('.target.edge').first().click({ force: true });
          else if (await page.locator('#choices button').count()) await page.locator('#choices button').first().click();
          await page.waitForFunction(b => document.querySelector('#log').textContent !== b, before, { timeout: 5000 });
        }
        await page.locator('#choices button', { hasText: 'Roll' }).click();
        await page.waitForFunction(() => {
          const box = document.querySelector('#roll-show');
          return !box.hidden && box.querySelector('.roll-who')?.textContent.startsWith('You rolled');
        });
        const first = await page.evaluate(() => document.querySelector('#roll-show').className);
        if (still) assert.match(first, /landed/, 'with reduced motion it lands at once');
        assert.equal(/tumbling/.test(first), !still, `tumbles only with motion (${first})`);
        // It never takes a click: what's under its middle is the board, not it
        const under = await page.evaluate(() => {
          const r = document.querySelector('#roll-show').getBoundingClientRect();
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('#roll-show') === null;
        });
        assert.ok(under, 'a click in its middle reaches the board');
        // It lands on the real roll: the same faces as the turn bar, and their total
        await page.waitForSelector('#roll-show.landed');
        const shown = await page.evaluate(() => ({
          big: [...document.querySelectorAll('#roll-show .die')].map(d => Number(d.dataset.face)),
          bar: [...document.querySelectorAll('#dice .die')].map(d => Number(d.dataset.face)),
          total: Number(document.querySelector('#roll-show .roll-total').textContent),
          bigPips: document.querySelectorAll('#roll-show .pip').length,
        }));
        assert.deepEqual(shown.big, shown.bar);
        assert.equal(shown.total, shown.bar[0] + shown.bar[1]);
        assert.equal(shown.bigPips, shown.total, 'the faces drawn add up to the total');
        assert.ok(shown.big.every(n => n >= 1 && n <= 6));
        // Then it goes away by itself
        await page.waitForSelector('#roll-show', { state: 'hidden', timeout: 5000 });
        assert.deepEqual(errors, []);
      } finally {
        await browser.close();
      }
    });
  }

  // Bug reports 11 and 12: the squall's dashes fit its circle exactly; the log reads oldest first, numbered
  // from the game's start, and opens at the newest move
  test(`${name}: the squall's dashes fit its circle, and the log reads oldest first from move 1`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      // Moves made through the API (whatever the dice), so the page opens on a log longer than the window (it was 12 lines once)
      const { id, seat, key } = await (await fetch(fastBase + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, { kind: 'bot' }] }) })).json();
      let g;
      for (let i = 0; i < 400; i++) {
        g = await (await fetch(`${fastBase}/api/games/${id}?k=${key}`)).json();
        if (g.log.length > 60 || g.view.phase === 'over') break;
        if (g.view.toAct !== seat) { await new Promise(r => setTimeout(r, 5)); continue; }
        const legal = g.view.legal;
        await fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: key, move: legal.find(m => m === 'roll') ?? legal.find(m => m === 'end') ?? legal[0] }) });
      }
      assert.ok(g.log.length > 60, `played past 60 moves (${g.log.length})`);
      await page.goto(`${fastBase}/?g=${id}#k=${key}`);
      await page.waitForSelector('#board svg circle.squall');
      const fit = await page.evaluate(() => {
        const c = document.querySelector('circle.squall');
        const [dash, gap] = c.getAttribute('stroke-dasharray').split(/[ ,]+/).map(Number);
        return { repeats: (2 * Math.PI * c.r.baseVal.value) / (dash + gap), dash, gap };
      });
      assert.ok(Math.abs(fit.repeats - Math.round(fit.repeats)) < 1e-6, `a whole number of dashes (${fit.repeats})`);
      assert.ok(fit.dash > 2 && fit.dash < 4 && fit.dash === fit.gap, `dashes about as before (${fit.dash})`);
      await page.click('[data-tab="log"]');
      const log = await page.evaluate(() => {
        const ol = document.querySelector('#log');
        return { reversed: ol.reversed, start: ol.start, items: [...ol.children].map(li => li.textContent), atBottom: ol.scrollHeight - ol.scrollTop - ol.clientHeight < 2, scrolls: ol.scrollHeight > ol.clientHeight };
      });
      assert.ok(log.items.length > 12, `more than 12 moves shown (${log.items.length})`);
      assert.equal(log.reversed, false, 'oldest first');
      assert.equal(log.start, 1, 'numbered from the first move of the game');
      assert.match(log.items[0], /Hut/, `the first line is the first setup Hut (${log.items[0]})`);
      assert.ok(log.scrolls, 'long enough to scroll');
      assert.ok(log.atBottom, 'opens at the newest move');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  // Cards one player loses to a 7 read as one log line: "lost 3 Timber, 1 Grain"
  // Bug report 17: the roll's text over the board faded after 4 s; it now stays until the turn ends
  test(`${name}: what was rolled stays over the board until the roller ends the turn`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      // A friend who never moves (so no other roll replaces the text), and both setups played through the API
      const { id, seat, key, invites } = await (await fetch(fastBase + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, { kind: 'person', name: 'Friend' }] }) })).json();
      const keys = { [seat]: key, [invites[0].seat]: invites[0].key };
      const view = async k => (await (await fetch(`${fastBase}/api/games/${id}?k=${k}`)).json()).view;
      const move = (k, m) => fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k, move: m }) });
      for (let i = 0; i < 40; i++) {
        const w = await view('');
        if (!w.phase.startsWith('setup')) break;
        await move(keys[w.toAct], (await view(keys[w.toAct])).legal[0]);
      }
      // The friend's first turn, if theirs: roll and end, before the page opens
      for (let i = 0; i < 20 && (await view('')).toAct !== seat; i++) {
        const f = await view(invites[0].key);
        await move(invites[0].key, f.legal.find(m => m === 'roll') ?? f.legal.find(m => m === 'end') ?? f.legal[0]);
      }
      assert.equal((await view(key)).phase, 'preRoll', 'our turn, before the roll');
      await page.goto(`${fastBase}/?g=${id}#k=${key}`);
      await page.waitForSelector('#board svg');
      // Rolling is asked for in the middle of the screen; put away, the button is in the turn bar
      const ask = page.locator('#ask');
      await ask.locator('#choices button', { hasText: 'Roll' }).waitFor();
      await page.waitForTimeout(300);   // (it grows as it appears)
      const at = await ask.boundingBox();
      assert.ok(Math.abs(at.x + at.width / 2 - 600) < 12 && Math.abs(at.y + at.height / 2 - 450) < 2, `centred (${JSON.stringify(at)})`);
      await page.click('#ask-away');
      await ask.waitFor({ state: 'hidden' });
      assert.ok(await page.locator('#turnbar #choices button', { hasText: 'Roll' }).isVisible());
      await page.locator('#choices button', { hasText: 'Roll' }).click();
      await page.waitForFunction(() => /^You rolled \d+/.test(document.querySelector('#toast').textContent) && !document.querySelector('#toast').hidden);
      await page.waitForTimeout(4500);
      assert.ok(await page.locator('#toast').isVisible(), 'still there after 4 s');
      assert.match(await page.textContent('#toast'), /^You rolled \d+/);
      // Whatever the roll asks (a 7: the squall, maybe a steal), then End turn; the text stays until then
      for (let i = 0; i < 10 && !(await view(key)).legal.includes('end'); i++) await move(key, (await view(key)).legal[0]);
      await page.locator('#choices button', { hasText: 'End turn' }).waitFor();
      assert.ok(await page.locator('#toast').isVisible(), 'still there before End turn');
      await page.locator('#choices button', { hasText: 'End turn' }).click();
      await page.locator('#toast').waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: cards lost to a 7 read as one log line`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      const { id, seat, key } = await (await fetch(fastBase + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, { kind: 'bot' }, { kind: 'bot' }], settings: { 'discard.over': 4 } }) })).json();
      const lostSum = e => Object.values(e.lost ?? {}).reduce((a, b) => a + b, 0);
      let g;
      for (let i = 0; i < 3000; i++) {
        g = await (await fetch(`${fastBase}/api/games/${id}?k=${key}`)).json();
        // Stop once a 2-card discard is done and the game waits on us, so the log can't change under the test
        const done = g.log.findIndex(e => lostSum(e) >= 2);
        if ((done >= 0 && done < g.log.length - 1 && g.view.toAct === seat) || g.view.phase === 'over') break;
        if (g.view.toAct !== seat) { await new Promise(r => setTimeout(r, 2)); continue; }
        const legal = g.view.legal;
        await fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: key, move: legal.find(m => m === 'roll') ?? legal.find(m => m === 'end') ?? legal[0] }) });
      }
      const merged = g.log.find(e => lostSum(e) >= 2);
      assert.ok(merged, 'someone lost 2 or more cards to one 7');
      await page.goto(`${fastBase}/?g=${id}#k=${key}`);
      await page.waitForSelector('#board svg');
      await page.click('[data-tab="log"]');
      const lines = await page.locator('#log li').allTextContents();
      // The merged entry's line: counts and names, e.g. "Coral lost 2 Timber, 1 Grain", adding up to what was lost
      const line = lines[merged.n - g.log[0].n];
      const counts = [...line.matchAll(/(\d+) [A-Z][a-z]+/g)].map(m => Number(m[1]));
      assert.match(line, /lost \d+ [A-Z][a-z]+(, \d+ [A-Z][a-z]+)*$/, line);
      assert.equal(counts.reduce((a, b) => a + b, 0), lostSum(merged), line);
      assert.ok(!lines.some((l, k) => k && /lost a /.test(l) && l.split(' lost ')[0] === lines[k - 1].split(' lost ')[0]), 'no per-card lines in a row');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  // Bug report 13: a win was one line in the turn bar. The end now pops up over the page, once per game.
  test(`${name}: the end of the game pops up with the winner and standings, once`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      const { id, seat, key } = await (await fetch(fastBase + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, { kind: 'bot' }], settings: { rounds: 1 } }) })).json();
      const game = () => fetch(`${fastBase}/api/games/${id}?k=${key}`).then(r => r.json());
      const play = async () => {
        const g = await game();
        if (g.view.phase === 'over' || g.view.toAct !== seat) return g;
        const legal = g.view.legal;
        const move = legal.find(m => m === 'roll') ?? legal.find(m => m === 'end') ?? legal[0];
        await fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: key, move }) });
        return null;
      };
      // Open the page while the game is still on, then finish it: the popup arrives with the live update
      await page.goto(`${fastBase}/?g=${id}#k=${key}`);
      await page.waitForSelector('#board svg');
      assert.equal(await page.locator('#game-over').evaluate(d => d.open), false, 'nothing while the game is on');
      let g = null;
      for (let i = 0; i < 400; i++) {
        g = await play();
        if (g?.view.phase === 'over') break;
        await new Promise(r => setTimeout(r, 5));
      }
      assert.equal(g?.view.phase, 'over', 'the one round finished');
      await page.waitForFunction(() => document.querySelector('#game-over').open);
      const shown = await page.evaluate(() => ({
        title: document.querySelector('#game-over-title').textContent,
        text: document.querySelector('#game-over-text').textContent,
        rows: [...document.querySelectorAll('#game-over-standings li')].map(li => ({ name: li.querySelector('strong').textContent, renown: parseInt(li.querySelector('.renown').textContent, 10), top: li.classList.contains('top') })),
        focused: document.activeElement?.id,
      }));
      const v = g.view;
      const want = v.winner === null ? 'It’s a draw!' : v.winner === seat ? 'You win!' : `${g.seats[v.winner].name} wins!`;
      assert.equal(shown.title, want);
      assert.match(shown.text, /rounds are up/);
      assert.equal(shown.rows.length, 2);
      assert.ok(shown.rows[0].renown >= shown.rows[1].renown, 'highest Renown first');
      assert.ok(shown.rows.some(r => r.name === 'Tester (you)'));
      if (v.winner !== null) assert.ok(shown.rows[0].top, 'the winner is marked');
      assert.equal(shown.focused, 'game-over-close', 'focus on Look at the board');
      assert.equal(await page.getAttribute('#game-over a', 'href'), '/');
      // Closed, it stays closed: a reload of the finished game doesn't bring it back
      await page.click('#game-over-close');
      assert.equal(await page.locator('#game-over').evaluate(d => d.open), false);
      await page.reload();
      await page.waitForSelector('#board svg');
      await page.waitForFunction(() => document.body.dataset.phase === 'over');
      assert.equal(await page.locator('#game-over').evaluate(d => d.open), false, 'once per game');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: the Build shop lights only what you pick, and an offer to a bot gets an answer`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(base + '/');
      await page.click('[data-remove="2"]');   // you and one bot
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      // Play by clicking (setup, rolls, squall, ends) until it's our main turn with cards
      for (let i = 0; i < 300; i++) {
        const s = await page.evaluate(() => ({ phase: document.body.dataset.phase, mine: document.body.dataset.myTurn === 'true', cards: [...document.querySelectorAll('#hand .card')].some(c => c.dataset.count !== '0') }));
        if (s.mine && s.phase === 'main' && s.cards) break;
        if (!s.mine) { await page.waitForTimeout(25); continue; }
        const before = await page.evaluate(() => document.querySelector('#log').textContent);
        if (await page.locator('.target.corner').count()) await page.locator('.target.corner').first().click({ force: true });
        else if (await page.locator('.target.edge').count()) {
          await page.locator('.target.edge').first().click({ force: true });
          await page.waitForFunction(b => document.querySelector('#log').textContent !== b || [...document.querySelectorAll('#choices button')].some(x => x.textContent === 'Build a Path'), before);
          if (await page.locator('#choices button', { hasText: 'Build a Path' }).count()) await page.locator('#choices button', { hasText: 'Build a Path' }).click();
        }
        else if (await page.locator('.target.hex-target').count()) await page.locator('.target.hex-target').first().click({ force: true });
        else if (await page.locator('#choices button', { hasText: 'Roll' }).count()) await page.locator('#choices button', { hasText: 'Roll' }).click();
        else if (await page.locator('#choices button', { hasText: 'End turn' }).count()) await page.locator('#choices button', { hasText: 'End turn' }).click();
        else if (await page.locator('#choices button').count()) await page.locator('#choices button').first().click();
        await page.waitForFunction(b => document.querySelector('#log').textContent !== b, before, { timeout: 5000 });
      }
      assert.equal(await page.evaluate(() => document.body.dataset.phase), 'main');
      // The turn bar shows the roll as two dice; every player has a Renown bar
      assert.equal(await page.locator('#dice .die').count(), 2);
      const pips = await page.locator('#dice .pip').count();
      const total = Number(await page.textContent('#dice .total'));
      assert.equal(pips, total, 'the dice faces add up to the total shown');
      assert.equal(await page.locator('#players .bar .fill').count(), 2);

      // The shop: Path, Hut, Lodge; nothing lit until one is picked; each disabled one says why
      assert.deepEqual(await page.locator('#shop [data-build]').evaluateAll(bs => bs.map(b => b.dataset.build)), ['path', 'hut', 'lodge']);
      assert.equal(await page.locator('.target').count(), 0, 'on your main turn nothing is lit until you pick');
      for (const item of await page.locator('#shop .shop-item').all()) {
        const b = item.locator('button');
        if (await b.isDisabled()) assert.notEqual((await item.locator('.why').textContent()).trim(), '', 'a disabled item says why');
      }
      // Project cards are in the shop too: hidden by default, so one card drawn unseen, with its cost
      const card = page.locator('#shop .shop-item.project-item');
      assert.equal(await card.count(), 1);
      assert.match(await card.textContent(), /Project card.*Drawn unseen.*\d+ left/);
      assert.deepEqual(await card.locator('.chip').allTextContents(), ['Stone', 'Grain', 'Fish']);
      const canBuy = await page.evaluate(() => [1, 2, 4].every(r => Number(document.querySelectorAll('#hand .card')[r].dataset.count) >= 1));
      assert.equal(await card.locator('[data-buy="buy 0"]').isEnabled(), canBuy, 'Buy is on exactly when the hand pays for it');
      const ready = page.locator('#shop [data-build]:not([disabled])');
      if (await ready.count()) {
        const kind = await ready.first().getAttribute('data-build');
        await ready.first().click();
        const lit = await page.locator('.target').count();
        const ofKind = await page.locator(kind === 'hut' || kind === 'lodge' ? '.target.corner' : '.target.edge').count();
        assert.ok(lit > 0 && lit === ofKind, `only ${kind} spots are lit`);
        await page.locator(`#shop [data-build="${kind}"]`).click();   // now "Cancel"
        assert.equal(await page.locator('.target').count(), 0);
      }

      // An offer: one card we hold for one of another resource, in the trade window
      await page.click('[data-tab="trade"]');
      await page.waitForSelector('#deal-box:not([hidden])');
      const giveIndex = await page.evaluate(() => [...document.querySelectorAll('#deal-give .stepper')].findIndex(s => !s.querySelector('button:last-child').disabled));
      await page.locator('#deal-give .stepper').nth(giveIndex).locator('button').last().click();
      await page.locator('#deal-get .stepper').nth((giveIndex + 1) % 5).locator('button').last().click();
      assert.equal(await page.locator('#deal-give-cards .tile').count(), 1, 'what you give, as a card');
      assert.equal(await page.locator('#deal-get-cards .tile').count(), 1, 'what you get, as a card');
      await page.click('#make-offer');
      await page.waitForSelector('#offer-box:not([hidden])');
      await page.waitForFunction(() => !document.querySelector('#offer-answers').textContent.includes('thinking'), null, { timeout: 5000 });
      const answer = await page.textContent('#offer-answers');
      assert.match(answer, /accepted|declined/);
      if (/accepted/.test(answer)) await page.locator('#offer-buttons button', { hasText: 'Trade with' }).click();
      else await page.locator('#offer-buttons button', { hasText: 'Withdraw' }).click();
      await page.waitForSelector('#offer-box[hidden]', { state: 'attached' });
      assert.match(await page.textContent('#log'), /offered/);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: with projects face up, the shop shows each face-up card by name`, async () => {
    const { browser, page } = await open(type);
    try {
      await page.goto(base + '/');
      await page.click('#more-options');
      await page.check('input[name="faceUp"]');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#shop .project-item');
      const names = await page.locator('#shop .project-item strong').allTextContents();
      assert.equal(names.length, 3, 'the face-up row has 3 cards');
      for (const n of names) assert.ok(['Pilot', 'Lighthouse', 'Road Crew', 'Good Harvest', 'Market Day'].includes(n), n);
      assert.deepEqual(await page.locator('#shop [data-buy]').evaluateAll(bs => bs.map(b => b.dataset.buy)), ['buy 0', 'buy 1', 'buy 2']);
      assert.ok(await page.locator('#shop [data-buy]').first().isDisabled(), 'not buyable during setup');
    } finally {
      await browser.close();
    }
  });

  test(`${name}: a Lodge spot can be clicked anywhere on it, including the Hut in its middle`, async () => {
    const { browser, page } = await open(type);
    try {
      await page.goto(base + '/');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      // A Lodge target as the page draws one, over a Hut, at the first corner of the board
      const hit = await page.evaluate(() => {
        const svg = document.querySelector('#board svg');
        const NS = 'http://www.w3.org/2000/svg';
        const g = svg.lastElementChild;   // the targets layer
        const hut = document.createElementNS(NS, 'circle');
        hut.setAttribute('class', 'building hut p0');
        const ring = document.createElementNS(NS, 'circle');
        ring.setAttribute('class', 'target corner lodge');
        for (const c of [hut, ring]) { c.setAttribute('cx', 0); c.setAttribute('cy', 0); }
        hut.setAttribute('r', 7.5);
        ring.setAttribute('r', 13);
        g.append(hut, ring);
        const box = ring.getBoundingClientRect();
        const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return at === ring;
      });
      assert.ok(hit, 'a click on the middle of a Lodge spot reaches it');
    } finally {
      await browser.close();
    }
  });

  test(`${name}: a friend sends a counter-offer and the host takes it, all by clicking`, async () => {
    const { browser, page: host, errors } = await open(type);
    try {
      await host.goto(base + '/');
      await host.fill('input[name="name"]', 'Ann');
      await host.click('[data-seat="1"][data-kind="person"]');
      await host.click('[data-remove="2"]');
      await host.click('button[type="submit"]');
      await host.waitForSelector('#invite-link');
      const link = await host.inputValue('#invite-link');
      const friend = await (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
      friend.on('pageerror', e => errors.push(e.message));
      await friend.goto(link);
      await friend.fill('#join-name', 'Matt');
      await friend.click('#join-go');
      await friend.waitForFunction(() => [...document.querySelectorAll('.player strong')].some(s => s.textContent === 'Matt (you)'));
      await friend.waitForSelector('#board svg');
      // One step for whichever page has the move: setup spots, then Roll / End turn
      const step = async page => {
        if (await page.evaluate(() => document.body.dataset.myTurn !== 'true')) return false;
        const before = await page.evaluate(() => document.querySelector('#log').textContent);
        if (await page.locator('.target.corner').count()) await page.locator('.target.corner').first().click({ force: true });
        else if (await page.locator('.target.edge').count()) {
          await page.locator('.target.edge').first().click({ force: true });
          await page.waitForFunction(b => document.querySelector('#log').textContent !== b || [...document.querySelectorAll('#choices button')].some(x => x.textContent === 'Build a Path'), before);
          if (await page.locator('#choices button', { hasText: 'Build a Path' }).count()) await page.locator('#choices button', { hasText: 'Build a Path' }).click();
        }
        else if (await page.locator('.target.hex-target').count()) await page.locator('.target.hex-target').first().click({ force: true });
        else if (await page.locator('#choices button', { hasText: 'Roll' }).count()) await page.locator('#choices button', { hasText: 'Roll' }).click();
        else if (await page.locator('#choices button', { hasText: 'End turn' }).count()) await page.locator('#choices button', { hasText: 'End turn' }).click();
        else if (await page.locator('#choices button').count()) await page.locator('#choices button').first().click();
        await page.waitForFunction(b => document.querySelector('#log').textContent !== b, before, { timeout: 5000 });
        return true;
      };
      // Ready: Ann's main turn, and she holds a resource while Matt holds a different one (so
      // Matt has something else to give back). Returns that resource of Ann's, or -1.
      const counts = page => page.evaluate(() => [...document.querySelectorAll('#hand .card')].map(c => Number(c.dataset.count)));
      const ready = async () => {
        if (!(await host.evaluate(() => document.body.dataset.phase === 'main' && document.body.dataset.myTurn === 'true'))) return -1;
        const [ann, matt] = [await counts(host), await counts(friend)];
        return ann.findIndex((n, r) => n > 0 && matt.some((m, s) => m > 0 && s !== r));
      };
      let gi = -1;
      for (let i = 0; i < 600 && (gi = await ready()) < 0; i++) {
        if (!(await step(host)) && !(await step(friend))) await host.waitForTimeout(25);
      }
      assert.ok(gi >= 0, 'reached a main turn where Ann and Matt hold different resources');

      // Ann offers 1 of that resource for 1 of the next
      await host.click('[data-tab="trade"]');
      await host.locator('#deal-give .stepper').nth(gi).locator('button').last().click();
      await host.locator('#deal-get .stepper').nth((gi + 1) % 5).locator('button').last().click();
      await host.click('#make-offer');

      // The trade window opens by itself in the middle of Matt's screen, from his side: he'd get Ann's card.
      // He counters: asks for the same card, gives one he has
      await friend.waitForSelector('#trade-window[open] #offer-box:not([hidden])');
      const names = ['Timber', 'Stone', 'Grain', 'Copper', 'Fish'];
      assert.equal(await friend.locator('#offer-swap .get .tile span').textContent(), names[gi]);
      assert.equal(await friend.locator('#offer-swap .give .tile span').textContent(), names[(gi + 1) % 5]);
      // Closed without answering, the turn bar leads back to it
      await friend.click('#trade-close');
      await friend.locator('#choices button', { hasText: 'See the trade offer' }).click();
      await friend.locator('#offer-buttons button', { hasText: 'Counter' }).click();
      await friend.waitForSelector('#counter-box:not([hidden])');
      // Clear what he'd give, then give one card he holds that isn't what he'd get
      for (const s of await friend.locator('#counter-mine .stepper').all()) {
        while (!(await s.locator('button').first().isDisabled())) await s.locator('button').first().click();
      }
      const mine = await friend.evaluate(gi => [...document.querySelectorAll('#counter-mine .stepper')].findIndex((s, r) => r !== gi && !s.querySelector('button:last-child').disabled), gi);
      assert.ok(mine >= 0, 'Matt holds a card to give');
      await friend.locator('#counter-mine .stepper').nth(mine).locator('button').last().click();
      await friend.click('#send-counter');

      // Ann sees it and takes it
      await host.waitForSelector('#offer-buttons button:has-text("Take Matt\'s counter")');
      assert.match(await host.textContent('#offer-answers'), /Matt counters: you give/);
      await host.click('#offer-buttons button:has-text("Take Matt\'s counter")');
      await host.waitForSelector('#offer-box[hidden]', { state: 'attached' });
      for (const p of [host, friend]) await p.locator('#trade-window').waitFor({ state: 'hidden' });
      await friend.waitForFunction(() => document.querySelector('#log').textContent.includes('took your counter-offer'));
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: bots only: watch them play, pause, step and change the speed; others with the link just watch`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(base + '/');
      await page.click('[data-mode="watch"]');
      assert.ok(await page.locator('#name-row').isHidden(), 'no name to give');
      assert.equal(await page.locator('#seat-rows button[data-kind="person"]:visible').count(), 0, 'no Friend seats');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      await page.locator('#pace-controls').waitFor();
      const log = () => page.evaluate(() => document.querySelector('#log').textContent);
      // The bots play by themselves
      const first = await log();
      await page.waitForFunction(b => document.querySelector('#log').textContent !== b, first);
      assert.equal(await page.locator('#shop').textContent().then(t => t.includes('watching')), true, 'the page knows you have no seat');

      // Pause: the log stops; Step: one move at a time
      await page.click('#pace-pause');
      await page.waitForFunction(() => document.querySelector('#pace-text').textContent === 'Bots only: paused.');
      assert.equal(await page.textContent('#pace-pause'), 'Play');
      await page.waitForTimeout(200);
      const still = await log();
      await page.waitForTimeout(300);
      assert.equal(await log(), still, 'paused: no moves');
      await page.click('#pace-step');
      await page.waitForFunction(b => document.querySelector('#log').textContent !== b, still);

      // A speed, then Play
      await page.click('#pace-speeds button:text-is("¼×")');
      await page.click('#pace-pause');
      await page.waitForFunction(() => document.querySelector('#pace-text').textContent === 'Bots only, at ¼× speed.');
      assert.equal(await page.getAttribute('#pace-speeds button:text-is("¼×")', 'aria-pressed'), 'true');
      assert.equal(await page.textContent('#pace-pause'), 'Pause');

      // Someone else with the link sees the speed, without the buttons
      const other = await browser.newPage();
      await other.goto(page.url());
      await other.waitForSelector('#board svg');
      await other.waitForFunction(() => document.querySelector('#pace-text').textContent === 'Bots only, at ¼× speed.');
      assert.ok(await other.locator('#pace-controls').isHidden(), 'only the host gets the buttons');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: each bot is Easy, Normal or Hard, Normal unless you pick, and the game shows it`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.setViewportSize({ width: 390, height: 844 });   // where the row is tightest
      await page.goto(base + '/');
      const picked = () => page.$$eval('[data-level][aria-pressed="true"]', l => l.filter(b => b.offsetParent).map(b => b.dataset.level));
      assert.deepEqual(await picked(), ['normal', 'normal']);
      await page.click('[data-level="hard"][data-seat="2"]');
      await page.click('#add-bot');
      assert.deepEqual(await picked(), ['normal', 'hard', 'hard'], 'a new bot is as good as the last');
      await page.click('[data-level="easy"][data-seat="1"]');
      // Just watch: the bot in your place has a level too
      await page.click('[data-mode="watch"]');
      await page.click('[data-level="hard"][data-seat="0"]');
      assert.deepEqual(await picked(), ['hard', 'easy', 'hard', 'hard']);
      await page.click('[data-mode="play"]');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      const tags = await page.$$eval('.player-top .tag', l => l.map(t => t.textContent).filter(Boolean).sort());
      assert.deepEqual(tags, ['easy bot', 'hard bot', 'hard bot']);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: New game greys out what can't be combined, follows the game's target, and starts what the summary says`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(base + '/');
      const summary = () => page.textContent('#summary');
      assert.equal(await summary(), 'You + 2 bots · Classic · 10 Renown to win');
      // Two-player rules only for exactly 2 players
      await page.click('#more-options');
      assert.equal(await page.isDisabled('input[name="two"]'), true, 'not with 3 players');
      await page.click('[data-remove="2"]');
      assert.equal(await page.isDisabled('input[name="two"]'), false, 'with 2 players');
      assert.equal(await page.isDisabled('[data-remove="1"]'), true, 'the last other seat stays');
      // At most 6 players
      for (let i = 0; i < 4; i++) await page.click('#add-bot');
      assert.equal(await page.isDisabled('#add-bot'), true);
      assert.equal(await page.isDisabled('#add-friend'), true);
      // Exploration: on its own, no markets, its own target
      await page.click('[data-game="explore"]');
      assert.equal(await page.isDisabled('input[name="city"]'), true, 'no city expansion with exploration');
      assert.equal(await page.isDisabled('input[name="ports"]'), true, 'no Strongest Ports without markets');
      assert.match(await summary(), /Exploration: Land Ho! · 8 Renown to win$/);
      // The Pirate Islands can't take the city expansion; New Shores can, and its target goes up by 2
      await page.click('[data-game="sea"]');
      await page.click('[data-sea="7"]');
      assert.equal(await page.isDisabled('input[name="city"]'), true, 'not with the Pirate Islands');
      await page.click('[data-sea="1"]');
      await page.check('input[name="city"]');
      assert.equal(await page.inputValue('#win'), '16');
      assert.equal(await page.isDisabled('input[name="events"]'), true, 'no event cards with the city expansion');
      // Just watch: your seat becomes a bot too, and it says so
      await page.click('[data-mode="watch"]');
      assert.ok(await page.locator('#watch-row').isVisible(), 'the bot in your place is listed');
      assert.equal(await summary(), '6 bots · Sea: New Shores with cities · 16 Renown to win');
      assert.equal(await page.textContent('button[type="submit"]'), 'Start watching');
      await page.click('[data-mode="play"]');
      // Back to 3 players, and start: the game is the sea with cities
      for (let i = 0; i < 3; i++) await page.click('[data-remove="2"]');
      assert.equal(await summary(), 'You + 2 bots · Sea: New Shores with cities · 16 Renown to win');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      assert.equal(await page.locator('#tab-city').isHidden(), false, 'the City tab');
      assert.equal(await page.locator('#shop [data-build="ship"]').count(), 1, 'ships');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: the hand limit, round limit and project visibility set on the New game screen are the game's`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(base + '/');
      await page.click('#more-options');
      await page.fill('input[name="over"]', '9');
      await page.fill('input[name="rounds"]', '15');
      assert.equal(await page.isChecked('input[name="faceUp"]'), false, 'projects are hidden unless you choose face up');
      await page.check('input[name="faceUp"]');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      await page.waitForFunction(() => document.querySelector('#hand-limit').textContent.includes('more than 9 cards'));
      await page.waitForFunction(() => /^(15 rounds|Round \d+ of 15)$/.test(document.querySelector('#dice .round')?.textContent ?? ''));
      await page.click('[data-tab="projects"]');
      assert.equal(await page.locator('#row .project').count(), 3, 'face up: a row of 3');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: a project you can play has a Use button in Your projects, not in the turn bar`, async () => {
    const { id, key, v } = await gameWithPlayableProject({}, true);
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(`${fastBase}/?g=${id}#k=${key}`);
      await page.waitForSelector('#my-projects:not([hidden])');
      const use = page.locator('#my-projects-list .my-project .use');
      await use.first().waitFor();
      const playable = v.legal.filter(m => m.startsWith('play '));
      assert.deepEqual([...new Set(await use.evaluateAll(bs => bs.map(b => b.dataset.move)))].sort(), playable.sort(), 'a Use button for each kind you can play');
      assert.equal(await page.locator('#choices button', { hasText: 'Play' }).count(), 0, 'no Play button in the turn bar');
      const before = await page.evaluate(() => document.querySelector('#log').textContent);
      await use.first().click();
      await page.waitForFunction(b => document.querySelector('#log').textContent !== b, before);
      assert.match(await page.textContent('#log'), /You played/);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: Market Day takes everyone's cards of one resource and says so in the log`, async () => {
    const only = { 'projects.deck.pilot': 0, 'projects.deck.roadCrew': 0, 'projects.deck.harvest': 0, 'projects.deck.marketDay': 10 };
    const { id, key } = await gameWithPlayableProject(only, true);
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(`${fastBase}/?g=${id}#k=${key}`);
      await page.locator('#my-projects-list .use[data-move="play marketDay"]').click();
      const take = page.locator('#choices button', { hasText: "Take everyone's Grain" });
      await take.waitFor();
      assert.equal(await page.locator('#choices button').count(), 5, 'one button per resource');
      await take.click();
      await page.waitForFunction(() => /called a Market Day and took \d+ Grain from the others/.test(document.querySelector('#log').textContent));
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: opening practice: place two Huts and Paths, then learn what was best`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      await page.goto(base + '/');
      await page.click('.practice-link');
      await page.waitForSelector('#board svg');
      const asked = new URL(page.url()).searchParams;
      assert.ok(Number(asked.get('players')) >= 2 && Number(asked.get('players')) <= 4, 'a small table by default');
      // A table of our own: 3 players, placing second, so the opponents move before, between and after
      await page.goto(`${base}/practice.html?seed=betta&players=3&seat=1`);
      for (const [i, kind] of ['corner', 'edge', 'corner', 'edge'].entries()) {
        // (attached, not visible: an upright Path has no width)
        await page.waitForSelector(`.target.${kind}`, { state: 'attached' });
        if (i === 2) {
          await page.click('#hint');
          await page.waitForSelector('#hint-list li', { timeout: 90_000 });
          assert.equal(await page.locator('#hint-list li').count(), 3);
          assert.equal(await page.locator('#board .rank').count(), 3);
          // The first choice on the list, through its number on the board: so this pick is the best
          const best = await page.locator('#hint-list li').first().getAttribute('data-move');
          await page.locator(`.target[data-move="${best}"]`).click();
        } else {
          // The least promising corner; any Path
          await page.locator(`.target.${kind}`).last().click({ force: true });
        }
      }
      await page.waitForFunction(() => document.body.dataset.review === 'ready', null, { timeout: 90_000 });
      assert.equal(await page.locator('#steps button').count(), 4);
      const lesson = page.locator('#lesson');
      // The first Hut was poor: told why, and shown the top 3 with the pick ringed
      assert.match(await lesson.innerText(), /A costly pick[\s\S]*What to think about[\s\S]*dots[\s\S]*The top 3 from your place[\s\S]*Yours \(ringed\)/);
      assert.equal(await page.locator('#board .your-pick').count(), 1);
      assert.equal(await page.locator('#board .building').count(), 2, 'the board as it was: one opponent Hut, and yours');
      // The second Hut was number 1
      await page.locator('#steps button').nth(2).click();
      assert.match(await lesson.innerText(), /You found number 1/);
      assert.equal(await page.evaluate(() => localStorage.getItem('settlers.practice.boards')), null, 'looking first (or a repeated island) is no test');
      // The same island again starts over, with the same first move by the opponent
      await page.click('#again');
      await page.waitForSelector('.target.corner');
      assert.equal(await page.locator('#board .building').count(), 1);
      assert.ok(await page.locator('#review').isHidden());
      // A big table
      await page.click('#size [data-size="large"]');
      assert.match(page.url(), /players=[56]&/);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: pages fit a phone without scrolling sideways`, async () => {
    const { browser, page, errors } = await open(type, { width: 390, height: 844 });
    try {
      for (const path of ['/', '/viewer.html?seed=betta', '/rules.html', '/practice.html?seed=betta&players=6&seat=0']) {
        await page.goto(base + path);
        await page.waitForLoadState('networkidle');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, path);
      }
      await page.goto(base + '/');
      await page.click('button[type="submit"]');
      await page.waitForSelector('#board svg');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, 'the game');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  // Each update used to put every piece back on the board, so all of them dropped in again
  test(`${name}: a piece drops in once: later pieces don't replay it`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      const { id, seat, key, invites } = await (await fetch(fastBase + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, { kind: 'person', name: 'Friend' }] }) })).json();
      const keys = { [seat]: key, [invites[0].seat]: invites[0].key };
      const view = async k => (await (await fetch(`${fastBase}/api/games/${id}?k=${k}`)).json()).view;
      await page.goto(`${fastBase}/?g=${id}#k=${key}`);
      await page.waitForSelector('#board svg');
      await page.evaluate(() => {
        window.drops = {};
        document.addEventListener('animationstart', e => {
          const piece = e.target.closest('.layer-buildings > *, .layer-roads .lines > *');
          if (piece) window.drops[piece.dataset.key] = (window.drops[piece.dataset.key] ?? 0) + 1;
        });
      });
      // The whole setup, one piece at a time: 4 Huts and 4 Paths
      for (let n = 1; n <= 8; n++) {
        const { toAct } = await view('');
        await fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: keys[toAct], move: (await view(keys[toAct])).legal[0] }) });
        await page.waitForFunction(k => document.querySelectorAll('.layer-buildings > *, .layer-roads .lines > *').length === k, n);
        await page.waitForTimeout(120);
      }
      const drops = await page.evaluate(() => window.drops);
      assert.equal(Object.keys(drops).length, 8, 'every piece animated');
      assert.deepEqual(Object.entries(drops).filter(([, n]) => n !== 1), [], 'and only once');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  test(`${name}: a piece dragged from the shop snaps to a lit spot and is built; dropped back on the shop it isn't`, async () => {
    const { browser, page, errors } = await open(type);
    try {
      // Two people, so nobody else moves while we drag: whoever places first is us or a friend placed through the API
      const { id, seat, key, invites } = await (await fetch(fastBase + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, { kind: 'person', name: 'Friend' }] }) })).json();
      const view = async k => (await (await fetch(`${fastBase}/api/games/${id}?k=${k}`)).json()).view;
      for (let i = 0; i < 4 && (await view('')).toAct !== seat; i++) {
        await fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: invites[0].key, move: (await view(invites[0].key)).legal[0] }) });
      }
      await page.goto(`${fastBase}/?g=${id}#k=${key}`);
      await page.waitForSelector('.target.corner');
      const middle = async loc => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
      const hut = page.locator('[data-item="hut"] .piece-icon');
      const before = await page.locator('.building').count();
      // Back over the shop: put away, nothing built
      const from = await middle(hut);
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(from[0] - 300, from[1] + 40, { steps: 4 });
      assert.equal(await page.locator('.held-piece').count(), 1, 'the piece follows the pointer');
      await page.mouse.move(...from, { steps: 4 });
      await page.mouse.up();
      assert.equal(await page.locator('.held-piece').count(), 0);
      assert.equal(await page.locator('.shop-item.picked').count(), 0, 'put away');
      // Near a lit corner (not quite on it): it snaps there, shows as it will stand, and is built
      const spot = page.locator('.target.corner').nth(12);
      const move = await spot.getAttribute('data-move');
      const [x, y] = await middle(spot);
      await page.mouse.move(...await middle(hut));
      await page.mouse.down();
      await page.mouse.move(x - 60, y - 40, { steps: 3 });
      await page.mouse.move(x + 9, y + 7, { steps: 3 });
      assert.equal(await page.locator('.target.near').getAttribute('data-move'), move, 'the nearest spot');
      assert.equal(await page.locator('.layer-ghost .figure').count(), 1, 'a preview on it');
      await page.mouse.up();
      await page.waitForSelector(`.building[data-corner="${move.split(' ')[1]}"]`);
      assert.equal(await page.locator('.layer-buildings .building').count(), before + 1);
      assert.equal(await page.evaluate(() => getSelection().toString()), '', 'dragging selects no text');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  for (const still of [false, true]) {
    test(`${name}: ${still ? 'with reduced motion no cards fly' : 'cards fly to whoever a roll paid'}, and the hand and dice end up right`, async () => {
      const { browser, page, errors } = await open(type);
      try {
        if (still) await page.emulateMedia({ reducedMotion: 'reduce' });
        const { id, seat, key } = await (await fetch(fastBase + '/api/games', { method: 'POST', body: JSON.stringify({ seats: [{ kind: 'person', name: 'Tester' }, { kind: 'bot' }], settings: { win: 20 } }) })).json();
        const state = async () => (await (await fetch(`${fastBase}/api/games/${id}?k=${key}`)).json()).view;
        await page.goto(`${fastBase}/?g=${id}#k=${key}`);
        await page.waitForSelector('#board svg');
        // Count every card that ever takes off
        await page.evaluate(() => {
          window.flown = 0;
          new MutationObserver(l => { for (const m of l) for (const n of m.addedNodes) if (n.className === 'flyer') window.flown++; }).observe(document.querySelector('#fx'), { childList: true });
        });
        // Play on (rolling, never building) until a roll of ours has paid us
        // Our setup Huts go where the numbers come up most, so that's soon whatever the island (nothing left to luck)
        const { board } = await (await fetch(`${fastBase}/api/games/${id}?k=${key}`)).json();
        const OFF = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]];
        const worth = m => { const [x, y] = board.corners[m.split(' ')[1]]; return board.island.hexes.filter(h => h.number && OFF.some(([dx, dy]) => 2 * h.q + h.r + dx === x && 3 * h.r + dy === y)).reduce((n, h) => n + 6 - Math.abs(7 - h.number), 0); };
        let paid = false, v = await state();
        for (const end = Date.now() + 40_000; Date.now() < end && !paid; ) {
          v = await state();
          if (v.toAct !== seat) { await new Promise(r => setTimeout(r, 5)); continue; }
          const move = v.legal.find(m => m === 'roll') ?? v.legal.find(m => m === 'end') ?? (v.phase === 'setupHut' ? v.legal.reduce((a, b) => (worth(b) > worth(a) ? b : a)) : v.legal[0]);
          await fetch(`${fastBase}/api/games/${id}/move`, { method: 'POST', body: JSON.stringify({ k: key, move }) });
          if (move !== 'roll') continue;
          const after = await state();
          paid = after.lastRoll !== 7 && after.hand.some((n, r) => n > v.hand[r]);
          v = after;
        }
        assert.ok(paid, 'a roll paid us');
        await page.waitForSelector('#roll-show.landed');
        // Only the rolled face shows on each die
        const faces = await page.$$eval('#roll-show .die', ds => ds.map(d => {
          const seen = [...d.querySelectorAll('.face')].filter(f => getComputedStyle(f).visibility === 'visible');
          return [seen.length, seen[0]?.querySelectorAll('.pip').length];
        }));
        assert.deepEqual(faces, v.dice.map(n => [1, n]));
        // Once everything has landed: nothing left in the air, and the hand shows the real counts
        await page.waitForFunction(() => !document.querySelector('.flyer') && [...document.querySelectorAll('#hand .card')].every(c => c.querySelector('b').textContent === c.dataset.count), null, { timeout: 8000 });
        assert.deepEqual(await page.$$eval('#hand .card', l => l.map(c => Number(c.dataset.count))), v.hand);
        const flown = await page.evaluate(() => window.flown);
        assert.ok(still ? flown === 0 : flown > 0, `${flown} cards flew`);
        assert.ok(!(await page.textContent('#can-build')).includes('Ship'), 'no ships in a classic game');
        assert.deepEqual(errors, []);
      } finally {
        await browser.close();
      }
    });
  }

  // Bug report 21: "Settlers Of Sorrow" showed as "Settlers Of ..."
  test(`${name}: long player names show whole, on a desktop and a phone`, async () => {
    const names = ['Settlers Of Sorrow', 'Wwwwwwwwwwwwwwwwwwww', 'Nathan'];   // 20 letters is the most
    const { id, key } = await (await fetch(base + '/api/games', { method: 'POST', body: JSON.stringify({
      seats: [...names.map(n => ({ kind: 'person', name: n })), { kind: 'bot', level: 'hard' }], settings: {} }) })).json();
    assert.ok(id, 'the game was made');
    for (const viewport of [{ width: 2560, height: 1271 }, { width: 390, height: 844 }]) {
      const { browser, page, errors } = await open(type, viewport);
      try {
        await page.goto(`${base}/?g=${id}#k=${key}`);
        await page.waitForSelector('#players .player');
        const cards = await page.$$eval('#players .player', l => l.map(li => {
          const box = li.getBoundingClientRect();
          const name = li.querySelector('strong');
          const dot = li.querySelector('.dot').getBoundingClientRect();
          return {
            name: name.textContent,
            cut: name.scrollWidth > name.clientWidth || name.scrollHeight > name.clientHeight,
            inside: [...li.querySelectorAll('.player-top > *')].every(e => e.getBoundingClientRect().right <= box.right),
            dot: [dot.width, dot.height],
          };
        }));
        assert.equal(cards.length, 4);
        for (const c of cards) {
          assert.equal(c.cut, false, `${c.name} is cut off at ${viewport.width}`);
          assert.equal(c.inside, true, `${c.name}'s row stays in its card at ${viewport.width}`);
          assert.deepEqual(c.dot, [14, 14], `${c.name}'s dot stays round`);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
        assert.deepEqual(errors, []);
      } finally {
        await browser.close();
      }
    }
  });
}

// Nothing registered (BROWSER=none, or a shard with nothing in it): node:test then never runs the
// after() hooks, and the two open servers would keep this file running for ever
if (!registered) { server.close(); fast.close(); }
