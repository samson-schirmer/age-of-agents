import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, statSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadRegistry, buildHud, readOpenCodeUsage, freshnessOf } from '../lib.mjs';
import { createHudServer } from '../credit-hud.mjs';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const dirs = [];
function fixture(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'credit-hud-'));
  dirs.push(dir);
  const p = join(dir, 'opencode.db');
  const db = new DatabaseSync(p);
  db.exec(`CREATE TABLE session (id TEXT, project_id TEXT, parent_id TEXT, slug TEXT, directory TEXT, title TEXT, version TEXT, cost REAL, tokens_input INTEGER, tokens_output INTEGER, tokens_reasoning INTEGER, tokens_cache_read INTEGER, tokens_cache_write INTEGER, model TEXT, agent TEXT, time_created INTEGER, time_updated INTEGER, time_archived INTEGER);
   CREATE TABLE credential (id TEXT, secret TEXT); CREATE TABLE message (id TEXT, data TEXT);`);
  if (!opts.empty) {
    const ins = db.prepare('INSERT INTO session (id,cost,tokens_input,tokens_output,tokens_reasoning,tokens_cache_read,tokens_cache_write,model,time_created,time_updated) VALUES (?,?,?,?,?,?,?,?,?,?)');
    const m = (id, p) => JSON.stringify({ id, providerID: p });
    ins.run('a', 1.5, 100, 50, 10, 5, 1, m('model-x', 'prov-y'), NOW - 3600e3, NOW - 1800e3);
    ins.run('b', 0.5, 200, 20, 0, 7, 2, m('model-x', 'prov-y'), NOW - 3 * 864e5, NOW - 3 * 864e5);
    ins.run('c', 2, 1, 1, 1, 1, 1, m('model-z', 'prov-w'), NOW - 20 * 864e5, NOW - 20 * 864e5);
  }
  db.close();
  return p;
}
process.on('exit', () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const hash = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

test('default registry is empty; non-opted-in entries are not listed or read', () => {
  assert.deepEqual(loadRegistry({}), []);
  const dir = mkdtempSync(join(tmpdir(), 'credit-hud-')); dirs.push(dir);
  const cfg = join(dir, 'c.json');
  import('node:fs').then(() => {});
  return import('node:fs').then(({ writeFileSync }) => {
    writeFileSync(cfg, JSON.stringify({ accounts: [{ id: 'a', harness: 'opencode', dbPath: join(dir, 'nope.db') }, { id: 'b', optIn: false, dbPath: join(dir, 'nope2.db') }] }));
    const entries = loadRegistry({ configPath: cfg });
    assert.equal(entries.length, 0);
    const hud = buildHud(entries, { now: NOW });
    assert.equal(hud.accounts.length, 0);
    assert.match(hud.recommendation, /^No recommendation/);
  });
});

test('sqlite adapter aggregates, stays read-only and avoids forbidden tables', () => {
  const p = fixture();
  const before = [hash(p), statSync(p).mtimeMs, statSync(p).size];
  const log = [];
  const r = readOpenCodeUsage(p, NOW, log);
  assert.ok(r.ok);
  const u = r.usage;
  assert.equal(u.sessions, 3); assert.equal(u.sessionsLast24h, 1); assert.equal(u.sessionsLast7d, 2);
  assert.deepEqual(u.tokens, { input: 301, output: 71, reasoning: 11, cacheRead: 13, cacheWrite: 4 });
  assert.equal(u.cost, 4);
  assert.equal(u.lastActivityAt, new Date(NOW - 1800e3).toISOString());
  assert.equal(u.byModel[0].model, 'model-x'); assert.equal(u.byModel[0].sessions, 2);
  assert.deepEqual([hash(p), statSync(p).mtimeMs, statSync(p).size], before);
  assert.equal(readdirSync(join(p, '..')).length, 1);
  for (const sql of log) assert.doesNotMatch(sql, /credential|account|session_share|message|part|session_input|title|directory|slug/i);
});

test('freshness decay', () => {
  assert.equal(freshnessOf(new Date(NOW - 5 * 60e3).toISOString(), NOW), 'fresh');
  assert.equal(freshnessOf(new Date(NOW - 20 * 60e3).toISOString(), NOW), 'stale');
  assert.equal(freshnessOf(new Date(NOW - 20 * 60e3).toISOString(), NOW, 30), 'fresh');
  assert.equal(freshnessOf(null, NOW), 'unknown');
});

test('unavailable allowance is null, never 0; declared carries provenance', () => {
  const p = fixture();
  const hud = buildHud([{ id: 'x', label: 'X', dbPath: p, harness: 'opencode' }, { id: 'y', label: 'Y', dbPath: p, declared: { windows: [{ windowRef: 'm', remainingPct: 40, declaredAt: new Date(NOW - 60e3).toISOString() }, { windowRef: 'w' }] } }], { now: NOW });
  const w = hud.accounts[0].windows[0];
  assert.equal(w.remainingPct, null); assert.equal(w.provenance, 'unavailable'); assert.equal(w.freshness, 'unknown');
  const d = hud.accounts[1];
  assert.equal(d.tightest.provenance, 'declared'); assert.equal(d.tightest.remainingPct, 40);
  assert.deepEqual(d.unknownWindows, ['w']);
  assert.equal(d.usageProvenance, 'observed');
});

test('missing db is unavailable with a reason, not zeros', () => {
  const hud = buildHud([{ id: 'm', dbPath: join(tmpdir(), 'credit-hud-missing', 'x.db'), harness: 'opencode' }], { now: NOW });
  assert.equal(hud.accounts[0].status, 'unavailable'); assert.equal(hud.accounts[0].usage, null); assert.ok(hud.accounts[0].error);
});

test('recommendations', () => {
  const p = fixture();
  const decl = (pct, ageMin) => ({ windows: [{ windowRef: 'm', remainingPct: pct, declaredAt: new Date(NOW - ageMin * 60e3).toISOString() }] });
  assert.match(buildHud([{ id: 'a', dbPath: p }], { now: NOW }).recommendation, /^No recommendation — allowance unavailable/);
  assert.match(buildHud([{ id: 'a', dbPath: p, declared: decl(90, 60) }], { now: NOW }).recommendation, /^No recommendation — .*stale/);
  const rec = buildHud([{ id: 'a', label: 'A', dbPath: p, declared: decl(30, 1) }, { id: 'b', label: 'B', dbPath: p, declared: decl(62, 3) }, { id: 'c', label: 'C', dbPath: p, declared: decl(99, 60) }], { now: NOW }).recommendation;
  assert.equal(rec, 'Route next work to B (declared 62% remaining, read 3m ago).');
});

test('server binds 127.0.0.1 and serves valid JSON', async () => {
  const server = createHudServer({});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { address, port } = server.address();
    assert.equal(address, '127.0.0.1');
    const j = await (await fetch(`http://127.0.0.1:${port}/api/hud`)).json();
    assert.deepEqual(j.accounts, []); assert.match(j.recommendation, /^No recommendation/); assert.equal(j.staleAfterMin, 15);
    const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.match(html, /Credit HUD/);
  } finally { server.close(); }
});
