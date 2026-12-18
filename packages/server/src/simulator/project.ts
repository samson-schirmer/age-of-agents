import type { PendingQuestion } from '@agent-citadel/shared';
import type { World } from '../world.js';
import type { SimTrace, SimTraceEvent } from './types.js';

/**
 * Projects simulator trace events onto the existing observation-mode World.
 * A trace event normally maps to zero or one World mutation, with two
 * exceptions: the first event of a new loop first finalizes leftover missions,
 * peons and questions, and a UI denial projects the failed mission, denial
 * transcript and idle hero while suppressing that task's later allow-path
 * events. Timestamps come from the configured epoch plus logical time.
 */
export class WorldProjector {
  private questions = new Map<string, PendingQuestion>();
  private questionTasks = new Map<string, string>();
  private resolvedQuestions = new Set<string>();
  private deniedTasks = new Set<string>();
  private appliedIteration: number | undefined;
  private lastLogicalTimeMs = 0;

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

  /** True once a UI denial has replaced the trace's allow path for this task. */
  isTaskDenied(taskId: string): boolean {
    return this.deniedTasks.has(taskId);
  }

  /**
   * Answers a simulator pending question from the UI. Allow follows the trace's
   * deterministic allow continuation; Deny immediately projects a failed mission
   * and suppresses the trace's allow-path events for that task, so the demo
   * outcome depends on the choice. The trace digest itself is unchanged.
   */
  resolveApproval(id: string, decision: 'allow' | 'deny'): boolean {
    const question = this.questions.get(id);
    if (!question) return false;
    this.resolvedQuestions.add(id);
    this.questions.delete(id);
    this.world.emitCustom({ type: 'pending-question-resolved', id });
    if (decision === 'deny') {
      const taskId = this.questionTasks.get(id) ?? this.activeMissionId(question.sessionId);
      if (taskId) this.projectDenial(taskId, question, this.iso(this.lastLogicalTimeMs));
    }
    return true;
  }

  private activeMissionId(sessionId: string | undefined): string | undefined {
    if (!sessionId) return undefined;
    let latest: { id: string; startedAt: string } | undefined;
    for (const mission of this.world.snapshot().missions) {
      if (mission.sessionId !== sessionId || mission.status !== 'active') continue;
      if (!latest || mission.startedAt >= latest.startedAt) latest = mission;
    }
    return latest?.id;
  }

  private projectDenial(taskId: string, question: PendingQuestion, ts: string): void {
    this.deniedTasks.add(taskId);
    const mission = this.world.snapshot().missions.find((item) => item.id === taskId);
    if (mission && mission.status === 'active') {
      this.world.completeMission(taskId, 'failed', ts);
      this.world.emitTranscriptLine({
        type: 'transcript-line',
        line: {
          sessionId: question.sessionId,
          role: 'assistant',
          text: `Permission denied: ${question.tool ?? 'tool'}${question.detail ? ` (${question.detail})` : ''}`,
          ts,
        },
      });
    }
    const hero = this.world.getHero(question.sessionId);
    if (hero) {
      this.world.upsertHero({
        ...hero,
        state: 'idle',
        currentTool: undefined,
        toolDetail: undefined,
        lastActivityAt: ts,
      });
    }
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

  /**
   * The trace cuts off mid-flow at each loop boundary, and the next iteration
   * reuses the same session ids. Close whatever the previous iteration left
   * active so stale missions, peons and questions do not survive into it.
   */
  private finalizeIteration(ts: string): void {
    const snapshot = this.world.snapshot();
    for (const mission of snapshot.missions) {
      if (mission.status === 'active') this.world.completeMission(mission.id, 'failed', ts);
    }
    for (const peon of snapshot.peons) this.world.completePeon(peon.agentId);
    for (const id of [...this.questions.keys()]) {
      this.questions.delete(id);
      this.world.emitCustom({ type: 'pending-question-resolved', id });
    }
    this.questionTasks.clear();
    this.resolvedQuestions.clear();
    this.deniedTasks.clear();
  }

  apply(event: SimTraceEvent): void {
    const ts = this.iso(event.logicalTimeMs);
    if (this.appliedIteration !== undefined && event.iteration > this.appliedIteration) {
      this.finalizeIteration(ts);
    }
    if (this.appliedIteration === undefined || event.iteration > this.appliedIteration) {
      this.appliedIteration = event.iteration;
    }
    this.lastLogicalTimeMs = event.logicalTimeMs;
    // A UI denial already produced the failed mission, transcript and idle hero;
    // the trace's remaining allow-path events for the same task must not undo it.
    if (event.taskId && this.deniedTasks.has(event.taskId)) return;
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
        const taskId = event.taskId ?? this.activeMissionId(event.agentId);
        if (taskId) this.questionTasks.set(p.questionId, taskId);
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
