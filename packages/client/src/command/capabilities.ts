import {
  isCommandSupported,
  type AgentIdentity,
  type CommandKind,
  type ExecutionMode,
  type ProviderDescriptor,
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

export function categoryForExecution(execution: ExecutionMode | undefined): CapabilityCategory {
  if (execution === 'simulated') return 'demo-only';
  if (execution === 'real') return 'managed';
  if (execution === 'observed') return 'observed';
  return 'unsupported';
}

/** Per-command capability for one provider descriptor. */
export function commandActionState(
  providerId: string | undefined,
  providers: Record<string, ProviderDescriptor>,
  kind: CommandKind,
): CapabilityCategory {
  const descriptor = providerId ? providers[providerId] : undefined;
  if (!descriptor) return 'unsupported';
  if (!isCommandSupported(descriptor, kind)) return 'unsupported';
  return categoryForExecution(descriptor.execution);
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
      actionState: { 'assign-task': 'unsupported', 'cancel-task': 'unsupported', 'retry-task': 'unsupported' },
      limitations: ['No registered provider capability for this agent yet.'],
    };
  }
  const category = categoryForExecution(descriptor.execution);
  const action = (kind: CommandKind): CapabilityCategory =>
    isCommandSupported(descriptor, kind) ? category : 'unsupported';
  return {
    sessionId,
    agentId: agent.agentId,
    providerId: descriptor.providerId,
    providerLabel: descriptor.label,
    execution: descriptor.execution,
    category,
    actionState: {
      'assign-task': action('assign-task'),
      'cancel-task': action('cancel-task'),
      'retry-task': action('retry-task'),
    },
    limitations: descriptor.limitations,
  };
}
