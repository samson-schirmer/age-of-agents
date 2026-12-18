import { useMemo, useState, type FormEvent } from 'react';
import { isSimulatedExecution } from '@agent-citadel/shared';
import { useWorld } from '../store';
import { useCommand, submissionAgentId, submissionPrompt } from '../command-store';
import { assignTaskToSelection, taskCommand } from '../command/command-client';
import { buildTaskViews, type TaskPhase, type TaskView } from '../command/task-view';
import {
  commandActionState,
  describeAgentCapability,
  planAssignment,
  type CapabilityCategory,
  type TaskCommandKind,
} from '../command/capabilities';
import { useUi, type UiStrings } from '../i18n';
import { clip } from '../util';
import './CommandPanel.css';

const CAPABILITY_LABEL: Record<CapabilityCategory, (t: UiStrings) => string> = {
  managed: (t) => t.commandCapabilityManaged,
  'demo-only': (t) => t.commandCapabilityDemo,
  observed: (t) => t.commandCapabilityObserved,
  unsupported: (t) => t.commandCapabilityUnsupported,
};

const CAPABILITY_HINT: Record<CapabilityCategory, (t: UiStrings) => string> = {
  managed: (t) => t.commandHintManaged,
  'demo-only': (t) => t.commandHintDemo,
  observed: (t) => t.commandHintObserved,
  unsupported: (t) => t.commandHintUnsupported,
};

const LABEL_BADGE: Partial<
  Record<CapabilityCategory, { className: string; testId: string; icon: string; text: (t: UiStrings) => string }>
> = {
  'demo-only': {
    className: 'sim',
    testId: 'simulated-label',
    icon: '⚗',
    text: (t) => t.commandSimulated,
  },
  observed: {
    className: 'observed',
    testId: 'observed-label',
    icon: '👁',
    text: (t) => t.commandObserved,
  },
  managed: {
    className: 'managed',
    testId: 'managed-label',
    icon: '⚙',
    text: (t) => t.commandManaged,
  },
};

const PHASE_LABEL: Record<TaskPhase, (t: UiStrings) => string> = {
  pending: (t) => t.commandPhasePending,
  acknowledged: (t) => t.commandPhaseAcknowledged,
  queued: (t) => t.commandPhaseQueued,
  running: (t) => t.commandPhaseRunning,
  completed: (t) => t.commandPhaseCompleted,
  failed: (t) => t.commandPhaseFailed,
  cancelled: (t) => t.commandPhaseCancelled,
  rejected: (t) => t.commandPhaseRejected,
};

const TASK_ACTION_LABEL: Record<TaskCommandKind, (t: UiStrings) => string> = {
  'cancel-task': (t) => t.commandCancel,
  'retry-task': (t) => t.commandRetry,
};

const TASK_ACTION_TEST_ID: Record<TaskCommandKind, string> = {
  'cancel-task': 'cancel-button',
  'retry-task': 'retry-button',
};

