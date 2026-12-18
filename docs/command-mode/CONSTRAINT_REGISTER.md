# Constraint register (Theory of Constraints)

Optimize system throughput rather than local utilization. Apply the five focusing steps continuously:
identify the actual constraint; exploit existing capacity; subordinate other work to it; elevate it only
where justified; repeat as the constraint changes. Use Drum-Buffer-Rope for released work and Little's Law
(L = λW) for stable systems with consistent boundaries and units. Estimate capacity separately from
measured throughput. This register is updated when the bottleneck changes.

| # | Potential constraint | Evidence so far | Intervention | Expected benefit | Observed result |
| --- | --- | --- | --- | --- | --- |
| C1 | Reliable command execution (initial hypothesis) | No command queue or task state machine exists upstream at a6f2231; 0B replaced demo wall-clock timers with a seeded logical-time simulator (deterministic digests, 15-case coverage, fault injection) and verified duplicate/out-of-order handling, resync and reconnect ≤5 s in E2E; no provider control slice verified yet. | Use the simulator as the contract oracle for the typed server-authoritative command core (1) and playable demo slice (2) before any real execution. | Measure throughput, duplicate dispatch, reconnect and recovery; make command execution reliable and bounded. | Deterministic trace and client gate proven in unit/E2E; real command queue still to be built in Phase 1. |
| C2 | Rendering / event overload | Phase 0B headless baseline: 12.6/13.6/10.6 avg FPS and 116.7/133.3/133.4 ms frame p95 at 20/100/500 agents; JS heap 28.7/52.2/91.4 MB; render lag p95 123/128/1371 ms; 500-agent backlog 4171 events at 1281 events/s; browser CPU up to 116%. Headless rAF, not GPU-composited display; 60 FPS target missed. | Profile hot paths in Phase 1/2 (unit reconcile and per-event React store updates at 500 agents); coalesce/batch only measured hot paths; add a real-display 60 FPS measurement. | Reach 60 FPS / 16.7 ms p95 at 20 agents and keep 500-agent event lag bounded. | Measured and regression-gated; 150 ms lag target met at 20/100, missed at 500; 60 FPS target still open. |
| C3 | Human approvals and context gaps | Upstream has pending-question and permission flows; no approval queue metrics or RTS context distribution yet. | Measure blocked time and interventions in later playable/real slices; prioritize approval visibility. | Reduce human management time per validated task. | Not yet measured. |
| C4 | Asset production | Existing PixelLab baseline: 126 files, 1.7 MB, two themes. Creative MCP pipeline unevaluated. | Phase 0C no-cost MCP evaluation and one concept-to-game-ready asset or documented blocker. | Repeatable original-art pipeline with measured iteration time and quality. | Not yet measured. |
| C5 | Engineering integration | Phase 0B added unit/property/contract tests, Playwright E2E (12 tests including simulated approval Deny), 4 visual baselines on both themes, benchmark runner and regression gate with recorded baseline; existing 91-file suite stayed green except one health contract test updated for the new simulation block; pre-existing server tsc TS7006 and 30 audit findings remain. | Keep contracts in shared; run the gate on every change; repair baseline defects selectively. | Catch regressions early; reduce rework and integration delay. | Gate verified PASS on a fresh run and FAIL on a crafted regression; server tsc defect still pre-existing and documented. |

## Baseline observations relevant to constraints

- Deterministic test suite stays fast and green; E2E and visual baselines (~25 s), and the benchmark
  gate (~31 s) now cover the missing layers from baseline.
- Demo startup is fast (~0.6 s to both server and client ready under Vite dev with warm caches/installed
  dependencies).
- Dependency audit reports 30 vulnerabilities in transitive dependencies; review before any publishing.
