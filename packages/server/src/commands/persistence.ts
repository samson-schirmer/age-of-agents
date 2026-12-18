import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CommandId, CommandKind, CommandReceipt, TaskSnapshot, WorldId } from '@agent-citadel/shared';

/** Persisted record of one accepted or business-rejected command (idempotency ledger). */
export interface PersistedCommand {
  commandId: CommandId;
  commandKind: CommandKind;
  fingerprint: string;
  receipt: CommandReceipt;
  storedAt: number;
}

export type PersistenceEntry =
  | {
      kind: 'command';
      command: PersistedCommand;
      /** Task snapshot and counters produced by an accepted command, journaled in the same record. */
      task?: TaskSnapshot;
      revision?: number;
      seq?: number;
    }
  | { kind: 'task'; task: TaskSnapshot }
  | { kind: 'state'; revision: number; seq: number };

export interface LoadedCommandState {
  commands: PersistedCommand[];
  tasks: TaskSnapshot[];
  revision: number;
  seq: number;
}

/**
 * Persistence boundary for the command core. The in-memory implementation is
 * the default; file journaling is opt-in per server instance. Durable entries
 * let a restarted gateway suppress duplicate commands and reconcile runs that
 * were interrupted before they finished.
 */
export interface CommandPersistence {
  load(worldId: WorldId): LoadedCommandState;
  append(worldId: WorldId, entry: PersistenceEntry): void;
}

const EMPTY_STATE = (): LoadedCommandState => ({ commands: [], tasks: [], revision: 0, seq: 0 });

export class InMemoryCommandPersistence implements CommandPersistence {
  private readonly worlds = new Map<WorldId, { commands: Map<CommandId, PersistedCommand>; tasks: Map<string, TaskSnapshot>; revision: number; seq: number }>();

  load(worldId: WorldId): LoadedCommandState {
    const world = this.worlds.get(worldId);
    if (!world) return EMPTY_STATE();
    return {
      commands: [...world.commands.values()],
      tasks: [...world.tasks.values()],
      revision: world.revision,
      seq: world.seq,
    };
  }

  append(worldId: WorldId, entry: PersistenceEntry): void {
    let world = this.worlds.get(worldId);
    if (!world) {
      world = { commands: new Map(), tasks: new Map(), revision: 0, seq: 0 };
      this.worlds.set(worldId, world);
    }
    if (entry.kind === 'command') {
      world.commands.set(entry.command.commandId, entry.command);
      if (entry.task) world.tasks.set(entry.task.taskId, entry.task);
      if (entry.revision !== undefined) world.revision = Math.max(world.revision, entry.revision);
      if (entry.seq !== undefined) world.seq = Math.max(world.seq, entry.seq);
    } else if (entry.kind === 'task') world.tasks.set(entry.task.taskId, entry.task);
    else {
      world.revision = Math.max(world.revision, entry.revision);
      world.seq = Math.max(world.seq, entry.seq);
    }
  }
}

type JournalLine = ({ worldId: WorldId } & PersistenceEntry);

/**
 * Append-only JSONL journal. A malformed trailing line (for example from an
 * interrupted write) is skipped instead of preventing startup; unknown worlds
 * and unrelated entries are ignored on load.
 */
export class FileCommandPersistence implements CommandPersistence {
  private readonly inMemory = new InMemoryCommandPersistence();
  private loaded = false;

  constructor(private readonly path: string) {}

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    let raw: string;
    try {
      raw = readFileSync(this.path, 'utf8');
    } catch {
      return;
    }
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (typeof parsed !== 'object' || parsed === null) continue;
      const entry = parsed as Partial<JournalLine>;
      if (typeof entry.worldId !== 'string' || typeof entry.kind !== 'string') continue;
      this.inMemory.append(entry.worldId as WorldId, entry as PersistenceEntry);
    }
  }

  load(worldId: WorldId): LoadedCommandState {
    this.ensureLoaded();
    return this.inMemory.load(worldId);
  }

  append(worldId: WorldId, entry: PersistenceEntry): void {
    this.ensureLoaded();
    this.inMemory.append(worldId, entry);
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, `${JSON.stringify({ worldId, ...entry })}\n`, { encoding: 'utf8', mode: 0o600 });
  }
}
