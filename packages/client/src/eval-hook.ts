import { getClientSimMetrics, resetSimMetrics, type ClientSimMetrics } from './sim-metrics';
import { useWorld } from './store';
import { useSettings } from './settings';
import { getGameView } from './game/view';
import type { SimulationInfo } from '@agent-citadel/shared';

export interface EvalMetrics extends ClientSimMetrics {
  connected: boolean;
  simulation?: SimulationInfo;
  heroes: number;
  peons: number;
  missions: number;
  selectedSessionId?: string;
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
export interface EvalHook {
  metrics(): EvalMetrics;
  resetMetrics(): void;
  unitPositions(): UnitPosition[];
  renderScene(): void;
}

declare global {
  interface Window {
    __aoaEval?: EvalHook;
  }
}

export function installEvalHook(): void {
  if (typeof window === 'undefined') return;
  window.__aoaEval = {
    metrics: () => {
      const world = useWorld.getState();
      const view = getGameView();
      return {
        ...getClientSimMetrics(),
        connected: world.connected,
        simulation: world.simulation,
        heroes: Object.keys(world.heroes).length,
        peons: Object.keys(world.peons).length,
        missions: Object.keys(world.missions).length,
        selectedSessionId: world.selectedSessionId,
        selectedTitle: world.selectedSessionId ? world.heroes[world.selectedSessionId]?.title : undefined,
        selectedState: world.selectedSessionId ? world.heroes[world.selectedSessionId]?.state : undefined,
        selectedBuildingId: world.selectedBuildingId,
        themeId: useSettings.getState().themeId,
        sceneReady: view?.isReady() ?? false,
        cameraZoom: view?.cameraZoom() ?? 0,
      };
    },
    resetMetrics: () => resetSimMetrics(),
    unitPositions: () => getGameView()?.unitScreenPositions() ?? [],
    renderScene: () => getGameView()?.renderFrozen(),
  };
}
