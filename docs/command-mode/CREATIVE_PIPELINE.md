# Creative pipeline and asset production

MCP tooling is a development-time capability, not a real-time game dependency. Evaluate actual tool
availability, authentication, license, security, cost and output quality before adoption; verify current
official documentation rather than trusting candidate URLs. No paid credits, sensitive uploads or
purchase happen without approval.

## Candidate tools (Phase 0C evaluation)

| Tool | Intended use | Reference to verify before connecting |
| --- | --- | --- |
| Blender MCP | Model buildings/characters, rig, animate, bake textures, render sprites, optimize game-ready exports; prefer local isolated experiments. | Community MCP (e.g. github.com/ahujasid/mcp-for-blender) |
| Unity MCP | Editor automation, scene creation, terrain, camera, animation, navigation, profiling and tests; only in an isolated Unity prototype. | Unity AI tooling documentation |
| FLORA MCP | Visual direction, consistent original mythological concepts, characters/buildings, textures and repeatable workflows. | flora.ai/mcp, agents.flora.ai/mcp |
| Higgsfield MCP | Motion studies, cinematic/animation reference and promotional assets; not a replacement for interactive rendering. | Higgsfield MCP documentation, mcp.higgsfield.ai/mcp |

Evaluation must record availability, authentication requirements, license, security, cost and output
quality for each tool, and document blockers instead of inventing access.

## Target pipeline

original art direction → FLORA concepts/textures and optional Higgsfield motion references → Blender
modeling/rigging/baking/optimization → versioned engine-independent master assets → import into the
selected renderer. Prefer glTF/GLB, texture and sprite atlases and animation clips where appropriate.

Track provenance, prompts/workflows if permitted, generation model/version, licenses, source files,
export settings and performance for every produced asset. Test at least one representative approved
concept-to-game-ready asset; measure quality, generation time, manual cleanup, cost, consistency,
reproducibility, import compatibility and frame/memory impact.

## Rules

- Use original art and branding. Never copy proprietary game assets or protected designs.
- Bundled assets in `packages/client/public/assets/` are PixelLab-generated and released under MIT per
  the LICENSE art-assets notice. Optional packs from `assets-manifest.json` are downloaded locally into
  git-ignored `downloads/` and several forbid redistribution; never commit them.
- Do not upload sensitive project data to external creative services; isolate tools capable of
  arbitrary code execution; install no untrusted arbitrary-code tools into privileged environments.
- Final art direction and paid creative credits require explicit product-owner approval.
- Preserve the existing fantasy and sci-fi visual baseline until an approved replacement exists.
