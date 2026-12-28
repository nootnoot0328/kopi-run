import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import '../people.js';
import '../run.js';
import worker from '../worker/index.js';

test('shared drink survives untapping, stale phones and offline toggles until finish or rollover', async () => {
  const db = new DatabaseSync(':memory:');
  for (const file of ['0003_team_runs', '0004_run_inclusion'])
    db.exec(readFileSync(new URL('../migrations/' + file + '.sql', import.meta.url), 'utf8'));
  const token = 'a'.repeat(64);
  const env = {
    TEAM_TOKEN_HASH: Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex'),
    DB: { prepare(sql) {
      const stmt = db.prepare(sql);
      return { bind: (...args) => ({
        run: () => stmt.run(...args), all: () => ({ results: stmt.all(...args) }), first: () => stmt.get(...args)
      }) };
    } }
  };
  const roster = [{id:'p1', name:'Sam', usuals:['Kopi']}];
  let offline = false;
  const fetcher = (url, init) => {
    if (offline) throw new Error('offline');
    return worker.fetch(new Request('https://example.org' + url, init), env);
  };
  const a = new KopiRun(token, fetcher), b = new KopiRun(token, fetcher);
  await b.load();
  await a.pick('p1','Sam','Teh');
  await b.pick('p1','Sam',null);
  assert.deepEqual(b.view(roster), {});
  assert.equal(b.view(roster,true).Sam, 'Teh');
  await a.pick('p1','Sam','Kopi',true);
  assert.equal(a.view(roster).Sam, 'Teh');
  await a.pick('p1','Sam',null);
  const c = new KopiRun(token, fetcher);
  await c.load();
  assert.deepEqual(c.view(roster), {});
  assert.equal(c.view(roster,true).Sam, 'Teh');
  await c.pick('p1','Sam','Kopi',true);
  await b.refresh();
  assert.equal(b.view(roster).Sam,'Teh');
  offline = true;
  await b.pick('p1','Sam','Milo');
  await b.pick('p1','Sam',null);
  await b.pick('p1','Sam','Kopi',true);
  assert.equal(b.view(roster).Sam,'Milo');
  offline = false;
  await b.flush();
  await a.refresh();
  assert.equal(a.view(roster).Sam,'Milo');
  await a.finish('device-123');
  await b.pick('p1','Sam','Kopi',true);
  assert.equal(b.view(roster).Sam,'Kopi');
  await a.pick('p1','Sam','Teh');
  db.exec("UPDATE run_picks SET day = '2000-01-01'");
  await b.pick('p1','Sam','Kopi',true);
  assert.equal(b.view(roster).Sam,'Kopi');
  db.close();
});
