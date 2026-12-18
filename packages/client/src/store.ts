import { create } from 'zustand';
import type {
  GameEvent,
  HeroSnapshot,
  MissionSnapshot,
  PendingQuestion,
  PeonSnapshot,
  ProjectArsenal,
  SimulationInfo,
  TranscriptLine,
} from '@agent-citadel/shared';
import { deriveNotification, DEDUP_WINDOW, MAX_VISIBLE, type Notification } from './notifications';
import { gateSimEvent, recordApplied } from './sim-metrics';

interface WorldStore {
  connected: boolean;
  heroes: Record<string, HeroSnapshot>;
  peons: Record<string, PeonSnapshot>;
  missions: Record<string, MissionSnapshot>;
  /** Latest transcript lines per session (side-panel buffer). */
  transcripts: Record<string, TranscriptLine[]>;
  /** Ephemeral notifications (stack in the top-left corner). */
  notifications: Notification[];
  selectedSessionId?: string;
  /** All selected hero session ids (primary = selectedSessionId). */
  selectedSessionIds: string[];
  /** Control groups 1-9: ordered hero session ids assigned with Ctrl+digit. */
  controlGroups: Record<number, string[]>;
  selectedBuildingId?: string;
  /** Whether the camera should follow the selected hero (opt-in per agent; resets on selection change). */
  autofollow: boolean;
  /** Static Arsenal per projectDir (Source A). */
  arsenal: Record<string, ProjectArsenal>;
  /** Open agent questions awaiting a panel answer, keyed by question id. */
  pending: Record<string, PendingQuestion>;
  /**
   * Selected project (city). `undefined` = show all (overlay).
   * Affects the side panel: Architect Hall shows only the selected project,
   * and the map filters agents by projectDir.
   */
  selectedProjectDir?: string;
  /** Id of the AskUserQuestion shown as a centered modal (undefined = closed). */
  openQuestionId?: string;
  /** Session ids the app launched via the SDK (drive the reply/stop footer). */
  sdkSessionIds: Record<string, true>;
  /** Demo simulator description from `/health`; present only in simulated demo mode. */
  simulation?: SimulationInfo;
  setConnected(connected: boolean): void;
  setSimulation(simulation?: SimulationInfo): void;
  select(sessionId?: string): void;
  toggleSelect(sessionId: string): void;
  setSelection(ids: string[], primary?: string): void;
  clearSelection(): void;
  assignControlGroup(group: number, ids?: string[]): void;
  recallControlGroup(group: number): void;
  selectBuilding(buildingId?: string): void;
  setAutofollow(on: boolean): void;
  dismissNotification(id: string): void;
  selectProject(projectDir?: string): void;
  openQuestion(id?: string): void;
  markSdkSession(sessionId: string): void;
  apply(event: GameEvent): void;
}

const TRANSCRIPT_BUFFER = 200;
const EMPTY_IDS: string[] = [];

function dedupeExisting(ids: string[], heroes: Record<string, HeroSnapshot>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id) || !heroes[id]) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function pruneGroups(
  groups: Record<number, string[]>,
  heroes: Record<string, HeroSnapshot>,
): Record<number, string[]> {
  const next: Record<number, string[]> = {};
  for (const [key, ids] of Object.entries(groups)) {
    const live = dedupeExisting(ids, heroes);
    if (live.length > 0) next[Number(key)] = live;
  }
  return next;
}

/** Inserts a notification with deduping (sessionId+reason within the per-kind window) and stack limit. */
function addNotif(list: Notification[], n: Notification | null, now: number): Notification[] {
  if (!n) return list;
  const dup = list.some(
    (e) => e.sessionId === n.sessionId && e.reason === n.reason && now - e.createdAt < DEDUP_WINDOW[n.kind],
  );
  if (dup) return list;
  return [...list, n].slice(-MAX_VISIBLE);
}

