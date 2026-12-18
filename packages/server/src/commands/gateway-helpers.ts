import {
  COMMAND_SCHEMA_VERSION,
  MAX_SUMMARY_LENGTH,
  asRunId,
  asTaskId,
  canRetryTask,
  canTransitionTask,
  isSimulatedExecution,
  type CommandBodyV1,
  type CommandId,
  type CommandDeltaEvent,
  type CommandEventV1,
  type CommandKind,
  type CommandReceipt,
  type ExecutionMode,
  type ProviderDescriptor,
  type RunId,
  type TaskId,
  type TaskSnapshot,
  type TaskState,
  type TaskStateEvent,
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

export interface EventBase {
  seq: number;
  revision: number;
  at: number;
}

export interface TaskTransitionOptions {
  reason?: string;
  commandId?: CommandId;
  nextRunId?: RunId;
  attempt?: number;
  retry?: boolean;
  failure?: string;
  cancelReason?: string;
  summary?: string;
  clearFailure?: boolean;
  clearCancelReason?: boolean;
  clearSummary?: boolean;
}

export function buildTaskTransition(input: {
  worldId: WorldId;
  task: TaskSnapshot;
  to: TaskState;
  options: TaskTransitionOptions;
  base: EventBase;
}): { updated: TaskSnapshot; event: TaskStateEvent } {
  const { worldId, task, to, options, base } = input;
  const from = task.state;
  if (options.retry) {
    if (!canRetryTask(from) || to !== 'queued') {
      throw new Error(`Illegal retry transition ${from} -> ${to} for ${task.taskId}`);
    }
  } else if (!canTransitionTask(from, to)) {
    throw new Error(`Illegal task transition ${from} -> ${to} for ${task.taskId}`);
  }
  const runId = options.nextRunId ?? task.runId;
  const transition: TaskTransitionRecord = {
    from,
    to,
    at: base.at,
    ...(options.reason !== undefined ? { reason: options.reason } : {}),
    ...(options.commandId !== undefined ? { commandId: options.commandId } : {}),
    runId,
  };
  const updated: TaskSnapshot = {
    ...task,
    state: to,
    runId,
    attempt: options.attempt ?? task.attempt,
    lastCommandId: options.commandId ?? task.lastCommandId,
    updatedAt: base.at,
    transitions: [...task.transitions, transition],
  };
  if (options.clearFailure) delete updated.failure;
  if (options.clearCancelReason) delete updated.cancelReason;
  if (options.clearSummary) delete updated.summary;
  if (options.failure !== undefined) updated.failure = options.failure.slice(0, MAX_SUMMARY_LENGTH);
  if (options.cancelReason !== undefined) updated.cancelReason = options.cancelReason.slice(0, MAX_SUMMARY_LENGTH);
  if (options.summary !== undefined) updated.summary = options.summary.slice(0, MAX_SUMMARY_LENGTH);
  const event: TaskStateEvent = {
    v: COMMAND_SCHEMA_VERSION,
    kind: 'task-state',
    seq: base.seq,
    revision: base.revision,
    at: base.at,
    worldId,
    task: cloneTask(updated),
    transition: cloneTransition(transition),
    providerId: updated.providerId,
    execution: updated.execution,
    simulated: isSimulatedExecution(updated.execution),
  };
  return { updated, event };
}

export function buildQueuedTask(input: {
  worldId: WorldId;
  taskId: TaskId;
  runId: RunId;
  agentId: TaskSnapshot['agentId'];
  providerId: string;
  execution: ExecutionMode;
  prompt: string;
  commandId: CommandId;
  base: EventBase;
}): { task: TaskSnapshot; event: TaskStateEvent } {
  const { worldId, taskId, runId, agentId, providerId, execution, prompt, commandId, base } = input;
  const transition: TaskTransitionRecord = {
    from: null,
    to: 'queued',
    at: base.at,
    reason: 'assigned',
    commandId,
    runId,
  };
  const task: TaskSnapshot = {
    taskId,
    worldId,
    agentId,
    providerId,
    execution,
    prompt,
    state: 'queued',
    runId,
    attempt: 1,
    createdByCommandId: commandId,
    lastCommandId: commandId,
    createdAt: base.at,
    updatedAt: base.at,
    transitions: [transition],
  };
  const event: TaskStateEvent = {
    v: COMMAND_SCHEMA_VERSION,
    kind: 'task-state',
    seq: base.seq,
    revision: base.revision,
    at: base.at,
    worldId,
    task: cloneTask(task),
    transition: cloneTransition(transition),
    providerId,
    execution,
    simulated: isSimulatedExecution(execution),
  };
  return { task, event };
}
