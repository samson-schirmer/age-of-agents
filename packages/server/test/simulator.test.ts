import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { World } from '../src/world.js';
import { generateTrace } from '../src/simulator/engine.js';
import {
  mergeDeliveryCoverage,
  missingCases,
  replayTrace,
  traceFromScript,
  validateTrace,
} from '../src/simulator/trace.js';
import { applyDeliveryFaults } from '../src/simulator/faults.js';
import { projectTrace } from '../src/simulator/project.js';
import {
  normalizeConfig,
  parseFaultSpec,
  type ScriptedScenario,
  type SimTraceEvent,
} from '../src/simulator/types.js';

const EPOCH = 1_767_225_600_000;
const AGENT_PRESETS = [5, 20, 100, 500] as const;
const fixture = (name: string): string => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

function traceFor(agents: number, seed = 7, extra: Record<string, unknown> = {}) {
  return generateTrace({ seed, agents, epochMs: EPOCH, ...extra });
}

function taskIds(events: SimTraceEvent[], kind: 'task-started' | 'task-assigned'): string[] {
  return events
    .filter((event) => event.kind === kind)
    .map((event) => (event.kind === 'task-started' ? event.payload.taskId : event.kind === 'task-assigned' ? event.payload.taskId : ''));
}

describe('seeded simulator determinism', () => {
  it('same seed and config reproduce identical order, payloads and digest across presets', () => {
    for (const agents of AGENT_PRESETS) {
      const first = traceFor(agents, 7);
      const second = traceFor(agents, 7);
      expect(second.digest).toBe(first.digest);
      expect(second.events).toEqual(first.events);
      expect(second.summary).toEqual(first.summary);
    }
  });

  it('a different seed produces a different trace', () => {
    const a = traceFor(5, 7);
    const b = traceFor(5, 8);
    expect(b.digest).not.toBe(a.digest);
  });

  it('matches the pinned golden digests recorded for this generator version', () => {
    const golden = JSON.parse(readFileSync(fixture('sim-digests.json'), 'utf8')) as Record<string, string>;
    for (const agents of ['5', '20', '100', '500']) {
      expect(traceFor(Number(agents), 7).digest).toBe(golden[agents]);
    }
  });

  it('separation of logical time from wall time: repeated generation never consults Date or Math.random', () => {
    const originalNow = Date.now;
    const originalRandom = Math.random;
    Date.now = () => {
      throw new Error('simulator must not read the wall clock');
    };
    Math.random = () => {
      throw new Error('simulator must not use Math.random');
    };
    try {
      const trace = traceFor(5, 7);
      expect(trace.events.length).toBeGreaterThan(0);
    } finally {
      Date.now = originalNow;
      Math.random = originalRandom;
    }
  });

  it('iteration changes ids but stays deterministic for the same iteration', () => {
    const a = generateTrace({ seed: 7, agents: 5, iteration: 1, epochMs: EPOCH });
    const b = generateTrace({ seed: 7, agents: 5, iteration: 1, epochMs: EPOCH });
    const zero = traceFor(5, 7);
    expect(a.digest).toBe(b.digest);
    expect(a.digest).not.toBe(zero.digest);
    expect(a.events.some((event) => event.taskId?.includes('-1-') ?? false)).toBe(true);
  });
});

