# Credit HUD (Cut 1: standalone, read-only)

A zero-dependency local page that shows, per opted-in account, observed usage and
(only if you declare it) allowance. Advisory only; it never routes work.
Requires Node >= 22.5 (uses built-in `node:sqlite`). No install or build step.

## Usage

```bash
node tools/credit-hud/credit-hud.mjs serve --config /path/to/credit-hud.json
node tools/credit-hud/credit-hud.mjs serve --opencode-db /path/to/opencode.db --label main --port 8791
node tools/credit-hud/credit-hud.mjs --check-signals --opencode-db /path/to/opencode.db [--json]
node tools/credit-hud/credit-hud.mjs --help
```

Open `http://127.0.0.1:8791/`. `/api/hud` returns the JSON the page renders.
`CREDIT_HUD_CONFIG=<path>` may replace `--config`; `--stale-after-min` (default 15) sets reading-age decay.

Config:

```json
{"accounts":[{"id":"opencode-main","label":"OpenCode","harness":"opencode","dbPath":"/path/to/opencode.db","optIn":true,
 "declared":{"windows":[{"windowRef":"monthly","remainingPct":42,"resetAt":"2027-01-01T00:00:00Z","declaredAt":"2026-12-26T12:00:00Z"}]}}]}
```

## Privacy model

- The registry is empty by default. Only entries with `optIn: true` (or a `--opencode-db` flag) are listed or opened.
- No filesystem scanning, no auto-discovery, no credential files or tables.
- The SQLite file is opened read-only and only aggregate columns of the `session` table are selected
  (no title, directory or slug).
- The server binds to `127.0.0.1` only. No network calls, no MCP, no model calls, nothing metered.

## Signal-check findings

OpenCode's local DB exposes session usage: tokens by class (input, output, reasoning, cache read,
cache write), recorded cost, provider/model, and timestamps. It does not store quota, allowance,
remaining percentage, or reset windows, so allowance shows as `Allowance unavailable` (hatched fog, never `0%`)
unless the operator declares it. Declared values carry provenance `declared` and decay to `Stale`
after the threshold; stale or unavailable readings never produce a recommendation.

## Tests

```bash
node --test tools/credit-hud/test/*.test.mjs
```
