# Architecture

## Current upstream shape (verified at a6f2231)

A modular npm-workspaces monolith with three packages:

```
packages/shared   TypeScript protocol types: GameEvent, snapshots, ports (SERVER_PORT 8123, WS_PATH /ws)
packages/server   Fastify 5 + ws + chokidar + optional better-sqlite3; transcript watchers, state machine,
                  World, hooks, deterministic simulator (src/simulator/), optional Claude Agent SDK
                  launch path, security guard
packages/client   Vite 6 + React 19 + PixiJS 8 + pixi-viewport 6 + zustand 5; GameCanvas, HUD, side
                  panel, minimap, theme switch (fantasy/scifi), i18n
```

Data flow today: agent session transcript → server watcher + per-session state machine → `HeroSnapshot`
events over WebSocket `/ws` → client chooses positions and renders the realm/HUD. The server currently
keeps the World in memory and broadcasts snapshots; `/health`, `/session-token`, `/hooks*`,
`/building-stats`, `/sessions*`, `/fs/list`, `/ws` and mapping/model/permission-policy routes exist.
Demo mode runs the seeded deterministic simulator (`SimRunner` in `packages/server/src/simulator/`,
default seed 1, 20 agents, `standard` scenario): a sealed logical-time trace is projected onto the World
over WebSocket, `/sim/status` and `/health.simulation` describe it, and no-op stand-ins serve hook routes.
The client shows a `SIMULATED · scenario · N agents · seed S` banner in both themes; observation mode has
no banner. Replay/fault CLI, unit/property/contract tests, Playwright E2E, visual baselines and the
20/100/500 benchmark with regression gates live in `packages/server/src/simulator/cli.ts`, `e2e/`, `eval/`
and `docs/command-mode/baselines/`.

## Separation required for command mode

Separate intelligence, orchestration, communication, simulation, presentation, persistence, security and
asset production. Agents must not depend on the renderer; renderers must not depend on providers; visual
updates must not wait for inference. Start with a modular monolith and preserve the existing package
structure; extract services only when measured constraints justify the cost.

```
Experience / input / rendering (PixiJS initially; replaceable)
    ↔ renderer-independent world projection and simulation
Command and event gateway (typed, versioned contracts)
    ↔ authoritative application state
Orchestration control plane (registry, lifecycle, tasks, approvals, teams, resource accounting)
    ↔ capability-aware provider adapters
Real agent runtimes and deterministic demo provider

Cross-cutting: persistence, telemetry, security, configuration, asset pipeline, test fixtures, evaluation
```

## Contracts and invariants

- Stable agent, task, command, run and world entity identifiers; observed session identity stays separate
  from app-managed execution identity; selection and animation state stay separate from durable task state.
- Typed, versioned command/event schemas with runtime validation at trust boundaries; correlation IDs,
  sequence/revision metadata, timestamps, provider identity and capability information.
- Server owns executable commands, authorization and task state. Client may optimistically show pending
  feedback, never successful execution; acknowledge acceptance separately from completion.
- Durable command identity/idempotency, bounded queues, explicit task transitions, resync snapshots and
  incremental deltas. Reconcile disconnects and ambiguous provider outcomes before retrying side-effecting
  commands; never promise exactly-once external effects a provider cannot guarantee.
- Critical lifecycle/approval/error events stay reliable; only disposable visual/telemetry updates may be
  coalesced. Prefer existing transport and persistence until measurement justifies a change.
- Deterministic simulation where practical; isolate projection, coordinate transforms and input handling;
  no speculative universal game-engine abstraction.

## Illustrative provider contract (validate before implementing)

```
capabilities() → supported operations and limitations
launch(config) → managed agent handle
assignTask(agentId, task, commandId) → command receipt
subscribe(agentId) → stream of execution events
cancel(agentId, runId) → command receipt (if supported)
status(agentId) → observed state
usage(agentId) → measured or estimated resources, or unknown
```

Providers may be observation-only. Active controls must be disabled or clearly marked unavailable for
unsupported capabilities. Demo and real execution stay visibly distinct.

## Phase 1 command core (implemented locally)

- `packages/shared/src/identity.ts` defines branded `WorldId`, `AgentId`, `TaskId`, `CommandId` and `RunId` values so an
  observed session id (`ObservedSessionId`) can never stand in for an app-managed identity.
