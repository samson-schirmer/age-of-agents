# Constraint register (Theory of Constraints)

Optimize system throughput rather than local utilization. Apply the five focusing steps continuously:
identify the actual constraint; exploit existing capacity; subordinate other work to it; elevate it only
where justified; repeat as the constraint changes. Use Drum-Buffer-Rope for released work and Little's Law
(L = λW) for stable systems with consistent boundaries and units. Estimate capacity separately from
measured throughput. This register is updated when the bottleneck changes.

| # | Potential constraint | Evidence so far | Intervention | Expected benefit | Observed result |
| --- | --- | --- | --- | --- | --- |
| C1 | Reliable command execution (initial hypothesis) | No command queue or task state machine exists upstream at a6f2231; demo uses wall-clock timers; no provider control slice verified. | Build deterministic simulator and evaluation harness (0B), then typed server-authoritative command core (1) and playable demo slice (2) before any real execution. | Measure throughput, duplicate dispatch, reconnect and recovery; make command execution reliable and bounded. | Not yet measured. |
| C2 | Rendering / event overload | Baseline headless Chrome demo (2 sessions): ~15-17 FPS, p95 frame ~117-133 ms across two captures, 401-435/480 over 16.7 ms; JS heap ~19-29 MB. Method is headless scheduling/rendering, not GPU display; population beyond 2 sessions unmeasured. | Phase 0B benchmark harness at 20/100/500 agents; profile frame time, main-thread work, event lag and memory; batch/cull/coalesce only measured hot paths. | Establish real 60 FPS / 16.7 ms p95 gates on this Mac mini. | Not yet measured. |
| C3 | Human approvals and context gaps | Upstream has pending-question and permission flows; no approval queue metrics or RTS context distribution yet. | Measure blocked time and interventions in later playable/real slices; prioritize approval visibility. | Reduce human management time per validated task. | Not yet measured. |
| C4 | Asset production | Existing PixelLab baseline: 126 files, 1.7 MB, two themes. Creative MCP pipeline unevaluated. | Phase 0C no-cost MCP evaluation and one concept-to-game-ready asset or documented blocker. | Repeatable original-art pipeline with measured iteration time and quality. | Not yet measured. |
| C5 | Engineering integration | Single-workspace baseline with 91 test files passing; no E2E/visual/perf suites; baseline has known defects (server tsc TS7006, 30 npm audit findings). | Add harnesses and regression gates in 0B; keep contracts in shared; focused ownership; repair baseline defects selectively. | Catch regressions early; reduce rework and integration delay. | Not yet measured. |

## Baseline observations relevant to constraints

- Deterministic test suite is fast (server 1.8 s, client 1.1 s) and green; missing E2E/visual/perf layers
  are a measurement gap rather than a runtime bottleneck.
- Demo startup is fast (~0.6 s to both server and client ready under Vite dev with warm caches/installed
  dependencies).
- Dependency audit reports 30 vulnerabilities in transitive dependencies; review before any publishing.
