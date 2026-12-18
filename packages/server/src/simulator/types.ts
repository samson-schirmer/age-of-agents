import type { HeroStateKind } from '@agent-citadel/shared';

/** Bump when the trace or script shape changes incompatibly. */
export const SIM_SCHEMA = 1;

export const SIM_AGENT_PRESETS = [5, 20, 100, 500] as const;
export const SIM_SCENARIOS = ['standard', 'bursts', 'visual'] as const;
export type SimScenario = (typeof SIM_SCENARIOS)[number];

/** The 15 workload/fault cases the simulator must exercise. */
export const SIM_CASES = [
  'idle',
  'busy',
  'tool-calls',
  'subagents',
  'success',
  'failure',
  'delays',
  'cancellation',
  'approvals',
  'reconnects',
  'resource-accounting',
  'event-bursts',
  'duplicate-delivery',
  'out-of-order-delivery',
  'ambiguous-acknowledgements',
] as const;
export type SimCase = (typeof SIM_CASES)[number];

/**
 * Fault injection knobs. `duplicateEvery`, `reorderEvery` and `delayEvery` act on
 * delivery sequence numbers; `burstEveryMs`/`burstSize` and `ambiguousAckEvery`
 * shape engine-generated trace events; `disconnectAtMs` closes live WebSocket
 * clients at wall-clock milliseconds after server startup, not logical trace time.
 */
export interface FaultConfig {
  duplicateEvery?: number;
  reorderEvery?: number;
  delayMs?: number;
  delayEvery?: number;
  burstEveryMs?: number;
  burstSize?: number;
  ambiguousAckEvery?: number;
  disconnectAtMs?: number[];
}

export interface SimConfig {
  seed: number;
  agents: number;
  scenario?: SimScenario;
  loopMs?: number;
  iteration?: number;
  /** Wall time used to turn logical ms into ISO timestamps. */
  epochMs?: number;
  maxConcurrency?: number;
  faults?: FaultConfig;
  /** Stop emitting after this logical time (deterministic screenshot scenes). */
  pauseAtMs?: number;
}

export interface NormalizedFaults {
  duplicateEvery?: number;
  reorderEvery?: number;
  delayMs: number;
  delayEvery?: number;
  burstEveryMs?: number;
  burstSize: number;
  ambiguousAckEvery?: number;
  disconnectAtMs: number[];
}

export interface NormalizedSimConfig {
  seed: number;
  agents: number;
  scenario: SimScenario;
  loopMs: number;
  iteration: number;
  epochMs: number;
  maxConcurrency: number;
  faults: NormalizedFaults;
  pauseAtMs?: number;
}

const DEFAULT_LOOP_MS = 60_000;
const DEFAULT_EPOCH_MS = 1_767_225_600_000; // 2026-01-01T00:00:00Z
const DEFAULT_BURST_SIZE = 8;
const MAX_AGENTS = 500;

