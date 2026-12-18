import {
  COMMAND_SCHEMA_VERSION,
  MAX_SUMMARY_LENGTH,
  asRunId,
  asTaskId,
  canRetryTask,
  canTransitionTask,
  createObservationProviderDescriptors,
  isCommandId,
  isCommandSupported,
  isRunId,
  isSimulatedExecution,
  isTaskId,
  validateCommandEnvelope,
  type AgentIdentity,
  type AgentRegisteredEvent,
  type CommandBodyV1,
  type CommandDeltaEvent,
  type CommandEnvelopeV1,
  type CommandEventV1,
  type CommandId,
  type CommandKind,
  type CommandReceipt,
  type CommandReceiptEvent,
  type CommandRejectionCode,
  type CommandStateSnapshot,
  type ExecutionMode,
  type ProviderDescriptor,
  type ResyncDeltaEvent,
  type ResyncSnapshotEvent,
  type RunId,
  type TaskId,
  type TaskSnapshot,
  type TaskState,
  type TaskStateEvent,
  type TaskTransitionRecord,
  type WorldId,
} from '@agent-citadel/shared';
import { AgentRegistry, ProviderRegistry, type ProviderAdapter, type RegisterAgentInput, type RunCallbacks } from './registry.js';
import { CompositeTelemetrySink, MemoryTelemetrySink, type CommandTelemetryEvent, type TelemetrySink } from './telemetry.js';
import {
  InMemoryCommandPersistence,
  type CommandPersistence,
  type PersistedCommand,
} from './persistence.js';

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

interface StoredCommand {
  commandKind: CommandKind;
  fingerprint: string;
  receipt: CommandReceipt;
}

interface ActiveRun {
  taskId: TaskId;
  runId: RunId;
}

function cloneTransition(transition: TaskTransitionRecord): TaskTransitionRecord {
  return { ...transition };
}

function cloneTask(task: TaskSnapshot): TaskSnapshot {
  return { ...task, transitions: task.transitions.map(cloneTransition) };
}

function cloneReceipt(receipt: CommandReceipt): CommandReceipt {
  return { ...receipt };
}

function cloneDeltaEvent(event: CommandDeltaEvent): CommandDeltaEvent {
  if (event.kind === 'command-receipt') return { ...event, receipt: cloneReceipt(event.receipt) };
  if (event.kind === 'agent-registered') return { ...event, agent: { ...event.agent } };
  return { ...event, task: cloneTask(event.task), transition: cloneTransition(event.transition) };
}

