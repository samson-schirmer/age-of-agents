import {
  COMMAND_SCHEMA_VERSION,
  type AgentIdentity,
  type CommandDeltaEvent,
  type CommandStateSnapshot,
  type ProviderDescriptor,
  type QueueState,
  type ResyncDeltaEvent,
  type ResyncSnapshotEvent,
  type TaskSnapshot,
  type WorldId,
} from '@agent-citadel/shared';
import type { CommandTelemetryEvent } from './telemetry.js';
import { cloneDeltaEvent, cloneTask } from './gateway-helpers.js';

export interface StateViewInput {
  worldId: WorldId;
  revision: number;
  seq: number;
  tasks: Iterable<TaskSnapshot>;
  agents: AgentIdentity[];
  providers: ProviderDescriptor[];
  queue: QueueState;
}

export function createCommandState(input: StateViewInput): CommandStateSnapshot {
  const tasks = [...input.tasks]
    .sort((a, b) => a.createdAt - b.createdAt || a.taskId.localeCompare(b.taskId))
    .map(cloneTask);
  return {
    v: COMMAND_SCHEMA_VERSION,
    worldId: input.worldId,
    revision: input.revision,
    seq: input.seq,
    tasks,
    agents: input.agents.map((agent) => ({ ...agent })),
    providers: input.providers,
    queue: input.queue,
  };
}

export interface ResyncViewInput {
  worldId: WorldId;
  revision: number;
  seq: number;
  at: number;
  deltaHistory: readonly CommandDeltaEvent[];
  state: () => CommandStateSnapshot;
  sinceRevision?: number;
  requestedWorldId?: WorldId;
  reason: 'connect' | 'request';
}

export type ResyncServedTelemetry = Extract<CommandTelemetryEvent, { name: 'resync.served' }>;

export interface ResyncViewResult {
  event: ResyncDeltaEvent | ResyncSnapshotEvent;
  telemetry: ResyncServedTelemetry;
}

/** Serves a continuous delta when retained history covers `sinceRevision`, otherwise a full snapshot. */
export function buildResyncResponse(input: ResyncViewInput): ResyncViewResult {
  const { worldId, revision, seq, at, deltaHistory, sinceRevision, requestedWorldId, reason } = input;
  const worldMatches = requestedWorldId === undefined || requestedWorldId === worldId;
  if (worldMatches && sinceRevision !== undefined) {
    const oldest = deltaHistory[0]?.revision;
    const validSince = Number.isInteger(sinceRevision) && sinceRevision >= 0;
    const continuous =
      validSince &&
      sinceRevision <= revision &&
      (oldest === undefined ? sinceRevision === revision : sinceRevision >= oldest - 1);
    if (continuous) {
      const missed = deltaHistory.filter((event) => event.revision > sinceRevision).map(cloneDeltaEvent);
      const event: ResyncDeltaEvent = {
        v: COMMAND_SCHEMA_VERSION,
        kind: 'resync-delta',
        seq,
        revision,
        at,
        worldId,
        fromRevision: sinceRevision,
        events: missed,
      };
      return {
        event,
        telemetry: {
          name: 'resync.served',
          at,
          mode: 'delta',
          fromRevision: sinceRevision,
          toRevision: revision,
          eventCount: missed.length,
          reason: 'continuous-history',
        },
      };
    }
  }
  const snapshot: ResyncSnapshotEvent = {
    v: COMMAND_SCHEMA_VERSION,
    kind: 'resync-snapshot',
    seq,
    revision,
    at,
    worldId,
    reason: sinceRevision !== undefined ? 'history-gap' : reason,
    state: input.state(),
  };
  return {
    event: snapshot,
    telemetry: {
      name: 'resync.served',
      at,
      mode: 'snapshot',
      ...(sinceRevision !== undefined ? { fromRevision: sinceRevision } : {}),
      toRevision: revision,
      eventCount: 0,
      reason: snapshot.reason,
    },
  };
}
