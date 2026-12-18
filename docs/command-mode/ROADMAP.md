# Roadmap and acceptance gates

Phases follow the handoff. Work starts only at the phase its prerequisites allow; approval gates are named
explicitly and are never assumed.

| Phase | Depends on | Work and exit criteria | Status at baseline |
| --- | --- | --- | --- |
| 0A Foundation | none | Verify repository, remotes, exact baseline SHA, manifests, instructions, licenses/assets, tests and capabilities. Install dependencies, run demo on both themes, build/typecheck/test, capture baseline visuals and performance, document reproducible setup and existing defects. | Complete (see `EVALUATION.md`, `PROJECT_STATE.md`). |
| 0B Evaluation | 0A | Seeded deterministic provider simulator (5/20/100/500 agents; idle, busy, tool calls, subagents, success, failure, delays, cancellation, approvals, reconnects, resource accounting, event bursts, duplicate/out-of-order delivery, ambiguous acks); replay and fault injection without credentials or paid calls; unit/property, contract, Playwright E2E, visual regression, performance/load harnesses; baseline results and regression gates. | Complete (see `EVALUATION.md`, `PROJECT_STATE.md`, `baselines/`). |
| 0C Engine & creative research | 0A | Isolated bake-off of PixiJS vs one web 3D candidate (Babylon.js or Three.js) and Unity 6 when available without purchase, on a common five-building / 20-agent scene scaling to 100 and 500; MCP evaluation of Blender, Unity, FLORA, Higgsfield; one representative concept-to-game-ready asset via a no-cost pipeline or documented blocker; scorecard, recommendation, cost/security/licensing review and migration approval gate. | Parallel after 0A; not started. No product change. |
| 1 Command architecture | 0B harness | Incremental domain identities, capability descriptors, typed command/event gateway, simulator, state transitions, telemetry and persistence boundaries. Preserve observation mode. Contract tests pass. | Complete locally (2026-12-18); pending independent review (see `EVALUATION.md`, `PROJECT_STATE.md`). |
| 2 Playable RTS interactions | 1 | Selection, shift-click, drag-box, control groups, camera interaction, contextual command panel, agent summaries, demo task queue with visible execution states. Tested on original themes; no paid execution. Closes MVP-01–08. | Complete locally (2026-12-18); pending independent review (see `EVALUATION.md`, `PROJECT_STATE.md`). |
| 3 Real execution | 2 and approval for metered tests | Reuse verified Claude Code control where possible; launch managed agent in approved workspace, assign real task, validate, acknowledge, execute asynchronously, stream status, handle approvals, cancel if supported, validate result. Then Codex, Grok Build, Grok Bot and other adapters. | Blocked on approval. |
| 4 Visual vertical slice | Engine/art direction approval | One polished original mythological settlement: buildings, characters, terrain, lighting, animation, clear UI, stable performance against Retold benchmark. | Blocked on art direction approval. |
| 5 Civilization management | Reliable command loop | Persistent squads, roles, shared objectives, dependency-aware tasks, budget/concurrency allocation, resource economy, skills, functional buildings. | Planned. |
| 6 Campaigns and scale | Measured need | Task graphs, approvals, recovery policies, validated deliverables, persistent worlds, expanded integrations, potential multi-user support. Remove actual throughput constraints. | Planned. |

## Approval gates

- Engine migration: requires the 0C scorecard and explicit product-owner approval.
- Metered agent runs / paid API calls: explicit approval per the security boundary in `AGENTS.md`.
- Creative credits and final art direction: explicit approval; no-cost work only until approved.
- Remote publication, upstream PRs/issues or maintainer contact, new remote resources: explicit approval.
