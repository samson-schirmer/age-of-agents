# Decision log

Record architectural and process decisions here when made, with context and consequence. Dates are local
to the product owner's machine.

## D-1 — Established product direction (source: project handoff, product-owner direction)

AgentsMill Age of Agents is the starting point; modern Age of Mythology: Retold is the sole long-term
gameplay benchmark; build first and contribute selectively upstream later; evaluate Blender, Unity, FLORA
and Higgsfield MCPs early; treat Grok Build and Grok Bot separately; embed testing and evaluation from the
start; apply first principles and Theory of Constraints.

## D-2 — Proposed defaults to validate during discovery

Local-first browser MVP, existing fantasy visuals first while preserving other themes, modular monolith,
demo-first flow, Claude Code as the first real execution slice, weighted engine scoring (visual quality
25%, performance 25%, development velocity 20%, gameplay tooling 15%, architecture/portability 10%,
licensing/cost 5%) and the latency targets in `EVALUATION.md`. These are defaults, not measured results.

## D-3 — Open decisions left to the product owner

Final renderer, final art direction, target hardware beyond the agreed benchmark machine, budget,
commercialization, future branding, provider control interfaces, deployment model and collaboration
features. Engine migration, metered execution, paid creative credits and final art direction each need a
separate approval gate.

## D-4 — Baseline repository and local-only delivery (2026-12-17)

The plan card for project setup chose a public fork under the product owner's GitHub account as the
eventual repository home. The baseline task's delivery posture was local-only (work merges on a local
branch and never leaves the machine), so this baseline was created as a standalone local git repository
in the app's projects folder, with `upstream` set to the canonical repository and its push URL disabled,
and no `origin` remote. Creating or pushing a public fork remains a separate approved step.

## D-5 — Resolve lockfile drift minimally (2026-12-17)

`package-lock.json` declared version 0.8.0 while `package.json` declared 0.8.1 (upstream issue #15).
Updated only the two root version fields in the lockfile to 0.8.1; dependency resolutions, integrity
hashes and tree stay as upstream shipped them. Verified with a clean `npm ci` (exit 0). `npm install`
before this minimal fix had rewritten unrelated `peer` flags, so that normalization was reverted to keep
the upstream diff reviewable.

## D-6 — Keep upstream code untouched at baseline (2026-12-17)

Apart from the two lockfile version lines and new documentation (`AGENTS.md`, `docs/command-mode/`), the
upstream tree is unchanged. Pre-existing defects (server `tsc` TS7006 at `packages/server/src/server.ts:181`,
npm audit findings, missing favicon, issue #13 loopback-token trust limit, missing E2E/visual/perf suites)
are recorded in `EVALUATION.md` rather than fixed here, so the baseline stays comparable to upstream and
fixes can be proposed as separate, focused changes.

## D-7 — Benchmark hardware (source: plan card answer)

This Mac mini (Apple M4, 16 GB) is the agreed hardware target for the 60 FPS gate. Baselines record the
machine and OS details; they are tied to this hardware.

## D-8 — Baseline measurement method (2026-12-17)

Demo baseline used the documented `npm run demo` command under an isolated HOME, driven through headless
Chrome (`--headless=new`, remote debugging via CDP) at 1440x900, device scale factor 1. Startup was
polled over HTTP, memory from process RSS trees and CDP heap metrics, frames from 480
`requestAnimationFrame` intervals per theme. Because headless rendering/scheduling does not represent
GPU-accelerated display performance (~16 FPS measured), later gates should use a comparable method or add
a real-display measurement; this caveat is carried in `EVALUATION.md`.

## D-9 — Memory structure (2026-12-17)

Project context lives in `AGENTS.md` plus the concise set under `docs/command-mode/` requested by section
13 of the handoff: vision, PRD, architecture, roadmap, evaluation, creative pipeline, agent integrations,
contribution strategy, constraint register, decision log, project state, handoff, backlog and manifest.
Upstream `README.md`, `LICENSE` and `assets-manifest.json` are preserved untouched.

## D-10 — Engine and art gate (source: handoff)

PixiJS and both existing themes stay in place. No production engine migration, paid creative credits or
final art direction happens before the Phase 0C evaluation and explicit product-owner approval.
