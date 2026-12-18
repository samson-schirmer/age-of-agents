import { describe, expect, it, vi } from 'vitest';
import { World } from '../src/world.js';
import { generateTrace } from '../src/simulator/engine.js';
import { applyDeliveryFaults } from '../src/simulator/faults.js';
import { projectTrace, WorldProjector } from '../src/simulator/project.js';
import { createFaultDelivery, SimRunner } from '../src/simulator/runner.js';
import { normalizeConfig } from '../src/simulator/types.js';

const EPOCH = 1_767_225_600_000;

function snapshotState(projector: WorldProjector, world: World): string {
  return JSON.stringify({
    snapshot: world.snapshot(),
    questions: projector.openQuestions().map((q) => q.id),
  });
}

describe('delivery fault injection', () => {
  const trace = generateTrace({ seed: 7, agents: 5, epochMs: EPOCH });
  const faults = normalizeConfig({
    seed: 7,
    agents: 5,
    faults: { duplicateEvery: 7, reorderEvery: 11, delayMs: 30, delayEvery: 13 },
  }).faults;

  it('never loses a source event, duplicates reuse seq, and reordered pairs move ahead', () => {
    const plan = applyDeliveryFaults(trace, faults);
    expect(plan.duplicates).toBeGreaterThan(0);
    expect(plan.reordered).toBeGreaterThan(0);
    expect(plan.delayed).toBeGreaterThan(0);
    const sourceCounts = new Map<number, number>();
    for (const item of plan.items) {
      if (item.duplicate) continue;
      sourceCounts.set(item.event.seq, (sourceCounts.get(item.event.seq) ?? 0) + 1);
    }
    expect([...sourceCounts.keys()].sort((a, b) => a - b)).toEqual(trace.events.map((e) => e.seq));
    expect(plan.items.some((item) => item.duplicate && item.event.seq % 7 === 0)).toBe(true);
    const orderedSeqs = plan.items.filter((item) => !item.duplicate).map((item) => item.event.seq);
    expect(orderedSeqs.some((seq, i) => i > 0 && seq < orderedSeqs[i - 1])).toBe(true);
    expect(plan.items.some((item) => item.delayMs === 30)).toBe(true);
  });

  it('a seq-aware consumer reaches the same state as direct projection, ignoring duplicates and resyncing gaps', () => {
    const plan = applyDeliveryFaults(trace, faults);
    const directWorld = new World();
    const directProjector = projectTrace(directWorld, trace, EPOCH);

    const world = new World();
    const projector = new WorldProjector(world, EPOCH);
    let appliedSeq = -1;
    let duplicatesIgnored = 0;
    let resyncs = 0;
    const bySeq = new Map(trace.events.map((event) => [event.seq, event]));
    const projectUpTo = (upTo: number): void => {
      for (const event of trace.events) {
        if (event.seq > upTo) break;
        if (event.seq > appliedSeq) projector.apply(event);
      }
      appliedSeq = Math.max(appliedSeq, upTo);
    };
    projectUpTo(trace.events[0].seq - 1);
    for (const item of plan.items) {
      const seq = item.event.seq;
      if (seq <= appliedSeq) {
        if (item.duplicate) duplicatesIgnored += 1;
        continue;
      }
      if (seq > appliedSeq + 1) {
        // Snapshot resync catches the client up to the newest emitted event.
        resyncs += 1;
        projectUpTo(seq);
        continue;
      }
      projector.apply(bySeq.get(seq)!);
      appliedSeq = seq;
    }
    expect(duplicatesIgnored).toBeGreaterThan(0);
    expect(resyncs).toBeGreaterThan(0);
    expect(snapshotState(projector, world)).toBe(snapshotState(directProjector, directWorld));
  });
});

