import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import type { HealthResponse, SimStatus } from '@agent-citadel/shared';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const VIEWPORT = { width: 1440, height: 900 };

export interface DemoServer {
  url: string;
  port: number;
  home: string;
  stop: (options?: { keepHome?: boolean }) => Promise<void>;
  status: () => Promise<SimStatus>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function freePort(): Promise<number> {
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

/** Starts the built CLI server against an isolated HOME, without opening a browser. */
export async function startDemoServer(
  args: string[],
  options: { port?: number; home?: string } = {},
): Promise<DemoServer> {
  if (!existsSync(join(ROOT, 'dist/cli.js'))) {
    throw new Error('dist/cli.js is missing; run npm run build before the E2E suite');
  }
  const port = options.port ?? (await freePort());
  const home = options.home ?? mkdtempSync(join(tmpdir(), 'aoa-e2e-'));
  const child: ChildProcess = spawn(
    process.execPath,
    [join(ROOT, 'dist/cli.js'), '--no-open', '--port', String(port), ...args],
    { cwd: ROOT, env: { ...process.env, HOME: home, AOA_SOURCES: 'claude' }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  child.stdout?.on('data', (chunk) => (log += String(chunk)));
  child.stderr?.on('data', (chunk) => (log += String(chunk)));
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  let healthy = false;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) {
        const body = (await res.json()) as HealthResponse;
        if (body.ok) {
          healthy = true;
          break;
        }
      }
    } catch {
      /* not listening yet */
    }
    await sleep(50);
  }
  if (!healthy) {
    child.kill('SIGKILL');
    rmSync(home, { recursive: true, force: true });
    throw new Error(`Server failed to become healthy: ${log}`);
  }
  return {
    url,
    port,
    home,
    stop: async (stopOptions: { keepHome?: boolean } = {}) => {
      child.kill('SIGTERM');
      await Promise.race([new Promise((resolve) => child.on('exit', resolve)), sleep(3000)]);
      if (child.exitCode === null) child.kill('SIGKILL');
      if (!stopOptions.keepHome) rmSync(home, { recursive: true, force: true });
    },
    status: async () => {
      const res = await fetch(`${url}/sim/status`);
      return (await res.json()) as SimStatus;
    },
  };
}

/** Waits until the simulator has reached its pause point, so later pages see one snapshot. */
export async function waitForServerPaused(server: DemoServer): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if ((await server.status()).paused) return;
    await sleep(100);
  }
  throw new Error('Simulator did not pause in time');
}

/** Waits until the page has an applied snapshot at the server's current sequence. */
export async function waitForPausedScene(page: Page, server: DemoServer, minHeroes: number): Promise<SimStatus> {
  await page.waitForFunction(
    (expected) => {
      const metrics = window.__aoaEval?.metrics();
      return !!metrics && metrics.connected && metrics.sceneReady && metrics.heroes >= expected;
    },
    minHeroes,
    { timeout: 30_000 },
  );
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const status = await server.status();
    if (status.paused) {
      await page.waitForFunction(
        (seq) => (window.__aoaEval?.metrics().appliedSeq ?? -1) >= seq,
        status.seq,
        { timeout: 5000 },
      );
      return status;
    }
    await sleep(100);
  }
  throw new Error('Simulator did not reach its paused state in time');
}

/** Picks a unit whose screen point is actually on the canvas, not under a HUD panel. */
export async function pickClickableUnit(page: Page): Promise<{ id: string; x: number; y: number }> {
  const picked = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    if (!rect) return null;
    const units = window.__aoaEval?.unitPositions() ?? [];
    let best: { id: string; x: number; y: number; spacing: number } | null = null;
    for (const unit of units) {
      if (unit.isPeon) continue;
      const x = rect.left + unit.x;
      const y = rect.top + unit.y;
      if (x < 20 || y < 60 || x > rect.right - 20 || y > rect.bottom - 20) continue;
      const top = document.elementFromPoint(x, y);
      if (top !== canvas) continue;
      // Overlapping sprites hit-test topmost, so prefer a unit with clear space.
      let spacing = Number.POSITIVE_INFINITY;
      for (const other of units) {
        if (other.id === unit.id) continue;
        spacing = Math.min(spacing, Math.hypot(other.x - unit.x, other.y - unit.y));
      }
      if (!best || spacing > best.spacing) best = { id: unit.id, x, y, spacing };
    }
    return best ? { id: best.id, x: best.x, y: best.y } : null;
  });
  if (!picked) throw new Error('No clickable unit found on the canvas');
  return picked;
}


/** Picks up to `count` separated non-peon units that are currently clickable on the canvas. */
export async function pickClickableUnits(
  page: Page,
  count: number,
  excludeIds: string[] = [],
): Promise<{ id: string; x: number; y: number }[]> {
  const picked = await page.evaluate(({ wanted, excluded }) => {
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    if (!rect) return [];
    const units = window.__aoaEval?.unitPositions() ?? [];
    const candidates: { id: string; x: number; y: number; spacing: number }[] = [];
    for (const unit of units) {
      if (unit.isPeon || excluded.includes(unit.id)) continue;
      const x = rect.left + unit.x;
      const y = rect.top + unit.y;
      if (x < 20 || y < 60 || x > rect.right - 20 || y > rect.bottom - 20) continue;
      const top = document.elementFromPoint(x, y);
      if (top !== canvas) continue;
      let spacing = Number.POSITIVE_INFINITY;
      for (const other of units) {
        if (other.id === unit.id) continue;
        spacing = Math.min(spacing, Math.hypot(other.x - unit.x, other.y - unit.y));
      }
      candidates.push({ id: unit.id, x, y, spacing });
    }
    candidates.sort((a, b) => b.spacing - a.spacing);
    return candidates.slice(0, Math.max(0, wanted));
  }, { wanted: count, excluded: excludeIds });
  if (picked.length < count) {
    throw new Error(`Only ${picked.length} clickable units found; needed ${count}`);
  }
  return picked.map(({ id, x, y }) => ({ id, x, y }));
}

/** Waits until the command channel has applied a resync carrying at least `count` agents. */
export async function waitForCommandAgents(page: Page, count: number): Promise<void> {
  await page.waitForFunction(
    (expected) => (window.__aoaEval?.commands().agents.length ?? 0) >= expected,
    count,
    { timeout: 15_000 },
  );
}

/** Waits until the command channel reports connected. */
export async function waitForCommandConnected(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__aoaEval?.commands().connected === true, undefined, {
    timeout: 10_000,
  });
}

/** Reads the server's command gateway state from the page origin. */
export async function fetchCommandStatus(page: Page): Promise<{
  worldId: string;
  revision: number;
  tasks: { taskId: string; state: string; attempt: number; prompt?: string; execution?: string }[];
}> {
  return page.evaluate(async () => (await (await fetch('/command/status')).json()));
}
