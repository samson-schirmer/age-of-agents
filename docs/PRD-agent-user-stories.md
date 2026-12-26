# PRD: Agent-POV Coordination Layer & Human Pull-Engagement HUD

- **Target path:** `docs/PRD-agent-user-stories.md`
- **Project:** `age-of-agents` (non-intrusive companion / coordination layer)
- **Date:** 2026-12-26
- **Status:** Draft v5 — Draft v4 tightened after the Council review (Claude Opus 5.6 + Astra 6.3). Pending product-owner sign-off. Documentation only; nothing built.
- **Owner:** Product (with Engineer technical boundaries & Designer spatial/visual spec)

---

## 1. Answer First & Core Thesis

**Agents do not need to "live in" a 2D pixel-art map.** For coding work, structured coordination is expected to cost fewer tokens than visual or spatial navigation. That visual layer is human-POV observability.

**Positioning:** `age-of-agents` is a **coordination and observability layer across harnesses**. It sits beside each harness and does not replace one: each harness keeps its own sandbox, tools, credentials, and native permissions, and `CommandGateway` stays the single execution authority for managed work. This PRD does not position AoA as a "meta-harness" that owns execution.

**Real product-agent fit lives one layer down:** keep `age-of-agents` as a companion and add a **writable, structured shared-state layer** (a local `127.0.0.1` JSONL/SQLite sidecar, reached through two coarse tools or a thin CLI). Agents read and write it at defined pull points. The map is a projection of that state for the human.

**Why the map still matters to agents (Pull-Engagement Thesis):** When an agent blocks on a human decision, latency depends on whether the human checks in and acts, *and* on whether the blocked agent actually resumes afterward. If approvals feel like inbox triage, they sit unread and agents stall. The AoE map is a candidate way to create **pull-engagement**: let already-authorized routine work proceed quietly, keep required permissions visible where they are raised, and surface only high-leverage strategic commands so the human wants to check the realm and unblock the highest-impact work first.

**Three separate bets.** This PRD contains three independently uncertain bets, and each gets its own gate:
1. Local account-allowance signals are accurate enough to change routing.
2. Structured coordination saves more tokens than it costs, compared with a shared markdown file.
3. A strategic map improves human responsiveness beyond a filtered, ranked plain list.

Failure of one bet does not kill the others.

---

## 2. Problem

When running multiple coding agents across different harnesses (Claude Code, Codex CLI, OpenCode, Koda, local LLMs) on overlapping repositories, two failures repeat. First, agents work blind to each other's live state: they collide on the same files, repeat dead-end approaches another session already tried, miss upstream changes mid-task, and hit quota cutoffs mid-change without leaving a clean handoff. Second, when an agent genuinely needs a human decision, that request drowns in noisy terminal prompts and chat scrollback—so the human disengages, approvals pile up, and high-value work stalls. Even after a human answers, a blocked session may have ended its turn, so the answer alone does not restart the work.

A successful solution gives agents a fast, low-token structured state bus pulled at defined points, gives blocked work an explicit resume path, and turns the human's second-monitor map into a high-signal strategic command surface that measurably shortens the time from "blocked" to "useful work continued."

---

## 3. Who It Is For (Two Customers, Separate Definitions of Good)

| Customer | Context | What "good" looks like | Fear / Failure Mode |
|---|---|---|---|
| **AI Coding Agents** (Claude Code, Codex, OpenCode, Koda) | Multi-session, multi-harness work across shared local repos | Cheap, structured reads/writes at defined pull points (target <=200 tokens per delta) that surface collisions, dead ends, stale context, and quota pressure, plus a recorded decision they can consume when resumed | Token bloat from chatty polling/ticks, heavy tool-schema tax, brittle hooks, schema overhead exceeding savings, or mandatory visual/spatial navigation |
| **Human Operator / Commander** | Managing several concurrent agents across projects from a second monitor | Glanceable account/quota truth and an engaging map that surfaces only strategic decisions worth making—never a wall of routine prompts—and shows whether the work actually resumed | Alert fatigue, decorative metrics that hide real quota limits, another inbox that feels like a chore to open, or approvals that look resolved while the agent stays stopped |

- **Not for (in this PRD):** Autonomous unattended agent swarms that self-wake on timers, spend metered credits without approval, or merge/deploy without human sign-off.
- **Current solution:** Passive transcript observation (`HeroSnapshot` over `/ws`), terminal scrollback, ad-hoc markdown notes, and manual checking of each provider's usage screen.
- **Why switch:** Faster end-to-end unblocking (ranked strategic decisions with context, a recommendation, and an explicit resume), fewer wasted tokens on collisions/dead ends, and accurate per-account quota visibility before a cutoff hits.
- **Confidence:** *Guessing* on human pull-engagement (no evidence yet). *Guessing* on credit visibility until Cut 1 shows which local allowance signals exist. *Guessing* on whether a coordination sidecar beats a simple shared markdown file on net tokens per successful task.

---

## 4. Leap-of-Faith Assumptions

1. **Pull-engagement assumption (Value — human):** Filtering to high-leverage blockers and presenting them on the AoE map cuts **median effective unblock latency** (request to first confirmed useful continuation) compared with the current terminal/chat workflow, and compared with the same filtered decisions in a plain list. Check-in rate is a secondary signal.
2. **Net-token assumption (Value — agent):** Reading compact structured deltas at defined pull points saves more tokens (via prevented collisions, dead ends, and stale work) than the tool schema and injected state cost.
3. **Observability assumption (Feasibility):** Local harness state exposes enough real allowance/reset signals (with explicit provenance and fog for unknown) to prevent surprise cutoffs without polling remote billing APIs. Not yet verified.
4. **Resume assumption (Feasibility):** A blocked session can be resumed by an explicit, human-approved path (a copyable resume command before managed execution exists) without automatic wake-ups.

---

## 5. Architecture & Non-Intrusive Boundaries

Grounded in `samson-schirmer/age-of-agents` (`main`, Phase 1 `CommandGateway` + Phase 2 contextual command panel):

