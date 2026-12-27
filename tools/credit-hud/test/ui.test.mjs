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

test('page contains the Liquid Glass normalized chart, axis, and interactions', () => {
  assert.match(PAGE, /aria-label="Normalized weekly usage by harness"/);
  assert.match(PAGE, />100%<.*>50%<.*>0%</s);
  assert.match(PAGE, /class="plot" id="account-strip"/);
  assert.match(PAGE, /make\('span','bar-plot'\)/);
  assert.match(PAGE, /normalized\.mode==='quota'/);
  assert.match(PAGE, /normalized\.mode==='balance'/);
  assert.match(PAGE, /bar-balance/);
  assert.match(PAGE, /normalized\.pct<60\?'emerald':normalized\.pct<=85\?'amber':'coral'/);
  assert.match(PAGE, /aria-expanded/);
  assert.match(PAGE, /id="account-drawer"/);
  assert.match(PAGE, /event\.key==='Escape'/);
  assert.match(PAGE, /ArrowLeft/);
  assert.match(PAGE, /ArrowRight/);
  assert.match(PAGE, /document\.addEventListener\('pointerdown'/);
  assert.match(PAGE, /Y-axis: % of weekly quota when known, otherwise normalized against each harness's historical weekly baseline or 7-day share across silos/);
  for (const token of [
    '#070A12',
    'radial-gradient(580px circle at 16% 0%, rgba(56,189,248,0.16), transparent 60%)',
    'radial-gradient(520px circle at 56% 6%, rgba(52,211,153,0.13), transparent 58%)',
    'radial-gradient(480px circle at 88% 4%, rgba(99,102,241,0.14), transparent 55%)',
    'backdrop-filter:blur(28px) saturate(180%)',
    'border-radius:20px',
    'background:rgba(14, 18, 29, 0.74)',
    'backdrop-filter:blur(32px) saturate(180%)',
    'font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif',
    'border-radius:8px 8px 4px 4px',
    'linear-gradient(180deg, rgba(96,165,250,0.92), rgba(59,130,246,0.78))',
    'border:1.5px dashed rgba(96,165,250,0.65);border-top:none',
    'repeat(4,minmax(0,1fr))',
  ]) {
    assert.ok(PAGE.includes(token), `missing design token ${token}`);
  }
  assert.doesNotMatch(PAGE, /\.innerHTML\s*=/);
});

test('page contains no daily chart markup or UTC day labels', () => {
  assert.doesNotMatch(PAGE, /expanded-chart|day-column|day-plot|day-bar|day-label/);
  assert.doesNotMatch(PAGE, /Daily token usage|seven UTC days|own 7d peak|date\.slice/);
});

test('HUD uses a dedicated micro-row, label band, and 2x4 layout at 800px', () => {
  assert.match(PAGE, /\.hud-header\{height:22px/);
  assert.match(PAGE, /\.bar-plot\{[^}]*height:64px/);
  assert.match(PAGE, /\.label-band\{[^}]*height:34px;[^}]*margin-top:8px/);
  assert.match(PAGE, /\.status-rail\{min-height:34px/);
  assert.match(PAGE, /\.plot\{[^}]*display:grid;grid-template-columns:repeat\(8,minmax\(0,1fr\)\)/);
  assert.match(PAGE, /@media\(max-width:800px\)/);
  assert.match(PAGE, /\.plot\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\);row-gap:7px\}/);
  assert.match(PAGE, /\.y-axis\.second\{display:block/);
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

test('drawer renders four glass metadata wells and the model table', () => {
  assert.match(PAGE, /grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(PAGE, /Allowance \/ Plan/);
  assert.match(PAGE, /Reading age/);
  assert.match(PAGE, /Reset countdown/);
  assert.match(PAGE, /7d sessions & tokens \/ cost/);
  assert.match(PAGE, /\['Model','Input','Cached','Output','Reasoning','Total'\]/);
  assert.match(PAGE, /chip-row/);
  assert.match(PAGE, /no token data/);
  assert.match(PAGE, /Spend reporting unavailable on this plan/);
  assert.match(PAGE, /\.meta-item\{[^}]*background:rgba\(255,255,255,0\.04\)/);
  assert.match(PAGE, /\.chip\{[^}]*white-space:nowrap/);
  assert.match(PAGE, /basis-caption/);
  assert.match(PAGE, /padding:14px 14px 14px/);
  assert.match(PAGE, /\.drawer\.scrollable\{mask-image:linear-gradient/);
  assert.match(PAGE, /drawer\.scrollHeight>drawer\.clientHeight/);
});

test('allowance pills use short labels without truncating their accessible detail', () => {
  assert.match(PAGE, /const stateChipLabel=summary\.state==='usage'\?'Usage only':summary\.state==='observed'\?'Observed':summary\.state==='stale'\?'Stale':'Fog'/);
  assert.match(PAGE, /provenanceChipLabel=provenance\.charAt\(0\)\.toUpperCase\(\)\+provenance\.slice\(1\)/);
  assert.match(PAGE, /chip\(stateChipLabel/);
  assert.match(PAGE, /element\.title=label/);
  assert.match(PAGE, /\.chip\{[^}]*flex:0 0 auto/);
  assert.doesNotMatch(PAGE, /\.chip\{[^}]*text-overflow:ellipsis/);
});

test('zero-token models collapse behind an accessible persistent toggle', () => {
  assert.match(PAGE, /const expandedUnusedModels=new Set\(\)/);
  assert.match(PAGE, /models\.filter\(\(model\)=>tokenTotal\(model\.tokens\)>0\)/);
  assert.match(PAGE, /models\.filter\(\(model\)=>tokenTotal\(model\.tokens\)===0\)/);
  assert.match(PAGE, /\(expanded\?'Hide ':'Show '\)\+unusedModels\.length\+' unused models'/);
  assert.match(PAGE, /toggle\.setAttribute\('aria-expanded',String\(expanded\)\)/);
  assert.match(PAGE, /expandedUnusedModels\.add\(account\.id\)/);
  assert.match(PAGE, /if\(expanded\)for\(const model of unusedModels\)/);
});