- `packages/shared/src/commands.ts` holds the versioned (`v: 1`) command envelope and command-event contracts, the
  task state table (`queued` -> `running` -> `completed`/`failed`/`cancelled`, retry only from `failed`/`cancelled`),
  provider capability descriptors (`demo-simulator` simulated and `observation/<kind>` observation-only),
  execution-mode labels (`simulated`, `observed`, `real`) and runtime validators used at every trust boundary:
  `validateCommandEnvelope`, `validateClientCommandMessage`, `validateCommandEvent`, `validateResyncRequest` and
  `validateProviderDescriptorInput`. Command envelopes are strict: extra fields such as a client-supplied
  `execution` or `providerId` are rejected.
- `packages/server/src/commands/` implements `CommandGateway` (server-owned task state, authorization,
  capability gating, command-idempotency ledger, FIFO bounded queue and concurrency limit, retry/cancel rules,
  resync snapshots and retained deltas, telemetry hooks), `ProviderRegistry`/`AgentRegistry` (stable agent ids
  derived from provider plus observed session id; new or renamed agents emit versioned `agent-registered`
  delta events so late-joining and reconnecting subscribers converge on the agent list too),
  `DemoProviderAdapter` (scheduler-driven simulated runs only;
  it launches no process and makes no network call), `InMemoryCommandPersistence`/`FileCommandPersistence`
  (append-only JSONL journal) and `MemoryTelemetrySink`/`CompositeTelemetrySink`.
- WebSocket command mode is opt-in: a client sends `command-subscribe` or `command-resync` (optionally with
  `sinceRevision`) to receive `{ type: 'command-event', event }` resync snapshots/deltas and live receipts/task
  states; `command` carries a v1 envelope and invalid input returns `{ type: 'command-error', errors }`
  (plus the offending `commandId` when extractable, so the client clears that pending submission).
  Observation clients that only use `resync` and `answer` keep the unchanged GameEvent stream.
  `GET /command/status` exposes the same state snapshot, current execution mode and telemetry counts.
- Demo mode registers the demo provider adapter and maps simulator sessions (`sim-agent-N`) to demo agent ids.
  Observation mode registers only observation descriptors and no executable adapter, so active controls against
  observed agents are rejected with `capability-unsupported`. A restarted gateway reconciles interrupted
  `queued`/`running` tasks to `cancelled`/`failed` with a reconciliation reason instead of retrying side effects,
  while persisted accepted commands still suppress duplicates.

## Presentation boundary

PixiJS remains the initial renderer and is replaceable behind the world projection. Renderer evaluation
(PixiJS vs one web 3D candidate vs Unity 6 when available without purchase) runs in an isolated experiment
and needs product-owner approval before any production migration. Dependencies point inward: shared <->
server orchestration; client depends on shared contracts and a renderer-independent projection only.


## Phase 2 playable demo interactions (implemented locally)

- **Selection**: `packages/client/src/game/selection-math.ts` owns box normalization, drag-threshold,
  hit-testing and clamping; `selection-controller.ts` listens on the canvas for left-button pointerdown
  and on `window` for move/up and is the only owner of the left-click decision. It draws a DOM
  `.selection-box` overlay in the canvas host, so box feedback works without the Pixi ticker (including
  `?eval=frozen` visual captures). Left drag is selection, so the viewport's drag plugin is restricted to
  middle/right buttons; wheel zoom is unchanged. Touch taps select (touch drags pan the camera) and arrow
  keys pan the camera for trackpad users (`resolveShortcut` returns `{ kind: 'pan', dx, dy }` and
  `installGlobalShortcuts` calls `GameView.panBy`). `commitClick` resolves one click in priority order —
  nearest visible unit, then `buildingAt` (GameView's geometric hit test over building container screen
  bounds, topmost zIndex winning), then empty terrain — and performs one store write. Box drags and
  clicks therefore need no tap suppression: the view installs no building tap handler, nothing else
  competes for left clicks, and surrounding visuals need no Pixi `eventMode` opt-outs.
  Clicks hit-test nearest live unit screen points (peons map to their parent session), shift-click toggles
  membership, empty terrain/`Escape`/Clear selection clears indicators and summaries. Selection lives in
  `useWorld` (`selectedSessionIds` with the first id as primary, and `controlGroups`) and is pruned on
  snapshot and `hero-removed`; execution snapshots/commands never change selection.