function positiveInt(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

function optionalPositive(value: number | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

export function normalizeFaults(faults: FaultConfig | undefined): NormalizedFaults {
  const f = faults ?? {};
  const duplicates = optionalPositive(f.duplicateEvery, 'faults.duplicateEvery');
  const reorder = optionalPositive(f.reorderEvery, 'faults.reorderEvery');
  const delayEvery = optionalPositive(f.delayEvery, 'faults.delayEvery');
  const burstEveryMs = optionalPositive(f.burstEveryMs, 'faults.burstEveryMs');
  const ambiguous = optionalPositive(f.ambiguousAckEvery, 'faults.ambiguousAckEvery');
  const delayMs = f.delayMs === undefined ? 0 : f.delayMs;
  if (!Number.isInteger(delayMs) || delayMs < 0) throw new Error('faults.delayMs must be a non-negative integer');
  if (duplicates !== undefined && duplicates < 2) throw new Error('faults.duplicateEvery must be >= 2');
  if (reorder !== undefined && reorder < 2) throw new Error('faults.reorderEvery must be >= 2');
  if (delayEvery !== undefined && delayMs <= 0) throw new Error('faults.delayEvery requires faults.delayMs > 0');
  if (burstEveryMs !== undefined && burstEveryMs < 100) throw new Error('faults.burstEveryMs must be >= 100');
  const burstSize = positiveInt(f.burstSize, DEFAULT_BURST_SIZE, 'faults.burstSize');
  const disconnectAtMs = (f.disconnectAtMs ?? []).map((ms, index) => {
    if (!Number.isInteger(ms) || ms < 0) throw new Error(`faults.disconnectAtMs[${index}] must be a non-negative integer`);
    return ms;
  });
  return {
    duplicateEvery: duplicates,
    reorderEvery: reorder,
    delayMs: delayMs === 0 ? 0 : delayMs,
    ...(delayEvery !== undefined ? { delayEvery } : {}),
    ...(burstEveryMs !== undefined ? { burstEveryMs } : {}),
    burstSize,
    ...(ambiguous !== undefined ? { ambiguousAckEvery: ambiguous } : {}),
    disconnectAtMs,
  };
}

/** Validates and fills defaults; throws a readable error on invalid input. */
export function normalizeConfig(config: SimConfig): NormalizedSimConfig {
  if (!Number.isInteger(config.seed)) throw new Error('seed must be an integer');
  if (!Number.isInteger(config.agents) || config.agents < 1 || config.agents > MAX_AGENTS) {
    throw new Error(`agents must be an integer between 1 and ${MAX_AGENTS}`);
  }
  const scenario = config.scenario ?? 'standard';
  if (!(SIM_SCENARIOS as readonly string[]).includes(scenario)) {
    throw new Error(`scenario must be one of: ${SIM_SCENARIOS.join(', ')}`);
  }
  const loopMs = positiveInt(config.loopMs, DEFAULT_LOOP_MS, 'loopMs');
  const iteration = config.iteration ?? 0;
  if (!Number.isInteger(iteration) || iteration < 0) throw new Error('iteration must be a non-negative integer');
  const epochMs = config.epochMs ?? DEFAULT_EPOCH_MS;
  if (!Number.isFinite(epochMs)) throw new Error('epochMs must be finite');
  const maxConcurrency = positiveInt(
    config.maxConcurrency,
    scenario === 'visual' ? Math.max(2, config.agents) : Math.max(2, Math.ceil(config.agents * 0.6)),
    'maxConcurrency',
  );
  const pauseAtMs = config.pauseAtMs;
  if (pauseAtMs !== undefined && (!Number.isInteger(pauseAtMs) || pauseAtMs < 0)) {
    throw new Error('pauseAtMs must be a non-negative integer');
  }
  return {
    seed: config.seed,
    agents: config.agents,
    scenario,
    loopMs,
    iteration,
    epochMs,
    maxConcurrency,
    faults: normalizeFaults(config.faults),
    ...(pauseAtMs !== undefined ? { pauseAtMs } : {}),
  };
}

/** Human-readable fault list shown in the demo label and status payloads. */
export function describeFaults(faults: NormalizedFaults): string[] {
  const out: string[] = [];
  if (faults.duplicateEvery) out.push(`duplicateEvery=${faults.duplicateEvery}`);
  if (faults.reorderEvery) out.push(`reorderEvery=${faults.reorderEvery}`);
  if (faults.delayEvery) out.push(`delayMs=${faults.delayMs} every ${faults.delayEvery}`);
  if (faults.burstEveryMs) out.push(`burst ${faults.burstSize} every ${faults.burstEveryMs}ms`);
  if (faults.ambiguousAckEvery) out.push(`ambiguousAckEvery=${faults.ambiguousAckEvery}`);
  for (const ms of faults.disconnectAtMs) out.push(`disconnectAt=${ms}ms`);
  return out;
}

/** Parses `--faults duplicateEvery=7,reorderEvery=11,disconnectAt=2500|6000`. */
export function parseFaultSpec(spec: string | undefined): FaultConfig | undefined {
  if (!spec || !spec.trim()) return undefined;
  const faults: FaultConfig = {};
  const number = (key: string, raw: string | undefined): number => {
    const n = Number(raw);
    if (!raw || !Number.isInteger(n)) throw new Error(`fault ${key} expects an integer, got "${raw ?? ''}"`);
    return n;
  };
  for (const part of spec.split(',')) {
    const [rawKey, rawValue] = part.trim().split('=');
    switch (rawKey) {
      case 'duplicateEvery':
        faults.duplicateEvery = number(rawKey, rawValue);
        break;
      case 'reorderEvery':
        faults.reorderEvery = number(rawKey, rawValue);
        break;
      case 'delayMs':
        faults.delayMs = number(rawKey, rawValue);
        break;
      case 'delayEvery':
        faults.delayEvery = number(rawKey, rawValue);
        break;
      case 'burstEveryMs':
        faults.burstEveryMs = number(rawKey, rawValue);
        break;
      case 'burstSize':
        faults.burstSize = number(rawKey, rawValue);
        break;
      case 'ambiguousAckEvery':
        faults.ambiguousAckEvery = number(rawKey, rawValue);
        break;
      case 'disconnectAt':
        faults.disconnectAtMs = (rawValue ?? '').split('|').map((ms) => number('disconnectAt', ms));
        break;
      default:
        throw new Error(`Unknown fault key: ${rawKey}`);
    }
  }
  return faults;
}

export interface AgentSpawnedPayload {
  sessionId: string;
  title: string;
  projectDir: string;
  projectName: string;
  model: string;
  gitBranch: string;
  teamColor: number;
  contextTokens: number;
  contextWindowTokens: number;
}
export interface AgentStatePayload {
  state: HeroStateKind;
}
export interface ToolCallPayload {
  tool: string;
  detail: string;
}
export interface TranscriptPayload {
  role: 'user' | 'assistant';
  text: string;
}
export interface ResourcePayload {
  inputTokens: number;
  outputTokens: number;
  contextTokens: number;
  contextWindowTokens: number;
}
export interface MissionStartedPayload {
  taskId: string;
  commandId: string;
  prompt: string;
}
export interface MissionFinishedPayload {
  taskId: string;
  status: 'completed' | 'failed' | 'cancelled';
  summary: string;
}
export interface TaskRefPayload {
  taskId: string;
  commandId: string;
}
export interface TaskAssignedPayload extends TaskRefPayload {
  prompt: string;
}
export interface TaskQueuedPayload {
  taskId: string;
  activeTasks: number;
}
export interface TaskCancelledPayload {
  taskId: string;
  reason: string;
  cancelledBy: 'user' | 'policy';
}
export interface ReceiptAmbiguousPayload extends TaskRefPayload {
  reason: 'ack-timeout' | 'transport-reset';
}
export interface ReceiptReconciledPayload extends TaskRefPayload {
  outcome: 'confirmed' | 'duplicate-suppressed';
}
export interface SubagentPayload {
  peonId: string;
  parentSessionId: string;
  state: HeroStateKind;
  currentTool?: string;
  description: string;
}
export interface SubagentCompletedPayload {
  peonId: string;
}
export interface ApprovalRequestedPayload {
  questionId: string;
  kind: 'tool-permission' | 'plan-approval';
  tool: string;
  detail: string;
}
export interface ApprovalResolvedPayload {
  questionId: string;
  decision: 'allow' | 'deny' | 'expired';
}
export interface ProviderEventPayload {
  reason: string;
  resync?: boolean;
}
export interface DelayPayload {
  delayMs: number;
  reason: string;
}
export interface BurstPayload {
  burstId: string;
  size: number;
}

interface PayloadByKind {
  'agent-spawned': AgentSpawnedPayload;
  'agent-state': AgentStatePayload;
  'tool-call': ToolCallPayload;
  transcript: TranscriptPayload;
  resource: ResourcePayload;
  'mission-started': MissionStartedPayload;
  'mission-finished': MissionFinishedPayload;
  'task-assigned': TaskAssignedPayload;
  'command-acknowledged': TaskRefPayload;
  'task-queued': TaskQueuedPayload;
  'task-started': { taskId: string };
  'task-cancelled': TaskCancelledPayload;
  'receipt-ambiguous': ReceiptAmbiguousPayload;
  'receipt-reconciled': ReceiptReconciledPayload;
  'subagent-spawned': SubagentPayload;
  'subagent-updated': SubagentPayload;
  'subagent-completed': SubagentCompletedPayload;
  'approval-requested': ApprovalRequestedPayload;
  'approval-resolved': ApprovalResolvedPayload;
  'provider-disconnected': ProviderEventPayload;
  'provider-reconnected': ProviderEventPayload;
  delay: DelayPayload;
  burst: BurstPayload;
}
export type SimEventKind = keyof PayloadByKind;

export type SimPayloadFor<K extends SimEventKind> = PayloadByKind[K];

interface EventEnvelope {
  seq: number;
  logicalTimeMs: number;
  iteration: number;
  agentId?: string;
  taskId?: string;
  commandId?: string;
}

export type SimTraceEvent = {
  [K in SimEventKind]: EventEnvelope & { kind: K; payload: PayloadByKind[K] };
}[SimEventKind];

export interface SimTraceSummary {
  agents: number;
  events: number;
  kinds: Partial<Record<SimEventKind, number>>;
  /** How many events exercise each of the required workload cases. */
  cases: Record<SimCase, number>;
  tasks: { started: number; succeeded: number; failed: number; cancelled: number };
  tokens: { input: number; output: number; context: number };
  burstEvents: number;
}

export interface SimTrace {
  schema: typeof SIM_SCHEMA;
  simulator: 'age-of-agents-simulator';
  scenario: SimScenario;
  seed: number;
  agents: number;
  loopMs: number;
  iteration: number;
  events: SimTraceEvent[];
  summary: SimTraceSummary;
  digest: string;
}

/** A hand-authored script that compiles to the same trace shape as a generated workload. */
export interface ScriptStep {
  at: number;
  agentId?: string;
  kind: SimEventKind;
  payload: Record<string, unknown>;
}
export interface ScriptedScenario {
  schema: 1;
  name: string;
  seed?: number;
  agents?: number;
  loopMs?: number;
  steps: ScriptStep[];
}
