import {
  DEMO_PROVIDER_ID,
  asAgentId,
  asCommandId,
  asRunId,
  asTaskId,
  asWorldId,
  type AgentId,
  type CommandEnvelopeV1,
  type RunId,
  type TaskId,
  type WorldId,
} from '@agent-citadel/shared';
import {
  CommandGateway,
  DemoProviderAdapter,
  type CommandGatewayOptions,
  type DemoProviderOptions,
  type ProviderScheduler,
} from '../src/commands/index.js';

export interface ScheduledTimer {
  id: number;
  fn: () => void;
  ms: number;
  cleared: boolean;
}

/** Deterministic provider scheduler owned by the demo adapter contract tests. */
export class ManualScheduler implements ProviderScheduler {
  private nextId = 1;
  readonly timers: ScheduledTimer[] = [];

  setTimeout(fn: () => void, ms: number): unknown {
    const timer: ScheduledTimer = { id: this.nextId++, fn, ms, cleared: false };
    this.timers.push(timer);
    return timer.id;
  }

  clearTimeout(handle: unknown): void {
    const timer = this.timers.find((item) => item.id === handle);
    if (timer) timer.cleared = true;
  }

  pending(): ScheduledTimer[] {
    return this.timers.filter((timer) => !timer.cleared);
  }

  fireNext(): boolean {
    const timer = this.pending()[0];
    if (!timer) return false;
    timer.cleared = true;
    timer.fn();
    return true;
  }

  fireAll(): number {
    let fired = 0;
    while (this.fireNext()) fired += 1;
    return fired;
  }
}

export function createTestClock(start = 1_000_000): { now: () => number; peak: () => number } {
  let value = start;
  return {
    now: () => {
      value += 1;
      return value;
    },
    peak: () => value,
  };
}

const ISSUED_AT = '2026-12-18T00:00:00.000Z';

export function assignEnvelope(
  commandId: string,
  agentId: AgentId,
  prompt = 'Fix the failing tests',
): CommandEnvelopeV1 {
  return {
    v: 1,
    commandId: asCommandId(commandId),
    issuedAt: ISSUED_AT,
    command: { kind: 'assign-task', agentId, instruction: { prompt } },
  };
}

export function cancelEnvelope(
  commandId: string,
  taskId: TaskId,
  runId?: RunId,
  reason = 'cancelled in test',
): CommandEnvelopeV1 {
  return {
    v: 1,
    commandId: asCommandId(commandId),
    issuedAt: ISSUED_AT,
    command: {
      kind: 'cancel-task',
      taskId: typeof taskId === 'string' ? taskId : asTaskId(taskId),
      ...(runId !== undefined ? { runId: typeof runId === 'string' ? asRunId(runId) : runId } : {}),
      reason,
    },
  };
}

export function retryEnvelope(commandId: string, taskId: TaskId, reason = 'retry after failure'): CommandEnvelopeV1 {
  return {
    v: 1,
    commandId: asCommandId(commandId),
    issuedAt: ISSUED_AT,
    command: { kind: 'retry-task', taskId, reason },
  };
}

export interface GatewayFixture {
  gateway: CommandGateway;
  adapter: DemoProviderAdapter;
  scheduler: ManualScheduler;
  clock: ReturnType<typeof createTestClock>;
  agentId: AgentId;
}

export function makeGateway(
  options: {
    worldId?: WorldId;
    gateway?: Partial<CommandGatewayOptions>;
    demo?: DemoProviderOptions;
    scheduler?: ManualScheduler;
    registerDemoAgent?: boolean;
  } = {},
): GatewayFixture {
  const scheduler = options.scheduler ?? new ManualScheduler();
  const clock = createTestClock();
  const adapter = new DemoProviderAdapter({ scheduler, runMs: 50, ...options.demo });
  const gateway = new CommandGateway({
    worldId: options.worldId ?? asWorldId('world-test'),
    maxQueueSize: 2,
    maxConcurrency: 1,
    now: clock.now,
    ...options.gateway,
    adapters: [adapter],
  });
  const agent =
    options.registerDemoAgent === false
      ? undefined
      : gateway.registerAgent({
          providerId: DEMO_PROVIDER_ID,
          execution: 'simulated',
          observedSessionId: 'sim-agent-0001',
          displayName: 'Demo agent one',
        });
  return {
    gateway,
    adapter,
    scheduler,
    clock,
    agentId: (agent?.agentId ?? asAgentId('agent-demo-0001')) as AgentId,
  };
}
