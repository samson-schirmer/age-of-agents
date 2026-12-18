# Age of Agents — project guidance

This repository is a local fork of [agentsmill/age-of-agents](https://github.com/agentsmill/age-of-agents) at commit
`a6f22316e36b43b1e136029d7b972731e352ad19` (v0.8.1, July 22 2026). Upstream is kept as a read-only remote
(`upstream`, push URL disabled); no automatic upstream pulls are configured.

The product goal is an operational real-time-strategy experience for managing real AI agents, built on
the existing Age of Agents realm. The long-term visual benchmark is modern Age of Mythology: Retold; the
current fantasy and sci-fi themes are the visual baseline and must be preserved.

## Starting point for a newcomer

Node 22+ and npm are required. From a clean checkout:

```bash
npm ci            # deterministic install (works with the resolved lockfile; see EVALUATION.md)
npm run build     # client typecheck + Vite build, then esbuild server/CLI bundle into dist/
npm test          # server + client Vitest suites (unit, property, contract, gate tests)
npm run demo      # seeded simulator demo on 127.0.0.1:8123 plus Vite client on http://localhost:5173
npm run test:e2e  # build, Playwright E2E and visual baseline comparison
npm run bench     # fresh 20/100/500-agent benchmark result (node eval/benchmark.mjs)
npm run bench:gate # benchmark compared against docs/command-mode/baselines/benchmark-baseline.json
npm run sim:replay -- --help # deterministic trace/replay/coverage CLI
```

Demo mode is synthetic and takes no credentials. `npm run dev` watches real local transcripts instead.
The server binds to `127.0.0.1` only. The package is published upstream as `age-of-agents`; this fork keeps
the upstream package names and workspace layout for now.

Typecheck: `npm run build -w @agent-citadel/client` and `npm run build -w @agent-citadel/shared` pass.
`npm run build -w @agent-citadel/server` (its own `tsc --noEmit`) currently fails on a pre-existing upstream
error, `TS7006` at `packages/server/src/server.ts:311`; the root `npm run build` does not run server `tsc`
and passes. Recorded as a baseline defect in `docs/command-mode/EVALUATION.md`.

## Layout

- `packages/shared` — WebSocket protocol types (`GameEvent`, snapshots) and port constants.
- `packages/server` — Fastify + `ws` + opt-in SQLite server: transcript watchers, state machine, hooks,
  deterministic simulator (`src/simulator/`), optional beta Claude Agent SDK launch path.
- `eval/`, `e2e/`, `playwright.config.ts` — benchmark runner and regression gate, Playwright E2E and
  visual regression suites; baselines live in `docs/command-mode/baselines/`.
- `packages/client` — Vite 6 + React 19 + PixiJS 8 + zustand client: realm, HUD, side panel, minimap,
  theme switch (fantasy and sci-fi), all i18n (English, Polish, Italian).
- `packages/client/public/assets` — 126 bundled PixelLab-generated asset files (1.7 MB), released under
  the same MIT terms as the code; `assets-manifest.json` and `scripts/download-assets.mjs` are an optional
  helper for local third-party packs that are never committed.
- `LICENSE`, `README.md`, `assets-manifest.json` — upstream notices and provenance; keep them intact.

## Project memory

`docs/command-mode/` holds the concise persistent context. Load only what your task needs:

- Everyone: `PRODUCT_VISION.md`, `PROJECT_STATE.md`, `DECISION_LOG.md`.
- Implementers: `ARCHITECTURE.md`, `PRD.md`, `ROADMAP.md`, `EVALUATION.md`, `BACKLOG.json`.
- Leads: `INFINITARY_HANDOFF.md`, `CONSTRAINT_REGISTER.md`, `PROJECT_MANIFEST.json`.
- Specialists: `AGENT_INTEGRATIONS.md`, `CREATIVE_PIPELINE.md`, `CONTRIBUTING_STRATEGY.md`.

Keep these documents synchronized with implementation. Update `EVALUATION.md` after benchmark runs,
`CONSTRAINT_REGISTER.md` when the bottleneck changes, `DECISION_LOG.md` after architectural decisions,
`AGENT_INTEGRATIONS.md` after capability verification, `PRD.md` after approved requirement changes and
`PROJECT_STATE.md` after each milestone.

## Rules and boundaries

- Preserve the upstream `LICENSE` (MIT plus PixelLab art-assets notice), `README.md`, asset manifest and
  asset provenance. Use original art only; never commit proprietary game assets or third-party asset packs
  whose licenses forbid redistribution.
- Keep the server loopback-only and preserve session-token, origin-allowlist, permission-prompt and
  pending-question behaviour. Never bypass permissions or put secrets or sensitive transcripts in code,
  logs, commits or external services.
- No metered provider runs, paid API calls, creative credits, purchases, remote resource creation,
  publishing, upstream maintainer contact, PRs or issues without explicit approval from the product owner.
- Do not invent provider APIs or claim unverified capabilities; verify official interfaces first.
- Tests and evaluation come before substantive feature work. Run real build/test commands and report
  evidence, including pre-existing defects separately from regressions.
- Read-only upstream remote: do not push to `upstream`. Keep local changes on local branches.