describe('live fault delivery channel', () => {
  it('duplicates, holds then reorders, and delays selected events', () => {
    vi.useFakeTimers();
    try {
      const delivered: number[] = [];
      const channel = createFaultDelivery(
        { duplicateEvery: 2, reorderEvery: 3, delayMs: 40, delayEvery: 5 },
        (event) => delivered.push(event.sim?.seq ?? 0),
      );
      const make = (seq: number) => ({
        type: 'transcript-line' as const,
        line: { sessionId: 's', role: 'assistant' as const, text: String(seq), ts: '' },
        sim: { seq, logicalTimeMs: seq, emittedAt: 0 },
      });
      for (let seq = 1; seq <= 6; seq++) channel.send(make(seq));
      // 3 is held until 4 arrives; even sequences duplicate; 5 is delayed; 6 is held.
      expect(delivered).toEqual([1, 2, 2, 4, 4, 3]);
      vi.advanceTimersByTime(40);
      expect(delivered).toEqual([1, 2, 2, 4, 4, 3, 5]);
      vi.advanceTimersByTime(60);
      expect(delivered).toEqual([1, 2, 2, 4, 4, 3, 5, 6, 6]);
      channel.send(make(8));
      expect(delivered.slice(-2)).toEqual([8, 8]);
      // A held tail event is flushed instead of being lost.
      channel.send(make(9));
      vi.advanceTimersByTime(100);
      expect(delivered.slice(-1)).toEqual([9]);
      channel.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SimRunner live loop', () => {
  it('drives the sealed trace, stamps metadata, pauses at pauseAt, and reports usage', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(EPOCH));
    try {
      const world = new World();
      const projector = new WorldProjector(world, EPOCH);
      const runner = new SimRunner(world, projector, {
        seed: 7,
        agents: 5,
        scenario: 'visual',
        pauseAtMs: 4000,
      });
      const seqs: number[] = [];
      world.onEvent((event) => {
        if (event.sim) seqs.push(event.sim.seq);
      });
      runner.start();
      vi.advanceTimersByTime(4100);
      expect(runner.status().paused).toBe(true);
      expect(seqs.length).toBeGreaterThan(0);
      expect(seqs).toEqual(seqs.map((_, index) => index + 1));
      const status = runner.status();
      expect(status.usage.gameEventsEmitted).toBe(seqs.length);
      expect(status.usage.eventsEmitted).toBeGreaterThan(0);
      expect(status.taskOutcomes.succeeded).toBe(0);
      expect(status.taskOutcomes.failed).toBe(1);
      expect(status.taskOutcomes.cancelled).toBe(1);
      expect(world.getHero('sim-agent-0001')?.state).toBe('working');
      expect(world.getHero('sim-agent-0001')?.currentTool).toBe('Bash');
      expect(world.getHero('sim-agent-0002')?.state).toBe('working');
      expect(world.getHero('sim-agent-0002')?.currentTool).toBe('Grep');
      expect(world.getHero('sim-agent-0003')?.state).toBe('error');
      expect(world.getHero('sim-agent-0004')?.state).toBe('working');
      expect(world.getHero('sim-agent-0005')?.state).toBe('idle');
      expect(world.snapshot().peons.length).toBe(1);
      const meta = runner.snapshotMeta();
      expect(meta.sim.seq).toBe(seqs.length);
      runner.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers a simulator approval locally without re-emitting a resolved question twice', () => {
    const world = new World();
    const projector = new WorldProjector(world, EPOCH);
    const events: string[] = [];
    world.onEvent((event) => events.push(event.type));
    const trace = generateTrace({ seed: 7, agents: 5, loopMs: 5000, epochMs: EPOCH });
    const requestIndex = trace.events.findIndex((event) => event.kind === 'approval-requested');
    expect(requestIndex).toBeGreaterThanOrEqual(0);
    for (const event of trace.events.slice(0, requestIndex + 1)) projector.apply(event);
    const requested = trace.events[requestIndex];
    expect(requested.kind).toBe('approval-requested');
    if (requested.kind === 'approval-requested') {
      const id = requested.payload.questionId;
      expect(projector.openQuestions().map((q) => q.id)).toContain(id);
      expect(projector.resolveApproval(id, 'allow')).toBe(true);
      // A later duplicate answer is a no-op and never emits a second resolution.
      expect(projector.resolveApproval(id, 'allow')).toBe(false);
      for (const event of trace.events.slice(requestIndex + 1)) projector.apply(event);
      const resolvedForId = events.filter((type) => type === 'pending-question-resolved').length;
      const requestedTotal = events.filter((type) => type === 'pending-question').length;
      expect(resolvedForId).toBeLessThanOrEqual(requestedTotal);
    }
  });
});
