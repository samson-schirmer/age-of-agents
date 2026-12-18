# Project state

Last updated: 2026-12-18 (Phase 1 command core complete locally; pending independent Careful review).

## Summary

- Phase 0A (baseline fork and reproducible project): **complete and verified**.
- Phase 0B (seeded deterministic simulator and evaluation harness): **complete and verified locally** on
  branch `inf/deterministic-simulator-and-evaluation-harness-1a21` (local-only, not pushed). Deliverables:
  seeded logical-time simulator for 5/20/100/500 agents with replay and delivery fault injection, decision-
  aware simulated approval Allow/Deny handling, visibly labelled demo runs, client sequencing/resync gate,
  unit/property/contract tests, Playwright E2E and visual regression baselines on both themes, and a
  20/100/500-agent benchmark with a regression gate.
- Phase 1 (typed command core): **implemented locally** on branch
  `inf/command-gateway-and-orchestration-core-ed59` (local-only, unpushed). Deliverables: shared v1 command
  and event contracts with runtime validators and branded identities separate from observed session ids;
  server-authoritative `CommandGateway` with capability descriptors, idempotency, bounded queue and
  concurrency, explicit transitions (retry only from failed/cancelled), resync snapshots/deltas, telemetry
  hooks and an in-memory/JSONL persistence boundary; demo provider adapter labelled simulated, observation
  mode preserved with observation-only descriptors and no executable adapter; `GET /command/status`.
- Current next work: independent Careful review of the committed Phase 1 version and its live proof; then
  Phase 2 playable RTS interactions (AGOA-6) can build on the command core. No production engine migration,
  metered execution, paid credits, publishing or maintainer contact has happened.

## Verified Phase 1 facts

- `npm test`: exit 0, 100 files / 641 tests passed (server 63 / 408, client 37 / 233). New command-core
  coverage: 3 server test files / 27 tests (`command-contracts.test.ts`, `command-gateway.test.ts`,
  `command-server.test.ts`) covering schema validation, accepted-before-completed receipts, duplicate
  command one-run idempotency, cancel/failure/retry transitions, bounded queue backpressure, reconnect
  snapshot/delta and history-gap fallback, capability gating, authorization, telemetry hooks, persistence
  reconciliation and demo/real label separation. No metered or real provider calls.
- Root `npm run build`: exit 0. Server workspace `tsc` still fails only on pre-existing `TS7006` at
  `packages/server/src/server.ts:304` (line moved by added wiring).
- Observation WebSocket stream is unchanged for existing clients; command traffic is opt-in via
  `command-subscribe` / `command-resync` / `command` messages.
- New tests repeated 10 of 10 rounds with no retries and mutation-checked against broken behavior; logs
  are in the task evidence folder.

## Verified Phase 0B facts

- `npm test`: exit 0, 97 files / 614 tests passed (server 60 files / 381 tests; client 37 files / 233 tests).
  New coverage includes generator determinism pinned by golden digests, 15-case workload coverage across
  all presets with delivery faults, trace/property invariants, scripted replay, fault ordering, server
  WebSocket integration/resync, scheduled disconnect timers, iteration-boundary timestamp/state cleanup,
  simulated approval Allow/Deny outcomes and runner outcome accounting, engine burst/ambiguous-ack fault
  knobs, CLI fault normalization and flags, resource token totals, regression-gate pass/fail/missing-level
  paths (including peak server RSS comparison), client sequencing gate and store idempotency, plus a
  500-agent load test (generate 63 ms,
  project 36 ms, 49,329 trace events).
- `npm run test:e2e`: exit 0, 12 Playwright tests passed covering the simulation label, unit click
  selection/side panel/close, simulated permission Deny failing the task, theme switch, zoom controls,
  reconnect ≤5 s with resync, observation mode without the label, duplicate/out-of-order fault handling
  with resync/reconnect, and 4 visual baselines
  (`docs/command-mode/baselines/screenshots/demo-{fantasy,scifi}[-selected].png`) captured at 1440×900 in
  frozen render mode after the simulator pauses.
