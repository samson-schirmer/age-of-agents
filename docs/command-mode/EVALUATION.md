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
