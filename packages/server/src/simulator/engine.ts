import { createRng, type Rng } from './rng.js';
import { sealTrace, traceMetaFromConfig, type TraceMeta } from './trace.js';
import {
  normalizeConfig,
  type NormalizedSimConfig,
  type SimConfig,
  type SimEventKind,
  type SimPayloadFor,
  type SimTraceEvent,
  type SimTrace,
} from './types.js';

/**
 * Deterministic discrete-event generator for the demo provider simulator.
 * Flows are generators that yield emits, waits, and bounded-concurrency slot
 * requests; a min-heap scheduler interleaves them by logical time only, so
 * wall-clock speed never changes the resulting trace.
 */

export type EmitStep = {
  [K in SimEventKind]: {
    type: 'emit';
    kind: K;
    payload: SimPayloadFor<K>;
    agentId?: string;
    taskId?: string;
    commandId?: string;
  };
}[SimEventKind];

export type SimStep =
  | EmitStep
  | { type: 'wait'; ms: number }
  | { type: 'acquire'; startEvent: EmitStep; queueEvent: EmitStep }
  | { type: 'release' };

type AcquireResult = { queued: boolean } | undefined;
type Flow = Generator<SimStep, void, AcquireResult | undefined>;

const PROMPTS = [
  'Fix the payments module tests',
  'Add CSV and PDF report export',
  'Refactor auth token refresh',
  'Migrate the settings schema',
  'Write the release checklist',
  'Optimize the build cache',
  'Repair a flaky integration test',
  'Add a health check endpoint',
  'Tune worker pool sizes',
  'Import the legacy backlog',
  'Draft the onboarding guide',
  'Harden file upload validation',
  'Profile the slow dashboard query',
  'Split an oversized module',
  'Add audit log retention',
  'Retry idempotent webhooks',
  'Prune unused dependencies',
  'Update CLI help text',
  'Verify theme contrast',
  'Index transcript search',
];
const PROJECTS = ['payments', 'checkout', 'atlas', 'beacon', 'citadel', 'harbor', 'ledger', 'realm'];
const MODELS = ['claude-sonnet-4-6', 'claude-opus-4-8', 'claude-haiku-4-5', 'claude-fable-5'];
const BRANCHES = ['main', 'feature/payments', 'fix/export', 'release/0.8'];
const SUBAGENT_DESCRIPTIONS = ['Researching repository context', 'Scanning related tests', 'Checking export formats'];

interface AgentSpec {
  /** 1-based number used in stable identifiers and display names. */
  number: number;
  index: number;
  agentId: string;
  sessionId: string;
  role: number;
  title: string;
  projectDir: string;
  projectName: string;
  model: string;
  gitBranch: string;
  teamColor: number;
  contextWindowTokens: number;
  promptOffset: number;
}

interface Usage {
  input: number;
  output: number;
  context: number;
  window: number;
}

interface AgentCtx {
  spec: AgentSpec;
  cfg: NormalizedSimConfig;
  rng: Rng;
  usage: Usage;
  pace: number;
  emit<K extends SimEventKind>(
    kind: K,
    payload: SimPayloadFor<K>,
    extra?: { taskId?: string; commandId?: string; agentId?: string },
  ): SimStep;
}

function emitOf<K extends SimEventKind>(
  kind: K,
  payload: SimPayloadFor<K>,
  extra?: { taskId?: string; commandId?: string; agentId?: string },
): EmitStep {
  return { type: 'emit', kind, payload, ...(extra ?? {}) } as EmitStep;
}

function agentSpec(config: NormalizedSimConfig, index: number): AgentSpec {
  const rng = createRng(config.seed).fork(`agent-spec:${index}`);
  const number = index + 1;
  const agentId = `sim-agent-${String(number).padStart(4, '0')}`;
  const promptOffset = (index + config.seed) % PROMPTS.length;
  const project = PROJECTS[index % PROJECTS.length];
  return {
    number,
    index,
    agentId,
    sessionId: agentId,
    role: index % 5,
    title: `${PROMPTS[promptOffset]} #${number}`,
    projectDir: `/sim/${project}`,
    projectName: `sim-${project}`,
    model: MODELS[rng.int(0, MODELS.length - 1)],
    gitBranch: BRANCHES[rng.int(0, BRANCHES.length - 1)],
    teamColor: index % 12,
    contextWindowTokens: rng.chance(0.25) ? 1_000_000 : 200_000,
    promptOffset,
  };
}