function commandFingerprint(command: CommandBodyV1): string {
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

function positiveInt(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

const TASK_ID_RE = /^task-(\d+)$/;
const RUN_ID_RE = /^run-(\d+)$/;

/**
 * Server-authoritative command gateway. It validates every inbound envelope,
 * authorizes executable commands, enforces capability descriptors, keeps a
 * durable command-idempotency ledger, bounds the waiting queue and running
 * concurrency, owns task state transitions and serves resync snapshots/deltas.
 */
export class CommandGateway {
  readonly worldId: WorldId;
  readonly maxQueueSize: number;
  readonly maxConcurrency: number;

  private readonly providers: ProviderRegistry;
  private readonly agents: AgentRegistry;
  private readonly internalTelemetry = new MemoryTelemetrySink();
  private readonly telemetry: CompositeTelemetrySink;
  private readonly persistence: CommandPersistence;
  private readonly now: () => number;
  private readonly deltaHistoryLimit: number;

  private revision = 0;
  private seq = 0;
  private readonly tasks = new Map<TaskId, TaskSnapshot>();
  private readonly commands = new Map<CommandId, StoredCommand>();
  private readonly queue: TaskId[] = [];
  private readonly active = new Map<RunId, ActiveRun>();
  private readonly usedRunIds = new Set<RunId>();
  private deltaHistory: CommandDeltaEvent[] = [];
  private readonly listeners = new Set<(event: CommandDeltaEvent) => void>();
  private capture: CommandEventV1[] | undefined;
  private taskCounter = 0;
  private runCounter = 0;
  private draining = false;
  private disposed = false;

  constructor(options: CommandGatewayOptions) {
    this.worldId = options.worldId;
    this.maxQueueSize = positiveInt(options.maxQueueSize, 32, 'maxQueueSize');
    this.maxConcurrency = positiveInt(options.maxConcurrency, 2, 'maxConcurrency');
    this.deltaHistoryLimit = positiveInt(options.deltaHistoryLimit, 256, 'deltaHistoryLimit');
    this.now = options.now ?? (() => Date.now());
    this.providers = new ProviderRegistry(options.providers ?? createObservationProviderDescriptors());
    for (const adapter of options.adapters ?? []) this.providers.registerAdapter(adapter);
    this.agents = options.agents ?? new AgentRegistry();
    const provided = options.telemetry === undefined ? [] : Array.isArray(options.telemetry) ? options.telemetry : [options.telemetry];
    this.telemetry = new CompositeTelemetrySink([this.internalTelemetry, ...provided]);
    this.persistence = options.persistence ?? new InMemoryCommandPersistence();
    this.restoreFromPersistence();
  }

  /* ---------------------------------------------------------------- */
  /* Agents and listeners                                              */
  /* ---------------------------------------------------------------- */

  registerAgent(input: RegisterAgentInput) {
    const before = this.agents.list();
    const identity = this.agents.register(input);
    const previous = before.find((agent) => agent.agentId === identity.agentId);
    if (!previous || previous.displayName !== identity.displayName || previous.providerId !== identity.providerId) {
      this.emitAgentRegistered(identity);
    }
    return identity;
  }

  agentList() {
    return this.agents.list();
  }

  getAgent(agentId: Parameters<AgentRegistry['get']>[0]) {
    return this.agents.get(agentId);
  }

  onEvent(listener: (event: CommandDeltaEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  telemetryCounts(): Record<string, number> {
    return this.internalTelemetry.counts();
  }

  telemetryRecent(): CommandTelemetryEvent[] {
    return this.internalTelemetry.recent();
  }

  /* ---------------------------------------------------------------- */
  /* Persistence and recovery                                          */
  /* ---------------------------------------------------------------- */

  private restoreFromPersistence(): void {
    const loaded = this.persistence.load(this.worldId);
    this.revision = Number.isInteger(loaded.revision) && loaded.revision > 0 ? loaded.revision : 0;
    this.seq = Number.isInteger(loaded.seq) && loaded.seq > 0 ? loaded.seq : 0;

    for (const command of loaded.commands) {
      if (!isCommandId(command.commandId) || !command.receipt || typeof command.fingerprint !== 'string') continue;
      this.commands.set(command.commandId, {
        commandKind: command.commandKind,
        fingerprint: command.fingerprint,
        receipt: cloneReceipt(command.receipt),
      });
      if (command.receipt.runId) this.rememberRunId(command.receipt.runId);
    }

    for (const task of loaded.tasks) {
      if (!isTaskId(task.taskId) || !isRunId(task.runId)) continue;
      this.tasks.set(task.taskId, cloneTask(task));
      const taskMatch = TASK_ID_RE.exec(task.taskId);
      if (taskMatch) this.taskCounter = Math.max(this.taskCounter, Number(taskMatch[1]));
      this.rememberRunId(task.runId);
    }

    // A run interrupted by restart has an ambiguous outcome: reconcile it to a
    // retryable terminal state instead of silently retrying side effects.
    for (const task of [...this.tasks.values()]) {
      if (task.state === 'queued') {
        this.transitionTask(task, 'cancelled', {
          reason: 'reconciled-after-restart',
          cancelReason: 'Interrupted by server restart before start',
        });
      } else if (task.state === 'running') {
        this.transitionTask(task, 'failed', {
          reason: 'reconciled-after-restart',
          failure: 'Interrupted by server restart; outcome is unknown and was not retried automatically',
        });
      }
    }
  }

  private rememberRunId(runId: RunId): void {
    this.usedRunIds.add(runId);
    const match = RUN_ID_RE.exec(runId);
    if (match) this.runCounter = Math.max(this.runCounter, Number(match[1]));
  }

  private nextTaskId(): TaskId {
    let candidate: TaskId;
    do {
      this.taskCounter += 1;
      candidate = asTaskId(`task-${String(this.taskCounter).padStart(6, '0')}`);
    } while (this.tasks.has(candidate));
    return candidate;
  }

  private nextRunId(): RunId {
    let candidate: RunId;
    do {
      this.runCounter += 1;
      candidate = asRunId(`run-${String(this.runCounter).padStart(6, '0')}`);
    } while (this.usedRunIds.has(candidate));
    this.usedRunIds.add(candidate);
    return candidate;
  }

  /* ---------------------------------------------------------------- */
  /* Event commit helpers                                              */
  /* ---------------------------------------------------------------- */

  private advance(): { seq: number; revision: number; at: number } {
    this.seq += 1;
    this.revision += 1;
    return { seq: this.seq, revision: this.revision, at: this.now() };
  }

  private emitTelemetry(event: CommandTelemetryEvent): void {
    try {
      this.telemetry.emit(event);
    } catch {
      /* telemetry must never break command handling */
    }
  }

  private emitAgentRegistered(agent: AgentIdentity): void {
    const base = this.advance();
    const event: AgentRegisteredEvent = {
      v: COMMAND_SCHEMA_VERSION,
      kind: 'agent-registered',
      seq: base.seq,
      revision: base.revision,
      at: base.at,
      worldId: this.worldId,
      agent: { ...agent },
      providerId: agent.providerId,
      execution: agent.execution,
      simulated: isSimulatedExecution(agent.execution),
    };
    this.commitDelta(event);
    this.emitTelemetry({
      name: 'agent.registered',
      at: base.at,
      agentId: agent.agentId,
      providerId: agent.providerId,
      execution: agent.execution,
    });
  }

  private commitDelta(event: CommandDeltaEvent): void {
    if (event.kind === 'task-state') this.persistence.append(this.worldId, { kind: 'task', task: cloneTask(event.task) });
    this.persistence.append(this.worldId, { kind: 'state', revision: this.revision, seq: this.seq });
    this.deltaHistory.push(event);
    if (this.deltaHistory.length > this.deltaHistoryLimit) {
      this.deltaHistory.splice(0, this.deltaHistory.length - this.deltaHistoryLimit);
    }
    if (this.capture) this.capture.push(event);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        console.error('[commands] listener error for event', event.kind, err);
      }
    }
  }

  private transientReceipt(receipt: CommandReceipt): CommandReceiptEvent {
    const event: CommandReceiptEvent = {
      v: COMMAND_SCHEMA_VERSION,
      kind: 'command-receipt',
      seq: this.seq,
      revision: this.revision,
      at: receipt.at,
      worldId: this.worldId,
      receipt: cloneReceipt(receipt),
    };
    if (this.capture) this.capture.push(event);
    return event;
  }

  private commitReceipt(
    receipt: CommandReceipt,
    fingerprint: string,
    commandKind: CommandKind,
  ): CommandReceiptEvent {
    const base = this.advance();
    const event: CommandReceiptEvent = {
      v: COMMAND_SCHEMA_VERSION,
      kind: 'command-receipt',
      seq: base.seq,
      revision: base.revision,
      at: base.at,
      worldId: this.worldId,
      receipt: { ...cloneReceipt(receipt), at: base.at },
    };
    // Keep the stored receipt timestamp aligned with the emitted event.
    receipt.at = base.at;
    this.storeCommandRecord(receipt, fingerprint, commandKind);
    this.commitDelta(event);
    return event;
  }

  private storeCommandRecord(receipt: CommandReceipt, fingerprint: string, commandKind: CommandKind): void {
    const stored: StoredCommand = { commandKind, fingerprint, receipt: cloneReceipt(receipt) };
    this.commands.set(receipt.commandId, stored);
    const persisted: PersistedCommand = {
      commandId: receipt.commandId,
      commandKind,
      fingerprint,
      receipt: cloneReceipt(receipt),
      storedAt: this.now(),
    };
    this.persistence.append(this.worldId, { kind: 'command', command: persisted });
  }

  private transitionTask(
    task: TaskSnapshot,
    to: TaskState,
    options: {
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
    } = {},
  ): TaskStateEvent {
    const from = task.state;
    if (options.retry) {
      if (!canRetryTask(from) || to !== 'queued') {
        throw new Error(`Illegal retry transition ${from} -> ${to} for ${task.taskId}`);
      }
    } else if (!canTransitionTask(from, to)) {
      throw new Error(`Illegal task transition ${from} -> ${to} for ${task.taskId}`);
    }
    const base = this.advance();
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
    this.tasks.set(updated.taskId, updated);
    const event: TaskStateEvent = {
      v: COMMAND_SCHEMA_VERSION,
      kind: 'task-state',
      seq: base.seq,
      revision: base.revision,
      at: base.at,
      worldId: this.worldId,
      task: cloneTask(updated),
      transition: cloneTransition(transition),
      providerId: updated.providerId,
      execution: updated.execution,
      simulated: isSimulatedExecution(updated.execution),
    };
    this.commitDelta(event);
    this.emitTelemetry({
      name: 'task.transition',
      at: base.at,
      taskId: updated.taskId,
      runId: updated.runId,
      agentId: updated.agentId,
      providerId: updated.providerId,
      execution: updated.execution,
      from,
      to,
      queueDepth: this.queue.length,
      running: this.active.size,
    });
    return event;
  }

  private createTask(
    taskId: TaskId,
    runId: RunId,
    agentId: TaskSnapshot['agentId'],
    providerId: string,
    execution: ExecutionMode,
    prompt: string,
    commandId: CommandId,
  ): TaskStateEvent {
    const base = this.advance();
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
      worldId: this.worldId,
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
    this.tasks.set(taskId, task);
    const event: TaskStateEvent = {
      v: COMMAND_SCHEMA_VERSION,
      kind: 'task-state',
      seq: base.seq,
      revision: base.revision,
      at: base.at,
      worldId: this.worldId,
      task: cloneTask(task),
      transition: cloneTransition(transition),
      providerId,
      execution,
      simulated: isSimulatedExecution(execution),
    };
    this.commitDelta(event);
    this.emitTelemetry({
      name: 'task.transition',
      at: base.at,
      taskId,
      runId,
      agentId,
      providerId,
      execution,
      from: null,
      to: 'queued',
      queueDepth: this.queue.length,
      running: this.active.size,
    });
    return event;
  }

  /* ---------------------------------------------------------------- */
  /* Command handling                                                 */
  /* ---------------------------------------------------------------- */

  private receipt(
    env: CommandEnvelopeV1,
    accepted: boolean,
    duplicate: boolean,
    code: CommandReceipt['code'],
    extra: Partial<Pick<CommandReceipt, 'reason' | 'taskId' | 'runId' | 'agentId' | 'providerId' | 'execution'>> = {},
  ): CommandReceipt {
    return {
      commandId: env.commandId,
      commandKind: env.command.kind,
      accepted,
      duplicate,
      code,
      at: this.now(),
      ...extra,
    };
  }

  private reject(
    env: CommandEnvelopeV1,
    fingerprint: string,
    code: CommandRejectionCode,
    reason: string,
    extra: Partial<Pick<CommandReceipt, 'taskId' | 'runId' | 'agentId' | 'providerId' | 'execution'>> = {},
    options: { store: boolean } = { store: true },
  ): CommandReceipt {
    const receipt = this.receipt(env, false, false, code, { reason, ...extra });
    if (options.store) this.storeCommandRecord(receipt, fingerprint, env.command.kind);
    this.emitTelemetry({
      name: 'command.rejected',
      at: receipt.at,
      commandId: env.commandId,
      commandKind: env.command.kind,
      code,
      reason,
      ...(extra.providerId !== undefined ? { providerId: extra.providerId } : {}),
      ...(extra.execution !== undefined ? { execution: extra.execution } : {}),
    });
    this.transientReceipt(receipt);
    return receipt;
  }

  private duplicateReceipt(env: CommandEnvelopeV1, existing: StoredCommand): CommandReceipt {
    const original = existing.receipt;
    const receipt: CommandReceipt = {
      ...cloneReceipt(original),
      duplicate: true,
      code: original.accepted ? 'duplicate' : original.code,
      reason: original.accepted ? 'Duplicate command replay; original task and run are reused' : original.reason,
      at: this.now(),
    };
    this.emitTelemetry({
      name: 'command.duplicate',
      at: receipt.at,
      commandId: env.commandId,
      commandKind: env.command.kind,
      ...(receipt.taskId !== undefined ? { taskId: receipt.taskId } : {}),
      ...(receipt.runId !== undefined ? { runId: receipt.runId } : {}),
    });
    this.transientReceipt(receipt);
    return receipt;
  }

  handleCommand(raw: unknown, authorization: CommandAuthorization): CommandHandleResult {
    const validation = validateCommandEnvelope(raw);
    if (!validation.ok) {
      this.emitTelemetry({ name: 'command.invalid', at: this.now(), errorCount: validation.errors.length });
      return { ok: false, errors: validation.errors, events: [] };
    }
    const env = validation.value;
    const captured: CommandEventV1[] = [];
    this.capture = captured;
    try {
      const receipt = this.processValidated(env, authorization);
      return { ok: true, receipt, events: captured };
    } finally {
      this.capture = undefined;
    }
  }

  private processValidated(env: CommandEnvelopeV1, authorization: CommandAuthorization): CommandReceipt {
    const kind = env.command.kind;
    this.emitTelemetry({ name: 'command.received', at: this.now(), commandId: env.commandId, commandKind: kind });

    if (!authorization.authorized || (authorization.permissions && !authorization.permissions.includes(kind))) {
      const receipt = this.receipt(env, false, false, 'unauthorized', {
        reason: !authorization.authorized
          ? 'Caller is not authorized to issue executable commands'
          : `Caller lacks permission for ${kind}`,
      });
      this.emitTelemetry({
        name: 'command.rejected',
        at: receipt.at,
        commandId: env.commandId,
        commandKind: kind,
        code: 'unauthorized',
        reason: receipt.reason,
      });
      this.transientReceipt(receipt);
      return receipt;
    }

    const fingerprint = commandFingerprint(env.command);
    const existing = this.commands.get(env.commandId);
    if (existing) {
      if (existing.fingerprint === fingerprint) return this.duplicateReceipt(env, existing);
      return this.reject(
        env,
        fingerprint,
        'idempotency-conflict',
        'This command id was already used with a different command payload',
        {},
        { store: false },
      );
    }

    switch (env.command.kind) {
      case 'assign-task':
        return this.handleAssign(env, env.command, fingerprint);
      case 'cancel-task':
        return this.handleCancel(env, env.command, fingerprint);
      case 'retry-task':
        return this.handleRetry(env, env.command, fingerprint);
    }
  }

  private gateCapability(
    env: CommandEnvelopeV1,
    descriptor: ProviderDescriptor,
    reason: string,
  ): boolean {
    if (isCommandSupported(descriptor, env.command.kind)) return true;
    this.emitTelemetry({
      name: 'capability.gated',
      at: this.now(),
      commandId: env.commandId,
      commandKind: env.command.kind,
      providerId: descriptor.providerId,
      execution: descriptor.execution,
      reason,
    });
    return false;
  }

  private queueIsFull(): boolean {
    return this.active.size >= this.maxConcurrency && this.queue.length >= this.maxQueueSize;
  }

  private handleAssign(
    env: CommandEnvelopeV1,
    command: Extract<CommandBodyV1, { kind: 'assign-task' }>,
    fingerprint: string,
  ): CommandReceipt {
    const agent = this.agents.get(command.agentId);
    if (!agent) {
      return this.reject(env, fingerprint, 'unknown-agent', 'Agent is not registered in this world');
    }
    const descriptor = this.providers.descriptor(agent.providerId);
    if (!descriptor) {
      return this.reject(env, fingerprint, 'capability-unsupported', `No provider descriptor for ${agent.providerId}`);
    }
    const adapter = this.providers.adapter(agent.providerId);
    const reason = !adapter
      ? `${descriptor.label} has no executable adapter; active controls are unavailable`
      : `${descriptor.label} is ${descriptor.execution}-only and does not support assign-task`;
    if (!this.gateCapability(env, descriptor, reason) || !adapter) {
      return this.reject(env, fingerprint, 'capability-unsupported', reason, {
        agentId: agent.agentId,
        providerId: descriptor.providerId,
        execution: descriptor.execution,
      });
    }
    if (this.queueIsFull()) {
      return this.reject(
        env,
        fingerprint,
        'queue-full',
        `Queue is full (${this.queue.length}/${this.maxQueueSize} waiting, ${this.active.size}/${this.maxConcurrency} running)`,
        { agentId: agent.agentId, providerId: descriptor.providerId, execution: descriptor.execution },
      );
    }
    const taskId = this.nextTaskId();
    const runId = this.nextRunId();
    const accepted = this.receipt(env, true, false, 'accepted', {
      taskId,
      runId,
      agentId: agent.agentId,
      providerId: descriptor.providerId,
      execution: descriptor.execution,
    });
    this.commitReceipt(accepted, fingerprint, env.command.kind);
    this.createTask(
      taskId,
      runId,
      agent.agentId,
      descriptor.providerId,
      descriptor.execution,
      command.instruction.prompt,
      env.commandId,
    );
    this.queue.push(taskId);
    this.emitTelemetry({
      name: 'command.accepted',
      at: accepted.at,
      commandId: env.commandId,
      commandKind: 'assign-task',
      taskId,
      runId,
      queueDepth: this.queue.length,
      running: this.active.size,
    });
    this.drainQueue();
    return accepted;
  }

  private handleCancel(
    env: CommandEnvelopeV1,
    command: Extract<CommandBodyV1, { kind: 'cancel-task' }>,
    fingerprint: string,
  ): CommandReceipt {
    const task = this.tasks.get(command.taskId);
    if (!task) {
      return this.reject(env, fingerprint, 'unknown-task', 'Task is not known in this world');
    }
    const descriptor = this.providers.descriptor(task.providerId);
    if (!descriptor) {
      return this.reject(env, fingerprint, 'capability-unsupported', `No provider descriptor for ${task.providerId}`, {
        taskId: task.taskId,
        agentId: task.agentId,
        providerId: task.providerId,
        execution: task.execution,
      });
    }
    const adapter = this.providers.adapter(task.providerId);
    const gateReason = !adapter
      ? `${descriptor.label} has no executable adapter; active controls are unavailable`
      : `${descriptor.label} does not support cancel-task`;
    if (!this.gateCapability(env, descriptor, gateReason) || !adapter) {
      return this.reject(env, fingerprint, 'capability-unsupported', gateReason, {
        taskId: task.taskId,
        agentId: task.agentId,
        providerId: descriptor.providerId,
        execution: descriptor.execution,
      });
    }
    const common = {
      taskId: task.taskId,
      agentId: task.agentId,
      providerId: descriptor.providerId,
      execution: descriptor.execution,
    };
    if (command.runId !== undefined && command.runId !== task.runId) {
      return this.reject(
        env,
        fingerprint,
        'invalid-transition',
        `Run id ${command.runId} does not match current run ${task.runId}`,
        common,
      );
    }
    if (task.state === 'queued') {
      const index = this.queue.indexOf(task.taskId);
      if (index >= 0) this.queue.splice(index, 1);
      const accepted = this.receipt(env, true, false, 'accepted', { ...common, runId: task.runId });
      this.commitReceipt(accepted, fingerprint, env.command.kind);
      this.transitionTask(task, 'cancelled', {
        reason: command.reason ?? 'cancelled by user',
        commandId: env.commandId,
        cancelReason: command.reason ?? 'Cancelled by user',
      });
      this.emitTelemetry({
        name: 'command.accepted',
        at: accepted.at,
        commandId: env.commandId,
        commandKind: 'cancel-task',
        taskId: task.taskId,
        runId: task.runId,
        queueDepth: this.queue.length,
        running: this.active.size,
      });
      return accepted;
    }
    if (task.state === 'running') {
      const activeRun = this.active.get(task.runId);
      if (!activeRun || activeRun.taskId !== task.taskId) {
        return this.reject(env, fingerprint, 'cancel-not-active', 'Task run is not active', common);
      }
      // Remove the run before asking the adapter to cancel, so a cancellation
      // callback fired by the provider cannot race the authoritative transition.
      this.active.delete(task.runId);
      if (!adapter.cancelRun(task.runId)) {
        this.active.set(task.runId, activeRun);
        return this.reject(env, fingerprint, 'provider-error', 'Provider did not accept cancellation', common);
      }
      const accepted = this.receipt(env, true, false, 'accepted', { ...common, runId: task.runId });
      this.commitReceipt(accepted, fingerprint, env.command.kind);
      this.transitionTask(task, 'cancelled', {
        reason: command.reason ?? 'cancelled by user',
        commandId: env.commandId,
        cancelReason: command.reason ?? 'Cancelled by user',
      });
      this.emitTelemetry({
        name: 'command.accepted',
        at: accepted.at,
        commandId: env.commandId,
        commandKind: 'cancel-task',
        taskId: task.taskId,
        runId: task.runId,
        queueDepth: this.queue.length,
        running: this.active.size,
      });
      this.drainQueue();
      return accepted;
    }
    return this.reject(
      env,
      fingerprint,
      'invalid-transition',
      `Cannot cancel task in state ${task.state}`,
      common,
    );
  }

  private handleRetry(
    env: CommandEnvelopeV1,
    command: Extract<CommandBodyV1, { kind: 'retry-task' }>,
    fingerprint: string,
  ): CommandReceipt {
    const task = this.tasks.get(command.taskId);
    if (!task) {
      return this.reject(env, fingerprint, 'unknown-task', 'Task is not known in this world');
    }
    const descriptor = this.providers.descriptor(task.providerId);
    if (!descriptor) {
      return this.reject(env, fingerprint, 'capability-unsupported', `No provider descriptor for ${task.providerId}`, {
        taskId: task.taskId,
        agentId: task.agentId,
        providerId: task.providerId,
        execution: task.execution,
      });
    }
    const adapter = this.providers.adapter(task.providerId);
    const gateReason = !adapter
      ? `${descriptor.label} has no executable adapter; active controls are unavailable`
      : `${descriptor.label} does not support retry-task`;
    if (!this.gateCapability(env, descriptor, gateReason) || !adapter) {
      return this.reject(env, fingerprint, 'capability-unsupported', gateReason, {
        taskId: task.taskId,
        agentId: task.agentId,
        providerId: descriptor.providerId,
        execution: descriptor.execution,
      });
    }
    const common = {
      taskId: task.taskId,
      agentId: task.agentId,
      providerId: descriptor.providerId,
      execution: descriptor.execution,
    };
    if (!canRetryTask(task.state)) {
      return this.reject(env, fingerprint, 'invalid-transition', `Cannot retry task in state ${task.state}`, common);
    }
    if (this.queueIsFull()) {
      return this.reject(
        env,
        fingerprint,
        'queue-full',
        `Queue is full (${this.queue.length}/${this.maxQueueSize} waiting, ${this.active.size}/${this.maxConcurrency} running)`,
        common,
      );
    }
    const runId = this.nextRunId();
    const attempt = task.attempt + 1;
    const accepted = this.receipt(env, true, false, 'accepted', { ...common, runId });
    this.commitReceipt(accepted, fingerprint, env.command.kind);
    this.transitionTask(task, 'queued', {
      reason: command.reason ?? 'retry',
      commandId: env.commandId,
      nextRunId: runId,
      attempt,
      retry: true,
      clearFailure: true,
      clearCancelReason: true,
      clearSummary: true,
    });
    this.queue.push(task.taskId);
    this.emitTelemetry({
      name: 'command.accepted',
      at: accepted.at,
      commandId: env.commandId,
      commandKind: 'retry-task',
      taskId: task.taskId,
      runId,
      queueDepth: this.queue.length,
      running: this.active.size,
    });
    this.drainQueue();
    return accepted;
  }

  /* ---------------------------------------------------------------- */
  /* Provider execution                                                */
  /* ---------------------------------------------------------------- */

  private drainQueue(): void {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.active.size < this.maxConcurrency && this.queue.length > 0) {
        const taskId = this.queue.shift()!;
        const task = this.tasks.get(taskId);
        if (!task || task.state !== 'queued') continue;
        this.startTask(task);
      }
    } finally {
      this.draining = false;
    }
  }

  private startTask(task: TaskSnapshot): void {
    const adapter = this.providers.adapter(task.providerId);
    if (!adapter) {
      this.transitionTask(task, 'failed', {
        reason: 'provider-unavailable',
        failure: `No executable adapter for ${task.providerId}`,
      });
      return;
    }
    this.active.set(task.runId, { taskId: task.taskId, runId: task.runId });
    this.transitionTask(task, 'running', { reason: 'started' });
    const running = this.tasks.get(task.taskId)!;
    const callbacks: RunCallbacks = {
      completed: (runId, summary) => this.onRunCompleted(runId, summary),
      failed: (runId, error) => this.onRunFailed(runId, error),
      cancelled: (runId, reason) => this.onRunCancelledByProvider(runId, reason),
    };
    try {
      adapter.startRun(cloneTask(running), running.runId, callbacks);
    } catch (err) {
      const activeRun = this.active.get(running.runId);
      if (activeRun) {
        this.active.delete(running.runId);
        const latest = this.tasks.get(activeRun.taskId);
        if (latest && latest.runId === running.runId && latest.state === 'running') {
          this.transitionTask(latest, 'failed', {
            reason: 'provider-error',
            failure: err instanceof Error ? err.message : 'Provider failed to start run',
          });
        }
        this.drainQueue();
      }
    }
  }

  private activeTaskForRun(runId: RunId): TaskSnapshot | undefined {
    const activeRun = this.active.get(runId);
    if (!activeRun) return undefined;
    const task = this.tasks.get(activeRun.taskId);
    if (!task || task.runId !== runId || task.state !== 'running') {
      this.active.delete(runId);
      return undefined;
    }
    return task;
  }

  private onRunCompleted(runId: RunId, summary?: string): void {
    const task = this.activeTaskForRun(runId);
    if (!task) return;
    this.active.delete(runId);
    this.transitionTask(task, 'completed', {
      reason: 'completed',
      ...(summary !== undefined ? { summary } : {}),
    });
    this.drainQueue();
  }

  private onRunFailed(runId: RunId, error: string): void {
    const task = this.activeTaskForRun(runId);
    if (!task) return;
    this.active.delete(runId);
    this.transitionTask(task, 'failed', { reason: 'failed', failure: error });
    this.drainQueue();
  }

  private onRunCancelledByProvider(runId: RunId, reason?: string): void {
    const task = this.activeTaskForRun(runId);
    if (!task) return;
    this.active.delete(runId);
    this.transitionTask(task, 'cancelled', {
      reason: 'provider-cancelled',
      cancelReason: reason ?? 'Cancelled by provider',
    });
    this.drainQueue();
  }

  /* ---------------------------------------------------------------- */
  /* Snapshots and resync                                              */
  /* ---------------------------------------------------------------- */

  state(): CommandStateSnapshot {
    const tasks = [...this.tasks.values()]
      .sort((a, b) => a.createdAt - b.createdAt || a.taskId.localeCompare(b.taskId))
      .map(cloneTask);
    return {
      v: COMMAND_SCHEMA_VERSION,
      worldId: this.worldId,
      revision: this.revision,
      seq: this.seq,
      tasks,
      agents: this.agents.list().map((agent) => ({ ...agent })),
      providers: this.providers.list(),
      queue: {
        queued: this.queue.length,
        running: this.active.size,
        maxQueueSize: this.maxQueueSize,
        maxConcurrency: this.maxConcurrency,
      },
    };
  }

  /**
   * Returns a full snapshot for a fresh or stale subscriber, or a delta with
   * every retained event after `sinceRevision` when history is continuous.
   */
  resync(sinceRevision?: number, reason: 'connect' | 'request' = 'request'): CommandEventV1 {
    const at = this.now();
    if (sinceRevision !== undefined) {
      const oldest = this.deltaHistory[0]?.revision;
      const validSince = Number.isInteger(sinceRevision) && sinceRevision >= 0;
      const continuous =
        validSince &&
        sinceRevision <= this.revision &&
        (oldest === undefined ? sinceRevision === this.revision : sinceRevision >= oldest - 1);
      if (continuous) {
        const missed = this.deltaHistory
          .filter((event) => event.revision > sinceRevision)
          .map(cloneDeltaEvent);
        const event: ResyncDeltaEvent = {
          v: COMMAND_SCHEMA_VERSION,
          kind: 'resync-delta',
          seq: this.seq,
          revision: this.revision,
          at,
          worldId: this.worldId,
          fromRevision: sinceRevision,
          events: missed,
        };
        this.emitTelemetry({
          name: 'resync.served',
          at,
          mode: 'delta',
          fromRevision: sinceRevision,
          toRevision: this.revision,
          eventCount: missed.length,
          reason: 'continuous-history',
        });
        return event;
      }
    }
    const snapshot: ResyncSnapshotEvent = {
      v: COMMAND_SCHEMA_VERSION,
      kind: 'resync-snapshot',
      seq: this.seq,
      revision: this.revision,
      at,
      worldId: this.worldId,
      reason: sinceRevision !== undefined ? 'history-gap' : reason,
      state: this.state(),
    };
    this.emitTelemetry({
      name: 'resync.served',
      at,
      mode: 'snapshot',
      ...(sinceRevision !== undefined ? { fromRevision: sinceRevision } : {}),
      toRevision: this.revision,
      eventCount: 0,
      reason: snapshot.reason,
    });
    return snapshot;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners.clear();
    this.providers.dispose();
  }
}
