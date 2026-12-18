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
import { pendingOutbox, submissionTaskId, useCommand, type SubmissionRecord } from '../command-store';
import {
  TASK_COMMAND_SPECS,
  commandActionState,
  describeAgentCapability,
  isActionable,
  planAssignment,
  type AssignmentSkip,
  type TaskCommandKind,
} from './capabilities';

export type TransportSend = (message: ClientCommandMessage | ClientCommandSubscribeMessage) => void;

let transport: TransportSend | undefined;
function fallbackCommandUuid(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function newCommandId(): CommandId {
  let uuid: string | undefined;
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') uuid = globalThis.crypto.randomUUID();
  } catch {
    /* insecure origins or restricted Web Crypto fall through to the local id */
  }
  return asCommandId(`cmd-${uuid ?? fallbackCommandUuid()}`);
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

export function handleSocketClose(send: TransportSend): void {
  if (transport !== send) return;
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
  skipped: AssignmentSkip[];
}

/** Assigns one instruction to every selected unit whose provider supports assign-task. */
export function assignTaskToSelection(rawPrompt: string): AssignResult {
  const prompt = rawPrompt.trim();
  if (!prompt) return { commandIds: [], skipped: [] };
  const world = useWorld.getState();
  const command = useCommand.getState();
  const capabilities = world.selectedSessionIds.map((sessionId) =>
    describeAgentCapability(sessionId, command.agents, command.providers),
  );
  const plan = planAssignment(capabilities);
  const result: AssignResult = { commandIds: [], skipped: [...plan.skipped] };
  for (const capability of plan.targets) {
    const agentId = capability.agentId;
    if (agentId === undefined) continue;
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
    dispatch({
      envelope,
      sessionId: capability.sessionId,
      createdAt: Date.now(),
      status: { kind: 'pending' },
    });
    result.commandIds.push(commandId);
  }
  return result;
}

function activePending(kind: TaskCommandKind, taskId: TaskId): SubmissionRecord | undefined {
  return findPendingSubmission(
    (sub) => sub.envelope.command.kind === kind && submissionTaskId(sub) === taskId,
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

/** Test-only reset of the transport binding and command store. */
export function resetCommandTransport(): void {
  transport = undefined;
  useCommand.getState().reset();
}
