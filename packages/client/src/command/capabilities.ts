import {
  COMMAND_KINDS,
  canRetryTask,
  commandSupportMatrix,
  isSimulatedExecution,
  isTerminalTaskState,
  type AgentIdentity,
  type CommandBodyV1,
  type CommandKind,
  type ExecutionMode,
  type ProviderDescriptor,
  type TaskSnapshot,
} from '@agent-citadel/shared';

/** Contextual capability category shown in the command panel. */
export type CapabilityCategory = 'managed' | 'demo-only' | 'observed' | 'unsupported';

export interface AgentCapabilityView {
  sessionId: string;
  agentId?: string;
  providerId?: string;
  providerLabel?: string;
  execution?: ExecutionMode;
  /** Category of the agent itself (managed/demo-only/observed, or unsupported when unknown). */
  category: CapabilityCategory;
  /** Per-action category: the agent category when supported, otherwise `unsupported`. */
  actionState: Record<CommandKind, CapabilityCategory>;
  limitations: string[];
}

/** Whether a capability category permits issuing commands from the panel. */
export function isActionable(category: CapabilityCategory): boolean {
  return category === 'managed' || category === 'demo-only';
}

export function categoryForExecution(execution: ExecutionMode | undefined): CapabilityCategory {
  if (execution === undefined) return 'unsupported';
  if (isSimulatedExecution(execution)) return 'demo-only';
  if (execution === 'real') return 'managed';
  if (execution === 'observed') return 'observed';
  return 'unsupported';
}

function actionCategoryFor(descriptor: ProviderDescriptor, kind: CommandKind): CapabilityCategory {
  return commandSupportMatrix(descriptor)[kind] ? categoryForExecution(descriptor.execution) : 'unsupported';
}

export function actionStateFor(descriptor: ProviderDescriptor | undefined): Record<CommandKind, CapabilityCategory> {
  const actionState = {} as Record<CommandKind, CapabilityCategory>;
  for (const kind of COMMAND_KINDS) {
    actionState[kind] = descriptor ? actionCategoryFor(descriptor, kind) : 'unsupported';
  }
  return actionState;
}

/** Per-command capability for one provider descriptor. */
export function commandActionState(
  providerId: string | undefined,
  providers: Record<string, ProviderDescriptor>,
  kind: CommandKind,
): CapabilityCategory {
  const descriptor = providerId ? providers[providerId] : undefined;
  return descriptor ? actionCategoryFor(descriptor, kind) : 'unsupported';
}

export const TASK_COMMAND_KINDS = ['cancel-task', 'retry-task'] as const;
export type TaskCommandKind = (typeof TASK_COMMAND_KINDS)[number];

interface TaskCommandSpec {
  allowed(task: TaskSnapshot): boolean;
  body(task: TaskSnapshot): CommandBodyV1;
}

export const TASK_COMMAND_SPECS: Record<TaskCommandKind, TaskCommandSpec> = {
  'cancel-task': {
    allowed: (task) => !isTerminalTaskState(task.state),
    body: (task) => ({
      kind: 'cancel-task',
      taskId: task.taskId,
      runId: task.runId,
      reason: 'cancelled from command panel',
    }),
  },
  'retry-task': {
    allowed: (task) => canRetryTask(task.state),
    body: (task) => ({
      kind: 'retry-task',
      taskId: task.taskId,
      reason: 'retried from command panel',
    }),
  },
};

/** Picks the one task command allowed for this snapshot from the shared specs. */
export function taskActionFor(task: TaskSnapshot): TaskCommandKind | undefined {
  return TASK_COMMAND_KINDS.find((kind) => TASK_COMMAND_SPECS[kind].allowed(task));
}

export function findAgentForSession(
  sessionId: string,
  agents: Record<string, AgentIdentity>,
): AgentIdentity | undefined {
  return Object.values(agents).find((agent) => agent.observedSessionId === sessionId);
}

/** Derives all four capability categories from the server's agent/provider descriptors. */
export function describeAgentCapability(
  sessionId: string,
  agents: Record<string, AgentIdentity>,
  providers: Record<string, ProviderDescriptor>,
): AgentCapabilityView {
  const agent = findAgentForSession(sessionId, agents);
  const descriptor = agent ? providers[agent.providerId] : undefined;
  if (!agent || !descriptor) {
    return {
      sessionId,
      category: 'unsupported',
      actionState: actionStateFor(undefined),
      limitations: ['No registered provider capability for this agent yet.'],
    };
  }
  const category = categoryForExecution(descriptor.execution);
  return {
    sessionId,
    agentId: agent.agentId,
    providerId: descriptor.providerId,
    providerLabel: descriptor.label,
    execution: descriptor.execution,
    category,
    actionState: actionStateFor(descriptor),
    limitations: descriptor.limitations,
  };
}

export interface SelectionSummary {
  categories: CapabilityCategory[];
  plan: AssignmentPlan;
}

export interface AssignmentSkip {
  sessionId: string;
  reason: 'observed' | 'unsupported';
}

export interface AssignmentPlan {
  targets: AgentCapabilityView[];
  skipped: AssignmentSkip[];
}

/** The single assignment decision shared by panel enablement and command dispatch. */
export function planAssignment(capabilities: readonly AgentCapabilityView[]): AssignmentPlan {
  const targets: AgentCapabilityView[] = [];
  const skipped: AssignmentSkip[] = [];
  for (const capability of capabilities) {
    if (capability.category === 'observed') {
      skipped.push({ sessionId: capability.sessionId, reason: 'observed' });
      continue;
    }
    if (!isActionable(capability.actionState['assign-task']) || capability.agentId === undefined) {
      skipped.push({ sessionId: capability.sessionId, reason: 'unsupported' });
      continue;
    }
    targets.push(capability);
  }
  return { targets, skipped };
}

/** Categories for the panel labels/badges and the assignment plan for enablement/dispatch. */
export function summarizeSelection(capabilities: readonly AgentCapabilityView[]): SelectionSummary {
  const categories: CapabilityCategory[] = [...new Set(capabilities.map((capability) => capability.category))];
  if (
    capabilities.some((capability) => Object.values(capability.actionState).includes('unsupported')) &&
    !categories.includes('unsupported')
  ) {
    categories.push('unsupported');
  }
  return { categories, plan: planAssignment(capabilities) };
}
