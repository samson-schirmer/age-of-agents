import { afterEach, describe, expect, it } from 'vitest';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEMO_PROVIDER_ID,
  asAgentId,
  asCommandId,
  asRunId,
  asTaskId,
  asWorldId,
  createDemoProviderDescriptor,
  observationProviderId,
  validateCommandEvent,
  type CommandDeltaEvent,
  type CommandEventV1,
  type CommandReceiptEvent,
  type RunId,
  type TaskSnapshot,
  type TaskStateEvent,
} from '@agent-citadel/shared';
import {
  AgentRegistry,
  CommandGateway,
  DemoProviderAdapter,
  FileCommandPersistence,
  InMemoryCommandPersistence,
  type CommandPersistence,
  type CommandTelemetryEvent,
  type PersistenceEntry,
  type ProviderAdapter,
  type RunCallbacks,
  type TelemetrySink,
} from '../src/commands/index.js';
import {
  ManualScheduler,
  assignEnvelope,
  cancelEnvelope,
  createTestClock,
  makeGateway,
  retryEnvelope,
  type GatewayFixture,
} from './command-helpers.js';

const created: CommandGateway[] = [];
afterEach(() => {
  for (const gateway of created) gateway.dispose();
  created.length = 0;
});

function make(options: Parameters<typeof makeGateway>[0] = {}): GatewayFixture {
  const fixture = makeGateway(options);
  created.push(fixture.gateway);
  return fixture;
}

function taskStates(events: CommandEventV1[]): TaskStateEvent[] {
  return events.filter((event): event is TaskStateEvent => event.kind === 'task-state');
}

function assertEventsValid(events: CommandEventV1[]): void {
  for (const event of events) {
    const check = validateCommandEvent(event);
    expect(check.ok, JSON.stringify(check)).toBe(true);
  }
}

describe('command gateway: receipts and idempotency', () => {
  // Intent: the command-core goal requires accepted-before-completed receipts and server-authoritative task transitions.
  it('acknowledges acceptance before running and completion', () => {
    const { gateway, scheduler, agentId } = make();
    const broadcast: CommandDeltaEvent[] = [];
    gateway.onEvent((event) => broadcast.push(event));

    const result = gateway.handleCommand(assignEnvelope('cmd-accept-1', agentId), { authorized: true });
    expect(result.ok).toBe(true);
    expect(result.receipt).toMatchObject({
      commandId: 'cmd-accept-1',
      accepted: true,
      duplicate: false,
      code: 'accepted',
      agentId,
      providerId: DEMO_PROVIDER_ID,
      execution: 'simulated',
    });
    assertEventsValid(result.events);
    expect(result.events.map((event) => event.kind)).toEqual(['command-receipt', 'task-state', 'task-state']);
    const [receiptEvent, queuedEvent, runningEvent] = result.events as [
      CommandReceiptEvent,
      TaskStateEvent,
      TaskStateEvent,
    ];
    expect(receiptEvent.receipt.accepted).toBe(true);
    expect(queuedEvent.transition).toMatchObject({ from: null, to: 'queued' });
    expect(runningEvent.transition).toMatchObject({ from: 'queued', to: 'running' });
    expect(receiptEvent.revision).toBeLessThan(queuedEvent.revision);
    expect(queuedEvent.revision).toBeLessThan(runningEvent.revision);
    expect(broadcast.some((event) => event.kind === 'task-state' && event.task.state === 'completed')).toBe(false);
    expect(scheduler.pending()).toHaveLength(1);

    expect(scheduler.fireNext()).toBe(true);
    const completed = broadcast.at(-1);
    expect(completed?.kind).toBe('task-state');
    if (completed?.kind === 'task-state') {
      expect(completed.task.state).toBe('completed');
      expect(completed.task.summary).toBe('Simulated task completed');
      expect(completed.simulated).toBe(true);
      expect(completed.execution).toBe('simulated');
      expect(completed.revision).toBeGreaterThan(receiptEvent.revision);
      expect(completed.task.transitions.map((step) => `${step.from ?? 'none'}->${step.to}`)).toEqual([
        'none->queued',
        'queued->running',
        'running->completed',
      ]);
    }
    assertEventsValid(broadcast);
  });

  // Intent: the command-core goal requires duplicate command idempotency and one run per duplicate command.
  it('turns duplicate commands into one task and one run, and rejects id reuse with another payload', () => {
    const { gateway, scheduler, agentId } = make();
    const envelope = assignEnvelope('cmd-dup-1', agentId, 'Original instruction');
    const first = gateway.handleCommand(envelope, { authorized: true });
    expect(first.receipt?.accepted).toBe(true);
    const originalTaskId = first.receipt!.taskId!;
    const originalRunId = first.receipt!.runId!;
    expect(scheduler.pending()).toHaveLength(1);

    const duplicate = gateway.handleCommand(envelope, { authorized: true });
    expect(duplicate.receipt).toMatchObject({
      commandId: 'cmd-dup-1',
      accepted: true,
      duplicate: true,
      code: 'duplicate',
      taskId: originalTaskId,
      runId: originalRunId,
    });
    expect(duplicate.events).toHaveLength(1);
    assertEventsValid(duplicate.events);
    expect(gateway.state().tasks).toHaveLength(1);
    expect(scheduler.pending()).toHaveLength(1);

    scheduler.fireNext();
    const afterCompletion = gateway.handleCommand(envelope, { authorized: true });
    expect(afterCompletion.receipt).toMatchObject({ duplicate: true, accepted: true, taskId: originalTaskId, runId: originalRunId });
    expect(gateway.state().tasks).toHaveLength(1);
    expect(gateway.state().tasks[0]).toMatchObject({ state: 'completed', attempt: 1, runId: originalRunId });
    expect(scheduler.pending()).toHaveLength(0);

    const conflict = gateway.handleCommand(assignEnvelope('cmd-dup-1', agentId, 'Different instruction'), {
      authorized: true,
    });
    expect(conflict.receipt).toMatchObject({
      accepted: false,
      duplicate: false,
      code: 'idempotency-conflict',
    });
    assertEventsValid(conflict.events);
    expect(gateway.state().tasks).toHaveLength(1);
    expect(gateway.state().tasks[0].prompt).toBe('Original instruction');
  });
});