- **Non-intrusive sidecar (zero disruption to observation WS):** `age-of-agents` has no MCP server today and keeps observation clients untouched via opt-in `command-subscribe`. Run the coordination sidecar and its local JSONL/SQLite store on `127.0.0.1`. Observation stays read-only. Operator decisions, when a HUD exists, use a separate authenticated, opt-in coordination feed (for example `coordination-subscribe` or a sidecar endpoint); existing `/ws` clients receive no new messages. Agents never depend on the PixiJS renderer, and `HeroSnapshot` is not changed for these experiments. Do not interrupt the core repo roadmap (Phase 2 review -> Phase 3 behind metered approval -> Phase 5 resource economy).
- **State ownership:** The sidecar owns advisory coordination records: leases, dead-end records, decisions, and handoffs. `CommandGateway` stays authoritative for managed execution. A recorded decision does not imply any execution capability. `CommandGateway` v1 (`assign-task | cancel-task | retry-task`) stays untouched through Cuts 1–2 and is not extended without a separately reviewed, capability-gated change. Any future execution bridge is its own decision.
- **Runtime state lives outside every repository:** Store sidecar state in a per-user state directory outside all repos, with owner-only permissions, retention limits, and redaction. Do not place it beside `.beads/` or `graphify-out/` inside a working tree, where diffs, paths, error text, and handoffs could be committed. Key repositories by a canonical identity shared across worktrees. Public fixtures and screenshots are synthetic.
- **Compact agent surface to protect token budget:** Exposing 9+ fine-grained MCP tools pays tool-schema overhead on every turn. Expose the coordination surface as **2 coarse MCP tools** (`coord_pull` and `coord_write`, typed by `op` / requested slices) **or a thin local CLI**. Prototype the CLI first, because it works across harnesses without tool registration, and benchmark it against the two coarse tools on real schema, argument, response, and invocation cost. Fewer tools are not automatically cheaper if each carries a large union schema. Operations stay typed internally. `coord_write` returns lease grants and denials synchronously.
- **Pull at defined points, never push-wake ticks:** Idle CLI sessions cost zero tokens, and MCP tools cannot initiate a model turn. A 5–15 s wake tick burns tokens for nothing. Agents pull at task start, before the first write to a new set of paths, and before commit or handoff—not only at turn start, since one autonomous turn can run long and touch many files. Each harness gets a documented adapter: a native hook where one exists and is shared safely, otherwise an instruction plus the CLI. Delivery is best-effort, and pull compliance is reported per harness.
- **Capability-based adapter contract (on paper only; no shared-type edits yet):** Onboarding a new harness is described by the capabilities it declares, not by how it connects. This extends the semantics of the existing `ProviderCapabilities` descriptor (`observe`, `launch`, `assignTask`, `cancelTask`, `retryTask`, `streamEvents`, `approvals`, `usage`) without changing shared types during these experiments.
  - **Split `approvals`:** `approvals` is a single boolean today, and observation providers declare `approvals: true` while active controls are unavailable. Split it into `seesBlocked` (can observe that a session is blocked) and `canResolve` (can resolve or answer that block). Seeing a block never implies the ability to resolve it.
  - **Capability values:** Each capability is `supported | unsupported | unknown`. Observations may additionally be `stale` or `unavailable`. `unsupported` means the harness cannot do it; `unknown` means it has not been verified. Neither is rendered as a working capability.
  - **Unknown adapters render as unknown:** An unrecognized harness or adapter renders as unknown (fog), never as another provider. Today the client falls back to Claude for an unknown or missing agent kind when choosing a crest; coordination views must not inherit that fallback.
  - **Local harnesses (first-class):** Claude Code, Codex, OpenCode, and Koda, reached through the local watcher plus the thin CLI (or the two coarse tools). OpenCode is first-class alongside the others.
  - **Prospective compatibility targets:** Grok Bot, Writer, Workfront Coworker, and Muse are prospective targets only. None is listed as supported until an integration is demonstrated. Local **Muse Code** (a coding harness) is distinct from any hosted **Muse**; do not conflate them. A hosted or non-coding agent may lack a repository, a durable session, resumable execution, or an observable outcome, so admission requires a stable identity and an observable lifecycle, and execution authority defaults to none.
  - **Minimum declaration:** `adapterId`, label, and contract version; locality (`local | hosted`); how a stable session identity is obtained; observation mode (`none | poll | stream`) with a freshness limit. The rest defaults to `unknown`: `seesBlocked`, `canResolve`, resume, quota provenance, repository scope (`paths | none`), and what data leaves the machine.
  - **Logical state separation, one store:** Keep context (the <=200-token pull slice, a derived view), memory (scoped Ruins and conventions with provenance and TTL), task state (evidence status kept separate from planning state), and event history (append-only) logically separate inside the existing local SQLite store. Four physical stores are Later.
  - **Hosted adapters, Later, outbound only:** The service binds `127.0.0.1` only, so a hosted platform cannot push into it without a tunnel or relay. Any future hosted adapter polls outbound from the local machine. No inbound cloud webhooks.
