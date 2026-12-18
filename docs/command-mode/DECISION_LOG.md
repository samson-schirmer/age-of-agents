# Decision log

Record architectural and process decisions here when made, with context and consequence. Dates are local
to the product owner's machine.

## D-1 — Established product direction (source: project handoff, product-owner direction)

AgentsMill Age of Agents is the starting point; modern Age of Mythology: Retold is the sole long-term
gameplay benchmark; build first and contribute selectively upstream later; evaluate Blender, Unity, FLORA
and Higgsfield MCPs early; treat Grok Build and Grok Bot separately; embed testing and evaluation from the
start; apply first principles and Theory of Constraints.

## D-2 — Proposed defaults to validate during discovery

Local-first browser MVP, existing fantasy visuals first while preserving other themes, modular monolith,
demo-first flow, Claude Code as the first real execution slice, weighted engine scoring (visual quality
25%, performance 25%, development velocity 20%, gameplay tooling 15%, architecture/portability 10%,
licensing/cost 5%) and the latency targets in `EVALUATION.md`. These are defaults, not measured results.

## D-3 — Open decisions left to the product owner

Final renderer, final art direction, target hardware beyond the agreed benchmark machine, budget,
commercialization, future branding, provider control interfaces, deployment model and collaboration
features. Engine migration, metered execution, paid creative credits and final art direction each need a
separate approval gate.

## D-4 — Baseline repository and local-only delivery (2026-12-17)

The plan card for project setup chose a public fork under the product owner's GitHub account as the
eventual repository home. The baseline task's delivery posture was local-only (work merges on a local
branch and never leaves the machine), so this baseline was created as a standalone local git repository
in the app's projects folder, with `upstream` set to the canonical repository and its push URL disabled,
and no `origin` remote. Creating or pushing a public fork remains a separate approved step.

## D-5 — Resolve lockfile drift minimally (2026-12-17)

