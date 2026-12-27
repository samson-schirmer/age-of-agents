# Credit HUD (Cut 1: standalone, read-only)

A zero-dependency local page that shows, per opted-in account, observed usage and
(only if you declare it) allowance. Advisory only; it never routes work.
Requires Node >= 22.5 (uses built-in `node:sqlite`). No install or build step.

## Usage

```bash
node tools/credit-hud/credit-hud.mjs serve --config /path/to/credit-hud.json
node tools/credit-hud/credit-hud.mjs serve --opencode-db /path/to/opencode.db --label main --port 8791
node tools/credit-hud/credit-hud.mjs serve --codex-dir /path/to/codex --claude-dir /path/to/claude-account-a --claude-dir /path/to/claude-account-b
node tools/credit-hud/credit-hud.mjs --check-signals --opencode-db /path/to/opencode.db [--json]
node tools/credit-hud/credit-hud.mjs --help
```

Open `http://127.0.0.1:8791/`. `/api/hud` returns the JSON the page renders.
`CREDIT_HUD_CONFIG=<path>` may replace `--config`; `--stale-after-min` (default 15) sets reading-age decay.

The page is a compact top HUD whose account silos form a side-by-side vertical
bar chart: tank, one-line account/state label, then one-line value/activity.
Known allowances fill bottom-up as percent remaining; credit balances use an
open, dashed-cap tank because no ceiling is known; unavailable allowances use a
hatched `Fog` tank and never imply zero percent. Select a silo to open the single
shared details drawer for allowance provenance, reading/reset age, UTC daily
usage scaled to that account's own seven-day peak, token classes by model,
errors, and account notes. Re-select it, click outside, or press Escape to close;
Left/Right Arrow moves between silos. Accounts remain separate and the open
drawer survives the 30-second refresh.

Flags: `--opencode-db`, `--codex-dir`, `--claude-dir` (repeatable), `--label` (applies when exactly one source flag is given).

## Config (per machine, all paths are placeholders)

```json
{"accounts":[
 {"id":"opencode-main","label":"OpenCode","harness":"opencode","dbPath":"/path/to/opencode.db","optIn":true,
  "copilotQuota":{"tokenEnvVar":"COPILOT_QUOTA_TOKEN"},
  "declared":{"windows":[{"windowRef":"monthly","remainingPct":42,"resetAt":"2027-01-01T00:00:00Z","declaredAt":"2026-12-26T12:00:00Z"}]}},
 {"id":"codex","label":"Codex","harness":"codex","codexDir":"/path/to/codex","optIn":true},
 {"id":"claude-a","label":"Claude A","harness":"claude","claudeDir":"/path/to/claude-account-a","optIn":true},
 {"id":"claude-b","label":"Claude B","harness":"claude","claudeDir":"/path/to/claude-account-b","optIn":true}
]}
```

## Adapters

| Harness | Reads | Exposes | Unavailable |
|---|---|---|---|
| `opencode` | `session` table of the SQLite DB (read-only) | tokens by class, cost, provider/model, sessions, activity | allowance (unless declared) |
| `codex` | `<codexDir>/sessions/**/*.jsonl` (read-only, recursive) | tokens by class (last cumulative snapshot per session, summed across sessions), model, sessions, latest `rate_limits`: credit balance (exact, e.g. `9,117.17 credits`, or `Unlimited`), plan badge, rolling `primary`/`secondary` windows as `observed` remaining % | percentage from a credit balance (no ceiling is known) |
| `claude` | `<claudeDir>/projects/**/*.jsonl` (read-only, recursive) | assistant `message.usage` deduped by `message.id` (fallback `uuid`, last occurrence wins), tokens by model, sessions by `sessionId` | allowance (unless declared) |
| Copilot quota (optional, on any account) | `GET https://api.github.com/copilot_internal/user` | `quota_snapshots` as `observed` windows with reset date; unlimited/no-quota snapshots are noted, not shown as %| everything if not configured or the request fails |

Only event type, timestamps, ids for dedupe, model names, token counts and rate-limit/credit fields are used.
Prompt or message text, titles, directories and cwd are never extracted or output. Credential files
(`auth.json`, `.credentials.json`) are never opened.

Token classes: `input`, `output`, `reasoning`, `cacheRead`, `cacheWrite`. For Codex, `input` is
`input_tokens` minus cached and cache-write tokens, and `output` is `output_tokens` minus reasoning tokens, so
the classes do not overlap. Claude has no `reasoning` class. Weekly tokens per day are the sum of all five classes
(cache classes included) and each day also carries the per-class split.

### Copilot quota (network, opt-in)

A request is made only if the account has `optIn: true`, `copilotQuota.tokenEnvVar` is a non-empty string, and that
environment variable is set. Otherwise no request is made and a note says why (the variable name may be shown, never
its value). `gh` and credential files are never used. The request has a 5 s timeout; results are cached per account
in memory for 60 s (failures for 10 s). On any failure the row shows `Allowance unavailable` with a status note.
`--check-signals` reports only configured yes/no and env var set yes/no and never fetches.

## Weekly usage (per account)

Every row has `weekly`: 7 UTC calendar days ending today, each `{date, tokens, sessions}` (plus `classes`). All dates are UTC.
Days are attributed as follows: OpenCode by the session's last-activity date; Codex tokens by per-event deltas of the
cumulative counter on the event's date, sessions by last-activity date; Claude deduped messages by their own timestamp, sessions by last-activity date.

- `relative` mode (default): bars scaled to that account's own 7-day peak, labeled `7d relative (scaled to own peak)`.
  With no usage it shows flat bars and `no usage in last 7 days`. This is never a share of quota.
- `quota` mode: only when the account has a real observed or declared window (Copilot snapshot, Codex rolling window,
  declared window). Shows `Quota window: N% remaining`, plus pacing (used % vs elapsed fraction of the window) when the
  window length and reset are known. A Codex credit balance alone is not a ceiling, so it stays `relative`.

Accounts are never pooled.

## Privacy model

- The registry is empty by default. Only entries with `optIn: true` (or an explicit source flag) are listed or opened.
- No filesystem scanning outside an opted-in directory, no auto-discovery.
- All reads are read-only. Missing or unparsable sources show status `unavailable` with a short reason that omits paths.
- The server binds to `127.0.0.1` only. No MCP, no model calls, nothing metered; the only network call is the opt-in Copilot quota request.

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
