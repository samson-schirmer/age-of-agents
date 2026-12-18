import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMMAND_SCHEMA_VERSION,
  DEMO_PROVIDER_ID,
  asAgentId,
  asCommandId,
  asRunId,
  asTaskId,
  asWorldId,
  createDemoProviderDescriptor,
  createObservationProviderDescriptor,
  parseCommandSocketMessage,
  type AgentIdentity,
  type CommandEnvelopeV1,
  type CommandEventV1,
  type CommandReceipt,
  type TaskSnapshot,
} from '@agent-citadel/shared';
import { useCommand } from '../src/command-store';
import {
  assignTaskToSelection,
  handleCommandSocketMessage,
  handleSocketClose,
  handleSocketOpen,
  newCommandId,
  resetCommandTransport,
  taskCommand,
} from '../src/command/command-client';
import { buildTaskViews } from '../src/command/task-view';
import { useWorld } from '../src/store';

const WORLD = asWorldId('world-test');
const SESSION = 'sim-agent-0001';
const AGENT = asAgentId('agent-demo-0001');
const PROVIDER = DEMO_PROVIDER_ID;
const TASK = asTaskId('task-000001');
const RUN = asRunId('run-000001');

function identity(providerId = PROVIDER, execution: AgentIdentity['execution'] = 'simulated'): AgentIdentity {
  return {
    agentId: providerId === PROVIDER ? AGENT : asAgentId('agent-obs-0001'),
    providerId,
    execution,
    observedSessionId: SESSION,
    displayName: 'Hero one',
  };
}

function snapshotEvent(
  overrides: Partial<Extract<CommandEventV1, { kind: 'resync-snapshot' }>['state']> = {},
  world: ReturnType<typeof asWorldId> = WORLD,
): CommandEventV1 {
  return {
    v: COMMAND_SCHEMA_VERSION,
    kind: 'resync-snapshot',
    seq: 1,
    revision: 1,
    at: 100,
    worldId: world,
    reason: 'connect',
    state: {
      v: COMMAND_SCHEMA_VERSION,
      worldId: world,
      revision: 1,
      seq: 1,
      tasks: [],
      agents: [identity()],
      providers: [createDemoProviderDescriptor()],
      queue: { queued: 0, running: 0, maxQueueSize: 32, maxConcurrency: 2 },
      ...overrides,
    },
  };
}

function receiptEvent(
  commandId: string,
  overrides: Partial<CommandReceipt> = {},
  seq = 2,
  revision = 2,
): CommandEventV1 {
  return {
    v: COMMAND_SCHEMA_VERSION,
    kind: 'command-receipt',
    seq,
    revision,
    at: 200,
    worldId: WORLD,
    receipt: {
      commandId: asCommandId(commandId),
      commandKind: 'assign-task',
      accepted: true,
      duplicate: false,
      code: 'accepted',
      taskId: TASK,
      runId: RUN,
      agentId: AGENT,
      providerId: PROVIDER,
      execution: 'simulated',
      at: 200,
      ...overrides,
    },
  };
}

function makeTask(
  state: TaskSnapshot['state'],
  commandId: string,
  transitions?: TaskSnapshot['transitions'],
  overrides: Partial<TaskSnapshot> = {},
): TaskSnapshot {
  const baseTransitions: TaskSnapshot['transitions'] = transitions ?? [
    { from: null, to: 'queued', at: 300, reason: 'queued', commandId: asCommandId(commandId) },
  ];
  const lastAt = baseTransitions[baseTransitions.length - 1].at;
  return {
    taskId: TASK,
    worldId: WORLD,
    agentId: AGENT,
    providerId: PROVIDER,
    execution: 'simulated',
    prompt: 'Inspect gate',
    state,
    runId: RUN,
    attempt: 1,
    createdByCommandId: asCommandId(commandId),
    lastCommandId: asCommandId(commandId),
    createdAt: 300,
    updatedAt: lastAt,
    transitions: baseTransitions,
    ...overrides,
  };
}

function taskEvent(task: TaskSnapshot, seq: number, revision: number, commandId = task.createdByCommandId): CommandEventV1 {
  const transition = task.transitions[task.transitions.length - 1];
  return {
    v: COMMAND_SCHEMA_VERSION,
    kind: 'task-state',
    seq,
    revision,
    at: transition.at,
    worldId: WORLD,
    task,
    transition,
    providerId: task.providerId,
    execution: task.execution,
    simulated: task.execution === 'simulated',
  };
}

