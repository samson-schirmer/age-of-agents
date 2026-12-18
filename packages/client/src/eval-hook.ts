import { getClientSimMetrics, resetSimMetrics, type ClientSimMetrics } from './sim-metrics';
import { primarySessionId, useWorld } from './store';
import { useSettings } from './settings';
import { getGameView } from './game/view';
import type { AgentIdentity, CommandId, CommandKind, CommandStateSnapshot, ProviderDescriptor, SimulationInfo, TaskId, TaskSnapshot } from '@agent-citadel/shared';
import { submissionAgentId, submissionPrompt, submissionTaskId, useCommand } from './command-store';
import type { CommandErrorRecord, SubmissionRecord } from './command-store';
import { forceReconnect } from './ws';

export interface EvalMetrics extends ClientSimMetrics {
  connected: boolean;
  simulation?: SimulationInfo;
  heroes: number;
  peons: number;
  missions: number;
  selectedSessionId?: string;
  selectedCount: number;
  selectedTitle?: string;
  selectedState?: string;
  selectedBuildingId?: string;
  themeId: string;
  sceneReady: boolean;
  cameraZoom: number;
}

export interface UnitPosition {
  id: string;
  x: number;
  y: number;
  isPeon: boolean;
}

/** Read-only diagnostics used by the E2E and benchmark harnesses. */
export interface SelectionDiagnostics {
  selectedSessionIds: string[];
  selectedSessionId?: string;
  selectionRingIds: string[];
  controlGroups: Record<string, string[]>;
}

export interface SubmissionDiagnostic extends SubmissionRecord {
  transportPending: boolean;
  commandId: CommandId;
  kind: CommandKind;
  prompt?: string;
  agentId?: string;
  taskId?: TaskId;
  issuedAt: string;
}

export interface CommandDiagnostics {
  connected: boolean;
  worldId?: string;
  revision: number;
  seq: number;
  agents: AgentIdentity[];
  providers: ProviderDescriptor[];
  tasks: TaskSnapshot[];
  submissions: SubmissionDiagnostic[];
  errors: CommandErrorRecord[];
  queue?: CommandStateSnapshot['queue'];
}

export interface WorldDiagnostics {
  heroes: { sessionId: string; title: string; state: string; currentTool?: string; toolDetail?: string; input: number; output: number }[];
  peons: { agentId: string; parentSessionId: string; state: string }[];
}

export interface EvalHook {
  metrics(): EvalMetrics;
  resetMetrics(): void;
  unitPositions(): UnitPosition[];
  renderScene(): void;
  selection(): SelectionDiagnostics;
  commands(): CommandDiagnostics;
  worldSummary(): WorldDiagnostics;
  reconnect(): boolean;
}

declare global {
  interface Window {
    __aoaEval?: EvalHook;
  }
}

/** The diagnostics hook is opt-in through the URL so normal app sessions never expose prompt text. */
export function evalHookEnabled(search: string): boolean {
  const param = new URLSearchParams(search).get('eval');
  return param === '1' || param === 'frozen';
}

export function installEvalHook(): void {
  if (typeof window === 'undefined' || !evalHookEnabled(window.location.search)) return;
  window.__aoaEval = {
    metrics: () => {
      const world = useWorld.getState();
      const view = getGameView();
      const selected = primarySessionId(world);
      return {
        ...getClientSimMetrics(),
        connected: world.connected,
        simulation: world.simulation,
        heroes: Object.keys(world.heroes).length,
        peons: Object.keys(world.peons).length,
        missions: Object.keys(world.missions).length,
        selectedSessionId: selected,
        selectedCount: world.selectedSessionIds.length,
        selectedTitle: selected ? world.heroes[selected]?.title : undefined,
        selectedState: selected ? world.heroes[selected]?.state : undefined,
        selectedBuildingId: world.selectedBuildingId,
        themeId: useSettings.getState().themeId,
        sceneReady: view?.isReady() ?? false,
        cameraZoom: view?.cameraZoom() ?? 0,
      };
    },
    resetMetrics: () => resetSimMetrics(),
    unitPositions: () => getGameView()?.unitScreenPositions() ?? [],
    renderScene: () => getGameView()?.renderFrozen(),
    selection: () => {
      const world = useWorld.getState();
      return {
        selectedSessionIds: [...world.selectedSessionIds],
        selectedSessionId: primarySessionId(world),
        selectionRingIds: getGameView()?.selectionRingIds() ?? [],
        controlGroups: world.controlGroups,
      };
    },
    commands: () => {
      const command = useCommand.getState();
      return {
        connected: command.connected,
        worldId: command.worldId,
        revision: command.revision,
        seq: command.seq,
        agents: Object.values(command.agents),
        providers: Object.values(command.providers),
        tasks: Object.values(command.tasks),
        submissions: Object.values(command.submissions).map((submission) => ({
          ...submission,
          transportPending: submission.status.kind === 'pending',
          commandId: submission.envelope.commandId,
          kind: submission.envelope.command.kind,
          prompt: submissionPrompt(submission),
          agentId: submissionAgentId(submission),
          taskId: submissionTaskId(submission),
          issuedAt: submission.envelope.issuedAt,
        })),
        errors: [...command.errors],
        queue: command.queue,
      };
    },
    worldSummary: () => {
      const world = useWorld.getState();
      return {
        heroes: Object.values(world.heroes).map((hero) => ({
          sessionId: hero.sessionId,
          title: hero.title,
          state: hero.state,
          currentTool: hero.currentTool,
          toolDetail: hero.toolDetail,
          input: hero.tokens.input,
          output: hero.tokens.output,
        })),
        peons: Object.values(world.peons).map((peon) => ({
          agentId: peon.agentId,
          parentSessionId: peon.parentSessionId,
          state: peon.state,
        })),
      };
    },
    reconnect: () => forceReconnect(),
  };
}
