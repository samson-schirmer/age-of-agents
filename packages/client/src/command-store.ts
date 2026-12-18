import { create } from 'zustand';
import {
  type AgentIdentity,
  type CommandEnvelopeV1,
  type CommandEventV1,
  type CommandId,
  type CommandKind,
  type CommandReceipt,
  type ProviderDescriptor,
  type QueueState,
  type TaskId,
  type TaskSnapshot,
  type WorldId,
} from '@agent-citadel/shared';

export type SubmissionStatus =
  | { kind: 'pending' }
  | { kind: 'acknowledged'; via: 'receipt'; receipt: CommandReceipt }
  | { kind: 'acknowledged'; via: 'resync' }
  | { kind: 'rejected'; source: 'receipt'; receipt: CommandReceipt }
  | { kind: 'rejected'; source: 'world-reset' | 'wire-error'; reason: string };

export interface SubmissionRecord {
  /** Exact envelope reused when reconnecting, so idempotency keeps one task/run. */
  envelope: CommandEnvelopeV1;
  /** Observed session id this command belongs to, when known at submission time. */
  sessionId?: string;
  createdAt: number;
  status: SubmissionStatus;
}

/** Receipt carried by a receipt-derived acknowledgment or rejection. */
export function submissionReceipt(submission: SubmissionRecord): CommandReceipt | undefined {
  const status = submission.status;
  if (status.kind === 'acknowledged' && status.via === 'receipt') return status.receipt;
  if (status.kind === 'rejected' && status.source === 'receipt') return status.receipt;
  return undefined;
}

export function submissionCommandId(submission: SubmissionRecord): CommandId {
  return submission.envelope.commandId;
}

export function submissionKind(submission: SubmissionRecord): CommandKind {
  return submission.envelope.command.kind;
}

export function submissionPrompt(submission: SubmissionRecord): string | undefined {
  const command = submission.envelope.command;
  return command.kind === 'assign-task' ? command.instruction.prompt : undefined;
}

export function submissionAgentId(submission: SubmissionRecord): string | undefined {
  const command = submission.envelope.command;
  return command.kind === 'assign-task' ? command.agentId : undefined;
}

export function submissionTaskId(submission: SubmissionRecord): TaskId | undefined {
  const command = submission.envelope.command;
  return command.kind === 'cancel-task' || command.kind === 'retry-task' ? command.taskId : undefined;
}

export interface CommandErrorRecord {
  at: number;
  errors: string[];
  commandId?: string;
}

export const MAX_COMMAND_ERRORS = 6;
const MAX_SUBMISSIONS = 80;

export interface CommandStateData {
  worldId?: WorldId;
  revision: number;
  seq: number;
  connected: boolean;
  agents: Record<string, AgentIdentity>;
  providers: Record<string, ProviderDescriptor>;
  tasks: Record<string, TaskSnapshot>;
  queue?: QueueState;
  submissions: Record<string, SubmissionRecord>;
  errors: CommandErrorRecord[];
}

export function createInitialCommandState(): CommandStateData {
  return {
    worldId: undefined,
    queue: undefined,
    revision: 0,
    seq: 0,
    connected: false,
    agents: {},
    providers: {},
    tasks: {},
    submissions: {},
    errors: [],
  };
}

function trimSubmissions(submissions: Record<string, SubmissionRecord>): Record<string, SubmissionRecord> {
  const entries = Object.values(submissions);
  if (entries.length <= MAX_SUBMISSIONS) return submissions;
  entries.sort((a, b) => a.createdAt - b.createdAt || submissionCommandId(a).localeCompare(submissionCommandId(b)));
  const recent = new Set(entries.slice(-MAX_SUBMISSIONS));
  return Object.fromEntries(
    entries
      .filter((entry) => recent.has(entry) || entry.status.kind === 'pending')
      .map((entry) => [submissionCommandId(entry), entry]),
  );
}

function withSubmission(
  submissions: Record<string, SubmissionRecord>,
  commandId: string,
  patch: Partial<SubmissionRecord>,
): Record<string, SubmissionRecord> {
  const existing = submissions[commandId];
  if (!existing) return submissions;
  return { ...submissions, [commandId]: { ...existing, ...patch } };
}

export function addCommandError(
  data: CommandStateData,
  errors: string[],
  commandId?: string,
): CommandStateData {
  const next: CommandErrorRecord = {
    at: Date.now(),
    errors: errors.slice(0, 8),
    ...(commandId !== undefined ? { commandId } : {}),
  };
  return { ...data, errors: [...data.errors, next].slice(-MAX_COMMAND_ERRORS) };
}

export function recordSubmissionInState(data: CommandStateData, submission: SubmissionRecord): CommandStateData {
  const commandId = submissionCommandId(submission);
  const submissions = trimSubmissions({ ...data.submissions, [commandId]: submission });
  return { ...data, submissions };
}

export function taskReferencesCommand(task: TaskSnapshot, commandId: CommandId): boolean {
  return (
    task.createdByCommandId === commandId ||
    task.lastCommandId === commandId ||
    task.transitions.some((transition) => transition.commandId === commandId)
  );
}

