# Agent integrations

Provider priorities are proposals and can change after verification. Every row starts as an
evidence-backed capability question; no interface is assumed until official documentation or a verified
implementation confirms it. Capability matrix columns to fill per provider: observation, launch, task
assignment, event streaming, cancellation, permission prompts, usage/cost, authentication, rate limits,
supported versions, licensing, evidence.

| Provider / runtime | Initial intent | Verified status in this fork |
| --- | --- | --- |
| Claude Code | P0: preserve monitoring; existing beta launch support through optional Claude Agent SDK is the candidate first real command slice. | Upstream watcher and `/session-token`, `/sessions/launch`, `/sessions/:id/message`, `/sessions/:id/stop` routes exist; SDK optional dependency. Launch/auth path documented in `docs/launch-agent.md`. Not exercised in baseline (needs credentials/metered runs, not approved). |
| Codex | P0: preserve existing watcher; next active-control candidate. | Upstream transcript watcher exists (`AOA_SOURCES=codex`); control interface unverified. |
| OpenCode | P1: preserve existing watcher/poller; evaluate control interfaces. | Upstream watcher and OpenCode poller exist; control interface unverified. |
| Grok Build | P1: coding agent; verify official headless/SDK/ACP interfaces and execution capabilities. | Not implemented upstream; unverified. Keep separate from Grok Bot. |
| Grok Bot | P1: separate general-purpose/research target; identify supported xAI APIs; do not assume consumer bot control is available. | Not implemented upstream; unverified. |
| OpenClaw | P1: general-purpose autonomous agent adapter evaluation. | Not implemented upstream; unverified. |
| Gemini | P2: verify supported multimodal and agent execution interfaces. | Not implemented upstream; unverified. |
| Infinitary | P2: runtime integration exploration; initially the development harness, not a production dependency. | Development harness only. |
| Koda and other upstream integrations | Preserve if present; verify actual current implementation. | Upstream watcher supports Koda (`AOA_SOURCES=koda`). Other upstream integrations to be checked as found. |
| Custom agents | Extensible CLI, REST, SDK and MCP-enabled interfaces where appropriate. | Not implemented; interface selection later. |

## Requirements

- Implement one reliable real vertical slice before expanding active control. No metered runs without
  approval.
- Providers may be observation-only; unsupported controls must be disabled or clearly marked unavailable.
- Keep demo and real execution visibly distinct; never present simulated results as real.
- Preserve provider permission prompts, pending-question flows and least-privilege workspace/path
  validation. In-game skills never grant real permissions.
- Record verified interfaces, versions, licenses and evidence here as each provider is checked.
