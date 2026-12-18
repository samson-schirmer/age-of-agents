import {
  asRunId,
  asTaskId,
  type CommandBodyV1,
  type CommandDeltaEvent,
  type CommandEventV1,
  type CommandKind,
  type CommandReceipt,
  type ProviderDescriptor,
  type RunId,
  type TaskId,
  type TaskSnapshot,
  type TaskTransitionRecord,
  type WorldId,
} from '@agent-citadel/shared';
import type { CommandPersistence } from './persistence.js';
import type { AgentRegistry, ProviderAdapter } from './registry.js';
import type { TelemetrySink } from './telemetry.js';

export interface CommandAuthorization {
  authorized: boolean;
  actorId?: string;
  /** Optional per-command allowlist; when omitted an authorized caller may use every kind. */
  permissions?: readonly CommandKind[];
}

export interface CommandGatewayOptions {
  worldId: WorldId;
  /** Maximum number of waiting tasks before new executable commands are rejected with queue-full. */
  maxQueueSize?: number;
  maxConcurrency?: number;
  adapters?: ProviderAdapter[];
  providers?: ProviderDescriptor[];
  agents?: AgentRegistry;
  telemetry?: TelemetrySink | TelemetrySink[];
  persistence?: CommandPersistence;
  now?: () => number;
  /** Number of recent committed delta events retained for reconnect deltas. */
  deltaHistoryLimit?: number;
}

export interface CommandHandleResult {
  /** False only when the envelope failed runtime validation; business rejections are receipts. */
  ok: boolean;
  errors?: string[];
  receipt?: CommandReceipt;
  events: CommandEventV1[];
}

export interface StoredCommand {
  commandKind: CommandKind;
  fingerprint: string;
  receipt: CommandReceipt;
}

export interface ActiveRun {
  taskId: TaskId;
  runId: RunId;
}

export function cloneTransition(transition: TaskTransitionRecord): TaskTransitionRecord {
  return { ...transition };
}

export function cloneTask(task: TaskSnapshot): TaskSnapshot {
  return { ...task, transitions: task.transitions.map(cloneTransition) };
}

export function cloneReceipt(receipt: CommandReceipt): CommandReceipt {
  return { ...receipt };
}

export function cloneDeltaEvent(event: CommandDeltaEvent): CommandDeltaEvent {
  if (event.kind === 'command-receipt') return { ...event, receipt: cloneReceipt(event.receipt) };
  if (event.kind === 'agent-registered') return { ...event, agent: { ...event.agent } };
  return { ...event, task: cloneTask(event.task), transition: cloneTransition(event.transition) };
}

export function commandFingerprint(command: CommandBodyV1): string {
  switch (command.kind) {
    case 'assign-task':
      return JSON.stringify({ kind: command.kind, agentId: command.agentId, prompt: command.instruction.prompt });
    case 'cancel-task':
      return JSON.stringify({
        kind: command.kind,
        taskId: command.taskId,
        runId: command.runId ?? null,
        reason: command.reason ?? null,
      });
    case 'retry-task':
      return JSON.stringify({ kind: command.kind, taskId: command.taskId, reason: command.reason ?? null });
  }
}

export function positiveInt(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

const TASK_ID_RE = /^task-(\d+)$/;
const RUN_ID_RE = /^run-(\d+)$/;

/** Allocates monotonic task and run ids while preserving ids loaded from persistence. */
export class TaskRunIdAllocator {
  private taskCounter = 0;
  private runCounter = 0;

  observeTask(taskId: TaskId): void {
    const match = TASK_ID_RE.exec(taskId);
    if (match) this.taskCounter = Math.max(this.taskCounter, Number(match[1]));
  }

  rememberRunId(runId: RunId): void {
    const match = RUN_ID_RE.exec(runId);
    if (match) this.runCounter = Math.max(this.runCounter, Number(match[1]));
  }

  nextTaskId(taken: (id: TaskId) => boolean): TaskId {
    let candidate: TaskId;
    do {
      this.taskCounter += 1;
      candidate = asTaskId(`task-${String(this.taskCounter).padStart(6, '0')}`);
    } while (taken(candidate));
    return candidate;
  }

  nextRunId(used: Set<RunId>): RunId {
    let candidate: RunId;
    do {
      this.runCounter += 1;
      candidate = asRunId(`run-${String(this.runCounter).padStart(6, '0')}`);
    } while (used.has(candidate));
    used.add(candidate);
    return candidate;
  }
}
