import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { readCodexUsage, readClaudeUsage, readSnapshot, addDaily, CLASSES, tokenSum, utcDate, DAY_MS } from './adapters.mjs';

export const DEFAULT_STALE_AFTER_MIN = 15;
export const USAGE_COLUMNS = ['cost', 'tokens_input', 'tokens_output', 'tokens_reasoning', 'tokens_cache_read', 'tokens_cache_write', 'model', 'time_created', 'time_updated'];
const ALLOWANCE_HINT = /quota|allowance|remaining|rate_?limit|reset|limit_window/i;
const SNAPSHOT_HARNESSES = new Set(['snapshot', 'grok-bot', 'google', 'flora']);

export function loadRegistry({ configPath, dbPath, codexDir, claudeDirs, claudeDir, label } = {}) {
  const entries = [];
  if (configPath) {
    const raw = JSON.parse(readFileSync(configPath, 'utf8'));
    if (Array.isArray(raw?.accounts)) entries.push(...raw.accounts);
  }
  const claude = [...(claudeDirs ?? []), ...(claudeDir ? [claudeDir] : [])];
  const sources = (dbPath ? 1 : 0) + (codexDir ? 1 : 0) + claude.length;
  const lab = (d) => (sources === 1 && label ? label : d);
  if (dbPath) entries.push({ id: lab('opencode'), label: lab('OpenCode'), harness: 'opencode', dbPath, optIn: true });
  if (codexDir) entries.push({ id: lab('codex'), label: lab('Codex'), harness: 'codex', codexDir, optIn: true });
  claude.forEach((d, i) => entries.push({ id: lab(i ? `claude-${i + 1}` : 'claude'), label: lab(i ? `Claude ${i + 1}` : 'Claude'), harness: 'claude', claudeDir: d, optIn: true }));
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
    const by = new Map(), daily = {};
    for (const r of rows) {
      tokens.input += r.tokens_input || 0;
      tokens.output += r.tokens_output || 0;
      tokens.reasoning += r.tokens_reasoning || 0;
      tokens.cacheRead += r.tokens_cache_read || 0;
      tokens.cacheWrite += r.tokens_cache_write || 0;
      cost += r.cost || 0;
      const act = Math.max(r.time_updated || 0, r.time_created || 0);
      if (act > last) last = act;
      if (act) addDaily(daily, act, { input: r.tokens_input || 0, output: r.tokens_output || 0, reasoning: r.tokens_reasoning || 0, cacheRead: r.tokens_cache_read || 0, cacheWrite: r.tokens_cache_write || 0 }, 1);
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
        byModel: [...by.values()].sort((a, b) => b.sessions - a.sessions), daily,
      },
    };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).split('\n')[0], columns: [] };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}

const clamp = (v, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, v));
const round2 = (v) => Math.round(v * 100) / 100;
const isoOrNull = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const utcDayStart = (value) => {
  const date = new Date(value);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};

