# Infinitary handoff

This file records where this repository came from and how the founding handoff was materialized as
version-controlled memory. The original handoff was a self-contained HTML context pack ("Age of Agents —
Infinitary development handoff", v1.0, 2026-12-16) uploaded to Infinitary, not committed to this
repository. It is the sole initial specification; this fork converts it into the concise document set in
`docs/command-mode/` so crewmates can load only the sections their task needs.

## Provenance

- Canonical upstream: https://github.com/agentsmill/age-of-agents, default branch `main`, read commit
  `a6f22316e36b43b1e136029d7b972731e352ad19` (v0.8.1, 2026-07-22T18:16:52+02:00).
- Seeded by cloning upstream and checking out that exact commit on local branch `main`; `upstream` remote
  kept read-only (push URL disabled); no `origin` remote at baseline.
- Upstream licenses: MIT for code plus the PixelLab art-assets notice in `LICENSE`; GitHub's license API
  reports Other/NOASSERTION because of the appended notice. Bundled PixelLab assets are released under the
  same MIT terms; no third-party asset packs are committed.

## Founding directive (condensed)

Act as the founding engineering, game development and creative production team. The product owner is
Samson; Infinitary's First Mate coordinates discovery, task decomposition, implementation, independent
review, evaluation and integration. Begin approved work immediately; do not substitute another roadmap for
implementation. First deliverable: a reproducibly runnable upstream-derived application, benchmark
evidence, engine and MCP evaluation, modular command foundations, and a playable multi-agent selection /
control-group / simulated task-assignment experience using the existing visual baseline.

## Immediate authorization at handoff

Inspect or locally clone upstream, establish a working baseline, build test infrastructure, perform
no-cost isolated technical experiments, and implement the first demo-mode command vertical slice in an
authorized local workspace. Do not publish, contact the maintainer, create remote resources, spend money,
initiate metered agent runs, or migrate the production engine without approval. Continue unaffected work
when blocked.

## Persistent memory rules (handoff section 13)

- Keep one concise global context for every crewmate (`AGENTS.md`); project state, architecture and
  decision log for First Mate/leads; task-specific docs for specialists. Do not load everything into every
  context.
- Use Git as durable memory across sessions and harnesses.
- Initialize `PROJECT_STATE.md` from verified baseline facts; initialize `BACKLOG.json` from the roadmap
  and MVP IDs with dependencies and approval gates; update `EVALUATION.md` after benchmarks,
  `CONSTRAINT_REGISTER.md` when bottlenecks change, `DECISION_LOG.md` after architectural decisions,
  `AGENT_INTEGRATIONS.md` after capability verification, `PRD.md` after approved requirement changes and
  `PROJECT_STATE.md` after each milestone.
- Record source commit and evidence paths. Raw baseline evidence for Phase 0A is kept in the task's
  evidence folder outside the repository: `install.log`, `install-ci.log`, `typecheck-build.log`,
  `tests.log`, `baseline-measurements.json`, `baseline-fantasy.png`, `baseline-scifi.png`, `demo-run.log`.

## Constraints carried forward

Preserve the visual baseline and use original art; no proprietary game assets or invented provider APIs;
loopback-only binding; preserve permission prompts and pending-question flows; no secrets or sensitive
transcripts in code, logs, commits or external creative services; no in-game permission bypasses; tests
and evaluation before substantive feature work; independent review and real test runs; no publishing,
maintainer contact, remote resources, spending, metered runs or production engine migration without
approval. Infinitary is the development harness, never a production dependency.
