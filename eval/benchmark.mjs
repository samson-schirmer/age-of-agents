#!/usr/bin/env node
// Performance/load benchmark runner for the demo simulator.
// Measures FPS, frame time, memory, event lag, throughput, CPU and GPU at
// 20/100/500 simulated agents using the built app and installed Google Chrome.

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateGates, formatGateReport } from './perf-gate.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VIEWPORT = { width: 1440, height: 900 };
const DEFAULTS = {
  agents: [20, 100, 500],
  seed: 7,
  durationMs: 6000,
  warmupMs: 1500,
  loopMs: 60000,
  port: 0,
  out: join(ROOT, 'eval/results/benchmark-latest.json'),
  baseline: join(ROOT, 'docs/command-mode/baselines/benchmark-baseline.json'),
  gates: join(ROOT, 'eval/perf-gates.json'),
};

function parseArgs(argv) {
  const opts = { ...DEFAULTS, skipBuild: false, gate: false, saveBaseline: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--agents') opts.agents = next().split(',').map((v) => Number(v.trim()));
    else if (arg === '--seed') opts.seed = Number(next());
    else if (arg === '--duration-ms') opts.durationMs = Number(next());
    else if (arg === '--warmup-ms') opts.warmupMs = Number(next());
    else if (arg === '--loop-ms') opts.loopMs = Number(next());
    else if (arg === '--out') opts.out = next();
    else if (arg === '--baseline') opts.baseline = next();
    else if (arg === '--gates') opts.gates = next();
    else if (arg === '--skip-build') opts.skipBuild = true;
    else if (arg === '--gate' || arg === '--check-baseline') opts.gate = true;
    else if (arg === '--save-baseline') opts.saveBaseline = true;
    else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node eval/benchmark.mjs [--agents 20,100,500] [--seed 7] [--duration-ms 6000]\n' +
          '       [--warmup-ms 1500] [--out file] [--baseline file] [--gates file]\n' +
          '       [--gate] [--save-baseline] [--skip-build]',
      );
      process.exit(0);
    } else throw new Error(`Unknown option: ${arg}`);
  }
  for (const agents of opts.agents) {
    if (!Number.isInteger(agents) || agents < 1 || agents > 500) throw new Error(`Invalid agents: ${agents}`);
  }
  return opts;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function parseCpuTime(text) {
  // ps TIME is [[dd-]hh:]mm:ss[.cc]
  let days = 0;
  let rest = text.trim();
  if (rest.includes('-')) {
    const [d, r] = rest.split('-');
    days = Number(d);
    rest = r;
  }
  const parts = rest.split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return days * 86400 + parts[0] * 60 + parts[1];
  if (parts.length === 3) return days * 86400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function processTable() {
  const out = execFileSync('ps', ['-axo', 'pid,ppid,rss,time'], { encoding: 'utf8' });
  const rows = new Map();
  for (const line of out.split('\n').slice(1)) {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)$/);
    if (!match) continue;
    rows.set(Number(match[1]), {
      pid: Number(match[1]),
      ppid: Number(match[2]),
      rssKb: Number(match[3]),
      cpuSec: parseCpuTime(match[4]),
    });
  }
  return rows;
}

function descendants(rows, rootPid) {
  const children = new Map();
  for (const row of rows.values()) {
    if (!children.has(row.ppid)) children.set(row.ppid, []);
    children.get(row.ppid).push(row.pid);
  }
  const seen = new Set();
  const stack = [rootPid];
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid) || !rows.has(pid)) continue;
    seen.add(pid);
    for (const child of children.get(pid) ?? []) stack.push(child);
  }
  return seen;
}

function treeMetrics(rows, pids) {
  let rssMb = 0;
  let cpuSec = 0;
  for (const pid of pids) {
    const row = rows.get(pid);
    if (!row) continue;
    rssMb += row.rssKb / 1024;
    cpuSec += row.cpuSec;
  }
  return { rssMb: Math.round(rssMb * 10) / 10, cpuSec };
}

