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
      const mission = world.snapshot().missions.find((item) => item.id === requested.taskId);
      expect(mission?.status).toBe('completed');
    }
  });
});

describe('simulated approval choices', () => {
  it('honors a UI deny by failing the mission, recording the denial and suppressing the trace allow path', () => {
    const trace = generateTrace({ seed: 7, agents: 5, loopMs: 3000, epochMs: EPOCH });
    const requestIndex = trace.events.findIndex((event) => event.kind === 'approval-requested');
    const requested = trace.events[requestIndex];
    expect(requested.kind).toBe('approval-requested');
    if (requested.kind !== 'approval-requested' || !requested.taskId) return;
    const taskId = requested.taskId;

    const runDeny = () => {
      const world = new World();
      const projector = new WorldProjector(world, EPOCH);
      const eventLog: string[] = [];
      world.onEvent((event) => eventLog.push(event.type));
      for (const event of trace.events.slice(0, requestIndex + 1)) projector.apply(event);
      const id = requested.payload.questionId;
      expect(projector.openQuestions().map((q) => q.id)).toContain(id);
      expect(projector.resolveApproval(id, 'deny')).toBe(true);
      expect(projector.resolveApproval(id, 'deny')).toBe(false);
      expect(projector.openQuestions().map((q) => q.id)).not.toContain(id);
      for (const event of trace.events.slice(requestIndex + 1)) projector.apply(event);
      return { world, projector, eventLog };
    };

    const first = runDeny();
    const mission = first.world.snapshot().missions.find((item) => item.id === taskId);
    expect(mission?.status).toBe('failed');
    expect(mission?.completedAt).toBe(new Date(EPOCH + requested.logicalTimeMs).toISOString());
    expect(first.projector.isTaskDenied(taskId)).toBe(true);
    expect(
      first.eventLog.filter((type) => type === 'pending-question-resolved'),
    ).toHaveLength(1);
    const missionEvents = first.world
      .snapshot()
      .missions.filter((item) => item.id === taskId);
    expect(missionEvents).toHaveLength(1);
    const transcript = first.world
      .snapshot()
      .transcripts.filter((line) => line.sessionId === requested.agentId)
      .map((line) => line.text);
    expect(transcript).toContain('Permission denied: Bash (npm test)');
    expect(transcript.some((text) => text.startsWith('Completed:'))).toBe(false);
    const hero = first.world.getHero(requested.agentId ?? '');
    expect(hero?.state).toBe('idle');
    expect(hero?.recentActions?.map((action) => action.tool)).toEqual(['Read']);

    const second = runDeny();
    expect(snapshotState(second.projector, second.world)).toBe(
      snapshotState(first.projector, first.world),
    );
  });

  it('counts a denied live task as failed rather than succeeded in runner outcomes', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(EPOCH));
    try {
      const world = new World();
      const projector = new WorldProjector(world, EPOCH);
      const runner = new SimRunner(world, projector, {
        seed: 7,
        agents: 5,
        scenario: 'standard',
        loopMs: 6000,
      });
      runner.start();
      vi.advanceTimersByTime(1500);
      const question = projector.openQuestions().find((q) => q.id === 'sim-question-3-0-1');
      expect(question).toBeDefined();
      const taskId = 'sim-task-3-0-1';
      expect(world.snapshot().missions.find((m) => m.id === taskId)?.status).toBe('active');
      expect(runner.resolveApproval(question!.id, 'deny')).toBe(true);
      expect(world.snapshot().missions.find((m) => m.id === taskId)?.status).toBe('failed');
      expect(world.getHero('sim-agent-0003')?.state).toBe('idle');
      vi.advanceTimersByTime(4000);
      const status = runner.status();
      expect(status.taskOutcomes).toEqual({ succeeded: 3, failed: 2, cancelled: 1 });
      expect(world.snapshot().missions.find((m) => m.id === taskId)?.status).toBe('failed');
      expect(world.snapshot().transcripts.some((line) => line.text === 'Permission denied: Bash (npm test)')).toBe(true);
      runner.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});


describe('SimRunner iteration boundary', () => {
  it('advances timestamps across loop iterations instead of restarting at the epoch', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(EPOCH));
    try {
      const world = new World();
      const projector = new WorldProjector(world, EPOCH);
      const runner = new SimRunner(world, projector, {
        seed: 7,
        agents: 5,
        scenario: 'standard',
        loopMs: 6000,
      });
      const timestamps: number[] = [];
      world.onEvent((event) => {
        if (event.type === 'hero-spawned' || event.type === 'hero-updated') {
          timestamps.push(Date.parse(event.hero.lastActivityAt));
        } else if (event.type === 'mission-started') {
          timestamps.push(Date.parse(event.mission.startedAt));
        } else if (event.type === 'mission-completed' && event.mission.completedAt) {
          timestamps.push(Date.parse(event.mission.completedAt));
        } else if (event.type === 'transcript-line') {
          timestamps.push(Date.parse(event.line.ts));
        } else if (event.type === 'pending-question') {
          timestamps.push(Date.parse(event.question.createdAt));
        }
      });
      runner.start();
      vi.advanceTimersByTime(6600);
      expect(timestamps.length).toBeGreaterThan(0);
      expect(timestamps[0]).toBeGreaterThanOrEqual(EPOCH);
      expect(timestamps.every((ts, index) => index === 0 || ts >= timestamps[index - 1])).toBe(true);
      expect(Math.max(...timestamps)).toBeGreaterThanOrEqual(EPOCH + 6000);
      runner.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('finalizes leftover missions, peons and open questions when the next loop starts', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(EPOCH));
    try {
      const world = new World();
      const projector = new WorldProjector(world, EPOCH);
      const runner = new SimRunner(world, projector, {
        seed: 7,
        agents: 5,
        scenario: 'standard',
        loopMs: 6000,
      });
      runner.start();
      vi.advanceTimersByTime(5975);
      const before = world.snapshot();
      const staleMissions = before.missions.filter(
        (m) => m.id.includes('-0-') && m.status === 'active',
      );
      expect(staleMissions.length).toBeGreaterThan(0);
      expect(before.peons.some((p) => p.agentId.includes('-0-'))).toBe(true);
      expect(projector.openQuestions().some((q) => q.id.includes('-0-'))).toBe(true);

      vi.advanceTimersByTime(500);
      const after = world.snapshot();
      expect(after.missions.filter((m) => m.id.includes('-0-') && m.status === 'active')).toEqual([]);
      for (const mission of after.missions.filter((m) => m.id.includes('-0-'))) {
        if (staleMissions.some((stale) => stale.id === mission.id)) {
          expect(mission.status).toBe('failed');
          expect(mission.completedAt).toBeDefined();
        }
      }
      expect(after.peons.filter((p) => p.agentId.includes('-0-'))).toEqual([]);
      expect(projector.openQuestions().filter((q) => q.id.includes('-0-'))).toEqual([]);
      runner.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