export function normalizeWeekly(accounts, now = Date.now()) {
  const trailingStart = utcDayStart(now) - 6 * DAY_MS;
  const activity = accounts.map((account) => {
    const daily = account.usage?.daily ?? {};
    const recordedDays = Object.entries(daily)
      .filter(([, value]) => Number(value?.sessions || 0) > 0 || tokenSum(value) > 0)
      .map(([day]) => day)
      .sort();
    const trailing7dTokens = Object.entries(daily).reduce((sum, [day, value]) => {
      const time = Date.parse(`${day}T00:00:00Z`);
      return time >= trailingStart && time < trailingStart + 7 * DAY_MS ? sum + tokenSum(value) : sum;
    }, 0);
    return { account, daily, recordedDays, trailing7dTokens };
  });
  const shareDenominator = activity.reduce((sum, item) => item.account.normalizationUnavailable ? sum : sum + item.trailing7dTokens, 0);

  return activity.map(({ account, daily, recordedDays, trailing7dTokens }) => {
    const knownAllowance = account.tightest && typeof account.tightest.remainingPct === 'number';
    if (knownAllowance) {
      const pct = clamp(100 - account.tightest.remainingPct);
      return { ...account, normalizedWeekly: { mode: 'quota', pct, barPct: pct, basisLabel: 'quota', trailing7dTokens } };
    }

    if (account.normalizationUnavailable) {
      return { ...account, normalizedWeekly: { mode: 'unavailable', pct: null, barPct: 0, basisLabel: 'no snapshot', trailing7dTokens: 0 } };
    }

    if (account.credits && !account.usage) {
      return { ...account, normalizedWeekly: { mode: 'balance', pct: null, barPct: null, basisLabel: 'available balance', trailing7dTokens: 0 } };
    }

    const earliestMs = recordedDays.length ? Date.parse(`${recordedDays[0]}T00:00:00Z`) : null;
    const buckets = [];
    for (let end = trailingStart; earliestMs !== null && end > earliestMs; end -= 7 * DAY_MS) {
      const start = end - 7 * DAY_MS;
      let total = 0;
      for (const [day, value] of Object.entries(daily)) {
        const time = Date.parse(`${day}T00:00:00Z`);
        if (time >= start && time < end) total += tokenSum(value);
      }
      buckets.push(total);
    }
    const baselineTokens = buckets.length ? buckets.reduce((sum, value) => sum + value, 0) / buckets.length : 0;
    const baselinePct = baselineTokens > 0 ? trailing7dTokens / baselineTokens * 100 : null;
    const baselineMetadata = { baselineTokens, baselineWeeks: buckets.length, baselinePct };
    if (buckets.length >= 2 && baselinePct !== null && baselinePct <= 150) {
      return {
        ...account,
        normalizedWeekly: {
          mode: 'baseline', pct: baselinePct, barPct: clamp(baselinePct), basisLabel: 'vs own weekly avg',
          trailing7dTokens, ...baselineMetadata,
        },
      };
    }

    const pct = shareDenominator > 0 ? trailing7dTokens / shareDenominator * 100 : 0;
    const baselineSkipped = buckets.length < 2 ? 'fewer than 2 prior weeks' : 'baseline too small (>150%)';
    return {
      ...account,
      normalizedWeekly: {
        mode: 'share', pct, barPct: clamp(pct), basisLabel: '7d share', trailing7dTokens, shareDenominator,
        ...baselineMetadata, baselineSkipped,
      },
    };
  });
}

function normalizationSummary(accounts) {
  const labels = [];
  for (const mode of ['share', 'baseline', 'balance', 'quota']) {
    if (!accounts.some((account) => account.normalizedWeekly?.mode === mode)) continue;
    labels.push(mode === 'share' ? '7d share' : mode === 'baseline' ? 'own baseline' : mode === 'balance' ? 'available balance' : 'known quota');
  }
  const allowance = accounts.some((account) => account.tightest && typeof account.tightest.remainingPct === 'number')
    ? 'known allowance used where available'
    : 'allowance unavailable for all listed accounts';
  return `Normalized weekly usage (${labels.join(' / ') || 'no accounts'}) · ${allowance}`;
}

