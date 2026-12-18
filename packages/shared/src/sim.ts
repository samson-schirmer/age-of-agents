/** Protocol for the seeded demo provider simulator (Phase 0B evaluation harness). */

/** Stamped by the server on every GameEvent produced by the simulator. */
export interface SimEventMeta {
  /** Monotonic delivery sequence over emitted GameEvents on one server run. */
  seq: number;
  /** Logical simulator time of the source trace step in milliseconds. */
  logicalTimeMs: number;
  /** Wall-clock emission time in ms since epoch, for event-lag measurement. */
  emittedAt: number;
}

/** Public description of the running simulation, served by `/health` and `/sim/status`. */
export interface SimulationInfo {
  scenario: string;
  seed: number;
  agents: number;
  loopMs: number;
  iteration: number;
  /** Highest delivery sequence emitted so far. */
  seq: number;
  logicalTimeMs: number;
  paused: boolean;
  faults: string[];
}

export interface SimUsage {
  inputTokens: number;
  outputTokens: number;
  contextTokens: number;
  eventsEmitted: number;
  gameEventsEmitted: number;
}

export interface SimStatus extends SimulationInfo {
  traceDigest: string;
  traceEvents: number;
  usage: SimUsage;
  taskOutcomes: { succeeded: number; failed: number; cancelled: number };
}

export interface HealthResponse {
  ok: boolean;
  demo: boolean;
  simulation?: SimulationInfo;
}