describe('command gateway: cancel, failure and retry transitions', () => {
  // Intent: the command-core goal requires cancel/failure/retry transitions owned by the server.
  it('cancels queued and running tasks and rejects stale or terminal cancels', () => {
    const { gateway, scheduler, agentId } = make();
    const first = gateway.handleCommand(assignEnvelope('cmd-c1', agentId, 'Long task'), { authorized: true });
    const task1 = first.receipt!.taskId!;
    const run1 = first.receipt!.runId!;
    const second = gateway.handleCommand(assignEnvelope('cmd-c2', agentId, 'Queued task'), { authorized: true });
    const task2 = second.receipt!.taskId!;
    const run2 = second.receipt!.runId!;
    expect(gateway.state().queue).toMatchObject({ queued: 1, running: 1 });
    expect(scheduler.pending()).toHaveLength(1);

    const cancelQueued = gateway.handleCommand(cancelEnvelope('cmd-c3', task2, run2, 'drop queued'), {
      authorized: true,
    });
    expect(cancelQueued.receipt).toMatchObject({ accepted: true, taskId: task2, runId: run2, code: 'accepted' });
    expect(cancelQueued.events.map((event) => event.kind)).toEqual(['command-receipt', 'task-state']);
    assertEventsValid(cancelQueued.events);
    expect(gateway.state().queue).toMatchObject({ queued: 0, running: 1 });
    const cancelledTask2 = gateway.state().tasks.find((task) => task.taskId === task2)!;
    expect(cancelledTask2.state).toBe('cancelled');
    expect(cancelledTask2.transitions.map((step) => `${step.from ?? 'none'}->${step.to}`)).toEqual([
      'none->queued',
      'queued->cancelled',
    ]);
    expect(scheduler.pending()).toHaveLength(1);

    const stale = gateway.handleCommand(cancelEnvelope('cmd-c4', task1, asRunId('run-999999')), { authorized: true });
    expect(stale.receipt).toMatchObject({ accepted: false, code: 'invalid-transition' });
    expect(gateway.state().tasks.find((task) => task.taskId === task1)?.state).toBe('running');

    const cancelRunning = gateway.handleCommand(cancelEnvelope('cmd-c5', task1, run1, 'stop running'), {
      authorized: true,
    });
    expect(cancelRunning.receipt).toMatchObject({ accepted: true, taskId: task1, runId: run1 });
    assertEventsValid(cancelRunning.events);
    expect(scheduler.pending()).toHaveLength(0);
    expect(gateway.state().queue).toMatchObject({ queued: 0, running: 0 });
    expect(gateway.state().tasks.find((task) => task.taskId === task1)?.state).toBe('cancelled');
    expect(scheduler.fireAll()).toBe(0);

    const cancelTerminal = gateway.handleCommand(cancelEnvelope('cmd-c6', task1, run1), { authorized: true });
    expect(cancelTerminal.receipt).toMatchObject({ accepted: false, code: 'invalid-transition' });
    assertEventsValid(cancelTerminal.events);
    expect(gateway.state().tasks.find((task) => task.taskId === task1)?.state).toBe('cancelled');
  });

  it('moves failed and cancelled tasks through retry into a new run id and attempt', () => {
    const { gateway, scheduler, agentId } = make({
      demo: {
        outcome: (task) => (task.attempt === 1 ? 'failure' : 'success'),
      },
    });
    const assigned = gateway.handleCommand(assignEnvelope('cmd-f1', agentId, 'May fail once'), { authorized: true });
    const taskId = assigned.receipt!.taskId!;
    const firstRun = assigned.receipt!.runId!;
    scheduler.fireNext();
    const failed = gateway.state().tasks.find((task) => task.taskId === taskId)!;
    expect(failed.state).toBe('failed');
    expect(failed.failure).toBe('Simulated task failed');

    const retried = gateway.handleCommand(retryEnvelope('cmd-r1', taskId), { authorized: true });
    const secondRun = retried.receipt!.runId!;
    expect(retried.receipt).toMatchObject({ accepted: true, taskId, code: 'accepted' });
    expect(secondRun).not.toBe(firstRun);
    expect(retried.events.map((event) => event.kind)).toEqual(['command-receipt', 'task-state', 'task-state']);
    assertEventsValid(retried.events);
    const retrying = gateway.state().tasks.find((task) => task.taskId === taskId)!;
    expect(retrying).toMatchObject({
      state: 'running',
      runId: secondRun,
      attempt: 2,
      createdByCommandId: 'cmd-f1',
      lastCommandId: 'cmd-r1',
    });
    expect(retrying.failure).toBeUndefined();
    expect(retrying.transitions.map((step) => `${step.from ?? 'none'}->${step.to}`)).toEqual([
      'none->queued',
      'queued->running',
      'running->failed',
      'failed->queued',
      'queued->running',
    ]);
    expect(retrying.transitions[3].reason).toBe('retry after failure');

    scheduler.fireNext();
    const completed = gateway.state().tasks.find((task) => task.taskId === taskId)!;
    expect(completed).toMatchObject({ state: 'completed', attempt: 2, runId: secondRun });
    expect(completed.summary).toBe('Simulated task completed');

    const retryCompleted = gateway.handleCommand(retryEnvelope('cmd-r2', taskId), { authorized: true });
    expect(retryCompleted.receipt).toMatchObject({ accepted: false, code: 'invalid-transition' });
    const cancelCompleted = gateway.handleCommand(cancelEnvelope('cmd-r3', taskId, secondRun), { authorized: true });
    expect(cancelCompleted.receipt).toMatchObject({ accepted: false, code: 'invalid-transition' });
    expect(gateway.state().tasks).toHaveLength(1);

    // A cancelled task is retryable as well.
    const other = gateway.handleCommand(assignEnvelope('cmd-f2', agentId, 'Cancel me'), { authorized: true });
    const otherTask = other.receipt!.taskId!;
    gateway.handleCommand(cancelEnvelope('cmd-f3', otherTask), { authorized: true });
    const retryCancelled = gateway.handleCommand(retryEnvelope('cmd-r4', otherTask), { authorized: true });
    expect(retryCancelled.receipt).toMatchObject({ accepted: true, taskId: otherTask });
    expect(retryCancelled.receipt!.runId).not.toBe(other.receipt!.runId);
    scheduler.fireAll();
    expect(gateway.state().tasks.find((task) => task.taskId === otherTask)).toMatchObject({
      state: 'completed',
      attempt: 2,
    });
  });

  it('rejects unknown targets and invalid transitions without changing state', () => {
    const { gateway, agentId } = make();
    const unknownAgent = gateway.handleCommand(assignEnvelope('cmd-x1', asAgentId('agent-demo-0999')), {
      authorized: true,
    });
    expect(unknownAgent.receipt).toMatchObject({ accepted: false, code: 'unknown-agent' });
    const unknownCancel = gateway.handleCommand(cancelEnvelope('cmd-x2', asTaskId('task-000099')), {
      authorized: true,
    });
    expect(unknownCancel.receipt).toMatchObject({ accepted: false, code: 'unknown-task' });
    const unknownRetry = gateway.handleCommand(retryEnvelope('cmd-x3', asTaskId('task-000099')), {
      authorized: true,
    });
    expect(unknownRetry.receipt).toMatchObject({ accepted: false, code: 'unknown-task' });
    expect(gateway.state().tasks).toHaveLength(0);
    assertEventsValid([...unknownAgent.events, ...unknownCancel.events, ...unknownRetry.events]);

    const assigned = gateway.handleCommand(assignEnvelope('cmd-x4', agentId), { authorized: true });
    const taskId = assigned.receipt!.taskId!;
    const retryRunning = gateway.handleCommand(retryEnvelope('cmd-x5', taskId), { authorized: true });
    expect(retryRunning.receipt).toMatchObject({ accepted: false, code: 'invalid-transition' });
    expect(gateway.state().tasks[0].state).toBe('running');
  });

  it('rejects a cancel whose run id belongs to an older attempt after retry', () => {
    const { gateway, scheduler, agentId } = make({ demo: { outcome: () => 'failure' } });
    const assigned = gateway.handleCommand(assignEnvelope('cmd-s1', agentId), { authorized: true });
    const taskId = assigned.receipt!.taskId!;
    const oldRun = assigned.receipt!.runId!;
    scheduler.fireNext();
    const retried = gateway.handleCommand(retryEnvelope('cmd-s2', taskId), { authorized: true });
    const newRun = retried.receipt!.runId!;
    const staleCancel = gateway.handleCommand(cancelEnvelope('cmd-s3', taskId, oldRun), { authorized: true });
    expect(staleCancel.receipt).toMatchObject({ accepted: false, code: 'invalid-transition' });
    if (staleCancel.receipt) expect(staleCancel.receipt.reason).toMatch(/does not match current run/);
    expect(gateway.state().tasks[0]).toMatchObject({ state: 'running', runId: newRun });
  });
});

