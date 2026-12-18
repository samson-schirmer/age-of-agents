import type { CommandKind, CommandRejectionCode, ExecutionMode, TaskState } from '@agent-citadel/shared';

/** Structured telemetry hooks emitted by the command gateway. */
export type CommandTelemetryEvent =
  | {
      name: 'command.invalid';
      at: number;
      errorCount: number;
    }
  | {
      name: 'command.received';
      at: number;
      commandId: string;
      commandKind: CommandKind;
    }
  | {
      name: 'command.accepted';
      at: number;
      commandId: string;
      commandKind: CommandKind;
      taskId?: string;
      runId?: string;
      queueDepth: number;
      running: number;
    }
  | {
      name: 'command.duplicate';
      at: number;
      commandId: string;
      commandKind: CommandKind;
      taskId?: string;
      runId?: string;
    }
  | {
      name: 'command.rejected';
      at: number;
      commandId: string;
      commandKind: CommandKind;
      code: CommandRejectionCode | 'invalid-command';
      reason?: string;
      providerId?: string;
      execution?: ExecutionMode;
    }
  | {
      name: 'capability.gated';
      at: number;
      commandId: string;
      commandKind: CommandKind;
      providerId: string;
      execution: ExecutionMode;
      reason: string;
    }
  | {
      name: 'task.transition';
      at: number;
      taskId: string;
      runId: string;
      agentId: string;
      providerId: string;
      execution: ExecutionMode;
      from: TaskState | null;
      to: TaskState;
      queueDepth: number;
      running: number;
    }
  | {
      name: 'agent.registered';
      at: number;
      agentId: string;
      providerId: string;
      execution: ExecutionMode;
    }
  | {
      name: 'resync.served';
      at: number;
      mode: 'snapshot' | 'delta';
      fromRevision?: number;
      toRevision: number;
      eventCount: number;
      reason: string;
    };

export interface TelemetrySink {
  emit(event: CommandTelemetryEvent): void;
}

/** Bounded in-memory sink used by default and exposed through `/command/status`. */
export class MemoryTelemetrySink implements TelemetrySink {
  private readonly events: CommandTelemetryEvent[] = [];
  private readonly counters: Record<string, number> = {};

  constructor(private readonly limit = 500) {}

  emit(event: CommandTelemetryEvent): void {
    this.events.push(event);
    if (this.events.length > this.limit) this.events.shift();
    this.counters[event.name] = (this.counters[event.name] ?? 0) + 1;
  }

  recent(): CommandTelemetryEvent[] {
    return [...this.events];
  }

  counts(): Record<string, number> {
    return { ...this.counters };
  }
}

export class CompositeTelemetrySink implements TelemetrySink {
  constructor(private readonly sinks: TelemetrySink[]) {}

  emit(event: CommandTelemetryEvent): void {
    for (const sink of this.sinks) {
      try {
        sink.emit(event);
      } catch {
        /* a telemetry hook must never break command processing */
      }
    }
  }
}
