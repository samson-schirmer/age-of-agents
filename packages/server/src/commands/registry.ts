import { createHash } from 'node:crypto';
import {
  DEMO_PROVIDER_ID,
  asAgentId,
  asObservedSessionId,
  createObservationProviderDescriptors,
  validateProviderDescriptorInput,
  type AgentIdentity,
  type AgentId,
  type ExecutionMode,
  type ProviderDescriptor,
  type RunId,
  type TaskSnapshot,
} from '@agent-citadel/shared';

/** Callbacks a provider adapter uses to report the outcome of an admitted run. */
export interface RunCallbacks {
  completed(runId: RunId, summary?: string): void;
  failed(runId: RunId, error: string): void;
  cancelled(runId: RunId, reason?: string): void;
}

export interface ProviderAdapter {
  readonly descriptor: ProviderDescriptor;
  startRun(task: TaskSnapshot, runId: RunId, callbacks: RunCallbacks): void;
  /** Returns true when the adapter accepted the cancellation and will not complete the run. */
  cancelRun(runId: RunId): boolean;
  dispose(): void;
}

/**
 * Capability descriptors and execution adapters keyed by provider id.
 * Observation-only descriptors are always present; an executable adapter is
 * registered only by the mode that owns it (demo mode registers the simulator).
 */
export class ProviderRegistry {
  private readonly descriptors = new Map<string, ProviderDescriptor>();
  private readonly adapters = new Map<string, ProviderAdapter>();

  constructor(initial: ProviderDescriptor[] = createObservationProviderDescriptors()) {
    for (const descriptor of initial) {
      const check = validateProviderDescriptorInput(descriptor);
      if (!check.ok) throw new Error(`Invalid provider descriptor: ${check.errors.join('; ')}`);
      if (this.descriptors.has(descriptor.providerId)) {
        throw new Error(`Duplicate provider descriptor: ${descriptor.providerId}`);
      }
      this.descriptors.set(descriptor.providerId, check.value);
    }
  }

  registerAdapter(adapter: ProviderAdapter): void {
    const check = validateProviderDescriptorInput(adapter.descriptor);
    if (!check.ok) throw new Error(`Invalid provider descriptor: ${check.errors.join('; ')}`);
    const id = check.value.providerId;
    if (this.adapters.has(id)) throw new Error(`Duplicate provider adapter: ${id}`);
    const existing = this.descriptors.get(id);
    // An adapter must not relabel an existing provider's execution mode (for
    // example turning observation-only ids into simulated or real ones).
    if (existing && existing.execution !== check.value.execution) {
      throw new Error(`Provider ${id} already declared as ${existing.execution}; cannot register ${check.value.execution}`);
    }
    this.descriptors.set(id, check.value);
    this.adapters.set(id, adapter);
  }

  descriptor(providerId: string): ProviderDescriptor | undefined {
    return this.descriptors.get(providerId);
  }

  adapter(providerId: string): ProviderAdapter | undefined {
    return this.adapters.get(providerId);
  }

  list(): ProviderDescriptor[] {
    return [...this.descriptors.values()].sort((a, b) => a.providerId.localeCompare(b.providerId));
  }

  dispose(): void {
    for (const adapter of this.adapters.values()) adapter.dispose();
  }
}

/**
 * Stable app-managed agent id derived from provider + observed session id, so
 * re-registering the same observed session (including after a restart) yields
 * the same identity while remaining distinct from the raw session id.
 */
export function deriveAgentId(providerId: string, observedSessionId: string): AgentId {
  if (providerId === DEMO_PROVIDER_ID) {
    const match = /^sim-agent-(\d{1,6})$/.exec(observedSessionId);
    if (match) return asAgentId(`agent-demo-${match[1].padStart(4, '0')}`);
  }
  const tag = providerId === DEMO_PROVIDER_ID ? 'demo' : 'obs';
  const digest = createHash('sha256').update(`${providerId}:${observedSessionId}`).digest('hex').slice(0, 12);
  return asAgentId(`agent-${tag}-${digest}`);
}

export interface RegisterAgentInput {
  providerId: string;
  execution: ExecutionMode;
  observedSessionId?: string;
  displayName?: string;
}

/** Maps observed session ids and managed agents onto stable AgentIdentity records. */
export class AgentRegistry {
  private readonly byId = new Map<AgentId, AgentIdentity>();
  private readonly byObserved = new Map<string, AgentId>();
  private managedCounter = 0;

  private observedKey(providerId: string, observedSessionId: string): string {
    return `${providerId}\u0000${observedSessionId}`;
  }

  /** O(1) lookup used to detect whether re-registering a session changed its display name. */
  find(providerId: string, observedSessionId?: string): AgentIdentity | undefined {
    if (observedSessionId === undefined) return undefined;
    const id = this.byObserved.get(this.observedKey(providerId, observedSessionId));
    return id === undefined ? undefined : this.byId.get(id);
  }

  register(input: RegisterAgentInput): AgentIdentity {
    if (!/^[a-z0-9][a-z0-9/-]{0,63}$/.test(input.providerId)) {
      throw new Error(`Invalid provider id: ${input.providerId}`);
    }
    const observedKey = input.observedSessionId ? this.observedKey(input.providerId, input.observedSessionId) : undefined;
    const existingId = observedKey ? this.byObserved.get(observedKey) : undefined;
    if (existingId) {
      const existing = this.byId.get(existingId)!;
      if (input.displayName !== undefined && existing.displayName !== input.displayName) {
        const updated = { ...existing, displayName: input.displayName };
        this.byId.set(existingId, updated);
        return updated;
      }
      return existing;
    }
    let agentId: AgentId;
    if (input.observedSessionId) {
      agentId = deriveAgentId(input.providerId, input.observedSessionId);
    } else {
      do {
        this.managedCounter += 1;
        agentId = asAgentId(`agent-managed-${String(this.managedCounter).padStart(4, '0')}`);
      } while (this.byId.has(agentId));
    }
    const collision = this.byId.get(agentId);
    if (collision && collision.providerId !== input.providerId) {
      throw new Error(`Agent id collision for ${agentId}`);
    }
    const identity: AgentIdentity = {
      agentId,
      providerId: input.providerId,
      execution: input.execution,
      ...(input.observedSessionId !== undefined ? { observedSessionId: asObservedSessionId(input.observedSessionId) } : {}),
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
    };
    this.byId.set(agentId, identity);
    if (observedKey) this.byObserved.set(observedKey, agentId);
    return identity;
  }

  get(agentId: AgentId): AgentIdentity | undefined {
    return this.byId.get(agentId);
  }

  list(): AgentIdentity[] {
    return [...this.byId.values()].sort((a, b) => a.agentId.localeCompare(b.agentId));
  }
}