describe('command gateway: bounded queue and concurrency', () => {
  // Intent: the command-core goal requires bounded queues and concurrency limits with queue-full backpressure.
  it('limits waiting and running tasks, rejects over-capacity commands and drains FIFO', () => {
    const { gateway, scheduler, agentId } = make({ gateway: { maxConcurrency: 1, maxQueueSize: 2 } });
    const first = gateway.handleCommand(assignEnvelope('cmd-q1', agentId, 'one'), { authorized: true });
    const second = gateway.handleCommand(assignEnvelope('cmd-q2', agentId, 'two'), { authorized: true });
    const third = gateway.handleCommand(assignEnvelope('cmd-q3', agentId, 'three'), { authorized: true });
    const fourth = gateway.handleCommand(assignEnvelope('cmd-q4', agentId, 'four'), { authorized: true });
    expect(first.receipt?.accepted).toBe(true);
    expect(second.receipt?.accepted).toBe(true);
    expect(third.receipt?.accepted).toBe(true);
    expect(fourth.receipt).toMatchObject({ accepted: false, code: 'queue-full' });
    expect(fourth.receipt?.taskId).toBeUndefined();
    expect(fourth.receipt?.runId).toBeUndefined();
    assertEventsValid(fourth.events);
    expect(gateway.state().tasks).toHaveLength(3);
    expect(gateway.state().queue).toEqual({ queued: 2, running: 1, maxQueueSize: 2, maxConcurrency: 1 });
    expect(scheduler.pending()).toHaveLength(1);

    const duplicateRejected = gateway.handleCommand(assignEnvelope('cmd-q4', agentId, 'four'), { authorized: true });
    expect(duplicateRejected.receipt).toMatchObject({ accepted: false, duplicate: true, code: 'queue-full' });
    expect(gateway.state().tasks).toHaveLength(3);

    const taskIdOf = (commandId: string) => gateway.state().tasks.find((task) => task.createdByCommandId === commandId)!.taskId;
    const order: string[] = [];
    gateway.onEvent((event) => {
      if (event.kind === 'task-state' && event.transition.to === 'running') order.push(event.task.createdByCommandId);
    });
    scheduler.fireNext();
    expect(order).toEqual(['cmd-q2']);
    expect(gateway.state().queue).toEqual({ queued: 1, running: 1, maxQueueSize: 2, maxConcurrency: 1 });
    scheduler.fireNext();
    expect(order).toEqual(['cmd-q2', 'cmd-q3']);
    expect(gateway.state().queue).toEqual({ queued: 0, running: 1, maxQueueSize: 2, maxConcurrency: 1 });
    scheduler.fireNext();
    expect(gateway.state().queue).toEqual({ queued: 0, running: 0, maxQueueSize: 2, maxConcurrency: 1 });
    expect(gateway.state().tasks.every((task) => task.state === 'completed')).toBe(true);

    const fifth = gateway.handleCommand(assignEnvelope('cmd-q5', agentId, 'five'), { authorized: true });
    expect(fifth.receipt?.accepted).toBe(true);
    scheduler.fireNext();
    expect(gateway.state().tasks.find((task) => task.createdByCommandId === 'cmd-q5')?.state).toBe('completed');
    expect(taskIdOf('cmd-q5')).toBe('task-000004');
  });

  it('never exceeds concurrent or queued bounds across a multi-capacity drain', () => {
    const { gateway, scheduler, agentId } = make({ gateway: { maxConcurrency: 2, maxQueueSize: 1 } });
    const events: CommandEventV1[] = [];
    gateway.onEvent((event) => events.push(event));
    const results = [1, 2, 3, 4].map((n) =>
      gateway.handleCommand(assignEnvelope(`cmd-m${n}`, agentId, `task ${n}`), { authorized: true }),
    );
    expect(results.map((result) => result.receipt?.accepted)).toEqual([true, true, true, false]);
    expect(results[3].receipt).toMatchObject({ accepted: false, code: 'queue-full' });
    expect(gateway.state().queue).toEqual({ queued: 1, running: 2, maxQueueSize: 1, maxConcurrency: 2 });
    expect(scheduler.pending()).toHaveLength(2);

    const maxes = { running: 0, queued: 0 };
    const replay = new Map<string, TaskSnapshot>();
    for (const event of events) {
      if (event.kind !== 'task-state') continue;
      replay.set(event.task.taskId, event.task);
      const states = [...replay.values()].map((task) => task.state);
      maxes.running = Math.max(maxes.running, states.filter((state) => state === 'running').length);
      maxes.queued = Math.max(maxes.queued, states.filter((state) => state === 'queued').length);
    }
    expect(maxes.running).toBeLessThanOrEqual(2);
    expect(maxes.queued).toBeLessThanOrEqual(1);

    scheduler.fireNext();
    expect(gateway.state().queue).toMatchObject({ queued: 0, running: 2 });
    scheduler.fireAll();
    expect(gateway.state().queue).toEqual({ queued: 0, running: 0, maxQueueSize: 1, maxConcurrency: 2 });
    expect(gateway.state().tasks).toHaveLength(3);
    expect(gateway.state().tasks.every((task) => task.state === 'completed')).toBe(true);
  });
});

