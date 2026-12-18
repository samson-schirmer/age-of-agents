/**
 * Typed, versioned command-core contracts shared by server and clients.
 *
 * Every trust-boundary payload (inbound command envelope and outbound command
 * event) has a runtime validator here. The server is the only owner of task
 * state; clients send commands and render receipts, task states and resync
 * deltas. Demo/simulated execution, observation-only providers and real
 * providers are kept distinct by descriptor fields and event labels.
 */
import type { AgentKind } from './index.js';
import {
  isAgentId,
  isCommandId,
  isRunId,
  isTaskId,
  isWorldId,
  type AgentId,
  type CommandId,
  type ObservedSessionId,
  type RunId,
  type TaskId,
  type WorldId,
} from './identity.js';

export const COMMAND_SCHEMA_VERSION = 1 as const;
export const COMMAND_EVENT_MESSAGE_TYPE = 'command-event' as const;
export const COMMAND_ERROR_MESSAGE_TYPE = 'command-error' as const;
export const MAX_PROMPT_LENGTH = 4000;
export const MAX_REASON_LENGTH = 300;
export const MAX_SUMMARY_LENGTH = 500;

export const EXECUTION_MODES = ['simulated', 'observed', 'real'] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const COMMAND_KINDS = ['assign-task', 'cancel-task', 'retry-task'] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];

/** Provider capability descriptor. Providers may implement observation only. */
export interface ProviderCapabilities {
  observe: boolean;
  launch: boolean;
  assignTask: boolean;
  cancelTask: boolean;
  retryTask: boolean;
  streamEvents: boolean;
  approvals: boolean;
  usage: 'measured' | 'estimated' | 'synthetic' | 'unknown';
}

export interface ProviderDescriptor {
  providerId: string;
  label: string;
  execution: ExecutionMode;
  capabilities: ProviderCapabilities;
  limitations: string[];
}

export const DEMO_PROVIDER_ID = 'demo-simulator';
export const OBSERVATION_PROVIDER_PREFIX = 'observation/';
export const OBSERVATION_AGENT_KINDS = ['claude', 'codex', 'opencode', 'koda', 'local-llm'] as const satisfies readonly AgentKind[];

export const COMMAND_CAPABILITY = {
  'assign-task': 'assignTask',
  'cancel-task': 'cancelTask',
  'retry-task': 'retryTask',
} as const satisfies Record<CommandKind, keyof Pick<ProviderCapabilities, 'assignTask' | 'cancelTask' | 'retryTask'>>;

export function isCommandKind(value: unknown): value is CommandKind {
  return typeof value === 'string' && (COMMAND_KINDS as readonly string[]).includes(value);
}

export function createDemoProviderDescriptor(): ProviderDescriptor {
  return {
    providerId: DEMO_PROVIDER_ID,
    label: 'Demo simulator',
    execution: 'simulated',
    capabilities: {
      observe: true,
      launch: false,
      assignTask: true,
      cancelTask: true,
      retryTask: true,
      streamEvents: true,
      approvals: true,
      usage: 'synthetic',
    },
    limitations: [
      'Synthetic runs only; no external agent process or side effects.',
      'Active controls apply to simulated tasks only and never represent real execution.',
    ],
  };
}

export function observationProviderId(kind: AgentKind): string {
  return `${OBSERVATION_PROVIDER_PREFIX}${kind}`;
}

export function createObservationProviderDescriptor(kind: AgentKind): ProviderDescriptor {
  return {
    providerId: observationProviderId(kind),
    label: `Observed ${kind}`,
    execution: 'observed',
    capabilities: {
      observe: true,
      launch: false,
      assignTask: false,
      cancelTask: false,
      retryTask: false,
      streamEvents: true,
      approvals: true,
      usage: 'unknown',
    },
    limitations: ['Observation only; active task controls are unavailable for this provider.'],
  };
}

export function createObservationProviderDescriptors(): ProviderDescriptor[] {
  return OBSERVATION_AGENT_KINDS.map(createObservationProviderDescriptor);
}

export function isCommandSupported(descriptor: ProviderDescriptor, kind: CommandKind): boolean {
  return descriptor.capabilities[COMMAND_CAPABILITY[kind]] === true;
}

export function commandSupportMatrix(descriptor: ProviderDescriptor): Record<CommandKind, boolean> {
  return {
    'assign-task': isCommandSupported(descriptor, 'assign-task'),
    'cancel-task': isCommandSupported(descriptor, 'cancel-task'),
    'retry-task': isCommandSupported(descriptor, 'retry-task'),
  };
}

