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

The page is an iOS 26-style dark Liquid Glass HUD with one vertical capsule bar per
account silo. Four luminous wallpaper orbs refract through a rounded floating HUD
pill and detached details drawer. A compact Clear/Tinted glass control persists the
preferred contrast treatment, while reduced-transparency and reduced-motion system
settings replace refraction and spring movement with opaque, still surfaces. A shared
liquid selection lens follows the active silo into the responsive two-row layout.
At 800px and below, the eight silos wrap into two rows of four with a repeated
percentage axis and no horizontal page scroll. Each bar
shows normalized weekly usage: consumed quota when an allowance is known,
usage versus that harness's own historical weekly average when the comparison
is reliable, or its share of trailing seven-day usage across the listed silos.
A balance-only source shows its available balance instead of a percentage. The
label below each bar gives its observation state and raw context such as credits,
trailing tokens, idle, unread, or `no snapshot`. Select a bar to open the single shared
details drawer for allowance provenance, normalization basis, reading/reset age,
seven-day sessions and tokens/cost, token classes by model, errors, and notes.
Models with zero total tokens are collapsed behind an accessible show/hide row.
Re-select it, click outside, or press Escape to close; Left/Right Arrow moves
between bars. The open drawer survives the 30-second refresh.

Flags: `--opencode-db`, `--codex-dir`, `--claude-dir` (repeatable), `--label` (applies when exactly one source flag is given).

## Config (per machine, all paths are placeholders)

```json
{"accounts":[
 {"id":"opencode-main","label":"OpenCode","harness":"opencode","dbPath":"/path/to/opencode.db","optIn":true,
  "copilotQuota":{"tokenEnvVar":"COPILOT_QUOTA_TOKEN"},
  "declared":{"windows":[{"windowRef":"monthly","remainingPct":42,"resetAt":"2027-01-01T00:00:00Z","declaredAt":"2026-12-26T12:00:00Z"}]}},
 {"id":"codex","label":"Codex","harness":"codex","codexDir":"/path/to/codex","optIn":true},
 {"id":"claude-a","label":"Claude A","harness":"claude","claudeDir":"/path/to/claude-account-a","optIn":true},
 {"id":"claude-b","label":"Claude B","harness":"claude","claudeDir":"/path/to/claude-account-b","optIn":true},
 {"id":"grok-bot-1","label":"Grok Bot -1","harness":"snapshot","snapshotPath":"/path/to/grok-bot-1-snapshot.json","optIn":true},
 {"id":"google","label":"Google","harness":"google","snapshotPath":"/path/to/google-snapshot.json","optIn":true},
 {"id":"flora","label":"Flora","harness":"flora","optIn":true}
]}
```

## Adapters

| Harness | Reads | Exposes | Unavailable |
|---|---|---|---|
| `opencode` | `session` table of the SQLite DB (read-only) | tokens by class, cost, provider/model, sessions, activity | allowance (unless declared) |
| `codex` | `<codexDir>/sessions/**/*.jsonl` (read-only, recursive) | tokens by class (last cumulative snapshot per session, summed across sessions), model, sessions, latest `rate_limits`: credit balance (exact, e.g. `9,117.17 credits`, or `Unlimited`), plan badge, rolling `primary`/`secondary` windows as `observed` remaining % | percentage from a credit balance (no ceiling is known) |
| `claude` | `<claudeDir>/projects/**/*.jsonl` (read-only, recursive) | assistant `message.usage` deduped by `message.id` (fallback `uuid`, last occurrence wins), tokens by model, sessions by `sessionId` | allowance (unless declared) |
| `snapshot`, `grok-bot`, `google`, `flora` | exactly the configured `snapshotPath` JSON file | plan, remaining or used percentage, reset/observation time, provenance, credits, and trailing/daily tokens | the entire row when the path is absent, unreadable, invalid, or has no usable fields |
| Copilot quota (optional, on any account) | `GET https://api.github.com/copilot_internal/user` | `quota_snapshots` as `observed` windows with reset date; unlimited/no-quota snapshots are noted, not shown as %| everything if not configured or the request fails |

Only event type, timestamps, ids for dedupe, model names, token counts and rate-limit/credit fields are used.
Prompt or message text, titles, directories and cwd are never extracted or output. Credential files
(`auth.json`, `.credentials.json`) are never opened.