describe('command gateway: capability gating, authorization and demo/real labels', () => {
  // Intent: the command-core goal requires capability gating and authorization on executable commands with no metered provider calls.
  it('gates observation-only providers and rejects unauthorized callers before state mutation', () => {
    const telemetry: CommandTelemetryEvent[] = [];
    const sink: TelemetrySink = { emit: (event) => telemetry.push(event) };
    const { gateway, scheduler, agentId } = make({ gateway: { telemetry: sink } });
    const observed = gateway.registerAgent({
      providerId: observationProviderId('claude'),
      execution: 'observed',
      observedSessionId: 'observed-session-1',
      displayName: 'Observed claude session',
    });
    expect(observed.agentId).not.toBe('observed-session-1');

    const gated = gateway.handleCommand(assignEnvelope('cmd-obs-1', observed.agentId), { authorized: true });
    expect(gated.receipt).toMatchObject({
      accepted: false,
      code: 'capability-unsupported',
      agentId: observed.agentId,
      providerId: 'observation/claude',
      execution: 'observed',
    });
    assertEventsValid(gated.events);
    expect(gateway.state().tasks).toHaveLength(0);
    expect(scheduler.pending()).toHaveLength(0);
    const gatedTelemetry = telemetry.find((event) => event.name === 'capability.gated');
    expect(gatedTelemetry).toMatchObject({ providerId: 'observation/claude', execution: 'observed', commandKind: 'assign-task' });
    const state = gateway.state();
    expect(state.providers.some((provider) => provider.providerId === 'observation/claude' && provider.execution === 'observed')).toBe(true);
    expect(state.providers.every((provider) => provider.execution !== 'real')).toBe(true);

    const unauthorized = gateway.handleCommand(assignEnvelope('cmd-auth-1', agentId), { authorized: false });
    expect(unauthorized.receipt).toMatchObject({ accepted: false, code: 'unauthorized' });
    assertEventsValid(unauthorized.events);
    expect(gateway.state().tasks).toHaveLength(0);
    expect(telemetry.some((event) => event.name === 'command.rejected' && event.code === 'unauthorized')).toBe(true);

    // An unauthorized attempt does not consume the command id.
    const laterAuthorized = gateway.handleCommand(assignEnvelope('cmd-auth-1', agentId), { authorized: true });
    expect(laterAuthorized.receipt?.accepted).toBe(true);

    const restricted = gateway.handleCommand(assignEnvelope('cmd-perm-1', agentId), {
      authorized: true,
      permissions: ['cancel-task'],
    });
    expect(restricted.receipt).toMatchObject({ accepted: false, code: 'unauthorized' });
    expect(restricted.receipt?.reason).toMatch(/lacks permission/);
    const allowed = gateway.handleCommand(assignEnvelope('cmd-perm-1', agentId), {
      authorized: true,
      permissions: ['assign-task'],
    });
    expect(allowed.receipt?.accepted).toBe(true);
    expect(gateway.state().tasks).toHaveLength(2);
    expect(gateway.state().tasks.map((task) => task.prompt)).toEqual([
      'Fix the failing tests',
      'Fix the failing tests',
    ]);
  });

  it('labels simulated and real execution distinctly from provider descriptors', () => {
    // Test-local stand-in adapter only: proves the execution label path without any real provider or metered call.
    const callbacks = new Map<RunId, RunCallbacks>();
    const fakeReal: ProviderAdapter = {
      descriptor: {
        ...createDemoProviderDescriptor(),
        providerId: 'test-real-standin',
        label: 'Test real stand-in',
        execution: 'real',
        capabilities: { ...createDemoProviderDescriptor().capabilities, usage: 'measured' },
        limitations: ['Test stand-in; never performs external work.'],
      },
      startRun(_task, runId, cbs) {
        callbacks.set(runId, cbs);
      },
      cancelRun(runId) {
        return callbacks.delete(runId);
      },
      dispose() {
        callbacks.clear();
      },
    };
    const clock = createTestClock();
    const gateway = new CommandGateway({
      worldId: asWorldId('world-test'),
      adapters: [fakeReal],
      now: clock.now,
    });
    created.push(gateway);
    const agent = gateway.registerAgent({
      providerId: 'test-real-standin',
      execution: 'real',
      observedSessionId: 'real-session-1',
    });
    const accepted = gateway.handleCommand(assignEnvelope('cmd-real-1', agent.agentId), { authorized: true });
    expect(accepted.receipt).toMatchObject({ accepted: true, execution: 'real', providerId: 'test-real-standin' });
    const taskEvents = taskStates(accepted.events);
    expect(taskEvents.map((event) => event.task.state)).toEqual(['queued', 'running']);
    for (const event of taskEvents) {
      expect(event.execution).toBe('real');
      expect(event.simulated).toBe(false);
      expect(event.task.execution).toBe('real');
    }
    assertEventsValid(accepted.events);
    callbacks.get(asRunId(accepted.receipt!.runId!))!.completed(asRunId(accepted.receipt!.runId!), 'stand-in finished');
    expect(gateway.state().tasks[0]).toMatchObject({ state: 'completed', execution: 'real' });

    const demo = make();
    const demoResult = demo.gateway.handleCommand(assignEnvelope('cmd-demo-label-1', demo.agentId), {
      authorized: true,
    });
    const demoTaskEvents = taskStates(demoResult.events);
    expect(demoTaskEvents.length).toBeGreaterThan(0);
    for (const event of demoTaskEvents) {
      expect(event.execution).toBe('simulated');
      expect(event.simulated).toBe(true);
    }
    for (const event of demoResult.events) {
      if (event.kind === 'command-receipt' && event.receipt.accepted) {
        expect(event.receipt.execution).toBe('simulated');
      }
    }
  });
});