function createCtx(spec: AgentSpec, config: NormalizedSimConfig): AgentCtx {
  const rng = createRng(config.seed).fork(`agent-flow:${spec.index}:iteration:${config.iteration}`);
  const pace = Math.max(0.2, Math.min(2, Math.sqrt(20 / config.agents)));
  const ctx: AgentCtx = {
    spec,
    cfg: config,
    rng,
    pace,
    usage: { input: 0, output: 0, context: 24_000, window: spec.contextWindowTokens },
    emit: (kind, payload, extra) => emitOf(kind, payload, extra),
  };
  return ctx;
}

const scaled = (ctx: AgentCtx, ms: number): number => Math.max(15, Math.round(ms * ctx.pace));

function wait(ms: number): SimStep | undefined {
  return ms > 0 ? { type: 'wait', ms } : undefined;
}

/** Yields a wait step only when it is positive, keeping zero-duration steps out of traces. */
function* pause(ctx: AgentCtx, ms: number): Flow {
  const step = wait(scaled(ctx, ms));
  if (step) yield step;
}

function promptFor(ctx: AgentCtx, taskSeq: number): string {
  return PROMPTS[(ctx.spec.promptOffset + taskSeq) % PROMPTS.length];
}

function taskRef(ctx: AgentCtx, taskSeq: number): { taskId: string; commandId: string } {
  return {
    taskId: `sim-task-${ctx.spec.number}-${ctx.cfg.iteration}-${taskSeq}`,
    commandId: `sim-cmd-${ctx.spec.number}-${ctx.cfg.iteration}-${taskSeq}`,
  };
}

function* account(ctx: AgentCtx, ref: { taskId: string; commandId: string }): Flow {
  ctx.usage.input += ctx.rng.int(600, 1800);
  ctx.usage.output += ctx.rng.int(120, 520);
  ctx.usage.context = Math.min(ctx.usage.window, ctx.usage.context + ctx.rng.int(1200, 6000));
  yield ctx.emit(
    'resource',
    {
      inputTokens: ctx.usage.input,
      outputTokens: ctx.usage.output,
      contextTokens: ctx.usage.context,
      contextWindowTokens: ctx.usage.window,
    },
    ref,
  );
}

function* toolWork(
  ctx: AgentCtx,
  ref: { taskId: string; commandId: string },
  tool: string,
  detail: string,
): Flow {
  yield ctx.emit('tool-call', { tool, detail }, ref);
  yield* pause(ctx, ctx.rng.int(120, 320));
  yield* account(ctx, ref);
}

function* spawnSubagent(ctx: AgentCtx, ref: { taskId: string; commandId: string }, seq: number): Flow {
  const peonId = `sim-peon-${ctx.spec.number}-${ctx.cfg.iteration}-${seq}`;
  const description = ctx.rng.pick(SUBAGENT_DESCRIPTIONS);
  const base = { peonId, parentSessionId: ctx.spec.sessionId, description };
  yield ctx.emit('subagent-spawned', { ...base, state: 'working', currentTool: 'Grep' }, ref);
  yield* pause(ctx, ctx.rng.int(120, 240));
  yield ctx.emit('subagent-updated', { ...base, state: 'working', currentTool: 'Read' }, ref);
}

function* emitIdleGap(ctx: AgentCtx): Flow {
  // Keeps aggregate event rate bounded as agent count grows, so 500 agents is a
  // sustained load rather than an unbounded flood.
  const targetTotalRate = Math.min(600, Math.max(25, ctx.cfg.agents * 2));
  const cycleMs = (12 * 1000 * ctx.cfg.agents) / targetTotalRate;
  const gap = Math.max(60, Math.round(cycleMs - 2000 * ctx.pace));
  yield* pause(ctx, gap);
}