- **Reliable events & human-gated resume/autonomy:** Match `CommandGateway`'s reliable-event and no-auto-retry-on-restart invariants. Accepted decisions, lifecycle transitions, conflicts that need intervention, and errors are delivered reliably and promptly. Only disposable visual effects and telemetry may be coalesced into calm 5–15 s batches. Anything that wakes/resumes an agent, hands work to another harness, or spends metered credits is a hard human approval gate. Routing is one recommendation line, never silent automation. Restart never resumes work automatically.
- **Trust boundary for agent-written and external text:** Every agent-written field (decision summaries, handoff bundles, Ruins, verification text) and any external content is untrusted data. It is length-limited, redacted, labeled as data, never interpolated into an executable command, and never allowed to grant authority.
- **No permission-rule changes:** AoA never creates, widens, or persists harness permission rules, including "always allow" rules. An Order Card cannot expand permissions.
- **No autonomous supervisor-worker loops:** AoA does not run one agent supervising another in a loop. Any cross-harness supervision or handoff is human-approved, and any metered spend on either side needs explicit authorization and separate accounting.
- **Honest quota semantics, account vs. session split & privacy:** `ResourceBar` sums cumulative tokens and is not remaining allowance; leave it unchanged and do not relabel it as headroom. Keep **per-account allowance** (one storehouse per account, never pooled) separate from **per-session context headroom** (`HeroSnapshot` already carries `contextTokens` / `contextWindowTokens`). `HeroSnapshot` has no account field, so a session-to-account mapping is unknown unless the operator declares it. The allowance provenance type is its own `QuotaProvenance`: `'measured' | 'estimated' | 'declared' | 'unknown'`. It does not extend `ProviderCapabilities.usage` (`'measured' | 'estimated' | 'synthetic' | 'unknown'`); `synthetic` stays reserved for simulator/demo data and is labeled as such. Never infer remaining allowance from cumulative token totals. Unknown/unread accounts render as **fog-of-war** (never `0` or `100%`).
- **Privacy boundary:** The coordination service has no outbound telemetry. Loopback binding alone does not keep data local, because a tool response can enter an externally hosted model's context. Local store, logs, UI, and agent-facing responses use minimized, redacted data. Accounts without explicit read opt-in stay **unlisted and unread** by default; a fogged row would still reveal that the account exists. Use operator-chosen aliases, never emails or organization names.
- **Hygiene prerequisite, scoped:** The existing TS7006 error at `packages/server/src/server.ts:307` is a prerequisite only for the first cut that edits the fork. It does not block the standalone Cut 1 page.

---

## 6. Commanding Rules, UI States & Visual Guardrails (Anti-Inbox)

### Approval dispositions (silence is not authorization)

"Silent" must never mean "still pending and hidden." The HUD cannot answer a harness's native permission prompt, expand permissions, or override harness policy. AoA never creates or widens harness permission rules; any authorization it records is scoped to the action, target, revision, and expiry.

| Disposition | Default behavior |
|---|---|
| **Already authorized** by explicit harness or operator policy | Ambient activity. No badge, modal, or decision card. Logged. |
| **Pending routine** permission required by the harness | The native prompt stays in its originating harness. The HUD shows a quiet blocked count in the Command Deck and escalates after a set wait. Never hidden. |
| **Strategic** product, architecture, or risk decision | Ranked Order Card, eligible for a callout. |
| **Resume, metered execution, or cross-harness handoff** | Explicit authorization that shows the execution consequences. |
| **Destructive, publishing, merge, or deploy** | Explicit scoped confirmation. No preselected default. |
| **Unclassified** | Treated as pending and visible. Existing approval behavior is preserved. |

An agent may suggest a risk tier. The policy layer decides the disposition, and an agent cannot lower its own tier.

### Ranking (one rule)

Section 6 and Story 1 previously used two formulas, and `wait time × downstream blocked units` scores zero when no other unit is blocked. Use one server-owned rule: **policy risk tier, then the count of verified blocked sessions (every request has a nonzero base weight), then age**, with a maximum-wait escalation so no request starves. Show the reason on the card, for example `High risk · blocks 2 · 14m`. Agent-reported impact is a hint, not the ranking input.

### Visual rules

- **Hard callout cap:** At most **3 visible callouts** on the realm, plus a compact **Command Deck** pill (`N orders`). Every pending order stays reachable behind the cap. Related requests are deduplicated.
- **Accessible by default:** Every cue pairs **shape/motion + plain operational label** (never color alone), with 44pt touch/click targets, `>=4.5:1` contrast, tabular numerals, keyboard operation, reduced-motion alternatives, and accessible text instead of hover-only tooltips. Full parity across **Fantasy (top-down)** and **Sci-Fi (isometric)** themes. Plain operational labels come first ("Dead end", "Quota reset"); realm art is decoration.
- **Required UI states (both themes):**
  1. **Empty / all-clear:** Command Deck shows a quiet `0 orders` pill **only when the feed is live and synchronized**. No celebratory banner.
  2. **Disconnected / stale:** Distinct from all-clear. A lost or stale feed never looks like "0 orders."
  3. **Default active:** Max 3 beacons; at most **1 Order Card** open at a time. `Tab` cycles the ranked queue. `Enter` activates the focused control only, never steals focus, and never authorizes a high-risk action through a preselected default.
  4. **Fog / unknown quota:** Muted diagonal-hatch overlay with a plain label. Distinguish `Unknown · unread`, unavailable, and stale where the data allows. Never `0%`, never an empty bar.
  5. **Conflict:** Contested lease draws a dashed border tether + `Conflict` pill.
  6. **Stuck:** A detected retry loop swaps the unit to circling tracks + a `Stuck` label, and adds one deduplicated warning to the Command Deck. It becomes a strategic order only if a real decision is required.
  7. **Expired / superseded decision** and **resolved but resume failed:** Shown as their own states, so a resolved card is not mistaken for resumed work.
  8. **Compact / second-monitor:** Based on available panel or viewport width (starting point `<=1280px`, provisional). Auto-collapse the side panel; keep the top-bar **per-account Credit HUD strip**, the **Command Deck pill**, and zoomed-out `All` beacons. Hide lease rings, dead-end markers, and desync glyphs until zoomed into a single city. Deferred past Cut 1 except for the Credit HUD strip.
- **Clutter guardrail (zoom LOD):** In the zoomed-out `All` view (5+ cities or 15+ units; thresholds provisional), render **only** Gatehouse order beacons and storehouse/fog alerts.
- **Performance guardrail:** The headless baseline is about 13 FPS at 20 agents. Map cues must show no measurable FPS or lag regression versus HUD-off under the same load. Decorative rings, tethers, and ripples wait until that passes.

---

## 7. Agent-POV User Stories

All agent operations route through `coord_pull` / `coord_write` or the thin local CLI. Each story pairs the **structured state contract** (`Agent touches`) with the **human pull-engagement cue** (`Map shows human`).

Shared contract rules:
- Server-issued scoped cursors and revisions. If retained history is unavailable, return a snapshot instead of a partial delta.
- Stable repository and session identity. Use the observed session identity where one exists, keep task references optional (observed sessions may have no task), and define how an agent binds to its observed session. Unbound records appear in the Command Deck, never on a guessed unit.
- Writes are idempotent by operation ID.
- The <=200-token figure is a design budget for the default summary, measured with a named tokenizer. Larger results return counts and a continuation reference (`truncated`, `omittedCount`, `detailRef`). A cap must never silently drop a blocker.
- If the sidecar is unavailable, say `unavailable`. Never return an empty result that reads as "no conflicts."
- Stored records and handoff bundles carry a schema version.
- All agent-written fields (decision summaries, handoff bundles, Ruins, verification text) are untrusted data: length-limited, redacted, never executed, and never treated as authority.