describe('simulator summary accounting and fault knobs', () => {
  it('resource summary sums each agent latest payload instead of the single largest event', () => {
    const trace = traceFor(5, 7);
    expect(trace.summary.tokens).toEqual({ input: 279387, output: 71421, context: 910481 });
    expect(trace.summary.tokens.context).toBeGreaterThan(200_000);
  });

  it('engine burst and ambiguous-ack knobs shape the trace events', () => {
    const base = generateTrace({ seed: 7, agents: 4, loopMs: 2500, epochMs: EPOCH });
    const faulted = generateTrace({
      seed: 7,
      agents: 4,
      loopMs: 2500,
      epochMs: EPOCH,
      faults: { burstEveryMs: 1000, burstSize: 4, ambiguousAckEvery: 2 },
    });
    const bursts = faulted.events.filter((event) => event.kind === 'burst');
    expect(bursts.map((event) => event.payload)).toEqual([
      { burstId: 'sim-fault-burst-0-1', size: 4 },
      { burstId: 'sim-fault-burst-0-2', size: 4 },
    ]);
    expect(faulted.summary.burstEvents).toBe(8);
    expect(faulted.summary.cases['event-bursts']).toBe(2);
    expect(base.events.some((event) => event.kind === 'receipt-ambiguous')).toBe(false);
    const ambiguous = faulted.events.filter((event) => event.kind === 'receipt-ambiguous');
    expect(ambiguous).toHaveLength(3);
    expect(ambiguous.every((event) => event.payload.reason === 'ack-timeout')).toBe(true);
    expect(new Set(ambiguous.map((event) => event.agentId))).toEqual(
      new Set(['sim-agent-0002', 'sim-agent-0004']),
    );
    expect(faulted.summary.cases['ambiguous-acknowledgements']).toBe(5);
  });

  it('sim:replay CLI normalizes faults and applies them to both trace generation and delivery', () => {
    const cli = fileURLToPath(new URL('../src/simulator/cli.ts', import.meta.url));
    const root = fileURLToPath(new URL('../../..', import.meta.url));
    const run = (args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', cli, ...args], {
        cwd: root,
        encoding: 'utf8',
      });
    const ok = run([
      '--agents', '4',
      '--loop-ms', '2500',
      '--faults', 'duplicateEvery=5,reorderEvery=7,burstEveryMs=1000,burstSize=4,ambiguousAckEvery=2',
      '--json',
    ]);
    expect(ok.status, ok.stderr).toBe(0);
    const report = JSON.parse(ok.stdout) as {
      summary: { burstEvents: number; cases: Record<string, number> };
      coverage: Record<string, number>;
      missingCases: string[];
    };
    expect(report.summary.burstEvents).toBe(8);
    expect(report.summary.cases['event-bursts']).toBe(2);
    expect(report.summary.cases['ambiguous-acknowledgements']).toBe(5);
    expect(report.coverage['duplicate-delivery']).toBe(16);
    expect(report.coverage['out-of-order-delivery']).toBe(24);
    expect(report.missingCases).not.toContain('duplicate-delivery');
    expect(report.missingCases).not.toContain('out-of-order-delivery');

    const badDuplicate = run(['--agents', '4', '--faults', 'duplicateEvery=1']);
    expect(badDuplicate.status).not.toBe(0);
    expect(badDuplicate.stderr).toContain('faults.duplicateEvery must be >= 2');
    const badDelay = run(['--agents', '4', '--faults', 'delayEvery=5']);
    expect(badDelay.status).not.toBe(0);
    expect(badDelay.stderr).toContain('faults.delayEvery requires faults.delayMs > 0');
  });
});

describe('simulator coverage across 5/20/100/500 agents', () => {
  for (const agents of AGENT_PRESETS) {
    it(`${agents} agents covers every workload case once delivery faults are included`, () => {
      const faults = normalizeConfig({
        seed: 7,
        agents,
        epochMs: EPOCH,
        faults: { duplicateEvery: 11, reorderEvery: 13, delayMs: 25, delayEvery: 17 },
      }).faults;
      const trace = traceFor(agents, 7);
      const plan = applyDeliveryFaults(trace, faults);
      const merged = mergeDeliveryCoverage(trace.summary.cases, plan.counts);
      expect(missingCases(merged)).toEqual([]);
      expect(validateTrace(trace)).toEqual({ ok: true, errors: [] });
      expect(trace.summary.agents).toBe(agents);
      expect(trace.summary.tasks.started).toBeGreaterThanOrEqual(agents);
      expect(trace.summary.tasks.succeeded).toBeGreaterThan(0);
      expect(trace.summary.tasks.failed).toBeGreaterThan(0);
      expect(trace.summary.tasks.cancelled).toBeGreaterThan(0);
      expect(trace.summary.burstEvents).toBeGreaterThan(0);
    });
  }

  it('keeps English user-facing text (no localized strings in the payload players read)', () => {
    const polish = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
    const trace = traceFor(5, 7);
    const texts: string[] = [];
    for (const event of trace.events) {
      if (event.kind === 'transcript') texts.push(event.payload.text);
      if (event.kind === 'mission-started') texts.push(event.payload.prompt, event.payload.taskId);
      if (event.kind === 'agent-spawned') texts.push(event.payload.title);
    }
    expect(texts.filter((text) => polish.test(text))).toEqual([]);
  });
});

