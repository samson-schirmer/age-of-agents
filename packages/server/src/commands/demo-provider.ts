import { createDemoProviderDescriptor, type RunId, type TaskSnapshot } from '@agent-citadel/shared';
import type { ProviderAdapter, RunCallbacks } from './registry.js';

export interface ProviderScheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realScheduler: ProviderScheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

export interface DemoProviderOptions {
  /** Simulated execution duration in milliseconds (default 250). */
  runMs?: number | ((task: TaskSnapshot, runId: RunId) => number);
  /** Deterministic outcome decision per run; default success. */
  outcome?: (task: TaskSnapshot, runId: RunId) => 'success' | 'failure';
  failureMessage?: (task: TaskSnapshot, runId: RunId) => string;
  summary?: (task: TaskSnapshot, runId: RunId) => string;
  scheduler?: ProviderScheduler;
}

interface ActiveDemoRun {
  handle: unknown;
  callbacks: RunCallbacks;
}

/**
 * Deterministic demo provider adapter. It never launches a real agent process
 * or makes a network call; runs complete or fail on the injected scheduler
 * after a configured delay, and cancellation clears the pending timer.
 */
export class DemoProviderAdapter implements ProviderAdapter {
  readonly descriptor = createDemoProviderDescriptor();
  private readonly runs = new Map<RunId, ActiveDemoRun>();
  private readonly scheduler: ProviderScheduler;
  private readonly runMs: number | ((task: TaskSnapshot, runId: RunId) => number);
  private readonly outcome: (task: TaskSnapshot, runId: RunId) => 'success' | 'failure';
  private readonly failureMessage: (task: TaskSnapshot, runId: RunId) => string;
  private readonly summary: (task: TaskSnapshot, runId: RunId) => string;

  constructor(options: DemoProviderOptions = {}) {
    this.scheduler = options.scheduler ?? realScheduler;
    this.runMs = options.runMs ?? 250;
    this.outcome = options.outcome ?? (() => 'success');
    this.failureMessage = options.failureMessage ?? (() => 'Simulated task failed');
    this.summary = options.summary ?? (() => 'Simulated task completed');
  }

  activeRunIds(): RunId[] {
    return [...this.runs.keys()];
  }

  startRun(task: TaskSnapshot, runId: RunId, callbacks: RunCallbacks): void {
    if (this.runs.has(runId)) throw new Error(`Demo run already active: ${runId}`);
    const delay = typeof this.runMs === 'function' ? this.runMs(task, runId) : this.runMs;
    const handle = this.scheduler.setTimeout(() => {
      const active = this.runs.get(runId);
      if (!active) return;
      this.runs.delete(runId);
      if (this.outcome(task, runId) === 'failure') {
        callbacks.failed(runId, this.failureMessage(task, runId));
      } else {
        callbacks.completed(runId, this.summary(task, runId));
      }
    }, delay);
    this.runs.set(runId, { handle, callbacks });
  }

  cancelRun(runId: RunId): boolean {
    const active = this.runs.get(runId);
    if (!active) return false;
    this.scheduler.clearTimeout(active.handle);
    this.runs.delete(runId);
    return true;
  }

  dispose(): void {
    for (const active of this.runs.values()) this.scheduler.clearTimeout(active.handle);
    this.runs.clear();
  }
}
