import {
  COMMAND_ERROR_MESSAGE_TYPE,
  COMMAND_EVENT_MESSAGE_TYPE,
  COMMAND_SCHEMA_VERSION,
  asAgentId,
  asCommandId,
  type ClientCommandMessage,
  type ClientCommandSubscribeMessage,
  type CommandEnvelopeV1,
  type CommandErrorMessage,
  type CommandEventMessage,
  type CommandId,
  type TaskId,
  type TaskSnapshot,
} from '@agent-citadel/shared';
import { useWorld } from '../store';
import {
  pendingOutbox,
  submissionKind,
  submissionTaskId,
  useCommand,
  type SubmissionRecord,
} from '../command-store';
import {
  TASK_COMMAND_SPECS,
  commandActionState,
  describeAgentCapability,
  isActionable,
  type TaskCommandKind,
} from './capabilities';

type TransportSend = (message: ClientCommandMessage | ClientCommandSubscribeMessage) => void;

let transport: TransportSend | undefined;
/**
 * Duplicate-click guard for rapid double submits: within this window an
 * identical assignment reuses its command id even if the first command's
 * receipt already landed; pendingOutbox lookup covers slower in-flight commands
 * across disconnected or delayed connections.
 */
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
  sendCommand(submission.envelope);
}

/** One pending-submission lookup shared by assignment dedupe and task action dedupe. */
export function findPendingSubmission(
  predicate: (submission: SubmissionRecord) => boolean,
): SubmissionRecord | undefined {
  return Object.values(useCommand.getState().submissions).find(
    (submission) => submission.status.kind === 'pending' && predicate(submission),
  );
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

export function handleCommandSocketMessage(message: CommandEventMessage | CommandErrorMessage): void {
  if (message.type === COMMAND_EVENT_MESSAGE_TYPE) {
    const { event } = message;
    useCommand.getState().applyEvent(event);
    if (event.kind === 'resync-snapshot' || event.kind === 'resync-delta') flushPendingOutbox();
    return;
  }
  useCommand.getState().applyError(message.errors, message.commandId);
}

/**
 * After a resync response has reconciled the local ledger, resend every still
 * unconfirmed submission with its original commandId and envelope. A command
 * the server already accepted comes back as a duplicate receipt and keeps its
 * original task/run; one it never saw is accepted once.
 */
export function flushPendingOutbox(): void {
  if (!transport) return;
  for (const submission of pendingOutbox(useCommand.getState())) sendCommand(submission.envelope);
}

export interface AssignResult {
  commandIds: CommandId[];
  skipped: { sessionId: string; reason: 'observed' | 'unsupported' }[];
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
    const agentId = capability.agentId;
    if (!isActionable(action) || agentId === undefined) {
      result.skipped.push({ sessionId, reason: 'unsupported' });
      continue;
    }
    const debounceKey = `${agentId}\u0000${prompt}`;
    const recent = recentAssign.get(debounceKey);
    if (recent && now - recent.at < ASSIGN_DEBOUNCE_MS) {
      result.commandIds.push(recent.commandId);
      continue;
    }
    const pendingSame = findPendingSubmission((sub) => {
      const pendingCommand = sub.envelope.command;
      return (
        pendingCommand.kind === 'assign-task' &&
        pendingCommand.agentId === agentId &&
        pendingCommand.instruction.prompt === prompt
      );
    });
    if (pendingSame) {
      result.commandIds.push(pendingSame.envelope.commandId);
      continue;
    }
    const commandId = newCommandId();
    const envelope = buildEnvelope(commandId, {
      kind: 'assign-task',
      agentId: asAgentId(agentId),
      instruction: { prompt },
    });
    recentAssign.set(debounceKey, { at: now, commandId });
    dispatch({
      envelope,
      sessionId,
      createdAt: now,
      status: { kind: 'pending' },
    });
    result.commandIds.push(commandId);
  }
  return result;
}

function activePending(kind: TaskCommandKind, taskId: TaskId): SubmissionRecord | undefined {
  return findPendingSubmission(
    (sub) => submissionKind(sub) === kind && submissionTaskId(sub) === taskId,
  );
}

export function taskCommand(kind: TaskCommandKind, taskId: TaskId): CommandId | undefined {
  const state = useCommand.getState();
  const task: TaskSnapshot | undefined = state.tasks[taskId];
  if (!task) return undefined;
  const spec = TASK_COMMAND_SPECS[kind];
  if (!spec.allowed(task)) return undefined;
  if (!isActionable(commandActionState(task.providerId, state.providers, kind))) return undefined;
  const pending = activePending(kind, taskId);
  if (pending) return pending.envelope.commandId;
  const envelope = buildEnvelope(newCommandId(), spec.body(task));
  dispatch({
    envelope,
    sessionId: state.agents[task.agentId]?.observedSessionId,
    createdAt: Date.now(),
    status: { kind: 'pending' },
  });
  return envelope.commandId;
}

/** Test-only reset of the transport binding and click debounce. */
export function resetCommandTransport(): void {
  transport = undefined;
  recentAssign.clear();
  useCommand.getState().reset();
}
