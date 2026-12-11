import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import worker, { tokenHash, ORDERING_MS } from '../worker/index.js';
import '../people.js';
import '../run.js';

const legacyToken = 'a'.repeat(43), teamToken = 'c'.repeat(43);
const phoneA = 'phone-aaaa-1111', phoneB = 'phone-bbbb-2222';

async function setup(t) {
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default { fetch() { return new Response("ok"); } }', d1Databases: ['DB'] }));
  t.after(() => mf.dispose());
  const DB = await mf.getD1Database('DB');
  for (const file of (await readdir(new URL('../migrations/', import.meta.url))).sort()) {
    const sql = (await readFile(new URL('../migrations/' + file, import.meta.url), 'utf8')).replace(/^--.*$/gm, '');
    for (const statement of sql.split(';').filter(s => s.trim())) await DB.prepare(statement).run();
  }
  await DB.prepare("INSERT INTO registered_teams (token_hash, name, data, created_by) VALUES (?, 'Other', '{}', 'x')").bind(await tokenHash(teamToken)).run();
  const env = { DB, TEAM_TOKEN_HASH: await tokenHash(legacyToken) };
  const call = (method, body, token = legacyToken) => worker.fetch(new Request('https://kopi.test/api/run', {
    method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  }), env);
  const fetcher = token => (url, init) => worker.fetch(new Request('https://kopi.test' + url, init), env);
  return { DB, env, call, fetcher };
}

test('run API: per-person picks, team isolation, counter signal and finish', async t => {
  const { DB, call } = await setup(t);
  assert.equal((await call('GET', undefined, 'b'.repeat(43))).status, 401);
  let state = await (await call('GET')).json();
  assert.deepEqual(state.picks, []); assert.equal(state.ordering, null);

  // Two people tapping at the same moment both land: no version conflict.
  const [r1, r2] = await Promise.all([
    call('POST', { action: 'pick', key: 'alice', who: 'Alice', drink: 'Kopi O' }),
    call('POST', { action: 'pick', key: 'bob', who: 'Bob', drink: 'Milo' }),
  ]);
  assert.equal(r1.status, 200); assert.equal(r2.status, 200);
  state = await (await call('GET')).json();
  assert.deepEqual(state.picks.map(p => [p.key, p.drink]).sort(), [['alice', 'Kopi O'], ['bob', 'Milo']]);

  // Changing and removing a pick.
  await call('POST', { action: 'pick', key: 'alice', who: 'Alice', drink: 'Teh C' });
  await call('POST', { action: 'pick', key: 'bob', who: 'Bob', drink: null });
  state = await (await call('GET')).json();
  assert.deepEqual(state.picks.map(p => [p.key, p.drink]), [['alice', 'Teh C']]);

  // Another team never sees this run.
  assert.deepEqual((await (await call('GET', undefined, teamToken)).json()).picks, []);

  // Bad input is refused.
  assert.equal((await call('POST', { action: 'pick', key: '', who: 'A', drink: 'x' })).status, 400);
  assert.equal((await call('POST', { action: 'pick', key: 'k', who: 'A', drink: 'x'.repeat(201) })).status, 400);
  assert.equal((await call('POST', { action: 'ordering', device: 'no', on: true })).status, 400);
  assert.equal((await call('POST', { action: 'nope' })).status, 400);

  // Counter signal: on, kept start time on renewal, only its own phone can switch it off.
  state = await (await call('POST', { action: 'ordering', device: phoneA, on: true })).json();
  assert.equal(state.ordering.device, phoneA);
  const started = state.ordering.startedAt;
  assert.ok(state.ordering.until - state.now <= ORDERING_MS);
  state = await (await call('POST', { action: 'ordering', device: phoneA, on: true })).json();
  assert.equal(state.ordering.startedAt, started);
  state = await (await call('POST', { action: 'ordering', device: phoneB, on: false })).json();
  assert.equal(state.ordering.device, phoneA);
  // An expired signal is not reported.
  await DB.prepare('UPDATE run_status SET until = ?').bind(Date.now() - 1).run();
  assert.equal((await (await call('GET')).json()).ordering, null);
  await call('POST', { action: 'ordering', device: phoneA, on: true });

  // Yesterday's picks are not today's run.
  await DB.prepare("UPDATE run_picks SET day = '2000-01-01'").run();
  assert.deepEqual((await (await call('GET')).json()).picks, []);
  await call('POST', { action: 'pick', key: 'alice', who: 'Alice', drink: 'Teh C' });
  assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM run_picks').first()).n, 1);

  // Finishing the run clears picks and the counter signal.
  state = await (await call('POST', { action: 'finish', device: phoneA })).json();
  assert.deepEqual(state.picks, []); assert.equal(state.ordering, null);
});

