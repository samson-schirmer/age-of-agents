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
    '#050814',
    'radial-gradient(620px 320px at 14% 12%,rgba(56,189,248,0.42),transparent 68%)',
    'radial-gradient(540px 300px at 52% 8%,rgba(16,185,129,0.34),transparent 66%)',
    'radial-gradient(580px 340px at 86% 16%,rgba(139,92,246,0.38),transparent 68%)',
    'radial-gradient(460px 260px at 34% 28%,rgba(244,114,182,0.20),transparent 65%)',
    'backdrop-filter:blur(22px) saturate(210%) brightness(1.12)',
    'border-radius:26px',
    'background:rgba(12,16,28,0.34)',
    'backdrop-filter:blur(28px) saturate(200%)',
    'font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif',
    'border-radius:10px 10px 6px 6px',
    'linear-gradient(180deg,rgba(125,211,252,0.92),rgba(59,130,246,0.75))',
    'border:1.5px dashed rgba(125,211,252,0.72);border-top:none',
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
  assert.match(PAGE, /\.hud-header\{height:44px/);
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
  assert.match(PAGE, /\.drawer\{[^}]*padding:14px(?:;|\s)/);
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

test('refraction filter is defined exactly and referenced only by glass after layers', () => {
  assert.match(PAGE, /<filter id="liquid-lens">/);
  assert.match(PAGE, /<feTurbulence[^>]*baseFrequency="0\.012"[^>]*numOctaves="2"/);
  assert.match(PAGE, /<feDisplacementMap[^>]*scale="6"/);
  const references = PAGE.match(/filter:url\(#liquid-lens\)/g) || [];
  assert.equal(references.length, 1);
  assert.match(PAGE, /\.hud::after,\.drawer::after\{[^}]*filter:url\(#liquid-lens\)/);
  assert.doesNotMatch(PAGE, /(?:\.hud|\.drawer)(?!::after)\{[^}]*filter:url\(#liquid-lens\)/);
});

test('Clear and Tinted form a persisted keyboard radiogroup', () => {
  assert.match(PAGE, /role="radiogroup" aria-label="Glass style"/);
  assert.match(PAGE, /role="radio" aria-checked="true" data-glass-mode="clear">Clear</);
  assert.match(PAGE, /role="radio" aria-checked="false" data-glass-mode="tinted">Tinted</);
  assert.match(PAGE, /localStorage\.getItem\('credit-hud-glass'\)/);
  assert.match(PAGE, /localStorage\.setItem\('credit-hud-glass',selected\)/);
  assert.match(PAGE, /try\{initialGlass=localStorage\.getItem/);
  assert.match(PAGE, /if\(persist\)try\{localStorage\.setItem/);
  assert.match(PAGE, /document\.documentElement\.dataset\.glass=selected/);
  assert.match(PAGE, /glassOptions\.forEach[\s\S]*?event\.key!=='ArrowLeft'&&event\.key!=='ArrowRight'/);
});

test('compact header controls retain 44px hit areas and quota fills share the capsule gloss', () => {
  assert.match(PAGE, /\.glass-option\{[^}]*height:44px/);
  assert.match(PAGE, /\.legend-button\{[^}]*width:44px;height:44px/);
  assert.match(PAGE, /\.unused-toggle\{[^}]*min-height:44px/);
  assert.match(PAGE, /\.glass-toggle\{[^}]*height:24px/);
  assert.match(PAGE, /\.bar-fill\.quota\.amber\{[^}]*inset 1px 1px 0 rgba\(255,255,255,0\.55\),inset -1px -1px 2px rgba\(0,0,0,0\.22\)/);
  assert.match(PAGE, /\.bar-fill\.quota\.coral\{[^}]*inset 1px 1px 0 rgba\(255,255,255,0\.55\),inset -1px -1px 2px rgba\(0,0,0,0\.22\)/);
});

test('glass surfaces have masked rims and accessibility fallbacks', () => {
  assert.match(PAGE, /\.hud::before,\.drawer::before\{[^}]*padding:1\.25px/);
  assert.match(PAGE, /-webkit-mask-composite:xor/);
  assert.match(PAGE, /mask-composite:exclude/);
  assert.match(PAGE, /pointer-events:none/);
  assert.match(PAGE, /@media\(prefers-reduced-transparency:reduce\)/);
  assert.match(PAGE, /html\[data-glass="tinted"\] \.hud\{background:#121724;border:1px solid #2A3448/);
  assert.match(PAGE, /html\[data-glass="tinted"\] \.drawer\{background:#0E1320;border:1px solid #2A3448/);
  assert.match(PAGE, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(PAGE, /\.selection-pill,\.drawer-shell,\.drawer,\.glass-thumb\{transition:none\}/);
});

test('one shared selection pill follows the active cell in both axes', () => {
  assert.match(PAGE, /class="selection-pill" id="selection-pill" aria-hidden="true"/);
  assert.match(PAGE, /\.selection-pill\{[^}]*pointer-events:none/);
  assert.match(PAGE, /transition:transform 340ms cubic-bezier\(0\.22,1\.28,0\.36,1\)/);
  assert.match(PAGE, /selectionPill\.style\.transform='translate3d\('\+active\.offsetLeft\+'px,'\+active\.offsetTop\+'px,0\)'/);
  assert.match(PAGE, /requestAnimationFrame\(positionSelectionPill\)/);
  assert.match(PAGE, /window\.addEventListener\('resize'/);
});

test('drawer uses a detached grid-row animation and is inert while closed', () => {
  assert.match(PAGE, /\.drawer-shell\{[^}]*grid-template-rows:0fr/);
  assert.match(PAGE, /\.drawer-shell\.open\{grid-template-rows:1fr;margin-top:10px/);
  assert.match(PAGE, /\.drawer\{[^}]*transform:translateY\(-6px\)/);
  assert.match(PAGE, /\.drawer-shell\.open \.drawer\{transform:translateY\(0\)\}/);
  assert.match(PAGE, /drawerShell\.inert=true/);
  assert.match(PAGE, /drawerShell\.inert=false/);
  assert.doesNotMatch(PAGE, /\.drawer\.open\{display:block\}/);
});

test('page never assigns HTML strings into the DOM', () => {
  assert.doesNotMatch(PAGE, /\.innerHTML\s*=/);
  assert.doesNotMatch(PAGE, /insertAdjacentHTML/);
});
