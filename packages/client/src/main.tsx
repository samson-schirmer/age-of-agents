import { createRoot } from 'react-dom/client';
import type { HealthResponse } from '@agent-citadel/shared';
import { App } from './App';
import { connectWorld } from './ws';
import { useMapping } from './mapping-store';
import { useModels } from './model-store';
import { useWorld } from './store';
import { installEvalHook } from './eval-hook';
import { installGlobalShortcuts } from './shortcuts';

installEvalHook();
installGlobalShortcuts();
connectWorld();
// Fetch saved configs from the local server (source of truth).
void useMapping.getState().hydrate();
void useModels.getState().hydrate();
void fetch('/health')
  .then((r) => (r.ok ? (r.json() as Promise<HealthResponse>) : undefined))
  .then((health) => {
    if (health?.simulation) useWorld.getState().setSimulation(health.simulation);
  })
  .catch(() => {});

createRoot(document.getElementById('root')!).render(<App />);