Token classes: `input`, `output`, `reasoning`, `cacheRead`, `cacheWrite`. For Codex, `input` is
`input_tokens` minus cached and cache-write tokens, and `output` is `output_tokens` minus reasoning tokens, so
the classes do not overlap. Claude has no `reasoning` class. Weekly totals include all five classes, including caches.

### Local JSON snapshots

The generic snapshot adapter is harness-agnostic. Use `harness: "snapshot"`; `grok-bot`, `google`, and `flora`
are aliases with identical behavior. Each opted-in entry may set `snapshotPath` to one local JSON file with
any of these optional fields:

```json
{"plan":"plan name","usedPct":25,"remainingPct":75,"resetAt":"2027-01-01T00:00:00Z","observedAt":"2026-12-26T12:00:00Z","provenance":"observed","credits":{"balance":19.14,"currency":"USD"},"spendStatus":"unavailable","spendReason":"entitlement_missing","weeklyTokens":5000,"daily":{"2026-12-26":5000}}
```

`remainingPct` takes precedence over `usedPct`; either valid value creates a weekly quota window. `credits` may
also be a number. A `credits.currency` value of `USD` displays the balance with a dollar sign and two decimals;
other balances display as credits. A readable balance-only snapshot uses `balance` mode: its top label is the
available balance, its neutral open-top bar has no percentage scale, and optional `spendStatus`/`spendReason`
fields explain unavailable spend reporting without implying zero spend. `weeklyTokens` is assigned to the observation's UTC date when `daily` is absent. Snapshot
provenance is `observed` or `declared`, defaulting to `declared`. The adapter reads only `snapshotPath` and never
scans its directory. A missing path or file, unreadable/invalid JSON, or a snapshot with no usable fields produces
an unavailable row: the HUD displays `Fog` above a muted hatched 2px floor and `no snapshot`, never `0%`. That row
is excluded from the share denominator.

### Copilot quota (network, opt-in)

A request is made only if the account has `optIn: true`, `copilotQuota.tokenEnvVar` is a non-empty string, and that
environment variable is set. Otherwise no request is made and a note says why (the variable name may be shown, never
its value). `gh` and credential files are never used. The request has a 5 s timeout; results are cached per account
in memory for 60 s (failures for 10 s). On any failure the row shows `Allowance unavailable` with a status note.
`--check-signals` reports only configured yes/no and env var set yes/no and never fetches.

## Normalized weekly usage

Every account has `normalizedWeekly` with a mode, exact percentage, drawn percentage capped at 100, basis label, and
trailing seven-day token total. The modes are selected in priority order:

- `quota`: consumed percentage (`100 - remainingPct`) from a real observed or declared allowance. A Codex credit balance alone is not a quota.
- `baseline`: trailing seven-day tokens divided by the average of prior consecutive seven-day buckets. It is displayed only with at least two prior buckets and a result at or below 150%. Empty prior buckets count and the current trailing window does not.
- `share`: fallback when there are fewer than two prior buckets or the own-baseline result exceeds 150%, using the account's trailing tokens divided by the total across listed accounts with token data. The computed baseline tokens, bucket count, percentage, and skip reason remain in API metadata. Unavailable snapshot rows are excluded. A zero denominator produces 0% for readable sources.
- `balance`: a known available balance with no quota percentage and no token data. It displays the balance and a neutral open-top bar rather than implying percentage usage.

The API retains UTC daily usage for diagnostics, but the rendered HUD and drawer do not show a per-day chart.

## Privacy model

- The registry is empty by default. Only entries with `optIn: true` (or an explicit source flag) are listed or opened.
- No filesystem scanning outside an opted-in directory, no auto-discovery.
- All reads are read-only. Missing or unparsable sources show status `unavailable` with a short reason that omits paths.
- The server binds to `127.0.0.1` only. No MCP, no model calls, nothing metered; the only network call is the opt-in Copilot quota request.

## Signal-check findings

OpenCode's local DB exposes session usage: tokens by class (input, output, reasoning, cache read,
cache write), recorded cost, provider/model, and timestamps. It does not store quota, allowance,
remaining percentage, or reset windows, so allowance shows as unavailable while the chart uses baseline or share normalization
unless the operator declares it. Declared values carry provenance `declared` and decay to `Stale`
after the threshold; stale or unavailable readings never produce a recommendation.

## Tests

```bash
node --test tools/credit-hud/test/*.test.mjs
```