export function isSimulatedExecution(execution: ExecutionMode): boolean {
  return execution === 'simulated';
}

/* ------------------------------------------------------------------ */
/* Command envelopes                                                    */
/* ------------------------------------------------------------------ */

export interface CommandEnvelopeV1 {
  v: typeof COMMAND_SCHEMA_VERSION;
  commandId: CommandId;
  issuedAt: string;
  command: CommandBodyV1;
}

export type CommandBodyV1 =
  | { kind: 'assign-task'; agentId: AgentId; instruction: { prompt: string } }
  | { kind: 'cancel-task'; taskId: TaskId; runId?: RunId; reason?: string }
  | { kind: 'retry-task'; taskId: TaskId; reason?: string };

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  required: readonly string[],
  path: string,
  errors: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors.push(`${path}: unexpected field "${key}"`);
  }
  for (const key of required) {
    if (!(key in obj)) errors.push(`${path}: missing field "${key}"`);
  }
}

function validIssuedAt(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 40 && !Number.isNaN(Date.parse(value));
}

function validOptionalReason(value: unknown, path: string, errors: string[]): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_REASON_LENGTH) {
    errors.push(`${path}: must be a non-empty string of at most ${MAX_REASON_LENGTH} characters`);
    return undefined;
  }
  return value;
}

function validateCommandBody(input: unknown, path: string, errors: string[]): CommandBodyV1 | undefined {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return undefined;
  }
  const kind = input.kind;
  if (!isCommandKind(kind)) {
    errors.push(`${path}.kind: must be one of ${COMMAND_KINDS.join(', ')}`);
    return undefined;
  }
  if (kind === 'assign-task') {
    checkKeys(input, ['kind', 'agentId', 'instruction'], ['kind', 'agentId', 'instruction'], path, errors);
    if (!isAgentId(input.agentId)) errors.push(`${path}.agentId: invalid agent id`);
    const instruction = input.instruction;
    let prompt: string | undefined;
    if (!isRecord(instruction)) {
      errors.push(`${path}.instruction: must be an object`);
    } else {
      checkKeys(instruction, ['prompt'], ['prompt'], `${path}.instruction`, errors);
      if (
        typeof instruction.prompt !== 'string' ||
        instruction.prompt.trim().length === 0 ||
        instruction.prompt.length > MAX_PROMPT_LENGTH
      ) {
        errors.push(`${path}.instruction.prompt: must be a non-empty string of at most ${MAX_PROMPT_LENGTH} characters`);
      } else {
        prompt = instruction.prompt;
      }
    }
    if (errors.length > 0 || prompt === undefined || !isAgentId(input.agentId)) return undefined;
    return { kind, agentId: input.agentId, instruction: { prompt } };
  }
  if (kind === 'cancel-task') {
    checkKeys(input, ['kind', 'taskId', 'runId', 'reason'], ['kind', 'taskId'], path, errors);
    if (!isTaskId(input.taskId)) errors.push(`${path}.taskId: invalid task id`);
    if (input.runId !== undefined && !isRunId(input.runId)) errors.push(`${path}.runId: invalid run id`);
    const reason = validOptionalReason(input.reason, `${path}.reason`, errors);
    if (errors.length > 0 || !isTaskId(input.taskId)) return undefined;
    return {
      kind,
      taskId: input.taskId,
      ...(input.runId !== undefined ? { runId: input.runId as RunId } : {}),
      ...(reason !== undefined ? { reason } : {}),
    };
  }
  checkKeys(input, ['kind', 'taskId', 'reason'], ['kind', 'taskId'], path, errors);
  if (!isTaskId(input.taskId)) errors.push(`${path}.taskId: invalid task id`);
  const reason = validOptionalReason(input.reason, `${path}.reason`, errors);
  if (errors.length > 0 || !isTaskId(input.taskId)) return undefined;
  return { kind, taskId: input.taskId, ...(reason !== undefined ? { reason } : {}) };
}