### Story 1: Ranked Strategic Approvals, With an Explicit Resume
> **As an agent** blocked on a real product, architecture, or risk decision, **I want** to save a checkpoint, submit a structured decision request, and end my turn, **so that** the human can resolve the highest-leverage decision and the blocked work can be resumed explicitly, instead of my request sitting in a noisy inbox or my approval never reaching me.

- **Agent touches (API / State):**
  - `coord_write(op: 'handoff.save', ...)` then `coord_write(op: 'decision.request', { requestId, observedSessionId?, taskId?, repoId, summary, options[], recommendedOptionId?, diffRef?, baseSha?, diffHash?, checkpointRef, suggestedRiskTier, blockedSessionIds[], expiresAt? })` -> `{ decisionId, revision, status }`. `diffRef` is optional; some decisions have no code change.
  - **Exit-and-resume lifecycle:** Because MCP cannot wake an idle session, a blocked agent saves a checkpoint, submits the decision, and ends its turn (interactive sessions may stay open and suspended). Resolving a decision and resuming the agent are separate recorded events.
  - Decision status: `pending | approved | rejected | edited | expired | superseded | cancelled`. Resume status: `not_requested | requested | started | failed | unsupported`.
  - Expiry never means approval. A changed `diffHash` or task revision supersedes the earlier request.
  - **Artifact-bound approvals and verification:** An approval, and any verification pass, is bound to the referenced artifact or revision (`diffRef` / `diffHash`, or the request revision for a decision with no code change), not to the repository HEAD. If that referenced artifact or revision changes, the approval or verdict is invalidated or superseded. An unrelated commit elsewhere does not invalidate it.
  - **Run outcome, recorded separately:** `success | budget_limited | blocked | failed | unknown`. It is distinct from decision status and resume status, and these outcomes are never collapsed into "finished".
  - `summary` and option text are agent-written and treated as untrusted data.
  - On its next authorized turn, the agent consumes the recorded decision through `coord_pull`. It does not poll mid-turn.
  - `decision.resolve` is operator-only and is not exposed on the agent surface. Agent and operator credentials are separate. This prevents accidents; it is not a strong boundary against other processes running as the same OS user.
- **Map shows human (Pull-Engagement Cue):**
  - Settler halts at the Keep/Gatehouse under a command banner showing the ranking reason (risk tier, blocked sessions, wait time).
  - Clicking opens one unit-anchored **Order Card** (not a full modal): 1-line decision, a **6-line diff preview** with files changed, `+/-` totals, hidden-line count, and a `full diff` toggle. The card is also reachable from the Command Deck without finding the unit.
  - Low-risk decisions may show the recommended option highlighted. High-risk, destructive, publishing, merge, and deploy decisions have no preselected option, and approval is bound to the full referenced artifact or revision, not to the repository HEAD.
  - **Resume:** Until managed execution is approved, resolving shows a copyable, harness-specific resume command. Later, an explicit **Issue & resume** action may start the run, showing the target session and any metered-spend warning. The operator may defer (snooze with a reason) without resolving.
- **Done when:**
  - For a representative low-risk, well-specified decision, the operator can find the blocked task, inspect the recommendation, and record a valid response within 15 seconds. The 15-second target measures finding and understanding, not the quality of a hard decision.
  - Already-authorized routine work stays ambient. Pending routine permissions stay visible in their harness and as a quiet count.
  - Every resolved decision records a separate resume status, and a resolved-but-not-resumed task is visible as such.
  - A changed referenced artifact or revision invalidates the earlier approval; an unrelated repository commit does not. Run outcome is shown separately from decision and resume status.

---

### Story 2: Expiring File & Module Territory Leases
> **As an agent** about to edit a file or module in a shared repo, **I want** to request a short-lived advisory lease before writing, **so that** participating sessions discover likely overlap before editing and can defer, narrow scope, or proceed with an explicit conflict warning.

- **Agent touches (API / State):**
  - `coord_write(op: 'lease.claim', { sessionId, repoId, paths[], intent, ttlSec })` -> `{ granted: true, leaseId, expiresAt }` or `{ granted: false, holder: { sessionId, intent, expiresAt } }`
  - `coord_write(op: 'lease.renew' | 'lease.release', { leaseId, ttlSec? })`, owner-only.
  - Start with normalized exact paths and directory prefixes. General glob intersection is out of scope.
  - Claims are atomic. Expiry uses the server clock and is evaluated on read, so an expired lease stops blocking new claims immediately.
  - Short-TTL **advisory** claims only—never hard locks that wedge dead sessions, and never reliant on Claude-only hooks that Codex/OpenCode don't share. A lease may be renewed from observed session activity, up to a maximum lifetime.
- **Map shows human (Pull-Engagement Cue):**
  - Active lease draws a subtle perimeter ring around its workshop (city-focus view only). The ring is optional; the contention cue matters more.
  - Contention renders a dashed border tether + `Conflict` pill between the two settlers (`module · Xm left`).
- **Done when:**
  - Two concurrent sessions targeting overlapping paths detect the overlap via `lease.claim` before either writes. Advisory leases detect overlap; they do not prevent overwrites by sessions that skip the claim.
  - An expired lease stops blocking new claims at expiry, with zero manual cleanup.

---

### Story 3: Quota Visibility, Session Context & Handoff Bundles
> **As an agent** approaching an account limit, reset window, or context-window ceiling, **I want** to read per-account allowance and my own session context headroom, and save a structured checkpoint even when quota is unknown, **so that** my work stops at a safe boundary and another session can continue if the human approves.

Split into **3A allowance visibility** (Cut 1), **3B session context + checkpoint**, and **3C human-approved handoff** (with Story 1). A checkpoint must not depend on quota being known.