function sampleGpuUtilization() {
  try {
    const out = execFileSync('ioreg', ['-r', '-d', '1', '-c', 'IOAccelerator'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const values = [...out.matchAll(/"Device Utilization %"=(\d+)/g)].map((m) => Number(m[1]));
    return values.length ? Math.max(...values) : null;
  } catch {
    return null;
  }
}

function frameStats(timestamps) {
  const deltas = [];
  for (let i = 1; i < timestamps.length; i++) deltas.push(timestamps[i] - timestamps[i - 1]);
  if (deltas.length === 0) {
    return { avgFps: 0, p50FrameMs: 0, p95FrameMs: 0, p99FrameMs: 0, minFrameMs: 0, maxFrameMs: 0, frames: 0, framesOverBudget: 0 };
  }
  const sorted = [...deltas].sort((a, b) => a - b);
  const pick = (pct) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1))];
  const round = (n) => Math.round(n * 100) / 100;
  const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
  return {
    frames: timestamps.length,
    avgFps: round(1000 / mean),
    p50FrameMs: round(pick(50)),
    p95FrameMs: round(pick(95)),
    p99FrameMs: round(pick(99)),
    minFrameMs: round(sorted[0]),
    maxFrameMs: round(sorted[sorted.length - 1]),
    framesOverBudget: deltas.filter((d) => d > 16.7).length,
    budgetMs: 16.7,
  };
}

async function waitForHealth(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return await res.json();
    } catch {
      /* not listening yet */
    }
    await sleep(50);
  }
  throw new Error(`Server at ${url} did not become healthy within ${timeoutMs} ms`);
}