type TaskVariant = 'success' | 'failure' | 'approval' | 'cancel' | 'ambiguous-reconnect';

interface TaskOptions {
  taskSeq: number;
  variant: TaskVariant;
  /** Emit one burst of transcript events after this task (only used for agent index 4). */
  burst?: boolean;
}

function* runTask(ctx: AgentCtx, opts: TaskOptions): Flow {
  const ref = taskRef(ctx, opts.taskSeq);
  const prompt = promptFor(ctx, opts.taskSeq);
  const { taskId, commandId } = ref;
  const emit = ctx.emit;

  yield emit('task-assigned', { taskId, commandId, prompt }, ref);
  yield* pause(ctx, ctx.rng.int(20, 120));
  const ambiguous =
    opts.variant === 'ambiguous-reconnect' ||
    (ctx.cfg.faults.ambiguousAckEvery !== undefined &&
      (ctx.spec.index + 1) % ctx.cfg.faults.ambiguousAckEvery === 0);
  if (ambiguous) {
    yield emit(
      'receipt-ambiguous',
      {
        taskId,
        commandId,
        reason: opts.variant === 'ambiguous-reconnect' ? 'transport-reset' : 'ack-timeout',
      },
      ref,
    );
    yield* pause(ctx, ctx.rng.int(80, 200));
    yield emit(
      'receipt-reconciled',
      {
        taskId,
        commandId,
        outcome: (ctx.spec.index + opts.taskSeq) % 2 === 0 ? 'confirmed' : 'duplicate-suppressed',
      },
      ref,
    );
  }
  yield emit('command-acknowledged', { taskId, commandId }, ref);
  yield {
    type: 'acquire',
    startEvent: emitOf('task-started', { taskId }, ref),
    queueEvent: emitOf(
      'task-queued',
      { taskId, activeTasks: ctx.cfg.maxConcurrency },
      ref,
    ),
  };
  yield emit('mission-started', { taskId, commandId, prompt }, ref);
  yield emit('transcript', { role: 'user', text: prompt }, ref);

  yield emit('agent-state', { state: 'thinking' }, ref);
  yield* pause(ctx, ctx.rng.int(80, 180));
  yield* toolWork(ctx, ref, 'Read', 'src/module.ts');
  yield emit('agent-state', { state: 'working' }, ref);

  if (opts.variant === 'cancel') {
    yield* spawnSubagent(ctx, ref, 1);
    yield* toolWork(ctx, ref, 'Grep', 'TODO');
    yield* pause(ctx, 220);
    const peonId = `sim-peon-${ctx.spec.number}-${ctx.cfg.iteration}-1`;
    yield emit('task-cancelled', { taskId, reason: 'Cancelled by simulated user', cancelledBy: 'user' }, ref);
    yield emit('subagent-completed', { peonId }, ref);
    yield emit(
      'mission-finished',
      { taskId, status: 'cancelled', summary: 'Task cancelled before completion' },
      ref,
    );
    yield emit('transcript', { role: 'assistant', text: 'Task cancelled.' }, ref);
    yield emit('agent-state', { state: 'idle' }, ref);
    yield { type: 'release' };
    return;
  }

  if (opts.variant === 'approval') {
    yield emit('agent-state', { state: 'awaiting-input' }, ref);
    const questionId = `sim-question-${ctx.spec.number}-${ctx.cfg.iteration}-${opts.taskSeq}`;
    yield emit(
      'approval-requested',
      { questionId, kind: 'tool-permission', tool: 'Bash', detail: 'npm test' },
      ref,
    );
    yield* pause(ctx, ctx.rng.int(300, 650));
    yield emit('approval-resolved', { questionId, decision: 'allow' }, ref);
    yield emit('agent-state', { state: 'working' }, ref);
  }

  if (opts.variant === 'ambiguous-reconnect') {
    yield emit('provider-disconnected', { reason: 'stream-reset' }, ref);
    yield emit('agent-state', { state: 'recovering' }, ref);
    const delayMs = scaled(ctx, 260);
    yield emit('delay', { delayMs, reason: 'reconnect-backoff' }, ref);
    yield* pause(ctx, 260);
    yield emit('provider-reconnected', { reason: 'stream-restored', resync: true }, ref);
    yield emit('agent-state', { state: 'working' }, ref);
  }

  if (opts.variant === 'failure') {
    yield* toolWork(ctx, ref, 'Edit', 'payments.ts');
    yield emit('agent-state', { state: 'error' }, ref);
    yield emit('mission-finished', { taskId, status: 'failed', summary: 'Tests failed: 2 assertions' }, ref);
    yield emit('transcript', { role: 'assistant', text: 'Tests failed: 2 assertions. Recovering.' }, ref);
    yield emit('agent-state', { state: 'recovering' }, ref);
    yield { type: 'release' };
    yield* pause(ctx, 200);
    yield emit('agent-state', { state: 'idle' }, ref);
    return;
  }

  // Successful path (also the second half of approval / reconnect / retry flows).
  if (opts.variant === 'success' || opts.variant === 'approval' || opts.variant === 'ambiguous-reconnect') {
    if (opts.variant !== 'approval') {
      yield* spawnSubagent(ctx, ref, 2);
      yield* toolWork(ctx, ref, 'Grep', 'payment');
    }
    yield* toolWork(ctx, ref, 'Edit', 'payments.ts');
    if (opts.variant === 'approval') {
      yield* toolWork(ctx, ref, 'Bash', 'npm test');
    }
    yield emit('agent-state', { state: 'returning' }, ref);
    yield emit(
      'mission-finished',
      { taskId, status: 'completed', summary: 'Work verified and completed' },
      ref,
    );
    yield emit('transcript', { role: 'assistant', text: `Completed: ${prompt}` }, ref);
    yield { type: 'release' };
    yield* pause(ctx, 160);
    yield emit('agent-state', { state: 'idle' }, ref);
  }

  if (opts.burst && ctx.spec.index === 4) {
    const burstId = `sim-burst-${ctx.cfg.iteration}-${opts.taskSeq}`;
    const size = Math.max(5, Math.min(25, ctx.cfg.agents));
    yield emit('burst', { burstId, size }, ref);
    for (let i = 0; i < size; i++) {
      yield emit('transcript', { role: 'assistant', text: `Burst ${burstId} line ${i + 1}/${size}` }, ref);
    }
  }
}

