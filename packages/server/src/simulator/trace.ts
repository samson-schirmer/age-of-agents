import { createHash } from 'node:crypto';
import {
  SIM_CASES,
  SIM_SCHEMA,
  type NormalizedSimConfig,
  type ScriptedScenario,
  type SimCase,
  type SimEventKind,
  type SimPayloadFor,
  type SimTrace,
  type SimTraceEvent,
  type SimTraceSummary,
} from './types.js';

/** All trace event kinds as runtime values (for script/schema validation). */
export const SIM_EVENT_KINDS: readonly SimEventKind[] = [
  'agent-spawned',
  'agent-state',
  'tool-call',
  'transcript',
  'resource',
  'mission-started',
  'mission-finished',
  'task-assigned',
  'command-acknowledged',
  'task-queued',
  'task-started',
  'task-cancelled',
  'receipt-ambiguous',
  'receipt-reconciled',
  'subagent-spawned',
  'subagent-updated',
  'subagent-completed',
  'approval-requested',
  'approval-resolved',
  'provider-disconnected',
  'provider-reconnected',
  'delay',
  'burst',
];
const KIND_SET: ReadonlySet<string> = new Set(SIM_EVENT_KINDS);

export function isSimEventKind(value: unknown): value is SimEventKind {
  return typeof value === 'string' && KIND_SET.has(value);
}

