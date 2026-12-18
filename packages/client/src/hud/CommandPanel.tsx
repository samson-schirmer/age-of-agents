import { useMemo, useState, type FormEvent } from 'react';
import { useWorld } from '../store';
import { useCommand } from '../command-store';
import { assignTaskToSelection, cancelTaskCommand, retryTaskCommand } from '../command/command-client';
import { buildTaskViews, cancelAllowed, retryAllowed, type TaskPhase, type TaskView } from '../command/task-view';
import { describeAgentCapability, type CapabilityCategory } from '../command/capabilities';
import { useUi, type UiStrings } from '../i18n';

function capabilityLabel(category: CapabilityCategory, t: UiStrings): string {
  switch (category) {
    case 'managed':
      return t.commandCapabilityManaged;
    case 'demo-only':
      return t.commandCapabilityDemo;
    case 'observed':
      return t.commandCapabilityObserved;
    default:
      return t.commandCapabilityUnsupported;
  }
}

function capabilityHint(category: CapabilityCategory, t: UiStrings): string {
  switch (category) {
    case 'managed':
      return t.commandHintManaged;
    case 'demo-only':
      return t.commandHintDemo;
    case 'observed':
      return t.commandHintObserved;
    default:
      return t.commandHintUnsupported;
  }
}

function phaseLabel(phase: TaskPhase, t: UiStrings): string {
  switch (phase) {
    case 'pending':
      return t.commandPhasePending;
    case 'acknowledged':
      return t.commandPhaseAcknowledged;
    case 'queued':
      return t.commandPhaseQueued;
    case 'running':
      return t.commandPhaseRunning;
    case 'completed':
      return t.commandPhaseCompleted;
    case 'failed':
      return t.commandPhaseFailed;
    case 'cancelled':
      return t.commandPhaseCancelled;
    default:
      return t.commandPhaseRejected;
  }
}

function supportsActive(category: CapabilityCategory): boolean {
  return category === 'managed' || category === 'demo-only';
}

/** Contextual command panel for the current selection (hidden when nothing is selected). */
export function CommandPanel() {
  const selectedIds = useWorld((s) => s.selectedSessionIds);
  const heroes = useWorld((s) => s.heroes);
  const clearSelection = useWorld((s) => s.clearSelection);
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
    () => buildTaskViews(selectedIds, { agents, providers, tasks, submissions, errors, connected, revision: 0, seq: 0 }),
    [selectedIds, agents, providers, tasks, submissions, errors, connected],
  );

  if (selectedIds.length === 0 || selectedHeroes.length === 0) return null;

  const categories = [...new Set(capabilities.map((cap) => cap.category))];
  const assignable = capabilities.filter((cap) => supportsActive(cap.actionState['assign-task']));
  const hasSimulated = capabilities.some((cap) => cap.category === 'demo-only');
  const hasObserved = capabilities.some((cap) => cap.category === 'observed');
  const hasManaged = capabilities.some((cap) => cap.category === 'managed');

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
          {hasSimulated && (
            <span className="command-label command-label--sim" data-testid="simulated-label">
              ⚗ {t.commandSimulated}
            </span>
          )}
          {hasObserved && (
            <span className="command-label command-label--observed" data-testid="observed-label">
              👁 {t.commandObserved}
            </span>
          )}
          {hasManaged && (
            <span className="command-label command-label--managed" data-testid="managed-label">
              ⚙ {t.commandManaged}
            </span>
          )}
        </div>
        <button
          className="ghost command-clear"
          data-testid="clear-selection"
          title={t.selectionClearHint}
          onClick={() => {
            clearSelection();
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
            data-testid="capability-badge"
            data-capability={category}
            title={capabilityHint(category, t)}
          >
            {capabilityLabel(category, t)}
          </span>
        ))}
        {capabilities.some((cap) => Object.values(cap.actionState).includes('unsupported')) && (
          <span
            className="command-cap command-cap--unsupported"
            data-testid="unsupported-capability"
            data-capability="unsupported"
            title={t.commandHintUnsupported}
          >
            {t.commandCapabilityUnsupported}
          </span>
        )}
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
          disabled={assignable.length === 0}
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
          data-capability={assignable.length > 0 ? assignable[0].actionState['assign-task'] : 'unsupported'}
          disabled={assignable.length === 0 || instruction.trim().length === 0}
          title={assignable.length > 0 ? t.commandAssign : t.commandHintUnsupported}
        >
          {assignable.length > 0 ? t.commandAssign : t.commandCapabilityUnsupported}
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
  const canCancel = cancelAllowed(view);
  const canRetry = retryAllowed(view);
  const agentTitle = useWorld((s) => (view.sessionId ? s.heroes[view.sessionId]?.title : undefined)) ?? view.agentId ?? '';
  return (
    <div
      className={`command-task command-task--${view.phase}`}
      data-testid="task-row"
      data-task-id={view.taskId ?? ''}
      data-command-id={view.commandId ?? ''}
      data-state={view.phase}
      data-execution={view.execution ?? 'unknown'}
      data-attempt={view.attempt}
      data-run-id={view.runId ?? ''}
    >
      <div className="command-task-head">
        <span className="command-task-prompt" title={view.prompt}>
          {clip(view.prompt, 56)}
        </span>
        {view.execution === 'simulated' && (
          <span className="command-task-exec" data-testid="task-simulated">
            ⚗ {t.commandSimulated}
          </span>
        )}
        <span className="command-phase" data-testid="task-phase" data-phase={view.phase}>
          {phaseLabel(view.phase, t)}
        </span>
      </div>
      <div className="command-task-meta">
        <span>{clip(agentTitle, 22)}</span>
        <span>
          {t.commandAttempt} {view.attempt}
        </span>
        {view.duplicate && <span data-testid="duplicate-receipt">{t.commandDuplicate}</span>}
        {view.submission?.transportPending && !connected && (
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
            {phaseLabel(step.phase, t)}
          </li>
        ))}
      </ol>
      {(view.failure || view.cancelReason || view.summary) && (
        <div className="command-task-result" data-testid="task-result">
          {view.failure && (
            <span data-testid="task-failure">
              {t.commandFailure}: {clip(view.failure, 80)}
            </span>
          )}
          {view.cancelReason && <span data-testid="task-cancel-reason">{clip(view.cancelReason, 80)}</span>}
          {view.summary && (
            <span data-testid="task-summary">
              {t.commandSummary}: {clip(view.summary, 80)}
            </span>
          )}
        </div>
      )}
      {view.task && (
        <div className="command-task-actions">
          {view.task.state === 'queued' || view.task.state === 'running' ? (
            <button
              type="button"
              className="ghost"
              data-testid="cancel-button"
              data-capability={canCancel ? view.cancelCapability : 'unsupported'}
              disabled={!canCancel}
              title={canCancel ? t.commandCancel : t.commandHintUnsupported}
              onClick={() => cancelTaskCommand(view.task!.taskId)}
            >
              {canCancel ? t.commandCancel : t.commandCapabilityUnsupported}
            </button>
          ) : null}
          {view.task.state === 'failed' || view.task.state === 'cancelled' ? (
            <button
              type="button"
              className="ghost"
              data-testid="retry-button"
              data-capability={canRetry ? view.retryCapability : 'unsupported'}
              disabled={!canRetry}
              title={canRetry ? t.commandRetry : t.commandHintUnsupported}
              onClick={() => retryTaskCommand(view.task!.taskId)}
            >
              {canRetry ? t.commandRetry : t.commandCapabilityUnsupported}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