async function runLevel({ agents, seed, durationMs, warmupMs, loopMs, chromium }) {
  const port = await freePort();
  const home = mkdtempSync(join(tmpdir(), `aoa-bench-${agents}-`));
  const server = spawn(
    process.execPath,
    [join(ROOT, 'dist/cli.js'), '--demo', '--no-open', '--port', String(port), '--agents', String(agents), '--seed', String(seed), '--loop-ms', String(loopMs)],
    { cwd: ROOT, env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let serverLog = '';
  server.stdout.on('data', (chunk) => (serverLog += String(chunk)));
  server.stderr.on('data', (chunk) => (serverLog += String(chunk)));
  let browser;
  try {
    const url = `http://127.0.0.1:${port}`;
    const health = await waitForHealth(url, 30000);
    if (!health.simulation || health.simulation.agents !== agents) {
      throw new Error(`Server did not start the expected simulation: ${JSON.stringify(health)}`);
    }
    browser = await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--enable-precise-memory-info'],
    });
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.setDefaultTimeout(180000);
    await page.goto(`${url}/?eval=1`, { waitUntil: 'domcontentloaded' });

    await page.waitForFunction(
      (expected) => {
        const hook = window.__aoaEval;
        if (!hook) return false;
        const m = hook.metrics();
        return m.sceneReady && m.heroes >= expected && m.connected;
      },
      agents,
      { timeout: 180000 },
    );
    await sleep(warmupMs);
    await page.evaluate(() => window.__aoaEval.resetMetrics());

    const rowsStart = processTable();
    const serverPids = descendants(rowsStart, server.pid);
    const allPids = descendants(rowsStart, process.pid);
    const browserPids = new Set([...allPids].filter((pid) => !serverPids.has(pid) && pid !== process.pid));
    const startServer = treeMetrics(rowsStart, serverPids);
    const startBrowser = treeMetrics(rowsStart, browserPids);
    const startWall = Date.now();
    const gpuBefore = sampleGpuUtilization();

    const framePromise = page.evaluate(
      (duration) =>
        new Promise((resolve) => {
          const timestamps = [];
          const start = performance.now();
          const frame = (t) => {
            timestamps.push(t);
            if (t - start < duration) requestAnimationFrame(frame);
            else resolve(timestamps);
          };
          requestAnimationFrame(frame);
        }),
      durationMs,
    );

    let peakServerRss = startServer.rssMb;
    let peakBrowserRss = startBrowser.rssMb;
    const gpuSamples = [];
    let samples = 0;
    let ended = false;
    framePromise.finally(() => {
      ended = true;
    });
    while (!ended) {
      await sleep(300);
      samples += 1;
      const rows = processTable();
      const sm = treeMetrics(rows, serverPids);
      const bm = treeMetrics(rows, browserPids);
      peakServerRss = Math.max(peakServerRss, sm.rssMb);
      peakBrowserRss = Math.max(peakBrowserRss, bm.rssMb);
      if (samples % 3 === 0) {
        const gpu = sampleGpuUtilization();
        if (gpu !== null) gpuSamples.push(gpu);
      }
      if (samples > 400) break;
    }
    const frames = await framePromise;
    const endWall = Date.now();
    const wallSec = Math.max(0.001, (endWall - startWall) / 1000);
    const rowsEnd = processTable();
    const endServer = treeMetrics(rowsEnd, serverPids);
    const endBrowser = treeMetrics(rowsEnd, browserPids);
    const gpuAfter = sampleGpuUtilization();
    if (gpuAfter !== null) gpuSamples.push(gpuAfter);

    await sleep(300);
    const metrics = await page.evaluate(() => window.__aoaEval.metrics());
    const heap = await page.evaluate(() =>
      performance.memory
        ? {
            usedMb: Math.round((performance.memory.usedJSHeapSize / 1048576) * 100) / 100,
            totalMb: Math.round((performance.memory.totalJSHeapSize / 1048576) * 100) / 100,
          }
        : null,
    );
    const webgl = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl');
      if (!gl) return null;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      };
    });
    const statusRes = await fetch(`${url}/sim/status`);
    const status = await statusRes.json();

    const frame = frameStats(frames);
    const gpuValues = gpuSamples.filter((v) => Number.isFinite(v));
    const appliedInWindow = Math.max(0, metrics.applied);
    return {
      agents,
      seed,
      scenario: 'standard',
      viewport: VIEWPORT,
      durationMs,
      wallSec: Math.round(wallSec * 100) / 100,
      trace: {
        digest: status.traceDigest,
        traceEvents: status.traceEvents,
        eventsEmitted: status.usage.eventsEmitted,
        gameEventsEmitted: status.usage.gameEventsEmitted,
      },
      fps: frame,
      eventLag: {
        appliedInWindow,
        throughputPerSec: Math.round((appliedInWindow / wallSec) * 10) / 10,
        applyLag: metrics.applyLag,
        renderLag: metrics.renderLag,
        backlogEnd: Math.max(0, status.seq - metrics.appliedSeq),
        duplicatesIgnored: metrics.duplicatesIgnored,
        gapsDetected: metrics.gapsDetected,
        resyncsRequested: metrics.resyncsRequested,
      },
      memory: {
        jsHeapUsedMb: heap?.usedMb ?? null,
        jsHeapTotalMb: heap?.totalMb ?? null,
        serverRssMb: endServer.rssMb,
        peakServerRssMb: Math.round(peakServerRss * 10) / 10,
        browserRssMb: endBrowser.rssMb,
        peakBrowserRssMb: Math.round(peakBrowserRss * 10) / 10,
      },
      cpu: {
        serverPercent: Math.round(((endServer.cpuSec - startServer.cpuSec) / wallSec) * 1000) / 10,
        browserPercent: Math.round(((endBrowser.cpuSec - startBrowser.cpuSec) / wallSec) * 1000) / 10,
      },
      gpu: {
        webgl,
        utilizationPercent: gpuValues.length ? Math.round(gpuValues.reduce((a, b) => a + b, 0) / gpuValues.length) : null,
        samples: gpuValues.length,
        note: 'Device Utilization % from IOAccelerator; headless Chrome may stay on software rendering',
      },
      taskOutcomes: status.taskOutcomes,
      heroes: metrics.heroes,
      errors: serverLog ? serverLog.split('\n').filter((line) => /error/i.test(line)).slice(0, 5) : [],
    };
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
    server.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => server.on('exit', resolve)),
      sleep(3000).then(() => server.kill('SIGKILL')),
    ]);
    rmSync(home, { recursive: true, force: true });
  }
}