export const useWorld = create<WorldStore>((set) => ({
  connected: false,
  heroes: {},
  peons: {},
  missions: {},
  transcripts: {},
  notifications: [],
  selectedSessionIds: [],
  controlGroups: {},
  autofollow: false,
  arsenal: {},
  pending: {},
  sdkSessionIds: {},
  setConnected: (connected) => set({ connected }),
  setSimulation: (simulation) => set({ simulation }),
  // Unit and building selection are mutually exclusive (one right-side panel).
  // Reset autofollow only when the target CHANGES (opt-in per agent): clicking
  // the already followed unit does not break follow, switching to another does.
  select: (sessionId) =>
    set((s) => ({
      selectedSessionId: sessionId,
      selectedSessionIds: sessionId ? [sessionId] : EMPTY_IDS,
      selectedBuildingId: undefined,
      autofollow: sessionId === s.selectedSessionId ? s.autofollow : false,
    })),
  toggleSelect: (sessionId) =>
    set((s) => {
      if (!s.heroes[sessionId]) return s;
      const current = s.selectedSessionIds.filter((id) => s.heroes[id]);
      if (current.includes(sessionId)) {
        const next = current.filter((id) => id !== sessionId);
        const primary = next[next.length - 1];
        return {
          selectedSessionIds: next.length > 0 ? next : EMPTY_IDS,
          selectedSessionId: primary,
          selectedBuildingId: undefined,
          autofollow: primary === s.selectedSessionId ? s.autofollow : false,
        };
      }
      return {
        selectedSessionIds: [...current, sessionId],
        selectedSessionId: sessionId,
        selectedBuildingId: undefined,
        autofollow: false,
      };
    }),
  setSelection: (ids, primary) =>
    set((s) => {
      const next = dedupeExisting(ids, s.heroes);
      const nextPrimary = primary && next.includes(primary) ? primary : next[0];
      const sameSingle = next.length === 1 && next[0] === s.selectedSessionId;
      return {
        selectedSessionIds: next.length > 0 ? next : EMPTY_IDS,
        selectedSessionId: nextPrimary,
        selectedBuildingId: undefined,
        autofollow: sameSingle ? s.autofollow : false,
      };
    }),
  clearSelection: () =>
    set({ selectedSessionIds: EMPTY_IDS, selectedSessionId: undefined, selectedBuildingId: undefined, autofollow: false }),
  assignControlGroup: (group, ids) =>
    set((s) => {
      if (!Number.isInteger(group) || group < 1 || group > 9) return s;
      const members = dedupeExisting(ids ?? s.selectedSessionIds, s.heroes);
      if (members.length === 0) return s;
      return { controlGroups: { ...s.controlGroups, [group]: members } };
    }),
  recallControlGroup: (group) =>
    set((s) => {
      const members = dedupeExisting(s.controlGroups[group] ?? [], s.heroes);
      if (members.length === 0) return s;
      return {
        selectedSessionIds: members,
        selectedSessionId: members[0],
        selectedBuildingId: undefined,
        autofollow: false,
      };
    }),
  selectBuilding: (selectedBuildingId) =>
    set({
      selectedBuildingId,
      selectedSessionId: undefined,
      selectedSessionIds: EMPTY_IDS,
      autofollow: false,
    }),
  setAutofollow: (autofollow) => set({ autofollow }),
  dismissNotification: (id) =>
    set((state) => ({ notifications: state.notifications.filter((n) => n.id !== id) })),
  selectProject: (selectedProjectDir) => set({ selectedProjectDir }),
  openQuestion: (openQuestionId) => set({ openQuestionId }),
  markSdkSession: (sessionId) => set((s) => ({ sdkSessionIds: { ...s.sdkSessionIds, [sessionId]: true } })),
  apply: (event) => {
    if (!gateSimEvent(event).apply) return;
    set((state) => {
      switch (event.type) {
        case 'snapshot': {
          const heroes = Object.fromEntries(event.heroes.map((h) => [h.sessionId, h]));
          const selected = dedupeExisting(state.selectedSessionIds, heroes);
          const primary = state.selectedSessionId && selected.includes(state.selectedSessionId)
            ? state.selectedSessionId
            : selected[selected.length - 1];
          return {
            heroes,
            peons: Object.fromEntries(event.peons.map((p) => [p.agentId, p])),
            missions: Object.fromEntries(event.missions.map((m) => [m.id, m])),
            transcripts: Object.fromEntries(
              (event.transcripts ?? []).reduce((acc, line) => {
                const lines = acc.get(line.sessionId) ?? [];
                lines.push(line);
                acc.set(line.sessionId, lines.slice(-TRANSCRIPT_BUFFER));
                return acc;
              }, new Map<string, TranscriptLine[]>()),
            ),
            arsenal: Object.fromEntries((event.arsenals ?? []).map((a) => [a.projectDir, a])),
            pending: {},
            openQuestionId: undefined,
            selectedSessionIds: selected.length > 0 ? selected : EMPTY_IDS,
            selectedSessionId: primary,
            controlGroups: pruneGroups(state.controlGroups, heroes),
            autofollow: primary === state.selectedSessionId ? state.autofollow : false,
          };
        }
        case 'hero-spawned':
        case 'hero-updated': {
          const prev = state.heroes[event.hero.sessionId];
          const now = Date.now();
          return {
            heroes: { ...state.heroes, [event.hero.sessionId]: event.hero },
            notifications: addNotif(state.notifications, deriveNotification(prev, event, now), now),
          };
        }
        case 'hero-removed': {
          const heroes = { ...state.heroes };
          delete heroes[event.sessionId];
          const pending = Object.fromEntries(
            Object.entries(state.pending).filter(([, q]) => q.sessionId !== event.sessionId),
          );
          const selected = state.selectedSessionIds.filter(
            (id, index, arr) => id !== event.sessionId && arr.indexOf(id) === index,
          );
          const groups: Record<number, string[]> = {};
          for (const [key, ids] of Object.entries(state.controlGroups)) {
            const live = ids.filter((id) => id !== event.sessionId);
            if (live.length > 0) groups[Number(key)] = live;
          }
          const primaryRemoved = state.selectedSessionId === event.sessionId;
          const primary = primaryRemoved
            ? selected[selected.length - 1]
            : state.selectedSessionId && selected.includes(state.selectedSessionId)
              ? state.selectedSessionId
              : selected[selected.length - 1];
          return {
            heroes,
            pending,
            selectedSessionIds: selected.length > 0 ? selected : EMPTY_IDS,
            selectedSessionId: selected.length > 0 ? primary : undefined,
            controlGroups: groups,
            autofollow: primary === state.selectedSessionId ? state.autofollow : false,
          };
        }
        case 'peon-spawned':
        case 'peon-updated':
          return { peons: { ...state.peons, [event.peon.agentId]: event.peon } };
        case 'peon-completed': {
          const peons = { ...state.peons };
          delete peons[event.agentId];
          return { peons };
        }
        case 'mission-started':
        case 'mission-completed': {
          const now = Date.now();
          return {
            missions: { ...state.missions, [event.mission.id]: event.mission },
            notifications: addNotif(state.notifications, deriveNotification(undefined, event, now), now),
          };
        }
        case 'transcript-line': {
          const lines = state.transcripts[event.line.sessionId] ?? [];
          return {
            transcripts: {
              ...state.transcripts,
              [event.line.sessionId]: [...lines, event.line].slice(-TRANSCRIPT_BUFFER),
            },
          };
        }
        case 'arsenal-updated': {
          return { arsenal: { ...state.arsenal, [event.arsenal.projectDir]: event.arsenal } };
        }
        case 'pending-question':
          return { pending: { ...state.pending, [event.question.id]: event.question } };
        case 'pending-question-resolved': {
          const pending = { ...state.pending };
          delete pending[event.id];
          return { pending, openQuestionId: state.openQuestionId === event.id ? undefined : state.openQuestionId };
        }
        case 'sdk-session-started':
          return { sdkSessionIds: { ...state.sdkSessionIds, [event.sessionId]: true } };
        default:
          return state;
      }
    });
    recordApplied(event);
  },
}));

// Dev-only handle for debugging the live world from the console (for example
// injecting a snapshot or inspecting heroes/peons). Excluded from production builds.
if ((import.meta as { env?: { DEV?: boolean } }).env?.DEV) {
  (globalThis as Record<string, unknown>).__world = useWorld;
}