/** Runtime validation for an inbound command envelope at the trust boundary. */
export function validateCommandEnvelope(input: unknown): ValidationResult<CommandEnvelopeV1> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['command: must be an object'] };
  checkKeys(input, ['v', 'commandId', 'issuedAt', 'command'], ['v', 'commandId', 'issuedAt', 'command'], 'command', errors);
  if (input.v !== COMMAND_SCHEMA_VERSION) {
    errors.push(`command.v: unsupported version ${String(input.v)}; expected ${COMMAND_SCHEMA_VERSION}`);
  }
  if (!isCommandId(input.commandId)) errors.push('command.commandId: invalid command id');
  if (!validIssuedAt(input.issuedAt)) errors.push('command.issuedAt: must be an ISO timestamp string');
  const body = validateCommandBody(input.command, 'command.command', errors);
  if (errors.length > 0 || body === undefined) return { ok: false, errors };
  return {
    ok: true,
    value: {
      v: COMMAND_SCHEMA_VERSION,
      commandId: input.commandId as CommandId,
      issuedAt: input.issuedAt as string,
      command: body,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Task state machine                                                   */
/* ------------------------------------------------------------------ */

export const TASK_STATES = ['queued', 'running', 'completed', 'failed', 'cancelled'] as const;
export type TaskState = (typeof TASK_STATES)[number];
export const TASK_TERMINAL_STATES = ['completed', 'failed', 'cancelled'] as const;
export type TaskTerminalState = (typeof TASK_TERMINAL_STATES)[number];
export const RETRYABLE_TASK_STATES = ['failed', 'cancelled'] as const;

export const TASK_TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  queued: ['running', 'cancelled'],
  running: ['completed', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
};

export function isTaskState(value: unknown): value is TaskState {
  return typeof value === 'string' && (TASK_STATES as readonly string[]).includes(value);
}

export function isTerminalTaskState(state: TaskState): state is TaskTerminalState {
  return (TASK_TERMINAL_STATES as readonly string[]).includes(state);
}

export function canTransitionTask(from: TaskState, to: TaskState): boolean {
  return TASK_TRANSITIONS[from].includes(to);
}

export function canRetryTask(state: TaskState): boolean {
  return (RETRYABLE_TASK_STATES as readonly string[]).includes(state);
}

/* ------------------------------------------------------------------ */
/* Receipts, tasks, state snapshots and events                          */
/* ------------------------------------------------------------------ */

export const COMMAND_REJECTION_CODES = [
  'unauthorized',
  'capability-unsupported',
  'queue-full',
  'invalid-transition',
  'idempotency-conflict',
  'unknown-agent',
  'unknown-task',
  'cancel-not-active',
  'provider-error',
] as const;
export type CommandRejectionCode = (typeof COMMAND_REJECTION_CODES)[number];
export type CommandReceiptCode = 'accepted' | 'duplicate' | CommandRejectionCode;

export interface CommandReceipt {
  commandId: CommandId;
  commandKind: CommandKind;
  accepted: boolean;
  duplicate: boolean;
  code: CommandReceiptCode;
  reason?: string;
  taskId?: TaskId;
  runId?: RunId;
  agentId?: AgentId;
  providerId?: string;
  execution?: ExecutionMode;
  at: number;
}

export interface TaskTransitionRecord {
  from: TaskState | null;
  to: TaskState;
  at: number;
  reason?: string;
  commandId?: CommandId;
  runId?: RunId;
}

export interface TaskSnapshot {
  taskId: TaskId;
  worldId: WorldId;
  agentId: AgentId;
  providerId: string;
  execution: ExecutionMode;
  prompt: string;
  state: TaskState;
  runId: RunId;
  attempt: number;
  createdByCommandId: CommandId;
  lastCommandId: CommandId;
  createdAt: number;
  updatedAt: number;
  failure?: string;
  cancelReason?: string;
  summary?: string;
  transitions: TaskTransitionRecord[];
}

export interface AgentIdentity {
  agentId: AgentId;
  providerId: string;
  execution: ExecutionMode;
  observedSessionId?: ObservedSessionId;
  displayName?: string;
}

export interface QueueState {
  queued: number;
  running: number;
  maxQueueSize: number;
  maxConcurrency: number;
}

export interface CommandStateSnapshot {
  v: typeof COMMAND_SCHEMA_VERSION;
  worldId: WorldId;
  revision: number;
  seq: number;
  tasks: TaskSnapshot[];
  agents: AgentIdentity[];
  providers: ProviderDescriptor[];
  queue: QueueState;
}

export interface CommandEventBase {
  v: typeof COMMAND_SCHEMA_VERSION;
  seq: number;
  revision: number;
  at: number;
  worldId: WorldId;
}

export interface CommandReceiptEvent extends CommandEventBase {
  kind: 'command-receipt';
  receipt: CommandReceipt;
}

export interface TaskStateEvent extends CommandEventBase {
  kind: 'task-state';
  task: TaskSnapshot;
  transition: TaskTransitionRecord;
  providerId: string;
  execution: ExecutionMode;
  /** Always true only when execution is simulated; prevents demo/real label drift. */
  simulated: boolean;
}

export interface AgentRegisteredEvent extends CommandEventBase {
  kind: 'agent-registered';
  agent: AgentIdentity;
  providerId: string;
  execution: ExecutionMode;
  simulated: boolean;
}

export interface ResyncSnapshotEvent extends CommandEventBase {
  kind: 'resync-snapshot';
  reason: 'connect' | 'request' | 'history-gap';
  state: CommandStateSnapshot;
}

export interface ResyncDeltaEvent extends CommandEventBase {
  kind: 'resync-delta';
  fromRevision: number;
  events: CommandDeltaEvent[];
}

export type CommandDeltaEvent = CommandReceiptEvent | TaskStateEvent | AgentRegisteredEvent;
export type CommandEventV1 = CommandDeltaEvent | ResyncSnapshotEvent | ResyncDeltaEvent;
export type CommandEventKind = CommandEventV1['kind'];

/* ------------------------------------------------------------------ */
/* Runtime event validation                                             */
/* ------------------------------------------------------------------ */

const USAGE_MODES = ['measured', 'estimated', 'synthetic', 'unknown'] as const;

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function validProviderId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9/-]{0,63}$/.test(value);
}

