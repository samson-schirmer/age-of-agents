import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRegistry, buildHud, buildHudAsync, checkSignals } from '../lib.mjs';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const dirs = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'credit-hud-')); dirs.push(d); return d; };
process.on('exit', () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const jl = (path, objs) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, objs.map((o) => JSON.stringify(o)).join('\n') + '\n'); };

const usage = (i, c, o, r, t) => ({ input_tokens: i, cached_input_tokens: c, cache_write_input_tokens: 0, output_tokens: o, reasoning_output_tokens: r, total_tokens: t });
const tc = (timestamp, total, rate_limits) => ({ timestamp, type: 'event_msg', payload: { type: 'token_count', info: total ? { total_token_usage: total } : null, rate_limits } });
const credits = (balance, extra = {}) => ({ limit_id: 'codex', primary: null, secondary: null, credits: { has_credits: true, unlimited: false, balance }, plan_type: 'business', ...extra });

function codexDir(rl2) {
  const d = tmp();
  jl(join(d, 'sessions/2026/12/25/a.jsonl'), [
    { timestamp: '2026-12-25T10:00:00Z', type: 'turn_context', payload: { model: 'model-a' } },
    tc('2026-12-25T10:01:00Z', usage(100, 40, 30, 10, 130)),
    tc('2026-12-25T10:02:00Z', null, credits('5.5')),
    tc('2026-12-26T09:00:00Z', usage(300, 100, 80, 20, 380), credits('9117.17271900177')),
  ]);
  jl(join(d, 'sessions/2026/12/26/b.jsonl'), [
    tc('2026-12-26T11:00:00Z', usage(50, 0, 10, 0, 60), rl2),
  ]);
  return d;
}

test('codex: credits, plan, cumulative not double counted, nested folders, no fake pct', () => {
  const d = codexDir(null);
  const hud = buildHud([{ id: 'c', harness: 'codex', codexDir: d, optIn: true }], { now: NOW });
  const a = hud.accounts[0];
  assert.equal(a.status, 'ok');
  assert.equal(a.usage.sessions, 2);
  assert.equal(a.usage.tokens.input, (300 - 100) + 50);
  assert.equal(a.usage.tokens.cacheRead, 100);
  assert.equal(a.usage.tokens.output, 60 + 10);
  assert.equal(a.usage.tokens.reasoning, 20);
  assert.equal(a.credits.balance, 9117.17);
  assert.equal(a.credits.display, '9,117.17 credits');
  assert.equal(a.credits.provenance, 'observed');
  assert.equal(a.plan, 'business');
  assert.equal(a.tightest, null);
  assert.equal(a.windows[0].remainingPct, null);
  assert.equal(a.weekly.mode, 'relative');
  assert.equal(a.usage.byModel.find((m) => m.model === 'model-a').sessions, 1);
});

test('codex: unlimited credits and rolling windows', () => {
  const rl = { plan_type: 'pro', credits: { has_credits: true, unlimited: true, balance: null },
    primary: { used_percent: 30, window_minutes: 300, resets_at: Math.floor(NOW / 1000) + 3600 },
    secondary: { used_percent: 80, window_minutes: 10080, resets_at: '2026-12-30T00:00:00Z' } };
  const a = buildHud([{ id: 'c', harness: 'codex', codexDir: codexDir(rl), optIn: true }], { now: NOW }).accounts[0];
  assert.equal(a.credits.display, 'Unlimited');
  const p = a.windows.find((w) => w.windowRef === 'primary'), s = a.windows.find((w) => w.windowRef === 'secondary');
  assert.equal(p.remainingPct, 70); assert.equal(p.provenance, 'observed');
  assert.equal(p.resetAt, new Date(NOW + 3600e3).toISOString());
  assert.equal(s.remainingPct, 20); assert.equal(s.resetAt, '2026-12-30T00:00:00.000Z');
  assert.equal(a.tightest.windowRef, 'secondary');
  assert.equal(a.weekly.mode, 'quota');
  assert.match(a.weekly.label, /^Quota window: 20% remaining/);
});

test('codex weekly: per-event deltas attributed to UTC event date', () => {
  const a = buildHud([{ id: 'c', harness: 'codex', codexDir: codexDir(null), optIn: true }], { now: NOW }).accounts[0];
  const days = a.weekly.days;
  assert.equal(days.length, 7);
  assert.equal(days[0].date, '2026-12-20'); assert.equal(days[6].date, '2026-12-26');
  assert.equal(days[5].tokens, 130); // 12-25: first event total
  assert.equal(days[6].tokens, 250 + 60); // 12-26: delta of a + all of b
  assert.equal(days[6].sessions, 2);
  assert.equal(a.weekly.timezone, 'UTC');
});

