import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGE, describeAccount } from '../ui.mjs';

const NOW = Date.parse('2026-12-26T12:00:00Z');

function account(overrides = {}) {
  return {
    id: 'a', label: 'Account A', harness: 'claude', status: 'ok', tightest: null, credits: null,
    usage: { lastActivityAt: '2026-12-18T12:00:00Z' },
    normalizedWeekly: { mode: 'share', pct: 0, barPct: 0, basisLabel: '7d share', trailing7dTokens: 0, shareDenominator: 0 },
    ...overrides,
  };
}

test('page contains the compact normalized chart, axis, interactions, and visual tokens', () => {
  assert.match(PAGE, /aria-label="Normalized weekly usage by harness"/);
  assert.match(PAGE, />100%<.*>50%<.*>0%</s);
  assert.match(PAGE, /class="plot" id="account-strip"/);
  assert.match(PAGE, /make\('span','bar-plot'\)/);
  assert.match(PAGE, /normalized\.mode==='quota'/);
  assert.match(PAGE, /normalized\.mode==='balance'/);
  assert.match(PAGE, /bar-balance/);
  assert.match(PAGE, /normalized\.pct<60\?'#34D399':normalized\.pct<=85\?'#F59E0B':'#F87171'/);
  assert.match(PAGE, /:'#60A5FA'/);
  assert.match(PAGE, /aria-expanded/);
  assert.match(PAGE, /id="account-drawer"/);
  assert.match(PAGE, /event\.key==='Escape'/);
  assert.match(PAGE, /ArrowLeft/);
  assert.match(PAGE, /ArrowRight/);
  assert.match(PAGE, /document\.addEventListener\('pointerdown'/);
  assert.match(PAGE, /Y-axis: % of weekly quota when known, otherwise normalized against each harness's historical weekly baseline or 7-day share across silos/);
  for (const token of ['#0B0F17', '#111724', '#161E2E', '#1A2438', '#0F1522', '#222B3B', '#F1F5F9', '#94A3B8', '#7C8CA3']) {
    assert.ok(PAGE.includes(token), `missing design token ${token}`);
  }
  assert.doesNotMatch(PAGE, /\.innerHTML\s*=/);
});

test('page contains no daily chart markup or UTC day labels', () => {
  assert.doesNotMatch(PAGE, /expanded-chart|day-column|day-plot|day-bar|day-label/);
  assert.doesNotMatch(PAGE, /Daily token usage|seven UTC days|own 7d peak|date\.slice/);
});

test('collapsed HUD CSS is 138px and keeps columns in one row at 800px', () => {
  assert.match(PAGE, /\.hud-header\{height:20px/);
  assert.match(PAGE, /\.chart-shell\{height:94px/);
  assert.match(PAGE, /\.status-rail\{height:24px/);
  assert.match(PAGE, /\.plot\{[^}]*display:flex/);
  assert.doesNotMatch(PAGE, /\.plot\{[^}]*flex-wrap:wrap/);
  assert.match(PAGE, /@media\(max-width:800px\)/);
});

test('usage-only zero-activity account is 0% with idle context', () => {
  const summary = describeAccount(account(), NOW);
  assert.equal(summary.normalized.pct, 0);
  assert.equal(summary.context, 'idle 8d');
  assert.equal(summary.glyph, '◌');
  assert.match(summary.stateLabel, /Usage only/);
});

test('Codex credit balance is raw context and not a quota basis', () => {
  const summary = describeAccount(account({
    harness: 'codex',
    credits: { balance: 9117.17, unlimited: false, observedAt: '2026-12-26T11:30:00Z' },
    normalizedWeekly: { mode: 'share', pct: 25, barPct: 25, basisLabel: '7d share', trailing7dTokens: 100 },
  }), NOW);
  assert.equal(summary.context, '9,117 cr');
  assert.equal(summary.normalized.mode, 'share');
  assert.equal(summary.glyph, '●');
});

test('snapshot credit balance is raw context without a harness special case', () => {
  const summary = describeAccount(account({
    harness: 'snapshot',
    credits: { balance: 1234, unlimited: false, observedAt: '2026-12-26T11:30:00Z' },
    normalizedWeekly: { mode: 'share', pct: 25, barPct: 25, basisLabel: '7d share', trailing7dTokens: 0 },
  }), NOW);
  assert.equal(summary.context, '1,234 cr');
  assert.equal(summary.normalized.mode, 'share');
});

test('USD balance mode shows currency label and available context', () => {
  const summary = describeAccount(account({
    harness: 'flora', usage: null,
    credits: { balance: 19.14, currency: 'USD', observedAt: '2026-12-26T11:30:00Z' },
    normalizedWeekly: { mode: 'balance', pct: null, barPct: null, basisLabel: 'available balance', trailing7dTokens: 0 },
  }), NOW);
  assert.equal(summary.topLabel, '$19.14');
  assert.equal(summary.context, 'available');
  assert.equal(summary.normalized.mode, 'balance');
});

test('quota account without token data shows plan context and one-decimal percentage', () => {
  const summary = describeAccount(account({
    plan: 'Cursor Pro', usage: null,
    tightest: { remainingPct: 47.5, observedAt: '2026-12-26T11:30:00Z' },
    normalizedWeekly: { mode: 'quota', pct: 52.5, barPct: 52.5, basisLabel: 'quota', trailing7dTokens: 0 },
  }), NOW);
  assert.equal(summary.context, 'Cursor Pro');
  assert.equal(summary.topLabel, '52.5%');
});

test('token context, stale state, and unread state are explicit', () => {
  const tokenSummary = describeAccount(account({
    normalizedWeekly: { mode: 'baseline', pct: 118, barPct: 100, basisLabel: 'vs own weekly avg', trailing7dTokens: 10100000 },
    tightest: { remainingPct: 20, observedAt: '2026-12-26T09:00:00Z' },
  }), NOW);
  assert.equal(tokenSummary.context, '10.1M tok');
  assert.equal(tokenSummary.glyph, '◐');
  const unread = describeAccount(account({ status: 'unavailable' }), NOW);
  assert.equal(unread.context, 'unread');
  assert.equal(unread.normalized.pct, 0);
});

test('unavailable snapshot is Fog with no snapshot context, never 0%', () => {
  const summary = describeAccount(account({
    harness: 'snapshot', status: 'unavailable', normalizationUnavailable: true,
    normalizedWeekly: { mode: 'unavailable', pct: null, barPct: 0, basisLabel: 'no snapshot', trailing7dTokens: 0 },
  }), NOW);
  assert.equal(summary.normalized.pct, null);
  assert.equal(summary.state, 'fog');
  assert.match(summary.stateLabel, /Fog/);
  assert.equal(summary.context, 'no snapshot');
  assert.equal(summary.topLabel, 'Fog');
  assert.match(PAGE, /bar-floor'\+\(fog\?' fog':''\)/);
});

test('drawer directly renders four metadata cells and the model table', () => {
  assert.match(PAGE, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(PAGE, /Allowance \/ Plan/);
  assert.match(PAGE, /Reading age/);
  assert.match(PAGE, /Reset countdown/);
  assert.match(PAGE, /7d sessions & tokens \/ cost/);
  assert.match(PAGE, /\['Model','Input','Cached','Output','Reasoning','Total'\]/);
  assert.match(PAGE, /chip-row/);
  assert.match(PAGE, /no token data/);
  assert.match(PAGE, /Spend reporting unavailable on this plan/);
  assert.doesNotMatch(PAGE, /toggle.*model|nested/i);
});
