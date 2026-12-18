import type {
  CommandKind,
  CommandReceipt,
  ExecutionMode,
  TaskSnapshot,
} from '@agent-citadel/shared';
import type { CommandStateData, SubmissionRecord } from '../command-store';
import { commandActionState, type CapabilityCategory } from './capabilities';

export type TaskPhase =
  | 'pending'
  | 'acknowledged'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected';

export const BASE_PHASES: readonly TaskPhase[] = ['pending', 'acknowledged', 'queued', 'running'];

export interface PhaseStep {
  phase: TaskPhase;
  reached: boolean;
  at?: number;
}

export interface TaskView {
  key: string;
  commandId?: string;
  taskId?: string;
  runId?: string;
  kind: CommandKind;
  prompt: string;
  sessionId?: string;
  agentId?: string;
  phase: TaskPhase;
  execution?: ExecutionMode;
  providerId?: string;
  attempt: number;
  duplicate: boolean;
  receipt?: CommandReceipt;
  failure?: string;
  cancelReason?: string;
  summary?: string;
  createdAt: number;
  steps: PhaseStep[];
  task?: TaskSnapshot;
  submission?: SubmissionRecord;
  cancelCapability: CapabilityCategory;
  retryCapability: CapabilityCategory;
}

function taskForSubmission(submission: SubmissionRecord, data: CommandStateData): TaskSnapshot | undefined {
  if (submission.taskId && data.tasks[submission.taskId]) return data.tasks[submission.taskId];
  return Object.values(data.tasks).find(
    (task) =>
      task.createdByCommandId === submission.commandId ||
      task.lastCommandId === submission.commandId ||
      task.transitions.some((transition) => transition.commandId === submission.commandId),
  );
}

function phaseFor(submission: SubmissionRecord | undefined, task: TaskSnapshot | undefined): TaskPhase {
  if (task) return task.state;
  if (submission) {
    if (submission.rejectionCode || (submission.receipt && !submission.receipt.accepted)) return 'rejected';
    if (submission.receipt?.accepted || submission.reconciledFromResync) return 'acknowledged';
    return 'pending';
  }
  return 'pending';
}

function phaseTime(task: TaskSnapshot, phase: TaskPhase): number | undefined {
  if (phase === 'queued') {
    return task.transitions.find((transition) => transition.to === 'queued')?.at;
  }
  if (phase === 'running' || phase === 'completed' || phase === 'failed' || phase === 'cancelled') {
    return task.transitions.find((transition) => transition.to === phase)?.at;
  }
  return undefined;
}

function buildSteps(
  submission: SubmissionRecord | undefined,
  task: TaskSnapshot | undefined,
  phase: TaskPhase,
): PhaseStep[] {
  const receiverAt = submission?.receipt?.at ?? task?.createdAt;
  const acknowledged = Boolean(
    submission?.receipt?.accepted || task || submission?.reconciledFromResync,
  );
  const queuedAt = task ? phaseTime(task, 'queued') ?? (task.state === 'queued' ? task.createdAt : undefined) : undefined;
  const runningAt = task ? phaseTime(task, 'running') : undefined;
  const steps: PhaseStep[] = [
    { phase: 'pending', reached: true, at: submission?.createdAt },
    { phase: 'acknowledged', reached: acknowledged, at: acknowledged ? receiverAt : undefined },
    {
      phase: 'queued',
      reached: Boolean(task && (task.state === 'queued' || queuedAt !== undefined)),
      at: queuedAt,
    },
    {
      phase: 'running',
      reached: Boolean(task && (task.state === 'running' || runningAt !== undefined)),
      at: runningAt,
    },
  ];
  const terminals: TaskPhase[] = [];
  for (const transition of task?.transitions ?? []) {
    if (
      (transition.to === 'completed' || transition.to === 'failed' || transition.to === 'cancelled') &&
      !terminals.includes(transition.to)
    ) {
      terminals.push(transition.to);
    }
  }
  for (const terminal of terminals) {
    steps.push({ phase: terminal, reached: true, at: task ? phaseTime(task, terminal) : undefined });
  }
  if (phase === 'rejected') {
    steps.push({ phase: 'rejected', reached: true, at: submission?.receipt?.at });
  }
  return steps;
}

