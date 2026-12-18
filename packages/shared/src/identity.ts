/**
 * Stable application identities for command mode. These are deliberately
 * branded so an observed transcript session id can never be passed as an
 * app-managed agent id, task id, command id, run id or world id.
 */

declare const identityBrand: unique symbol;
type Branded<T, B extends string> = T & { readonly [identityBrand]: B };

export type WorldId = Branded<string, 'WorldId'>;
export type AgentId = Branded<string, 'AgentId'>;
export type TaskId = Branded<string, 'TaskId'>;
export type CommandId = Branded<string, 'CommandId'>;
export type RunId = Branded<string, 'RunId'>;
/** External watcher session id (for example a Claude Code UUID); never an AgentId. */
export type ObservedSessionId = Branded<string, 'ObservedSessionId'>;

const ID_PATTERNS = {
  world: /^world-[a-z0-9][a-z0-9-]{1,47}$/,
  agent: /^agent-[a-z0-9][a-z0-9-]{1,47}$/,
  task: /^task-[a-z0-9][a-z0-9-]{1,47}$/,
  command: /^cmd-[a-z0-9][a-z0-9-]{1,63}$/,
  run: /^run-[a-z0-9][a-z0-9-]{1,47}$/,
} as const;

export function isWorldId(value: unknown): value is WorldId {
  return typeof value === 'string' && ID_PATTERNS.world.test(value);
}
export function isAgentId(value: unknown): value is AgentId {
  return typeof value === 'string' && ID_PATTERNS.agent.test(value);
}
export function isTaskId(value: unknown): value is TaskId {
  return typeof value === 'string' && ID_PATTERNS.task.test(value);
}
export function isCommandId(value: unknown): value is CommandId {
  return typeof value === 'string' && ID_PATTERNS.command.test(value);
}
export function isRunId(value: unknown): value is RunId {
  return typeof value === 'string' && ID_PATTERNS.run.test(value);
}

function asId<T>(value: unknown, check: (v: unknown) => v is T, name: string): T {
  if (!check(value)) throw new Error(`Invalid ${name}: ${typeof value === 'string' ? value : String(value)}`);
  return value;
}

export const asWorldId = (value: unknown): WorldId => asId(value, isWorldId, 'world id');
export const asAgentId = (value: unknown): AgentId => asId(value, isAgentId, 'agent id');
export const asTaskId = (value: unknown): TaskId => asId(value, isTaskId, 'task id');
export const asCommandId = (value: unknown): CommandId => asId(value, isCommandId, 'command id');
export const asRunId = (value: unknown): RunId => asId(value, isRunId, 'run id');

/** Observed session ids are external and unstructured, so only length is bounded. */
export function asObservedSessionId(value: string): ObservedSessionId {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) {
    throw new Error('Invalid observed session id');
  }
  return value as ObservedSessionId;
}
