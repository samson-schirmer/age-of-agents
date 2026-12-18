import type { ExecutionMode, TaskSnapshot } from '@agent-citadel/shared';
import {
  submissionAgentId,
  submissionPrompt,
  submissionTaskId,
  taskReferencesCommand,
  type CommandStateData,
  type SubmissionRecord,
} from '../command-store';
import {
  commandActionState,
  isActionable,
  taskActionFor,
  type CapabilityCategory,
  type TaskCommandKind,
} from './capabilities';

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
  task?: TaskSnapshot;
  submission?: SubmissionRecord;
  sessionId: string;
  phase: TaskPhase;
  steps: PhaseStep[];
  action?: TaskCommandKind;
  actionable: boolean;
  providerId?: string;
  execution?: ExecutionMode;
  prompt: string;
  agentId?: string;
  actionCapability: CapabilityCategory;
}

function taskForSubmission(submission: SubmissionRecord, data: TaskViewData): TaskSnapshot | undefined {
  const taskId = submissionTaskId(submission);
  if (taskId && data.tasks[taskId]) return data.tasks[taskId];
  return Object.values(data.tasks).find((task) =>
    taskReferencesCommand(task, submission.envelope.commandId),
  );
}

function phaseFor(submission: SubmissionRecord | undefined, task: TaskSnapshot | undefined): TaskPhase {
  if (task) return task.state;
  if (!submission) return 'pending';
  if (submission.status.kind === 'acknowledged') return 'acknowledged';
  if (submission.status.kind === 'rejected') return 'rejected';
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
  const receipt = submission && 'receipt' in submission.status ? submission.status.receipt : undefined;
  const receiverAt = receipt?.at ?? task?.createdAt;
  const acknowledged = submission?.status.kind === 'acknowledged' || Boolean(task);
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
    steps.push({ phase: 'rejected', reached: true, at: receipt?.at });
  }
  return steps;
}

function toView(
  task: TaskSnapshot | undefined,
  submission: SubmissionRecord | undefined,
  data: TaskViewData,
): TaskView | undefined {
  const key = task?.taskId ?? submission?.envelope.commandId;
  if (!key) return undefined;
  const sessionId = submission?.sessionId ?? (task ? data.agents[task.agentId]?.observedSessionId : undefined);
  if (!sessionId) return undefined;
  const submissionAgent = submission ? submissionAgentId(submission) : undefined;
  const providerId = task?.providerId ?? (submissionAgent ? data.agents[submissionAgent]?.providerId : undefined);
  const execution = task?.execution ?? (providerId ? data.providers[providerId]?.execution : undefined);
  const prompt = (submission ? submissionPrompt(submission) : undefined) ?? task?.prompt ?? '';
  const agentId = task?.agentId ?? submissionAgent;
  const phase = phaseFor(submission, task);
  const action = task ? taskActionFor(task) : undefined;
  const actionCapability = action ? commandActionState(providerId, data.providers, action) : 'unsupported';
  const actionable = isActionable(actionCapability);
  return {
    key,
    task,
    submission,
    sessionId,
    phase,
    steps: buildSteps(submission, task, phase),
    action,
    actionable,
    providerId,
    execution,
    prompt,
    agentId,
    actionCapability,
  };
}

function createdAtOf(view: TaskView): number {
  return view.submission?.createdAt ?? view.task?.createdAt ?? 0;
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
    if (submission.envelope.command.kind !== 'assign-task') continue;
    const task = taskForSubmission(submission, data);
    const view = toView(task, submission, data);
    if (!view || !selected.has(view.sessionId)) continue;
    if (task) coveredTaskIds.add(task.taskId);
    views.push(view);
  }

  for (const task of Object.values(data.tasks)) {
    if (coveredTaskIds.has(task.taskId)) continue;
    const view = toView(task, undefined, data);
    if (!view || !selected.has(view.sessionId)) continue;
    views.push(view);
  }

  return views.sort((a, b) => createdAtOf(a) - createdAtOf(b) || a.key.localeCompare(b.key));
}
