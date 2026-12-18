# Project state

Last updated: 2026-12-18 (Phase 2 playable demo RTS interactions complete locally; pending independent Careful review).

## Summary

- Phase 0A (baseline fork and reproducible project): **complete and verified**.
- Phase 0B (seeded deterministic simulator and evaluation harness): **complete and verified locally** on
  branch `inf/deterministic-simulator-and-evaluation-harness-1a21` (local-only, not pushed).
- Phase 1 (typed command core): **complete locally** on branch
  `inf/command-gateway-and-orchestration-core-ed59` (local-only, unpushed); shared versioned command
  contracts and identities, server-authoritative `CommandGateway`, capability descriptors, demo adapter,
  observation-only gating, bounded queue, resync snapshots/deltas, telemetry and persistence boundary.
- Phase 2 (playable demo RTS interactions): **implemented locally** on branch
  `inf/playable-demo-rts-interactions-2d80` (local-only, no push/PR). Deliverables: click/shift-click/drag
  selection across zoom and camera offsets with indicators and summaries; Ctrl+1–9 control groups with
  editable-target guards and documented browser-key ownership; contextual capability panel (`managed`, `demo-only`,
  `observed`, `unsupported`); client command ledger/views and duplicate/offline/reconnect reconciliation;
  demo task cancellation, failure and retry with visible simulated-execution labels; demo-only
  `--command-ms`/`--fail-first-task` CLI hooks; expanded unit/contract/E2E/visual suites and fresh
  20/100/500 benchmark gate evidence. Original monitoring, observation mode and both themes preserved.
- Current next work: independent Careful review of the committed Phase 2 version and live proof; then
  Phase 3 real provider execution remains behind explicit metered-execution approval; Phase 0C engine and
  creative evaluation remains parallel/planned. No production engine migration, metered execution, paid
  credits, publishing or maintainer contact has happened.

## Verified Phase 2 facts

- `npm test`: exit 0, server 65 files / 419 tests; client 43 files / 273 tests (108 files / 692 tests).
  New coverage: `selection.test.ts` (10), `control-groups.test.ts` (9), `command-capabilities.test.ts` (5),
  `command-store.test.ts` (12), `selection-controller.test.ts` (2), `eval-hook.test.ts` (2),
  `command-cli-args.test.ts` (4), `command-resync-world.test.ts` (1); plus
  `command-contracts.test.ts` resync `worldId` validation assertions.
- Edited/new unit tests repeated 10 of 10 rounds at the initial proof head (18733a7) and again
  at the QA-hardened head (`d5a9a3d`): client and server unit suites, RTS E2E specs (11 tests/round)
  and visual spec (4 tests/round) each passed 10/10 rounds with no retries; 19 unit mutation checks
  and 5 E2E mutation checks failed as expected with a restored build (logs
  `evidence/proof-d5a9a3d-repeats-10x.log`, `evidence/proof-d5a9a3d-mutation-unit.log`,
  `evidence/proof-d5a9a3d-mutation-e2e.log`; see `EVALUATION.md`).
- Deliberate mutation checks failed as expected and passed after restore (selection math, editable guard,
  capability mapping, resync `worldId`, CLI fail-first, cross-world resync guard, E2E click/drag/cancel/
  shortcut/failure-retry breaks).
- `npm run test:e2e`: exit 0, 24 tests passed: 8 preserved monitoring/demo/fault tests, 12 new
  RTS selection/command/observation/restart tests, 4 visual baselines. Selected baselines
  `docs/command-mode/baselines/screenshots/demo-{fantasy,scifi}-selected.png` regenerated with the command
  panel and inspected; default baselines unchanged.