- **Agent touches (API / State):**
  - `coord_pull(slices: ['quota', 'session'], { accountRef, sessionId })`:
    - **Account-level allowance**, one reading per limit window: `{ accountRef, windowRef, remainingPct | null, resetAt | null, provenance: 'measured' | 'estimated' | 'declared' | 'unknown', observedAt | null, freshness: 'fresh' | 'stale' | 'unknown' }`
    - **Session-level context:** `{ sessionId, contextHeadroomPct }` derived from `HeroSnapshot` `contextTokens` / `contextWindowTokens` when valid.
  - `coord_write(op: 'handoff.save', { taskId?, repoId, branch, baseSha, worktreeState, completedSteps[], nextStep, openQuestions[], constraints[], rejected[], unverified[], verificationCmd?, verificationResult?, verificationArtifactRef?, artifactRefs[], createdAt })`
  - `constraints[]` carries the requirements, non-goals, and limits the next session must honor, so a handoff does not lose context. `rejected[]` records approaches already ruled out, and `unverified[]` records claims or steps not yet checked. Evidence status (`rejected`, `unverified`) is kept separate from planning state (`nextStep`).
  - `verificationCmd` is untrusted suggested text. It is never executed automatically. A `verificationResult` is bound to the artifact revision it checked (`verificationArtifactRef?`); if that artifact changes, the result no longer counts as verified.
  - **Resume precondition check:** Before a resumed or handed-off session continues, check the recorded preconditions: `baseSha`, `worktreeState`, and the artifact revision. If any changed, report the mismatch and require reconciliation instead of blindly resuming. An operation ID alone does not show whether an external action succeeded; an uncertain outcome is reported as unknown, not retried automatically.
  - All handoff text is agent-written and treated as untrusted data.
- **Map shows human (Pull-Engagement Cue):**
  - **Credit HUD row anatomy (Cut 1):** plain operational row over a decorative storehouse icon, tabular numerals, `>=4.5:1` contrast: `[Account alias] · [Remaining % or Fog] · [Provenance chip] · [age, e.g. 2m ago] · [reset countdown]`, plus one plain routing-recommendation line. Never pooled into one gold total. An account may have several limit windows; show the tightest *known* window and flag unknown ones. Stale readings show their age and are excluded from confident recommendations. If evidence is insufficient, the line says `No recommendation`.
  - One storehouse per listed account, diagonal-hatch fog for unknown/unread listed accounts, a reset countdown, and a per-unit health bar for session context headroom.
  - The checkpoint crate appears only when an actionable checkpoint or handoff exists, with a single-line recommendation waiting for the operator's click. It never implies another harness has already been engaged.
- **Done when:**
  - Every displayed allowance shows provenance and reading age; unknown accounts show fog, never `0`.
  - Operator can identify which listed account has headroom in <5 seconds.
  - In a seeded interrupted task, a fresh authorized session uses the bundle to identify the current revision, outstanding changes, next step, constraints, rejected and unverified items, and verification status, then completes the task and passes the verification check without replaying the prior transcript.
  - A seeded handoff whose `baseSha`, worktree state, or artifact revision changed is flagged for reconciliation instead of resumed as-is.

---

### Story 4: Shared Dead-End Memory & Server-Side Retry-Loop Detection
> **As an agent** hitting a failing approach or recurring error, **I want** bounded shared records of approaches that failed under stated conditions, and a warning when the same failure repeats without progress, **so that** neither I nor another session burns tokens retrying a path that already failed.

- **Agent touches (API / State):**
  - `coord_pull(slices: ['ruins', 'breaker'], { repoId, branch, paths[], errorFingerprint? })` -> active dead ends (`{ id, approach, whyFailed, errorFingerprint, commitSha, evidenceRef, expiresAt }`) + any detected loop warning.
  - `coord_write(op: 'ruins.record', { repoId, branch, paths[], approach, whyFailed, errorFingerprint, failureClass, commitSha?, ttlHours })`. Mandatory TTL + repo/branch scope. Records are invalidated or flagged for recheck when relevant paths change.
  - **Typed failures:** `failureClass: 'environment' | 'task' | 'unknown'`. `environment` covers failures outside the code or task, such as expired auth, a signed-out CLI, an offline server, or a missing database. `task` covers code or task failures. Transient infrastructure and auth failures are not recorded as Ruins, so they do not poison shared dead-end memory.
  - `whyFailed` and fingerprints are untrusted data from another agent: length-limited, redacted, and labeled as data, not instructions. Present them as "failed under these conditions," not "disproved."
  - **Server-side loop detection:** Agents rarely self-report retry loops. Where the harness exposes tool errors, the sidecar counts equivalent normalized failures within the same task and unchanged relevant context, and emits a warning into `coord_pull` and the Command Deck with zero extra agent tool calls. A successful intervening attempt or a relevant code change resets the count. Where errors are not observable, detection reports `unsupported`. Failures classified `environment` do not count toward the code retry-loop breaker. Repeated environment failures, such as retries after expired auth, raise a separate deduplicated `Environment blocked` warning (for example, "Environment blocked: sign in") so they are still surfaced without a false code-loop alarm. `unknown` failures are reported as unknown, not assumed to be task failures.
  - Detection is advisory. A pull-only sidecar cannot stop a running agent. Only a supported managed adapter may pause, and only under policy.
- **Map shows human (Pull-Engagement Cue):**
  - Failed attempts leave a dead-end marker (Ruin: cracked stone in Fantasy / scorched beacon in Sci-Fi, fading toward TTL; city-focus view only), with the fingerprint and cause available as text, not hover only.
  - A detected loop swaps the unit to circling tracks + `Stuck`. It escalates to a strategic order only when a genuine decision is required.
  - An environment failure shows a distinct `Environment blocked` label, separate from `Stuck` and from dead-end markers.
- **Done when:**
  - A second session on the same repo/branch reads active dead ends via `coord_pull` and avoids repeating a planted one.
  - Three equivalent failures with no progress in between produce one deduplicated warning, with zero extra agent tool calls.
  - Repeated environment failures produce one `Environment blocked` warning, do not trip the code retry-loop breaker, and are not written as Ruins.
  - Expired or invalidated records stop returning in default queries.