function* agentFlow(spec: AgentSpec, config: NormalizedSimConfig): Flow {
  const ctx = createCtx(spec, config);
  const emit = ctx.emit;
  // Spread spawns over the first half-second so 500 agents do not all arrive on tick 0.
  const spawnDelay = Math.min(500, (spec.index % 50) * 10);
  if (spawnDelay > 0) yield { type: 'wait', ms: spawnDelay };
  yield emit('agent-spawned', {
    sessionId: spec.sessionId,
    title: spec.title,
    projectDir: spec.projectDir,
    projectName: spec.projectName,
    model: spec.model,
    gitBranch: spec.gitBranch,
    teamColor: spec.teamColor,
    contextTokens: 24_000,
    contextWindowTokens: spec.contextWindowTokens,
  });
  yield emit('agent-state', { state: 'idle' });
  const stagger = Math.floor((spec.index * 137) % Math.max(1, Math.min(config.loopMs / 3, 20_000)));
  if (stagger > 0) yield { type: 'wait', ms: stagger };

  let taskSeq = 1;
  while (true) {
    switch (spec.role) {
      case 0:
        yield* runTask(ctx, { taskSeq, variant: 'success' });
        yield* emitIdleGap(ctx);
        taskSeq += 1;
        break;
      case 1:
        yield* runTask(ctx, { taskSeq, variant: 'failure' });
        yield* pause(ctx, 120);
        yield* runTask(ctx, { taskSeq: taskSeq + 1, variant: 'success' });
        yield* emitIdleGap(ctx);
        taskSeq += 2;
        break;
      case 2:
        yield* runTask(ctx, { taskSeq, variant: 'approval' });
        yield* emitIdleGap(ctx);
        taskSeq += 1;
        break;
      case 3:
        yield* runTask(ctx, { taskSeq, variant: 'cancel' });
        yield* emitIdleGap(ctx);
        taskSeq += 1;
        break;
      default:
        yield* runTask(ctx, { taskSeq, variant: 'ambiguous-reconnect', burst: taskSeq === 1 });
        yield* emitIdleGap(ctx);
        taskSeq += 1;
        break;
    }
  }
}