function validateCapabilities(input: unknown, path: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  const flags = ['observe', 'launch', 'assignTask', 'cancelTask', 'retryTask', 'streamEvents', 'approvals'] as const;
  checkKeys(input, [...flags, 'usage'], [...flags, 'usage'], path, errors);
  for (const flag of flags) {
    if (typeof input[flag] !== 'boolean') errors.push(`${path}.${flag}: must be a boolean`);
  }
  if (typeof input.usage !== 'string' || !(USAGE_MODES as readonly string[]).includes(input.usage)) {
    errors.push(`${path}.usage: must be one of ${USAGE_MODES.join(', ')}`);
  }
}

function validateProviderDescriptor(input: unknown, path: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  checkKeys(input, ['providerId', 'label', 'execution', 'capabilities', 'limitations'], ['providerId', 'label', 'execution', 'capabilities', 'limitations'], path, errors);
  if (!validProviderId(input.providerId)) errors.push(`${path}.providerId: invalid provider id`);
  if (typeof input.label !== 'string' || input.label.length === 0 || input.label.length > 100) {
    errors.push(`${path}.label: must be a non-empty string`);
  }
  if (typeof input.execution !== 'string' || !(EXECUTION_MODES as readonly string[]).includes(input.execution)) {
    errors.push(`${path}.execution: must be one of ${EXECUTION_MODES.join(', ')}`);
  }
  validateCapabilities(input.capabilities, `${path}.capabilities`, errors);
  if (!Array.isArray(input.limitations) || !input.limitations.every((item) => typeof item === 'string' && item.length <= 300)) {
    errors.push(`${path}.limitations: must be an array of short strings`);
  }
}

export function validateProviderDescriptorInput(input: unknown): ValidationResult<ProviderDescriptor> {
  const errors: string[] = [];
  validateProviderDescriptor(input, 'provider', errors);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: input as ProviderDescriptor };
}