function summarizeTable(result) {
  const lines = [];
  lines.push(
    'agents | FPS | p95 ms | frames | heap MB | server MB | browser MB | lag p95 ms | events/s | CPU % srv/brw | GPU %',
  );
  for (const [level, m] of Object.entries(result.levels)) {
    lines.push(
      [
        level,
        m.fps.avgFps.toFixed(1),
        m.fps.p95FrameMs.toFixed(1),
        m.fps.frames,
        m.memory.jsHeapUsedMb ?? '-',
        m.memory.serverRssMb,
        m.memory.browserRssMb,
        m.eventLag.renderLag.p95Ms.toFixed(1),
        m.eventLag.throughputPerSec,
        `${m.cpu.serverPercent}/${m.cpu.browserPercent}`,
        m.gpu.utilizationPercent ?? 'n/a',
      ].join(' | '),
    );
  }
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.skipBuild) {
    const build = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (build.status !== 0) throw new Error('npm run build failed');
  }
  if (!existsSync(join(ROOT, 'dist/cli.js')) || !existsSync(join(ROOT, 'dist/web/index.html'))) {
    throw new Error('dist/ is missing; run npm run build first');
  }
  const { chromium } = await import('@playwright/test');
  const os = await import('node:os');
  const levels = {};
  for (const agents of opts.agents) {
    process.stdout.write(`Benchmarking ${agents} simulated agents...\n`);
    levels[String(agents)] = await runLevel({ ...opts, agents, chromium });
  }
  const browserVersion = levels[String(opts.agents[0])] ? 'Google Chrome (channel)' : 'unknown';
  const result = {
    schema: 1,
    generatedAt: new Date().toISOString(),
    machine: {
      cpu: os.cpus()[0]?.model ?? 'unknown',
      memGb: Math.round(os.totalmem() / 1e9),
      os: `${os.platform()} ${os.release()}`,
      node: process.version,
      chrome: browserVersion,
    },
    method: {
      browser: 'Playwright chromium with installed Google Chrome channel, headless, 1440x900, device scale 1',
      frameTiming: 'requestAnimationFrame deltas over durationMs after warmup',
      eventLag: 'server emittedAt to client apply and next animation frame',
      memory: 'performance.memory JS heap + ps RSS of server and browser process trees',
      cpu: 'ps cumulative CPU time delta over measurement window',
      gpu: 'WebGL renderer string + IOAccelerator Device Utilization % samples',
      workload: 'seeded standard simulator loop (deterministic trace order)',
    },
    seed: opts.seed,
    durationMs: opts.durationMs,
    levels,
    targets: {
      fpsAt20: { fps: 60, p95FrameMs: 16.7 },
      eventLagP95Ms: 150,
    },
  };
  if (opts.saveBaseline) {
    mkdirSync(dirname(opts.baseline), { recursive: true });
    writeFileSync(opts.baseline, `${JSON.stringify(result, null, 2)}\n`);
    process.stdout.write(`Baseline written to ${opts.baseline}\n`);
  }
  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`${summarizeTable(result)}\n`);
  process.stdout.write(`Results written to ${opts.out}\n`);
  if (opts.gate) {
    const gates = JSON.parse(readFileSync(opts.gates, 'utf8'));
    const baseline = JSON.parse(readFileSync(opts.baseline, 'utf8'));
    const verdict = evaluateGates(result, baseline, gates);
    process.stdout.write(`${formatGateReport(verdict)}\n`);
    if (!verdict.ok) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack ?? err.message : String(err));
  process.exitCode = 1;
});
