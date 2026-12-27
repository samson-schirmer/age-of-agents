import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGE, describeAccount, gaugeKind } from '../ui.mjs';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const days = Array.from({ length: 7 }, (_, index) => ({
  date: `2026-12-${20 + index}`,
  tokens: index * 1000,
  sessions: index ? 1 : 0,
  classes: {},
}));

function account(overrides = {}) {
  return {
    id: 'a',
    label: 'Account A',
    status: 'ok',
    tightest: null,
    credits: null,
    usage: { lastActivityAt: '2026-12-18T12:00:00Z' },
    weekly: { mode: 'relative', peakTokens: 6000, days },
    ...overrides,
  };
}

test('page contains vertical gauge hooks, interaction handlers, legend, and tokens', () => {
  assert.match(PAGE, /class="account-strip"/);
  assert.match(PAGE, /'account-cell gauge-'/);
  assert.match(PAGE, /vertical-gauge/);
  assert.match(PAGE, /gauge-tank/);
  assert.match(PAGE, /gauge-fill/);
  assert.match(PAGE, /vertical-gauge\.credits/);
  assert.match(PAGE, /border-top-style:dashed/);
  assert.match(PAGE, /background:var\(--blue\)/);
  assert.match(PAGE, /vertical-gauge\.fog/);
  assert.match(PAGE, /repeating-linear-gradient\(-45deg,#1E293B 0 4px,#141B29 4px 8px\)/);
  assert.match(PAGE, /aria-expanded/);
  assert.match(PAGE, /id="account-drawer"/);
  assert.match(PAGE, /event\.key==='Escape'/);
  assert.match(PAGE, /ArrowLeft/);
  assert.match(PAGE, /ArrowRight/);
  assert.match(PAGE, /document\.addEventListener\('pointerdown'/);
  assert.match(PAGE, /Vertical bars: % left only when an allowance is known/);
  assert.match(PAGE, /credits bars have no ceiling/);
  assert.match(PAGE, /hatched = Fog \(allowance unavailable\)/);
  assert.match(PAGE, /7d bars in details scale to own peak/);
  for (const token of ['#0B0F17', '#111724', '#161E2E', '#1A2438', '#0F1522', '#222B3B']) {
    assert.ok(PAGE.includes(token), `missing design token ${token}`);
  }
  assert.doesNotMatch(PAGE, /\.innerHTML\s*=/);
});

test('main band renders compact vertical silo columns with non-wrapping labels', () => {
  assert.match(PAGE, /flex:0 1 132px/);
  assert.match(PAGE, /flex-direction:column/);
  assert.match(PAGE, /\.account-name,\.gauge-value\{[^}]*white-space:nowrap/);
  assert.match(PAGE, /summary\.kind==='fog'\?summary\.glyph\+' '\+summary\.bottom/);
  assert.match(PAGE, /summary\.kind==='credits'&&summary\.detail\?summary\.value\+' · '\+summary\.glyph\+' '\+summary\.detail/);
});

test('usage-only summary is explicitly Fog and never shows a percentage', () => {
  const summary = describeAccount(account(), NOW);
  assert.match(summary.bottom, /^Fog ·/);
  assert.doesNotMatch(summary.bottom, /%/);
  assert.equal(summary.kind, 'fog');
  assert.equal(summary.value, 'Fog');
});

test('credits-only summary shows credits without inventing allowance', () => {
  const summary = describeAccount(account({
    credits: { balance: 9117.17, unlimited: false, observedAt: '2026-12-25T22:00:00Z', freshness: 'fresh' },
  }), NOW);
  assert.match(summary.bottom, /9,117 cr · 14h ago/);
  assert.doesNotMatch(summary.bottom, /%/);
  assert.equal(summary.kind, 'credits');
  assert.equal(summary.value, '9,117 cr');
});

test('known allowance summary shows remaining percentage and reset', () => {
  const summary = describeAccount(account({
    tightest: { remainingPct: 68, resetAt: '2026-12-26T16:00:00Z', observedAt: '2026-12-26T11:55:00Z', freshness: 'fresh', provenance: 'observed' },
    weekly: { mode: 'quota', peakTokens: 6000, days },
  }), NOW);
  assert.equal(summary.bottom, '68% left · 4h');
  assert.equal(summary.kind, 'quota');
  assert.equal(summary.glyph, '●');
});

test('gauge kind never treats credits or unavailable allowance as quota', () => {
  assert.equal(gaugeKind(account({ tightest: { remainingPct: 20 } })), 'quota');
  assert.equal(gaugeKind(account({ credits: { balance: 9117 } })), 'credits');
  assert.equal(gaugeKind(account()), 'fog');
  assert.equal(gaugeKind(account({ status: 'unavailable', credits: { balance: 9117 } })), 'fog');
  assert.equal(gaugeKind(account({ status: 'unavailable', tightest: { remainingPct: 20 } })), 'fog');
});

test('idle summary reports days since last activity', () => {
  const summary = describeAccount(account({
    weekly: { mode: 'relative', peakTokens: 0, days: days.map((day) => ({ ...day, tokens: 0 })) },
  }), NOW);
  assert.equal(summary.bottom, 'Fog · idle 8d');
});

test('unread account summary reports Fog without a percentage', () => {
  const summary = describeAccount(account({ status: 'unavailable', error: 'unreadable' }), NOW);
  assert.equal(summary.bottom, 'Fog · unread');
  assert.doesNotMatch(summary.bottom, /%/);
});