// Intent: review finding on agent registration: validate provider/execution and avoid scanning all agents per update.
describe('command gateway: agent registration validation', () => {
  it('rejects unknown providers and mismatched execution labels without listing every agent on updates', () => {
    class CountingAgentRegistry extends AgentRegistry {
      listCalls = 0;
      list() {
        this.listCalls += 1;
        return super.list();
      }
    }
    const registry = new CountingAgentRegistry();
    const { gateway } = make({ gateway: { agents: registry } });
    expect(registry.listCalls).toBe(0);
    const broadcast: CommandDeltaEvent[] = [];
    gateway.onEvent((event) => broadcast.push(event));

    expect(() =>
      gateway.registerAgent({
        providerId: 'missing-provider',
        execution: 'simulated',
        observedSessionId: 'missing-session',
      }),
    ).toThrow(/Unknown provider/);
    expect(() =>
      gateway.registerAgent({
        providerId: DEMO_PROVIDER_ID,
        execution: 'real',
        observedSessionId: 'sim-agent-0001',
        displayName: 'Demo agent one',
      }),
    ).toThrow(/does not match provider/);

    const unchanged = gateway.registerAgent({
      providerId: DEMO_PROVIDER_ID,
      execution: 'simulated',
      observedSessionId: 'sim-agent-0001',
      displayName: 'Demo agent one',
    });
    expect(unchanged.agentId).toBe('agent-demo-0001');
    expect(broadcast).toHaveLength(0);
    expect(registry.listCalls).toBe(0);

    gateway.registerAgent({
      providerId: DEMO_PROVIDER_ID,
      execution: 'simulated',
      observedSessionId: 'sim-agent-0001',
      displayName: 'Renamed demo agent',
    });
    expect(broadcast).toHaveLength(1);
    expect(broadcast[0]).toMatchObject({ kind: 'agent-registered', agent: { displayName: 'Renamed demo agent' } });
    expect(registry.listCalls).toBe(0);
  });
});

// Intent: review findings on illegal start transition and throwing adapter cancellation.
describe('command gateway: provider failure handling', () => {
  it('records a provider-unavailable queued task as a legal cancelled transition', () => {
    const { gateway, agentId } = make();
    const observed = gateway.registerAgent({
      providerId: observationProviderId('claude'),
      execution: 'observed',
      observedSessionId: 'queued-without-adapter',
    });
    const queuedTask: TaskSnapshot = {
      taskId: asTaskId('task-000099'),
      worldId: gateway.worldId,
      agentId: observed.agentId,
      providerId: observationProviderId('claude'),
      execution: 'observed',
      prompt: 'queued task without executable adapter',
      state: 'queued',
      runId: asRunId('run-000099'),
      attempt: 1,
      createdByCommandId: asCommandId('cmd-seed'),
      lastCommandId: asCommandId('cmd-seed'),
      createdAt: 1,
      updatedAt: 1,
      transitions: [
        {
          from: null,
          to: 'queued',
          at: 1,
          reason: 'assigned',
          commandId: asCommandId('cmd-seed'),
          runId: asRunId('run-000099'),
        },
      ],
    };
    const internals = gateway as unknown as {
      tasks: Map<string, TaskSnapshot>;
      startTask(task: TaskSnapshot): void;
    };
    internals.tasks.set(queuedTask.taskId, queuedTask);
    const events: CommandEventV1[] = [];
    gateway.onEvent((event) => events.push(event));
    expect(() => internals.startTask(queuedTask)).not.toThrow();
    const stored = gateway.state().tasks.find((task) => task.taskId === queuedTask.taskId);
    expect(stored).toMatchObject({
      state: 'cancelled',
      cancelReason: 'No executable adapter for observation/claude',
    });
    expect(stored?.transitions.at(-1)).toMatchObject({
      from: 'queued',
      to: 'cancelled',
      reason: 'provider-unavailable',
    });
    expect(events.map((event) => event.kind)).toEqual(['task-state']);
    assertEventsValid(events);
    void agentId;
  });

  it('restores the active run and rejects when the adapter throws during cancel', () => {
    const callbacks = new Map<RunId, RunCallbacks>();
    const throwingCancel: ProviderAdapter = {
      descriptor: {
        ...createDemoProviderDescriptor(),
        providerId: 'test-throwing-cancel',
        label: 'Test throwing-cancel stand-in',
        limitations: ['Test stand-in; never performs external work.'],
      },
      startRun(_task, runId, cbs) {
        callbacks.set(runId, cbs);
      },
      cancelRun() {
        throw new Error('cancel exploded');
      },
      dispose() {
        callbacks.clear();
      },
    };
    const gateway = new CommandGateway({
      worldId: asWorldId('world-test'),
      adapters: [throwingCancel],
      now: createTestClock().now,
    });
    created.push(gateway);
    const agent = gateway.registerAgent({
      providerId: 'test-throwing-cancel',
      execution: 'simulated',
      observedSessionId: 'throwing-session',
    });
    const assigned = gateway.handleCommand(assignEnvelope('cmd-throw-1', agent.agentId), { authorized: true });
    const taskId = assigned.receipt!.taskId!;
    const runId = assigned.receipt!.runId!;
    const cancelled = gateway.handleCommand(cancelEnvelope('cmd-throw-2', taskId, runId, 'cancel crash'), {
      authorized: true,
    });
    expect(cancelled.receipt).toMatchObject({ accepted: false, code: 'provider-error' });
    assertEventsValid(cancelled.events);
    expect(gateway.state().tasks.find((task) => task.taskId === taskId)).toMatchObject({
      state: 'running',
      runId,
    });
    callbacks.get(runId)!.completed(runId, 'finished after refused cancel');
    expect(gateway.state().tasks.find((task) => task.taskId === taskId)).toMatchObject({ state: 'completed' });
  });
});