- **Control groups and shortcuts**: `packages/client/src/shortcuts.ts` maps Ctrl+1–9 (ignoring Meta/Alt/Shift
  combinations) to assign the current selection and 1–9 to recall a group, outside editable targets,
  dialogs and without hijacking browser shortcuts inside text inputs. The store returns whether an
  assignment or recall changed something, and `preventDefault` is called only then (and for Escape only
  when a selection exists), so inactive shortcuts stay available to the browser. Arrow keys resolve to a
  pan action in the same pure shortcut table and move the camera through `GameView.panBy` with the same
  clamping as drag pan. Editable elements (`input`, `textarea`, `select`, `contenteditable`,
  `role=textbox/combobox`) and focus inside a `[role=dialog]` ignore game shortcuts; Escape clears selection
  when no dialog owns the key.
- **Command capability panel**: `packages/client/src/command/capabilities.ts` derives categories from the
  server's agent and provider descriptors: `managed` (`real`), `demo-only` (`simulated`), `observed`
  (observation-only) and `unsupported` (unknown provider or missing action). It also owns the pure
  cancel/retry task-command policy (`TASK_COMMAND_SPECS`, `taskActionFor`) shared by task views and the
  command client, plus one pure `planAssignment(capabilities)` decision used by both panel enablement
  and the dispatcher. `summarizeSelection(capabilities)` returns the panel's category list (including
  `unsupported` when any action is unsupported) and that plan. `CommandPanel.tsx` uses one category
  list and one capability display table (`label`, `hint`, optional header badge), shows selected chips,
  disabled controls with reasons for unsupported/observed units, and visible simulated-execution labels.
  Observation mode remains monitoring-only and has no simulation banner.
- **Command ledger and transport**: `@agent-citadel/shared` owns `parseCommandSocketMessage` next to
  `validateCommandEvent` and `commandIdOf`; `ws.ts` forwards validated messages, so command events are
  validated once at the wire. `command-store.ts` keeps a bounded client-side ledger keyed by `commandId`
  (receipts, task states, agent registrations, resync snapshots/deltas) with errors bounded separately,
  applying typed events through a plain reducer. Each `SubmissionRecord` stores one required envelope and
  a discriminated `status` whose receipt exists only on `via: 'receipt'` variants: `pending`,
  `acknowledged` (`via: 'receipt' | 'resync'`), or `rejected` (`via: 'receipt' | 'world-reset' | 'wire-error'`);
  readers narrow with `'receipt' in status`. Reconcile moves pending to resync acknowledgment;
  pending outbox and trimming filter `status.kind === 'pending'`; a `command-error` carrying a
  `commandId` records a wire-error rejection and drops that submission from the pending outbox. No
  terminal state or provider receipt is invented.
  `command-client.ts` subscribes on socket open, sends versioned envelopes, and reuses pending identical
  assignments through one `findPendingSubmission` lookup (one dedupe mechanism, no module-level
  mutable click timer). Reconnect sends `sinceRevision` with the last `worldId`; `CommandGateway.resync`
  takes the validated `ResyncRequest`, derives the `connect`/`request` telemetry reason itself, serves a delta only when the world matches and
  otherwise a full snapshot (a restarted server is a new world and stale tasks/acknowledged history do
  not carry over). Still-pending submissions are resent with the identical envelope/`commandId` after
  resync so server idempotency keeps one task/run. `task-view.ts` builds ordered pending → acknowledged →
  queued → running → terminal steps from the status union and attaches cancel/retry actions only when
  capability and task state allow. `TaskView` carries key, task, submission, sessionId, phase, steps,
  action, actionable, providerId, execution, prompt, agentId and actionCapability; `TaskRow` is a pure
  renderer whose only subscription is the hero title. `handleSocketClose` takes the sender identity and
  clears only that transport, so a stale socket close cannot detach a newer connection.
- **Demo CLI hooks**: `packages/server/src/cli-args.ts` adds `--command-ms <ms>` (simulated run duration)
  and `--fail-first-task` (demo-only fault: attempt 1 fails, retry succeeds), threaded into `startServer`'s
  `DemoProviderAdapter`. Both flags require `--demo`, rejected by CLI config assembly and `startServer`
  outside demo mode. These configure simulated execution only; no real adapter or network call exists.
- **Observation E2E fixture**: an isolated HOME with one Claude-format transcript verifies the existing
  watcher/state machine still renders the agent, and the command panel labels it observed with assignment
  disabled.
