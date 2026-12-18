import {
  COMMAND_ERROR_MESSAGE_TYPE,
  COMMAND_EVENT_MESSAGE_TYPE,
  WS_PATH,
  validateCommandEvent,
  type CommandErrorMessage,
  type CommandEventMessage,
  type GameEvent,
  type QuestionAnswer,
} from '@agent-citadel/shared';
import { useWorld } from './store';
import { getToken } from './api';
import { noteSocketOpen, setResyncRequester } from './sim-metrics';
import { handleCommandSocketMessage, handleSocketClose, handleSocketOpen } from './command/command-client';

let current: WebSocket | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Narrows the shared command wire messages; malformed payloads become typed errors. */
export function parseCommandSocketMessage(raw: Record<string, unknown>): CommandEventMessage | CommandErrorMessage | undefined {
  if (raw.type === COMMAND_EVENT_MESSAGE_TYPE) {
    const checked = validateCommandEvent(raw.event);
    if (checked.ok) return { type: COMMAND_EVENT_MESSAGE_TYPE, event: checked.value };
    return {
      type: COMMAND_ERROR_MESSAGE_TYPE,
      errors: [`Invalid command event: ${checked.errors[0] ?? 'rejected'}`],
    };
  }
  if (raw.type === COMMAND_ERROR_MESSAGE_TYPE) {
    const errors = Array.isArray(raw.errors) && raw.errors.every((item): item is string => typeof item === 'string')
      ? raw.errors
      : ['Invalid command message'];
    return {
      type: COMMAND_ERROR_MESSAGE_TYPE,
      errors,
      ...(typeof raw.commandId === 'string' ? { commandId: raw.commandId } : {}),
    };
  }
  return undefined;
}

/** WS connection with auto-reconnect; the snapshot on each connection overwrites state. */
export function connectWorld(): void {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
  let retryMs = 1000;

  setResyncRequester(() => {
    if (current && current.readyState === WebSocket.OPEN) {
      current.send(JSON.stringify({ type: 'resync' }));
    }
  });

  const open = async () => {
    const token = await getToken();
    const url = `${protocol}://${location.host}${WS_PATH}?token=${encodeURIComponent(token)}`;
    const socket = new WebSocket(url);
    current = socket;
    socket.onopen = () => {
      retryMs = 1000;
      useWorld.getState().setConnected(true);
      noteSocketOpen();
      handleSocketOpen((message) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
      });
    };
    socket.onmessage = (msg) => {
      const raw: unknown = JSON.parse(String(msg.data));
      if (isRecord(raw)) {
        const commandMessage = parseCommandSocketMessage(raw);
        if (commandMessage) {
          handleCommandSocketMessage(commandMessage);
          return;
        }
      }
      useWorld.getState().apply(raw as GameEvent);
    };
    socket.onclose = () => {
      if (current === socket) current = undefined;
      handleSocketClose();
      useWorld.getState().setConnected(false);
      setTimeout(open, retryMs);
      // Cap the backoff so a restored connection is used within the 5 s reconnect target.
      retryMs = Math.min(retryMs * 2, 2000);
    };
  };

  void open();
}

/** Sends a panel answer to a pending agent question. No-op if disconnected. */
export function sendAnswer(answer: QuestionAnswer): void {
  if (current && current.readyState === WebSocket.OPEN) {
    current.send(JSON.stringify({ type: 'answer', payload: answer }));
  }
}

/** Forces the real socket close/reconnect path (used by the reconnect E2E hook). */
export function forceReconnect(): boolean {
  if (!current || current.readyState !== WebSocket.OPEN) return false;
  current.close();
  return true;
}