function validateReceipt(input: unknown, path: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  checkKeys(
    input,
    ['commandId', 'commandKind', 'accepted', 'duplicate', 'code', 'reason', 'taskId', 'runId', 'agentId', 'providerId', 'execution', 'at'],
    ['commandId', 'commandKind', 'accepted', 'duplicate', 'code', 'at'],
    path,
    errors,
  );
  if (!isCommandId(input.commandId)) errors.push(`${path}.commandId: invalid command id`);
  if (!isCommandKind(input.commandKind)) errors.push(`${path}.commandKind: invalid command kind`);
  if (typeof input.accepted !== 'boolean') errors.push(`${path}.accepted: must be a boolean`);
  if (typeof input.duplicate !== 'boolean') errors.push(`${path}.duplicate: must be a boolean`);
  const validCodes: readonly string[] = ['accepted', 'duplicate', ...COMMAND_REJECTION_CODES];
  if (typeof input.code !== 'string' || !validCodes.includes(input.code)) {
    errors.push(`${path}.code: invalid receipt code`);
  }
  if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > MAX_REASON_LENGTH * 2)) {
    errors.push(`${path}.reason: must be a short string`);
  }
  if (input.taskId !== undefined && !isTaskId(input.taskId)) errors.push(`${path}.taskId: invalid task id`);
  if (input.runId !== undefined && !isRunId(input.runId)) errors.push(`${path}.runId: invalid run id`);
  if (input.agentId !== undefined && !isAgentId(input.agentId)) errors.push(`${path}.agentId: invalid agent id`);
  if (input.providerId !== undefined && !validProviderId(input.providerId)) errors.push(`${path}.providerId: invalid provider id`);
  if (input.execution !== undefined && (typeof input.execution !== 'string' || !(EXECUTION_MODES as readonly string[]).includes(input.execution))) {
    errors.push(`${path}.execution: invalid execution mode`);
  }
  if (!isNonNegativeInt(input.at)) errors.push(`${path}.at: must be a non-negative integer timestamp`);
  if (input.accepted === true && input.code !== 'accepted' && input.code !== 'duplicate') {
    errors.push(`${path}.code: accepted receipt must use accepted or duplicate`);
  }
  if (input.accepted === false && (input.code === 'accepted' || input.code === 'duplicate')) {
    errors.push(`${path}.code: rejected receipt must use a rejection code`);
  }
}

function validateTransition(input: unknown, path: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  checkKeys(input, ['from', 'to', 'at', 'reason', 'commandId', 'runId'], ['from', 'to', 'at'], path, errors);
  if (input.from !== null && !isTaskState(input.from)) errors.push(`${path}.from: invalid task state`);
  if (!isTaskState(input.to)) errors.push(`${path}.to: invalid task state`);
  if (!isNonNegativeInt(input.at)) errors.push(`${path}.at: must be a non-negative integer timestamp`);
  if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > MAX_REASON_LENGTH * 2)) {
    errors.push(`${path}.reason: must be a short string`);
  }
  if (input.commandId !== undefined && !isCommandId(input.commandId)) errors.push(`${path}.commandId: invalid command id`);
  if (input.runId !== undefined && !isRunId(input.runId)) errors.push(`${path}.runId: invalid run id`);
}

function validateTaskSnapshot(input: unknown, path: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  checkKeys(
    input,
    [
      'taskId', 'worldId', 'agentId', 'providerId', 'execution', 'prompt', 'state', 'runId', 'attempt',
      'createdByCommandId', 'lastCommandId', 'createdAt', 'updatedAt', 'failure', 'cancelReason', 'summary', 'transitions',
    ],
    [
      'taskId', 'worldId', 'agentId', 'providerId', 'execution', 'prompt', 'state', 'runId', 'attempt',
      'createdByCommandId', 'lastCommandId', 'createdAt', 'updatedAt', 'transitions',
    ],
    path,
    errors,
  );
  if (!isTaskId(input.taskId)) errors.push(`${path}.taskId: invalid task id`);
  if (!isWorldId(input.worldId)) errors.push(`${path}.worldId: invalid world id`);
  if (!isAgentId(input.agentId)) errors.push(`${path}.agentId: invalid agent id`);
  if (!validProviderId(input.providerId)) errors.push(`${path}.providerId: invalid provider id`);
  if (typeof input.execution !== 'string' || !(EXECUTION_MODES as readonly string[]).includes(input.execution)) {
    errors.push(`${path}.execution: invalid execution mode`);
  }
  if (typeof input.prompt !== 'string' || input.prompt.trim().length === 0 || input.prompt.length > MAX_PROMPT_LENGTH) {
    errors.push(`${path}.prompt: invalid prompt`);
  }
  if (!isTaskState(input.state)) errors.push(`${path}.state: invalid task state`);
  if (!isRunId(input.runId)) errors.push(`${path}.runId: invalid run id`);
  if (!isNonNegativeInt(input.attempt) || input.attempt < 1) errors.push(`${path}.attempt: must be a positive integer`);
  if (!isCommandId(input.createdByCommandId)) errors.push(`${path}.createdByCommandId: invalid command id`);
  if (!isCommandId(input.lastCommandId)) errors.push(`${path}.lastCommandId: invalid command id`);
  if (!isNonNegativeInt(input.createdAt)) errors.push(`${path}.createdAt: must be a non-negative integer timestamp`);
  if (!isNonNegativeInt(input.updatedAt)) errors.push(`${path}.updatedAt: must be a non-negative integer timestamp`);
  for (const key of ['failure', 'cancelReason', 'summary'] as const) {
    if (input[key] !== undefined && (typeof input[key] !== 'string' || input[key].length > MAX_SUMMARY_LENGTH * 2)) {
      errors.push(`${path}.${key}: must be a short string`);
    }
  }
  if (!Array.isArray(input.transitions) || input.transitions.length === 0) {
    errors.push(`${path}.transitions: must be a non-empty array`);
  } else {
    input.transitions.forEach((transition, index) => validateTransition(transition, `${path}.transitions[${index}]`, errors));
    const last = input.transitions[input.transitions.length - 1];
    if (isRecord(last) && last.to !== input.state) {
      errors.push(`${path}.transitions: last transition must land on the task state`);
    }
  }
}

