import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import {
  DEMO_PROVIDER_ID,
  WS_PATH,
  asAgentId,
  asCommandId,
  validateCommandEvent,
  validateCommandEnvelope,
  type CommandEnvelopeV1,
  type CommandEventV1,
  type CommandStateSnapshot,
} from '@agent-citadel/shared';
import { startServer, type RunningServer } from '../src/server.js';

beforeAll(() => {
  process.env.AOA_SOURCES = 'codex';
});

let server: RunningServer | undefined;
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await server?.close();
  server = undefined;
});

interface StatusPayload extends CommandStateSnapshot {
  execution: 'simulated' | 'observed';
  telemetry: Record<string, number>;
}

interface WsMessage {
  type?: string;
  event?: CommandEventV1;
  errors?: string[];
  [key: string]: unknown;
}

class ProbeClient {
  readonly messages: WsMessage[] = [];
  readonly commandEvents: CommandEventV1[] = [];
  readonly ws: WebSocket;

  constructor(url: string, token: string) {
    this.ws = new WebSocket(`${url.replace('http', 'ws')}${WS_PATH}?token=${encodeURIComponent(token)}`);
    sockets.push(this.ws);
    this.ws.on('message', (data) => {
      const message = JSON.parse(String(data)) as WsMessage;
      this.messages.push(message);
      if (message.type === 'command-event' && message.event) this.commandEvents.push(message.event);
    });
  }

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(message: unknown): void {
    this.ws.send(JSON.stringify(message));
  }

