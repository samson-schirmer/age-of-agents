import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const DAY_MS = 864e5;
export const CLASSES = ['input', 'output', 'reasoning', 'cacheRead', 'cacheWrite'];
export const emptyTokens = () => ({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
export const tokenSum = (t) => CLASSES.reduce((s, k) => s + (t[k] || 0), 0);
export const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

export function addTokens(a, b) { for (const k of CLASSES) a[k] += b[k] || 0; return a; }

// Daily record: { [utcDate]: { sessions, ...token classes } }
export function addDaily(daily, ms, tokens, sessions = 0) {
  const d = utcDate(ms);
  const e = (daily[d] ??= { sessions: 0, ...emptyTokens() });
  e.sessions += sessions;
  if (tokens) addTokens(e, tokens);
}

function walkJsonl(root) {
  const out = [];
  const visit = (dir, depth) => {
    if (depth > 12) return;
    let ents;
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = join(dir, e.name);
      if (e.isDirectory()) visit(p, depth + 1);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
    }
  };
  visit(root, 0);
  return out.sort();
}

function isDir(p) { try { return statSync(p).isDirectory(); } catch { return false; } }

function* lines(file, needles) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return; }
  for (const line of text.split('\n')) {
    if (!line || !needles.some((n) => line.includes(n))) continue;
    try { const o = JSON.parse(line); if (o && typeof o === 'object') yield o; } catch { /* skip malformed line */ }
  }
}

function mtimeMs(file) { try { return statSync(file).mtimeMs; } catch { return 0; } }

function summarize(sessions, daily, tokens, byModelMap, now) {
  let last = 0, d1 = 0, d7 = 0;
  for (const s of sessions) {
    if (s.last > last) last = s.last;
    if (s.last >= now - DAY_MS) d1++;
    if (s.last >= now - 7 * DAY_MS) d7++;
    if (s.last) addDaily(daily, s.last, null, 1);
  }
  return {
    sessions: sessions.length, sessionsLast24h: d1, sessionsLast7d: d7, tokens, cost: null,
    lastActivityAt: last ? new Date(last).toISOString() : null,
    byModel: [...byModelMap.values()].sort((a, b) => b.sessions - a.sessions),
    daily,
  };
}

export function codexClasses(u) {
  const inp = num(u?.input_tokens), c = num(u?.cached_input_tokens), w = num(u?.cache_write_input_tokens);
  const out = num(u?.output_tokens), r = num(u?.reasoning_output_tokens);
  return { input: Math.max(0, inp - c - w), output: Math.max(0, out - r), reasoning: r, cacheRead: c, cacheWrite: w };
}

export function readCodexUsage(codexDir, now = Date.now()) {
  const root = join(String(codexDir), 'sessions');
  if (!isDir(root)) return { ok: false, error: 'sessions directory not found' };
  const files = walkJsonl(root);
  const tokens = emptyTokens(), daily = {}, by = new Map(), sessions = [];
  let latestRl = null;
  for (const f of files) {
    let model = 'unknown', prev = null, total = null, last = 0, first = 0;
    for (const o of lines(f, ['"token_count"', '"turn_context"'])) {
      const ts = Date.parse(o.timestamp);
      if (!Number.isNaN(ts)) { if (ts > last) last = ts; if (!first || ts < first) first = ts; }
      if (o.type === 'turn_context' && typeof o.payload?.model === 'string') { model = o.payload.model; continue; }
      if (o.type !== 'event_msg' || o.payload?.type !== 'token_count') continue;
      const rl = o.payload.rate_limits;
      if (rl && typeof rl === 'object' && !Number.isNaN(ts) && (!latestRl || ts >= latestRl.ts)) latestRl = { ts, timestamp: new Date(ts).toISOString(), rl };
      const cum = o.payload.info?.total_token_usage;
      if (!cum || typeof cum !== 'object') continue;
      const cur = codexClasses(cum);
      let delta = cur;
      if (prev && tokenSum(cur) >= tokenSum(prev)) { delta = {}; for (const k of CLASSES) delta[k] = Math.max(0, cur[k] - prev[k]); }
      if (!Number.isNaN(ts)) addDaily(daily, ts, delta);
      prev = cur; total = cur;
    }
    if (!last) last = mtimeMs(f);
    if (total) addTokens(tokens, total);
    sessions.push({ last });
    const e = by.get(model) ?? { provider: 'codex', model, sessions: 0, tokens: emptyTokens() };
    e.sessions++;
    if (total) addTokens(e.tokens, total);
    by.set(model, e);
  }
  const usage = summarize(sessions, daily, tokens, by, now);
  return { ok: true, files: files.length, usage, rateLimits: latestRl };
}

export function readClaudeUsage(claudeDir, now = Date.now()) {
  const root = join(String(claudeDir), 'projects');
  if (!isDir(root)) return { ok: false, error: 'projects directory not found' };
  const files = walkJsonl(root);
  const msgs = new Map(); // dedupe: last occurrence of each message id wins
  const sess = new Map();
  files.forEach((f, fi) => {
    let n = 0;
    for (const o of lines(f, ['"assistant"'])) {
      n++;
      if (o.type !== 'assistant') continue;
      const m = o.message, u = m?.usage;
      if (!u || typeof u !== 'object') continue;
      const ts = Date.parse(o.timestamp);
      const sk = typeof o.sessionId === 'string' && o.sessionId ? `s:${o.sessionId}` : `f:${fi}`;
      const s = sess.get(sk) ?? { last: 0 };
      if (!Number.isNaN(ts) && ts > s.last) s.last = ts;
      sess.set(sk, s);
      const id = (typeof m.id === 'string' && m.id) || (typeof o.uuid === 'string' && o.uuid) || `l:${fi}:${n}`;
      msgs.set(id, {
        ts: Number.isNaN(ts) ? 0 : ts, sk, model: typeof m.model === 'string' ? m.model : 'unknown',
        t: { input: num(u.input_tokens), output: num(u.output_tokens), reasoning: 0, cacheRead: num(u.cache_read_input_tokens), cacheWrite: num(u.cache_creation_input_tokens) },
      });
    }
  });
  const tokens = emptyTokens(), daily = {}, by = new Map();
  for (const m of msgs.values()) {
    addTokens(tokens, m.t);
    if (m.ts) addDaily(daily, m.ts, m.t);
    const zero = tokenSum(m.t) === 0;
    let e = by.get(m.model);
    if (!e) { if (zero && m.model === '<synthetic>') continue; e = { provider: 'anthropic', model: m.model, sessions: 0, tokens: emptyTokens(), keys: new Set() }; by.set(m.model, e); }
    e.keys.add(m.sk);
    addTokens(e.tokens, m.t);
  }
  for (const e of by.values()) { e.sessions = e.keys.size; delete e.keys; }
  const usage = summarize([...sess.values()], daily, tokens, by, now);
  return { ok: true, files: files.length, usage };
}