function validateAgentIdentity(input: unknown, path: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  checkKeys(input, ['agentId', 'providerId', 'execution', 'observedSessionId', 'displayName'], ['agentId', 'providerId', 'execution'], path, errors);
  if (!isAgentId(input.agentId)) errors.push(`${path}.agentId: invalid agent id`);
  if (!validProviderId(input.providerId)) errors.push(`${path}.providerId: invalid provider id`);
  if (typeof input.execution !== 'string' || !(EXECUTION_MODES as readonly string[]).includes(input.execution)) {
    errors.push(`${path}.execution: invalid execution mode`);
  }
  if (input.observedSessionId !== undefined && (typeof input.observedSessionId !== 'string' || input.observedSessionId.length > 200)) {
    errors.push(`${path}.observedSessionId: invalid observed session id`);
  }
  if (input.displayName !== undefined && (typeof input.displayName !== 'string' || input.displayName.length > 200)) {
    errors.push(`${path}.displayName: invalid display name`);
  }
}

function validateStateSnapshot(input: unknown, path: string, errors: string[]): void {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  checkKeys(input, ['v', 'worldId', 'revision', 'seq', 'tasks', 'agents', 'providers', 'queue'], ['v', 'worldId', 'revision', 'seq', 'tasks', 'agents', 'providers', 'queue'], path, errors);
  if (input.v !== COMMAND_SCHEMA_VERSION) errors.push(`${path}.v: unsupported version`);
  if (!isWorldId(input.worldId)) errors.push(`${path}.worldId: invalid world id`);
  if (!isNonNegativeInt(input.revision)) errors.push(`${path}.revision: must be a non-negative integer`);
  if (!isNonNegativeInt(input.seq)) errors.push(`${path}.seq: must be a non-negative integer`);
  if (!Array.isArray(input.tasks)) errors.push(`${path}.tasks: must be an array`);
  else input.tasks.forEach((task, index) => validateTaskSnapshot(task, `${path}.tasks[${index}]`, errors));
  if (!Array.isArray(input.agents)) errors.push(`${path}.agents: must be an array`);
  else input.agents.forEach((agent, index) => validateAgentIdentity(agent, `${path}.agents[${index}]`, errors));
  if (!Array.isArray(input.providers)) errors.push(`${path}.providers: must be an array`);
  else input.providers.forEach((provider, index) => validateProviderDescriptor(provider, `${path}.providers[${index}]`, errors));
  if (!isRecord(input.queue)) errors.push(`${path}.queue: must be an object`);
  else {
    checkKeys(input.queue, ['queued', 'running', 'maxQueueSize', 'maxConcurrency'], ['queued', 'running', 'maxQueueSize', 'maxConcurrency'], `${path}.queue`, errors);
    for (const key of ['queued', 'running', 'maxQueueSize', 'maxConcurrency'] as const) {
      if (!isNonNegativeInt(input.queue[key])) errors.push(`${path}.queue.${key}: must be a non-negative integer`);
    }
  }
}

function validateEventBase(input: Record<string, unknown>, path: string, errors: string[]): void {
  if (input.v !== COMMAND_SCHEMA_VERSION) errors.push(`${path}.v: unsupported version ${String(input.v)}`);
  if (!isNonNegativeInt(input.seq)) errors.push(`${path}.seq: must be a non-negative integer`);
  if (!isNonNegativeInt(input.revision)) errors.push(`${path}.revision: must be a non-negative integer`);
  if (!isNonNegativeInt(input.at)) errors.push(`${path}.at: must be a non-negative integer timestamp`);
  if (!isWorldId(input.worldId)) errors.push(`${path}.worldId: invalid world id`);
}