---

### Story 5: Merge-Ripple & Stale-Context Alerts at the Next Pull
> **As an agent** working on a branch while other agents or the human change the integration branch or shared interfaces, **I want** a deterministic delta at my next pull that names overlapping changed paths, **so that** I can check whether my assumptions may be stale before delivering work built on them.

- **Agent touches (API / State):**
  - `coord_pull(slices: ['delta'], { cursor, repoId, branch, baselineRef, watchedPaths[] })` -> `{ headMoved: { fromSha, toSha }, touchedWatchedPaths[], invalidatedRuins[], newDecisions[], truncated?, omittedCount?, detailRef? }`
  - Computed deterministically from **locally observable refs** (`git` diff vs. watched paths / active leases), with zero LLM calls and no implicit network fetch. Remote-only changes are not seen unless the operator fetches.
  - `newDecisions[]` comes from the same decision records as Story 1, not a second consumption path.
  - Define behavior for renames, deletions, rewritten history, and whether uncommitted changes count.
- **Map shows human (Pull-Engagement Cue):**
  - A baseline change emits a brief ripple from the Keep across touched workshops; units on possibly stale modules show a small desync glyph (city-focus view only). The glyph clears when the agent acknowledges or refreshes that context, not merely when it retrieves the delta.
- **Done when:**
  - After a locally observable baseline-ref change touching a watched path, the session receives the delta at its next supported pull, with zero background wake ticks and zero LLM calls.
  - Unrelated changes produce an empty delta. Path overlap is reported as "may be stale," not as proof that an assumption is invalid.

---

## 8. Phased Scope: In, Out, Later

### In (Independent Experiments, Each With Its Own Gate)
- **Cut 1 — Demo A: Standalone Read-Only Credit HUD, preceded by a short signal check (build first):**
  - First, a read-only check of which local allowance and reset signals each approved harness actually exposes.
  - Then a local read-only page (`127.0.0.1`), per-account rows matching the Story 3 row anatomy, provenance chips, reset timers, reading-age decay, one plain routing recommendation line.
  - May also record a passive blocked-time baseline from `HeroSnapshot` transitions into and out of `awaiting-input`, using a separate read-only client. That state does not separate strategic from routine, so hand-label a sample.
  - Zero MCP, zero leases, zero fork edits, zero metered model calls, zero reads of accounts without explicit opt-in.
- **Cut 2 — Demo B: Spend-Capped Coordination Experiment (live runs only after a spend ceiling is approved):**
  - Free offline replay first, before any spend approval, to measure injected token overhead, including CLI vs. 2-tool schema cost. Replay can measure delivery overhead; it cannot by itself measure avoided agent work.
  - Controlled benchmark comparing: (1) no coordination, (2) shared markdown file, (3) turn-boundary sidecar via CLI or `coord_pull` / `coord_write`. Include an overlapping-file + planted-dead-end workload **and** a no-conflict control workload, so pure overhead is measured. Give the markdown arm the same instructions and pull points.
  - Predefine tasks, repeated matched trials, success checks, failure costs, and the winning margin. Count unsuccessful runs in cost per successful task.
  - Report pull compliance per harness.
- **Cut 3A — Decision UX prototype (independent of Cuts 1 and 2):**
  - Synthetic blockers only. Compare a filtered, ranked plain decision list with the same decisions and ranking on the map: Command Deck, one Order Card, 6-line diff preview, explicit resume instruction.
  - No live execution and no metered calls.
- **Cut 3B — Live approvals, handoff, and resume (after 3A shows value, and only with approved execution paths):**
  - Story 1 end to end, checkpoint handoff (Story 3C), and map cues for features that proved useful. `CommandGateway` changes, if any, are separately reviewed.

Cut 2 failing means coordination stays in plain markdown. It does not cancel Cut 3A. Cut 1 failing means allowance stays fogged. It does not cancel the decision UX test.

### Out (Explicitly Not Now)
- **Agents "living in" or navigating 2D pixel coordinates.**
- **5–15 s wake ticks that resume idle agents.**
- **Automatic cross-harness routing, auto-waking, or auto-resuming agents.** Routing and resume stay human-approved.
- **Hiding a pending required permission**, or treating expiry as approval.
- **Pooled credit counters** ("citadel gold" summing unlike token classes across accounts).
- **Hard file locks, Claude-only hook enforcement, or 9+ fine-grained MCP tools.**
- **Agents resolving their own decisions.**
- **Interrupting `age-of-agents` core Phases 2–3** or opening upstream PRs/issues without approval.

### Later (Parking Lot)
- Deeper Graphify dependency-graph integration for Story 5 (semantic ripple beyond file-path overlap).
- Optional upstream feedback at a phase boundary (cache-write token accounting differences between harnesses, preserving `cachedInput` / `reasoningOutput` in `HeroSnapshot`, configurable source roots, `server.ts:307` TS7006 cleanup before shared-type edits).
- Decorative map cues beyond the three core meanings (needs a decision, conflict, stale/unknown), only for features that proved useful.
- **T3 Code (`pingdotgg/t3code`) integration spike, time-boxed and optional:** Start with a read-only check, pinned to a version, of whether existing AoA watchers already see T3 Code-launched sessions. Connect externally without forking `apps/server`. Require stable session identity, reconnect reconciliation, permission fidelity, a documented authority boundary for every execution operation, a demonstrated benefit over extending `CommandGateway`, and continued standalone operation when T3 Code is absent. T3 Code is not a recommended backbone, and no cut depends on it.
- **Hosted outbound-polling adapters** for prospective targets (Grok Bot, Writer, Workfront Coworker, Muse), only after an integration is demonstrated. Outbound polling only; no inbound cloud webhooks.
- **Four physical state stores.** Until then, the logical separation lives in one SQLite store.
- **External side-effect ledger** (`Planned -> Submitted -> Confirmed | Outcome unknown`, with idempotency keys), once managed execution exists.
- **Dependency-graph targeted failure returns:** return only the failing unit and invalidate downstream units only when an upstream assumption breaks. Until then, record the failing scope and evidence.
- **OAuth and tunnel monitoring** for remote or hosted connections, specified as expiration and disconnection behavior rather than a fixed lifetime.
- **Permission-rule audits** of harness "always allow" rules. AoA itself never creates or widens them.