function setupWorld(): void {
  useWorld.setState({
    heroes: {
      [SESSION]: {
        sessionId: SESSION,
        title: 'Hero one',
        projectDir: '/proj',
        teamColor: 0,
        state: 'idle',
        tokens: { input: 0, output: 0 },
        startedAt: '2026-12-18T00:00:00.000Z',
        lastActivityAt: '2026-12-18T00:00:00.000Z',
      },
    },
    selectedSessionIds: [SESSION],
    controlGroups: {},
    selectedBuildingId: undefined,
    autofollow: false,
  });
}

interface Sent {
  messages: unknown[];
  send: (message: unknown) => void;
}

function connectFake(): Sent {
  const messages: unknown[] = [];
  const send = (message: unknown): void => {
    messages.push(message);
  };
  handleSocketOpen(send);
  handleCommandSocketMessage({ type: 'command-event', event: snapshotEvent() });
  return { messages, send };
}

function sentCommands(sent: Sent): CommandEnvelopeV1[] {
  return sent.messages
    .filter((msg): msg is { type: string; command: CommandEnvelopeV1 } => {
      const t = msg as { type?: string };
      return t.type === 'command';
    })
    .map((msg) => msg.command);
}

beforeEach(() => {
  resetCommandTransport();
  setupWorld();
});

