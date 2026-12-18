import {
  canRetryTask,
  isTerminalTaskState,
  type CommandKind,
  type CommandReceipt,
  type ExecutionMode,
  type TaskId,
  type TaskSnapshot,
} from '@agent-citadel/shared';
import {
  taskReferencesCommand,
  type CommandStateData,
  type SubmissionRecord,
} from '../command-store';
import { commandActionState, isActionable, type CapabilityCategory } from './capabilities';

export type TaskPhase =
  | 'pending'
  | 'acknowledged'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected';

export type TaskAction = 'cancel' | 'retry';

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
  action?: TaskAction;
  actionCapability: CapabilityCategory;
}

function taskForSubmission(submission: SubmissionRecord, data: TaskViewData): TaskSnapshot | undefined {
  if (submission.taskId && data.tasks[submission.taskId]) return data.tasks[submission.taskId];
  return Object.values(data.tasks).find((task) => taskReferencesCommand(task, submission.commandId));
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

function taskAction(task: TaskSnapshot): TaskAction | undefined {
  if (!isTerminalTaskState(task.state)) return 'cancel';
  if (canRetryTask(task.state)) return 'retry';
  return undefined;
}

function toView(
  task: TaskSnapshot | undefined,
  submission: SubmissionRecord | undefined,
  data: TaskViewData,
): TaskView | undefined {
  const key = task?.taskId ?? submission?.commandId;
  if (!key) return undefined;
  const sessionId = submission?.sessionId ?? (task ? data.agents[task.agentId]?.observedSessionId : undefined);
  if (!sessionId) return undefined;
  const providerId = task?.providerId ??
    (submission?.agentId ? data.agents[submission.agentId]?.providerId : undefined);
  const phase = phaseFor(submission, task);
  const action = task ? taskAction(task) : undefined;
  const actionCapability = action
    ? commandActionState(providerId, data.providers, action === 'cancel' ? 'cancel-task' : 'retry-task')
    : 'unsupported';
  return {
    key,
    commandId: submission?.commandId ?? task?.createdByCommandId,
    taskId: task?.taskId,
    runId: task?.runId ?? submission?.runId,
    kind: submission?.kind ?? 'assign-task',
    prompt: submission?.prompt ?? task?.prompt ?? '',
    sessionId,
    agentId: task?.agentId ?? submission?.agentId,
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
  };
}

export function cancelAllowed(view: TaskView): boolean {
  return view.action === 'cancel' && isActionable(view.actionCapability);
}

export function retryAllowed(view: TaskView): boolean {
  return view.action === 'retry' && isActionable(view.actionCapability);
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
    if (submission.kind !== 'assign-task') continue;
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