- `npm run bench`: recorded `docs/command-mode/baselines/benchmark-baseline.json` on this Mac mini
  (Apple M4, 16 GB, macOS 27.2.1, Node 22.22.3, Chrome 159, seed 7, `standard`, 1440×900 headless):

  | Agents | Avg FPS | Frame p95 ms | JS heap MB | Server RSS MB | Browser RSS MB | Event lag p95 ms | Events/s | Backlog end |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | 20 | 12.6 | 116.7 | 28.7 | 74.8 | 826.6 | 123 | 68.5 | 4 |
  | 100 | 13.6 | 133.3 | 52.2 | 98.2 | 922.3 | 128 | 314.1 | 0 |
  | 500 | 10.6 | 133.4 | 91.4 | 134.1 | 1190.8 | 1371 | 1280.6 | 4171 |

- `npm run bench:gate`: a fresh run (~31 s) with server memory gated on peak RSS reported REGRESSION
  GATE: PASS with 16.4/12.9/11.9 FPS and 112/127/1235 ms event-lag p95, and honestly reported TARGET
  MISSED for 60 FPS / 16.7 ms p95 at 20 agents and 150 ms event-lag p95 at 500 agents. A crafted
  regression run exits 1 with violations and the same target lines.
- Root `npm run build`: exit 0; server workspace `tsc` still fails on the pre-existing `TS7006`.

## Phase 0A baseline facts (unchanged)

- Repository seeded from `agentsmill/age-of-agents` at
  `a6f22316e36b43b1e136029d7b972731e352ad19` (v0.8.1), read-only `upstream` remote, `LICENSE`, README,
  asset manifest and 126 PixelLab art assets intact (1.7 MB).
- `npm ci` reproducible from the lockfile resolved from upstream 0.8.0 to 0.8.1 (351 packages).
- Existing fantasy and sci-fi themes render and switch in both baseline screenshots and new visual
  baselines; `npm run demo` uses the seeded simulator (default seed 1, 20 agents, `standard`) and exposes
  `/sim/status`.

## Open defects and limitations

1. Server `tsc` fails on pre-existing `TS7006` at `packages/server/src/server.ts:304` (line moved from
   baseline :181 by added code; still unfixed and excluded from root build).
2. 60 FPS / p95 16.7 ms at 20 agents and 150 ms event-lag p95 at 500 agents are missed by the recorded
   headless baseline; no real-display (GPU-composited) measurement exists yet, and 500-agent event
   backlog/main-thread work is unoptimized.
3. Reconnect proof uses server restart on the same port with the persisted session-token file; an
   OS-level network cut was not separately proven because headless Chrome's offline emulation did not
   close an idle WebSocket.
4. Visual baselines are tied to Chrome 159 on macOS at 1440×900; another platform/font setup may need
   regeneration with `npx playwright test --update-snapshots`.
5. `npm audit`: 30 vulnerabilities (8 moderate, 16 high, 6 critical) in transitive dependencies.
6. Upstream issue #13 loopback token `/session-token` trust limitation preserved.
7. Demo page logs 404 for `/favicon.ico`.
8. PixiJS logs duplicate `[Cache] already has key` warnings for `fable-default` sprite frames after a
   theme switch.
9. No real provider adapter execution, metered tests or product/agent quality rubric measurement in 0B;
   those remain Phase 0C / Phase 3 approval-gated work.

## Immediate next steps

1. Independent Careful review of the committed Phase 0B branch, then live proof handoff.
2. Phase 0C engine bake-off and creative evaluation (no product change, no paid credits).
3. Phase 1 typed command core using the simulator as contract oracle; Phase 2 playable RTS interactions.

## Evidence paths

Committed baselines: `docs/command-mode/baselines/benchmark-baseline.json`,
`docs/command-mode/baselines/screenshots/`. Task evidence folder (not committed): benchmark baseline/gate
logs, full test log, E2E output and crafted-regression report; Phase 0A baseline screenshots and
measurements remain in the earlier task's evidence folder.