describe('command gateway: resync snapshots and deltas', () => {
  // Intent: the command-core goal requires resync snapshots and incremental deltas for reconnect.
  it('serves a snapshot then contiguous deltas and matches a fresh snapshot', () => {
    const telemetry: CommandTelemetryEvent[] = [];
    const { gateway, scheduler, agentId } = make({ gateway: { telemetry: { emit: (event) => telemetry.push(event) } } });
    const initial = gateway.resync({ kind: 'subscribe' });
    const startRevision = initial.revision;
    expect(initial.kind).toBe('resync-snapshot');
    expect(startRevision).toBe(1);
    expect(validateCommandEvent(initial).ok).toBe(true);
    const broadcast: CommandDeltaEvent[] = [];
    gateway.onEvent((event) => broadcast.push(event));

    const assigned = gateway.handleCommand(assignEnvelope('cmd-resync-1', agentId), { authorized: true });
    scheduler.fireNext();
    const fresh = gateway.resync({ kind: 'subscribe' });
    expect(fresh.kind).toBe('resync-snapshot');
    if (fresh.kind !== 'resync-snapshot') throw new Error('expected snapshot');
    expect(fresh.revision).toBe(startRevision + 4);
    expect(fresh.state.tasks).toHaveLength(1);
    expect(fresh.state.tasks[0].state).toBe('completed');
    expect(fresh.state.queue).toMatchObject({ queued: 0, running: 0 });

    const delta = gateway.resync({ kind: 'subscribe', sinceRevision: startRevision });
    expect(delta.kind).toBe('resync-delta');
    if (delta.kind !== 'resync-delta') throw new Error('expected delta');
    expect(delta.fromRevision).toBe(startRevision);
    expect(delta.revision).toBe(startRevision + 4);
    expect(delta.events.map((event) => event.revision)).toEqual([2, 3, 4, 5]);
    expect(delta.events.map((event) => event.kind)).toEqual([
      'command-receipt',
      'task-state',
      'task-state',
      'task-state',
    ]);
    expect(delta.events).toEqual(broadcast.slice(0, 4));
    expect(validateCommandEvent(delta).ok).toBe(true);
    const lastTask = [...delta.events]
      .reverse()
      .find((event): event is TaskStateEvent => event.kind === 'task-state');
    expect(lastTask?.task).toEqual(fresh.state.tasks[0]);

    const partial = gateway.resync({ kind: 'subscribe', sinceRevision: 3 });
    expect(partial.kind).toBe('resync-delta');
    if (partial.kind === 'resync-delta') expect(partial.events.map((event) => event.revision)).toEqual([4, 5]);

    const current = gateway.resync({ kind: 'subscribe', sinceRevision: 5 });
    expect(current.kind).toBe('resync-delta');
    if (current.kind === 'resync-delta') {
      expect(current.events).toEqual([]);
      expect(current.fromRevision).toBe(5);
    }
    expect(assigned.receipt?.accepted).toBe(true);
    expect(telemetry.filter((event) => event.name === 'resync.served').map((event) => event.mode)).toEqual([
      'snapshot',
      'snapshot',
      'delta',
      'delta',
      'delta',
    ]);
  });

  it('streams agent registrations as versioned deltas for late-joining subscribers', () => {
    const { gateway } = make();
    const initial = gateway.resync({ kind: 'subscribe' });
    const broadcast: CommandDeltaEvent[] = [];
    gateway.onEvent((event) => broadcast.push(event));
    const observed = gateway.registerAgent({
      providerId: observationProviderId('claude'),
      execution: 'observed',
      observedSessionId: 'late-session-1',
      displayName: 'Late observed session',
    });
    expect(broadcast).toHaveLength(1);
    expect(broadcast[0]).toMatchObject({
      kind: 'agent-registered',
      providerId: 'observation/claude',
      execution: 'observed',
      simulated: false,
      agent: { agentId: observed.agentId, observedSessionId: 'late-session-1' },
    });
    assertEventsValid(broadcast);
    const delta = gateway.resync({ kind: 'subscribe', sinceRevision: initial.revision });
    expect(delta.kind).toBe('resync-delta');
    if (delta.kind === 'resync-delta') expect(delta.events.map((event) => event.kind)).toEqual(['agent-registered']);
    const fresh = gateway.resync({ kind: 'subscribe' });
    if (fresh.kind !== 'resync-snapshot') throw new Error('expected snapshot');
    expect(fresh.state.agents.some((agent) => agent.agentId === observed.agentId)).toBe(true);

    gateway.registerAgent({
      providerId: observationProviderId('claude'),
      execution: 'observed',
      observedSessionId: 'late-session-1',
      displayName: 'Late observed session',
    });
    expect(broadcast).toHaveLength(1);
    gateway.registerAgent({
      providerId: observationProviderId('claude'),
      execution: 'observed',
      observedSessionId: 'late-session-1',
      displayName: 'Renamed session',
    });
    expect(broadcast).toHaveLength(2);
    const renamed = gateway.resync({ kind: 'subscribe', sinceRevision: initial.revision });
    if (renamed.kind !== 'resync-delta') throw new Error('expected delta');
    expect(renamed.events.map((event) => event.kind)).toEqual(['agent-registered', 'agent-registered']);
    assertEventsValid(renamed.events);
  });

  it('falls back to a full snapshot when the requested revision is outside retained history', () => {
    const { gateway, scheduler, agentId } = make({ gateway: { deltaHistoryLimit: 2 } });
    const initial = gateway.resync({ kind: 'subscribe' });
    expect(initial.revision).toBe(1);
    gateway.handleCommand(assignEnvelope('cmd-gap-1', agentId), { authorized: true });
    expect(gateway.state().revision).toBe(4);
    const gap = gateway.resync({ kind: 'subscribe', sinceRevision: 0 });
    expect(gap.kind).toBe('resync-snapshot');
    if (gap.kind === 'resync-snapshot') {
      expect(gap.reason).toBe('history-gap');
      expect(gap.revision).toBe(4);
      expect(gap.state.tasks).toHaveLength(1);
    }
    expect(validateCommandEvent(gap).ok).toBe(true);

    const future = gateway.resync({ kind: 'subscribe', sinceRevision: 99 });
    expect(future.kind).toBe('resync-snapshot');
    if (future.kind === 'resync-snapshot') expect(future.reason).toBe('history-gap');

    const foreign = gateway.resync({ kind: 'subscribe',
      sinceRevision: 2,
      worldId: asWorldId('world-other'),
    });
    expect(foreign.kind).toBe('resync-snapshot');
    if (foreign.kind === 'resync-snapshot') {
      expect(foreign.reason).toBe('history-gap');
      expect(foreign.worldId).toBe(asWorldId('world-test'));
      expect(foreign.state.tasks).toHaveLength(1);
    }
    expect(validateCommandEvent(foreign).ok).toBe(true);

    const recent = gateway.resync({ kind: 'subscribe', sinceRevision: 2 });
    expect(recent.kind).toBe('resync-delta');
    if (recent.kind === 'resync-delta') expect(recent.events.map((event) => event.revision)).toEqual([3, 4]);

    // A transient rejection receipt changes neither revision nor delta history.
    const rejected = gateway.handleCommand(cancelEnvelope('cmd-gap-2', asTaskId('task-000099')), { authorized: true });
    expect(rejected.receipt?.accepted).toBe(false);
    expect(gateway.state().revision).toBe(4);
    const unchanged = gateway.resync({ kind: 'subscribe', sinceRevision: 4 });
    expect(unchanged.kind).toBe('resync-delta');
    if (unchanged.kind === 'resync-delta') expect(unchanged.events).toEqual([]);
    scheduler.fireAll();
  });
});