describe('simulator properties', () => {
  // Seeded property loop: each seed explores a different interleaving of roles,
  // delays and faults. Invariants below are checked against the actual trace.
  const seeds = Array.from({ length: 24 }, (_, i) => i + 1);

  it('every started task was assigned, never starts twice, and stays within maxConcurrency', () => {
    for (const seed of seeds) {
      const agents = [5, 20, 100][seed % 3];
      const trace = generateTrace({ seed, agents, epochMs: EPOCH });
      const assigned = taskIds(trace.events, 'task-assigned');
      const started = taskIds(trace.events, 'task-started');
      expect(new Set(started).size).toBe(started.length);
      for (const id of started) expect(assigned).toContain(id);
      let active = 0;
      let peak = 0;
      for (const event of trace.events) {
        if (event.kind === 'task-started') active += 1;
        else if (event.kind === 'mission-finished') active -= 1;
        expect(active).toBeGreaterThanOrEqual(0);
        peak = Math.max(peak, active);
      }
      expect(peak).toBeLessThanOrEqual(
        normalizeConfig({ seed, agents, epochMs: EPOCH }).maxConcurrency,
      );
    }
  });

  it('every task has at most one attempt per dispatch and paired approval markers', () => {
    for (const seed of seeds.slice(0, 12)) {
      const trace = generateTrace({ seed, agents: 20, epochMs: EPOCH });
      const started = taskIds(trace.events, 'task-started');
      for (const id of started) {
        const startedCount = trace.events.filter(
          (event) => event.kind === 'task-started' && event.payload.taskId === id,
        ).length;
        expect(startedCount).toBe(1);
      }
      const requested = trace.events
        .filter((event) => event.kind === 'approval-requested')
        .map((event) => (event.kind === 'approval-requested' ? event.payload.questionId : ''));
      const resolved = trace.events
        .filter((event) => event.kind === 'approval-resolved')
        .map((event) => (event.kind === 'approval-resolved' ? event.payload.questionId : ''));
      expect(new Set(requested).size).toBe(requested.length);
      expect(resolved.filter((id) => !requested.includes(id))).toEqual([]);
    }
  });

  it('resource accounting is monotonic, non-negative and bounded by the context window', () => {
    for (const seed of seeds.slice(0, 12)) {
      const trace = generateTrace({ seed, agents: 20, epochMs: EPOCH });
      const byAgent = new Map<string, { input: number; output: number; context: number; window: number }>();
      for (const event of trace.events) {
        if (event.kind !== 'resource' || !event.agentId) continue;
        const prev = byAgent.get(event.agentId) ?? { input: 0, output: 0, context: 0, window: event.payload.contextWindowTokens };
        const p = event.payload;
        expect(p.inputTokens).toBeGreaterThanOrEqual(prev.input);
        expect(p.outputTokens).toBeGreaterThanOrEqual(prev.output);
        expect(p.contextTokens).toBeGreaterThanOrEqual(prev.context);
        expect(p.contextTokens).toBeLessThanOrEqual(p.contextWindowTokens);
        expect(p.inputTokens).toBeGreaterThanOrEqual(0);
        expect(p.outputTokens).toBeGreaterThanOrEqual(0);
        byAgent.set(event.agentId, {
          input: p.inputTokens,
          output: p.outputTokens,
          context: p.contextTokens,
          window: p.contextWindowTokens,
        });
      }
      expect(byAgent.size).toBeGreaterThan(0);
    }
  });

  it('event bursts stay bounded and every burst marker accounts for its declared size', () => {
    for (const seed of seeds.slice(0, 8)) {
      const agents = [5, 20, 100][seed % 3];
      const trace = generateTrace({ seed, agents, scenario: 'bursts', epochMs: EPOCH });
      for (const event of trace.events) {
        if (event.kind !== 'burst') continue;
        expect(event.payload.size).toBeGreaterThanOrEqual(5);
        expect(event.payload.size).toBeLessThanOrEqual(Math.max(25, 8));
        expect(trace.summary.burstEvents).toBeGreaterThanOrEqual(event.payload.size);
      }
      expect(trace.summary.cases['event-bursts']).toBeGreaterThan(1);
    }
  });
});

