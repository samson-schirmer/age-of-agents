import { describe, expect, it, afterEach, beforeAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { WS_PATH, type GameEvent, type HealthResponse, type SimStatus } from '@agent-citadel/shared';
import { startServer } from '../src/server.js';
import { generateTrace } from '../src/simulator/engine.js';
import { projectTrace } from '../src/simulator/project.js';
import { World } from '../src/world.js';

beforeAll(() => {
  process.env.AOA_SOURCES = 'claude';
});
let server: Awaited<ReturnType<typeof startServer>> | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const tokenPath = () => join(mkdtempSync(join(tmpdir(), 'aoa-sim-')), 'session-token');

function collect(ws: WebSocket, events: GameEvent[]): void {
  ws.on('message', (data) => events.push(JSON.parse(String(data)) as GameEvent));
}

describe('demo simulator server integration', () => {
  it('serves simulation metadata and a resyncable, seq-stamped game stream', async () => {
    server = await startServer({
      port: 0,
      demo: true,
      tokenPath: tokenPath(),
      sim: { seed: 7, agents: 5, loopMs: 4000, scenario: 'standard' },
    });
    const health = (await (await fetch(`${server.url}/health`)).json()) as HealthResponse;
    expect(health.ok).toBe(true);
    expect(health.demo).toBe(true);
    expect(health.simulation).toMatchObject({ scenario: 'standard', seed: 7, agents: 5 });
    const status = (await (await fetch(`${server.url}/sim/status`)).json()) as SimStatus;
    expect(status.traceDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(status.usage.gameEventsEmitted).toBeGreaterThan(0);

    const ws = new WebSocket(`${server.url.replace('http', 'ws')}${WS_PATH}?token=${server.token}`);
    const events: GameEvent[] = [];
    collect(ws, events);
    try {
      await new Promise((resolve) => ws.on('open', resolve));
      const knownHeroes = () => {
        const sessions = new Set<string>();
        for (const event of events) {
          if (event.type === 'snapshot') for (const hero of event.heroes) sessions.add(hero.sessionId);
          else if (event.type === 'hero-spawned' || event.type === 'hero-updated') sessions.add(event.hero.sessionId);
          else if (event.type === 'hero-removed') sessions.delete(event.sessionId);
        }
        return sessions.size;
      };
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        const hasTask = events.some((event) => event.type === 'mission-started');
        const uniqueSeqs = new Set(events.filter((e) => e.sim).map((e) => e.sim!.seq));
        if (hasTask && uniqueSeqs.size > 12 && knownHeroes() >= 5) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(events[0]?.type).toBe('snapshot');
      expect(events[0]?.sim).toBeDefined();
      expect(knownHeroes()).toBe(5);
      const gameSeqs = events.filter((event) => event.type !== 'pending-question').map((event) => event.sim?.seq);
      for (const seq of gameSeqs) expect(typeof seq).toBe('number');
      expect(gameSeqs.every((seq, index) => index === 0 || (seq ?? 0) > (gameSeqs[index - 1] ?? 0))).toBe(true);
      expect(gameSeqs.length).toBeGreaterThan(12);

      // A client resync request returns a full snapshot at the current sequence.
      const beforeResync = gameSeqs[gameSeqs.length - 1] ?? 0;
      const resyncSnapshot = new Promise<GameEvent>((resolve) => {
        const handler = (data: WebSocket.RawData) => {
          const event = JSON.parse(String(data)) as GameEvent;
          if (event.type === 'snapshot') {
            ws.off('message', handler);
            resolve(event);
          }
        };
        ws.on('message', handler);
      });
      ws.send(JSON.stringify({ type: 'resync' }));
      const snapshot = await resyncSnapshot;
      expect(snapshot.type).toBe('snapshot');
      expect(snapshot.sim?.seq ?? -1).toBeGreaterThanOrEqual(beforeResync);
      if (snapshot.type === 'snapshot') {
        expect(snapshot.heroes.length).toBe(5);
      }
    } finally {
      ws.terminate();
    }
  }, 10000);

  it('applies duplicate and out-of-order delivery faults at the WebSocket boundary', async () => {
    server = await startServer({
      port: 0,
      demo: true,
      tokenPath: tokenPath(),
      sim: {
        seed: 7,
        agents: 5,
        loopMs: 3000,
        faults: { duplicateEvery: 3, reorderEvery: 5 },
      },
    });
    const status = (await (await fetch(`${server.url}/sim/status`)).json()) as SimStatus;
    expect(status.faults).toContain('duplicateEvery=3');
    expect(status.faults).toContain('reorderEvery=5');
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}${WS_PATH}?token=${server.token}`);
    const seqs: number[] = [];
    ws.on('message', (data) => {
      const event = JSON.parse(String(data)) as GameEvent;
      if (event.type !== 'snapshot' && event.sim) seqs.push(event.sim.seq);
    });
    try {
      await new Promise((resolve) => ws.on('open', resolve));
      const deadline = Date.now() + 2500;
      while (Date.now() < deadline && seqs.length < 60) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(seqs.length).toBeGreaterThan(10);
      expect(new Set(seqs).size).toBeLessThan(seqs.length); // duplicates observed
      expect(seqs.some((seq, index) => index > 0 && seq < seqs[index - 1])).toBe(true); // reorder observed
    } finally {
      ws.terminate();
    }
  }, 10000);
});

describe('scheduled disconnect fault', () => {
  it('closes live WebSocket clients at disconnectAtMs wall-clock times and keeps serving', async () => {
    const started = Date.now();
    server = await startServer({
      port: 0,
      demo: true,
      tokenPath: tokenPath(),
      sim: { seed: 7, agents: 5, loopMs: 10000, faults: { disconnectAtMs: [1200] } },
    });
    const status = (await (await fetch(`${server.url}/sim/status`)).json()) as SimStatus;
    expect(status.faults).toContain('disconnectAt=1200ms');
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}${WS_PATH}?token=${server.token}`);
    try {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      const closedAt = await new Promise<number>((resolve, reject) => {
        if (ws.readyState === WebSocket.CLOSED) {
          resolve(Date.now());
          return;
        }
        const timer = setTimeout(() => reject(new Error('disconnectAtMs did not close the client')), 3000);
        ws.once('close', () => {
          clearTimeout(timer);
          resolve(Date.now());
        });
      });
      expect(closedAt - started).toBeGreaterThanOrEqual(500);
      // The server stays up; a fresh client can connect after the scheduled disconnect.
      const next = new WebSocket(`${server.url.replace('http', 'ws')}${WS_PATH}?token=${server.token}`);
      try {
        const snapshot = await new Promise<GameEvent>((resolve, reject) => {
          next.once('error', reject);
          next.on('message', (data) => {
            const event = JSON.parse(String(data)) as GameEvent;
            if (event.type === 'snapshot') resolve(event);
          });
        });
        expect(snapshot.type).toBe('snapshot');
      } finally {
        next.terminate();
      }
    } finally {
      ws.terminate();
    }
  }, 10000);
});

describe('headless 500-agent load', () => {
  it('generates and projects a 500-agent trace deterministically within a bounded budget', () => {
    const epoch = 1_767_225_600_000;
    const started = performance.now();
    const trace = generateTrace({ seed: 7, agents: 500, loopMs: 10_000, epochMs: epoch });
    const generatedAt = performance.now();
    const world = new World();
    projectTrace(world, trace, epoch);
    const projectedAt = performance.now();
    const snapshot = world.snapshot();
    expect(snapshot.heroes.length).toBe(500);
    expect(trace.summary.events).toBeGreaterThan(1000);
    expect(trace.summary.cases['tool-calls']).toBeGreaterThan(0);
    expect(snapshot.heroes.some((hero) => hero.tokens.input > 0)).toBe(true);
    // Generous ceiling: this catches accidental O(n^2) blowups, not machine noise.
    expect(projectedAt - started).toBeLessThan(15_000);
    console.log(
      `[load] 500 agents: generate ${Math.round(generatedAt - started)} ms, project ${Math.round(projectedAt - generatedAt)} ms, events ${trace.events.length}`,
    );
  }, 30000);
});
