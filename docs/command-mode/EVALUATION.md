# Evaluation

## Baseline verification (Phase 0A)

Measured in the new local repository seeded from upstream commit
`a6f22316e36b43b1e136029d7b972731e352ad19` (v0.8.1) on this Mac mini (Apple M4, 16 GB, macOS 27.2.1,
Node 22.22.3, npm 10.9.8, Google Chrome 159). Raw transcripts and captures are kept in the task evidence
folder (not committed): `install.log`, `install-ci.log`, `typecheck-build.log`, `tests.log`,
`baseline-measurements.json`, `baseline-fantasy.png`, `baseline-scifi.png`, `demo-run.log`.

### Install and lockfile drift

- Upstream had `package-lock.json` root version `0.8.0` while `package.json` is `0.8.1` (upstream issue
  #15). Resolved by updating the two root version fields in `package-lock.json` to `0.8.1`.
- `npm install`: exit 0, 351 packages added, 30 vulnerabilities reported by npm audit (8 moderate, 16
  high, 6 critical; pre-existing transitive dependency state, not auto-fixed).
- `npm ci` from a clean checkout after the fix: exit 0, reproducible with no lockfile edit.

### Typecheck, build and tests

- `npm run build -w @agent-citadel/shared` (tsc --noEmit): exit 0.
- `npm run build -w @agent-citadel/client` (tsc --noEmit + vite build): exit 0, 834 modules, built in
  ~1.75 s, client bundle ~725 kB minified (chunk-size warning).
- `npm run build -w @agent-citadel/server` (tsc --noEmit): **exit 2, pre-existing failure** —
  `src/server.ts(181,20): error TS7006: Parameter 'info' implicitly has an 'any' type.`
- Root `npm run build` (client typecheck + Vite build, then esbuild server/CLI bundle): exit 0; produces
  `dist/web/` and `dist/cli.js` (183.2 kB).
- `npm test`: exit 0 — server 55 test files / 338 tests passed; client 36 test files / 229 tests passed;
  total 91 files, 567 tests.

### Demo baseline and measurements

The demo was started with the documented `npm run demo` command under an isolated HOME. Both themes were
driven through the real toolbar button in headless Chrome via CDP at 1440x900, device scale factor 1.
Measured values are recorded in `baseline-measurements.json`:

- Startup (`npm run demo` spawn to ready): server `/health` answered in 805 ms; client HTTP answered
  17 ms later, both ready 823 ms after spawn. `/health` payload: `{"ok":true,"demo":true}`.
- Process memory (RSS tree of the `npm run demo` process group, 8 processes): 547.3 MB after startup,
  488.7 MB after capture. Headless Chrome tree (7 processes) after capture: 904.4 MB total.
- Page JS heap after each theme's sample: fantasy 18.9 MB used / 23.3 MB total; sci-fi 28.7 MB used /
  51.0 MB total.
- Frame timing over 480 requestAnimationFrame intervals (~28-32 s) in headless Chrome (`--headless=new`),
  1440x900 at device scale 1, 2 demo sessions:
  - fantasy: 15.1 FPS average, mean 66.3 ms, p50 66.6 ms, p95 116.8 ms, p99 133.4 ms, max 150 ms,
    435 of 480 frames over 16.7 ms.
  - sci-fi: 16.9 FPS average, mean 59.2 ms, p50 50.0 ms, p95 116.7 ms, p99 133.3 ms, max 133.4 ms,
    401 of 480 frames over 16.7 ms.
- Run-to-run variation: a first capture of the same tree measured startup 587 ms server / 604 ms both
  ready, RSS 550.5 MB / 461.2 MB, Chrome 909.8 MB, heap 18.5 / 23.7 MB and 16.1 / 15.8 FPS with p95
  ~133 ms. Treat these as indicative baseline observations, not stable benchmark results.
- Theme switch through the real Sci-Fi toolbar button worked; localStorage recorded `scifi` and the
  sci-fi canvas rendered (see screenshot). Both themes showed the two demo sessions, tasks, resource bar,
  minimap and portraits in the captured page text.
- Screenshots: `baseline-fantasy.png` (1.15 MB) and `baseline-scifi.png` (760 KB) in the task evidence
  folder.
- Console: one error, a 404 for `/favicon.ico`, plus PixiJS `[Cache] already has key` warnings for
  `fable-default` sprite frames after switching theme; no page exceptions.

These are baseline observations of the unmodified upstream demo at 2 sessions, not the 20/100/500-agent
targets below. The ~16 FPS reading comes from headless Chrome on this machine (scheduling/rendering in
`--headless=new` mode) and must not be read as GPU-accelerated display performance; the method, browser
version and flags are part of the baseline, and future gates should compare like with like or add a
real-display measurement. The agreed benchmark target for future 60 FPS gates is this Mac mini
(Apple M4, 16 GB).

### Pre-existing defects observed at baseline

1. Server workspace typecheck fails: `TS7006` at `packages/server/src/server.ts:181` under
   `npm run build -w @agent-citadel/server` (root build bypasses server tsc).
2. Lockfile version drift 0.8.0 vs 0.8.1 (resolved in this fork; upstream issue #15 still lists it).
3. `npm audit` reports 30 vulnerabilities (8 moderate, 16 high, 6 critical) in transitive dependencies.
4. Upstream open issue #13: `/session-token` is readable by any local process and can unlock session
   launch — loopback trust boundary limitation; preserved, not yet fixed.
5. No automated E2E, visual regression or performance suite exists upstream (only unit tests).
6. Demo mode is not visibly labelled in the client UI (the server `/health` reports `demo: true`).
7. Demo timeline uses wall-clock timers with two heroes and one peon, not a deterministic seeded simulator.
8. Server build verdict: root `build` does not typecheck `packages/server` sources, so type regressions in
   server code are not caught by the root build script.
9. Browser console logs a 404 for `/favicon.ico` on the demo page.
10. PixiJS logs duplicate `[Cache] already has key: fable-default__idle_*` / `walk_*` warnings after a
    theme switch in the demo.

## Targets (unmeasured goals from the handoff)

- Rendering: 60 FPS, p95 frame time ≤16.7 ms on the agreed hardware at 20-agent MVP workload.
- Input feedback: next rendered frame where practical; measure input-to-visible update.
- Local command acknowledgement: ≤100 ms p95 input to accepted/rejected (excludes inference).
- Execution event visibility: ≤150 ms p95 from receipt to visible state.
- Population: deterministic 5 / 20 / 100 / 500 simulated agents; report FPS, memory, event lag and CPU/GPU.
- Reliability: zero lost critical events and zero duplicate dispatches in controlled retry tests; report
  provider limitations separately.
- Reconnect: ≤5 s after restored local connectivity under controlled conditions.

## Phase 0B evaluation requirements

- Deterministic provider simulator with seeded 5/20/100/500-agent workloads covering idle, busy, tool
  calls, subagents, success, failure, delays, cancellation, approvals, reconnects, resource accounting,
  event bursts, duplicate/out-of-order delivery and ambiguous acknowledgements; scripted replay and fault
  injection; visibly labelled demo runs; no credentials or paid calls.
- Test layers: unit and property-based (selection math, transitions, scheduler invariants, idempotency,
  bounded queues); contract and integration (schema validation, adapter capability behavior, receipts,
  events, persistence, reconnect); Playwright E2E (click, shift-click, drag select, control groups,
  command, inspect, cancel/demo failure and recovery); visual regression (both themes, overlays, layout);
  performance/load (FPS, frame time, memory, event backlog, throughput); fault and security (crash and
  reconnect, duplicate dispatch, unauthorized workspace, unsupported operations, malicious input,
  credential leakage, dependency review).
- Product/agent evaluation: validated task success, cost and time per success, retries, coordination
  reliability, tokens per useful result, human interventions; RTS vs terminal baseline; visual quality
  rubric; separate approval for real-agent execution.

## Phase 0B evaluation harness (2026-12-17)

Delivered seeded deterministic simulation, scripted replay, fault injection, visibly labelled demo runs,
Playwright E2E, visual regression baselines on both themes, and a benchmark runner with regression gates.
All work is local-only; no credentials, paid calls or remote resources were used.

### Simulator and replay

- `packages/shared/src/sim.ts` and `packages/server/src/simulator/` implement a seeded (`mulberry32`)
  logical-time discrete-event generator. The trace is sealed with a schema version and SHA-256 digest;
  agent spawn, tasks, tool calls, subagents, waits, approvals, cancellation, failures, ambiguous acks,
  reconnects, resource accounting and bursts are all logical events, not wall-clock timers.
- `normalizeConfig` accepts 1–500 agents (presets 5/20/100/500), seeds, three scenarios (`standard`,
  `bursts`, `visual`) and loop/pause timings. `generateTrace` output for seed 7 is pinned by golden digests
  in `packages/server/test/fixtures/sim-digests.json`; identical inputs reproduce identical bytes and
  digests in the tests.
- The 15 workload cases (idle, busy, tool-calls, subagents, success, failure, delays, cancellation,
  approvals, reconnect, ambiguous-ack, resource-accounting, bursts, duplicate-delivery,
  out-of-order-delivery): every preset's sealed trace (including 500 agents) covers the 13 in-trace
  cases; duplicate-delivery and out-of-order-delivery exist only as delivery faults and are merged in by
  `mergeDeliveryCoverage`. Tests assert no missing cases across 5/20/100/500 once those faults are
  configured (the 500-agent trace alone lacks those two delivery cases).
- Scripted replay: `packages/server/test/fixtures/scripted-demo.json` is validated and compiled by
  `traceFromScript` (stable ordering by `at`).
- Fault injection knobs act at different layers: `duplicateEvery`, `reorderEvery`, and `delayMs` +
  `delayEvery` apply at delivery (`applyDeliveryFaults` for offline replay and `createFaultDelivery` for
  live WebSocket broadcasts); `burstEveryMs`/`burstSize` and `ambiguousAckEvery` alter engine-generated
  trace events; `disconnectAtMs` closes live WebSocket clients with wall-clock timers started with the
  server (not logical trace time). The replay CLI parses `--faults` with `parseFaultSpec`, validates and
  normalizes once through `normalizeFaults`, and feeds the normalized faults to both trace generation and
  delivery planning:
  `npm run sim:replay -- --agents 20 --seed 7 --scenario standard --faults duplicateEvery=7 --json`.
- Demo mode (`--demo`) runs the seeded simulator and exposes `/sim/status`; `/health` carries the
  `simulation` block. Non-demo observation mode omits it.
- Simulated tool-permission approvals honor the UI choice: Allow completes the task along the trace's
  deterministic continuation; Deny immediately closes the prompt, fails the mission with a
  `Permission denied: <tool> (<detail>)` transcript line, returns the hero to idle, and suppresses the
  trace's allow-path events for that task. Trace digests are unchanged; the projected world outcome
  depends on the interactive choice (D-14).

### Client labelling, sequencing and evaluation hook

- `SimulationBanner` renders `SIMULATED · <scenario> · <agents> agents · seed <seed>` (plus active faults)
  in both themes; it is absent in observation mode (verified by E2E).
- The client sequencing gate drops duplicate/stale `sim.seq` events, requests a snapshot resync on gaps
  (throttled) and counts duplicates, gaps, resyncs and reconnects. Reconnect backoff is capped at 2 s.
- `window.__aoaEval` exposes read-only metrics, unit screen positions, resetMetrics, selection/command
  diagnostics and renderScene for E2E and benchmark harnesses; it is not a gameplay input path. The hook
  is installed only when the page URL carries `?eval=1` or `?eval=frozen` (Playwright and the benchmark
  set it explicitly), so normal dev/demo pages expose no prompt text or forced-reconnect control.
- `?eval=frozen` stops the ticker and zeroes unit animation time so visual captures are deterministic;
  `--pause-at <ms>` freezes the server trace for repeatable scenes.

### Test layers and commands

| Layer | Command | Coverage added in 0B |
| --- | --- | --- |
| Unit, property, contract | `npm test` | Simulator determinism/digests/coverage/properties, token totals, engine burst/ambiguous-ack knobs, CLI fault normalization (`simulator.test.ts`), replay/delivery-fault ordering, iteration boundary, simulated approval Allow/Deny outcomes and runner outcome accounting (`simulator-replay-faults.test.ts`), server integration, fault boundary and scheduled disconnect timers (`simulator-server.test.ts`), English content guard (`demo-language.test.ts`), CLI flags (`sim-cli-args.test.ts`), regression gate CLI (`benchmark-gate.test.ts`), client gate/store (`packages/client/tests/sim-metrics.test.ts`), 500-agent load budget |
| Playwright E2E | `npm run test:e2e` (builds, then 12 tests) | Demo label, unit click + side panel + close, simulated permission Deny failing the task, theme switch, zoom controls, reconnect ≤5 s, observation mode without label, duplicate/out-of-order faults with resync and reconnect |
| Visual regression | part of `npm run test:e2e` | 4 baselines at 1440×900 in both themes: default scene and selected-unit side panel |
| Performance/load + gate | `npm run bench`, `npm run bench:gate` | 20/100/500 agents: FPS, frame time, memory, event lag, throughput, backlog, CPU, GPU; ratio gate vs recorded baseline |

Visual baselines live in `docs/command-mode/baselines/screenshots/` (`demo-fantasy.png`,
`demo-fantasy-selected.png`, `demo-scifi.png`, `demo-scifi-selected.png`); Playwright compares them with
`maxDiffPixelRatio: 0.001` after `--pause-at` and frozen rendering. Because the visual pages open only
after the simulator pauses, every run starts from the identical snapshot with no timing-dependent toasts.

### Benchmark baseline (this Mac mini, Apple M4, 16 GB, macOS 27.2.1, Node 22.22.3, Chrome 159)

Runner: `node eval/benchmark.mjs --save-baseline` drives the built app (`dist/cli.js --demo --seed 7 --scenario standard
--loop-ms 60000`) in headless Chrome via the installed channel at 1440×900, 1500 ms warmup, 6000 ms
sampling window. Frame times are `requestAnimationFrame` deltas; event lag is `renderLag` measured from
server `emittedAt` to the next animation frame; memory combines `performance.memory` JS heap with `ps`
RSS for the server and browser process trees (the server RSS gate compares peak RSS, falling back to end
RSS for older result shapes, because end-of-run RSS depends on when V8 compacts); CPU is `ps` time delta;
GPU is the WebGL renderer string plus `IOAccelerator` "Device Utilization %" samples. Baseline JSON:
`docs/command-mode/baselines/benchmark-baseline.json`.

| Agents | Avg FPS | Frame p95 ms | Frames over 16.7 ms | JS heap MB | Server RSS MB | Browser RSS MB | Event lag p95 ms | Events/s | CPU % srv/browser | GPU util % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20 | 12.6 | 116.7 | 72/77 | 28.7 | 74.8 | 826.6 | 123 | 68.5 | 1.3 / 28.5 | 9 |
| 100 | 13.6 | 133.3 | 67/83 | 52.2 | 98.2 | 922.3 | 128 | 314.1 | 2.3 / 44.4 | 15 |
| 500 | 10.6 | 133.4 | 60/65 | 91.4 | 134.1 | 1190.8 | 1371 | 1280.6 | 4.9 / 116.0 | 10 |

500-agent `backlogEnd` was 4171 events at the end of the sampling window; duplicate/gap/resync counts at
20 and 100 were zero. A fresh gate run after the peak-RSS repair reported 16.4/12.9/11.9 FPS,
112/127/1235 ms event lag p95 and PASS against the recorded baseline.

Regression gate (`eval/perf-gate.mjs` + `eval/perf-gates.json`): a fresh run fails when average FPS drops
below 0.75× the baseline, p95 frame time exceeds 1.35×, JS heap/browser RSS exceed 1.3×, peak server RSS
(or end server RSS for older result shapes) exceeds 1.3×, render lag
p95 exceeds 2.0×, or backlog exceeds `max(5, 1.5× baseline)`. A crafted regression (FPS 5 at 20 agents,
browser RSS 2000 MB at 100, render p95 4000 ms and backlog 9000 at 500) exits 1 with a PASS/FAIL report;
the unit test `benchmark-gate.test.ts` exercises each violation and the missing-level path. Absolute
targets are reported separately from PASS/FAIL because the recorded headless baseline misses them:
60 FPS / p95 16.7 ms at 20 agents (measured 12.6 FPS / 116.7 ms) and 150 ms event-lag p95 at 500 agents
(measured 1371 ms); 20 and 100 agents meet the 150 ms lag target.

### Caveats and limits

- Headless `requestAnimationFrame` scheduling is not a GPU-composited display measurement; the ~13 FPS
  baseline resembles the Phase 0A headless demo (~15–17 FPS with 2 sessions) and cannot certify 60 FPS on
  a real screen. A real-display measurement remains an open follow-up; the gate is relative to this
  recorded baseline method.
- At 500 agents the client lags behind the 1280 events/s stream (p95 event lag 1371 ms, backlog 4171)
  and the lag sample buffer caps at 4000 samples; this is the measured baseline, not a pass of the 150 ms
  target. Render batching/culling is future measured optimization work.
- Reconnect is verified by stopping the server and restarting it on the same port while keeping the
  session-token file, then asserting reconnect and resync within 5 s (E2E). Browser offline emulation did
  not tear down an idle WebSocket in headless Chrome, so an OS-level network cut is not separately proven.
- Visual baselines are tied to Chrome 159 on macOS at 1440×900 with device scale factor 1 and frozen
  animation; font/GPU differences on another machine can require regenerating them.
- Pre-existing server `TS7006` at `packages/server/src/server.ts` remains unfixed; the root build still
  skips server `tsc`. No real provider adapter execution, metered run or product/agent quality rubric
  measurement is in this phase (those stay in Phase 0C / Phase 3 approval gates).

## Phase 1 command core (2026-12-18, local-only)

Delivered the shared versioned command/event contracts and server-authoritative command gateway with
runtime validation at every trust boundary, branded world/agent/task/command/run identities separated from
observed session ids, capability descriptors (demo simulated vs observation-only providers), explicit
`simulated`/`observed`/`real` labels, command idempotency, bounded queue and concurrency limits, retry only
from `failed`/`cancelled`, resync snapshots and retained deltas, telemetry hooks and an in-memory/JSONL
persistence boundary with restart reconciliation. Observation mode and its WebSocket stream are unchanged:
command traffic is opt-in via `command-subscribe` / `command-resync` / `command` messages, invalid input
returns `command-error`, and `GET /command/status` exposes state, execution mode and telemetry counts.
No real provider adapter, metered run or network call was added; demo runs use the scheduler-driven
`DemoProviderAdapter` only.

### Contract and integration coverage

| File | Coverage |
| --- | --- |
| `packages/server/test/command-contracts.test.ts` | Strict v1 command/event validation (including `agent-registered`), extra-field and version rejection, execution label consistency, provider descriptors, resync request validation, identity separation/stability, task transition and retry tables |
| `packages/server/test/command-gateway.test.ts` | Accepted-before-completed receipts, duplicate command one-run idempotency and conflict rejection, queued/running cancel and terminal rejection, throwing adapter cancel recovery, provider-unavailable queued task cancelled through a legal transition, failure/retry new run id and attempt, bounded queue `queue-full` backpressure and FIFO drain, observation-only capability gating, unauthorized/permission rejection, fake-stand-in `real` vs `simulated` label separation, agent provider/execution validation without full-list scans, resync snapshot/delta/history-gap, late agent registration deltas and rename deduplication, telemetry hooks including throwing sinks, atomic accepted-command-plus-task journaling, append-failure rollback for accepted assigns and both cancel paths with queue/active restoration, JSONL persistence with restart reconciliation and duplicate suppression |
| `packages/server/test/command-server.test.ts` | Demo and observation servers: unchanged GameEvent stream until subscribe, malformed command `command-error`, WebSocket accepted→queued→running→completed order, duplicate receipt and one task, reconnect delta from `sinceRevision`, history-gap snapshot fallback, observation-only provider descriptors with gating, tokenless WebSocket handshake rejection |

- `npm test`: exit 0, 100 files / 646 tests passed (server 63 files / 413 tests; client 37 files / 233
  tests). New tests: 3 files / 32 tests.
- Root `npm run build`: exit 0. Server workspace `tsc` still fails only on the pre-existing `TS7006` at
  `packages/server/src/server.ts:306` (line moved by added server wiring; not introduced here).
- New command-core tests were run ten times in a row with no retries and mutation-checked against deliberately
  broken gateway/validator behavior; logs are kept in the task evidence folder.


## Phase 2 playable demo RTS interactions (2026-12-18, local-only)

Delivered the playable demo RTS slice on the existing fantasy and sci-fi themes with no paid execution,
metered provider, credentials or network side effects. The simulation banner, observation mode, transcript
watchers, pending-question/permission flows, loopback-only binding and session-token checks are preserved.

### Delivered behavior

- Click selects/inspects a visible unit (off-canvas and HUD-occluded points are excluded before
  hit-testing; peon clicks map to their parent session), shift-click adds/removes, selected rings,
  summary chips and portrait highlights show for every selected unit, Clear selection/Escape/empty-terrain
  clicks clear them; clicking a visible building when no unit is hit selects it in the building panel,
  and selection never mutates hero execution snapshots. Left drag draws a DOM selection
  box and selects units across wheel/button zoom and middle/right camera pan, including multiple heroes in
  one box; `SelectionController.commitClick` resolves unit, then building, then terrain in one store write,
  so the view has no building tap handler competing with clicks or box drags.
  Shift-click and shift-box both extend the ordered `selectedSessionIds` list with the first id as
  primary. Touch taps select while touch drags pan the camera; arrow keys resolve to a pan shortcut in
  `resolveShortcut` and move the camera via `GameView.panBy` as a trackpad alternative to middle/right
  drag.
- Ctrl+1–9 assigns the current selection to control groups, 1–9 recalls them, and editable fields
  (`input`, `textarea`, `select`, `contenteditable`, textbox/combobox roles) and focus inside a
  `[role=dialog]` ignore game shortcuts and keep default browser handling; Ctrl+1–9, 1–9 and Escape
  call `preventDefault` only when the action changes selection or control groups, otherwise leaving
  browser shortcuts untouched.
- Contextual command panel labels `managed` (real), `demo-only` (simulated), `observed` and
  `unsupported` capabilities from server provider descriptors; observation-only units disable assignment
  and show no simulation label.
- Assigning an instruction to selected demo units sends versioned commands only for supported providers,
  shows pending locally and then pending → acknowledged → queued → running → terminal/completed/cancelled/
  failed/rejected states from real command events, labels simulated execution (including pending and
  rejected rows via the provider descriptor before a task exists), cancels queued/running
  runs, retries failed/cancelled tasks as a new run on the same task with a new run id, deduplicates fast
  duplicate clicks/pending identical assigns, and keeps one task/run across offline pending resend and
  reconnect resync. Client submissions carry a three-kind discriminated status with a receipt only on
  `via: 'receipt'` variants (`pending`, `acknowledged` via receipt/resync, or `rejected` via
  receipt/world-reset/wire-error), and the shared wire parser validates command events once. A restarted server is a new world: its snapshot drops stale tasks/history and an
  old-world `worldId` cannot resume a delta.
- Demo-only server CLI flags `--command-ms <ms>` and `--fail-first-task` configure simulated duration and
  deterministic attempt-1 failure and are rejected without `--demo`; no real provider adapter is registered.
- Capability categories, command ledger/views, selection geometry and shortcuts are unit tested.

### Tests and evidence

- `npm test`: exit 0; server 65 files / 419 tests, client 43 files / 273 tests (108 files / 692 tests).
  New test files: `packages/client/tests/{selection,control-groups,command-store,command-capabilities,selection-controller,eval-hook}.test.ts`
  (40 tests) and `packages/server/test/{command-cli-args,command-resync-world}.test.ts` (5 tests);
  `command-contracts.test.ts` extends resync-request validation for the optional `worldId`.
- Repeated rounds at the initial proof head (18733a7): edited/new unit tests ran 10 rounds in a row
  with no retries (client 4 files / 30 tests as they stood then; server 3 files / 11 tests; 10/10
  rounds passed). New RTS selection/command E2E specs (11 tests) ran in 10 fresh rounds and passed
  10/10; the visual spec ran with `--repeat-each=10` (40 tests, 1.5m) and all passed. Logs:
  `evidence/unit-repeats-10x.log`, `evidence/rts-e2e-repeats-10x.log`, `evidence/visual-repeats-10x.log`.
  At the QA-hardened head (`d5a9a3d`) refreshed repeats passed 10/10 rounds for both unit suites
  (client and server), RTS selection/command E2E specs (11 tests/round) and the visual spec
  (4 tests/round); 19 unit mutation checks and 5 E2E mutation checks failed as expected with a
  restored build (logs `evidence/proof-d5a9a3d-repeats-10x.log`,
  `evidence/proof-d5a9a3d-mutation-unit.log`, `evidence/proof-d5a9a3d-mutation-e2e.log`).
- Mutation checks against deliberately broken behavior failed as expected and passed after restore:
  empty box hit-testing, removed editable-target guard, observed→unsupported mapping, omitted `worldId`
  in resubscribe, CLI fail-first always succeeding, dropped validator `worldId`, and an unguarded
  cross-world resync (server test saw `resync-delta` instead of `resync-snapshot`), plus E2E breaks for
  click-select, shift-box selection, cancel, editable-shortcut guard and rebuilt-CLI failure/retry.
  Logs: `evidence/mutation.log`, `evidence/mutation-e2e.log`, `evidence/mutation-e2e-server.log`,
  `evidence/mutation-fix.log`.
- `npm run test:e2e` (`npm run build && playwright test`): exit 0, 24 tests passed — 8 existing
  preservation tests, 12 new RTS selection/command/observation/restart tests, and 4 visual baselines.
- Visual baselines at 1440×900 in both themes: default `demo-{fantasy,scifi}.png` unchanged; selected
  `demo-{fantasy,scifi}-selected.png` regenerated with the command panel visible and inspected (no
  clipping/overlap; selected chips, capability badge, instruction field and Clear selection fit between
  portraits and minimap and left of the side panel).
- Fresh `npm run bench:gate` (`node eval/benchmark.mjs --gate --skip-build`, this Mac mini Apple M4
  16 GB, macOS 27.2.1, Node 22.22.3, Chrome 159, seed 7, 20/100/500 agents, 6000 ms sampling):
  `REGRESSION GATE: PASS`.

| Agents | Avg FPS | Frame p95 ms | Frames over 16.7 ms | JS heap MB | Server RSS (end / peak) MB | Browser RSS MB | Event lag p95 ms | Events/s | Backlog end | CPU % srv/brw | GPU % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20 | 13.17 | 133.4 | 70/80 | 35.99 | 82.4 / 95.7 | 850.1 | 129.0 | 78.8 | 0 | 1.4 / 28.6 | 14 |
| 100 | 14.14 | 133.2 | 81/87 | 54.09 | 123.3 / 144.2 | 926.0 | 123.0 | 313.1 | 0 | 2.2 / 40.8 | 14 |
| 500 | 11.33 | 133.4 | 64/69 | 92.42 | 357.2 / 357.2 | 1187.3 | 1255.0 | 1300.2 | 3834 | 2.4 / 113.5 | 10 |

  The gate uses the recorded baseline's peak server RSS (83.8 / 142.3 / 353.0 MB) and stayed within all
  ratio tolerances (heap 20-agent 1.26× < 1.3×; browser RSS 1.03×; peak server RSS 500 1.01×; lag and FPS
  within bounds). Duplicate/gap/resync counts were zero at all levels. Absolute target status is unchanged
  and honestly reported: 20-agent 60 FPS / 16.7 ms p95 missed (13.17 FPS / 133.4 ms), 500-agent 150 ms
  event-lag p95 missed (1255 ms) with 3834 backlog; 20/100-agent event lag p95 targets met (129/123 ms).
  Log: `evidence/bench-gate.log`. Re-run at the review-fix commit (`evidence/bench-gate-fix.log`, same
  machine/settings) also `REGRESSION GATE: PASS`: 20 agents 13.63 FPS / 133.3 ms p95 / lag p95 116 ms;
  100 agents 14.24 FPS / 133.3 ms / 127 ms; 500 agents 11.3 FPS / 133.4 ms / lag p95 1466 ms with 4423
  backlog; peak server RSS 96.2 / 142.4 / 355.2 MB. The same absolute targets remain missed.
- Root `npm run build`: exit 0 (client typecheck + Vite 848 modules, esbuild server bundle). The server
  workspace `tsc` still fails only on the pre-existing `TS7006` at `packages/server/src/server.ts:306`;
  `evidence/server-typecheck.log`.
- Full unit log `evidence/unit-tests.log`; full E2E log `evidence/full-e2e.log`; repeat logs
  `evidence/unit-repeats-10x.log`, `evidence/rts-e2e-repeats-10x.log`, `evidence/visual-repeats-10x.log`.
  QA4 refreshed-head logs `evidence/proof-d5a9a3d-{build,unit,server-typecheck,full-e2e,repeats-10x,bench-gate,mutation-unit,mutation-e2e,run-summary}.log`.

### Limitations and pre-existing defects carried

- Headless FPS/event-lag numbers remain a scheduling/browser-process measurement, not a GPU-composited
  display measurement; 60 FPS / 16.7 ms and 500-agent 150 ms lag targets stay unmet.
- Reconnect proof covers forced socket close/offline pending sending, server restart resync and the
  existing stop/restart reconnect E2E; an OS-level network cut is still not separately emulated.
- Demo commands execute through the scheduler-driven `DemoProviderAdapter` only; no real provider
  execution (MVP-09 / Phase 3) has been added or verified. 0C engine/creative work remains planned.
- Pre-existing: server workspace `TS7006`, `npm audit` findings (30 vulnerabilities in transitive deps),
  upstream issue #13 loopback `/session-token` trust limit, favicon 404, Pixi `[Cache] already has key`
  warnings after theme switch; visual baselines remain tied to Chrome 159/macOS 1440×900.
