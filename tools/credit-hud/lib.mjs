import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export const DEFAULT_STALE_AFTER_MIN = 15;
export const USAGE_COLUMNS = ['cost', 'tokens_input', 'tokens_output', 'tokens_reasoning', 'tokens_cache_read', 'tokens_cache_write', 'model', 'time_created', 'time_updated'];
const ALLOWANCE_HINT = /quota|allowance|remaining|rate_?limit|reset|limit_window/i;

export function loadRegistry({ configPath, dbPath, label } = {}) {
  const entries = [];
  if (configPath) {
    const raw = JSON.parse(readFileSync(configPath, 'utf8'));
    if (Array.isArray(raw?.accounts)) entries.push(...raw.accounts);
  }
  if (dbPath) entries.push({ id: label || 'opencode', label: label || 'OpenCode', harness: 'opencode', dbPath, optIn: true });
  return entries.filter((e) => e && e.optIn === true && typeof e.id === 'string');
}

export function ageMin(ts, now) {
  if (!ts) return null;
  const t = Date.parse(ts);
  return Number.isNaN(t) ? null : Math.max(0, (now - t) / 60000);
}

export function freshnessOf(ts, now, staleAfterMin = DEFAULT_STALE_AFTER_MIN) {
  const a = ageMin(ts, now);
  if (a === null) return 'unknown';
  return a <= staleAfterMin ? 'fresh' : 'stale';
}

export function buildWindows(declared, now, staleAfterMin) {
  const ws = Array.isArray(declared?.windows) ? declared.windows : [];
  if (!ws.length) {
    return [{ windowRef: 'default', remainingPct: null, resetAt: null, provenance: 'unavailable', observedAt: null, freshness: 'unknown' }];
  }
  return ws.map((w, i) => {
    const pct = typeof w.remainingPct === 'number' && w.remainingPct >= 0 && w.remainingPct <= 100 ? w.remainingPct : null;
    const at = w.declaredAt ?? null;
    return {
      windowRef: String(w.windowRef ?? `window-${i + 1}`),
      remainingPct: pct,
      resetAt: w.resetAt ?? null,
      provenance: pct === null ? 'unknown' : 'declared',
      observedAt: at,
      freshness: pct === null ? 'unknown' : freshnessOf(at, now, staleAfterMin),
    };
  });
}

export function tightestKnown(windows) {
  const known = windows.filter((w) => w.remainingPct !== null);
  if (!known.length) return null;
  return known.reduce((a, b) => (b.remainingPct < a.remainingPct ? b : a));
}

function parseModel(text) {
  try {
    const m = JSON.parse(text);
    return { provider: String(m?.providerID ?? 'unknown'), model: String(m?.id ?? 'unknown') };
  } catch {
    return { provider: 'unknown', model: 'unknown' };
  }
}

// queryLog receives every SQL statement executed, so tests can assert table access.
export function readOpenCodeUsage(dbPath, now = Date.now(), queryLog = []) {
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const run = (sql) => { queryLog.push(sql); return db.prepare(sql).all(); };
    const cols = run('PRAGMA table_info(session)').map((c) => c.name);
    if (!cols.length) return { ok: false, error: 'session table not found', columns: [] };
    const missing = USAGE_COLUMNS.filter((c) => !cols.includes(c));
    if (missing.length) return { ok: false, error: `unexpected schema: missing ${missing.join(', ')}`, columns: cols };
    const rows = run('SELECT cost, tokens_input, tokens_output, tokens_reasoning, tokens_cache_read, tokens_cache_write, model, time_created, time_updated FROM session');
    const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
    let cost = 0, last = 0, d1 = 0, d7 = 0;
    const by = new Map();
    for (const r of rows) {
      tokens.input += r.tokens_input || 0;
      tokens.output += r.tokens_output || 0;
      tokens.reasoning += r.tokens_reasoning || 0;
      tokens.cacheRead += r.tokens_cache_read || 0;
      tokens.cacheWrite += r.tokens_cache_write || 0;
      cost += r.cost || 0;
      const act = Math.max(r.time_updated || 0, r.time_created || 0);
      if (act > last) last = act;
      if (act >= now - 864e5) d1++;
      if (act >= now - 7 * 864e5) d7++;
      const { provider, model } = parseModel(r.model);
      const k = `${provider}\u0000${model}`;
      const e = by.get(k) ?? { provider, model, sessions: 0, tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 } };
      e.sessions++;
      e.tokens.input += r.tokens_input || 0;
      e.tokens.output += r.tokens_output || 0;
      e.tokens.reasoning += r.tokens_reasoning || 0;
      e.tokens.cacheRead += r.tokens_cache_read || 0;
      e.tokens.cacheWrite += r.tokens_cache_write || 0;
      by.set(k, e);
    }
    return {
      ok: true, columns: cols,
      usage: {
        sessions: rows.length, sessionsLast24h: d1, sessionsLast7d: d7, tokens, cost,
        lastActivityAt: last ? new Date(last).toISOString() : null,
        byModel: [...by.values()].sort((a, b) => b.sessions - a.sessions),
      },
    };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).split('\n')[0], columns: [] };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