describe('command submission lifecycle from server events', () => {
  it('submits a pending command, renders acknowledged/queued/running/completed from real events, and de-duplicates fast clicks', () => {
    const sent = connectFake();
    const first = assignTaskToSelection('Inspect gate');
    expect(first.commandIds).toHaveLength(1);
    expect(first.skipped).toEqual([]);
    expect(sentCommands(sent)).toHaveLength(1);
    const envelope = sentCommands(sent)[0];
    const commandId = envelope.commandId;
    expect(first.commandIds[0]).toBe(commandId);
    expect(envelope.command).toEqual({
      kind: 'assign-task',
      agentId: AGENT,
      instruction: { prompt: 'Inspect gate' },
    });

    // A second click while the first command is pending reuses it.
    const second = assignTaskToSelection('Inspect gate');
    expect(second.commandIds).toEqual([commandId]);
    expect(sentCommands(sent)).toHaveLength(1);

    let views = buildTaskViews([SESSION], useCommand.getState());
    expect(views).toHaveLength(1);
    expect(Object.keys(views[0]).sort()).toEqual([
      'action',
      'actionCapability',
      'actionable',
      'agentId',
      'execution',
      'key',
      'phase',
      'prompt',
      'providerId',
      'sessionId',
      'steps',
      'submission',
      'task',
    ]);
    expect(views[0].phase).toBe('pending');
    expect(views[0].task).toBeUndefined();
    expect(views[0].steps.find((step) => step.phase === 'pending')?.reached).toBe(true);
    expect(views[0].steps.find((step) => step.phase === 'acknowledged')?.reached).toBe(false);

    handleCommandSocketMessage({ type: 'command-event', event: receiptEvent(commandId) });
    views = buildTaskViews([SESSION], useCommand.getState());
    expect(views[0].phase).toBe('acknowledged');
    expect(views[0].task).toBeUndefined();
    expect(views[0].steps.find((step) => step.phase === 'acknowledged')?.reached).toBe(true);
    expect(useCommand.getState().submissions[commandId].status).toMatchObject({
      kind: 'acknowledged',
      via: 'receipt',
    });

    const queuedTask = makeTask('queued', commandId);
    handleCommandSocketMessage({ type: 'command-event', event: taskEvent(queuedTask, 3, 3) });
    views = buildTaskViews([SESSION], useCommand.getState());
    expect(views[0].phase).toBe('queued');
    expect(views[0].task?.taskId).toBe(TASK);
    expect(views[0].task?.runId).toBe(RUN);

    const runningTransitions = [
      ...queuedTask.transitions,
      { from: 'queued' as const, to: 'running' as const, at: 400, reason: 'started', commandId: asCommandId(commandId) },
    ];
    const runningTask = makeTask('running', commandId, runningTransitions);
    handleCommandSocketMessage({ type: 'command-event', event: taskEvent(runningTask, 4, 4) });
    views = buildTaskViews([SESSION], useCommand.getState());
    expect(views[0].phase).toBe('running');
    expect(views[0].action).toBe('cancel-task');
    expect(views[0].actionable).toBe(true);

    const completedTransitions = [
      ...runningTransitions,
      { from: 'running' as const, to: 'completed' as const, at: 500, reason: 'completed', commandId: asCommandId(commandId) },
    ];
    const completedTask = makeTask('completed', commandId, completedTransitions, { summary: 'Simulated task completed' });
    handleCommandSocketMessage({ type: 'command-event', event: taskEvent(completedTask, 5, 5) });
    views = buildTaskViews([SESSION], useCommand.getState());
    expect(views[0].phase).toBe('completed');
    expect(views[0].task?.summary).toBe('Simulated task completed');
    expect(views[0].steps.map((step) => step.phase)).toEqual([
      'pending',
      'acknowledged',
      'queued',
      'running',
      'completed',
    ]);
    expect(views[0].steps.every((step) => step.reached)).toBe(true);
    expect(views[0].action).toBeUndefined();
    expect(views[0].actionable).toBe(false);
    expect(useCommand.getState().errors).toEqual([]);
  });

  it('keeps a rejected command as a rejected row and includes the error detail', () => {
    const sent = connectFake();
    const commandId = assignTaskToSelection('Do it').commandIds[0];
    handleCommandSocketMessage({
      type: 'command-event',
      event: receiptEvent(commandId, {
        accepted: false,
        code: 'capability-unsupported',
        reason: 'Observation only',
        taskId: undefined,
        runId: undefined,
      }),
    });
    const views = buildTaskViews([SESSION], useCommand.getState());
    expect(views[0].phase).toBe('rejected');
    expect(views[0].submission?.status).toMatchObject({
      kind: 'rejected',
      via: 'receipt',
      receipt: { code: 'capability-unsupported' },
    });
    expect(views[0].steps.find((step) => step.phase === 'rejected')?.reached).toBe(true);
    expect(useCommand.getState().submissions[commandId].status).toMatchObject({
      kind: 'rejected',
      via: 'receipt',
    });
    expect(sentCommands(sent)).toHaveLength(1);
  });

  it('drops a server-rejected command from the outbox so resync does not resend it', () => {
    const sent = connectFake();
    const commandId = assignTaskToSelection('Rejected envelope').commandIds[0]!;
    expect(sentCommands(sent)).toHaveLength(1);

    handleCommandSocketMessage({
      type: 'command-error',
      errors: ['command.v: unsupported schema'],
      commandId,
    });
    const submission = useCommand.getState().submissions[commandId];
    expect(submission.status).toEqual({
      kind: 'rejected',
      via: 'wire-error',
      reason: 'command.v: unsupported schema',
    });

    const reconnectMessages: unknown[] = [];
    handleSocketOpen((message) => reconnectMessages.push(message));
    handleCommandSocketMessage({ type: 'command-event', event: snapshotEvent({ revision: 2, seq: 2 }) });
    expect(reconnectMessages.filter((msg) => (msg as { type?: string }).type === 'command')).toHaveLength(0);
  });

  it('skips observed units instead of fabricating executable commands', () => {
    handleSocketOpen(() => {});
    handleCommandSocketMessage({
      type: 'command-event',
      event: snapshotEvent({
        agents: [identity('observation/claude', 'observed')],
        providers: [createObservationProviderDescriptor('claude')],
      }),
    });
    const result = assignTaskToSelection('Observed only');
    expect(result.commandIds).toEqual([]);
    expect(result.skipped).toEqual([{ sessionId: SESSION, reason: 'observed' }]);
    expect(Object.keys(useCommand.getState().submissions)).toHaveLength(0);
  });
});

