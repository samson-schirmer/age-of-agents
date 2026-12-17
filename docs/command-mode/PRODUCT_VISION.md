# Product vision

Age of Agents is an operational real-time-strategy experience for managing real AI agents. The units are
real coding and general-purpose agents doing productive work, not a decorative visualization of transcripts.
The prototype starts from the existing AgentsMill Age of Agents application and keeps its polished world,
visual language, themes (fantasy and sci-fi) and observation functionality as the visual baseline.

Long-term quality benchmark: modern **Age of Mythology: Retold** — cohesive original mythological
environments, detailed buildings and characters, terrain, lighting, animation, camera controls, readable
silhouettes and responsive selection and command feedback. It is an aspiration, not a claim that an early
prototype matches a commercial game. Use original art and branding; never copy proprietary game assets or
protected designs.

## RTS mechanics to real operations

| RTS mechanic | Real operational meaning |
| --- | --- |
| Units and control groups | Individual agents and persistent squads |
| Town center | Launch approved app-managed agents |
| Commands and queues | Assign, sequence, inspect and cancel tasks where supported |
| Campaigns | Projects with objectives, dependencies, deliverables and approvals |
| Gold / mana / population | Budget / context capacity / concurrency limits; show unknowns rather than inventing values |
| Buildings | Workspaces, tools, connectors and functional infrastructure |
| Technology trees | Agent skills and available capabilities, never permission bypasses |
| Scouting / fog of war | Research, missing information and unresolved dependencies |
| Unit health | Execution status, failures and blockers |
| Civilizations | Independent projects or organizations; collaboration later |

## Core loop

Select agents → issue commands → observe execution → inspect and validate results → issue the next command.

Avoid mechanics that add interaction overhead without functional or experiential value. The user must never
wait for inference to pan, select or issue a command.

## North Star metric

Validated useful work completed per human management hour, within quality, cost, security and reliability
guardrails.

## Fixed direction and open decisions

- Fixed: AgentsMill Age of Agents is the starting point; Retold is the gameplay benchmark; build first and
  contribute selectively upstream later; evaluate Blender, Unity, FLORA and Higgsfield MCPs early; keep
  Grok Build and Grok Bot as separate targets; use first principles and Theory of Constraints.
- Proposed defaults to validate: local-first browser MVP, modular monolith, demo-first flow, existing
  fantasy visuals first with other themes preserved, Claude Code as the first real execution slice,
  weighted engine scoring and the latency targets in `EVALUATION.md`.
- Open decisions needing the product owner: final renderer, art direction, target hardware beyond the
  agreed benchmark machine, budget, commercialization, future branding, provider control interfaces,
  deployment model and collaboration features.
