export const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Credit HUD</title><style>
:root{color-scheme:dark;--bg:#0f1218;--card:#181d27;--fg:#e8ecf3;--mut:#a9b3c4;--line:#2c3443;--ok:#7ddf9b;--warn:#f2c36b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;padding:20px;max-width:1000px;margin-inline:auto}
h1{font-size:20px;margin:0 0 4px}.sub{color:var(--mut);margin:0 0 16px}
.rec{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--warn);padding:12px 14px;border-radius:6px;margin-bottom:16px;font-weight:600}
.row{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:14px;margin-bottom:12px}
.head{display:flex;flex-wrap:wrap;gap:10px;align-items:center}.alias{font-weight:700;font-size:17px}
.chip{border:1px solid currentColor;border-radius:999px;padding:1px 9px;font-size:12px;font-weight:600}
.c-declared{color:#8fc7ff}.c-observed{color:var(--ok)}.c-unknown,.c-unavailable{color:var(--warn)}
.bar{height:16px;border-radius:4px;border:1px solid var(--line);overflow:hidden;min-width:140px;flex:1;background:#0b0e13}
.fill{height:100%;background:#8fc7ff}.fog{height:100%;background:repeating-linear-gradient(45deg,#3a4354 0 6px,#232a37 6px 12px)}
.pct{font-weight:700;min-width:90px}.mut{color:var(--mut)}
table{border-collapse:collapse;width:100%;margin-top:10px;font-size:13px}th,td{text-align:left;padding:3px 8px 3px 0;border-bottom:1px solid var(--line)}td.n,th.n{text-align:right}
details summary{cursor:pointer;margin-top:8px;color:var(--mut)}summary:focus-visible,button:focus-visible{outline:2px solid #8fc7ff}
.err{color:var(--warn)}
.wk{margin-top:10px}.wkl{font-weight:600;font-size:13px}.chart{display:flex;gap:6px;align-items:flex-end;margin:6px 0 2px}
.col{flex:1;min-width:34px;text-align:center;font-size:12px}.plot{height:56px;display:flex;align-items:flex-end;border-bottom:1px solid var(--line)}
.vb{width:100%;background:#8fc7ff;border-radius:3px 3px 0 0;min-height:2px}.vb.z{background:#5b6578}.col .v{color:var(--fg)}.col .d{color:var(--mut)}
</style></head><body><main><h1>Credit HUD</h1><p class="sub">Read-only, advisory. Accounts are never pooled. <span id="gen"></span></p>
<div class="rec" id="rec" role="status" aria-live="polite">Loading…</div><div id="rows"></div></main><script>
const $=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const n=v=>Number(v).toLocaleString();
function ago(ts,now){if(!ts)return null;const m=Math.max(0,Math.round((now-Date.parse(ts))/60000));return m<1?'just now':m<60?m+'m ago':m<1440?Math.round(m/60)+'h ago':Math.round(m/1440)+'d ago'}
function cd(ts,now){if(!ts)return 'reset unknown';const m=Math.round((Date.parse(ts)-now)/60000);if(m<=0)return 'reset passed';return 'resets in '+(m<60?m+'m':m<1440?Math.round(m/60)+'h':Math.round(m/1440)+'d')}
function weekly(k){const w=$('div','wk');w.append($('div','wkl',k.label));
if(k.note)w.append($('div','mut',k.note));
const c=$('div','chart');c.setAttribute('role','group');c.setAttribute('aria-label','Daily tokens, last 7 days, UTC');
for(const d of k.days){const col=$('div','col');const t=d.date+' UTC: '+n(d.tokens)+' tokens, '+n(d.sessions)+' sessions';col.title=t;col.setAttribute('aria-label',t);col.setAttribute('role','img');
const p=$('div','plot');const b=$('div',d.tokens>0?'vb':'vb z');b.style.height=(k.peakTokens>0?Math.max(2,Math.round(d.tokens/k.peakTokens*56)):2)+'px';p.append(b);
col.append(p,$('div','v',d.tokens.toLocaleString(undefined,{notation:'compact'})),$('div','d',d.date.slice(5)));c.append(col)}
w.append(c,$('div','mut','Dates are UTC days. Bars are tokens per day, never a share of quota.'));return w}
function render(d){const now=Date.parse(d.generatedAt);document.getElementById('gen').textContent='Updated '+d.generatedAt;
document.getElementById('rec').textContent=d.recommendation;const box=document.getElementById('rows');box.replaceChildren();
if(!d.accounts.length){const e=$('div','row');e.append($('strong',null,'No accounts opted in.'),$('p','mut','Nothing is scanned or read. Add an account with optIn: true in a config file (--config) or pass --opencode-db <path>.'));box.append(e);return}
for(const a of d.accounts){const r=$('section','row');r.setAttribute('aria-label',a.label);const h=$('div','head');h.append($('span','alias',a.label));
const w=a.tightest||a.windows[0];const known=w.remainingPct!==null;const stale=known&&w.freshness==='stale';
h.append($('span','pct',known?w.remainingPct+'%':(a.credits?a.credits.display:(a.status!=='ok'?'Unknown · unread':'Allowance unavailable'))));
if(a.plan)h.append($('span','chip c-observed','plan: '+a.plan));
const bar=$('div','bar');bar.setAttribute('role','img');bar.setAttribute('aria-label',known?w.remainingPct+' percent remaining':'allowance unknown');
const f=$('div',known&&!stale?'fill':'fog');if(known&&!stale)f.style.width=w.remainingPct+'%';else if(known){f.style.width=w.remainingPct+'%'}bar.append(f);h.append(bar);
if(stale)h.append($('span','chip c-unknown','Stale'));
const prov=known?w.provenance:(a.credits?'observed':(a.status!=='ok'?'unknown':'unavailable'));h.append($('span','chip c-'+prov,prov));
h.append($('span','mut',ago(known?w.observedAt:(a.credits?a.credits.observedAt:null),now)||'no reading time'),$('span','mut',cd(w.resetAt,now)));r.append(h);
for(const t of a.notes||[])r.append($('div','mut',t));
if(a.unknownWindows.length&&known)r.append($('div','mut','Unknown windows: '+a.unknownWindows.join(', ')));
const u=$('div','mut');u.append($('span','chip c-observed','observed'));
if(a.status!=='ok'){u.append(' ');u.append($('span','err','Unknown · unread — '+a.error));r.append(u);r.append(weekly(a.weekly));box.append(r);continue}
if(!a.usage){r.append(weekly(a.weekly));box.append(r);continue}
else{const x=a.usage;u.append(' usage read '+ago(a.observedAt,now)+' · '+n(x.sessions)+' sessions ('+n(x.sessionsLast24h)+' in 24h, '+n(x.sessionsLast7d)+' in 7d) · '+(typeof x.cost==='number'?'cost '+x.cost.toFixed(2)+' · ':'')+'last activity '+(ago(x.lastActivityAt,now)||'never'));
const t=document.createElement('table');t.innerHTML='<thead><tr><th>Provider / model</th><th class=n>Sessions</th><th class=n>Input</th><th class=n>Output</th><th class=n>Reasoning</th><th class=n>Cache read</th><th class=n>Cache write</th></tr></thead>';const tb=document.createElement('tbody');
const row=(l,s,k)=>{const tr=document.createElement('tr');const c=$('td',null,l);tr.append(c);for(const v of [s,k.input,k.output,k.reasoning,k.cacheRead,k.cacheWrite])tr.append($('td','n',n(v)));tb.append(tr)};
row('All models',x.sessions,x.tokens);for(const m of x.byModel)row(m.provider+' / '+m.model,m.sessions,m.tokens);t.append(tb);
const dt=$('details');dt.append($('summary',null,'Token classes by model'),t);r.append(u,weekly(a.weekly),dt);box.append(r);continue}
r.append(u);box.append(r)}}
async function tick(){try{const r=await fetch('/api/hud',{cache:'no-store'});render(await r.json())}catch(e){document.getElementById('rec').textContent='HUD server unreachable.'}}
tick();setInterval(tick,30000);
</script></body></html>`;
