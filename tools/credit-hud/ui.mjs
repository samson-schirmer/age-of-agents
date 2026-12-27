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
:root{color-scheme:dark;--primary:#F8FAFC;--secondary:rgba(241,245,249,0.72);--muted:rgba(241,245,249,0.50);--green:#34D399;--amber:#FBBF24;--coral:#FB7185;--blue:#60A5FA}
*{box-sizing:border-box}
html,body{margin:0;min-width:0;overflow-x:hidden;background-color:#070A12;color:var(--primary);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif;font-variant-numeric:tabular-nums}
body{min-height:100vh;padding-bottom:16px;background-image:radial-gradient(580px circle at 16% 0%, rgba(56,189,248,0.16), transparent 60%),radial-gradient(520px circle at 56% 6%, rgba(52,211,153,0.13), transparent 58%),radial-gradient(480px circle at 88% 4%, rgba(99,102,241,0.14), transparent 55%);background-attachment:fixed}
button{font:inherit;font-variant-numeric:tabular-nums}
.hud{width:calc(100% - 32px);margin:12px 16px 0;border:1px solid rgba(255,255,255,0.14);border-radius:20px;overflow:hidden;background:linear-gradient(180deg, rgba(255,255,255,0.09) 0%, rgba(255,255,255,0.03) 100%),rgba(16, 20, 32, 0.56);backdrop-filter:blur(28px) saturate(180%);-webkit-backdrop-filter:blur(28px) saturate(180%);box-shadow:inset 0 1px 0 rgba(255,255,255,0.22),0 16px 40px rgba(0,0,0,0.45)}
.hud-header{height:22px;display:flex;align-items:flex-start;justify-content:flex-end;gap:7px;padding:8px 14px 0;color:var(--secondary);font-size:10px;line-height:16px}
.legend{position:relative}
.legend-button{width:18px;height:18px;padding:0;border:1px solid rgba(255,255,255,0.14);border-radius:50%;background:rgba(255,255,255,0.08);color:var(--primary);line-height:16px;cursor:help}
.legend-button:focus-visible,.account-cell:focus-visible,.unused-toggle:focus-visible{outline:2px solid #93C5FD;outline-offset:2px}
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
.account-cell{position:relative;z-index:1;min-width:44px;height:123px;display:flex;flex-direction:column;align-items:center;padding:0 5px 3px;border:1px solid transparent;border-radius:14px;background:transparent;color:inherit;text-align:center;cursor:pointer}
.account-cell:hover{background:rgba(255,255,255,0.05)}
.account-cell[aria-expanded="true"]{background:rgba(255,255,255,0.10);border-color:rgba(255,255,255,0.24);box-shadow:inset 0 1px 0 rgba(255,255,255,0.28),0 6px 18px rgba(0,0,0,0.26)}
.pct{height:17px;max-width:100%;color:#F8FAFC;font-size:10px;font-weight:650;line-height:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pct.fog{color:rgba(255,255,255,0.50)}
.bar-plot{position:relative;width:28px;height:64px;flex:0 0 64px;display:flex;align-items:flex-end;justify-content:center}
.bar-track{position:absolute;inset:0;border:1px solid rgba(255,255,255,0.12);border-radius:8px 8px 4px 4px;background:rgba(255,255,255,0.08)}
.bar-fill{position:relative;z-index:1;width:28px;min-height:4px;border-radius:8px 8px 4px 4px;background:linear-gradient(180deg, rgba(96,165,250,0.92), rgba(59,130,246,0.78));box-shadow:inset 0 1px 0 rgba(255,255,255,0.35)}
.bar-fill.quota.emerald{background:linear-gradient(180deg, #34D399, #10B981);box-shadow:inset 0 1px 0 rgba(255,255,255,0.35),0 0 14px rgba(52,211,153,0.28)}
.bar-fill.quota.amber{background:linear-gradient(180deg, #FBBF24, #F59E0B);box-shadow:inset 0 1px 0 rgba(255,255,255,0.35),0 0 14px rgba(251,191,36,0.24)}
.bar-fill.quota.coral{background:linear-gradient(180deg, #FB7185, #F43F5E);box-shadow:inset 0 1px 0 rgba(255,255,255,0.35),0 0 14px rgba(251,113,133,0.24)}
.bar-balance{width:28px;height:46px;border:1.5px dashed rgba(96,165,250,0.65);border-top:none;border-radius:0 0 4px 4px;background:rgba(56,189,248,0.16);box-shadow:inset 0 -1px 0 rgba(255,255,255,0.12)}
.bar-floor{width:28px;height:4px;border-radius:999px;background-color:rgba(255,255,255,0.10);background-image:repeating-linear-gradient(135deg,transparent 0 3px,rgba(255,255,255,0.12) 3px 4px)}
.label-band{width:100%;height:34px;margin-top:8px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start}
.account-name{max-width:100%;display:flex;align-items:center;justify-content:center;gap:5px;color:#F8FAFC;font-size:12px;font-weight:600;line-height:17px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.state-dot{width:6px;height:6px;flex:0 0 6px;border-radius:50%;background:rgba(255,255,255,0.40);box-shadow:0 0 8px rgba(255,255,255,0.12)}
.state-observed{background:#34D399;box-shadow:0 0 8px rgba(52,211,153,0.50)}
.state-stale{background:#FBBF24;box-shadow:0 0 8px rgba(251,191,36,0.45)}
.raw-context{max-width:100%;color:rgba(241,245,249,0.70);font-size:10.5px;line-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.visually-hidden{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important}
.status-rail{min-height:34px;display:flex;align-items:center;gap:9px;padding:6px 14px;border-top:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.03);font-size:11px;line-height:16px}
.rail-accent{width:6px;height:6px;flex:0 0 6px;border-radius:50%;background:rgba(255,255,255,0.40);box-shadow:0 0 10px rgba(255,255,255,0.18)}
.status-rail.recommended .rail-accent{background:#34D399;box-shadow:0 0 12px rgba(52,211,153,0.65)}
.status-rail.advisory .rail-accent{background:#FBBF24;box-shadow:0 0 12px rgba(251,191,36,0.55)}
.recommendation-primary{color:#E2E8F0}.recommendation-secondary{margin-left:5px;color:rgba(241,245,249,0.62)}
.drawer{display:none;width:calc(100% - 32px);max-height:calc(100vh - 28px);margin:8px 16px 0;padding:14px 14px 14px;overflow:auto;border:1px solid rgba(255,255,255,0.14);border-radius:20px;background:rgba(14, 18, 29, 0.74);backdrop-filter:blur(32px) saturate(180%);-webkit-backdrop-filter:blur(32px) saturate(180%);box-shadow:inset 0 1px 0 rgba(255,255,255,0.18),0 18px 42px rgba(0,0,0,0.46)}
.drawer.scrollable{mask-image:linear-gradient(to bottom,#000 0,#000 calc(100% - 14px),transparent 100%);-webkit-mask-image:linear-gradient(to bottom,#000 0,#000 calc(100% - 14px),transparent 100%)}
.drawer.open{display:block}
.meta-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.meta-item{min-width:0;padding:10px 11px;border:1px solid rgba(255,255,255,0.08);border-radius:14px;background:rgba(255,255,255,0.04)}
.meta-label{margin-bottom:5px;color:rgba(241,245,249,0.56);font-size:9px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.meta-value{color:#F8FAFC;font-size:12px;line-height:17px}
.chip-row{display:flex;gap:5px;margin-top:6px;overflow:hidden}
.chip{flex:0 0 auto;padding:2px 7px;border:1px solid rgba(255,255,255,0.10);border-radius:999px;background:rgba(255,255,255,0.06);color:var(--secondary);font-size:9px;line-height:15px;white-space:nowrap}
.chip.observed{color:#A7F3D0}.chip.stale{color:#FDE68A}
.basis-caption{display:block;margin-top:5px;color:rgba(241,245,249,0.62);font-size:11px;line-height:15px}
.model-wrap{margin-top:10px;overflow-x:auto;border:1px solid rgba(255,255,255,0.08);border-radius:14px;background:rgba(255,255,255,0.025)}
.model-table{width:100%;min-width:650px;border-collapse:collapse;font-size:11px}
.model-table th,.model-table td{padding:7px 9px;border-bottom:1px solid rgba(255,255,255,0.06);text-align:right;white-space:nowrap}
.model-table th{color:rgba(241,245,249,0.62);font-size:9px;font-weight:700;letter-spacing:.05em;text-transform:uppercase}
.model-table th:first-child,.model-table td:first-child{text-align:left}
.model-table .total td{color:#F8FAFC;font-weight:650}
.model-table tr:last-child td{border-bottom:0}
.unused-cell{padding:0!important;text-align:left!important}
.unused-toggle{width:100%;min-height:36px;padding:7px 9px;border:0;background:rgba(255,255,255,0.025);color:rgba(241,245,249,0.62);text-align:left;cursor:pointer}
.drawer-notes{margin:9px 2px 0;color:rgba(241,245,249,0.62);font-size:11px;line-height:16px}.drawer-notes p{margin:3px 0}
@media(max-width:800px){.hud,.drawer{width:calc(100% - 24px);margin-left:12px;margin-right:12px}.chart-shell{grid-template-columns:38px minmax(0,1fr);padding-left:6px;padding-right:10px}.plot{grid-template-columns:repeat(4,minmax(0,1fr));row-gap:7px}.guide.second{display:block;top:147px}.guide.second.guide-50{top:179px}.guide.second.guide-0{top:211px}.y-axis.second{display:block;grid-column:1;grid-row:2;margin-top:7px}.plot{grid-column:2;grid-row:1 / span 2}.account-cell{min-width:44px}.meta-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:480px){.account-cell{padding-left:2px;padding-right:2px}.account-name{font-size:11px}.recommendation-secondary{display:block;margin-left:0}.status-rail{align-items:flex-start}.meta-grid{grid-template-columns:1fr}}
</style>
</head>
<body>
<main class="hud" aria-label="Credit HUD">
  <header class="hud-header"><span id="updated">Updated --:-- UTC</span><span class="legend"><button class="legend-button" type="button" aria-describedby="legend-tip" title="Normalization help">?</button><span class="legend-tip" id="legend-tip" role="tooltip">Y-axis: % of weekly quota when known, otherwise normalized against each harness's historical weekly baseline or 7-day share across silos</span></span></header>
  <section class="chart-shell" aria-label="Normalized weekly usage by harness">
    <div class="y-axis first" aria-hidden="true"><span class="y-tick y-100">100%</span><span class="y-tick y-50">50%</span><span class="y-tick y-0">0%</span></div>
    <div class="y-axis second" aria-hidden="true"><span class="y-tick y-100">100%</span><span class="y-tick y-50">50%</span><span class="y-tick y-0">0%</span></div>
    <div class="plot" id="account-strip"><span class="guide first guide-100" aria-hidden="true"></span><span class="guide first guide-50" aria-hidden="true"></span><span class="guide first guide-0" aria-hidden="true"></span><span class="guide second guide-100" aria-hidden="true"></span><span class="guide second guide-50" aria-hidden="true"></span><span class="guide second guide-0" aria-hidden="true"></span></div>
  </section>
  <div class="status-rail" id="status-rail" role="status" aria-live="polite"><span class="rail-accent" aria-hidden="true"></span><span class="recommendation"><span class="recommendation-primary" id="recommendation">Loading...</span><span class="recommendation-secondary" id="normalization-summary"></span></span></div>
</main>
<section class="drawer" id="account-drawer" aria-label="Account details"></section>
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
const drawer=document.getElementById('account-drawer');
const recommendation=document.getElementById('recommendation');
const normalizationSummary=document.getElementById('normalization-summary');
const rail=document.getElementById('status-rail');
const updated=document.getElementById('updated');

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
  if(!account){drawer.classList.remove('open','scrollable');drawer.removeAttribute('data-account-id');return}
  const summary=describeAccount(account,now);
  const normalized=summary.normalized;
  drawer.classList.add('open');
  drawer.dataset.accountId=account.id;
  drawer.setAttribute('aria-label',account.label+' details');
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

function syncOpenState(focusId){for(const button of cellButtons)button.setAttribute('aria-expanded',String(button.dataset.accountId===openAccountId));const account=hudData?.accounts.find((item)=>item.id===openAccountId);renderDrawer(account||null,Date.parse(hudData?.generatedAt)||Date.now());if(focusId)cellButtons.find((item)=>item.dataset.accountId===focusId)?.focus()}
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

document.addEventListener('pointerdown',(event)=>{if(!openAccountId)return;if(drawer.contains(event.target)||cellButtons.some((button)=>button.contains(event.target)))return;openAccountId=null;syncOpenState()});
document.addEventListener('keydown',(event)=>{if(event.key==='Escape'&&openAccountId){const id=openAccountId;openAccountId=null;syncOpenState(id);event.preventDefault()}});
async function tick(){try{const response=await fetch('/api/hud',{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);render(await response.json())}catch{recommendation.textContent='HUD server unreachable.';normalizationSummary.textContent='';recommendation.parentElement.title='HUD server unreachable.';rail.className='status-rail advisory'}}
tick();
setInterval(tick,30000);
</script>
</body>
</html>`;