  close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return Promise.resolve();
    return new Promise((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

const tokenPath = () => join(mkdtempSync(join(tmpdir(), 'aoa-command-')), 'session-token');

async function fetchStatus(url: string): Promise<StatusPayload> {
  return (await (await fetch(`${url}/command/status`)).json()) as StatusPayload;
}

async function pollFor<T>(fn: () => Promise<T | undefined>, what: string, timeoutMs = 5000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Timed out waiting for ${what}${lastError ? `: ${String(lastError)}` : ''}`);
}

function assignEnvelope(commandId: string, agentId: string, prompt = 'Run simulated task'): CommandEnvelopeV1 {
  return {
    v: 1,
    commandId: asCommandId(commandId),
    issuedAt: '2026-12-18T00:00:00.000Z',
    command: { kind: 'assign-task', agentId: asAgentId(agentId), instruction: { prompt } },
  };
}

const GAME_EVENT_TYPES = new Set([
  'snapshot',
  'hero-spawned',
  'hero-updated',
  'hero-removed',
  'peon-spawned',
  'peon-updated',
  'peon-completed',
  'mission-started',
  'mission-completed',
  'transcript-line',
  'arsenal-updated',
  'pending-question',
  'pending-question-resolved',
  'sdk-session-started',
]);

describe('command core over the demo server WebSocket', () => {
  // Intent: the command-core goal requires runtime validation at trust boundaries, accepted-before-completed receipts and duplicate commands yielding one run.
  it('keeps the observation stream unchanged, validates commands, and delivers receipts before completion with duplicate protection', async () => {
    server = await startServer({
      port: 0,
      demo: true,
      tokenPath: tokenPath(),
      sim: { seed: 7, agents: 5, loopMs: 60000 },
      command: { runMs: 15, maxQueueSize: 4, maxConcurrency: 2 },
    });
    const agent = await pollFor(async () => {
      const status = await fetchStatus(server!.url);
      const found = status.agents.find((item) => item.providerId === DEMO_PROVIDER_ID);
      return found?.observedSessionId ? { agentId: found.agentId, observedSessionId: found.observedSessionId } : undefined;
    }, 'demo agent registration');
    expect(agent.observedSessionId).toMatch(/^sim-agent-\d+$/);
    expect(agent.agentId).not.toBe(agent.observedSessionId);
    expect(agent.agentId).toMatch(/^agent-demo-\d{4}$/);

    const client = new ProbeClient(server.url, server.token);
    await client.open();
    await pollFor(async () => {
      const hasGameEvent = client.messages.some(
        (message) => message.type === 'hero-spawned' || message.type === 'hero-updated',
      );
      return hasGameEvent;
    }, 'existing game event');
    expect(client.messages[0]?.type).toBe('snapshot');
    expect(client.messages[0]?.sim).toBeDefined();
    expect(client.messages.every((message) => GAME_EVENT_TYPES.has(message.type ?? ''))).toBe(true);
    expect(client.messages.some((message) => message.type === 'command-event')).toBe(false);

    client.send({ type: 'command-subscribe' });
    const snapshotEvent = await pollFor(async () => {
      const event = client.commandEvents.find((item) => item.kind === 'resync-snapshot');
      return event;
    }, 'command subscription snapshot');
    expect(snapshotEvent.kind).toBe('resync-snapshot');
    expect(validateCommandEvent(snapshotEvent).ok).toBe(true);
    if (snapshotEvent.kind !== 'resync-snapshot') throw new Error('expected snapshot');
    expect(snapshotEvent.reason).toBe('connect');
    expect(snapshotEvent.state.providers.some((provider) => provider.providerId === DEMO_PROVIDER_ID && provider.execution === 'simulated')).toBe(true);
    expect(snapshotEvent.state.agents.some((item) => item.agentId === agent.agentId && item.observedSessionId === agent.observedSessionId)).toBe(true);

    client.send({
      type: 'command',
      command: { ...assignEnvelope('cmd-bad-1', agent.agentId), v: 2 },
    });
    const errorMessage = await pollFor(async () =>
      client.messages.find((message) => message.type === 'command-error'),
    'command validation error');
    expect(errorMessage.errors?.length).toBeGreaterThan(0);
    expect(errorMessage.commandId).toBe('cmd-bad-1');
    expect((await fetchStatus(server.url)).tasks).toHaveLength(0);

    const envelope = assignEnvelope('cmd-ws-1', agent.agentId, 'Simulated work over WebSocket');
    expect(validateCommandEnvelope(envelope).ok).toBe(true);
    client.send({ type: 'command', command: envelope });
    const completedEvent = await pollFor(async () =>
      client.commandEvents.find(
        (event) =>
          event.kind === 'task-state' &&
          event.task.createdByCommandId === 'cmd-ws-1' &&
          event.task.state === 'completed',
      ),
    'completed task event');
    const forTask = client.commandEvents.filter(
      (
        event,
      ): event is Extract<CommandEventV1, { kind: 'command-receipt' | 'task-state' }> =>
        (event.kind === 'command-receipt' && event.receipt.commandId === 'cmd-ws-1') ||
        (event.kind === 'task-state' && event.task.createdByCommandId === 'cmd-ws-1'),
    );
    expect(forTask.map((event) => event.kind === 'command-receipt' ? `receipt:${event.receipt.code}` : `task:${event.task.state}`)).toEqual([
      'receipt:accepted',
      'task:queued',
      'task:running',
      'task:completed',
    ]);
    for (const event of forTask) {
      expect(validateCommandEvent(event).ok).toBe(true);
    }
    const receiptEvent = forTask[0];
    expect(receiptEvent.kind).toBe('command-receipt');
    if (receiptEvent.kind === 'command-receipt') {
      expect(receiptEvent.receipt).toMatchObject({
        accepted: true,
        duplicate: false,
        execution: 'simulated',
        providerId: DEMO_PROVIDER_ID,
        taskId: completedEvent.kind === 'task-state' ? completedEvent.task.taskId : '',
      });
      expect(receiptEvent.revision).toBeLessThan(completedEvent.revision);
    }
    if (completedEvent.kind === 'task-state') {
      expect(completedEvent.simulated).toBe(true);
      expect(completedEvent.execution).toBe('simulated');
      expect(completedEvent.task.attempt).toBe(1);
    }

    client.send({ type: 'command', command: envelope });
    const duplicateReceipt = await pollFor(async () => {
      const matches = client.commandEvents.filter(
        (event): event is Extract<CommandEventV1, { kind: 'command-receipt' }> =>
          event.kind === 'command-receipt' && event.receipt.commandId === 'cmd-ws-1' && event.receipt.duplicate,
      );
      return matches[0];
    }, 'duplicate command receipt');
    expect(duplicateReceipt.receipt).toMatchObject({
      accepted: true,
      duplicate: true,
      code: 'duplicate',
      taskId: completedEvent.kind === 'task-state' ? completedEvent.task.taskId : '',
      runId: completedEvent.kind === 'task-state' ? completedEvent.task.runId : '',
    });
    expect(validateCommandEvent(duplicateReceipt).ok).toBe(true);

    const status = await fetchStatus(server.url);
    expect(status.execution).toBe('simulated');
    expect(status.tasks).toHaveLength(1);
    expect(status.tasks[0]).toMatchObject({ state: 'completed', attempt: 1 });
    expect(status.tasks[0].transitions.map((step) => `${step.from ?? 'none'}->${step.to}`)).toEqual([
      'none->queued',
      'queued->running',
      'running->completed',
    ]);
    expect(status.telemetry['command.accepted']).toBe(1);
    expect(status.telemetry['command.duplicate']).toBe(1);
  }, 15000);

  // Intent: the command-core goal requires reconnect resync snapshots and deltas across a WebSocket disconnect.
  it('serves a snapshot on subscribe and a deltas batch for missed revisions after reconnect', async () => {
    server = await startServer({
      port: 0,
      demo: true,
      tokenPath: tokenPath(),
      sim: { seed: 7, agents: 5, loopMs: 60000 },
      command: { runMs: 15, maxQueueSize: 4, maxConcurrency: 2, deltaHistoryLimit: 100 },
    });
    const agent = await pollFor(async () => {
      const status = await fetchStatus(server!.url);
      const found = status.agents.find((item) => item.providerId === DEMO_PROVIDER_ID);
      return found?.observedSessionId ? { agentId: found.agentId } : undefined;
    }, 'demo agent registration');

    const offline = new ProbeClient(server.url, server.token);
    await offline.open();
    offline.send({ type: 'command-subscribe' });
    const initial = await pollFor(async () =>
      offline.commandEvents.find((event) => event.kind === 'resync-snapshot'),
    'initial snapshot');
    if (initial.kind !== 'resync-snapshot') throw new Error('expected snapshot');
    const startRevision = initial.revision;
    await offline.close();

    // Commands issued while the first client is disconnected.
    const writer = new ProbeClient(server.url, server.token);
    await writer.open();
    writer.send({ type: 'command', command: assignEnvelope('cmd-reconnect-1', agent.agentId, 'first') });
    await pollFor(async () =>
      writer.commandEvents.find(
        (event) => event.kind === 'task-state' && event.task.createdByCommandId === 'cmd-reconnect-1' && event.task.state === 'completed',
      ),
    'first task completion');
    writer.send({ type: 'command', command: assignEnvelope('cmd-reconnect-2', agent.agentId, 'second') });
    await pollFor(async () =>
      writer.commandEvents.find(
        (event) => event.kind === 'task-state' && event.task.createdByCommandId === 'cmd-reconnect-2' && event.task.state === 'completed',
      ),
    'second task completion');
    await writer.close();

    const fresh = await fetchStatus(server.url);
    const reconnected = new ProbeClient(server.url, server.token);
    await reconnected.open();
    reconnected.send({ type: 'command-subscribe', sinceRevision: startRevision });
    const delta = await pollFor(async () =>
      reconnected.commandEvents.find((event) => event.kind === 'resync-delta'),
    'resync delta');
    expect(delta.kind).toBe('resync-delta');
    if (delta.kind !== 'resync-delta') throw new Error('expected delta');
    expect(validateCommandEvent(delta).ok).toBe(true);
    expect(delta.fromRevision).toBe(startRevision);
    expect(delta.revision).toBe(fresh.revision);
    const revisions = delta.events.map((event) => event.revision);
    expect(revisions).toEqual(Array.from({ length: revisions.length }, (_, index) => startRevision + index + 1));
    expect(delta.events.some((event) => event.kind === 'task-state' && event.task.createdByCommandId === 'cmd-reconnect-1' && event.task.state === 'completed')).toBe(true);
    expect(delta.events.some((event) => event.kind === 'task-state' && event.task.createdByCommandId === 'cmd-reconnect-2' && event.task.state === 'completed')).toBe(true);
    expect(fresh.tasks).toHaveLength(2);
    expect(fresh.tasks.every((task) => task.state === 'completed')).toBe(true);

    const upToDate = new ProbeClient(server.url, server.token);
    await upToDate.open();
    upToDate.send({ type: 'command-resync', sinceRevision: fresh.revision });
    const emptyDelta = await pollFor(async () =>
      upToDate.commandEvents.find((event) => event.kind === 'resync-delta'),
    'empty delta');
    expect(emptyDelta.kind).toBe('resync-delta');
    if (emptyDelta.kind === 'resync-delta') expect(emptyDelta.events).toEqual([]);
  }, 15000);

  it('falls back to a full snapshot after a reconnect when retained delta history is too old', async () => {
    server = await startServer({
      port: 0,
      demo: true,
      tokenPath: tokenPath(),
      sim: { seed: 7, agents: 5, loopMs: 60000 },
      command: { runMs: 15, deltaHistoryLimit: 2 },
    });
    const agent = await pollFor(async () => {
      const status = await fetchStatus(server!.url);
      const found = status.agents.find((item) => item.providerId === DEMO_PROVIDER_ID);
      return found?.observedSessionId ? { agentId: found.agentId } : undefined;
    }, 'demo agent registration');
    const client = new ProbeClient(server.url, server.token);
    await client.open();
    client.send({ type: 'command', command: assignEnvelope('cmd-gap-ws-1', agent.agentId) });
    await pollFor(async () =>
      client.commandEvents.find(
        (event) => event.kind === 'task-state' && event.task.createdByCommandId === 'cmd-gap-ws-1' && event.task.state === 'completed',
      ),
    'task completion');
    const gapClient = new ProbeClient(server.url, server.token);
    await gapClient.open();
    gapClient.send({ type: 'command-resync', sinceRevision: 0 });
    const gapSnapshot = await pollFor(async () =>
      gapClient.commandEvents.find((event) => event.kind === 'resync-snapshot'),
    'history-gap snapshot');
    expect(gapSnapshot.kind).toBe('resync-snapshot');
    if (gapSnapshot.kind === 'resync-snapshot') {
      expect(gapSnapshot.reason).toBe('history-gap');
      expect(gapSnapshot.state.tasks).toHaveLength(1);
      expect(gapSnapshot.state.tasks[0].state).toBe('completed');
    }
    expect(validateCommandEvent(gapSnapshot).ok).toBe(true);
  }, 15000);
});

describe('command core over the observation-mode server', () => {
  // Intent: the command-core goal requires observation mode preserved and provider capability descriptors marking observation-only providers.
  it('keeps observation-only providers gated and does not add unsolicited command events', async () => {
    server = await startServer({
      port: 0,
      demo: false,
      tokenPath: tokenPath(),
    });
    const status = await fetchStatus(server.url);
    expect(status.execution).toBe('observed');
    expect(status.providers.map((provider) => provider.providerId).sort()).toEqual([
      'observation/claude',
      'observation/codex',
      'observation/koda',
      'observation/local-llm',
      'observation/opencode',
    ]);
    for (const provider of status.providers) {
      expect(provider.execution).toBe('observed');
      expect(provider.capabilities.observe).toBe(true);
      expect(provider.capabilities.assignTask).toBe(false);
      expect(provider.capabilities.cancelTask).toBe(false);
      expect(provider.capabilities.retryTask).toBe(false);
    }
    expect(status.tasks).toHaveLength(0);

    const client = new ProbeClient(server.url, server.token);
    await client.open();
    await pollFor(async () => client.messages.find((message) => message.type === 'snapshot'), 'observation snapshot');
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(client.messages.some((message) => message.type === 'command-event')).toBe(false);
    expect(client.messages.every((message) => GAME_EVENT_TYPES.has(message.type ?? ''))).toBe(true);

    client.send({ type: 'command-subscribe' });
    const snapshotEvent = await pollFor(async () =>
      client.commandEvents.find((event) => event.kind === 'resync-snapshot'),
    'observation command snapshot');
    if (snapshotEvent.kind !== 'resync-snapshot') throw new Error('expected snapshot');
    expect(snapshotEvent.state.providers.every((provider) => provider.execution === 'observed')).toBe(true);
    expect(snapshotEvent.state.providers.some((provider) => provider.capabilities.assignTask)).toBe(false);
    expect(validateCommandEvent(snapshotEvent).ok).toBe(true);

    // If a real observed session is present it is gated; otherwise an unknown demo-style agent is rejected.
    const observedAgent = snapshotEvent.state.agents[0];
    const targetAgentId = observedAgent?.agentId ?? asAgentId('agent-demo-0001');
    client.send({ type: 'command', command: assignEnvelope('cmd-observed-1', targetAgentId) });
    const receipt = await pollFor(async () =>
      client.commandEvents.find(
        (event): event is Extract<CommandEventV1, { kind: 'command-receipt' }> =>
          event.kind === 'command-receipt' && event.receipt.commandId === 'cmd-observed-1',
      ),
    'observation command rejection');
    expect(receipt.receipt.accepted).toBe(false);
    if (observedAgent) {
      expect(receipt.receipt).toMatchObject({ code: 'capability-unsupported', execution: 'observed' });
      expect(receipt.receipt.providerId).toMatch(/^observation\//);
    } else {
      expect(receipt.receipt.code).toBe('unknown-agent');
    }
    expect((await fetchStatus(server.url)).tasks).toHaveLength(0);
  }, 15000);

  it('rejects command configuration when demo mode is off', async () => {
    await expect(
      startServer({ port: 0, demo: false, tokenPath: tokenPath(), command: { runMs: 10 } }),
    ).rejects.toThrow(/requires demo mode/);
  });

  it('rejects a WebSocket handshake without a valid session token', async () => {
    server = await startServer({ port: 0, demo: true, tokenPath: tokenPath(), sim: { seed: 7, agents: 5 } });
    const ws = new WebSocket(`${server.url.replace('http', 'ws')}${WS_PATH}?token=wrong-token`);
    sockets.push(ws);
    const outcome = await new Promise<'open' | 'rejected'>((resolve) => {
      ws.once('open', () => resolve('open'));
      ws.once('error', () => resolve('rejected'));
      ws.once('unexpected-response', () => resolve('rejected'));
    });
    expect(outcome).toBe('rejected');
  }, 10000);
});
