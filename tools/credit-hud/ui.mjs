export function describeAccount(account, now = Date.now()) {
  const normalized = account?.normalizedWeekly ?? { mode: 'share', pct: 0, barPct: 0, basisLabel: '7d share', trailing7dTokens: 0 };
  const source = account?.tightest ?? account?.credits ?? null;
  const sourceTime = source?.observedAt;
  const sourceAge = sourceTime ? now - Date.parse(sourceTime) : NaN;
  let state = 'usage';
  let glyph = '◌';
  let stateLabel = 'Usage only; allowance unavailable';
  if (account?.status === 'unavailable') {
    state = account?.normalizationUnavailable ? 'fog' : 'usage';
    stateLabel = account?.normalizationUnavailable ? 'Fog; no local snapshot' : 'Usage unavailable';
  } else if (source && Number.isFinite(sourceAge) && sourceAge > 3600000) {
    state = 'stale';
    glyph = '◐';
    stateLabel = 'Stale reading over one hour old';
  } else if (source) {
    state = 'observed';
    glyph = '●';
    stateLabel = 'Observed fresh reading';
  }
  let context = 'unread';
  if (account?.normalizationUnavailable) {
    context = 'no snapshot';
  } else if (account?.status !== 'unavailable') {
    if (normalized.mode === 'balance') {
      context = 'available';
    } else if (normalized.mode === 'quota' && !account?.usage) {
      context = account?.plan || `${Number(account.tightest.remainingPct).toLocaleString('en-US', { maximumFractionDigits: 1 })}% remaining`;
    } else if (account?.credits) {
      context = account.credits.unlimited
        ? 'Unlimited cr'
        : account.credits.currency === 'USD'
          ? `$${Number(account.credits.balance || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : `${Number(account.credits.balance || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} cr`;
    } else if (normalized.trailing7dTokens > 0) {
      context = `${Number(normalized.trailing7dTokens).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })} tok`;
    } else {
      const last = Date.parse(account?.usage?.lastActivityAt);
      const days = Number.isNaN(last) ? null : Math.max(0, Math.floor((now - last) / 86400000));
      context = days && days > 0 ? `idle ${days}d` : 'idle';
    }
  }
  const topLabel = normalized.mode === 'balance'
    ? account.credits.currency === 'USD'
      ? `$${Number(account.credits.balance || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : `${Number(account.credits.balance || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} cr`
    : typeof normalized.pct === 'number'
      ? `${Number(normalized.pct.toFixed(1))}%`
      : 'Fog';
  return { normalized, state, glyph, stateLabel, context, topLabel };
}

const describeAccountSource = describeAccount.toString();

export const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Credit HUD</title>
<style>
:root{color-scheme:dark;--primary:#F8FAFC;--secondary:rgba(241,245,249,0.82);--muted:rgba(241,245,249,0.82);--green:#34D399;--amber:#FBBF24;--coral:#FB7185;--blue:#60A5FA;--rim:linear-gradient(135deg,rgba(255,255,255,0.68) 0%,rgba(255,255,255,0.16) 28%,rgba(255,255,255,0.06) 55%,rgba(186,230,253,0.42) 100%)}
*{box-sizing:border-box}
html,body{margin:0;min-width:0;overflow-x:hidden;background-color:#050814;color:var(--primary);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;font-variant-numeric:tabular-nums}
body{min-height:100vh;padding-bottom:16px;background-image:radial-gradient(620px 320px at 14% 12%,rgba(56,189,248,0.42),transparent 68%),radial-gradient(540px 300px at 52% 8%,rgba(16,185,129,0.34),transparent 66%),radial-gradient(580px 340px at 86% 16%,rgba(139,92,246,0.38),transparent 68%),radial-gradient(460px 260px at 34% 28%,rgba(244,114,182,0.20),transparent 65%);background-attachment:fixed}
button{font:inherit;font-variant-numeric:tabular-nums}
.hud{position:relative;width:calc(100% - 32px);margin:12px 16px 0;border-radius:26px;overflow:visible;background:linear-gradient(135deg,rgba(255,255,255,0.16) 0%,rgba(255,255,255,0.04) 48%,rgba(255,255,255,0.10) 100%),rgba(12,16,28,0.22);backdrop-filter:blur(22px) saturate(210%) brightness(1.12);-webkit-backdrop-filter:blur(22px) saturate(210%) brightness(1.12);box-shadow:inset 0 1px 1px rgba(255,255,255,0.45),inset 0 -1px 2px rgba(255,255,255,0.12),0 20px 50px rgba(0,0,0,0.50)}
.hud::before,.drawer::before{content:"";position:absolute;z-index:3;inset:0;padding:1.25px;border-radius:inherit;background:var(--rim);-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);mask-composite:exclude;pointer-events:none}
.hud::after,.drawer::after{content:"";position:absolute;z-index:0;inset:1px;border-radius:inherit;background:linear-gradient(115deg,rgba(255,255,255,0.10),transparent 34%,rgba(186,230,253,0.08) 72%,transparent);filter:url(#liquid-lens);pointer-events:none}
.hud>*{position:relative;z-index:1}
.hud-header{height:44px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px 8px;color:var(--secondary);font-size:10px;line-height:16px}
.glass-toggle{position:relative;height:24px;flex:0 0 auto;display:flex;padding:2px;border:1px solid rgba(255,255,255,0.16);border-radius:999px;background:rgba(255,255,255,0.08)}
.glass-thumb{position:absolute;z-index:0;left:2px;top:2px;width:50%;height:18px;border-radius:999px;background:rgba(255,255,255,0.24);box-shadow:inset 0 1px 0 rgba(255,255,255,0.50);transition:transform 240ms cubic-bezier(0.22,1.28,0.36,1);pointer-events:none}
:root[data-glass="tinted"] .glass-thumb{transform:translateX(calc(100% - 4px))}
.glass-option{position:relative;z-index:1;height:44px;min-width:48px;margin:-13px 0;padding:0 8px;border:0;border-radius:999px;background:transparent;color:var(--secondary);font-size:10px;line-height:44px;cursor:pointer}
.glass-option[aria-checked="true"]{color:#FFF}
.glass-option:focus-visible,.legend-button:focus-visible,.account-cell:focus-visible,.unused-toggle:focus-visible{outline:2px solid #93C5FD;outline-offset:2px}
.header-meta{display:flex;align-items:center;gap:7px;min-width:0;white-space:nowrap}
.legend{position:relative;width:18px;height:18px}
.legend-button{position:absolute;left:-13px;top:-13px;width:44px;height:44px;padding:0;border:0;background:transparent;color:var(--primary);line-height:44px;cursor:help}
.legend-button::before{content:"";position:absolute;z-index:-1;left:13px;top:13px;width:18px;height:18px;border:1px solid rgba(255,255,255,0.14);border-radius:50%;background:rgba(255,255,255,0.08)}
.legend-tip{display:none;position:absolute;z-index:10;right:0;top:23px;width:min(340px,calc(100vw - 48px));padding:9px 11px;border:1px solid rgba(255,255,255,0.14);border-radius:12px;background:rgba(14,18,29,0.88);backdrop-filter:blur(24px) saturate(180%);-webkit-backdrop-filter:blur(24px) saturate(180%);color:#F8FAFC;font-size:11px;line-height:15px;box-shadow:inset 0 1px 0 rgba(255,255,255,0.16),0 10px 28px rgba(0,0,0,0.42)}
.legend:hover .legend-tip,.legend:focus-within .legend-tip{display:block}
.chart-shell{position:relative;display:grid;grid-template-columns:42px minmax(0,1fr);padding:4px 14px 8px 8px}
.y-axis{position:relative;width:42px;height:64px;margin-top:17px;color:var(--secondary);font-size:9px}
.y-axis.second{display:none}
.y-tick{position:absolute;right:8px;transform:translateY(-50%)}
.y-100{top:0}.y-50{top:50%}.y-0{top:100%}
.plot{position:relative;min-width:0;display:grid;grid-template-columns:repeat(8,minmax(0,1fr));align-items:start}
.guide{position:absolute;z-index:0;left:0;right:0;border-top:1px solid rgba(255,255,255,0.06);pointer-events:none}
.guide-100{top:17px}.guide-50{top:49px}.guide-0{top:81px}.guide.second{display:none}
.selection-pill{position:absolute;z-index:1;left:0;top:0;width:0;height:123px;border:1px solid rgba(255,255,255,0.24);border-radius:14px;background:rgba(255,255,255,0.14);box-shadow:inset 0 1px 0 rgba(255,255,255,0.52),0 8px 22px rgba(0,0,0,0.22);opacity:0;transform:translate3d(0,0,0);transition:transform 340ms cubic-bezier(0.22,1.28,0.36,1),width 340ms cubic-bezier(0.22,1.28,0.36,1),opacity 140ms ease;pointer-events:none}
.selection-pill.visible{opacity:1}
.account-cell{position:relative;z-index:2;min-width:44px;height:123px;display:flex;flex-direction:column;align-items:center;padding:0 5px 3px;border:1px solid transparent;border-radius:14px;background:transparent;color:inherit;text-align:center;cursor:pointer}
.account-cell:hover{background:rgba(255,255,255,0.05)}
.account-cell[aria-expanded="true"]{border-color:transparent}
.pct{height:17px;max-width:100%;color:#F8FAFC;font-size:10px;font-weight:650;line-height:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pct.fog{color:var(--secondary)}
.bar-plot{position:relative;width:30px;height:64px;flex:0 0 64px;display:flex;align-items:flex-end;justify-content:center}
.bar-track{position:absolute;inset:0;border:1px solid rgba(255,255,255,0.18);border-radius:10px 10px 6px 6px;background:rgba(255,255,255,0.09);box-shadow:inset 1px 1px 0 rgba(255,255,255,0.55),inset -1px -1px 2px rgba(0,0,0,0.22)}
.bar-fill{position:relative;z-index:1;width:30px;min-height:4px;border-radius:10px 10px 6px 6px;background:linear-gradient(180deg,rgba(125,211,252,0.92),rgba(59,130,246,0.75));box-shadow:inset 1px 1px 0 rgba(255,255,255,0.55),inset -1px -1px 2px rgba(0,0,0,0.22)}
.bar-fill.quota.emerald{background:linear-gradient(180deg,rgba(110,231,183,0.95),rgba(16,185,129,0.82));box-shadow:inset 1px 1px 0 rgba(255,255,255,0.55),inset -1px -1px 2px rgba(0,0,0,0.22),0 0 14px rgba(52,211,153,0.28)}
.bar-fill.quota.amber{background:linear-gradient(180deg, #FBBF24, #F59E0B);box-shadow:inset 1px 1px 0 rgba(255,255,255,0.55),inset -1px -1px 2px rgba(0,0,0,0.22),0 0 14px rgba(251,191,36,0.24)}
.bar-fill.quota.coral{background:linear-gradient(180deg, #FB7185, #F43F5E);box-shadow:inset 1px 1px 0 rgba(255,255,255,0.55),inset -1px -1px 2px rgba(0,0,0,0.22),0 0 14px rgba(251,113,133,0.24)}
.bar-balance{width:30px;height:46px;border:1.5px dashed rgba(125,211,252,0.72);border-top:none;border-radius:0 0 6px 6px;background:rgba(56,189,248,0.18);box-shadow:inset 1px 0 0 rgba(255,255,255,0.18),inset -1px -1px 2px rgba(0,0,0,0.22)}
.bar-floor{width:30px;height:4px;border-radius:999px;background-color:rgba(255,255,255,0.10);background-image:repeating-linear-gradient(135deg,transparent 0 3px,rgba(255,255,255,0.18) 3px 4px);box-shadow:inset 1px 1px 0 rgba(255,255,255,0.32)}
.label-band{width:100%;height:34px;margin-top:8px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start}
.account-name{max-width:100%;display:flex;align-items:center;justify-content:center;gap:5px;color:#F8FAFC;font-size:12px;font-weight:600;line-height:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.state-dot{width:6px;height:6px;flex:0 0 6px;border-radius:50%;background:rgba(255,255,255,0.40);box-shadow:0 0 8px rgba(255,255,255,0.12)}
.state-observed{background:#34D399;box-shadow:0 0 8px rgba(52,211,153,0.50)}
.state-stale{background:#FBBF24;box-shadow:0 0 8px rgba(251,191,36,0.45)}
.raw-context{max-width:100%;color:var(--secondary);font-size:10.5px;line-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.visually-hidden{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}
.status-rail{min-height:34px;display:flex;align-items:center;gap:9px;padding:6px 14px;border-top:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03);font-size:11px;line-height:16px}
.rail-accent{width:6px;height:6px;flex:0 0 6px;border-radius:50%;background:rgba(255,255,255,0.40);box-shadow:0 0 10px rgba(255,255,255,0.18)}
.status-rail.recommended .rail-accent{background:#34D399;box-shadow:0 0 12px rgba(52,211,153,0.65)}
.status-rail.advisory .rail-accent{background:#FBBF24;box-shadow:0 0 12px rgba(251,191,36,0.55)}
.recommendation-primary{color:#E2E8F0}.recommendation-secondary{margin-left:5px;color:var(--secondary)}
.drawer-shell{width:calc(100% - 32px);display:grid;grid-template-rows:0fr;margin:0 16px;visibility:hidden;transition:grid-template-rows 320ms cubic-bezier(0.22,1.18,0.36,1),margin-top 320ms cubic-bezier(0.22,1.18,0.36,1),visibility 0s linear 320ms}
.drawer-shell.open{grid-template-rows:1fr;margin-top:10px;visibility:visible;transition:grid-template-rows 320ms cubic-bezier(0.22,1.18,0.36,1),margin-top 320ms cubic-bezier(0.22,1.18,0.36,1),visibility 0s}
.drawer-clip{min-height:0;overflow:hidden}
.drawer{position:relative;max-height:calc(100vh - 28px);padding:14px;overflow:auto;border-radius:26px;background:rgba(12,16,28,0.34);backdrop-filter:blur(28px) saturate(200%);-webkit-backdrop-filter:blur(28px) saturate(200%);box-shadow:inset 0 1px 1px rgba(255,255,255,0.45),inset 0 -1px 2px rgba(255,255,255,0.12),0 20px 50px rgba(0,0,0,0.50);text-shadow:0 1px 2px rgba(0,0,0,0.45);transform:translateY(-6px);transition:transform 320ms cubic-bezier(0.22,1.18,0.36,1)}
.drawer-shell.open .drawer{transform:translateY(0)}
.drawer>*{position:relative;z-index:1}
.drawer.scrollable{mask-image:linear-gradient(to bottom,#000 0,#000 calc(100% - 14px),transparent 100%);-webkit-mask-image:linear-gradient(to bottom,#000 0,#000 calc(100% - 14px),transparent 100%)}
.meta-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.meta-item{min-width:0;padding:10px 11px;border:1px solid rgba(255,255,255,0.08);border-radius:14px;background:rgba(255,255,255,0.04)}
.meta-label{margin-bottom:5px;color:var(--secondary);font-size:9px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.meta-value{color:#F8FAFC;font-size:12px;line-height:17px}
.chip-row{display:flex;gap:5px;margin-top:6px;overflow:hidden}
.chip{flex:0 0 auto;padding:2px 7px;border:1px solid rgba(255,255,255,0.10);border-radius:999px;background:rgba(255,255,255,0.06);color:var(--secondary);font-size:9px;line-height:15px;white-space:nowrap}
.chip.observed{color:#A7F3D0}.chip.stale{color:#FDE68A}
.basis-caption{display:block;margin-top:5px;color:var(--secondary);font-size:11px;line-height:15px}
.model-wrap{margin-top:10px;overflow-x:auto;border:1px solid rgba(255,255,255,0.08);border-radius:14px;background:rgba(255,255,255,0.025)}
.model-table{width:100%;min-width:650px;border-collapse:collapse;font-size:11px}
.model-table th,.model-table td{padding:7px 9px;border-bottom:1px solid rgba(255,255,255,0.06);text-align:right;white-space:nowrap}
.model-table th{color:var(--secondary);font-size:9px;font-weight:700;letter-spacing:.05em;text-transform:uppercase}
.model-table th:first-child,.model-table td:first-child{text-align:left}
.model-table .total td{color:#F8FAFC;font-weight:650}
.model-table tr:last-child td{border-bottom:0}
.unused-cell{padding:0!important;text-align:left!important}
.unused-toggle{width:100%;min-height:44px;padding:7px 9px;border:0;background:rgba(255,255,255,0.025);color:var(--secondary);text-align:left;cursor:pointer}
.drawer-notes{margin:9px 2px 0;color:var(--secondary);font-size:11px;line-height:16px}.drawer-notes p{margin:3px 0}
html[data-glass="tinted"]{--rim:linear-gradient(135deg,rgba(255,255,255,0.34) 0%,rgba(255,255,255,0.12) 42%,rgba(186,230,253,0.20) 100%)}
html[data-glass="tinted"] .hud{background:rgba(14,19,32,0.68);backdrop-filter:blur(28px) saturate(165%);-webkit-backdrop-filter:blur(28px) saturate(165%)}
html[data-glass="tinted"] .drawer{background:rgba(12,16,28,0.80);backdrop-filter:blur(28px) saturate(165%);-webkit-backdrop-filter:blur(28px) saturate(165%);text-shadow:none}
@media(prefers-reduced-transparency:reduce){html .hud,html[data-glass="tinted"] .hud{background:#121724;border:1px solid #2A3448;backdrop-filter:none;-webkit-backdrop-filter:none}html .drawer,html[data-glass="tinted"] .drawer{background:#0E1320;border:1px solid #2A3448;backdrop-filter:none;-webkit-backdrop-filter:none}.hud::before,.hud::after,.drawer::before,.drawer::after{display:none}}
@media(prefers-reduced-motion:reduce){.selection-pill,.drawer-shell,.drawer,.glass-thumb{transition:none}}
@media(max-width:800px){.hud,.drawer-shell{width:calc(100% - 24px);margin-left:12px;margin-right:12px}.chart-shell{grid-template-columns:38px minmax(0,1fr);padding-left:6px;padding-right:10px}.plot{grid-template-columns:repeat(4,minmax(0,1fr));row-gap:7px}.guide.second{display:block;top:147px}.guide.second.guide-50{top:179px}.guide.second.guide-0{top:211px}.y-axis.second{display:block;grid-column:1;grid-row:2;margin-top:7px}.plot{grid-column:2;grid-row:1 / span 2}.account-cell{min-width:44px}.meta-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.account-cell{padding-left:2px;padding-right:2px}.account-name{font-size:11px}.recommendation-secondary{display:block;margin-left:0}.status-rail{align-items:flex-start}.meta-grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<svg class="visually-hidden" aria-hidden="true" width="0" height="0" focusable="false"><filter id="liquid-lens"><feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" result="noise"></feTurbulence><feDisplacementMap in="SourceGraphic" in2="noise" scale="6"></feDisplacementMap></filter></svg>
<main class="hud" aria-label="Credit HUD">
  <header class="hud-header"><span class="glass-toggle" role="radiogroup" aria-label="Glass style"><span class="glass-thumb" aria-hidden="true"></span><button class="glass-option" type="button" role="radio" aria-checked="true" data-glass-mode="clear">Clear</button><button class="glass-option" type="button" role="radio" aria-checked="false" data-glass-mode="tinted">Tinted</button></span><span class="header-meta"><span id="updated">Updated --:-- UTC</span><span class="legend"><button class="legend-button" type="button" aria-describedby="legend-tip" title="Normalization help">?</button><span class="legend-tip" id="legend-tip" role="tooltip">Y-axis: % of weekly quota when known, otherwise normalized against each harness's historical weekly baseline or 7-day share across silos</span></span></span></header>
  <section class="chart-shell" aria-label="Normalized weekly usage by harness">
    <div class="y-axis first" aria-hidden="true"><span class="y-tick y-100">100%</span><span class="y-tick y-50">50%</span><span class="y-tick y-0">0%</span></div>
    <div class="y-axis second" aria-hidden="true"><span class="y-tick y-100">100%</span><span class="y-tick y-50">50%</span><span class="y-tick y-0">0%</span></div>
    <div class="plot" id="account-strip"><span class="selection-pill" id="selection-pill" aria-hidden="true"></span><span class="guide first guide-100" aria-hidden="true"></span><span class="guide first guide-50" aria-hidden="true"></span><span class="guide first guide-0" aria-hidden="true"></span><span class="guide second guide-100" aria-hidden="true"></span><span class="guide second guide-50" aria-hidden="true"></span><span class="guide second guide-0" aria-hidden="true"></span></div>
  </section>
  <div class="status-rail" id="status-rail" role="status" aria-live="polite"><span class="rail-accent" aria-hidden="true"></span><span class="recommendation"><span class="recommendation-primary" id="recommendation">Loading...</span><span class="recommendation-secondary" id="normalization-summary"></span></span></div>
</main>
<section class="drawer-shell" id="account-drawer" aria-label="Account details" aria-hidden="true"><div class="drawer-clip"><div class="drawer"></div></div></section>
<script>
const describeAccount=${describeAccountSource};
const make=(tag,className,text)=>{const element=document.createElement(tag);if(className)element.className=className;if(text!==undefined&&text!==null)element.textContent=text;return element};
const number=(value)=>Number(value||0).toLocaleString('en-US');
const compact=(value)=>Number(value||0).toLocaleString('en-US',{notation:'compact',maximumFractionDigits:1});
const tokenTotal=(tokens)=>['input','output','reasoning','cacheRead','cacheWrite'].reduce((sum,key)=>sum+Number(tokens?.[key]||0),0);
let hudData=null;
let openAccountId=null;
let cellButtons=[];
const expandedUnusedModels=new Set();
const strip=document.getElementById('account-strip');
const drawerShell=document.getElementById('account-drawer');
const drawer=drawerShell.querySelector('.drawer');
const selectionPill=document.getElementById('selection-pill');
const glassOptions=[...document.querySelectorAll('.glass-option')];
const recommendation=document.getElementById('recommendation');
const normalizationSummary=document.getElementById('normalization-summary');
const rail=document.getElementById('status-rail');
const updated=document.getElementById('updated');

function setGlassMode(mode,persist=true){
  const selected=mode==='tinted'?'tinted':'clear';
  document.documentElement.dataset.glass=selected;
  for(const option of glassOptions)option.setAttribute('aria-checked',String(option.dataset.glassMode===selected));
  if(persist)try{localStorage.setItem('credit-hud-glass',selected)}catch{}
}
let initialGlass='clear';
try{initialGlass=localStorage.getItem('credit-hud-glass')||'clear'}catch{}
setGlassMode(initialGlass,false);
glassOptions.forEach((option,index)=>{option.addEventListener('click',()=>setGlassMode(option.dataset.glassMode));option.addEventListener('keydown',(event)=>{if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;const direction=event.key==='ArrowRight'?1:-1;const next=(index+direction+glassOptions.length)%glassOptions.length;setGlassMode(glassOptions[next].dataset.glassMode);glassOptions[next].focus();event.preventDefault()})});

function age(timestamp,now){if(!timestamp)return 'unknown';const parsed=Date.parse(timestamp);if(Number.isNaN(parsed))return 'unknown';const minutes=Math.max(0,Math.round((now-parsed)/60000));if(minutes<1)return 'now';if(minutes<60)return minutes+'m ago';if(minutes<1440)return Math.round(minutes/60)+'h ago';return Math.round(minutes/1440)+'d ago'}
function countdown(timestamp,now){if(!timestamp)return 'unknown';const parsed=Date.parse(timestamp);if(Number.isNaN(parsed))return 'unknown';const minutes=Math.round((parsed-now)/60000);if(minutes<=0)return 'passed';if(minutes<60)return minutes+'m';if(minutes<1440)return Math.round(minutes/60)+'h';return Math.round(minutes/1440)+'d'}

function accountButton(account,index,now){
  const summary=describeAccount(account,now);
  const normalized=summary.normalized;
  const fog=normalized.mode==='unavailable';
  const button=make('button','account-cell');
  button.type='button';
  button.dataset.accountId=account.id;
  button.setAttribute('aria-expanded',String(openAccountId===account.id));
  button.setAttribute('aria-controls','account-drawer');
  button.setAttribute('aria-label',account.label+', '+summary.stateLabel+', '+summary.topLabel+(fog||normalized.mode==='balance'?'':' normalized weekly usage, basis '+normalized.basisLabel)+', '+summary.context);
  button.append(make('span','pct'+(fog?' fog':''),summary.topLabel));
  const bar=make('span','bar-plot');
  if(normalized.mode==='quota')bar.append(make('span','bar-track'));
  if(normalized.mode==='balance'){
    bar.append(make('span','bar-balance'));
  }else if(normalized.barPct>0){
    let className='bar-fill';
    if(normalized.mode==='quota')className+=' quota '+(normalized.pct<60?'emerald':normalized.pct<=85?'amber':'coral');
    const fill=make('span',className);
    fill.style.height=normalized.barPct+'%';
    bar.append(fill);
  }else{
    bar.append(make('span','bar-floor'+(fog?' fog':'')));
  }
  const band=make('span','label-band');
  const name=make('span','account-name',account.label);
  const dot=make('span','state-dot state-'+summary.state);
  dot.setAttribute('aria-hidden','true');
  name.append(dot,make('span','visually-hidden',' '+summary.glyph+' '+summary.stateLabel));
  band.append(name,make('span','raw-context',summary.context));
  button.append(bar,band);
  button.addEventListener('click',()=>toggleDrawer(account.id));
  button.addEventListener('keydown',(event)=>navigateCells(event,index));
  return button;
}

function chip(text,className,label){const element=make('span','chip'+(className?' '+className:''),text);if(label){element.setAttribute('aria-label',label);element.title=label}return element}
function metaItem(label,value){const item=make('div','meta-item');item.append(make('div','meta-label',label));const body=make('div','meta-value');if(typeof value==='string')body.textContent=value;else body.append(...value);item.append(body);return item}

function modelTable(account){
  const table=make('table','model-table');
  const head=make('thead');
  const header=make('tr');
  for(const label of ['Model','Input','Cached','Output','Reasoning','Total'])header.append(make('th',null,label));
  head.append(header);
  const body=make('tbody');
  const appendRow=(label,tokens,className)=>{const row=make('tr',className);const cached=Number(tokens?.cacheRead||0)+Number(tokens?.cacheWrite||0);for(const value of [label,number(tokens?.input),number(cached),number(tokens?.output),number(tokens?.reasoning),number(tokenTotal(tokens))])row.append(make('td',null,value));body.append(row)};
  if(account.usage){
    appendRow('All models',account.usage.tokens,'total');
    const models=account.usage.byModel||[];
    const usedModels=models.filter((model)=>tokenTotal(model.tokens)>0);
    const unusedModels=models.filter((model)=>tokenTotal(model.tokens)===0);
    for(const model of usedModels)appendRow((model.provider||'unknown')+' / '+(model.model||'unknown'),model.tokens);
    if(unusedModels.length){
      const expanded=expandedUnusedModels.has(account.id);
      const toggleRow=make('tr','unused-models');
      const cell=make('td','unused-cell');
      cell.colSpan=6;
      const toggle=make('button','unused-toggle',(expanded?'Hide ':'Show ')+unusedModels.length+' unused models');
      toggle.type='button';
      toggle.setAttribute('aria-expanded',String(expanded));
      toggle.addEventListener('click',()=>{if(expanded)expandedUnusedModels.delete(account.id);else expandedUnusedModels.add(account.id);renderDrawer(account,Date.parse(hudData?.generatedAt)||Date.now())});
      cell.append(toggle);
      toggleRow.append(cell);
      body.append(toggleRow);
      if(expanded)for(const model of unusedModels)appendRow((model.provider||'unknown')+' / '+(model.model||'unknown'),model.tokens,'unused');
    }
  }else{
    const row=make('tr');
    const cell=make('td',null,'No model usage available');
    cell.colSpan=6;
    row.append(cell);
    body.append(row);
  }
  table.append(head,body);
  return table;
}

function renderDrawer(account,now){
  drawer.replaceChildren();
  if(!account){drawer.classList.remove('scrollable');drawerShell.classList.remove('open');drawerShell.removeAttribute('data-account-id');drawerShell.setAttribute('aria-hidden','true');drawerShell.inert=true;return}
  const summary=describeAccount(account,now);
  const normalized=summary.normalized;
  drawerShell.classList.add('open');
  drawerShell.dataset.accountId=account.id;
  drawerShell.setAttribute('aria-label',account.label+' details');
  drawerShell.setAttribute('aria-hidden','false');
  drawerShell.inert=false;
  const known=account.tightest&&typeof account.tightest.remainingPct==='number'?account.tightest:null;
  const allowanceText=known?Number(known.remainingPct.toFixed(1))+'% remaining'+(account.plan?' · '+account.plan:''):normalized.mode==='balance'?summary.topLabel+' available':account.plan||'Allowance unavailable';
  const allowance=make('span');
  allowance.append(make('span',null,allowanceText));
  const chips=make('span','chip-row');
  const provenance=known?.provenance||account.credits?.provenance||'unavailable';
  const provenanceChipLabel=provenance.charAt(0).toUpperCase()+provenance.slice(1);
  const stateChipLabel=summary.state==='usage'?'Usage only':summary.state==='observed'?'Observed':summary.state==='stale'?'Stale':'Fog';
  chips.append(chip(provenanceChipLabel,provenance==='observed'?'observed':'','Provenance: '+provenance),chip(stateChipLabel,summary.state==='observed'?'observed':summary.state==='stale'?'stale':'','State: '+summary.stateLabel));
  let basis=normalized.basisLabel;
  if(normalized.mode==='baseline')basis+=' · '+compact(normalized.baselineTokens)+' tok';
  if(normalized.mode==='share'&&normalized.baselineSkipped)basis+=' (own-baseline comparison unreliable: '+(normalized.baselineSkipped==='fewer than 2 prior weeks'?'fewer than 2 prior weeks':'prior weeks too small')+')';
  allowance.append(chips,make('span','basis-caption',basis));
  const readingAt=known?.observedAt||account.credits?.observedAt||account.usage?.lastActivityAt;
  const usage=account.usage;
  let sessionText=usage?number(usage.sessionsLast7d)+' sessions · '+number(usage.sessionsLast24h)+' in 24h · '+compact(normalized.trailing7dTokens)+' tok':normalized.mode==='balance'?summary.topLabel+' available':account.status==='ok'?'no token data':'unread';
  if(Number(usage?.cost)>0)sessionText+=' · $'+Number(usage.cost).toFixed(2);
  const meta=make('div','meta-grid');
  meta.append(metaItem('Allowance / Plan',[allowance]),metaItem('Reading age',age(readingAt,now)),metaItem('Reset countdown',known?.resetAt?countdown(known.resetAt,now):'unknown'),metaItem('7d sessions & tokens / cost',sessionText));
  const modelWrap=make('div','model-wrap');
  modelWrap.append(modelTable(account));
  drawer.append(meta,modelWrap);
  const notes=[];
  if(account.spendStatus==='unavailable')notes.push('Spend reporting unavailable on this plan'+(account.spendReason?' ('+account.spendReason+')':''));
  for(const note of account.notes||[])notes.push(note);
  if(account.error)notes.push(account.error);
  if(notes.length){const noteBox=make('div','drawer-notes');for(const note of notes)noteBox.append(make('p',null,note));drawer.append(noteBox)}
  requestAnimationFrame(()=>drawer.classList.toggle('scrollable',drawer.scrollHeight>drawer.clientHeight));
}

function positionSelectionPill(){const active=cellButtons.find((button)=>button.dataset.accountId===openAccountId);if(!active){selectionPill.classList.remove('visible');return}selectionPill.style.width=active.offsetWidth+'px';selectionPill.style.transform='translate3d('+active.offsetLeft+'px,'+active.offsetTop+'px,0)';selectionPill.classList.add('visible')}
function syncOpenState(focusId){for(const button of cellButtons)button.setAttribute('aria-expanded',String(button.dataset.accountId===openAccountId));const account=hudData?.accounts.find((item)=>item.id===openAccountId);renderDrawer(account||null,Date.parse(hudData?.generatedAt)||Date.now());requestAnimationFrame(positionSelectionPill);if(focusId)cellButtons.find((item)=>item.dataset.accountId===focusId)?.focus()}
function toggleDrawer(id){openAccountId=openAccountId===id?null:id;syncOpenState()}
function navigateCells(event,index){if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight'&&event.key!=='Escape')return;if(event.key==='Escape'){if(openAccountId){const id=openAccountId;openAccountId=null;syncOpenState(id);event.preventDefault()}return}const direction=event.key==='ArrowRight'?1:-1;const next=(index+direction+cellButtons.length)%cellButtons.length;const nextId=cellButtons[next]?.dataset.accountId;if(openAccountId)openAccountId=nextId;syncOpenState(nextId);event.preventDefault()}

function render(data){
  hudData=data;
  const now=Date.parse(data.generatedAt)||Date.now();
  updated.textContent='Updated '+new Date(now).toISOString().slice(11,16)+' UTC';
  const recommended=data.recommendation.startsWith('Route next work to');
  recommendation.textContent=recommended?data.recommendation:'';
  normalizationSummary.textContent=data.normalizationSummary;
  recommendation.parentElement.title=(recommended?data.recommendation+' ':'')+data.normalizationSummary;
  const allUsageOnly=data.accounts.length===0||data.accounts.every((account)=>['usage','fog'].includes(describeAccount(account,now).state));
  rail.className='status-rail '+(recommended?'recommended':allUsageOnly?'fogged':'advisory');
  for(const old of strip.querySelectorAll('.account-cell'))old.remove();
  cellButtons=[];
  data.accounts.forEach((account,index)=>{const button=accountButton(account,index,now);cellButtons.push(button);strip.append(button)});
  if(!data.accounts.some((account)=>account.id===openAccountId))openAccountId=null;
  syncOpenState();
}

window.addEventListener('resize',()=>requestAnimationFrame(positionSelectionPill));
document.addEventListener('pointerdown',(event)=>{if(!openAccountId)return;if(drawerShell.contains(event.target)||cellButtons.some((button)=>button.contains(event.target)))return;openAccountId=null;syncOpenState()});
document.addEventListener('keydown',(event)=>{if(event.key==='Escape'&&openAccountId){const id=openAccountId;openAccountId=null;syncOpenState(id);event.preventDefault()}});
async function tick(){try{const response=await fetch('/api/hud',{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);render(await response.json())}catch{recommendation.textContent='HUD server unreachable.';normalizationSummary.textContent='';recommendation.parentElement.title='HUD server unreachable.';rail.className='status-rail advisory'}}
tick();
setInterval(tick,30000);
</script>
</body>
</html>`;
