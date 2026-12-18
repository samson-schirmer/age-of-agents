# Product requirements

Scope of this fork's first phases: preserve and verify the upstream observation application, add a
deterministic demo simulation and evaluation harness, add a typed command/orchestration core, and deliver a
playable demo-mode RTS command loop on the existing visuals. Real metered agent execution, final art
direction, civilization management and campaigns are later phases behind explicit approval gates.

## Existing capabilities to preserve

- Transcript watchers for Claude Code, Codex, OpenCode and Koda, Docker discovery, local LLM logging proxy.
- Fantasy (top-down) and sci-fi (isometric) themes, minimap, side panel, project switcher, i18n (EN/PL/IT).
- Demo mode (`npm run demo`) with synthetic sessions and no credentials.
- Loopback-only binding, origin allowlist, session token, pending-question and permission flows, optional
  beta Claude Agent SDK launch path, hooks and observation mode.
- Upstream `LICENSE`, art-assets notice, `README.md`, `assets-manifest.json` and asset provenance.

## Command-mode capabilities

Delivered in Phase 1 command core (server/shared, local): typed versioned command and event contracts with
runtime validation at trust boundaries; stable agent, task, command, run and world identities separate from
observed session IDs; server-authoritative task transitions, authorization and capability gating;
accepted-before-completed receipts; command idempotency; bounded queues and concurrency limits; provider
capability descriptors marking demo and observation-only providers; clear simulated/observed/real labels;
resync snapshots and deltas; telemetry hooks and a persistence boundary (in-memory default, opt-in JSONL
journal with restart reconciliation). Existing observation mode is preserved.

Delivered in Phase 2 playable demo interactions (client, server CLI hooks, local-only):

- Client optimistic pending feedback only; acceptance and completion are rendered from server command
  events, never fabricated as terminal states.
- Selection: click to inspect, shift-click add/remove, drag-box across zoom and camera offsets, clear
  selection indicators and selected-agent summaries; selection does not alter execution state.
- Control groups: Ctrl+1–9 assigns, number keys recall, with guards for text inputs and documented browser-key ownership outside them.
- Contextual command panel distinguishing observed, managed, demo-only and unsupported capabilities.
- Demo task assignment showing pending / acknowledged / queued / running / terminal states from actual
  simulator events, with cancellation, failure, retry, reconnect and duplicate-command protection, and a
  visible simulated-execution label.

Remaining for later phases:

- Real provider execution (Phase 3, MVP-09) behind explicit metered-execution approval; simulated results
  are never presented as real.

## MVP acceptance checklist (from the project handoff)

| ID | Acceptance evidence |
| --- | --- |
| MVP-01 | Click agent to inspect; shift-click adds/removes selection; drag-box selects correct units at multiple zoom levels and camera offsets. |
| MVP-02 | Clear selection indicators and selected-agent summaries; selection does not alter execution state. |
| MVP-03 | Ctrl+1–9 assigns control groups; number keys recall; shortcuts do not interfere with text input or browser controls without documented handling. |
| MVP-04 | Contextual command panel distinguishes observed, managed, demo-only and unsupported capabilities. |
| MVP-05 | Assign instruction to selected demo units; show pending/acknowledged/queued/running/terminal states from actual simulator events; clearly label simulated execution. |
| MVP-06 | Demo cancellation/failure/retry/reconnect scenarios behave correctly; duplicate commands do not create duplicate simulated runs. |
| MVP-07 | Original monitoring and themes remain functional; screenshots show no visual degradation. |
| MVP-08 | Reproducible tests, build and benchmarks with 20-agent workload and 100/500 stress results; disclose failures and limitations. |
| MVP-09 (Phase 3) | One actual supported provider executes a validated task with accurate events and preserved permissions; no simulated result presented as real. |

## Out of scope for this build phase

Phase 3 real metered execution, Phase 4 visual vertical slice and final art direction, Phase 5 civilization
management, Phase 6 campaigns and scale; production engine migration; upstream PRs, issues or maintainer
contact; paid credits or purchases; branding rename; deployment, mobile or multi-user collaboration;
fixing upstream issue #13 beyond preserving existing protections and adding command authorization.