function claudeDir(model = 'model-c') {
  const d = tmp();
  const line = (id, out, ts, sid = 's1') => ({ type: 'assistant', timestamp: ts, sessionId: sid, uuid: 'u' + out, message: { id, model, usage: { input_tokens: 10, output_tokens: out, cache_read_input_tokens: 5, cache_creation_input_tokens: 2 } } });
  jl(join(d, 'projects/p1/x.jsonl'), [line('m1', 1, '2026-12-26T10:00:00Z'), line('m1', 7, '2026-12-26T10:00:01Z'), line('m2', 3, '2026-12-24T10:00:00Z', 's2'), { type: 'user', message: { content: 'hello' } }]);
  return d;
}

test('claude: two accounts listed separately, dedupe by message id, classes by model', () => {
  const cfg = join(tmp(), 'c.json');
  writeFileSync(cfg, JSON.stringify({ accounts: [
    { id: 'ca', label: 'Claude A', harness: 'claude', claudeDir: claudeDir('model-a'), optIn: true },
    { id: 'cb', label: 'Claude B', harness: 'claude', claudeDir: claudeDir('model-b'), optIn: true },
  ] }));
  const hud = buildHud(loadRegistry({ configPath: cfg }), { now: NOW });
  assert.deepEqual(hud.accounts.map((a) => a.label), ['Claude A', 'Claude B']);
  const a = hud.accounts[0];
  assert.equal(a.usage.sessions, 2);
  assert.deepEqual(a.usage.tokens, { input: 20, output: 10, reasoning: 0, cacheRead: 10, cacheWrite: 4 });
  assert.equal(a.usage.byModel[0].model, 'model-a');
  assert.equal(a.usage.lastActivityAt, '2026-12-26T10:00:01.000Z');
  assert.equal(a.tightest, null); assert.equal(a.weekly.mode, 'relative');
  assert.equal(a.weekly.days[6].tokens, 10 + 7 + 5 + 2);
  assert.equal(a.weekly.days[4].tokens, 10 + 3 + 5 + 2);
  const decl = buildHud([{ id: 'd', harness: 'claude', claudeDir: claudeDir(), optIn: true, declared: { windows: [{ windowRef: 'w', remainingPct: 50, declaredAt: new Date(NOW).toISOString() }] } }], { now: NOW }).accounts[0];
  assert.equal(decl.tightest.provenance, 'declared'); assert.equal(decl.weekly.mode, 'quota');
});

test('codex/claude: not opted in -> not listed, not read, no error row', () => {
  const missing = join(tmpdir(), 'credit-hud-nonexistent-dir');
  const cfg = join(tmp(), 'c.json');
  writeFileSync(cfg, JSON.stringify({ accounts: [
    { id: 'x', harness: 'codex', codexDir: missing }, { id: 'y', harness: 'claude', claudeDir: missing, optIn: false }] }));
  const reg = loadRegistry({ configPath: cfg });
  assert.equal(reg.length, 0);
  assert.equal(buildHud(reg, { now: NOW }).accounts.length, 0);
  const bad = buildHud([{ id: 'z', harness: 'codex', codexDir: missing, optIn: true }], { now: NOW }).accounts[0];
  assert.equal(bad.status, 'unavailable'); assert.ok(!bad.error.includes(missing));
});

test('weekly: relative scaling to own peak, zero usage, quota only with a real window', () => {
  const a = buildHud([{ id: 'c', harness: 'claude', claudeDir: claudeDir(), optIn: true }], { now: NOW }).accounts[0];
  assert.equal(a.weekly.label, '7d relative (scaled to own peak)');
  assert.equal(a.weekly.peakTokens, Math.max(...a.weekly.days.map((d) => d.tokens)));
  const empty = tmp(); mkdirSync(join(empty, 'projects'));
  const z = buildHud([{ id: 'z', harness: 'claude', claudeDir: empty, optIn: true }], { now: NOW }).accounts[0];
  assert.equal(z.weekly.peakTokens, 0); assert.equal(z.weekly.note, 'no usage in last 7 days'); assert.equal(z.weekly.mode, 'relative');
  assert.equal(z.weekly.days.length, 7);
});

