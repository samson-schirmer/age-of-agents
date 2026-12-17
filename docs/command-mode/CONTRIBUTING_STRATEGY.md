# Upstream and contribution strategy

Canonical upstream: https://github.com/agentsmill/age-of-agents (experience:
https://agentsmill.github.io/age-of-agents/). Do not confuse it with other repositories named Age of
Agents.

Primary goal: build independently. Secondary nice-to-have: become a meaningful upstream contributor.
Fork and develop without needing a meeting or permission from the maintainer. Keep upstream
synchronization clean by separating broadly reusable bug fixes, tests, docs, performance improvements and
integrations from differentiated product work.

## This fork at baseline

- Seeded from commit `a6f22316e36b43b1e136029d7b972731e352ad19` (v0.8.1, 2026-07-22).
- `upstream` remote points at `https://github.com/agentsmill/age-of-agents.git` with its push URL disabled
  (read-only). No automatic upstream pulls are configured; sync is a deliberate future step.
- No `origin` remote is configured yet. The product owner chose a public fork under their GitHub account
  as the eventual repository home; this baseline is local-only and creates no remote resource.
- Keep upstream names (`age-of-agents`, `@agent-citadel/*`) through this build; distinct branding can be
  revisited when the product diverges.

## Rules

- Preserve upstream `LICENSE` (MIT plus PixelLab art-assets notice), `README.md`, `assets-manifest.json`
  and asset provenance.
- Do not submit upstream PRs, issues or messages, or contact the maintainer, without product-owner
  approval. Open upstream PRs and issues are untouched.
- Keep reusable fixes small and separate from product-specific changes when practical so they can be
  offered upstream later.
- Commit style: conventional `type(scope): summary` (feat, fix, chore, test, refactor, docs, perf), with
  `!` and a `BREAKING CHANGE` footer when warranted. Never call a fix a feature to force a release.
- Update the concise memory docs in `docs/command-mode/` with changes that make them stale.
- Tests follow intent, realistic fixtures, observable failure, cheapest suitable layer, one owner per
  fact, deterministic gates; run real build/test commands and report evidence.