/** Contextual command panel for the current selection (hidden when nothing is selected). */
export function CommandPanel() {
  const selectedIds = useWorld((s) => s.selectedSessionIds);
  const heroes = useWorld((s) => s.heroes);
  const setSelection = useWorld((s) => s.setSelection);
  const agents = useCommand((s) => s.agents);
  const providers = useCommand((s) => s.providers);
  const tasks = useCommand((s) => s.tasks);
  const submissions = useCommand((s) => s.submissions);
  const errors = useCommand((s) => s.errors);
  const connected = useCommand((s) => s.connected);
  const t = useUi();
  const [instruction, setInstruction] = useState('');
  const [feedback, setFeedback] = useState<string | undefined>();

  const selectedHeroes = selectedIds
    .map((id) => heroes[id])
    .filter((hero): hero is NonNullable<typeof hero> => Boolean(hero));

  const capabilities = selectedIds.map((id) => describeAgentCapability(id, agents, providers));
  const taskViews = useMemo(
    () => buildTaskViews(selectedIds, { agents, providers, tasks, submissions }),
    [selectedIds, agents, providers, tasks, submissions],
  );

  if (selectedIds.length === 0 || selectedHeroes.length === 0) return null;

  const plan = planAssignment(capabilities);
  const categories: CapabilityCategory[] = [...new Set(capabilities.map((capability) => capability.category))];
  if (
    capabilities.some((capability) => Object.values(capability.actionState).includes('unsupported')) &&
    !categories.includes('unsupported')
  ) {
    categories.push('unsupported');
  }

  const onAssign = (event: FormEvent): void => {
    event.preventDefault();
    const result = assignTaskToSelection(instruction);
    if (result.commandIds.length > 0) setInstruction('');
    if (result.skipped.length > 0) {
      const observed = result.skipped.some((item) => item.reason === 'observed');
      setFeedback(observed ? t.commandSkippedObserved : t.commandSkippedUnsupported);
    } else {
      setFeedback(undefined);
    }
  };

  return (
    <section className="hud-panel command-panel" data-testid="command-panel" aria-label={t.commandPanel}>
      <div className="command-head">
        <span className="command-title px">{t.commandPanel}</span>
        <div className="command-labels">
          {categories.map((category) => {
            const badge = LABEL_BADGE[category];
            if (!badge) return null;
            return (
              <span
                key={category}
                className={`command-label command-label--${badge.className}`}
                data-testid={badge.testId}
              >
                {badge.icon} {badge.text(t)}
              </span>
            );
          })}
        </div>
        <button
          className="ghost command-clear"
          data-testid="clear-selection"
          title={t.selectionClearHint}
          onClick={() => {
            setSelection([]);
            setFeedback(undefined);
          }}
        >
          {t.selectionClear}
        </button>
      </div>

      <div className="command-selection" data-testid="selected-summary" title={t.selectionShortcuts}>
        <span className="command-selected-label px">
          {t.selection} ({selectedHeroes.length})
        </span>
        <div className="command-chips">
          {selectedHeroes.map((hero) => (
            <span key={hero.sessionId} className="command-chip" data-testid="selected-chip" data-session-id={hero.sessionId}>
              {clip(hero.title, 18)} · {t.states[hero.state]}
            </span>
          ))}
        </div>
      </div>

      <div className="command-caps" data-testid="capability-badges">
        {categories.map((category) => (
          <span
            key={category}
            className={`command-cap command-cap--${category}`}
            data-testid={category === 'unsupported' ? 'unsupported-capability' : 'capability-badge'}
            data-capability={category}
            title={CAPABILITY_HINT[category](t)}
          >
            {CAPABILITY_LABEL[category](t)}
          </span>
        ))}
      </div>

      <form className="command-assign" onSubmit={onAssign}>
        <label className="command-instruction-label" htmlFor="command-instruction">
          {t.commandInstruction}
        </label>
        <textarea
          id="command-instruction"
          data-testid="instruction-input"
          className="command-instruction"
          aria-label={t.commandInstruction}
          placeholder={t.commandInstructionPlaceholder}
          rows={1}
          maxLength={4000}
          value={instruction}
          disabled={plan.targets.length === 0}
          onChange={(event) => setInstruction(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <button
          type="submit"
          className="ghost command-assign-btn"
          data-testid="assign-button"
          data-capability={plan.targets.length > 0 ? plan.targets[0].actionState['assign-task'] : 'unsupported'}
          disabled={plan.targets.length === 0 || instruction.trim().length === 0}
          title={plan.targets.length > 0 ? t.commandAssign : t.commandHintUnsupported}
        >
          {plan.targets.length > 0 ? t.commandAssign : t.commandCapabilityUnsupported}
        </button>
      </form>
      {feedback && (
        <div className="command-feedback" data-testid="assign-feedback" role="status">
          {feedback}
        </div>
      )}

      <div className="command-tasks" data-testid="task-list">
        {taskViews.length === 0 && <div className="command-empty">{t.commandNoTasks}</div>}
        {taskViews.map((view) => (
          <TaskRow key={view.key} view={view} t={t} connected={connected} />
        ))}
      </div>

      {errors.length > 0 && (
        <div className="command-errors" data-testid="command-error" role="alert">
          {t.commandRejected}: {errors[errors.length - 1].errors[0]}
        </div>
      )}
    </section>
  );
}

function TaskRow({ view, t, connected }: { view: TaskView; t: UiStrings; connected: boolean }) {
  const agents = useCommand((s) => s.agents);
  const providers = useCommand((s) => s.providers);
  const task = view.task;
  const submission = view.submission;
  const submissionAgent = submission ? submissionAgentId(submission) : undefined;
  const agentTitle = useWorld((s) => (view.sessionId ? s.heroes[view.sessionId]?.title : undefined)) ?? task?.agentId ?? submissionAgent ?? '';
  const providerId = task?.providerId ?? (submissionAgent ? agents[submissionAgent]?.providerId : undefined);
  const execution = task?.execution ?? (providerId ? providers[providerId]?.execution : undefined);
  const prompt = (submission ? submissionPrompt(submission) : undefined) ?? task?.prompt ?? '';
  const receipt = submission?.status.receipt;
  const duplicate = receipt?.duplicate === true;
  const actionCapability = view.action ? commandActionState(providerId, providers, view.action) : 'unsupported';
  const actionLabel = view.action ? TASK_ACTION_LABEL[view.action](t) : '';
  const actionTestId = view.action ? TASK_ACTION_TEST_ID[view.action] : undefined;
  const runAction = () => {
    if (view.action && task) taskCommand(view.action, task.taskId);
  };
  return (
    <div
      className={`command-task command-task--${view.phase}`}
      data-testid="task-row"
      data-task-id={task?.taskId ?? ''}
      data-command-id={submission?.envelope.commandId ?? task?.createdByCommandId ?? ''}
      data-state={view.phase}
      data-execution={execution ?? 'unknown'}
      data-attempt={task?.attempt ?? 1}
      data-run-id={task?.runId ?? ''}
    >
      <div className="command-task-head">
        <span className="command-task-prompt" title={prompt}>
          {clip(prompt, 56)}
        </span>
        {execution !== undefined && isSimulatedExecution(execution) && (
          <span className="command-task-exec" data-testid="task-simulated">
            ⚗ {t.commandSimulated}
          </span>
        )}
        <span className="command-phase" data-testid="task-phase" data-phase={view.phase}>
          {PHASE_LABEL[view.phase](t)}
        </span>
      </div>
      <div className="command-task-meta">
        <span>{clip(agentTitle, 22)}</span>
        <span>
          {t.commandAttempt} {task?.attempt ?? 1}
        </span>
        {duplicate && <span data-testid="duplicate-receipt">{t.commandDuplicate}</span>}
        {submission?.status.kind === 'pending' && !connected && (
          <span data-testid="waiting-connection">{t.commandWaiting}</span>
        )}
      </div>
      <ol className="command-steps" data-testid="task-steps">
        {view.steps.map((step) => (
          <li
            key={step.phase}
            className={`command-step${step.reached ? ' reached' : ''}`}
            data-testid="task-step"
            data-phase={step.phase}
            data-reached={step.reached ? 'true' : 'false'}
            data-at={step.at ?? ''}
          >
            {PHASE_LABEL[step.phase](t)}
          </li>
        ))}
      </ol>
      {(task?.failure || task?.cancelReason || task?.summary) && (
        <div className="command-task-result" data-testid="task-result">
          {task?.failure && (
            <span data-testid="task-failure">
              {t.commandFailure}: {clip(task.failure, 80)}
            </span>
          )}
          {task?.cancelReason && <span data-testid="task-cancel-reason">{clip(task.cancelReason, 80)}</span>}
          {task?.summary && (
            <span data-testid="task-summary">
              {t.commandSummary}: {clip(task.summary, 80)}
            </span>
          )}
        </div>
      )}
      {view.action && task && (
        <div className="command-task-actions">
          <button
            type="button"
            className="ghost"
            data-testid={actionTestId}
            data-capability={actionCapability}
            disabled={!view.actionable}
            title={view.actionable ? actionLabel : t.commandHintUnsupported}
            onClick={runAction}
          >
            {view.actionable ? actionLabel : t.commandCapabilityUnsupported}
          </button>
        </div>
      )}
    </div>
  );
}
