# Project state

Last updated: 2026-12-17 (Phase 0A baseline complete).

## Summary

- Phase 0A (baseline fork and reproducible project): **complete and verified**.
- Current phase: Phase 0B evaluation harness is next; Phase 0C engine/creative research may run in
  parallel after 0A. No implementation beyond upstream exists yet.
- Repository: local fork of `agentsmill/age-of-agents` at commit
  `a6f22316e36b43b1e136029d7b972731e352ad19` (v0.8.1), read-only `upstream` remote, local branch `main`.
- Visual baseline: both fantasy and sci-fi themes render and switch through the toolbar in the demo.
- No production engine migration, metered execution, paid credits, publishing or maintainer contact has
  happened.

## Verified baseline facts

- `npm ci` from clean checkout: exit 0 after resolving the 0.8.0 → 0.8.1 lockfile version drift
  (2 lines changed). 351 packages installed.
- Root `npm run build`: exit 0 (`dist/web/` + `dist/cli.js` 183.2 kB). Client and shared typecheck pass.
- Server-only `npm run build -w @agent-citadel/server`: fails on pre-existing `TS7006` at
  `packages/server/src/server.ts:181`.
- `npm test`: 91 files, 567 tests passed (55 server files / 338 tests; 36 client files / 229 tests).
- `npm run demo`: starts demo server (127.0.0.1:8123, `/health` `{"ok":true,"demo":true}`) and Vite client
  (`http://localhost:5173`); both ready ~823 ms after spawn; screenshots captured for fantasy and sci-fi at
  1440x900; page had one console error (404 `/favicon.ico`) and PixiJS cache-key warnings after theme switch.
- Baseline measurements (this Mac mini, Apple M4, 16 GB, macOS 27.2.1, Node 22.22.3, Chrome 159):
  server/client process tree RSS 547.3 MB after startup (488.7 MB after capture); Chrome tree 904.4 MB;
  JS heap 18.9 MB (fantasy) / 28.7 MB (sci-fi); headless rAF average 15.1 FPS (fantasy) / 16.9 FPS
  (sci-fi), p95 116.8 / 116.7 ms. A first capture measured 587/604 ms startup, 550.5/461.2 MB RSS,
  909.8 MB Chrome, 18.5/23.7 MB heap and 16.1/15.8 FPS; run-to-run variation is recorded in EVALUATION.md.
  See `EVALUATION.md` for method and caveats.
- Assets: 126 files, 1.7 MB under `packages/client/public/assets` (fantasy, scifi, emblems); LICENSE art
  notice and `assets-manifest.json` intact.

## Pre-existing defects (baseline, unfixed)

1. `TS7006` server typecheck failure at `packages/server/src/server.ts:181` under server workspace build.
2. Lockfile version drift 0.8.0 vs 0.8.1 (resolved in this fork; upstream issue #15 remains).
3. `npm audit`: 30 vulnerabilities (8 moderate, 16 high, 6 critical) in transitive dependencies.
4. Upstream issue #13: loopback token `/session-token` trust limitation (preserved, not fixed).
5. No E2E, visual regression or performance test suites upstream.
6. Demo mode not visibly labelled in the client UI.
7. Demo timeline uses wall-clock timers with fixed 2 heroes + 1 peon; not a seeded deterministic simulator.
8. Root build does not typecheck server workspace sources.
9. Demo page logs 404 for `/favicon.ico`.
10. PixiJS logs duplicate `[Cache] already has key` warnings for `fable-default` sprite frames after a
    theme switch in the demo.

## Immediate next steps

1. Phase 0B: seeded deterministic simulator and evaluation harness (5/20/100/500 agents, fault injection,
   Playwright E2E, visual regression, performance benchmarks and gates) with baseline results at 20/100/500.
2. Phase 0C (parallel): engine bake-off and creative MCP evaluation with no product change and no paid
   credits.
3. Phase 1/2 after 0B: typed command/orchestration core, then playable demo RTS interactions closing
   MVP-01–08. Phase 3 real execution stays blocked on explicit approval.

## Evidence paths

Raw Phase 0A evidence in the task evidence folder (not committed): `install.log`, `install-ci.log`,
`typecheck-build.log`, `tests.log`, `baseline-measurements.json`, `baseline-fantasy.png`,
`baseline-scifi.png`, `demo-run.log`. Source commit: `a6f22316e36b43b1e136029d7b972731e352ad19`.