function parseResetAt(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return isoOrNull(v < 1e12 ? v * 1000 : v);
  if (typeof v === 'string' && v) {
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00Z` : v;
    return isoOrNull(Date.parse(iso));
  }
  return null;
}

function observedWindow(ref, usedPct, resetAt, observedAt, now, stale, extra = {}) {
  return {
    windowRef: ref, remainingPct: round2(clamp(100 - usedPct)), resetAt, provenance: 'observed',
    observedAt, freshness: freshnessOf(observedAt, now, stale), ...extra,
  };
}

function codexSignals(rlEntry, now, stale) {
  const out = { windows: [], credits: null, plan: null };
  if (!rlEntry) return out;
  const { rl, timestamp } = rlEntry;
  if (typeof rl.plan_type === 'string') out.plan = rl.plan_type;
  for (const ref of ['primary', 'secondary']) {
    const w = rl[ref];
    if (!w || typeof w !== 'object' || typeof w.used_percent !== 'number') continue;
    out.windows.push(observedWindow(ref, w.used_percent, parseResetAt(w.resets_at), timestamp, now, stale,
      typeof w.window_minutes === 'number' ? { windowMinutes: w.window_minutes } : {}));
  }
  const c = rl.credits;
  if (c && typeof c === 'object') {
    const bal = c.balance === null || c.balance === undefined || c.balance === '' ? NaN : Number(c.balance);
    const unlimited = c.unlimited === true;
    if (unlimited || Number.isFinite(bal)) {
      out.credits = {
        balance: Number.isFinite(bal) ? round2(bal) : null, unlimited, hasCredits: c.has_credits === true,
        display: unlimited ? 'Unlimited' : `${bal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} credits`,
        provenance: 'observed', observedAt: timestamp, freshness: freshnessOf(timestamp, now, stale),
      };
    }
  }
  return out;
}

export const COPILOT_URL = 'https://api.github.com/copilot_internal/user';
const COPILOT_TTL_MS = 60000, COPILOT_FAIL_TTL_MS = 10000;
const defaultCopilotCache = new Map();

export function parseCopilotQuota(json, now, stale) {
  const snaps = json?.quota_snapshots;
  if (!snaps || typeof snaps !== 'object') return null;
  const resetAt = parseResetAt(json.quota_reset_date_utc ?? json.quota_reset_date);
  const fetchedAt = new Date(now).toISOString();
  const windows = [], notes = [];
  for (const [name, s] of Object.entries(snaps)) {
    if (!s || typeof s !== 'object') continue;
    if (s.unlimited === true) { notes.push(`Copilot ${name}: unlimited`); continue; }
    if (s.has_quota === false) { notes.push(`Copilot ${name}: no quota`); continue; }
    let pct = typeof s.percent_remaining === 'number' ? s.percent_remaining : null;
    if (pct === null && typeof s.remaining === 'number' && typeof s.entitlement === 'number' && s.entitlement > 0) pct = (s.remaining / s.entitlement) * 100;
    if (pct === null || !Number.isFinite(pct)) continue;
    const at = typeof s.timestamp_utc === 'string' && !Number.isNaN(Date.parse(s.timestamp_utc)) ? new Date(Date.parse(s.timestamp_utc)).toISOString() : fetchedAt;
    const extra = {};
    if (typeof s.entitlement === 'number') extra.entitlement = s.entitlement;
    if (typeof s.remaining === 'number') extra.remaining = s.remaining;
    windows.push(observedWindow(name, 100 - clamp(pct), resetAt, at, now, stale, extra));
  }
  return { windows, notes };
}

export async function fetchCopilotQuota(entry, { now, staleAfterMin, fetcher, env, cache }) {
  const cfg = entry.copilotQuota;
  if (entry.optIn !== true || !cfg || typeof cfg !== 'object') return null;
  const name = cfg.tokenEnvVar;
  if (typeof name !== 'string' || !name) return { windows: [], notes: ['Copilot quota not fetched: tokenEnvVar not configured'] };
  const token = env[name];
  if (!token) return { windows: [], notes: [`Copilot quota not fetched: token env var not set (${name})`] };
  const hit = cache.get(entry.id);
  if (hit && now - hit.at < hit.ttl) return hit.result;
  let result, ttl = COPILOT_TTL_MS;
  try {
    const res = await fetcher(COPILOT_URL, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'User-Agent': 'credit-hud' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res?.ok) throw new Error(`HTTP ${Number(res?.status) || 'error'}`);
    const parsed = parseCopilotQuota(await res.json(), now, staleAfterMin);
    if (!parsed) throw new Error('unexpected response');
    result = parsed;
  } catch (err) {
    const m = /^(HTTP \d+|HTTP error|unexpected response)$/.test(err?.message) ? err.message : 'request failed';
    result = { windows: [], notes: [`Copilot quota fetch failed: ${m}`] };
    ttl = COPILOT_FAIL_TTL_MS;
  }
  cache.set(entry.id, { at: now, ttl, result });
  return result;
}

export function buildWeekly(daily, windows, now) {
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const date = utcDate(now - i * DAY_MS);
    const d = daily?.[date];
    const classes = {};
    for (const k of CLASSES) classes[k] = d?.[k] || 0;
    days.push({ date, tokens: tokenSum(classes), sessions: d?.sessions || 0, classes });
  }
  const peakTokens = Math.max(0, ...days.map((d) => d.tokens));
  const totalTokens = days.reduce((s, d) => s + d.tokens, 0);
  const base = { timezone: 'UTC', days, peakTokens, totalTokens, note: peakTokens === 0 ? 'no usage in last 7 days' : null };
  const q = tightestKnown(windows.filter((w) => w.provenance === 'observed' || w.provenance === 'declared'));
  if (!q) return { ...base, mode: 'relative', label: '7d relative (scaled to own peak)', quota: null };
  const usedPct = round2(100 - q.remainingPct);
  let pacing = null;
  const resetMs = Date.parse(q.resetAt);
  if (typeof q.windowMinutes === 'number' && q.windowMinutes > 0 && !Number.isNaN(resetMs)) {
    const elapsedPct = round2(clamp((1 - (resetMs - now) / (q.windowMinutes * 60000)) * 100));
    pacing = { elapsedPct, usedPct, text: `used ${usedPct}% vs ${elapsedPct}% of window elapsed` };
  }
  const quota = { windowRef: q.windowRef, provenance: q.provenance, remainingPct: q.remainingPct, usedPct, resetAt: q.resetAt ?? null, freshness: q.freshness, pacing };
  return { ...base, mode: 'quota', quota, label: `Quota window: ${q.remainingPct}% remaining · ${pacing ? `weekly pacing ${pacing.text}` : 'weekly pacing unknown (window length or reset not known)'}` };
}

export function buildRow(entry, now = Date.now(), staleAfterMin = DEFAULT_STALE_AFTER_MIN, queryLog = [], copilot = null) {
  const observedAt = new Date(now).toISOString();
  const harness = entry.harness || 'opencode';
  const row = {
    id: entry.id, label: entry.label || entry.id, harness,
    status: 'ok', error: null, observedAt, usageProvenance: 'observed', usage: null,
    plan: null, credits: null, notes: [...(copilot?.notes ?? [])],
  };
  let res = null, rl = null;
  if (harness === 'opencode' && entry.dbPath) res = readOpenCodeUsage(entry.dbPath, now, queryLog);
  else if (harness === 'codex' && entry.codexDir) { res = readCodexUsage(entry.codexDir, now); rl = codexSignals(res.rateLimits, now, staleAfterMin); }
  else if (harness === 'claude' && entry.claudeDir) res = readClaudeUsage(entry.claudeDir, now);
  else if (SNAPSHOT_HARNESSES.has(harness)) res = readSnapshot(entry.snapshotPath, now, staleAfterMin);
  const observed = [...(rl?.windows ?? []), ...(res?.windows ?? []), ...(copilot?.windows ?? [])];
  const declared = Array.isArray(entry.declared?.windows) && entry.declared.windows.length ? buildWindows(entry.declared, now, staleAfterMin) : [];
  const windows = [...observed, ...declared];
  if (!windows.length) windows.push(...buildWindows(null, now, staleAfterMin));
  row.windows = windows;
  row.tightest = tightestKnown(windows);
  row.unknownWindows = windows.filter((w) => w.remainingPct === null).map((w) => w.windowRef);
  if (rl) { row.plan = rl.plan; row.credits = rl.credits; }
  if (res?.ok && SNAPSHOT_HARNESSES.has(harness)) {
    row.plan = res.plan;
    row.credits = res.credits;
    row.spendStatus = res.spendStatus;
    row.spendReason = res.spendReason;
    row.observedAt = res.observedAt ?? observedAt;
  }
  if (res?.ok) row.usage = res.usage;
  else if (res) { row.status = 'unavailable'; row.error = res.error; row.usageProvenance = 'unknown'; }
  else if (!observed.length) { row.status = 'unavailable'; row.error = 'no supported data source configured'; }
  else row.usageProvenance = 'unknown';
  row.normalizationUnavailable = SNAPSHOT_HARNESSES.has(harness) && row.status === 'unavailable';
  row.weekly = buildWeekly(row.usage?.daily, windows, now);
  return row;
}

export function recommend(rows, now = Date.now()) {
  if (!rows.length) return 'No recommendation — no accounts are opted in.';
  const cands = rows
    .map((r) => ({ r, w: tightestKnown(r.windows.filter((w) => w.freshness === 'fresh')) }))
    .filter((c) => c.w && (['declared', 'measured', 'observed'].includes(c.w.provenance)));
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

function finishHud(accounts, now, staleAfterMin) {
  const normalized = normalizeWeekly(accounts, now);
  return {
    generatedAt: new Date(now).toISOString(), accounts: normalized, recommendation: recommend(normalized, now),
    normalizationSummary: normalizationSummary(normalized), staleAfterMin,
  };
}

export function buildHud(entries, { now = Date.now(), staleAfterMin = DEFAULT_STALE_AFTER_MIN, queryLog = [] } = {}) {
  return finishHud(entries.map((e) => buildRow(e, now, staleAfterMin, queryLog)), now, staleAfterMin);
}

export async function buildHudAsync(entries, { now = Date.now(), staleAfterMin = DEFAULT_STALE_AFTER_MIN, queryLog = [], fetcher = globalThis.fetch, env = process.env, cache = defaultCopilotCache } = {}) {
  const accounts = [];
  for (const e of entries) {
    const cp = await fetchCopilotQuota(e, { now, staleAfterMin, fetcher, env, cache });
    accounts.push(buildRow(e, now, staleAfterMin, queryLog, cp));
  }
  return finishHud(accounts, now, staleAfterMin);
}

export function checkSignals(entries, now = Date.now(), env = process.env) {
  return entries.map((e) => {
    const harness = e.harness || 'opencode';
    const out = { id: e.id, label: e.label || e.id, harness, readable: false, sessionTable: false, usageColumns: [], allowanceColumns: [], allowance: 'unavailable', sessionCount: null, lastActivityAt: null, filesFound: null, rateLimitSignals: null, error: null };
    if (e.copilotQuota && typeof e.copilotQuota === 'object') {
      const n = e.copilotQuota.tokenEnvVar;
      out.copilotQuota = { configured: typeof n === 'string' && n.length > 0, envVarSet: typeof n === 'string' && n.length > 0 && !!env[n] };
    }
    if (SNAPSHOT_HARNESSES.has(harness)) {
      const res = readSnapshot(e.snapshotPath, now, DEFAULT_STALE_AFTER_MIN);
      out.readable = res.ok;
      out.allowance = res.ok && res.windows.length ? 'snapshot window' : 'unavailable';
      out.rateLimitSignals = res.ok ? { credits: !!res.credits, windows: res.windows.length } : null;
      out.lastActivityAt = res.ok ? res.observedAt : null;
      out.error = res.ok ? null : res.error;
      return out;
    }
    if (harness === 'codex' || harness === 'claude') {
      const dir = harness === 'codex' ? e.codexDir : e.claudeDir;
      if (!dir) { out.error = 'no directory configured'; return out; }
      const res = harness === 'codex' ? readCodexUsage(dir, now) : readClaudeUsage(dir, now);
      out.readable = res.ok;
      if (!res.ok) { out.error = res.error; return out; }
      out.filesFound = res.files; out.sessionCount = res.usage.sessions; out.lastActivityAt = res.usage.lastActivityAt;
      if (harness === 'codex') {
        const sig = codexSignals(res.rateLimits, now, DEFAULT_STALE_AFTER_MIN);
        out.rateLimitSignals = { credits: !!sig.credits, windows: sig.windows.length };
        out.allowance = sig.windows.length ? 'observed windows' : sig.credits ? 'credit balance only (no ceiling)' : 'unavailable';
      }
      return out;
    }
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