function reconcileSubmissionForTask(
  submissions: Record<string, SubmissionRecord>,
  task: TaskSnapshot,
): Record<string, SubmissionRecord> {
  let next = submissions;
  for (const submission of Object.values(next)) {
    if (submission.status.kind !== 'pending') continue;
    const commandId = submissionCommandId(submission);
    if (!taskReferencesCommand(task, commandId)) continue;
    next = withSubmission(next, commandId, {
      status: { kind: 'acknowledged', via: 'resync' },
    });
  }
  return next;
}

function applyReceipt(data: CommandStateData, receipt: CommandReceipt): CommandStateData {
  let submissions = data.submissions;
  const existing = submissions[receipt.commandId];
  if (existing) {
    const status: SubmissionStatus = receipt.accepted
      ? { kind: 'acknowledged', via: 'receipt', receipt }
      : { kind: 'rejected', source: 'receipt', receipt };
    submissions = withSubmission(submissions, receipt.commandId, { status });
  }
  return { ...data, submissions };
}

function applyDeltaEvent(data: CommandStateData, event: CommandEventV1): CommandStateData {
  const revision = Math.max(data.revision, event.revision);
  const seq = Math.max(data.seq, event.seq);
  if (event.kind === 'command-receipt') {
    return { ...applyReceipt(data, event.receipt), revision, seq, worldId: event.worldId };
  }
  if (event.kind === 'task-state') {
    const tasks = { ...data.tasks, [event.task.taskId]: event.task };
    const submissions = reconcileSubmissionForTask(data.submissions, event.task);
    return { ...data, tasks, submissions, revision, seq, worldId: event.worldId };
  }
  if (event.kind === 'agent-registered') {
    return {
      ...data,
      agents: { ...data.agents, [event.agent.agentId]: event.agent },
      revision,
      seq,
      worldId: event.worldId,
    };
  }
  return { ...data, revision, seq, worldId: event.worldId };
}

function reduceSnapshot(data: CommandStateData, event: Extract<CommandEventV1, { kind: 'resync-snapshot' }>): CommandStateData {
  const state = event.state;
  const sameWorld = data.worldId === undefined || data.worldId === state.worldId;
  const tasks = Object.fromEntries(state.tasks.map((task) => [task.taskId, task]));
  const agents = Object.fromEntries(state.agents.map((agent) => [agent.agentId, agent]));
  let submissions: Record<string, SubmissionRecord>;
  if (sameWorld) {
    submissions = data.submissions;
    for (const task of state.tasks) submissions = reconcileSubmissionForTask(submissions, task);
  } else {
    // A restarted server is a new world: stale tasks and acknowledged history do
    // not carry over, and an unacknowledged command is not retried automatically.
    submissions = {};
    for (const sub of Object.values(data.submissions)) {
      if (sub.status.kind !== 'pending') continue;
      const commandId = submissionCommandId(sub);
      submissions[commandId] = {
        ...sub,
        status: {
          kind: 'rejected',
          source: 'world-reset',
          reason: 'Server restarted; unacknowledged command was not retried automatically',
        },
      };
    }
  }
  return {
    ...data,
    worldId: state.worldId,
    revision: state.revision,
    seq: state.seq,
    agents,
    providers: Object.fromEntries(state.providers.map((provider) => [provider.providerId, provider])),
    tasks,
    queue: state.queue,
    submissions,
  };
}

export function reduceCommandEvent(data: CommandStateData, event: CommandEventV1): CommandStateData {
  if (event.kind === 'resync-snapshot') return reduceSnapshot(data, event);
  if (event.kind === 'resync-delta') {
    let next = data;
    for (const delta of event.events) next = applyDeltaEvent(next, delta);
    return { ...next, revision: Math.max(next.revision, event.revision), seq: Math.max(next.seq, event.seq), worldId: event.worldId };
  }
  return applyDeltaEvent(data, event);
}

interface CommandStore extends CommandStateData {
  setConnected(connected: boolean): void;
  enqueueSubmission(submission: SubmissionRecord): void;
  applyEvent(event: CommandEventV1): void;
  applyError(errors: string[], commandId?: string): void;
  reset(): void;
}

export const useCommand = create<CommandStore>((set) => ({
  ...createInitialCommandState(),
  setConnected: (connected) => set({ connected }),
  enqueueSubmission: (submission) =>
    set((state) => recordSubmissionInState(state, submission)),
  applyEvent: (event) => set((state) => reduceCommandEvent(state, event)),
  applyError: (errors, commandId) =>
    set((state) => {
      let next = addCommandError(state, errors, commandId);
      if (commandId !== undefined && next.submissions[commandId]?.status.kind === 'pending') {
        next = {
          ...next,
          submissions: withSubmission(next.submissions, commandId, {
            status: { kind: 'rejected', source: 'wire-error', reason: errors[0] ?? 'command-error' },
          }),
        };
      }
      return next;
    }),
  reset: () => set({ ...createInitialCommandState() }),
}));

/** Submissions still waiting for a receipt/confirmation, in creation order. */
export function pendingOutbox(data: CommandStateData): SubmissionRecord[] {
  return Object.values(data.submissions)
    .filter((sub) => sub.status.kind === 'pending')
    .sort((a, b) => a.createdAt - b.createdAt || submissionCommandId(a).localeCompare(submissionCommandId(b)));
}