function capabilitySupported(category: CapabilityCategory): boolean {
  return category === 'managed' || category === 'demo-only';
}

export function cancelAllowed(view: TaskView): boolean {
  if (!view.task) return false;
  return (
    (view.task.state === 'queued' || view.task.state === 'running') &&
    capabilitySupported(view.cancelCapability)
  );
}

export function retryAllowed(view: TaskView): boolean {
  if (!view.task) return false;
  return (
    (view.task.state === 'failed' || view.task.state === 'cancelled') &&
    capabilitySupported(view.retryCapability)
  );
}

/**
 * Builds the task rows for the current selection from server command state and
 * local submissions. Cancel/retry commands attach to their task row instead of
 * creating rows of their own.
 */
export function buildTaskViews(selectedSessionIds: readonly string[], data: CommandStateData): TaskView[] {
  if (selectedSessionIds.length === 0) return [];
  const selected = new Set(selectedSessionIds);
  const views: TaskView[] = [];
  const coveredTaskIds = new Set<string>();

  for (const submission of Object.values(data.submissions)) {
    if (submission.kind !== 'assign-task') continue;
    const task = taskForSubmission(submission, data);
    const sessionId = submission.sessionId ??
      (task ? data.agents[task.agentId]?.observedSessionId : undefined);
    if (!sessionId || !selected.has(sessionId)) continue;
    if (task) coveredTaskIds.add(task.taskId);
    const phase = phaseFor(submission, task);
    const providerId = task?.providerId ?? (submission.agentId ? data.agents[submission.agentId]?.providerId : undefined);
    views.push({
      key: task?.taskId ?? submission.commandId,
      commandId: submission.commandId,
      taskId: task?.taskId,
      runId: task?.runId ?? submission.runId,
      kind: submission.kind,
      prompt: submission.prompt ?? task?.prompt ?? '',
      sessionId,
      agentId: task?.agentId ?? submission.agentId,
      phase,
      // Before the first task event there is no task snapshot yet; the
      // provider descriptor still tells the panel this is a simulated run.
      execution: task?.execution ?? (providerId ? data.providers[providerId]?.execution : undefined),
      providerId,
      attempt: task?.attempt ?? 1,
      duplicate: submission.receipt?.duplicate === true,
      receipt: submission.receipt,
      failure: task?.failure,
      cancelReason: task?.cancelReason,
      summary: task?.summary,
      createdAt: submission.createdAt,
      steps: buildSteps(submission, task, phase),
      task,
      submission,
      cancelCapability: commandActionState(providerId, data.providers, 'cancel-task'),
      retryCapability: commandActionState(providerId, data.providers, 'retry-task'),
    });
  }

  for (const task of Object.values(data.tasks)) {
    if (coveredTaskIds.has(task.taskId)) continue;
    const sessionId = data.agents[task.agentId]?.observedSessionId;
    if (!sessionId || !selected.has(sessionId)) continue;
    const phase = task.state;
    const submission: SubmissionRecord | undefined = undefined;
    views.push({
      key: task.taskId,
      commandId: task.createdByCommandId,
      taskId: task.taskId,
      runId: task.runId,
      kind: 'assign-task',
      prompt: task.prompt,
      sessionId,
      agentId: task.agentId,
      phase,
      execution: task.execution,
      providerId: task.providerId,
      attempt: task.attempt,
      duplicate: false,
      failure: task.failure,
      cancelReason: task.cancelReason,
      summary: task.summary,
      createdAt: task.createdAt,
      steps: buildSteps(submission, task, phase),
      task,
      submission,
      cancelCapability: commandActionState(task.providerId, data.providers, 'cancel-task'),
      retryCapability: commandActionState(task.providerId, data.providers, 'retry-task'),
    });
  }

  return views.sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key));
}