- Fresh `npm run bench:gate`: `REGRESSION GATE: PASS` at 20 (13.17 FPS, 133.4 ms p95, lag p95 129 ms),
  100 (14.14 FPS, 133.2 ms, lag 123 ms) and 500 agents (11.33 FPS, 133.4 ms, lag 1255 ms, backlog 3834);
  peak server RSS 95.7/144.2/357.2 MB vs recorded baseline 83.8/142.3/353.0 MB. Absolute 60 FPS / 16.7 ms
  at 20 agents and 150 ms lag p95 at 500 agents remain unmet and are disclosed. A re-run at the
  review-fix commit also returned `REGRESSION GATE: PASS` (`evidence/bench-gate-fix.log`): 20/100/500
  FPS 13.63/14.24/11.3, lag p95 116/127/1466 ms, peak server RSS 96.2/142.4/355.2 MB, backlog 4423;
  the same absolute targets remain missed.
- Root `npm run build`: exit 0 (client typecheck + Vite 849 modules; esbuild server bundle). Server
  workspace `tsc` still fails only on pre-existing `TS7006` at `packages/server/src/server.ts:307`.
- Evidence logs are in the task evidence folder (not committed): `unit-tests.log`, `unit-repeats-10x.log`,
  `full-e2e.log`, `rts-e2e-repeats-10x.log`, `visual-repeats-10x.log`, `bench-gate.log`, `bench-gate-fix.log`, `build.log`,
  `server-typecheck.log`, `mutation.log`, `mutation-e2e.log`, `mutation-e2e-server.log`;
  QA4 refreshed-head logs `proof-d5a9a3d-{build,unit,server-typecheck,full-e2e,repeats-10x,bench-gate,mutation-unit,mutation-e2e,run-summary}.log`.

## Verified Phase 1 and 0B facts (unchanged)

- Phase 1: 100 files / 646 tests at its commit; contract/gateway/server tests covering schema validation,
  idempotency, bounded queue, retry/cancel transitions, resync snapshots/deltas, observation gating,
  telemetry hooks and persistence reconciliation. Observation WebSocket stream remains unchanged.
- Phase 0B: 97 files / 614 tests; deterministic simulator digests, 15-case workload coverage with delivery
  faults, replay/fault ordering, E2E fault/approval/theme/zoom/reconnect tests, 4 visual baselines and
  benchmark baseline/gate implementation.
- Phase 0A: seeded from `agentsmill/age-of-agents` at
  `a6f22316e36b43b1e136029d7b972731e352ad19` (v0.8.1), read-only upstream remote, `LICENSE`, README,
  asset manifest and 126 PixelLab art assets intact; existing fantasy/sci-fi themes render and switch.

## Open defects and limitations

1. Server `tsc` fails on pre-existing `TS7006` at `packages/server/src/server.ts:307`; root build skips
   server `tsc`.
2. 60 FPS / p95 16.7 ms at 20 agents and 150 ms event-lag p95 at 500 agents are missed by the recorded
   headless-Chrome baseline/fresh run; no real-display GPU-composited measurement exists yet, and
   500-agent main-thread work remains unoptimized.
3. OS-level network-cut reconnect is not separately emulated; reconnect evidence covers forced socket
   close/offline pending send, server restart resync and the existing stop/restart E2E.
4. Real provider execution (Claude Code or others), metered tests and product/agent quality rubric remain
   unverified/Phase 3 approval-gated; demo commands use the scheduler-driven `DemoProviderAdapter` only.
5. Visual baselines are tied to Chrome 159 on macOS 1440×900; another platform/font setup may need
   regeneration with `npx playwright test --update-snapshots`.
6. `npm audit`: 30 vulnerabilities (8 moderate, 16 high, 6 critical) in transitive dependencies.
7. Upstream issue #13 loopback `/session-token` trust limitation preserved.
8. Demo page logs a 404 for `/favicon.ico`; PixiJS logs duplicate `[Cache] already has key` warnings after
   a theme switch.
9. Phase 0C engine bake-off and creative pipeline evaluation remain planned.

## Immediate next steps

1. Independent Careful review of the committed Phase 2 branch (`inf/playable-demo-rts-interactions-2d80`),
   then live proof handoff per the Careful workflow.
2. Phase 3 real-provider execution only after explicit metered-execution approval (MVP-09).
3. Monitor 20/100/500 performance; address measured 500-agent lag/backlog and add real-display FPS
   measurement before promising 60 FPS.
4. Phase 0C engine and creative evaluation remain available in parallel (no product change).
