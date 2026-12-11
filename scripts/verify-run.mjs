// Two phones on one team, against a local server (node scripts/local-server.mjs).
// Run: KOPI_BROWSER_PATH=/path/to/chrome node --test scripts/verify-run.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import '../settings.js';

const origin = process.env.KOPI_TEST_URL || 'http://127.0.0.1:8787';
if (!['127.0.0.1', 'localhost'].includes(new URL(origin).hostname)) throw new Error('Browser tests only write to a local development server.');
const token = process.env.KOPI_TEST_TOKEN || (await readFile('artifacts/team-token.txt', 'utf8')).trim();
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const api = async (path, init = {}) => (await fetch(origin + path, { headers, ...init })).json();
const shots = process.env.KOPI_SHOTS;
let browser;
test.before(async () => {
  await mkdir('artifacts', { recursive: true });
  browser = await chromium.launch({ headless: true, ...(process.env.KOPI_BROWSER_PATH ? { executablePath: process.env.KOPI_BROWSER_PATH } : {}) });
});
test.after(() => browser?.close());

async function seed() {
  const hero = { ...KopiSettings.defaults(), days: Object.fromEntries(KopiSettings.weekdays.map(d => [d, 'Patrick & Gan'])) };
  const state = { roster: [
    { id: 'alice', name: 'Alice', usuals: ['Kopi O', 'Teh'] },
    { id: 'bob', name: 'Bob', usuals: ['Milo'] },
  ], history: [], customs: [], groups: [], hero };
  const { version } = await api('/api/team');
  await api('/api/team', { method: 'PUT', body: JSON.stringify({ version, state }) });
  await api('/api/run', { method: 'POST', body: JSON.stringify({ action: 'finish', device: 'test-reset-0000' }) });
}
async function phone(t, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: shots ? 2 : 1, isMobile: true, hasTouch: true });
  t.after(() => ctx.close());
  const page = await ctx.newPage(); const errors = [];
  page.setDefaultTimeout(9000);
  page.on('pageerror', e => errors.push(name + ': ' + e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(origin + '/#team=' + token);
  await page.waitForFunction(() => typeof team !== 'undefined' && team?.upToDate);
  return page;
}
const card = (page, name) => page.locator('.card').filter({ has: page.locator('.name', { hasText: new RegExp('^' + name + '$') }) });
const drinkOn = async (page, name, drink) => {
  await card(page, name).and(page.locator('.card.on')).waitFor();
  await card(page, name).locator('.drink', { hasText: new RegExp('^' + drink.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }).waitFor();
};
const usuals = async name => (await api('/api/team')).state.roster.find(p => p.name === name).usuals;
const snap = (page, file) => shots && page.screenshot({ path: `${shots}/${file}.png` });

test('today-only changes, usual changes, and the counter signal across two phones', { timeout: 120000 }, async t => {
  await seed();
  const alice = await phone(t, 'alice'), buyer = await phone(t, 'buyer');

  // Alice joins on her own phone; the buyer's phone shows it.
  await card(alice, 'Alice').locator('.cardmain').click();
  await drinkOn(buyer, 'Alice', 'Kopi O');

  // The sheet: usual on top, tapping another usual is today only.
  await card(alice, 'Alice').locator('.edit').click();
  await alice.locator('.usual-main strong', { hasText: 'Kopi O' }).waitFor();
  await alice.locator('.usual-main em', { hasText: 'Today’s drink' }).waitFor();
  await snap(alice, '1-sheet');
  await alice.locator('.usual-row .opt', { hasText: 'Teh' }).click();
  await drinkOn(buyer, 'Alice', 'Teh');
  assert.deepEqual(await usuals('Alice'), ['Kopi O', 'Teh']);

  // Something different, today only: usuals stay.
  await card(alice, 'Alice').locator('.edit').click();
  await alice.getByRole('button', { name: 'Something different today' }).click();
  await alice.locator('.soft-drinks').getByRole('button', { name: 'Coke', exact: true }).click();
  await alice.getByRole('button', { name: 'Next', exact: true }).click();
  await snap(alice, '2-confirm');
  await alice.getByRole('button', { name: 'Today only', exact: true }).click();
  await drinkOn(buyer, 'Alice', 'Coke');
  assert.deepEqual(await usuals('Alice'), ['Kopi O', 'Teh']);
  await card(alice, 'Alice').locator('.edit').click();
  await alice.locator('.today-only', { hasText: 'Coke' }).waitFor();
  await alice.getByRole('button', { name: 'Cancel' }).click();

  // Something different, kept as usual: replaces the top usual and is today's drink.
  await card(alice, 'Alice').locator('.edit').click();
  await alice.getByRole('button', { name: 'Something different today' }).click();
  await alice.locator('.soft-drinks').getByRole('button', { name: 'Coke Zero', exact: true }).click();
  await alice.getByRole('button', { name: 'Next', exact: true }).click();
  await alice.getByRole('button', { name: 'Today, and make it my usual', exact: true }).click();
  await alice.waitForFunction(() => !team.pending && !team.saving);
  assert.deepEqual(await usuals('Alice'), ['Coke Zero', 'Teh']);
  await drinkOn(buyer, 'Alice', 'Coke Zero');

  // Editing a usual that is not today's pick leaves today alone.
  await card(alice, 'Alice').locator('.edit').click();
  await alice.getByRole('button', { name: 'Change usual Teh' }).click();
  await alice.locator('.soft-drinks').getByRole('button', { name: 'Sprite', exact: true }).click();
  await alice.getByRole('button', { name: 'Save usual drink', exact: true }).click();
  await alice.waitForFunction(() => !team.pending && !team.saving);
  assert.deepEqual(await usuals('Alice'), ['Coke Zero', 'Sprite']);
  await drinkOn(alice, 'Alice', 'Coke Zero');

  // The buyer goes to the counter: Alice's phone is told, the buyer's is not.
  await buyer.getByRole('button', { name: 'Done — show at counter' }).click();
  await buyer.locator('.counter-page').waitFor();
  await alice.locator('.ordering-alert', { hasText: 'Lao ban is ordering already' }).waitFor({ timeout: 12000 });
  assert.match(await alice.locator('.ordering-alert').innerText(), /Patrick & Gan are at the counter/);
  await snap(alice, '3-alert');
  assert.equal(await buyer.locator('.ordering-alert').count(), 0);

  // A late change shows up on the buyer's counter without losing the receipt.
  await card(alice, 'Bob').locator('.cardmain').click();
  await buyer.locator('.late-changes', { hasText: 'Bob' }).waitFor({ timeout: 12000 });
  assert.match(await buyer.locator('.late-changes').innerText(), /Bob\s+joined · Milo/);
  await buyer.locator('.order-receipt', { hasText: 'Milo' }).waitFor();
  await snap(buyer, '4-late');
  await buyer.getByRole('button', { name: 'Got it' }).click();
  assert.equal(await buyer.locator('.late-changes').count(), 0);

  // Finishing the run: history saved once, picks cleared, alert gone everywhere.
  await buyer.getByRole('button', { name: 'Finish run' }).click();
  const skip = buyer.getByRole('button', { name: /skip|close|done/i }).first();
  await buyer.locator('.run-motion').waitFor({ state: 'detached', timeout: 15000 }).catch(async () => { await skip.click().catch(() => {}); });
  await buyer.waitForFunction(() => !team.pending && !team.saving && !run.queue.length);
  const saved = (await api('/api/team')).state.history;
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].orders.map(o => o.who + ':' + o.drink).sort(), ['Alice:Coke Zero', 'Bob:Milo']);
  await alice.locator('.ordering-alert').waitFor({ state: 'detached', timeout: 12000 });
  await alice.locator('.card.on').first().waitFor({ state: 'detached', timeout: 12000 });
  assert.deepEqual((await api('/api/run')).picks, []);
});

test('leaving the counter without finishing clears the signal', { timeout: 60000 }, async t => {
  await seed();
  const alice = await phone(t, 'alice'), buyer = await phone(t, 'buyer');
  await card(buyer, 'Bob').locator('.cardmain').click();
  await buyer.getByRole('button', { name: 'Done — show at counter' }).click();
  await alice.locator('.ordering-alert').waitFor({ timeout: 12000 });
  await buyer.getByRole('button', { name: "Who's in", exact: true }).click();
  await alice.locator('.ordering-alert').waitFor({ state: 'detached', timeout: 12000 });
  await drinkOn(alice, 'Bob', 'Milo'); // the run itself is still there
});