describe('command gateway: telemetry hooks and persistence boundary', () => {
  // Intent: the command-core goal requires telemetry hooks and a persistence boundary with durable idempotency.
  it('emits telemetry hooks and isolates failing sinks', () => {
    const captured: CommandTelemetryEvent[] = [];
    const throwing: TelemetrySink = {
      emit: () => {
        throw new Error('telemetry sink failure');
      },
    };
    const { gateway, scheduler, agentId } = make({
      gateway: { telemetry: [{ emit: (event) => captured.push(event) }, throwing] },
    });
    const accepted = gateway.handleCommand(assignEnvelope('cmd-tel-1', agentId), { authorized: true });
    expect(accepted.receipt?.accepted).toBe(true);
    const rejected = gateway.handleCommand(cancelEnvelope('cmd-tel-2', asTaskId('task-000099')), { authorized: true });
    expect(rejected.receipt?.code).toBe('unknown-task');
    scheduler.fireNext();
    gateway.resync({ kind: 'subscribe' });
    const names = captured.map((event) => event.name);
    expect(names).toContain('command.received');
    expect(names).toContain('command.accepted');
    expect(names).toContain('command.rejected');
    expect(names).toContain('task.transition');
    expect(names).toContain('resync.served');
    expect(names.filter((name) => name === 'task.transition')).toHaveLength(3);
    const counts = gateway.telemetryCounts();
    expect(counts['command.received']).toBe(2);
    expect(counts['command.accepted']).toBe(1);
    expect(counts['command.rejected']).toBe(1);
    expect(counts['task.transition']).toBe(3);
  });

  it('persists command idempotency and task state, and reconciles interrupted runs without auto-retry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aoa-command-journal-'));
    const journalPath = join(dir, 'commands.jsonl');
    const worldId = asWorldId('world-persist');
    const scheduler1 = new ManualScheduler();
    const clock1 = createTestClock();
    const persistence1 = new FileCommandPersistence(journalPath);
    const adapter1 = new DemoProviderAdapter({ scheduler: scheduler1, runMs: 10 });
    const gateway1 = new CommandGateway({
      worldId,
      maxQueueSize: 2,
      maxConcurrency: 1,
      adapters: [adapter1],
      persistence: persistence1,
      now: clock1.now,
    });
    created.push(gateway1);
    const agent1 = gateway1.registerAgent({
      providerId: DEMO_PROVIDER_ID,
      execution: 'simulated',
      observedSessionId: 'sim-agent-0002',
      displayName: 'Persisted demo agent',
    });
    const first = gateway1.handleCommand(assignEnvelope('cmd-p1', agent1.agentId, 'running at crash'), {
      authorized: true,
    });
    const second = gateway1.handleCommand(assignEnvelope('cmd-p2', agent1.agentId, 'queued at crash'), {
      authorized: true,
    });
    const duplicateBeforeRestart = gateway1.handleCommand(assignEnvelope('cmd-p1', agent1.agentId, 'running at crash'), {
      authorized: true,
    });
    expect(duplicateBeforeRestart.receipt?.duplicate).toBe(true);
    const task1 = first.receipt!.taskId!;
    const run1 = first.receipt!.runId!;
    const task2 = second.receipt!.taskId!;
    const revisionBeforeRestart = gateway1.state().revision;
    expect(gateway1.state().queue).toMatchObject({ queued: 1, running: 1 });
    expect(scheduler1.pending()).toHaveLength(1);
    gateway1.dispose();
    adapter1.dispose();

    const scheduler2 = new ManualScheduler();
    const adapter2 = new DemoProviderAdapter({ scheduler: scheduler2, runMs: 10 });
    const gateway2 = new CommandGateway({
      worldId,
      maxQueueSize: 2,
      maxConcurrency: 1,
      adapters: [adapter2],
      persistence: new FileCommandPersistence(journalPath),
      now: createTestClock().now,
    });
    created.push(gateway2);
    const agent2 = gateway2.registerAgent({
      providerId: DEMO_PROVIDER_ID,
      execution: 'simulated',
      observedSessionId: 'sim-agent-0002',
    });
    expect(agent2.agentId).toBe(agent1.agentId);

    const recovered = gateway2.state();
    expect(recovered.revision).toBeGreaterThan(revisionBeforeRestart);
    expect(recovered.tasks).toHaveLength(2);
    const recovered1 = recovered.tasks.find((task) => task.taskId === task1)!;
    const recovered2 = recovered.tasks.find((task) => task.taskId === task2)!;
    expect(recovered1.state).toBe('failed');
    expect(recovered1.failure).toMatch(/Interrupted by server restart/);
    expect(recovered1.transitions.at(-1)).toMatchObject({ from: 'running', to: 'failed', reason: 'reconciled-after-restart' });
    expect(recovered2.state).toBe('cancelled');
    expect(recovered2.transitions.at(-1)).toMatchObject({ from: 'queued', to: 'cancelled', reason: 'reconciled-after-restart' });
    expect(scheduler2.pending()).toHaveLength(0);
    expect(recovered.queue).toEqual({ queued: 0, running: 0, maxQueueSize: 2, maxConcurrency: 1 });
    const recoveredResync = gateway2.resync({ kind: 'subscribe' });
    expect(validateCommandEvent(recoveredResync).ok).toBe(true);

    const duplicateAfterRestart = gateway2.handleCommand(assignEnvelope('cmd-p1', agent2.agentId, 'running at crash'), {
      authorized: true,
    });
    expect(duplicateAfterRestart.receipt).toMatchObject({
      accepted: true,
      duplicate: true,
      code: 'duplicate',
      taskId: task1,
      runId: run1,
    });
    expect(gateway2.state().tasks).toHaveLength(2);
    expect(scheduler2.pending()).toHaveLength(0);

    const retried = gateway2.handleCommand(retryEnvelope('cmd-p3', task1), { authorized: true });
    expect(retried.receipt?.accepted).toBe(true);
    expect(retried.receipt?.runId).not.toBe(run1);
    expect(scheduler2.pending()).toHaveLength(1);
    scheduler2.fireNext();
    expect(gateway2.state().tasks.find((task) => task.taskId === task1)).toMatchObject({
      state: 'completed',
      attempt: 2,
      execution: 'simulated',
    });

    // A truncated trailing journal line from an interrupted write is skipped on load.
    appendFileSync(journalPath, '{"worldId":"world-persist","kind":"task","task":');
    const reloaded = new FileCommandPersistence(journalPath).load(worldId);
    expect(reloaded.tasks).toHaveLength(2);
    expect(reloaded.commands.map((command) => command.commandId).sort()).toEqual(['cmd-p1', 'cmd-p2', 'cmd-p3']);
    expect(validateCommandEvent(gateway2.resync({ kind: 'subscribe' })).ok).toBe(true);
  });
  it('journals accepted commands atomically with their resulting task and recovers from a failed append', () => {
    const inner = new InMemoryCommandPersistence();
    const entries: PersistenceEntry[] = [];
    let failAcceptedAppend = true;
    const persistence: CommandPersistence = {
      load: (worldId) => inner.load(worldId),
      append: (worldId, entry) => {
        if (failAcceptedAppend && entry.kind === 'command' && entry.command.receipt.accepted) {
          failAcceptedAppend = false;
          throw new Error('journal append failed');
        }
        inner.append(worldId, entry);
        entries.push(entry);
      },
    };
    const { gateway, scheduler, agentId } = make({
      gateway: { persistence, maxConcurrency: 1 },
      demo: { outcome: () => 'failure' },
    });
    const revisionBeforeFailure = gateway.state().revision;
    expect(() => gateway.handleCommand(assignEnvelope('cmd-atomic-1', agentId), { authorized: true })).toThrow(
      'journal append failed',
    );
    expect(gateway.state().revision).toBe(revisionBeforeFailure);
    expect(gateway.state().tasks).toHaveLength(0);
    expect(gateway.state().queue).toMatchObject({ queued: 0, running: 0 });

    const accepted = gateway.handleCommand(assignEnvelope('cmd-atomic-1', agentId), { authorized: true });
    expect(accepted.receipt).toMatchObject({ accepted: true, duplicate: false });
    const taskId = accepted.receipt!.taskId!;
    const firstRunId = accepted.receipt!.runId!;
    const acceptedWrites = () =>
      entries.filter(
        (entry): entry is Extract<PersistenceEntry, { kind: 'command' }> =>
          entry.kind === 'command' && entry.command.receipt.accepted,
      );
    expect(acceptedWrites()).toHaveLength(1);
    expect(acceptedWrites()[0].task).toMatchObject({ taskId, state: 'queued', runId: firstRunId });
    const loaded = inner.load(gateway.worldId);
    expect(loaded.commands.map((command) => command.commandId)).toContain('cmd-atomic-1');
    expect(loaded.tasks.map((task) => task.taskId)).toContain(taskId);
    expect(gateway.handleCommand(assignEnvelope('cmd-atomic-1', agentId), { authorized: true }).receipt).toMatchObject(
      { accepted: true, duplicate: true, taskId, runId: firstRunId },
    );

    scheduler.fireNext();
    const retried = gateway.handleCommand(retryEnvelope('cmd-atomic-retry', asTaskId(taskId)), { authorized: true });
    expect(retried.receipt?.accepted).toBe(true);
    const retryWrite = acceptedWrites().find((entry) => entry.command.commandId === 'cmd-atomic-retry');
    expect(retryWrite?.task).toMatchObject({ taskId, state: 'queued', runId: retried.receipt?.runId });

    const second = gateway.handleCommand(assignEnvelope('cmd-atomic-2', agentId, 'second queued task'), {
      authorized: true,
    });
    expect(second.receipt?.accepted).toBe(true);
    const secondTaskId = second.receipt!.taskId!;
    const cancelled = gateway.handleCommand(
      cancelEnvelope('cmd-atomic-cancel', secondTaskId, second.receipt!.runId!, 'cancel queued task'),
      { authorized: true },
    );
    expect(cancelled.receipt?.accepted).toBe(true);
    const cancelWrite = acceptedWrites().find((entry) => entry.command.commandId === 'cmd-atomic-cancel');
    expect(cancelWrite?.task).toMatchObject({ taskId: secondTaskId, state: 'cancelled' });
  });

  it('restores queue and active run when a cancel journal append fails', () => {
    const inner = new InMemoryCommandPersistence();
    let failNextAccepted = false;
    const persistence: CommandPersistence = {
      load: (worldId) => inner.load(worldId),
      append: (worldId, entry) => {
        if (failNextAccepted && entry.kind === 'command' && entry.command.receipt.accepted) {
          failNextAccepted = false;
          throw new Error('cancel journal failed');
        }
        inner.append(worldId, entry);
      },
    };
    const { gateway, scheduler, agentId } = make({
      gateway: { persistence, maxConcurrency: 1, maxQueueSize: 2 },
    });
    const running = gateway.handleCommand(assignEnvelope('cmd-c1', agentId, 'running task'), { authorized: true });
    const queued = gateway.handleCommand(assignEnvelope('cmd-c2', agentId, 'queued task'), { authorized: true });
    expect(running.receipt?.accepted).toBe(true);
    expect(queued.receipt?.accepted).toBe(true);
    const runningTaskId = running.receipt!.taskId!;
    const runningRunId = running.receipt!.runId!;
    const queuedTaskId = queued.receipt!.taskId!;
    expect(scheduler.pending()).toHaveLength(1);
    expect(gateway.state().queue).toMatchObject({ queued: 1, running: 1 });

    failNextAccepted = true;
    expect(() =>
      gateway.handleCommand(cancelEnvelope('cmd-c3', queuedTaskId, queued.receipt!.runId!, 'cancel queued'), {
        authorized: true,
      }),
    ).toThrow('cancel journal failed');
    expect(gateway.state().tasks.find((task) => task.taskId === queuedTaskId)?.state).toBe('queued');
    expect(gateway.state().queue).toMatchObject({ queued: 1, running: 1 });
    const cancelQueuedRetry = gateway.handleCommand(
      cancelEnvelope('cmd-c3', queuedTaskId, queued.receipt!.runId!, 'cancel queued'),
      { authorized: true },
    );
    expect(cancelQueuedRetry.receipt).toMatchObject({ accepted: true, duplicate: false });
    expect(gateway.state().tasks.find((task) => task.taskId === queuedTaskId)?.state).toBe('cancelled');
    expect(gateway.state().queue).toMatchObject({ queued: 0, running: 1 });

    failNextAccepted = true;
    expect(() =>
      gateway.handleCommand(cancelEnvelope('cmd-c4', runningTaskId, runningRunId, 'cancel running'), {
        authorized: true,
      }),
    ).toThrow('cancel journal failed');
    expect(gateway.state().tasks.find((task) => task.taskId === runningTaskId)).toMatchObject({
      state: 'running',
      runId: runningRunId,
    });
    expect(gateway.state().queue).toMatchObject({ queued: 0, running: 1 });
    expect(scheduler.pending()).toHaveLength(1);
    const cancelRunningRetry = gateway.handleCommand(
      cancelEnvelope('cmd-c4', runningTaskId, runningRunId, 'cancel running'),
      { authorized: true },
    );
    expect(cancelRunningRetry.receipt).toMatchObject({ accepted: true, duplicate: false });
    expect(gateway.state().tasks.find((task) => task.taskId === runningTaskId)?.state).toBe('cancelled');
    expect(scheduler.pending()).toHaveLength(0);
  });

});
