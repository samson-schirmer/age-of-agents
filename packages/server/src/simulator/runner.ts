import type { GameEvent, SimEventMeta, SimStatus } from '@agent-citadel/shared';
import type { World } from '../world.js';
import type { WorldProjector } from './project.js';
import { generateTrace } from './engine.js';
import {
  describeFaults,
  normalizeConfig,
  type NormalizedSimConfig,
  type SimConfig,
  type SimTrace,
} from './types.js';

const TICK_MS = 25;

/**
 * Drives a generated trace on the wall clock for live demo mode. Virtual
 * ordering comes from the sealed trace; wall time only decides when each
 * event is released, so jitter cannot reorder or alter events.
 */
export class SimRunner {
  readonly config: NormalizedSimConfig;
  private trace: SimTrace;
  private iteration: number;
  private eventIndex = 0;
  private seq = 0;
  private emittedEvents = 0;
  private paused = false;
  private timer: NodeJS.Timeout | undefined;
  private wallStart: number;
  private readonly epochMs: number;
  private readonly outcomes = { succeeded: 0, failed: 0, cancelled: 0 };

  constructor(
    private readonly world: World,
    private readonly projector: WorldProjector,
    input: SimConfig,
  ) {
    this.config = normalizeConfig(input);
    this.iteration = this.config.iteration;
    this.epochMs = Date.now();
    this.wallStart = this.epochMs;
    this.projector.setEpochMs(this.epochFor(this.iteration));
    this.trace = this.traceFor(this.iteration);
    this.world.setMetaProvider(() => this.nextMeta());
  }

  /** Trace timestamps are relative to the iteration start, so each loop advances the epoch. */
  private epochFor(iteration: number): number {
    return this.epochMs + iteration * this.config.loopMs;
  }

  private traceFor(iteration: number): SimTrace {
    return generateTrace({ ...this.config, iteration });
  }

  private nextMeta(): SimEventMeta {
    this.seq += 1;
    return { seq: this.seq, logicalTimeMs: this.currentLogical, emittedAt: Date.now() };
  }

  private currentLogical = 0;

  start(): void {
    if (this.timer || this.paused) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.world.setMetaProvider(undefined);
  }

  resolveApproval(questionId: string, decision: 'allow' | 'deny'): boolean {
    return this.projector.resolveApproval(questionId, decision);
  }

  currentSeq(): number {
    return this.seq;
  }

  currentLogicalTime(): number {
    return this.currentLogical;
  }

  /** Simulator metadata attached to a fresh snapshot for a connecting client. */
  snapshotMeta(): { sim: SimEventMeta } {
    return { sim: { seq: this.seq, logicalTimeMs: this.currentLogical, emittedAt: Date.now() } };
  }

  private tick(): void {
    if (this.paused) return;
    const elapsed = Date.now() - this.wallStart;
    const pauseAt = this.config.pauseAtMs;
    for (let guard = 0; guard < 100; guard++) {
      const base = this.iteration * this.config.loopMs;
      while (this.eventIndex < this.trace.events.length) {
        const event = this.trace.events[this.eventIndex];
        const absolute = base + event.logicalTimeMs;
        if (pauseAt !== undefined && this.iteration === this.config.iteration && absolute > pauseAt) break;
        if (absolute > elapsed) break;
        this.currentLogical = absolute;
        this.eventIndex += 1;
        this.projector.apply(event);
        this.emittedEvents += 1;
        if (event.kind === 'mission-finished') {
          if (event.taskId && this.projector.isTaskDenied(event.taskId)) this.outcomes.failed += 1;
          else if (event.payload.status === 'completed') this.outcomes.succeeded += 1;
          else if (event.payload.status === 'failed') this.outcomes.failed += 1;
          else this.outcomes.cancelled += 1;
        }
      }
      if (pauseAt !== undefined && this.iteration === this.config.iteration && elapsed >= pauseAt) {
        this.currentLogical = pauseAt;
        this.paused = true;
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined;
        return;
      }
      if (this.eventIndex >= this.trace.events.length) {
        if (elapsed < base + this.config.loopMs) return;
        this.iteration += 1;
        this.currentLogical = this.iteration * this.config.loopMs;
        this.projector.setEpochMs(this.epochFor(this.iteration));
        this.trace = this.traceFor(this.iteration);
        this.eventIndex = 0;
        continue;
      }
      return;
    }
  }

  status(): SimStatus {
    const snapshot = this.world.snapshot();
    let inputTokens = 0;
    let outputTokens = 0;
    let contextTokens = 0;
    for (const hero of snapshot.heroes) {
      inputTokens += hero.tokens.input;
      outputTokens += hero.tokens.output;
      contextTokens += hero.contextTokens ?? 0;
    }
    return {
      scenario: this.config.scenario,
      seed: this.config.seed,
      agents: this.config.agents,
      loopMs: this.config.loopMs,
      iteration: this.iteration,
      seq: this.seq,
      logicalTimeMs: this.currentLogical,
      paused: this.paused,
      faults: describeFaults(this.config.faults),
      traceDigest: this.trace.digest,
      traceEvents: this.trace.events.length,
      usage: {
        inputTokens,
        outputTokens,
        contextTokens,
        eventsEmitted: this.emittedEvents,
        gameEventsEmitted: this.seq,
      },
      taskOutcomes: { ...this.outcomes },
    };
  }
}

/** Wraps broadcast sends with deterministic duplicate / reorder / delay delivery faults. */
export interface FaultDeliveryOptions {
  duplicateEvery?: number;
  reorderEvery?: number;
  delayMs: number;
  delayEvery?: number;
}

export function createFaultDelivery(
  faults: FaultDeliveryOptions,
  emit: (event: GameEvent) => void,
): { send: (event: GameEvent) => void; dispose: () => void } {
  const timers = new Set<NodeJS.Timeout>();
  let held: GameEvent | undefined;
  let heldTimer: NodeJS.Timeout | undefined;
  const later = (fn: () => void, ms: number): void => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };
  const deliverOne = (event: GameEvent): void => {
    const seq = event.sim?.seq ?? 0;
    const delayed =
      faults.delayMs > 0 && faults.delayEvery !== undefined && seq > 0 && seq % faults.delayEvery === 0;
    if (delayed) later(() => emit(event), faults.delayMs);
    else emit(event);
  };
  const deliver = (event: GameEvent): void => {
    deliverOne(event);
    const seq = event.sim?.seq ?? 0;
    if (faults.duplicateEvery !== undefined && seq > 0 && seq % faults.duplicateEvery === 0) {
      deliverOne(event);
    }
  };
  const flushHeld = (): void => {
    if (heldTimer) clearTimeout(heldTimer);
    heldTimer = undefined;
    if (!held) return;
    const event = held;
    held = undefined;
    deliver(event);
  };
  return {
    send: (event) => {
      if (held) {
        const previous = held;
        held = undefined;
        if (heldTimer) clearTimeout(heldTimer);
        heldTimer = undefined;
        deliver(event);
        deliver(previous);
        return;
      }
      const seq = event.sim?.seq ?? 0;
      if (faults.reorderEvery !== undefined && seq > 0 && seq % faults.reorderEvery === 0) {
        held = event;
        // A held event must not be lost if no newer event follows.
        heldTimer = setTimeout(() => {
          heldTimer = undefined;
          flushHeld();
        }, 60);
        return;
      }
      deliver(event);
    },
    dispose: () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      if (heldTimer) clearTimeout(heldTimer);
      heldTimer = undefined;
      held = undefined;
    },
  };
}