function validateDeltaEvent(input: unknown, path: string, errors: string[]): boolean {
  if (!isRecord(input)) {
    errors.push(`${path}: must be an object`);
    return false;
  }
  if (input.kind === 'command-receipt') {
    checkKeys(input, ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'receipt'], ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'receipt'], path, errors);
    validateEventBase(input, path, errors);
    validateReceipt(input.receipt, `${path}.receipt`, errors);
    return true;
  }
  if (input.kind === 'task-state') {
    checkKeys(
      input,
      ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'task', 'transition', 'providerId', 'execution', 'simulated'],
      ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'task', 'transition', 'providerId', 'execution', 'simulated'],
      path,
      errors,
    );
    validateEventBase(input, path, errors);
    validateTaskSnapshot(input.task, `${path}.task`, errors);
    validateTransition(input.transition, `${path}.transition`, errors);
    if (!validProviderId(input.providerId)) errors.push(`${path}.providerId: invalid provider id`);
    if (typeof input.execution !== 'string' || !(EXECUTION_MODES as readonly string[]).includes(input.execution)) {
      errors.push(`${path}.execution: invalid execution mode`);
    }
    if (typeof input.simulated !== 'boolean') errors.push(`${path}.simulated: must be a boolean`);
    else if (input.simulated !== (input.execution === 'simulated')) {
      errors.push(`${path}.simulated: must be true exactly when execution is simulated`);
    }
    if (isRecord(input.task) && input.task.execution !== input.execution) {
      errors.push(`${path}.execution: must match task.execution`);
    }
    if (isRecord(input.task) && input.task.providerId !== input.providerId) {
      errors.push(`${path}.providerId: must match task.providerId`);
    }
    if (isRecord(input.task) && input.task.state !== (isRecord(input.transition) ? input.transition.to : undefined)) {
      errors.push(`${path}.task.state: must match transition.to`);
    }
    return true;
  }
  if (input.kind === 'agent-registered') {
    checkKeys(
      input,
      ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'agent', 'providerId', 'execution', 'simulated'],
      ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'agent', 'providerId', 'execution', 'simulated'],
      path,
      errors,
    );
    validateEventBase(input, path, errors);
    validateAgentIdentity(input.agent, `${path}.agent`, errors);
    if (!validProviderId(input.providerId)) errors.push(`${path}.providerId: invalid provider id`);
    if (typeof input.execution !== 'string' || !(EXECUTION_MODES as readonly string[]).includes(input.execution)) {
      errors.push(`${path}.execution: invalid execution mode`);
    }
    if (typeof input.simulated !== 'boolean') errors.push(`${path}.simulated: must be a boolean`);
    else if (input.simulated !== (input.execution === 'simulated')) {
      errors.push(`${path}.simulated: must be true exactly when execution is simulated`);
    }
    if (isRecord(input.agent) && input.agent.execution !== input.execution) {
      errors.push(`${path}.execution: must match agent.execution`);
    }
    if (isRecord(input.agent) && input.agent.providerId !== input.providerId) {
      errors.push(`${path}.providerId: must match agent.providerId`);
    }
    return true;
  }
  errors.push(`${path}.kind: expected command-receipt, task-state or agent-registered, got ${String(input.kind)}`);
  return false;
}

/** Runtime validation for an outbound command-core event (deltas, resync, receipts). */
export function validateCommandEvent(input: unknown): ValidationResult<CommandEventV1> {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ['event: must be an object'] };
  if (input.kind === 'resync-snapshot') {
    checkKeys(input, ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'reason', 'state'], ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'reason', 'state'], 'event', errors);
    validateEventBase(input, 'event', errors);
    if (!['connect', 'request', 'history-gap'].includes(String(input.reason))) {
      errors.push('event.reason: invalid resync reason');
    }
    validateStateSnapshot(input.state, 'event.state', errors);
    return errors.length > 0 ? { ok: false, errors } : { ok: true, value: input as unknown as ResyncSnapshotEvent };
  }
  if (input.kind === 'resync-delta') {
    checkKeys(input, ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'fromRevision', 'events'], ['v', 'kind', 'seq', 'revision', 'at', 'worldId', 'fromRevision', 'events'], 'event', errors);
    validateEventBase(input, 'event', errors);
    if (!isNonNegativeInt(input.fromRevision)) errors.push('event.fromRevision: must be a non-negative integer');
    if (Array.isArray(input.events)) {
      input.events.forEach((event, index) => validateDeltaEvent(event, `event.events[${index}]`, errors));
    } else {
      errors.push('event.events: must be an array');
    }
    return errors.length > 0 ? { ok: false, errors } : { ok: true, value: input as unknown as ResyncDeltaEvent };
  }
  validateDeltaEvent(input, 'event', errors);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: input as unknown as CommandDeltaEvent };
}