describe('scripted replay and contracts', () => {
  it('compiles and replays the checked-in script deterministically', () => {
    const script = JSON.parse(readFileSync(fixture('scripted-demo.json'), 'utf8')) as ScriptedScenario;
    const first = traceFromScript(script);
    const second = traceFromScript(script);
    expect(first.digest).toBe(second.digest);
    expect(validateTrace(first)).toEqual({ ok: true, errors: [] });
    const seen: number[] = [];
    const count = replayTrace(first, (event) => seen.push(event.seq));
    expect(count).toBe(first.events.length);
    expect(seen).toEqual(first.events.map((_, index) => index));
    expect(first.summary.tasks.succeeded).toBe(1);
    expect(first.summary.tasks.cancelled).toBe(1);
    const world = new World();
    projectTrace(world, first, EPOCH);
    const snapshot = world.snapshot();
    expect(Object.keys(snapshot.heroes).length).toBe(2);
    expect(snapshot.heroes.find((h) => h.sessionId === 'sim-agent-0001')?.tokens).toEqual({
      input: 1200,
      output: 320,
    });
    expect(snapshot.heroes.find((h) => h.sessionId === 'sim-agent-0002')?.state).toBe('idle');
  });

  it('rejects malformed traces and scripts at the boundary', () => {
    const trace = traceFor(5, 7);
    expect(validateTrace({ ...trace, schema: 2 }).ok).toBe(false);
    expect(validateTrace({ ...trace, digest: 'deadbeef' }).ok).toBe(false);
    const badSeq = structuredClone(trace);
    badSeq.events[1].seq = badSeq.events[0].seq;
    expect(validateTrace(badSeq).ok).toBe(false);
    const badTime = structuredClone(trace);
    badTime.events[1].logicalTimeMs = badTime.events[0].logicalTimeMs - 1;
    expect(validateTrace(badTime).ok).toBe(false);
    const badKind = structuredClone(trace) as unknown as { events: { kind: string }[] };
    badKind.events[0].kind = 'made-up';
    expect(validateTrace(badKind).ok).toBe(false);
    expect(() =>
      traceFromScript({
        schema: 1,
        name: 'bad',
        steps: [{ at: -1, kind: 'delay', payload: { delayMs: 1, reason: 'x' } }],
      }),
    ).toThrow();
    expect(() =>
      traceFromScript({
        schema: 1,
        name: 'bad',
        steps: [{ at: 0, kind: 'nope' as never, payload: {} }],
      }),
    ).toThrow();
    expect(() => normalizeConfig({ seed: 1, agents: 0 })).toThrow();
    expect(() => normalizeConfig({ seed: 1, agents: 501 })).toThrow();
    expect(() => normalizeConfig({ seed: 1.5, agents: 5 })).toThrow();
    expect(() => normalizeConfig({ seed: 1, agents: 5, scenario: 'other' as never })).toThrow();
    expect(() => normalizeConfig({ seed: 1, agents: 5, faults: { duplicateEvery: 1 } })).toThrow();
    expect(parseFaultSpec('duplicateEvery=7,reorderEvery=11,disconnectAt=2500|6000')).toEqual({
      duplicateEvery: 7,
      reorderEvery: 11,
      disconnectAtMs: [2500, 6000],
    });
    expect(() => parseFaultSpec('unknown=1')).toThrow();
  });

  it('current trace actually hits every required failure/fault kind', () => {
    const trace = traceFor(5, 7);
    const kinds = new Set(trace.events.map((event) => event.kind));
    for (const required of [
      'task-assigned',
      'command-acknowledged',
      'task-queued',
      'task-started',
      'task-cancelled',
      'receipt-ambiguous',
      'receipt-reconciled',
      'provider-disconnected',
      'provider-reconnected',
      'delay',
      'burst',
      'approval-requested',
      'approval-resolved',
      'subagent-spawned',
      'subagent-updated',
      'subagent-completed',
      'tool-call',
      'resource',
      'mission-started',
      'mission-finished',
      'transcript',
    ] as const) {
      expect(kinds.has(required), `missing trace kind ${required}`).toBe(true);
    }
  });
});