function countBy<K extends string>(events: SimTraceEvent[], pick: (event: SimTraceEvent) => K | undefined): Partial<Record<K, number>> {
  const counts: Partial<Record<K, number>> = {};
  for (const event of events) {
    const key = pick(event);
    if (key !== undefined) counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

const has = (events: SimTraceEvent[], kind: SimEventKind, where?: (event: SimTraceEvent) => boolean): number =>
  events.filter((event) => event.kind === kind && (!where || where(event))).length;

function summarize(events: SimTraceEvent[], agents: number): SimTraceSummary {
  const kinds = countBy(events, (event) => event.kind);
  const stateCount = (state: string): number =>
    has(events, 'agent-state', (event) =>
      event.kind === 'agent-state' && event.payload.state === state,
    );
  const mission = (status: string): number =>
    has(events, 'mission-finished', (event) =>
      event.kind === 'mission-finished' && event.payload.status === status,
    );
  const cases: Record<SimCase, number> = {
    idle: stateCount('idle') + stateCount('sleeping'),
    busy: stateCount('thinking') + stateCount('working'),
    'tool-calls': has(events, 'tool-call'),
    subagents: has(events, 'subagent-spawned'),
    success: mission('completed'),
    failure: mission('failed'),
    delays: has(events, 'delay'),
    cancellation: has(events, 'task-cancelled'),
    approvals: has(events, 'approval-requested') + has(events, 'approval-resolved'),
    reconnects: has(events, 'provider-disconnected') + has(events, 'provider-reconnected'),
    'resource-accounting': has(events, 'resource'),
    'event-bursts': has(events, 'burst'),
    // Delivery-order faults are applied after the trace is sealed.
    'duplicate-delivery': 0,
    'out-of-order-delivery': 0,
    'ambiguous-acknowledgements': has(events, 'receipt-ambiguous') + has(events, 'receipt-reconciled'),
  };
  const latestUsage = new Map<string, { input: number; output: number; context: number }>();
  for (const event of events) {
    if (event.kind !== 'resource') continue;
    latestUsage.set(event.agentId ?? `anonymous:${event.seq}`, {
      input: event.payload.inputTokens,
      output: event.payload.outputTokens,
      context: event.payload.contextTokens,
    });
  }
  let input = 0;
  let output = 0;
  let context = 0;
  for (const usage of latestUsage.values()) {
    input += usage.input;
    output += usage.output;
    context += usage.context;
  }
  return {
    agents,
    events: events.length,
    kinds,
    cases,
    tasks: {
      started: has(events, 'task-started'),
      succeeded: mission('completed'),
      failed: mission('failed'),
      cancelled: mission('cancelled'),
    },
    tokens: { input, output, context },
    burstEvents: events.reduce((sum, event) => sum + (event.kind === 'burst' ? event.payload.size : 0), 0),
  };
}

/** Cases exercised by delivery faults, merged into the trace's own coverage for the full 15-case matrix. */
export function mergeDeliveryCoverage(
  cases: Record<SimCase, number>,
  delivery: { duplicates: number; reordered: number },
): Record<SimCase, number> {
  return {
    ...cases,
    'duplicate-delivery': delivery.duplicates,
    'out-of-order-delivery': delivery.reordered,
  };
}

export function missingCases(cases: Record<SimCase, number>): SimCase[] {
  return SIM_CASES.filter((name) => (cases[name] ?? 0) === 0);
}

function digestOf(events: SimTraceEvent[]): string {
  return createHash('sha256').update(JSON.stringify(events)).digest('hex');
}

export interface TraceMeta {
  scenario: SimTrace['scenario'];
  seed: number;
  agents: number;
  loopMs: number;
  iteration: number;
}

export function sealTrace(meta: TraceMeta, events: SimTraceEvent[]): SimTrace {
  return {
    schema: SIM_SCHEMA,
    simulator: 'age-of-agents-simulator',
    ...meta,
    events,
    summary: summarize(events, meta.agents),
    digest: digestOf(events),
  };
}

export interface TraceValidation {
  ok: boolean;
  errors: string[];
}

/** Runtime contract for traces read from disk or sent across the harness boundary. */
export function validateTrace(input: unknown): TraceValidation {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null) return { ok: false, errors: ['trace must be an object'] };
  const trace = input as Record<string, unknown>;
  if (trace.schema !== SIM_SCHEMA) errors.push(`schema must be ${SIM_SCHEMA}`);
  if (trace.simulator !== 'age-of-agents-simulator') errors.push('simulator must be age-of-agents-simulator');
  if (typeof trace.scenario !== 'string') errors.push('scenario must be a string');
  for (const key of ['seed', 'agents', 'loopMs', 'iteration'] as const) {
    const value = trace[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < (key === 'seed' ? -Number.MAX_SAFE_INTEGER : 0)) {
      errors.push(`${key} must be an integer`);
    }
  }
  if (!Array.isArray(trace.events)) {
    errors.push('events must be an array');
    return { ok: false, errors };
  }
  let lastSeq = -1;
  let lastTime = -1;
  trace.events.forEach((raw, index) => {
    const where = `events[${index}]`;
    if (typeof raw !== 'object' || raw === null) {
      errors.push(`${where} must be an object`);
      return;
    }
    const event = raw as Record<string, unknown>;
    if (!Number.isInteger(event.seq) || (event.seq as number) <= lastSeq) {
      errors.push(`${where}.seq must be strictly increasing`);
    } else {
      lastSeq = event.seq as number;
    }
    if (!Number.isInteger(event.logicalTimeMs) || (event.logicalTimeMs as number) < 0) {
      errors.push(`${where}.logicalTimeMs must be a non-negative integer`);
    } else if ((event.logicalTimeMs as number) < lastTime) {
      errors.push(`${where}.logicalTimeMs must not move backwards`);
    } else {
      lastTime = event.logicalTimeMs as number;
    }
    if (!isSimEventKind(event.kind)) errors.push(`${where}.kind is unknown: ${String(event.kind)}`);
    if (typeof event.payload !== 'object' || event.payload === null) errors.push(`${where}.payload must be an object`);
  });
  if (errors.length === 0) {
    const events = trace.events as SimTraceEvent[];
    const expected = digestOf(events);
    if (trace.digest !== expected) errors.push('digest does not match events');
    const summary = trace.summary as SimTraceSummary | undefined;
    if (!summary || summary.events !== events.length) errors.push('summary.events does not match events length');
  }
  return { ok: errors.length === 0, errors };
}

/** Compiles a hand-authored script into the standard sealed trace shape. */
export function traceFromScript(script: ScriptedScenario): SimTrace {
  if (script.schema !== 1) throw new Error('script schema must be 1');
  if (!Array.isArray(script.steps)) throw new Error('script steps must be an array');
  const ordered = script.steps
    .map((step, index) => ({ step, index }))
    .sort((a, b) => a.step.at - b.step.at || a.index - b.index);
  const events: SimTraceEvent[] = [];
  let lastTime = 0;
  for (const { step, index } of ordered) {
    if (!Number.isInteger(step.at) || step.at < lastTime) {
      throw new Error(`script step ${index}: "at" must be a non-decreasing integer`);
    }
    if (!isSimEventKind(step.kind)) throw new Error(`script step ${index}: unknown kind "${String(step.kind)}"`);
    if (typeof step.payload !== 'object' || step.payload === null) {
      throw new Error(`script step ${index}: "payload" must be an object`);
    }
    lastTime = step.at;
    const agentId = step.agentId;
    events.push({
      seq: events.length,
      logicalTimeMs: step.at,
      iteration: 0,
      ...(agentId !== undefined ? { agentId } : {}),
      kind: step.kind,
      payload: step.payload as SimPayloadFor<SimEventKind>,
    } as SimTraceEvent);
  }
  const agents = script.agents ?? new Set(events.map((event) => event.agentId).filter(Boolean)).size;
  return sealTrace(
    { scenario: 'standard', seed: script.seed ?? 0, agents, loopMs: script.loopMs ?? 60_000, iteration: 0 },
    events,
  );
}

/** Replays a trace into any sink in sequence order. */
export function replayTrace(trace: SimTrace, sink: (event: SimTraceEvent) => void): number {
  for (const event of trace.events) sink(event);
  return trace.events.length;
}

export function traceMetaFromConfig(config: NormalizedSimConfig): TraceMeta {
  return {
    scenario: config.scenario,
    seed: config.seed,
    agents: config.agents,
    loopMs: config.loopMs,
    iteration: config.iteration,
  };
}

export type { SimTraceEvent };
