import type { PendingQuestion } from '@agent-citadel/shared';
import type { World } from '../world.js';
import type { SimTrace, SimTraceEvent } from './types.js';

/**
 * Projects simulator trace events onto the existing observation-mode World.
 * One trace event maps to zero or one World mutation; timestamps come from the
 * configured epoch plus logical time so the projection is reproducible.
 */
export class WorldProjector {
  private questions = new Map<string, PendingQuestion>();
  private resolvedQuestions = new Set<string>();

  constructor(
    private readonly world: World,
    private epochMs: number,
  ) {}

  setEpochMs(epochMs: number): void {
    this.epochMs = epochMs;
  }

  openQuestions(): PendingQuestion[] {
    return [...this.questions.values()];
  }

  /** Answers a simulator pending question from the UI; later trace resolution is ignored. */
  resolveApproval(id: string, decision: 'allow' | 'deny'): boolean {
    if (!this.questions.has(id)) return false;
    this.resolvedQuestions.add(id);
    this.questions.delete(id);
    this.world.emitCustom({ type: 'pending-question-resolved', id });
    void decision; // trace-level decision stays deterministic; UI resolution only closes the prompt
    return true;
  }

  private iso(logicalTimeMs: number): string {
    return new Date(this.epochMs + logicalTimeMs).toISOString();
  }

  private patchHero(agentId: string | undefined, logicalTimeMs: number, patch: Record<string, unknown>): void {
    if (!agentId) return;
    const hero = this.world.getHero(agentId);
    if (!hero) return;
    this.world.upsertHero({ ...hero, ...patch, lastActivityAt: this.iso(logicalTimeMs) });
  }

  apply(event: SimTraceEvent): void {
    const ts = this.iso(event.logicalTimeMs);
    switch (event.kind) {
      case 'agent-spawned': {
        const p = event.payload;
        this.world.upsertHero({
          sessionId: p.sessionId,
          agent: 'claude',
          title: p.title,
          projectDir: p.projectDir,
          projectName: p.projectName,
          workingDir: p.projectDir,
          model: p.model,
          gitBranch: p.gitBranch,
          teamColor: p.teamColor,
          state: 'idle',
          tokens: { input: 0, output: 0 },
          contextTokens: p.contextTokens,
          contextWindowTokens: p.contextWindowTokens,
          startedAt: ts,
          lastActivityAt: ts,
        });
        break;
      }
      case 'agent-state':
        this.patchHero(event.agentId, event.logicalTimeMs, {
          state: event.payload.state,
          currentTool: undefined,
          toolDetail: undefined,
        });
        break;
      case 'tool-call': {
        const hero = event.agentId ? this.world.getHero(event.agentId) : undefined;
        if (!hero) break;
        const recentActions = [
          { tool: event.payload.tool, detail: event.payload.detail, ts },
          ...(hero.recentActions ?? []),
        ].slice(0, 5);
        this.world.upsertHero({
          ...hero,
          state: 'working',
          currentTool: event.payload.tool,
          toolDetail: event.payload.detail,
          recentActions,
          lastActivityAt: ts,
        });
        break;
      }
      case 'resource':
        this.patchHero(event.agentId, event.logicalTimeMs, {
          tokens: { input: event.payload.inputTokens, output: event.payload.outputTokens },
          contextTokens: event.payload.contextTokens,
          contextWindowTokens: event.payload.contextWindowTokens,
        });
        break;
      case 'transcript':
        if (!event.agentId) break;
        this.world.emitTranscriptLine({
          type: 'transcript-line',
          line: { sessionId: event.agentId, role: event.payload.role, text: event.payload.text, ts },
        });
        break;
      case 'mission-started':
        if (!event.agentId) break;
        this.world.startMission({
          id: event.payload.taskId,
          sessionId: event.agentId,
          prompt: event.payload.prompt,
          status: 'active',
          startedAt: ts,
        });
        break;
      case 'mission-finished':
        this.world.completeMission(
          event.payload.taskId,
          event.payload.status === 'completed' ? 'completed' : 'failed',
          ts,
        );
        break;
      case 'subagent-spawned':
      case 'subagent-updated': {
        const p = event.payload;
        this.world.upsertPeon({
          agentId: p.peonId,
          parentSessionId: p.parentSessionId,
          state: p.state,
          ...(p.currentTool !== undefined ? { currentTool: p.currentTool } : {}),
          description: p.description,
        });
        break;
      }
      case 'subagent-completed':
        this.world.completePeon(event.payload.peonId);
        break;
      case 'approval-requested': {
        const p = event.payload;
        if (!event.agentId || this.resolvedQuestions.has(p.questionId)) break;
        const question: PendingQuestion = {
          id: p.questionId,
          sessionId: event.agentId,
          source: 'sdk',
          kind: p.kind,
          tool: p.tool,
          detail: p.detail,
          options: [{ label: 'Allow' }, { label: 'Deny' }],
          createdAt: ts,
        };
        this.questions.set(p.questionId, question);
        this.world.emitCustom({ type: 'pending-question', question });
        break;
      }
      case 'approval-resolved': {
        const id = event.payload.questionId;
        if (this.resolvedQuestions.has(id)) break;
        this.resolvedQuestions.add(id);
        this.questions.delete(id);
        this.world.emitCustom({ type: 'pending-question-resolved', id });
        break;
      }
      case 'task-assigned':
      case 'command-acknowledged':
      case 'task-queued':
      case 'task-started':
      case 'task-cancelled':
      case 'receipt-ambiguous':
      case 'receipt-reconciled':
      case 'provider-disconnected':
      case 'provider-reconnected':
      case 'delay':
      case 'burst':
        // Trace-level bookkeeping and fault markers intentionally change no World state.
        break;
      default: {
        const exhaustive: never = event;
        void exhaustive;
      }
    }
  }
}

/** Applies a whole trace to a fresh World; returns the projector for question inspection. */
export function projectTrace(world: World, trace: SimTrace, epochMs: number): WorldProjector {
  const projector = new WorldProjector(world, epochMs);
  for (const event of trace.events) projector.apply(event);
  return projector;
}