test('existing team data is untouched by run activity', async t => {
  const { DB, call } = await setup(t);
  const before = await DB.prepare('SELECT version, data FROM team_state WHERE id = 1').first();
  await call('POST', { action: 'pick', key: 'alice', who: 'Alice', drink: 'Kopi O' });
  await call('POST', { action: 'ordering', device: phoneA, on: true });
  await call('POST', { action: 'finish', device: phoneA });
  assert.deepEqual(await DB.prepare('SELECT version, data FROM team_state WHERE id = 1').first(), before);
});

test('client: optimistic picks, renamed people, offline queue and finish', async t => {
  const { fetcher } = await setup(t);
  const roster = [{ id: 'alice', name: 'Alice', usuals: ['Kopi O'] }, { name: 'Bob', usuals: ['Milo'] }];
  const a = new KopiRun(legacyToken, fetcher(legacyToken)), b = new KopiRun(legacyToken, fetcher(legacyToken));
  await a.load(); await b.load();
  const sent = a.pick('alice', 'Alice', 'Kopi O');
  assert.deepEqual(a.view(roster), { Alice: 'Kopi O' }); // shown before the server answers
  await sent;
  await a.pick(KopiPeople.identity(roster[1]), 'Bob', 'Teh');
  await b.refresh();
  assert.deepEqual(b.view(roster), { Alice: 'Kopi O', Bob: 'Teh' });
  // A rename elsewhere keeps the drink: matched by identity, not name.
  assert.deepEqual(b.view([{ id: 'alice', name: 'Alicia', usuals: ['Kopi O'] }, roster[1]]), { Alicia: 'Kopi O', Bob: 'Teh' });

  // Offline: the change is kept, shown, and sent once back online.
  let down = true;
  const flaky = new KopiRun(legacyToken, (url, init) => down ? Promise.reject(new TypeError('offline')) : fetcher(legacyToken)(url, init));
  await flaky.load().catch(() => {});
  await flaky.pick('alice', 'Alice', 'Bandung');
  assert.equal(flaky.offline, true); assert.equal(flaky.unsent, 1);
  assert.equal(flaky.view(roster).Alice, 'Bandung');
  down = false; await flaky.refresh();
  assert.equal(flaky.unsent, 0);
  await b.refresh(); assert.equal(b.view(roster).Alice, 'Bandung');

  // A slow refresh that started before a tap cannot undo it.
  let release;
  const slow = new KopiRun(legacyToken, (url, init) => init.method === 'GET'
    ? new Promise(r => { release = () => r(fetcher(legacyToken)(url, init)); }) : fetcher(legacyToken)(url, init));
  await new Promise(r => { slow.load().then(r); release(); });
  const pending = slow.refresh();
  await slow.pick('alice', 'Alice', 'Horlicks');
  release(); await pending;
  assert.equal(slow.view(roster).Alice, 'Horlicks');

  // Counter signal and finish.
  await a.setOrdering(phoneA, true);
  await b.refresh();
  assert.equal(b.orderingBy().device, phoneA);
  await a.finish(phoneA);
  await b.refresh();
  assert.deepEqual(b.view(roster), {}); assert.equal(b.orderingBy(), null);
});