`package-lock.json` declared version 0.8.0 while `package.json` declared 0.8.1 (upstream issue #15).
Updated only the two root version fields in the lockfile to 0.8.1; dependency resolutions, integrity
hashes and tree stay as upstream shipped them. Verified with a clean `npm ci` (exit 0). `npm install`
before this minimal fix had rewritten unrelated `peer` flags, so that normalization was reverted to keep
the upstream diff reviewable.

## D-6 — Keep upstream code untouched at baseline (2026-12-17)

Apart from the two lockfile version lines and new documentation (`AGENTS.md`, `docs/command-mode/`), the
upstream tree is unchanged. Pre-existing defects (server `tsc` TS7006 at `packages/server/src/server.ts:181`,
npm audit findings, missing favicon, issue #13 loopback-token trust limit, missing E2E/visual/perf suites)
are recorded in `EVALUATION.md` rather than fixed here, so the baseline stays comparable to upstream and
fixes can be proposed as separate, focused changes.

## D-7 — Benchmark hardware (source: plan card answer)

This Mac mini (Apple M4, 16 GB) is the agreed hardware target for the 60 FPS gate. Baselines record the
machine and OS details; they are tied to this hardware.

## D-8 — Baseline measurement method (2026-12-17)

Demo baseline used the documented `npm run demo` command under an isolated HOME, driven through headless
Chrome (`--headless=new`, remote debugging via CDP) at 1440x900, device scale factor 1. Startup was
polled over HTTP, memory from process RSS trees and CDP heap metrics, frames from 480
`requestAnimationFrame` intervals per theme. Because headless rendering/scheduling does not represent
GPU-accelerated display performance (~16 FPS measured), later gates should use a comparable method or add
a real-display measurement; this caveat is carried in `EVALUATION.md`.

## D-9 — Memory structure (2026-12-17)

Project context lives in `AGENTS.md` plus the concise set under `docs/command-mode/` requested by section
13 of the handoff: vision, PRD, architecture, roadmap, evaluation, creative pipeline, agent integrations,
contribution strategy, constraint register, decision log, project state, handoff, backlog and manifest.
Upstream `README.md`, `LICENSE` and `assets-manifest.json` are preserved untouched.

## D-10 — Engine and art gate (source: handoff)

PixiJS and both existing themes stay in place. No production engine migration, paid creative credits or
final art direction happens before the Phase 0C evaluation and explicit product-owner approval.


## D-11 — Deterministic logical-time simulator and delivery faults (2026-12-17)

The simulator generates a seeded logical-time trace server-side and seals it with a schema version and
SHA-256 digest; wall clock only paces when events are released. Fault knobs act by layer: duplicates,
reordering and delays apply at transport delivery (`applyDeliveryFaults` / `createFaultDelivery`);
`burstEveryMs`/`burstSize` and `ambiguousAckEvery` shape engine-generated trace events; `disconnectAtMs`
closes live WebSocket clients at wall-clock milliseconds after startup. The trace covers 13 of the 15
workload cases; duplicate-delivery and out-of-order-delivery are merged in only when transport faults are
configured, which completes the 15-case matrix in the coverage tests. The demo replaces its wall-clock
scenario with `SimRunner` (default seed 1, 20 agents, `standard`) and exposes
`/sim/status` plus a `simulation` block on `/health`; observation mode is unchanged except for the optional
`sim` metadata field on events.

## D-12 — E2E/visual baselines with installed Chrome and frozen eval mode (2026-12-17)

Playwright uses the installed Google Chrome channel (no browser download) at 1440×900, device scale 1.
Visual baselines live in `docs/command-mode/baselines/screenshots/` and are captured against
`--scenario visual --pause-at 4000` after the server has paused, with `?eval=frozen` stopping the ticker
and unit animation time. Opening pages only after the pause makes every capture begin from one snapshot
and removes timing-dependent notification toasts. Reconnect E2E stops and restarts the server on the same
port keeping the session-token file, because headless Chrome's offline emulation did not close an idle
WebSocket.

## D-13 — Benchmark baseline and regression-gate tolerances (2026-12-17)

`eval/benchmark.mjs` measures FPS/frame time (rAF), memory (JS heap + process-tree RSS), event lag
(server `emittedAt` to next frame), throughput, backlog, CPU and GPU at 20/100/500 agents on this Mac mini
(Apple M4, 16 GB) with seed 7. Regression gates are ratio-based against the recorded baseline
(`docs/command-mode/baselines/benchmark-baseline.json`) with tolerances in `eval/perf-gates.json`
(FPS ≥0.75×, p95 frame ≤1.35×, memory ≤1.3× with server RSS gated on peak RSS, render lag p95 ≤2.0×,
backlog ≤max(5, 1.5× baseline)).
Absolute targets (60 FPS / 16.7 ms p95 at 20 agents, 150 ms event-lag p95) are printed separately because
the headless baseline misses them (12.6 FPS, 116.7 ms at 20; 1371 ms lag p95 at 500 with 4171 backlog).
Real-display 60 FPS measurement and hot-path optimization remain open.


## D-14 — Demo approvals honor Allow and Deny (source: answer on review card, 2026-12-17)

The captain chose decision-aware demo approvals over leaving the prompt interactive but ignored or making
it display-only. A simulated tool-permission card now records the UI answer: Allow follows the trace's
deterministic allow continuation and completes the task; Deny immediately closes the question, marks the
mission failed at the current logical event time, appends `Permission denied: <tool> (<detail>)` to the
hero transcript, returns the hero to idle, and suppresses the trace's remaining allow-path events for that
task. Live runner outcomes count a denied task as failed. The generated trace and its digest do not
change; only the projected world state depends on the interactive choice. Deny is covered by server unit
tests and a Playwright E2E test against the paused approval window.

## D-15 — Command core contracts, gateway and persistence boundary (2026-12-18)

Phase 1 adds the versioned command core without changing existing observation mode. Contracts live in
`packages/shared/src/identity.ts` and `commands.ts` (branded world/agent/task/command/run ids, v1 command and
event shapes, strict runtime validators, task transition table, capability descriptors and execution labels).
The server gateway (`packages/server/src/commands/`) owns authorization, capability gating, task state,
idempotency (command id plus payload fingerprint; duplicates reuse the original task and run, payload reuse
is an `idempotency-conflict`), a bounded FIFO queue with explicit `queue-full` backpressure, retry from
`failed`/`cancelled` only with a new run id and attempt, resync snapshots plus a retained delta history
(falling back to a snapshot with reason `history-gap`; new or renamed agent registrations are emitted as
versioned `agent-registered` deltas so the agent list converges across reconnects), telemetry hooks and a
persistence boundary. The
default persistence is in-memory; an opt-in JSONL journal keeps accepted commands and task snapshots,
and on restart reconciles interrupted queued/running tasks to `cancelled`/`failed` without automatic
retry, since a side-effecting retry must be explicit. Command WebSocket traffic is opt-in through
`command-subscribe`/`command-resync`/`command` messages so existing observation/demo streams and clients
are unchanged; `GET /command/status` exposes state and execution mode. In observation mode only
observation-only provider descriptors and no executable adapter are registered, so executable commands
are gated by capability as well as caller authorization. Demo runs are labelled `simulated` and `real`
remains a distinct descriptor mode; no real provider or metered call is registered by this slice.


## D-16 — Playable demo RTS interactions (2026-12-18)

Selection is a canvas-left-button interaction managed by a DOM overlay controller and plain window
pointer listeners; pixi-viewport keeps middle/right drag and wheel camera control. The DOM
selection box is testable without stopping render ticker dependencies, and the controller is the only
owner of the left-click decision: `commitClick` resolves unit, then building via GameView's geometric
screen-bounds hit test over building containers, then terrain in one store write, with no building tap
handler, click suppression or eventMode opt-outs, while left-drag no longer pans the camera. Simulated command runs
use a client ledger without fabricated terminal states: local rows are pending until server receipts/task
events arrive, pending identical assignments reuse one commandId (single lookup, no click timer), and
unsupported/observed units are skipped instead of sending copies. Reconnect resumes with
`sinceRevision` + `worldId` only when the server world matches (a restart yields a full snapshot and
drops stale tasks; unacknowledged submissions are not auto-retried into a new world). Capability labels
are derived from provider descriptors (`real` managed, `simulated` demo-only, `observed`, otherwise
unsupported) rather than hard-coded UI state; one `summarizeSelection` feeds the panel's single category list and
`planAssignment` decides enablement and dispatch, and one capability display table holds labels, hints
and header badges. Receipts live only on `via: 'receipt'` submission statuses, socket close carries
sender identity, and selection writes go through one `setSelection(ids)` API. Demo-only CLI flags `--command-ms`
and `--fail-first-task` require `--demo` and provide deterministic timing/failure for tests without adding
a real provider. The `window.__aoaEval`
diagnostics hook (including prompt-bearing submissions and forced reconnect) is installed only with the
explicit `?eval=1` or `?eval=frozen` test query, never in normal app sessions.