const SECRET = 'tok-SECRET-value';
const body = { quota_reset_date_utc: '2027-01-01', quota_snapshots: {
  premium_interactions: { percent_remaining: 62.5, remaining: 187, entitlement: 300, has_quota: true, unlimited: false, timestamp_utc: new Date(NOW - 60e3).toISOString() },
  chat: { unlimited: true, has_quota: true },
  completions: { remaining: 25, entitlement: 100, has_quota: true } } };
const okFetcher = () => { const f = async (url, init) => { f.calls.push({ url, init }); return { ok: true, status: 200, json: async () => body }; }; f.calls = []; return f; };
const cp = (extra = {}) => ({ id: 'gh', label: 'GH', harness: 'copilot', optIn: true, copilotQuota: { tokenEnvVar: 'HUD_TEST_TOKEN' }, ...extra });

test('copilot: parses snapshots, gating, cache, no token leak', async () => {
  const f = okFetcher(), cache = new Map(), env = { HUD_TEST_TOKEN: SECRET };
  const hud = await buildHudAsync([cp()], { now: NOW, fetcher: f, env, cache });
  const a = hud.accounts[0];
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, 'https://api.github.com/copilot_internal/user');
  assert.equal(f.calls[0].init.headers.Authorization, `Bearer ${SECRET}`);
  const pi = a.windows.find((w) => w.windowRef === 'premium_interactions');
  assert.equal(pi.remainingPct, 62.5); assert.equal(pi.provenance, 'observed'); assert.equal(pi.resetAt, '2027-01-01T00:00:00.000Z'); assert.equal(pi.freshness, 'fresh');
  assert.equal(a.windows.find((w) => w.windowRef === 'completions').remainingPct, 25);
  assert.ok(!a.windows.some((w) => w.windowRef === 'chat'));
  assert.ok(a.notes.some((n) => /chat: unlimited/.test(n)));
  assert.equal(a.weekly.mode, 'quota');
  await buildHudAsync([cp()], { now: NOW + 30e3, fetcher: f, env, cache });
  assert.equal(f.calls.length, 1);
  await buildHudAsync([cp()], { now: NOW + 61e3, fetcher: f, env, cache });
  assert.equal(f.calls.length, 2);
  assert.ok(!JSON.stringify(hud).includes(SECRET));
});

test('copilot: strict gating makes no request', async () => {
  const f = okFetcher();
  const run = (e, env) => buildHudAsync([e], { now: NOW, fetcher: f, env, cache: new Map() });
  assert.equal((await run(cp({ optIn: false }), { HUD_TEST_TOKEN: SECRET })).accounts.length, 1);
  await run(cp({ copilotQuota: {} }), { HUD_TEST_TOKEN: SECRET });
  const r = await run(cp(), {});
  assert.equal(f.calls.length, 0);
  assert.ok(r.accounts[0].notes.some((n) => /token env var not set \(HUD_TEST_TOKEN\)/.test(n)));
  assert.equal(r.accounts[0].status, 'unavailable');
  assert.deepEqual(loadRegistry({}), []);
});

test('copilot: failures degrade to unavailable without invented values or token', async () => {
  for (const fetcher of [async () => ({ ok: false, status: 401 }), async () => { throw new Error(`boom ${SECRET}`); }, async () => ({ ok: true, status: 200, json: async () => ({}) })]) {
    const a = (await buildHudAsync([cp()], { now: NOW, fetcher, env: { HUD_TEST_TOKEN: SECRET }, cache: new Map() })).accounts[0];
    assert.equal(a.tightest, null); assert.equal(a.windows[0].remainingPct, null);
    assert.ok(a.notes.some((n) => /fetch failed/.test(n)));
    assert.ok(!JSON.stringify(a).includes(SECRET));
  }
});

test('checkSignals reports codex/claude/copilot without paths or fetching', () => {
  const rep = checkSignals([
    { id: 'c', harness: 'codex', codexDir: codexDir(null), optIn: true },
    { id: 'k', harness: 'claude', claudeDir: claudeDir(), optIn: true },
    { id: 'g', harness: 'copilot', optIn: true, copilotQuota: { tokenEnvVar: 'HUD_TEST_TOKEN' } },
  ], NOW, {});
  assert.equal(rep[0].filesFound, 2); assert.equal(rep[0].rateLimitSignals.credits, true);
  assert.equal(rep[1].sessionCount, 2);
  assert.deepEqual(rep[2].copilotQuota, { configured: true, envVarSet: false });
  assert.ok(!JSON.stringify(rep).includes(tmpdir()));
});