/** Periodic burst injection from the `bursts` scenario or `faults.burstEveryMs`. */
function* burstFlow(config: NormalizedSimConfig): Flow {
  const every = config.faults.burstEveryMs;
  if (!every) return;
  const size = config.faults.burstSize;
  let count = 0;
  while (true) {
    yield { type: 'wait', ms: every };
    count += 1;
    const target = `sim-agent-${String(((count - 1) % config.agents) + 1).padStart(4, '0')}`;
    const burstId = `sim-fault-burst-${config.iteration}-${count}`;
    yield emitOf('burst', { burstId, size }, { agentId: target });
    for (let i = 0; i < size; i++) {
      yield emitOf(
        'transcript',
        { role: 'assistant', text: `Fault burst ${burstId} line ${i + 1}/${size}` },
        { agentId: target },
      );
    }
    // Let the scheduler interleave other flows at this time before the next burst.
    yield { type: 'wait', ms: 1 };
  }
}

function visualWait(ms: number): SimStep {
  return { type: 'wait', ms };
}

function* visualFlow(spec: AgentSpec, config: NormalizedSimConfig): Flow {
  const ctx = createCtx(spec, config);
  const emit = ctx.emit;
  const ref = taskRef(ctx, 1);
  const prompt = promptFor(ctx, 1);
  switch (spec.role) {
    case 0:
      yield emit('agent-spawned', spawnPayload(spec));
      yield emit('task-assigned', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(200);
      yield emit('command-acknowledged', ref, ref);
      yield emit('task-started', { taskId: ref.taskId }, ref);
      yield emit('mission-started', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(80);
      yield emit('agent-state', { state: 'working' }, ref);
      yield emit('tool-call', { tool: 'Edit', detail: 'payments.ts' }, ref);
      yield visualWait(100);
      yield* account(ctx, ref);
      yield emit('subagent-spawned', {
        peonId: `sim-peon-${spec.number}-0-1`,
        parentSessionId: spec.sessionId,
        description: 'Scanning related tests',
        state: 'working',
        currentTool: 'Grep',
      }, ref);
      yield visualWait(220);
      yield emit('subagent-updated', {
        peonId: `sim-peon-${spec.number}-0-1`,
        parentSessionId: spec.sessionId,
        description: 'Scanning related tests',
        state: 'working',
        currentTool: 'Read',
      }, ref);
      yield visualWait(260);
      yield emit('tool-call', { tool: 'Bash', detail: 'npm test — payments' }, ref);
      yield visualWait(60);
      yield* account(ctx, ref);
      return;
    case 1:
      yield emit('agent-spawned', spawnPayload(spec));
      yield emit('task-assigned', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(160);
      yield emit('command-acknowledged', ref, ref);
      yield emit('task-started', { taskId: ref.taskId }, ref);
      yield emit('mission-started', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(60);
      yield emit('agent-state', { state: 'thinking' }, ref);
      yield visualWait(500);
      yield emit('tool-call', { tool: 'Grep', detail: 'PaymentError' }, ref);
      yield visualWait(80);
      yield* account(ctx, ref);
      return;
    case 2:
      yield emit('agent-spawned', spawnPayload(spec));
      yield emit('task-assigned', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(140);
      yield emit('command-acknowledged', ref, ref);
      yield emit('task-started', { taskId: ref.taskId }, ref);
      yield emit('mission-started', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(60);
      yield emit('agent-state', { state: 'working' }, ref);
      yield emit('tool-call', { tool: 'Edit', detail: 'payments.ts' }, ref);
      yield visualWait(90);
      yield* account(ctx, ref);
      yield visualWait(140);
      yield emit('agent-state', { state: 'error' }, ref);
      yield emit('mission-finished', { taskId: ref.taskId, status: 'failed', summary: 'Tests failed: 2 assertions' }, ref);
      yield emit('transcript', { role: 'assistant', text: 'Tests failed: 2 assertions. Recovering.' }, ref);
      return;
    case 3:
      yield emit('agent-spawned', spawnPayload(spec));
      yield emit('task-assigned', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(150);
      yield emit('command-acknowledged', ref, ref);
      yield emit('task-started', { taskId: ref.taskId }, ref);
      yield emit('mission-started', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(70);
      yield emit('agent-state', { state: 'working' }, ref);
      yield emit('tool-call', { tool: 'Read', detail: 'src/module.ts' }, ref);
      yield visualWait(100);
      yield* account(ctx, ref);
      yield visualWait(250);
      yield emit('tool-call', { tool: 'Write', detail: 'export.ts' }, ref);
      yield visualWait(80);
      yield* account(ctx, ref);
      yield visualWait(320);
      yield emit('tool-call', { tool: 'Bash', detail: 'npm test — export' }, ref);
      yield visualWait(60);
      yield* account(ctx, ref);
      return;
    default:
      yield emit('agent-spawned', spawnPayload(spec));
      yield emit('task-assigned', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(130);
      yield emit('command-acknowledged', ref, ref);
      yield emit('task-started', { taskId: ref.taskId }, ref);
      yield emit('mission-started', { taskId: ref.taskId, commandId: ref.commandId, prompt }, ref);
      yield visualWait(60);
      yield emit('agent-state', { state: 'working' }, ref);
      yield emit('tool-call', { tool: 'Read', detail: 'src/module.ts' }, ref);
      yield visualWait(90);
      yield* account(ctx, ref);
      yield emit('subagent-spawned', {
        peonId: `sim-peon-${spec.number}-0-1`,
        parentSessionId: spec.sessionId,
        description: 'Checking export formats',
        state: 'working',
        currentTool: 'Grep',
      }, ref);
      yield visualWait(180);
      yield emit('subagent-updated', {
        peonId: `sim-peon-${spec.number}-0-1`,
        parentSessionId: spec.sessionId,
        description: 'Checking export formats',
        state: 'working',
        currentTool: 'Read',
      }, ref);
      yield visualWait(200);
      yield emit('task-cancelled', { taskId: ref.taskId, reason: 'Cancelled by simulated user', cancelledBy: 'user' }, ref);
      yield emit('subagent-completed', { peonId: `sim-peon-${spec.number}-0-1` }, ref);
      yield emit('mission-finished', { taskId: ref.taskId, status: 'cancelled', summary: 'Task cancelled before completion' }, ref);
      yield emit('transcript', { role: 'assistant', text: 'Task cancelled.' }, ref);
      yield emit('agent-state', { state: 'idle' }, ref);
      return;
  }
}

function spawnPayload(spec: AgentSpec) {
  return {
    sessionId: spec.sessionId,
    title: spec.title,
    projectDir: spec.projectDir,
    projectName: spec.projectName,
    model: spec.model,
    gitBranch: spec.gitBranch,
    teamColor: spec.teamColor,
    contextTokens: 24_000,
    contextWindowTokens: spec.contextWindowTokens,
  };
}

interface HeapEntry {
  flow: Flow;
  agentId?: string;
  time: number;
  order: number;
  done: boolean;
}

function pushHeap(heap: HeapEntry[], entry: HeapEntry): void {
  heap.push(entry);
  let i = heap.length - 1;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    if (!before(heap[i], heap[parent])) break;
    [heap[i], heap[parent]] = [heap[parent], heap[i]];
    i = parent;
  }
}

function popHeap(heap: HeapEntry[]): HeapEntry {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length > 0) {
    heap[0] = last;
    let i = 0;
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;
      if (left < heap.length && before(heap[left], heap[smallest])) smallest = left;
      if (right < heap.length && before(heap[right], heap[smallest])) smallest = right;
      if (smallest === i) break;
      [heap[i], heap[smallest]] = [heap[smallest], heap[i]];
      i = smallest;
    }
  }
  return top;
}

function before(a: HeapEntry, b: HeapEntry): boolean {
  return a.time < b.time || (a.time === b.time && a.order < b.order);
}

interface EventInput {
  kind: SimEventKind;
  payload: unknown;
  agentId?: string;
  taskId?: string;
  commandId?: string;
}

function buildEvent(config: NormalizedSimConfig, seq: number, time: number, input: EventInput): SimTraceEvent {
  return {
    seq,
    logicalTimeMs: time,
    iteration: config.iteration,
    ...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
    ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
    ...(input.commandId !== undefined ? { commandId: input.commandId } : {}),
    kind: input.kind,
    payload: input.payload,
  } as SimTraceEvent;
}

function runScheduler(flows: { flow: Flow; agentId?: string }[], config: NormalizedSimConfig): SimTraceEvent[] {
  const cutoff =
    config.iteration === 0 && config.pauseAtMs !== undefined
      ? Math.min(config.loopMs, config.pauseAtMs)
      : config.loopMs;
  const events: SimTraceEvent[] = [];
  const heap: HeapEntry[] = [];
  let order = 0;
  const schedule = (entry: HeapEntry, time: number): void => {
    entry.time = time;
    entry.order = order++;
    pushHeap(heap, entry);
  };
  for (const { flow, agentId } of flows) {
    schedule({ flow, agentId, time: 0, order: 0, done: false }, 0);
  }
  let active = 0;
  const waiters: { entry: HeapEntry; startEvent: EmitStep }[] = [];
  const emit = (entry: HeapEntry, step: EmitStep, time: number): void => {
    const agentId = step.agentId ?? entry.agentId;
    events.push(
      buildEvent(config, events.length, time, {
        kind: step.kind,
        payload: step.payload,
        agentId,
        taskId: step.taskId,
        commandId: step.commandId,
      }),
    );
  };
  const grantWaiters = (time: number): void => {
    while (active < config.maxConcurrency && waiters.length > 0) {
      const waiter = waiters.shift()!;
      active += 1;
      emit(waiter.entry, waiter.startEvent, time);
      schedule(waiter.entry, time);
    }
  };
  const runEntry = (entry: HeapEntry): void => {
    let input: AcquireResult;
    while (true) {
      const next = entry.flow.next(input);
      input = undefined;
      if (next.done) {
        entry.done = true;
        return;
      }
      const step = next.value;
      if (step.type === 'emit') {
        emit(entry, step, entry.time);
      } else if (step.type === 'wait') {
        const nextTime = entry.time + step.ms;
        if (nextTime > cutoff) {
          entry.done = true;
          return;
        }
        schedule(entry, nextTime);
        return;
      } else if (step.type === 'acquire') {
        if (active < config.maxConcurrency) {
          active += 1;
          emit(entry, step.startEvent, entry.time);
          continue;
        }
        emit(entry, step.queueEvent, entry.time);
        waiters.push({ entry, startEvent: step.startEvent });
        return;
      } else {
        active -= 1;
        grantWaiters(entry.time);
      }
    }
  };
  while (heap.length > 0 && heap[0].time <= cutoff) {
    const entry = popHeap(heap);
    if (entry.done) continue;
    runEntry(entry);
  }
  return events;
}

/** Generates the sealed, deterministic trace for a scenario/seed/agent count. */
export function generateTrace(input: SimConfig): SimTrace {
  const config = normalizeConfig(input);
  const flows: { flow: Flow; agentId?: string }[] = [];
  if (config.scenario === 'visual') {
    for (let index = 0; index < config.agents; index++) {
      const spec = agentSpec(config, index);
      flows.push({ flow: visualFlow(spec, config), agentId: spec.agentId });
    }
  } else {
    for (let index = 0; index < config.agents; index++) {
      const spec = agentSpec(config, index);
      flows.push({ flow: agentFlow(spec, config), agentId: spec.agentId });
    }
    const burstEvery = config.scenario === 'bursts' ? 2000 : config.faults.burstEveryMs;
    if (burstEvery) {
      flows.push({
        flow: burstFlow({ ...config, faults: { ...config.faults, burstEveryMs: burstEvery, burstSize: config.faults.burstSize } }),
      });
    }
  }
  const events = runScheduler(flows, config);
  return sealTrace(traceMetaFromConfig(config), events);
}

export type { TraceMeta };