export function buildRow(entry, now = Date.now(), staleAfterMin = DEFAULT_STALE_AFTER_MIN, queryLog = []) {
  const observedAt = new Date(now).toISOString();
  const windows = buildWindows(entry.declared, now, staleAfterMin);
  const row = {
    id: entry.id, label: entry.label || entry.id, harness: entry.harness || 'opencode',
    status: 'ok', error: null, observedAt, usageProvenance: 'observed', usage: null, windows,
    tightest: tightestKnown(windows),
    unknownWindows: windows.filter((w) => w.remainingPct === null).map((w) => w.windowRef),
  };
  if (!entry.dbPath || (entry.harness && entry.harness !== 'opencode')) {
    row.status = 'unavailable'; row.error = 'no supported data source configured';
    return row;
  }
  const res = readOpenCodeUsage(entry.dbPath, now, queryLog);
  if (res.ok) row.usage = res.usage;
  else { row.status = 'unavailable'; row.error = res.error; row.usageProvenance = 'unknown'; }
  return row;
}

export function recommend(rows, now = Date.now()) {
  if (!rows.length) return 'No recommendation — no accounts are opted in.';
  const cands = rows
    .map((r) => ({ r, w: tightestKnown(r.windows.filter((w) => w.freshness === 'fresh')) }))
    .filter((c) => c.w && (c.w.provenance === 'declared' || c.w.provenance === 'measured'));
  if (!cands.length) {
    const anyStale = rows.some((r) => r.windows.some((w) => w.remainingPct !== null && w.freshness === 'stale'));
    return anyStale
      ? 'No recommendation — known allowance readings are stale; refresh them.'
      : 'No recommendation — allowance unavailable for all listed accounts; usage only.';
  }
  cands.sort((a, b) => b.w.remainingPct - a.w.remainingPct);
  const { r, w } = cands[0];
  const age = Math.round(ageMin(w.observedAt, now));
  return `Route next work to ${r.label} (${w.provenance} ${w.remainingPct}% remaining, read ${age}m ago).`;
}

export function buildHud(entries, { now = Date.now(), staleAfterMin = DEFAULT_STALE_AFTER_MIN, queryLog = [] } = {}) {
  const accounts = entries.map((e) => buildRow(e, now, staleAfterMin, queryLog));
  return { generatedAt: new Date(now).toISOString(), accounts, recommendation: recommend(accounts, now), staleAfterMin };
}

export function checkSignals(entries, now = Date.now()) {
  return entries.map((e) => {
    const out = { id: e.id, label: e.label || e.id, readable: false, sessionTable: false, usageColumns: [], allowanceColumns: [], allowance: 'unavailable', sessionCount: null, lastActivityAt: null, error: null };
    if (!e.dbPath) { out.error = 'no dbPath'; return out; }
    const res = readOpenCodeUsage(e.dbPath, now);
    out.readable = res.ok || res.columns.length > 0;
    out.sessionTable = res.columns.length > 0;
    out.usageColumns = USAGE_COLUMNS.filter((c) => res.columns.includes(c));
    out.allowanceColumns = res.columns.filter((c) => ALLOWANCE_HINT.test(c));
    if (out.allowanceColumns.length) out.allowance = 'columns present (not interpreted)';
    if (res.ok) { out.sessionCount = res.usage.sessions; out.lastActivityAt = res.usage.lastActivityAt; }
    else out.error = res.error;
    if (!out.sessionTable && !out.readable && !out.error) out.error = 'unreadable';
    return out;
  });
}