/* ------------------------------------------------------------------ */
/* WebSocket message shapes for command mode                            */
/* ------------------------------------------------------------------ */

export interface CommandEventMessage {
  type: typeof COMMAND_EVENT_MESSAGE_TYPE;
  event: CommandEventV1;
}

/** Reads the command id from an unvalidated envelope candidate without casting it. */
export function commandIdOf(value: unknown): CommandId | undefined {
  if (!isRecord(value)) return undefined;
  return isCommandId(value.commandId) ? value.commandId : undefined;
}

/** Validates one wire command message once; malformed events become typed error messages. */
export function parseCommandSocketMessage(
  raw: unknown,
): CommandEventMessage | CommandErrorMessage | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.type === COMMAND_EVENT_MESSAGE_TYPE) {
    const checked = validateCommandEvent(raw.event);
    if (checked.ok) return { type: COMMAND_EVENT_MESSAGE_TYPE, event: checked.value };
    return {
      type: COMMAND_ERROR_MESSAGE_TYPE,
      errors: [`Invalid command event: ${checked.errors[0] ?? 'rejected'}`],
    };
  }
  if (raw.type === COMMAND_ERROR_MESSAGE_TYPE) {
    const errors =
      Array.isArray(raw.errors) && raw.errors.every((item): item is string => typeof item === 'string')
        ? raw.errors
        : ['Invalid command message'];
    const commandId = commandIdOf(raw);
    return {
      type: COMMAND_ERROR_MESSAGE_TYPE,
      errors,
      ...(commandId !== undefined ? { commandId } : {}),
    };
  }
  return undefined;
}

export interface CommandErrorMessage {
  type: typeof COMMAND_ERROR_MESSAGE_TYPE;
  errors: string[];
  commandId?: CommandId;
}

export interface ClientCommandMessage {
  type: 'command';
  command: unknown;
}

export interface ClientCommandSubscribeMessage {
  type: 'command-subscribe';
  sinceRevision?: number;
  /** Last command world the client applied; prevents resuming a delta across a server restart. */
  worldId?: WorldId;
}

export interface ClientCommandResyncMessage {
  type: 'command-resync';
  sinceRevision?: number;
  worldId?: WorldId;
}

export function isValidRevision(value: unknown): value is number {
  return isNonNegativeInt(value);
}

/** Validated client subscribe/resync request consumed by the gateway. */
export interface ResyncRequest {
  sinceRevision?: number;
  worldId?: WorldId;
  kind: 'subscribe' | 'resync';
}

/** Validation for a client subscribe/resync message's optional sinceRevision and worldId. */
export function validateResyncRequest(input: unknown): ValidationResult<ResyncRequest> {
  if (!isRecord(input)) return { ok: false, errors: ['message: must be an object'] };
  if (input.type !== 'command-subscribe' && input.type !== 'command-resync') {
    return { ok: false, errors: ['message.type: expected command-subscribe or command-resync'] };
  }
  const allowed = ['type', 'sinceRevision', 'worldId'];
  const errors: string[] = [];
  checkKeys(input, allowed, ['type'], 'message', errors);
  if (input.sinceRevision !== undefined && !isValidRevision(input.sinceRevision)) {
    errors.push('message.sinceRevision: must be a non-negative integer');
  }
  if (input.worldId !== undefined && !isWorldId(input.worldId)) {
    errors.push('message.worldId: invalid world id');
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      kind: input.type === 'command-subscribe' ? 'subscribe' : 'resync',
      ...(input.sinceRevision !== undefined ? { sinceRevision: input.sinceRevision as number } : {}),
      ...(input.worldId !== undefined ? { worldId: input.worldId as WorldId } : {}),
    },
  };
}

/** Validates a raw inbound client message that carries a command envelope. */
export function validateClientCommandMessage(input: unknown): ValidationResult<CommandEnvelopeV1> {
  if (!isRecord(input)) return { ok: false, errors: ['message: must be an object'] };
  const errors: string[] = [];
  checkKeys(input, ['type', 'command'], ['type', 'command'], 'message', errors);
  if (input.type !== 'command') errors.push('message.type: expected command');
  if (errors.length > 0) return { ok: false, errors };
  return validateCommandEnvelope(input.command);
}