---

## 9. How We Will Know (Metrics & Kill Criteria)

### Evaluation Design (Pull-Engagement — Cut 3A / 3B)

Compare three conditions on comparable workloads, recording blocker severity and operator availability:

| Condition | Experience | What it tests |
|---|---|---|
| **A** | Current terminal/chat workflow | Baseline |
| **B** | Filtered, ranked plain decision list | Value of filtering and structured decisions |
| **C** | Same decisions and ranking on the map | Added value of the spatial presentation |

| Metric | Definition | Role |
|---|---|---|
| **Effective unblock latency** | Time from accepted `decision.request` to the first confirmed useful continuation of the dependent work. Report decision latency (request to resolution) and resume latency (resolution to continuation) separately. | Primary |
| **Tail and unresolved** | p90 effective unblock latency, plus counts of unresolved, expired, and resolved-but-not-resumed requests | Guardrail |
| **Decision quality** | Reversals within 24 hours, stale approvals, and strategic requests misclassified as routine | Guardrail |
| **Hidden routine blockers** | Pending routine permissions older than the escalation wait | Guardrail |
| **Eligible-day check-in** | Days with a meaningful voluntary interaction, divided by active multi-agent days that had actionable information. Report numerator and denominator. | Secondary diagnostic |
| **Operator efficiency** | Validated useful work per human management hour, within cost guardrails (the repo's stated north star) | Context |

- **Pass, Cut 3B (proposed, for the owner to confirm):** Median **effective unblock latency** (accepted request to first confirmed useful continuation) is **>=30% lower** on the map (C) than in the same filtered, ranked plain list (B), with **>=20 eligible decisions per arm**, presentation order counterbalanced, and blocker severity matched. p90, decision quality, and management cost must be no worse. Pre-register how unresolved and expired decisions are handled, and report uncertainty. This is a directional product gate, not statistical proof. Neither the margin nor the sample size is an established benchmark.
- **Cut 3A uses different measures:** Cut 3A uses synthetic blockers with no live execution, so it cannot measure time to real continuation. Pre-register comprehension time and correct-decision rate for 3A (see the Cut 3A gate below).
- **Kill / pivot:** No improvement, slower than baseline, or worse guardrails. If C does not beat B, keep the filtered list and drop the map as the decision surface.
- **Inconclusive:** Too few strategic decisions. Seven days with one operator is a usability signal, not proof of a durable habit. Check-in rate alone cannot pass or fail the thesis, and a system that needs fewer check-ins is not penalized.
- **Baseline:** Can start before Cut 3 from passive `awaiting-input` transitions, plus the current workflow logs.

### Per-Cut Leading Gates (Gate on Each Criterion, Never an Average)
- **Cut 1 (Credit HUD):**
  - *Pass:* The signal check finds a usable allowance signal for at least one approved harness; displayed values match provider usage screens at multiple points in a day; operator names the right listed account in <5 s; at least one real routing decision changes within a week.
  - *Kill:* No approved harness exposes a usable allowance signal and the operator won't maintain declared values.
- **Cut 2 (Coordination Sidecar):**
  - *Pass:* The sidecar beats shared markdown on **cost per successful task** (all token classes, including cache writes and schema overhead) beyond run-to-run spread, without lower correctness, on both the conflict workload and the no-conflict control.
  - *Compliance gate (proposed by Opus 5.6):* At least 90% of first writes to a new path set are preceded by a pull. Below that, the result is inconclusive rather than a sidecar loss.
  - *Kill:* Shared markdown matches or beats the sidecar -> keep coordination in plain repo markdown and skip building a coordination server. Cut 3A is unaffected.
- **Cut 3A (Decision UX):**
  - *Pass:* On synthetic blockers, the map (C) improves pre-registered comprehension time and correct-decision rate versus the plain filtered list (B) without worse decision quality. The >=30% effective-unblock bar applies to Cut 3B only.
  - *Kill:* C does not beat B.

---

## 10. Constraints & What Would Make This Fail

### Constraints
- **Local-first security:** Bind `127.0.0.1` only. Separate agent-write and operator-decision credentials. Do not rely on one shared per-machine token for approvals.
- **Public-repo hygiene:** This PRD and any code in `age-of-agents` stay free of employer/proprietary names, internal paths, account identifiers, and confidential data. Runtime state stays outside repositories.
- **Metered spend gate:** No paid/metered experiment runs without an explicit spend ceiling approved by the product owner.

### What Would Make This Fail
1. **Coordination tax exceeds savings:** Tool definitions + state injections cost more tokens than the collisions/dead ends they prevent, or agents do not pull before writing.
2. **Inbox-in-a-castle:** Routine prompts leak onto the map or zoom-out clutter overwhelms the realm, and the operator stops opening it.
3. **Silently stuck work:** A pending permission is hidden, or a decision is resolved but the agent never resumes.
4. **Stale dead ends / zombie leases:** Records don't expire, and agents learn to ignore the state layer.
5. **Fake precision on quotas:** Showing `0` or stale numbers instead of fog destroys trust in the Credit HUD.
6. **Second command authority:** The sidecar starts owning execution beside `CommandGateway`, including through an external execution backbone.
7. **Double token burn:** A supervising agent and a supervised agent looping on each other burn both allowances.
8. **Permission creep:** Harness "always allow" rules widen over time, letting untrusted content reach shell-capable sessions.

---

## 11. Open Questions (For Product-Owner Sign-Off)

1. **Approve Cut 1 (signal check + read-only Credit HUD) first?** *(Blocks build: yes. Recommendation: yes—read-only, zero metered spend. Later cuts stay hypotheses.)*
2. **What spend ceiling applies to Cut 2 live runs?** *(Blocks Cut 2 live runs: yes. Without a number, run only the free offline replay.)*
3. **Which operations are already authorized (ambient), which pending routine permissions must stay visible, and which decisions are strategic?** *(Blocks Cut 3: yes.)*
4. **Which accounts have explicit read opt-in?** *(Blocks Cut 1 account list: yes. Default: accounts without opt-in stay unlisted and unread.)*
5. **Confirm the Cut 3B gate: >=30% lower median effective unblock latency, map versus plain filtered list, with >=20 eligible decisions per arm?** *(Blocks Cut 3B evaluation: yes. Earlier reviews proposed 20% and 30%; the Council review kept 30% as a provisional hurdle and moved it to 3B, per arm.)*
6. **May Cut 3A (synthetic decision-UX prototype) proceed even if Cut 1 or Cut 2 fails?** *(Blocks Cut 3A independence: no for Cut 1 approval. Recommendation: yes.)*

---

## Model Review Summary

Reviewed Draft v2 plus the Designer and Engineer tighten-up notes. Product then saved Draft v3, which merged those tighten-ups, while the reviews were running. This revision starts from v3, so the tighten-ups are kept and then adjusted where the reviewers disagreed with their wording.

**Reviewers:** Claude Opus 5.6 (`claude-opus-5-6`) and Codex `gpt-6.3-astra`. Both recommended revising before sign-off and treating only Cut 1 as ready to approve.

### Agreed changes incorporated
- **Resume gap (Engineer tighten-up, both reviewers):** Story 1 now separates decision status from resume status. A blocked agent checkpoints, requests, and ends its turn. Before managed execution exists, the operator gets a copyable resume command. `CommandGateway` v1 stays untouched.
- **Silent vs. unresolved (both):** Replaced "routine rubber-stamps stay silent" with approval dispositions. Pending required permissions stay visible. Agents cannot lower their own risk tier.
- **Quota model (Engineer tighten-up, both):** Allowance is per account and per limit window; context headroom is per session. `declared` lives in a separate `QuotaProvenance`, and `synthetic` stays demo-only. Credit-visibility confidence lowered to *Guessing*. Added a signal-availability check before the full HUD.
- **Independent experiments (both):** Cut 3 no longer depends on Cuts 1 and 2 passing. Added Cut 3A, a synthetic decision-UX comparison.
- **Metrics (both):** Effective unblock latency is primary, through resumed work. Check-in rate is secondary and counted only on eligible days. Added a plain filtered-list comparison, tail latency, unresolved counts, and decision quality.
- **Ranking (both):** One rule. The old `wait time × downstream blocked units` could score zero.
- **Designer tighten-ups (both, with changes):** Kept the `0 orders` pill only when the feed is live; added disconnected/stale, expired/superseded, and resolved-but-resume-failed states; split conflict from stuck; `Enter` acts only on the focused control and never preselects high-risk actions; 6-line preview discloses omitted scope; compact mode is based on available width.
- **Two coarse tools or CLI (Engineer tighten-up, both):** Kept, with CLI prototyped first and benchmarked against the two tools.
- **Server-side loop detection (Engineer tighten-up, both):** Kept where tool errors are observable; otherwise `unsupported`. Advisory only; it cannot stop a running agent.
- **Non-intrusive fit (both):** Sidecar owns coordination records; `CommandGateway` owns managed execution. Separate opt-in coordination feed. `ResourceBar` and `HeroSnapshot` unchanged. Reliable events are not delayed by visual coalescing. TS7006 cleanup applies only when the fork is edited.
- **Storage and privacy (both):** Runtime state moves outside repositories. Separate operator and agent credentials. Agent-facing text is treated as potentially exportable and as untrusted input. Accounts without opt-in stay unlisted.

### Other valid changes
- Pull points expanded beyond turn start, with per-harness adapters and a compliance report (Opus 5.6).
- Cursor, idempotency, truncation, and unavailable-sidecar behavior added as shared contract rules (Codex).
- Leases narrowed to paths and directory prefixes; overlap detection, not prevention (both).
- Handoff bundles gained base revision, worktree state, and creation time; verification commands are never auto-run (both).
- Merge deltas limited to locally observable refs and worded as "may be stale" (both).
- Cut 2 gained a no-conflict control and predefined trials (both).

### Remaining disagreements
- **Pass margin:** Opus 5.6 proposed a >=30% drop in median blocked-to-resumed time and at least 20 decisions. Codex proposed >=20% median effective unblock latency, with the sample size pre-registered. Left open for the owner (question 5).
- **Phase shape:** Opus 5.6 suggested Cut 3 for approvals/handoff/resume and a later Cut 4 for decorative map cues. Codex split decision UX (3A) from execution integration (3B). This draft uses Codex's split and parks decorative cues under Later.
- **Pull compliance threshold:** Opus 5.6 proposed 90%. Codex did not set a number. Included as a proposed gate.
- **Fog wording:** Opus 5.6 wanted `Unknown` and `Not read` distinguished and unapproved accounts unlisted. Codex wanted unread, unavailable, and stale distinguished where useful. The draft does both: unlisted if not opted in, and distinct labels for listed accounts.

### Council tightening pass (Draft v5)
A read-only Council review of the proposed v5 upgrades by Claude Opus 5.6 (`claude-opus-5-6`) and Astra 6.3 (`gpt-6.3-astra`) produced this revision. Both recommended tightening v4 rather than expanding it into an execution platform.

- **Agreed and incorporated:** AoA is framed as a coordination and observability layer across harnesses, with `CommandGateway` as the single execution authority. T3 Code moves to Later as an optional, time-boxed spike. Capability declarations extend `ProviderCapabilities` on paper, with `approvals` split into `seesBlocked` and `canResolve`, explicit `unknown`, and unknown adapters shown as unknown. Hosted platforms are prospective targets, reached later by outbound polling only. Added typed failures with a separate `Environment blocked` warning, artifact-bound approvals and verification, distinct run outcomes, richer handoffs with a resume precondition check, untrusted-text handling for all agent-written fields, and the no-permission-widening and no-supervisor-loop rules. The >=30% bar applies to Cut 3B with >=20 eligible decisions per arm.
- **Deferred to Later:** four physical stores, the external side-effect ledger, dependency-graph targeted returns, hosted adapters, and OAuth/tunnel monitoring.
- **Remaining difference:** The earlier Codex review proposed a >=20% margin. v5 carries >=30% as the proposed Cut 3B hurdle, still for the owner to confirm (question 5).
