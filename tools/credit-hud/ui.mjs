export function gaugeKind(account) {
  if (account?.status === 'unavailable') return 'fog';
  if (account?.tightest && typeof account.tightest.remainingPct === 'number') return 'quota';
  if (account?.credits) return 'credits';
  return 'fog';
}

export function describeAccount(account, now = Date.now()) {
  const known = account?.tightest && typeof account.tightest.remainingPct === 'number'
    ? account.tightest
    : null;
  const age = (timestamp) => {
    const parsed = Date.parse(timestamp);
    if (!timestamp || Number.isNaN(parsed)) return null;
    const minutes = Math.max(0, Math.round((now - parsed) / 60000));
    if (minutes < 1) return 'now';
    if (minutes < 60) return `${minutes}m ago`;
    if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`;
    return `${Math.round(minutes / 1440)}d ago`;
  };
  const countdown = (timestamp) => {
    const parsed = Date.parse(timestamp);
    if (!timestamp || Number.isNaN(parsed)) return '?';
    const minutes = Math.round((parsed - now) / 60000);
    if (minutes <= 0) return 'passed';
    if (minutes < 60) return `${minutes}m`;
    if (minutes < 1440) return `${Math.round(minutes / 60)}h`;
    return `${Math.round(minutes / 1440)}d`;
  };
  const compact = (value) => Number(value || 0).toLocaleString('en-US', {
    notation: 'compact',
    maximumFractionDigits: 0,
  });
  const kind = gaugeKind(account);
  let state = 'fog';
  let glyph = '◌';
  let stateLabel = 'Fog or unavailable';
  if (account?.status === 'unavailable') {
    return { kind, state, glyph, stateLabel, value: 'Fog', detail: 'unread', bottom: 'Fog · unread', known: null };
  }
  if (known) {
    if (known.freshness === 'stale') {
      state = 'stale'; glyph = '◐'; stateLabel = 'Stale reading';
    } else {
      state = 'observed'; glyph = '●'; stateLabel = 'Observed reading';
    }
    return {
      state,
      glyph,
      stateLabel,
      kind,
      value: `${known.remainingPct}% left`,
      detail: known.resetAt ? `reset ${countdown(known.resetAt)}` : 'reset ?',
      bottom: `${known.remainingPct}% left · ${known.resetAt ? countdown(known.resetAt) : 'reset ?'}`,
      known,
    };
  }
  if (account?.credits) {
    if (account.credits.freshness === 'stale') {
      state = 'stale'; glyph = '◐'; stateLabel = 'Stale credit reading';
    } else {
      state = 'observed'; glyph = '●'; stateLabel = 'Observed credit reading';
    }
    const creditText = account.credits.unlimited
      ? 'Unlimited cr'
      : `${Number(account.credits.balance || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })} cr`;
    return {
      state,
      glyph,
      stateLabel,
      kind,
      value: creditText,
      detail: account.credits.freshness === 'stale' && now - Date.parse(account.credits.observedAt) > 3600000 ? age(account.credits.observedAt) || 'age ?' : '',
      bottom: `${creditText} · ${age(account.credits.observedAt) || 'age ?'}`,
      known: null,
    };
  }
  const weekly = account?.weekly;
  if (weekly?.peakTokens > 0) {
    const latest = weekly.days?.[weekly.days.length - 1];
    return {
      state,
      glyph,
      stateLabel,
      kind,
      value: 'Fog',
      detail: `${compact(latest?.tokens)}/d`,
      bottom: `Fog · ${compact(latest?.tokens)}/d`,
      known: null,
    };
  }
  const last = account?.usage?.lastActivityAt;
  const parsedLast = Date.parse(last);
  const idleDays = last && !Number.isNaN(parsedLast) ? Math.max(0, Math.floor((now - parsedLast) / 86400000)) : null;
  return {
    state,
    glyph,
    stateLabel,
    kind,
    value: 'Fog',
    detail: idleDays === null ? 'no 7d data' : `idle ${idleDays}d`,
    bottom: idleDays === null ? 'Fog · no 7d data' : `Fog · idle ${idleDays}d`,
    known: null,
  };
}

const describeAccountSource = describeAccount.toString();
const gaugeKindSource = gaugeKind.toString();

export const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Credit HUD</title><style>
:root{color-scheme:dark;--hud:#0B0F17;--cell:#111724;--hover:#161E2E;--open:#1A2438;--drawer:#0F1522;--line:#222B3B;--rail:#1C2230;--primary:#F1F5F9;--secondary:#94A3B8;--muted:#7C8CA3;--green:#34D399;--amber:#F59E0B;--red:#F87171;--blue:#60A5FA;--blue-today:#93C5FD}
*{box-sizing:border-box}html,body{margin:0;min-width:0;background:var(--hud);color:var(--primary);font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}button{font:inherit;font-variant-numeric:tabular-nums}.hud{width:100%;background:var(--hud);border-bottom:1px solid var(--line)}
.account-strip{position:relative;min-height:76px;display:flex;flex-wrap:wrap;align-items:stretch;align-content:center;gap:5px;padding:4px 142px 4px 10px}.account-cell{position:relative;min-width:108px;min-height:68px;flex:0 1 132px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:0;padding:3px 5px 2px;border:1px solid var(--line);border-radius:5px;background:var(--cell);color:inherit;text-align:center;cursor:pointer}.account-cell:hover{background:var(--hover)}.account-cell[aria-expanded="true"]{background:var(--open);border-color:#3B82F6}.account-cell:focus-visible,.legend-button:focus-visible{outline:2px solid #93C5FD;outline-offset:2px}
.identity{width:100%;min-width:0}.account-name,.gauge-value{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.account-name{font-size:11px;line-height:13px;font-weight:600;color:var(--primary)}.state-glyph{display:inline-block;margin-left:3px}.state-observed{color:var(--green)}.state-stale{color:var(--amber)}.state-fog{color:var(--secondary)}.gauge-value{font-size:10px;line-height:12px;color:var(--secondary)}.visually-hidden{position:absolute!important;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.vertical-gauge{width:34px;height:40px;display:flex;align-items:flex-end;justify-content:center}.gauge-tank{position:relative;width:30px;height:40px;border-radius:3px 3px 2px 2px;overflow:hidden}.vertical-gauge.quota .gauge-tank{background:#1E293B}.gauge-fill{position:absolute;inset:auto 0 0;min-height:2px}.vertical-gauge.credits .gauge-tank{height:38px;border:2px solid var(--blue);border-top-style:dashed;background:var(--blue);box-shadow:inset 0 0 0 1px #93C5FD66;overflow:visible}.vertical-gauge.fog .gauge-tank{border:1px solid #334155;background:repeating-linear-gradient(-45deg,#1E293B 0 4px,#141B29 4px 8px)}.chevron{position:absolute;right:3px;bottom:2px;width:8px;height:8px;color:#64748B;transition:transform 150ms ease}.account-cell[aria-expanded="true"] .chevron{transform:rotate(180deg)}
.strip-meta{position:absolute;right:10px;top:50%;transform:translateY(-50%);display:flex;align-items:center;gap:5px;color:var(--muted);font-size:10px;line-height:16px;white-space:nowrap}.legend{position:relative}.legend-button{width:18px;height:18px;padding:0;border:1px solid #334155;border-radius:50%;background:transparent;color:var(--secondary);cursor:help}.legend-tip{display:none;position:absolute;z-index:5;right:0;top:24px;width:310px;padding:7px 9px;border:1px solid #334155;border-radius:4px;background:#111827;color:var(--primary);font-size:11px;line-height:15px;white-space:normal;box-shadow:0 8px 24px #0008}.legend:hover .legend-tip,.legend:focus-within .legend-tip{display:block}
.status-rail{height:24px;display:flex;align-items:center;gap:8px;padding:0 12px;border-top:1px solid var(--rail);font-size:11px;color:var(--secondary)}.rail-accent{width:3px;height:14px;flex:0 0 3px;background:var(--amber)}.status-rail.recommended .rail-accent{background:var(--green)}.status-rail.fogged .rail-accent{background:#64748B}.recommendation{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.drawer{display:none;max-height:280px;overflow-y:auto;padding:12px 14px;background:var(--drawer);border-top:1px solid #3B82F6}.drawer.open{display:block}.meta-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:12px}.meta-item{position:relative;min-width:0;padding:7px 9px;border:1px solid var(--line);border-radius:4px;background:#111724}.meta-item.fog::before{content:"";position:absolute;inset:0 0 auto;height:2px;background:repeating-linear-gradient(-45deg,#1E293B 0 4px,#141B29 4px 8px)}.meta-label{font-size:10px;line-height:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}.meta-value{margin-top:2px;font-size:12px;line-height:16px;color:var(--primary);overflow-wrap:anywhere}.chip{display:inline-flex;align-items:center;gap:5px;margin-left:5px;padding:1px 6px;border:1px solid #334155;border-radius:999px;font-size:10px;line-height:14px}.chip.observed{color:#A7F3D0}.chip.stale{color:#FDE68A}.chip.unavailable{color:var(--secondary)}.chip.error{color:var(--red)}
.expanded-chart{display:flex;align-items:flex-end;gap:6px;height:88px;margin-top:8px}.day-column{flex:1;min-width:0;text-align:center}.day-plot{height:64px;display:flex;align-items:flex-end;border-bottom:1px solid #334155}.day-bar{width:100%;min-height:2px;border-radius:2px 2px 0 0;background:var(--blue)}.day-column:last-child .day-bar{background:var(--blue-today)}.day-value{font-size:10px;line-height:12px;color:var(--primary);overflow:hidden;text-overflow:ellipsis}.day-label{font-size:9px;line-height:12px;color:var(--muted)}.caption,.notes,.error-line{margin-top:6px;font-size:11px;line-height:15px;color:var(--muted)}.error-line{color:#FCA5A5}
.model-table{width:100%;margin-top:12px;border-collapse:collapse;font-size:11px}.model-table th,.model-table td{padding:4px 7px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}.model-table th:first-child,.model-table td:first-child{text-align:left;white-space:normal}.model-table th{color:var(--muted);font-weight:600}.model-table td{color:var(--secondary)}.model-table .total td{color:var(--primary);font-weight:600}
@media(max-width:720px){.account-strip{padding-right:10px}.strip-meta{position:static;transform:none;width:100%;justify-content:flex-end;order:2}.meta-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:480px){.account-cell{flex:1 1 108px}.meta-grid{grid-template-columns:1fr}.model-table{font-size:10px}.model-table th,.model-table td{padding-inline:3px}}
</style></head><body><main class="hud" aria-label="Credit HUD"><section class="account-strip" id="account-strip" aria-label="Account silos"><div class="strip-meta"><span id="updated">Updated --:-- UTC</span><span class="legend"><button class="legend-button" type="button" aria-describedby="legend-tip" title="Gauge legend">?</button><span class="legend-tip" id="legend-tip" role="tooltip">Vertical bars: % left only when an allowance is known · credits bars have no ceiling · hatched = Fog (allowance unavailable) · 7d bars in details scale to own peak</span></span></div></section><div class="status-rail" id="status-rail" role="status" aria-live="polite"><span class="rail-accent" aria-hidden="true"></span><span class="recommendation" id="recommendation">Loading…</span></div><section class="drawer" id="account-drawer" aria-label="Account details"></section></main><script>
const gaugeKind=${gaugeKindSource};
const describeAccount=${describeAccountSource};
const make=(tag,className,text)=>{const element=document.createElement(tag);if(className)element.className=className;if(text!==undefined&&text!==null)element.textContent=text;return element};
const number=(value)=>Number(value||0).toLocaleString('en-US');
const compact=(value)=>Number(value||0).toLocaleString('en-US',{notation:'compact',maximumFractionDigits:1});
const tokenTotal=(tokens)=>['input','output','reasoning','cacheRead','cacheWrite'].reduce((sum,key)=>sum+Number(tokens?.[key]||0),0);
let hudData=null;
let openAccountId=null;
let cellButtons=[];
const strip=document.getElementById('account-strip');
const drawer=document.getElementById('account-drawer');
const recommendation=document.getElementById('recommendation');
const rail=document.getElementById('status-rail');
const updated=document.getElementById('updated');

function age(timestamp,now){if(!timestamp)return 'unknown';const parsed=Date.parse(timestamp);if(Number.isNaN(parsed))return 'unknown';const minutes=Math.max(0,Math.round((now-parsed)/60000));if(minutes<1)return 'now';if(minutes<60)return minutes+'m ago';if(minutes<1440)return Math.round(minutes/60)+'h ago';return Math.round(minutes/1440)+'d ago'}
function countdown(timestamp,now){if(!timestamp)return 'reset ?';const parsed=Date.parse(timestamp);if(Number.isNaN(parsed))return 'reset ?';const minutes=Math.round((parsed-now)/60000);if(minutes<=0)return 'reset passed';if(minutes<60)return minutes+'m';if(minutes<1440)return Math.round(minutes/60)+'h';return Math.round(minutes/1440)+'d'}
function stateChip(summary,isError){const chip=make('span','chip '+(isError?'error':summary.state==='fog'?'unavailable':summary.state));chip.append(make('span',null,isError?'!':summary.glyph),make('span',null,isError?'Error':summary.state==='fog'?'Fog / Unavailable':summary.state==='stale'?'Stale':'Observed'));return chip}
function verticalGauge(summary){const gauge=make('span','vertical-gauge '+summary.kind);gauge.setAttribute('aria-hidden','true');const tank=make('span','gauge-tank');if(summary.kind==='quota'){const pct=Math.max(0,Math.min(100,summary.known.remainingPct));const fill=make('span','gauge-fill');fill.style.height=pct+'%';fill.style.background=pct>40?'#34D399':pct>=15?'#F59E0B':'#F87171';tank.append(fill)}gauge.append(tank);return gauge}
function accountButton(account,index,now){const summary=describeAccount(account,now);const button=make('button','account-cell gauge-'+summary.kind);button.type='button';button.dataset.accountId=account.id;button.setAttribute('aria-expanded',String(openAccountId===account.id));button.setAttribute('aria-controls','account-drawer');button.setAttribute('aria-label',account.label+', '+summary.stateLabel+', '+summary.bottom);const identity=make('span','identity');const name=make('span','account-name',account.label);const glyph=make('span','state-glyph state-'+summary.state,summary.glyph);glyph.setAttribute('aria-hidden','true');name.append(glyph,make('span','visually-hidden',' '+summary.stateLabel));const value=summary.kind==='fog'?summary.glyph+' '+summary.bottom:summary.kind==='credits'&&summary.detail?summary.value+' · '+summary.glyph+' '+summary.detail:summary.value;identity.append(name,make('span','gauge-value',value));const chevron=document.createElementNS('http://www.w3.org/2000/svg','svg');chevron.setAttribute('class','chevron');chevron.setAttribute('viewBox','0 0 12 12');chevron.setAttribute('aria-hidden','true');const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M2 4l4 4 4-4');path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.5');chevron.append(path);button.append(verticalGauge(summary),identity,chevron);button.addEventListener('click',()=>toggleDrawer(account.id));button.addEventListener('keydown',(event)=>navigateCells(event,index));return button}
function metaItem(label,value,className){const item=make('div','meta-item'+(className?' '+className:''));item.append(make('div','meta-label',label),make('div','meta-value',value));return item}
function expandedChart(account){const wrap=make('div');const chart=make('div','expanded-chart');chart.setAttribute('role','img');chart.setAttribute('aria-label','Daily token usage for seven UTC days');const peak=Number(account.weekly?.peakTokens||0);for(const day of account.weekly?.days||[]){const col=make('div','day-column');const plot=make('div','day-plot');const bar=make('div','day-bar');bar.style.height=(day.tokens>0&&peak>0?Math.max(2,Math.round(day.tokens/peak*64)):2)+'px';plot.append(bar);col.title=day.date+' UTC: '+number(day.tokens)+' tokens, '+number(day.sessions)+' sessions';col.append(plot,make('div','day-value',number(day.tokens)),make('div','day-label',day.date.slice(5)));chart.append(col)}wrap.append(chart);const quota=account.weekly?.quota;if(account.weekly?.mode==='quota'&&quota){wrap.append(make('div','caption',"Daily usage bars scaled to this account's own 7d peak; per-day allowance history is not recorded. Current "+quota.windowRef+' allowance is '+quota.remainingPct+'% remaining.'))}else{wrap.append(make('div','caption',"Usage bars scaled to this account's own 7d peak; not a share of quota."))}return wrap}
function modelTable(account){const table=make('table','model-table');const head=make('thead');const header=make('tr');for(const label of ['Model','Input','Cached','Output','Reasoning','Total'])header.append(make('th',null,label));head.append(header);const body=make('tbody');const appendRow=(label,tokens,className)=>{const row=make('tr',className);const cached=Number(tokens?.cacheRead||0)+Number(tokens?.cacheWrite||0);for(const value of [label,number(tokens?.input),number(cached),number(tokens?.output),number(tokens?.reasoning),number(tokenTotal(tokens))])row.append(make('td',null,value));body.append(row)};if(account.usage){appendRow('All models',account.usage.tokens,'total');for(const model of account.usage.byModel||[])appendRow((model.provider||'unknown')+' / '+(model.model||'unknown'),model.tokens)}else{const row=make('tr');const cell=make('td',null,'No model usage available');cell.colSpan=6;row.append(cell);body.append(row)}table.append(head,body);return table}
function renderDrawer(account,now){drawer.replaceChildren();if(!account){drawer.classList.remove('open');drawer.removeAttribute('data-account-id');return}const summary=describeAccount(account,now);drawer.classList.add('open');drawer.dataset.accountId=account.id;drawer.setAttribute('aria-label',account.label+' details');const meta=make('div','meta-grid');const allowance=summary.known?summary.known.remainingPct+'% left · '+(account.plan||'plan unknown'):(account.plan||'Allowance unavailable');const allowanceItem=metaItem('Allowance / Plan',allowance,summary.known?'':'fog');const allowanceValue=allowanceItem.querySelector('.meta-value');allowanceValue.append(stateChip(summary,account.status==='unavailable'&&Boolean(account.error)));const provenanceValue=summary.known?.provenance||'unavailable';const provenance=make('span','chip '+(provenanceValue==='observed'?'observed':'unavailable'),provenanceValue);provenance.setAttribute('aria-label','Provenance: '+provenanceValue);allowanceValue.append(provenance);const readingAt=summary.known?.observedAt||account.credits?.observedAt||account.observedAt;const resetText=summary.known?countdown(summary.known.resetAt,now):'reset ?';const usage=account.usage;let sessionText=usage?number(usage.sessionsLast7d)+' sessions · '+number(usage.sessionsLast24h)+' in 24h':'No usage reading';if(typeof usage?.cost==='number')sessionText+=' · $'+usage.cost.toFixed(2);meta.append(allowanceItem,metaItem('Reading age',age(readingAt,now)),metaItem('Reset countdown',resetText),metaItem('7d sessions & cost',sessionText));drawer.append(meta,expandedChart(account),modelTable(account));if(account.status==='unavailable'&&account.error)drawer.append(make('div','error-line','! '+account.error));for(const note of account.notes||[])drawer.append(make('div','notes',note))}
function syncOpenState(focusId){for(const button of cellButtons)button.setAttribute('aria-expanded',String(button.dataset.accountId===openAccountId));const account=hudData?.accounts.find((item)=>item.id===openAccountId);renderDrawer(account||null,Date.parse(hudData?.generatedAt)||Date.now());if(focusId){const button=cellButtons.find((item)=>item.dataset.accountId===focusId);button?.focus()}}
function toggleDrawer(id){openAccountId=openAccountId===id?null:id;syncOpenState()}
function navigateCells(event,index){if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight'&&event.key!=='Escape')return;if(event.key==='Escape'){if(openAccountId){const id=openAccountId;openAccountId=null;syncOpenState(id);event.preventDefault()}return}const direction=event.key==='ArrowRight'?1:-1;const next=(index+direction+cellButtons.length)%cellButtons.length;const nextId=cellButtons[next]?.dataset.accountId;if(openAccountId)openAccountId=nextId;syncOpenState(nextId);event.preventDefault()}
function render(data){hudData=data;const now=Date.parse(data.generatedAt)||Date.now();updated.textContent='Updated '+new Date(now).toISOString().slice(11,16)+' UTC';recommendation.textContent=data.recommendation;recommendation.title=data.recommendation;rail.className='status-rail '+(data.recommendation.startsWith('Route next work to')?'recommended':data.accounts.length===0||data.accounts.every((account)=>gaugeKind(account)==='fog')?'fogged':'advisory');for(const old of strip.querySelectorAll('.account-cell'))old.remove();cellButtons=[];data.accounts.forEach((account,index)=>{const button=accountButton(account,index,now);cellButtons.push(button);strip.insertBefore(button,strip.querySelector('.strip-meta'))});if(!data.accounts.some((account)=>account.id===openAccountId))openAccountId=null;syncOpenState()}
document.addEventListener('pointerdown',(event)=>{if(!openAccountId)return;if(drawer.contains(event.target)||cellButtons.some((button)=>button.contains(event.target)))return;openAccountId=null;syncOpenState()});
document.addEventListener('keydown',(event)=>{if(event.key==='Escape'&&openAccountId){const id=openAccountId;openAccountId=null;syncOpenState(id);event.preventDefault()}});
async function tick(){try{const response=await fetch('/api/hud',{cache:'no-store'});if(!response.ok)throw new Error('HTTP '+response.status);render(await response.json())}catch{recommendation.textContent='HUD server unreachable.';recommendation.title='HUD server unreachable.';rail.className='status-rail advisory'}}
tick();setInterval(tick,30000);
</script></body></html>`;