describe('reconnect reconciliation and duplicate protection', () => {
  it('resends the identical envelope after resync and treats a duplicate receipt as one task', () => {
    const sent = connectFake();
    const commandId = assignTaskToSelection('Inspect gate').commandIds[0];
    const original = JSON.stringify(sentCommands(sent)[0]);
    handleSocketClose(sent.send);

    const reconnectMessages: unknown[] = [];
    const send = (message: unknown): void => {
      reconnectMessages.push(message);
    };
    handleSocketOpen(send);
    handleSocketClose(sent.send);
    expect(useCommand.getState().connected).toBe(true);
    expect(reconnectMessages[0]).toEqual({ type: 'command-subscribe', sinceRevision: 1, worldId: WORLD });
    // The resync response arrives before pending commands are resent.
    handleCommandSocketMessage({ type: 'command-event', event: snapshotEvent({ revision: 1, seq: 1 }, WORLD) });
    const resent = reconnectMessages.filter((msg) => (msg as { type?: string }).type === 'command') as { command: CommandEnvelopeV1 }[];
    expect(resent).toHaveLength(1);
    expect(JSON.stringify(resent[0].command)).toBe(original);

    handleCommandSocketMessage({
      type: 'command-event',
      event: receiptEvent(commandId, { duplicate: true, code: 'duplicate' }, 2, 2),
    });
    const queuedTask = makeTask('queued', commandId);
    handleCommandSocketMessage({ type: 'command-event', event: taskEvent(queuedTask, 3, 3) });
    const views = buildTaskViews([SESSION], useCommand.getState());
    expect(views).toHaveLength(1);
    expect(views[0].submission?.status).toMatchObject({
      kind: 'acknowledged',
      via: 'receipt',
      receipt: { duplicate: true },
    });
    expect(Object.keys(useCommand.getState().tasks)).toEqual([TASK]);
    expect(useCommand.getState().submissions[commandId].status).toMatchObject({
      kind: 'acknowledged',
      via: 'receipt',
    });
  });

  it('does not resend a command already present in a resync snapshot', () => {
    const sent = connectFake();
    const commandId = assignTaskToSelection('Inspect gate').commandIds[0];
    handleSocketClose(sent.send);
    const reconnectMessages: unknown[] = [];
    handleSocketOpen((message) => reconnectMessages.push(message));
    const task = makeTask('running', commandId, [
      { from: null, to: 'queued', at: 300, reason: 'queued', commandId: asCommandId(commandId) },
      { from: 'queued', to: 'running', at: 400, reason: 'started', commandId: asCommandId(commandId) },
    ]);
    handleCommandSocketMessage({
      type: 'command-event',
      event: snapshotEvent({ revision: 4, seq: 4, tasks: [task] }, WORLD),
    });
    expect(reconnectMessages.filter((msg) => (msg as { type?: string }).type === 'command')).toHaveLength(0);
    const view = buildTaskViews([SESSION], useCommand.getState())[0];
    expect(view.phase).toBe('running');
    expect(view.submission?.status).toEqual({ kind: 'acknowledged', via: 'resync' });
    expect(view.steps.find((step) => step.phase === 'acknowledged')?.reached).toBe(true);
    expect(sentCommands(sent)).toHaveLength(1);
  });

  it('does not retry an unacknowledged command into a restarted server world', () => {
    const sent = connectFake();
    const commandId = assignTaskToSelection('Inspect gate').commandIds[0];
    handleSocketClose(sent.send);
    const reconnectMessages: unknown[] = [];
    handleSocketOpen((message) => reconnectMessages.push(message));
    const otherWorld = asWorldId('world-restarted');
    handleCommandSocketMessage({
      type: 'command-event',
      event: snapshotEvent({ revision: 1, seq: 1 }, otherWorld),
    });
    expect(reconnectMessages.filter((msg) => (msg as { type?: string }).type === 'command')).toHaveLength(0);
    const submission = useCommand.getState().submissions[commandId];
    expect(submission.status).toMatchObject({ kind: 'rejected', via: 'world-reset' });
    expect(submission.status.kind === 'rejected' && submission.status.via === 'world-reset' ? submission.status.reason : '').toMatch(/Server restarted/);
    const views = buildTaskViews([SESSION], useCommand.getState());
    expect(views[0].phase).toBe('rejected');
  });

  it('rejects an invalid command event at the client trust boundary', () => {
    connectFake();
    const parsed = parseCommandSocketMessage({
      type: 'command-event',
      event: { kind: 'task-state', v: 99 },
    });
    expect(parsed?.type).toBe('command-error');
    if (parsed) handleCommandSocketMessage(parsed);
    expect(useCommand.getState().errors).toHaveLength(1);
    expect(useCommand.getState().errors[0].errors[0]).toMatch(/Invalid command event/);
  });

  it('falls back to a valid command id when Web Crypto randomUUID is unavailable', () => {
    vi.stubGlobal('crypto', {});
    try {
      expect(newCommandId()).toMatch(/^cmd-[a-z0-9][a-z0-9-]{1,63}$/);
      expect(newCommandId()).toMatch(/^cmd-[a-z0-9][a-z0-9-]{1,63}$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('parses wire messages from unknown input and keeps a valid command id on errors', () => {
    expect(parseCommandSocketMessage(null)).toBeUndefined();
    expect(parseCommandSocketMessage('command-event')).toBeUndefined();
    expect(
      parseCommandSocketMessage({ type: 'command-error', errors: ['bad envelope'], commandId: 'cmd-1a' }),
    ).toEqual({ type: 'command-error', errors: ['bad envelope'], commandId: 'cmd-1a' });
    expect(
      parseCommandSocketMessage({ type: 'command-error', errors: ['bad envelope'], commandId: 'bad id!' }),
    ).toEqual({ type: 'command-error', errors: ['bad envelope'] });
  });
});

describe('cancel and retry commands', () => {
  it('sends cancel and retry envelopes, guards duplicate pending actions and respects capabilities', () => {
    const sent = connectFake();
    const task = makeTask('running', 'cmd-origin', [
      { from: null, to: 'queued', at: 300, reason: 'queued', commandId: asCommandId('cmd-origin') },
      { from: 'queued', to: 'running', at: 400, reason: 'started', commandId: asCommandId('cmd-origin') },
    ]);
    handleCommandSocketMessage({
      type: 'command-event',
      event: snapshotEvent({ revision: 3, seq: 3, tasks: [task] }),
    });
    const cancelId = taskCommand('cancel-task', TASK);
    expect(cancelId).toBeDefined();
    expect(taskCommand('cancel-task', TASK)).toBe(cancelId);
    const cancelCommand = sentCommands(sent).find((env) => env.command.kind === 'cancel-task');
    expect(cancelCommand?.command).toMatchObject({ kind: 'cancel-task', taskId: TASK, runId: RUN });

    handleCommandSocketMessage({
      type: 'command-event',
      event: receiptEvent(cancelId!, { commandKind: 'cancel-task', runId: RUN }, 4, 4),
    });
    const cancelledTransitions = [
      ...task.transitions,
      { from: 'running' as const, to: 'cancelled' as const, at: 500, reason: 'cancelled by user', commandId: asCommandId(cancelId!) },
    ];
    const cancelled = makeTask('cancelled', 'cmd-origin', cancelledTransitions, {
      lastCommandId: asCommandId(cancelId!),
      cancelReason: 'Cancelled by user',
    });
    handleCommandSocketMessage({ type: 'command-event', event: taskEvent(cancelled, 5, 5, cancelId!) });
    let view = buildTaskViews([SESSION], useCommand.getState())[0];
    expect(view.phase).toBe('cancelled');
    expect(view.action).toBe('retry-task');
    expect(view.actionable).toBe(true);

    const retryId = taskCommand('retry-task', TASK);
    expect(retryId).toBeDefined();
    const retryCommand = sentCommands(sent).find((env) => env.command.kind === 'retry-task');
    expect(retryCommand?.command).toMatchObject({ kind: 'retry-task', taskId: TASK });
    expect(taskCommand('retry-task', TASK)).toBe(retryId);

    handleCommandSocketMessage({
      type: 'command-event',
      event: receiptEvent(retryId!, { commandKind: 'retry-task', runId: asRunId('run-000002') }, 6, 6),
    });
    const retryTransitions = [
      ...cancelledTransitions,
      {
        from: 'cancelled' as const,
        to: 'queued' as const,
        at: 600,
        reason: 'retried',
        commandId: asCommandId(retryId!),
        runId: asRunId('run-000002'),
      },
    ];
    const retried = makeTask('queued', 'cmd-origin', retryTransitions, {
      runId: asRunId('run-000002'),
      attempt: 2,
      lastCommandId: asCommandId(retryId!),
      cancelReason: undefined,
    });
    handleCommandSocketMessage({ type: 'command-event', event: taskEvent(retried, 7, 7, retryId!) });
    view = buildTaskViews([SESSION], useCommand.getState())[0];
    expect(view.task?.attempt).toBe(2);
    expect(view.task?.runId).toBe(asRunId('run-000002'));
    expect(view.phase).toBe('queued');
  });

  it('refuses cancel when the provider lacks cancel capability', () => {
    handleSocketOpen(() => {});
    const task = makeTask('running', 'cmd-origin', undefined, {
      providerId: 'observation/claude',
      execution: 'observed',
      agentId: asAgentId('agent-obs-0001'),
    });
    handleCommandSocketMessage({
      type: 'command-event',
      event: snapshotEvent({
        revision: 3,
        seq: 3,
        tasks: [task],
        agents: [identity('observation/claude', 'observed')],
        providers: [createObservationProviderDescriptor('claude')],
      }),
    });
    expect(taskCommand('cancel-task', TASK)).toBeUndefined();
    expect(taskCommand('retry-task', TASK)).toBeUndefined();
  });
});
