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

## Presentation boundary

PixiJS remains the initial renderer and is replaceable behind the world projection. Renderer evaluation
(PixiJS vs one web 3D candidate vs Unity 6 when available without purchase) runs in an isolated experiment
and needs product-owner approval before any production migration. Dependencies point inward: shared <->
server orchestration; client depends on shared contracts and a renderer-independent projection only.
