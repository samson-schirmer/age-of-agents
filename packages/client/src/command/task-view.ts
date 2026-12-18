import type {
  CommandKind,
  CommandReceipt,
  ExecutionMode,
  TaskId,
  TaskSnapshot,
} from '@agent-citadel/shared';
import {
  submissionAgentId,
  submissionCommandId,
  submissionKind,
  submissionPrompt,
  submissionTaskId,
  taskReferencesCommand,
  type CommandStateData,
  type SubmissionRecord,
} from '../command-store';
import { commandActionState, isActionable, type CapabilityCategory } from './capabilities';
import { taskActionFor, type TaskCommandKind } from './command-client';

export type TaskPhase =
  | 'pending'
  | 'acknowledged'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected';

export interface PhaseStep {
  phase: TaskPhase;
  reached: boolean;
  at?: number;
}

export type TaskViewData = Pick<CommandStateData, 'agents' | 'providers' | 'tasks' | 'submissions'>;

export interface TaskView {
  key: string;
  commandId?: string;
  taskId?: TaskId;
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
  action?: TaskCommandKind;
  actionCapability: CapabilityCategory;
  actionable: boolean;
}

function taskForSubmission(submission: SubmissionRecord, data: TaskViewData): TaskSnapshot | undefined {
  const taskId = submissionTaskId(submission);
  if (taskId && data.tasks[taskId]) return data.tasks[taskId];
  return Object.values(data.tasks).find((task) => taskReferencesCommand(task, submissionCommandId(submission)));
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
  return task.transitions.find((transition) => transition.to === phase)?.at;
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

function toView(
  task: TaskSnapshot | undefined,
  submission: SubmissionRecord | undefined,
  data: TaskViewData,
): TaskView | undefined {
  const commandId = submission ? submissionCommandId(submission) : undefined;
  const key = task?.taskId ?? commandId;
  if (!key) return undefined;
  const sessionId = submission?.sessionId ?? (task ? data.agents[task.agentId]?.observedSessionId : undefined);
  if (!sessionId) return undefined;
  const submissionAgent = submission ? submissionAgentId(submission) : undefined;
  const providerId = task?.providerId ?? (submissionAgent ? data.agents[submissionAgent]?.providerId : undefined);
  const phase = phaseFor(submission, task);
  const action = task ? taskActionFor(task) : undefined;
  const actionCapability = action ? commandActionState(providerId, data.providers, action) : 'unsupported';
  return {
    key,
    commandId: commandId ?? task?.createdByCommandId,
    taskId: task?.taskId,
    runId: task?.runId,
    kind: submission ? submissionKind(submission) : 'assign-task',
    prompt: (submission ? submissionPrompt(submission) : undefined) ?? task?.prompt ?? '',
    sessionId,
    agentId: task?.agentId ?? submissionAgent,
    phase,
    // Before the first task event there is no task snapshot yet; the
    // provider descriptor still tells the panel this is a simulated run.
    execution: task?.execution ?? (providerId ? data.providers[providerId]?.execution : undefined),
    providerId,
    attempt: task?.attempt ?? 1,
    duplicate: submission?.receipt?.duplicate === true,
    receipt: submission?.receipt,
    failure: task?.failure,
    cancelReason: task?.cancelReason,
    summary: task?.summary,
    createdAt: submission?.createdAt ?? task?.createdAt ?? 0,
    steps: buildSteps(submission, task, phase),
    task,
    submission,
    action,
    actionCapability,
    actionable: action !== undefined && isActionable(actionCapability),
  };
}

/**
 * Builds the task rows for the current selection from server command state and
 * local submissions. Cancel/retry commands attach to their task row instead of
 * creating rows of their own.
 */
export function buildTaskViews(selectedSessionIds: readonly string[], data: TaskViewData): TaskView[] {
  if (selectedSessionIds.length === 0) return [];
  const selected = new Set(selectedSessionIds);
  const views: TaskView[] = [];
  const coveredTaskIds = new Set<string>();

  for (const submission of Object.values(data.submissions)) {
    if (submissionKind(submission) !== 'assign-task') continue;
    const task = taskForSubmission(submission, data);
    const view = toView(task, submission, data);
    if (!view || !view.sessionId || !selected.has(view.sessionId)) continue;
    if (task) coveredTaskIds.add(task.taskId);
    views.push(view);
  }

  for (const task of Object.values(data.tasks)) {
    if (coveredTaskIds.has(task.taskId)) continue;
    const view = toView(task, undefined, data);
    if (!view || !view.sessionId || !selected.has(view.sessionId)) continue;
    views.push(view);
  }

  return views.sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key));
}
