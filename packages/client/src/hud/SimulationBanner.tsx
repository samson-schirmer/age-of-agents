import { useWorld } from '../store';

/** Visible marker that the live data comes from the seeded demo simulator. */
export function SimulationBanner() {
  const simulation = useWorld((s) => s.simulation);
  if (!simulation) return null;
  const { scenario, agents, seed, faults } = simulation;
  return (
    <div
      className="hud-panel sim-banner px"
      role="status"
      data-testid="simulation-banner"
      title="Simulated provider data — no live agents, credentials or paid calls"
    >
      <span aria-hidden>⚗</span> SIMULATED · {scenario} · {agents} agents · seed {seed}
      {faults.length > 0 ? ` · faults: ${faults.join(', ')}` : ''}
    </div>
  );
}
