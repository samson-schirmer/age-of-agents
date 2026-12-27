#!/usr/bin/env node
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { loadRegistry, buildHudAsync, checkSignals, DEFAULT_STALE_AFTER_MIN } from './lib.mjs';
import { PAGE } from './ui.mjs';

const HELP = `Credit HUD (Cut 1, read-only)

Usage:
  credit-hud.mjs serve [--config p] [--opencode-db p] [--codex-dir p] [--claude-dir p]... [--label a] [--port n] [--stale-after-min n]
  credit-hud.mjs --check-signals [--config p] [--opencode-db p] [--codex-dir p] [--claude-dir p]... [--label a] [--json]
  credit-hud.mjs --help

Only accounts with "optIn": true (or passed via --opencode-db / --codex-dir / --claude-dir) are listed or read.
--label applies only when exactly one source flag is given.
Copilot quota (config only): copilotQuota.tokenEnvVar names an env var holding a token.
Env: CREDIT_HUD_CONFIG=<path> may be used instead of --config. Binds to 127.0.0.1 only.`;

export function parseArgs(argv) {
  const o = { cmd: null, claudeDirs: [], port: 8791, staleAfterMin: DEFAULT_STALE_AFTER_MIN, json: false, check: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => argv[++i];
    if (a === 'serve') o.cmd = 'serve';
    else if (a === '--config') o.configPath = val();
    else if (a === '--opencode-db') o.dbPath = val();
    else if (a === '--codex-dir') o.codexDir = val();
    else if (a === '--claude-dir') o.claudeDirs.push(val());
    else if (a === '--label') o.label = val();
    else if (a === '--port') o.port = Number(val());
    else if (a === '--stale-after-min') o.staleAfterMin = Number(val());
    else if (a === '--json') o.json = true;
    else if (a === '--check-signals') o.check = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  o.configPath ??= process.env.CREDIT_HUD_CONFIG || undefined;
  return o;
}

export function createHudServer(opts) {
  const entries = loadRegistry(opts);
  return createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0];
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    if (path === '/api/hud') {
      const body = JSON.stringify(await buildHudAsync(entries, { staleAfterMin: opts.staleAfterMin ?? DEFAULT_STALE_AFTER_MIN, ...(opts.hudOptions ?? {}) }));
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body);
    } else if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'" }).end(PAGE);
    } else res.writeHead(404).end('not found');
  });
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help || (!o.cmd && !o.check)) { console.log(HELP); return; }
  if (o.check) {
    const entries = loadRegistry(o);
    const report = checkSignals(entries);
    if (o.json) { console.log(JSON.stringify({ accounts: report }, null, 2)); return; }
    if (!report.length) { console.log('No accounts opted in. Nothing was read.'); return; }
    for (const r of report) {
      console.log(`${r.label} [${r.harness}]: files=${r.filesFound ?? 'n/a'} signals=${r.rateLimitSignals ? JSON.stringify(r.rateLimitSignals) : 'n/a'} copilot=${r.copilotQuota ? `configured=${r.copilotQuota.configured} envVarSet=${r.copilotQuota.envVarSet}` : 'n/a'}`);
      console.log(`${r.label}: readable=${r.readable} sessionTable=${r.sessionTable} sessions=${r.sessionCount ?? 'n/a'} lastActivity=${r.lastActivityAt ?? 'n/a'}`);
      console.log(`  usage columns: ${r.usageColumns.join(', ') || 'none'}`);
      console.log(`  allowance/reset columns: ${r.allowanceColumns.join(', ') || 'none'} -> allowance ${r.allowance}`);
      if (r.error) console.log(`  error: ${r.error}`);
    }
    return;
  }
  const server = createHudServer(o);
  server.listen(o.port, '127.0.0.1', () => console.log(`Credit HUD on http://127.0.0.1:${server.address().port}/`));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main().catch((e) => { console.error(e.message); process.exit(1); });
