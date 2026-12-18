import {
  COMMAND_SCHEMA_VERSION,
  asAgentId,
  asCommandId,
  asTaskId,
  type CommandEnvelopeV1,
  type CommandId,
  type CommandKind,
  type TaskId,
  type TaskSnapshot,
} from '@agent-citadel/shared';
import { useWorld } from '../store';
import { pendingOutbox, useCommand, type SubmissionRecord } from '../command-store';
import { commandActionState, describeAgentCapability, findAgentForSession } from './capabilities';

type TransportSend = (message: unknown) => void;

let transport: TransportSend | undefined;
/** Duplicate-click guard: identical assignment to the same unit within this window reuses one command. */
const ASSIGN_DEBOUNCE_MS = 300;
const recentAssign = new Map<string, { at: number; commandId: CommandId }>();

function pruneRecentAssign(now: number): void {
  for (const [key, entry] of recentAssign) {
    if (now - entry.at >= ASSIGN_DEBOUNCE_MS) recentAssign.delete(key);
  }
}

export function newCommandId(): CommandId {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  const raw =
    typeof cryptoObj?.randomUUID === 'function'
      ? cryptoObj.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
  return asCommandId(`cmd-${raw.toLowerCase().replace(/[^a-z0-9-]/g, '')}`);
}

function buildEnvelope(commandId: CommandId, command: CommandEnvelopeV1['command']): CommandEnvelopeV1 {
  return {
    v: COMMAND_SCHEMA_VERSION,
    commandId,
    issuedAt: new Date().toISOString(),
    command,
  };
}

function sendCommand(envelope: CommandEnvelopeV1): void {
  transport?.({ type: 'command', command: envelope });
}

function dispatch(submission: SubmissionRecord): void {
  useCommand.getState().enqueueSubmission(submission);
  if (submission.envelope) sendCommand(submission.envelope);
}

/** Called from ws.ts when the world socket opens: subscribe and await resync before resending. */
export function handleSocketOpen(send: TransportSend): void {
  transport = send;
  const state = useCommand.getState();
  state.setConnected(true);
  // On a reconnect, resume from the last applied command revision; the server
  // answers with a continuous delta or a full snapshot (history-gap).
  send({
    type: 'command-subscribe',
    ...(state.worldId ? { sinceRevision: state.revision, worldId: state.worldId } : {}),
  });
}

export function handleSocketClose(): void {
  transport = undefined;
  useCommand.getState().setConnected(false);
}

export function handleCommandSocketMessage(message: {
  type?: string;
  event?: unknown;
  errors?: unknown;
  commandId?: unknown;
}): void {
  if (message.type === 'command-event') {
    const event = useCommand.getState().applyEvent(message.event);
    if (event?.kind === 'resync-snapshot' || event?.kind === 'resync-delta') flushPendingOutbox();
    return;
  }
  if (message.type === 'command-error') {
    const errors = Array.isArray(message.errors)
      ? message.errors.map((item) => String(item))
      : ['Invalid command message'];
    useCommand.getState().applyError(errors, typeof message.commandId === 'string' ? message.commandId : undefined);
  }
}

/**
 * After a resync response has reconciled the local ledger, resend every still
 * unconfirmed submission with its original commandId and envelope. A command
 * the server already accepted comes back as a duplicate receipt and keeps its
 * original task/run; one it never saw is accepted once.
 */
export function flushPendingOutbox(): void {
  if (!transport) return;
  for (const submission of pendingOutbox(useCommand.getState())) {
    if (submission.envelope) transport({ type: 'command', command: submission.envelope });
  }
}

export interface AssignResult {
  commandIds: CommandId[];
  skipped: { sessionId: string; reason: 'observed' | 'unsupported' | 'unknown' }[];
}

