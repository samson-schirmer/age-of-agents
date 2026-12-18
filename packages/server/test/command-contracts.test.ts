import { describe, expect, it } from 'vitest';
import {
  DEMO_PROVIDER_ID,
  OBSERVATION_AGENT_KINDS,
  asAgentId,
  asCommandId,
  asObservedSessionId,
  asRunId,
  asTaskId,
  canRetryTask,
  canTransitionTask,
  commandSupportMatrix,
  createDemoProviderDescriptor,
  createObservationProviderDescriptor,
  createObservationProviderDescriptors,
  isAgentId,
  isCommandId,
  isCommandSupported,
  isRunId,
  isTaskId,
  isTerminalTaskState,
  isWorldId,
  observationProviderId,
  validateClientCommandMessage,
  validateCommandEnvelope,
  validateCommandEvent,
  validateProviderDescriptorInput,
  validateResyncRequest,
  type CommandEventV1,
} from '@agent-citadel/shared';
import { AgentRegistry, DemoProviderAdapter, ProviderRegistry } from '../src/commands/index.js';
import { assignEnvelope, makeGateway, retryEnvelope, cancelEnvelope } from './command-helpers.js';

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe('command contracts: schema validation', () => {
  // Intent: the command-core goal requires typed versioned command contracts with runtime validation at trust boundaries.
  it('accepts valid v1 command envelopes and rejects malformed or extended ones', () => {
    const agentId = asAgentId('agent-demo-0001');
    const valid = [
      assignEnvelope('cmd-assign-1', agentId, 'Run the payment tests'),
      cancelEnvelope('cmd-cancel-1', asTaskId('task-000001'), asRunId('run-000001'), 'stop work'),
      retryEnvelope('cmd-retry-1', asTaskId('task-000001'), 'try once more'),
    ];
    for (const envelope of valid) {
      const result = validateCommandEnvelope(envelope);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value).toEqual(envelope);
    }

    const base = assignEnvelope('cmd-assign-1', agentId);
    const badCases: Array<{ input: unknown; error: RegExp }> = [
      { input: null, error: /must be an object/ },
      { input: { ...base, v: 2 }, error: /unsupported version/ },
      { input: { ...base, commandId: 'task-000001' }, error: /invalid command id/ },
      { input: { ...base, issuedAt: 'not-a-time' }, error: /ISO timestamp/ },
      { input: { ...base, extra: true }, error: /unexpected field "extra"/ },
      { input: { ...base, command: { ...base.command, kind: 'delete-world' } }, error: /kind: must be one of/ },
      { input: { ...base, command: { kind: 'assign-task', agentId, instruction: { prompt: '   ' } } }, error: /non-empty string/ },
      { input: { ...base, command: { kind: 'assign-task', agentId, instruction: { prompt: 'x'.repeat(4001) } } }, error: /at most 4000/ },
      { input: { ...base, command: { kind: 'assign-task', agentId, instruction: { prompt: 'ok', extra: 1 } } }, error: /unexpected field "extra"/ },
      { input: { ...base, command: { ...base.command, execution: 'real' } }, error: /unexpected field "execution"/ },
      { input: { ...base, command: { kind: 'assign-task', agentId: 'sim-agent-0001', instruction: { prompt: 'ok' } } }, error: /invalid agent id/ },
      { input: { ...base, command: { kind: 'cancel-task', taskId: 'sim-task-1' } }, error: /invalid task id/ },
      { input: { ...base, command: { kind: 'cancel-task', taskId: 'task-000001', runId: 'r1' } }, error: /invalid run id/ },
      { input: { ...base, command: { kind: 'retry-task', taskId: 'task-000001', reason: 'y'.repeat(301) } }, error: /at most 300/ },
      { input: { ...base, command: { kind: 'retry-task' } }, error: /missing field "taskId"/ },
    ];
    for (const { input, error } of badCases) {
      const result = validateCommandEnvelope(input);
      expect(result.ok, JSON.stringify(input)).toBe(false);
      if (!result.ok) expect(result.errors.join('; ')).toMatch(error);
    }

    const wrapped = validateClientCommandMessage({ type: 'command', command: base });
    expect(wrapped.ok).toBe(true);
    const wrappedExtra = validateClientCommandMessage({ type: 'command', command: base, extra: true });
    expect(wrappedExtra.ok).toBe(false);
    const wrappedWrong = validateClientCommandMessage({ type: 'not-command', command: base });
    expect(wrappedWrong.ok).toBe(false);
  });

  it('validates outbound command events and keeps execution labels consistent', () => {
    const { gateway, scheduler, agentId } = makeGateway();
    const emitted: CommandEventV1[] = [];
    gateway.onEvent((event) => emitted.push(event));
    const result = gateway.handleCommand(assignEnvelope('cmd-one', agentId), { authorized: true });
    scheduler.fireNext();
    const events = [...result.events, ...emitted];
    expect(events.length).toBeGreaterThanOrEqual(4);
    for (const event of events) {
      const check = validateCommandEvent(event);
      expect(check.ok, JSON.stringify(check)).toBe(true);
    }
    const snapshot = gateway.resync({ kind: 'subscribe' });
    expect(validateCommandEvent(snapshot).ok).toBe(true);
    scheduler.fireNext();
    const again = gateway.handleCommand(assignEnvelope('cmd-two', agentId), { authorized: true });
    const delta = gateway.resync({ kind: 'subscribe', sinceRevision: 0 });
    expect(delta.kind).toBe('resync-delta');
    expect(validateCommandEvent(delta).ok).toBe(true);
    expect(validateCommandEvent(again.events[0]).ok).toBe(true);

    const taskEvent = events.find((event) => event.kind === 'task-state')!;
    const receiptEvent = events.find((event) => event.kind === 'command-receipt')!;
    const mutations: Array<{ input: unknown; error: RegExp }> = [
      { input: { ...clone(taskEvent), v: 2 }, error: /unsupported version/ },
      { input: { ...clone(taskEvent), simulated: false }, error: /simulated: must be true exactly when execution is simulated/ },
      { input: { ...clone(taskEvent), execution: 'real' }, error: /must match task\.execution/ },
      { input: { ...clone(taskEvent), providerId: 'observation/claude' }, error: /must match task\.providerId/ },
      { input: { ...clone(taskEvent), task: { ...(clone(taskEvent) as Extract<CommandEventV1, { kind: 'task-state' }>).task, state: 'failed' } }, error: /must match transition\.to|last transition/ },
      { input: { ...clone(receiptEvent), receipt: { ...(clone(receiptEvent) as Extract<CommandEventV1, { kind: 'command-receipt' }>).receipt, accepted: 'yes' } }, error: /accepted: must be a boolean/ },
      { input: { ...clone(receiptEvent), receipt: { ...(clone(receiptEvent) as Extract<CommandEventV1, { kind: 'command-receipt' }>).receipt, accepted: false } }, error: /rejected receipt must use a rejection code/ },
      { input: { kind: 'not-an-event', v: 1, seq: 1, revision: 1, at: 1, worldId: 'world-test' }, error: /expected command-receipt, task-state or agent-registered/ },
      {
        input: { ...clone(snapshot), state: { ...(clone(snapshot) as Extract<CommandEventV1, { kind: 'resync-snapshot' }>).state, providers: [{ providerId: 'Bad Id', label: '', execution: 'simulated', capabilities: {}, limitations: [] }] } },
        error: /providerId: invalid provider id/,
      },
      { input: { ...clone(delta), events: [clone(snapshot)] }, error: /expected command-receipt, task-state or agent-registered/ },
      {
        input: {
          v: 1,
          kind: 'agent-registered',
          seq: 1,
          revision: 1,
          at: 1,
          worldId: 'world-test',
          agent: { agentId: 'agent-demo-0001', providerId: 'demo-simulator', execution: 'simulated' },
          providerId: 'demo-simulator',
          execution: 'simulated',
          simulated: false,
        },
        error: /simulated: must be true exactly when execution is simulated/,
      },
      { input: { ...clone(delta), fromRevision: -1 }, error: /fromRevision: must be a non-negative integer/ },
    ];
    for (const { input, error } of mutations) {
      const check = validateCommandEvent(input);
      expect(check.ok, JSON.stringify(input)).toBe(false);
      if (!check.ok) expect(check.errors.join('; ')).toMatch(error);
    }
  });

  it('validates provider capability descriptors', () => {
    expect(validateProviderDescriptorInput(createDemoProviderDescriptor()).ok).toBe(true);
    for (const kind of OBSERVATION_AGENT_KINDS) {
      expect(validateProviderDescriptorInput(createObservationProviderDescriptor(kind)).ok).toBe(true);
    }
    const badUsage = { ...createDemoProviderDescriptor(), capabilities: { ...createDemoProviderDescriptor().capabilities, usage: 'magic' } };
    const badUsageCheck = validateProviderDescriptorInput(badUsage);
    expect(badUsageCheck.ok).toBe(false);
    if (!badUsageCheck.ok) expect(badUsageCheck.errors.join('; ')).toMatch(/usage/);
    const missingExecution = validateProviderDescriptorInput({ providerId: 'x', label: 'X', capabilities: createDemoProviderDescriptor().capabilities, limitations: [] });
    expect(missingExecution.ok).toBe(false);
  });

  it('validates resync request messages', () => {
    expect(validateResyncRequest({ type: 'command-subscribe' })).toEqual({ ok: true, value: { kind: 'subscribe' } });
    expect(validateResyncRequest({ type: 'command-resync', sinceRevision: 0 })).toEqual({
      ok: true,
      value: { kind: 'resync', sinceRevision: 0 },
    });
    expect(
      validateResyncRequest({ type: 'command-subscribe', sinceRevision: 2, worldId: 'world-abc123' }),
    ).toEqual({
      ok: true,
      value: { kind: 'subscribe', sinceRevision: 2, worldId: 'world-abc123' },
    });
    for (const bad of [
      { type: 'command-resync', sinceRevision: -1 },
      { type: 'command-resync', sinceRevision: 1.5 },
      { type: 'command-resync', sinceRevision: '3' },
      { type: 'command-subscribe', worldId: 'sim-agent-0001' },
      { type: 'command-subscribe', extra: 1 },
      { type: 'resync' },
      null,
    ]) {
      expect(validateResyncRequest(bad).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('command contracts: identities, capabilities and transitions', () => {
  // Intent: the command-core goal requires stable agent/task/command/run/world identities separated from observed session IDs.
  it('keeps stable branded identities separate from observed session ids', () => {
    expect(isWorldId('world-abc123')).toBe(true);
    expect(isWorldId('sim-agent-0001')).toBe(false);
    expect(isAgentId('agent-demo-0001')).toBe(true);
    expect(isAgentId('sim-agent-0001')).toBe(false);
    expect(isTaskId('task-000001')).toBe(true);
    expect(isTaskId('cmd-1')).toBe(false);
    expect(isCommandId('cmd-user-123')).toBe(true);
    expect(isCommandId('world-test')).toBe(false);
    expect(isRunId('run-000001')).toBe(true);
    expect(isRunId('task-000001')).toBe(false);
    expect(() => asCommandId('not-a-command')).toThrow(/Invalid command id/);
    expect(asObservedSessionId('f7a3e2c1-uuid-shaped-session')).toBe('f7a3e2c1-uuid-shaped-session');

    const registry = new AgentRegistry();
    const demoA = registry.register({ providerId: DEMO_PROVIDER_ID, execution: 'simulated', observedSessionId: 'sim-agent-0007' });
    const demoB = registry.register({ providerId: DEMO_PROVIDER_ID, execution: 'simulated', observedSessionId: 'sim-agent-0007' });
    const observed = registry.register({ providerId: observationProviderId('claude'), execution: 'observed', observedSessionId: 'session-xyz' });
    expect(demoA.agentId).toBe('agent-demo-0007');
    expect(demoB.agentId).toBe(demoA.agentId);
    expect(observed.agentId).not.toBe('session-xyz');
    expect(observed.agentId).not.toBe(demoA.agentId);
    expect(observed.observedSessionId).toBe('session-xyz');
    expect(observed.execution).toBe('observed');
    const restarted = new AgentRegistry();
    const observedAgain = restarted.register({ providerId: observationProviderId('claude'), execution: 'observed', observedSessionId: 'session-xyz' });
    expect(observedAgain.agentId).toBe(observed.agentId);

    const { gateway, agentId } = makeGateway();
    const result = gateway.handleCommand(assignEnvelope('cmd-identity-1', agentId), { authorized: true });
    const task = result.receipt!;
    expect(isTaskId(task.taskId)).toBe(true);
    expect(isRunId(task.runId)).toBe(true);
    expect(task.taskId).not.toBe(task.runId);
    expect(task.taskId).not.toBe('sim-agent-0001');
    expect(gateway.state().worldId).toBe('world-test');
  });

  // Intent: provider capability descriptors must mark demo and observation-only providers and gate executable commands.
  it('marks demo and observation-only providers and gates unsupported commands', () => {
    const demo = createDemoProviderDescriptor();
    expect(demo.execution).toBe('simulated');
    expect(demo.capabilities).toMatchObject({
      observe: true,
      launch: false,
      assignTask: true,
      cancelTask: true,
      retryTask: true,
      usage: 'synthetic',
    });
    expect(commandSupportMatrix(demo)).toEqual({ 'assign-task': true, 'cancel-task': true, 'retry-task': true });

    const observation = createObservationProviderDescriptors();
    expect(observation).toHaveLength(OBSERVATION_AGENT_KINDS.length);
    for (const descriptor of observation) {
      expect(descriptor.execution).toBe('observed');
      expect(descriptor.capabilities.observe).toBe(true);
      expect(descriptor.capabilities.assignTask).toBe(false);
      expect(descriptor.capabilities.cancelTask).toBe(false);
      expect(descriptor.capabilities.retryTask).toBe(false);
      expect(descriptor.capabilities.launch).toBe(false);
      expect(isCommandSupported(descriptor, 'assign-task')).toBe(false);
      expect(isCommandSupported(descriptor, 'cancel-task')).toBe(false);
      expect(isCommandSupported(descriptor, 'retry-task')).toBe(false);
    }

    const registry = new ProviderRegistry();
    expect(registry.list().map((item) => item.providerId).sort()).toEqual(
      observation.map((item) => item.providerId).sort(),
    );
    expect(registry.list().some((item) => item.execution === 'real')).toBe(false);
    for (const descriptor of registry.list()) {
      expect(registry.adapter(descriptor.providerId)).toBeUndefined();
    }
    const relabel = { descriptor: { ...createObservationProviderDescriptor('claude'), execution: 'simulated' as const } };
    expect(() =>
      registry.registerAdapter({
        descriptor: relabel.descriptor,
        startRun: () => {},
        cancelRun: () => false,
        dispose: () => {},
      }),
    ).toThrow(/already declared as observed/);
    registry.registerAdapter(new DemoProviderAdapter());
    expect(registry.descriptor(DEMO_PROVIDER_ID)?.execution).toBe('simulated');
    expect(registry.adapter(DEMO_PROVIDER_ID)).toBeDefined();
    expect(() =>
      registry.registerAdapter({
        descriptor: createDemoProviderDescriptor(),
        startRun: () => {},
        cancelRun: () => false,
        dispose: () => {},
      }),
    ).toThrow(/Duplicate provider adapter/);
    expect(() =>
      new ProviderRegistry([{ ...createDemoProviderDescriptor(), providerId: 'BAD ID' }]),
    ).toThrow(/Invalid provider descriptor/);
  });

  // Intent: the server owns explicit task state transitions, including retry only from failed or cancelled tasks.
  it('encodes the authoritative task transition and retry table', () => {
    expect(canTransitionTask('queued', 'running')).toBe(true);
    expect(canTransitionTask('queued', 'cancelled')).toBe(true);
    expect(canTransitionTask('queued', 'completed')).toBe(false);
    expect(canTransitionTask('queued', 'failed')).toBe(false);
    expect(canTransitionTask('running', 'completed')).toBe(true);
    expect(canTransitionTask('running', 'failed')).toBe(true);
    expect(canTransitionTask('running', 'cancelled')).toBe(true);
    expect(canTransitionTask('running', 'queued')).toBe(false);
    for (const terminal of ['completed', 'failed', 'cancelled'] as const) {
      expect(isTerminalTaskState(terminal)).toBe(true);
      for (const target of ['queued', 'running', 'completed', 'failed', 'cancelled'] as const) {
        expect(canTransitionTask(terminal, target)).toBe(false);
      }
    }
    expect(isTerminalTaskState('queued')).toBe(false);
    expect(canRetryTask('failed')).toBe(true);
    expect(canRetryTask('cancelled')).toBe(true);
    expect(canRetryTask('completed')).toBe(false);
    expect(canRetryTask('running')).toBe(false);
    expect(canRetryTask('queued')).toBe(false);
  });
});