/** Assigns one instruction to every selected unit whose provider supports assign-task. */
export function assignTaskToSelection(rawPrompt: string): AssignResult {
  const prompt = rawPrompt.trim();
  const result: AssignResult = { commandIds: [], skipped: [] };
  if (!prompt) return result;
  const world = useWorld.getState();
  const command = useCommand.getState();
  const now = Date.now();
  pruneRecentAssign(now);
  for (const sessionId of world.selectedSessionIds) {
    const capability = describeAgentCapability(sessionId, command.agents, command.providers);
    const action = capability.actionState['assign-task'];
    if (capability.category === 'observed') {
      result.skipped.push({ sessionId, reason: 'observed' });
      continue;
    }
    if (action !== 'managed' && action !== 'demo-only') {
      result.skipped.push({ sessionId, reason: 'unsupported' });
      continue;
    }
    const agent = findAgentForSession(sessionId, command.agents);
    if (!agent) {
      result.skipped.push({ sessionId, reason: 'unknown' });
      continue;
    }
    const debounceKey = `${agent.agentId}\u0000${prompt}`;
    const recent = recentAssign.get(debounceKey);
    if (recent && now - recent.at < ASSIGN_DEBOUNCE_MS) {
      result.commandIds.push(recent.commandId);
      continue;
    }
    const pendingSame = Object.values(command.submissions).find(
      (sub) =>
        sub.kind === 'assign-task' &&
        sub.transportPending &&
        sub.agentId === agent.agentId &&
        sub.prompt === prompt,
    );
    if (pendingSame) {
      result.commandIds.push(pendingSame.commandId);
      continue;
    }
    const commandId = newCommandId();
    const envelope = buildEnvelope(commandId, {
      kind: 'assign-task',
      agentId: asAgentId(agent.agentId),
      instruction: { prompt },
    });
    recentAssign.set(debounceKey, { at: now, commandId });
    dispatch({
      commandId,
      kind: 'assign-task',
      prompt,
      agentId: agent.agentId,
      sessionId,
      issuedAt: envelope.issuedAt,
      createdAt: now,
      transportPending: true,
      envelope,
    });
    result.commandIds.push(commandId);
  }
  return result;
}

function activePending(kind: CommandKind, taskId: TaskId): SubmissionRecord | undefined {
  return Object.values(useCommand.getState().submissions).find(
    (sub) => sub.kind === kind && sub.transportPending && sub.taskId === taskId,
  );
}

export function cancelTaskCommand(taskId: TaskId): CommandId | undefined {
  const state = useCommand.getState();
  const task: TaskSnapshot | undefined = state.tasks[taskId];
  if (!task) return undefined;
  const capability = commandActionState(task.providerId, state.providers, 'cancel-task');
  if (capability !== 'managed' && capability !== 'demo-only') return undefined;
  if (task.state !== 'queued' && task.state !== 'running') return undefined;
  const pending = activePending('cancel-task', taskId);
  if (pending) return pending.commandId;
  const commandId = newCommandId();
  const envelope = buildEnvelope(commandId, {
    kind: 'cancel-task',
    taskId: asTaskId(taskId),
    runId: task.runId,
    reason: 'cancelled from command panel',
  });
  dispatch({
    commandId,
    kind: 'cancel-task',
    agentId: task.agentId,
    sessionId: state.agents[task.agentId]?.observedSessionId,
    taskId,
    runId: task.runId,
    issuedAt: envelope.issuedAt,
    createdAt: Date.now(),
    transportPending: true,
    envelope,
  });
  return commandId;
}

export function retryTaskCommand(taskId: TaskId): CommandId | undefined {
  const state = useCommand.getState();
  const task: TaskSnapshot | undefined = state.tasks[taskId];
  if (!task) return undefined;
  const capability = commandActionState(task.providerId, state.providers, 'retry-task');
  if (capability !== 'managed' && capability !== 'demo-only') return undefined;
  if (task.state !== 'failed' && task.state !== 'cancelled') return undefined;
  const pending = activePending('retry-task', taskId);
  if (pending) return pending.commandId;
  const commandId = newCommandId();
  const envelope = buildEnvelope(commandId, {
    kind: 'retry-task',
    taskId: asTaskId(taskId),
    reason: 'retried from command panel',
  });
  dispatch({
    commandId,
    kind: 'retry-task',
    agentId: task.agentId,
    sessionId: state.agents[task.agentId]?.observedSessionId,
    taskId,
    runId: task.runId,
    issuedAt: envelope.issuedAt,
    createdAt: Date.now(),
    transportPending: true,
    envelope,
  });
  return commandId;
}

/** Test-only reset of the transport binding and click debounce. */
export function resetCommandTransport(): void {
  transport = undefined;
  recentAssign.clear();
  useCommand.getState().reset();
}
