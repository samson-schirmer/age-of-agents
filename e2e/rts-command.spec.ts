import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  fetchCommandStatus,
  pickClickableUnits,
  startDemoServer,
  waitForCommandAgents,
  waitForCommandConnected,
  waitForPausedScene,
  waitForServerPaused,
  VIEWPORT,
  type DemoServer,
} from './helpers';

const BASE_ARGS = [
  '--demo',
  '--agents',
  '5',
  '--seed',
  '7',
  '--scenario',
  'visual',
  '--loop-ms',
  '60000',
  '--pause-at',
  '4000',
];

const LIFECYCLE_ARGS = [...BASE_ARGS, '--command-ms', '1200'];
const RETRY_ARGS = [...BASE_ARGS, '--command-ms', '350', '--fail-first-task'];
const RESTART_ARGS = [...BASE_ARGS, '--command-ms', '500'];

let server: DemoServer;

test.beforeAll(async () => {
  server = await startDemoServer(LIFECYCLE_ARGS);
  await waitForServerPaused(server);
});

test.afterAll(async () => {
  await server?.stop();
});

async function loadReady(page: Page, target: DemoServer = server): Promise<void> {
  await page.setViewportSize(VIEWPORT);
  // Frozen render mode keeps unit screen points still while real command
  // events and React panel updates continue, so pointer targets never drift.
  await page.goto(`${target.url}/?eval=frozen`);
  await waitForPausedScene(page, target, 5);
  await page.evaluate(() => window.__aoaEval!.renderScene());
  await waitForCommandAgents(page, 5);
  await waitForCommandConnected(page);
}

async function selectUnit(page: Page): Promise<{ id: string; x: number; y: number }> {
  const [unit] = await pickClickableUnits(page, 1);
  await page.mouse.click(unit.x, unit.y);
  await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, unit.id, {
    timeout: 5000,
  });
  await expect(page.getByTestId('command-panel')).toBeVisible();
  await expect(page.getByTestId('capability-badge').first()).toBeVisible();
  return unit;
}

async function assign(page: Page, prompt: string): Promise<void> {
  await page.getByTestId('instruction-input').fill(prompt);
  await page.getByTestId('assign-button').click();
}

function rowFor(page: Page, prompt: string) {
  return page.locator('[data-testid="task-row"]').filter({ hasText: prompt });
}

async function waitRowState(page: Page, prompt: string, state: string, timeout = 9000): Promise<void> {
  await expect
    .poll(async () => rowFor(page, prompt).first().getAttribute('data-state'), { timeout })
    .toBe(state);
}

test.describe('RTS instruction lifecycle in the demo simulation', () => {
  test('assigns one instruction and renders real accepted/queued/running/cancelled/completed states', async ({ page }) => {
    await loadReady(page);
    await selectUnit(page);
    await expect(page.getByTestId('simulated-label')).toBeVisible();
    await expect(page.getByTestId('capability-badge').first()).toHaveAttribute('data-capability', 'demo-only');

    await page.evaluate(() => {
      const seen = new Set<string>();
      (window as unknown as { __phaseSeen: Set<string> }).__phaseSeen = seen;
      const scan = () => {
        document.querySelectorAll<HTMLElement>('[data-testid="task-row"]').forEach((row) => {
          seen.add(`state:${row.dataset.state}`);
        });
      };
      new MutationObserver(scan).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-state'],
      });
    });

    const firstPrompt = 'Inspect the gate 1';
    await assign(page, firstPrompt);
    await waitRowState(page, firstPrompt, 'running');
    const runningRow = rowFor(page, firstPrompt).first();
    await expect(runningRow).toHaveAttribute('data-execution', 'simulated');
    await expect(runningRow.getByTestId('task-simulated')).toBeVisible();
    await expect(runningRow.locator('[data-testid="task-step"][data-phase="acknowledged"]')).toHaveAttribute(
      'data-reached',
      'true',
    );
    await expect(runningRow.locator('[data-testid="task-step"][data-phase="queued"]')).toHaveAttribute(
      'data-reached',
      'true',
    );
    await expect(runningRow.locator('[data-testid="task-step"][data-phase="running"]')).toHaveAttribute(
      'data-reached',
      'true',
    );

    await runningRow.getByTestId('cancel-button').click();
    await waitRowState(page, firstPrompt, 'cancelled');
    const cancelledRow = rowFor(page, firstPrompt).first();
    await expect(cancelledRow.locator('[data-testid="task-step"][data-phase="cancelled"]')).toHaveAttribute(
      'data-reached',
      'true',
    );
    await expect(cancelledRow.getByTestId('task-cancel-reason')).toBeVisible();
    await expect(cancelledRow.getByTestId('cancel-button')).toHaveCount(0);

    const secondPrompt = 'Complete the watch 1';
    await assign(page, secondPrompt);
    await waitRowState(page, secondPrompt, 'completed');
    const completedRow = rowFor(page, secondPrompt).first();
    await expect(completedRow).toHaveAttribute('data-execution', 'simulated');
    await expect(completedRow.getByTestId('task-simulated')).toBeVisible();
    await expect(completedRow.getByTestId('task-summary')).toContainText('Simulated task completed');
    await expect(completedRow.locator('[data-testid="task-step"][data-phase="completed"]')).toHaveAttribute(
      'data-reached',
      'true',
    );
    await expect(completedRow.locator('[data-testid="task-step"][data-phase="cancelled"]')).toHaveCount(0);
    expect(await completedRow.getAttribute('data-run-id')).toBeTruthy();

    const seen = await page.evaluate(() => [...(window as unknown as { __phaseSeen: Set<string> }).__phaseSeen]);
    expect(seen).toContain('state:pending');
    expect(seen).toContain('state:running');
    expect(seen).toContain('state:cancelled');
    expect(seen).toContain('state:completed');

    const status = await fetchCommandStatus(page);
    expect(status.tasks.filter((task) => task.prompt === firstPrompt)).toHaveLength(1);
    expect(status.tasks.filter((task) => task.prompt === firstPrompt)[0].state).toBe('cancelled');
    expect(status.tasks.filter((task) => task.prompt === secondPrompt)).toHaveLength(1);
    expect(status.tasks.filter((task) => task.prompt === secondPrompt)[0].state).toBe('completed');
  });

  test('assigns one simulated task per selected unit with separate run ids', async ({ page }) => {
    await loadReady(page);
    const first = await selectUnit(page);
    // The command and side panels open after the first selection; choose a
    // second unit still exposed on the canvas beside those panels.
    const [second] = await pickClickableUnits(page, 1, [first.id]);
    await page.keyboard.down('Shift');
    await page.mouse.click(second.x, second.y);
    await page.keyboard.up('Shift');
    await page.waitForFunction(
      (ids) => {
        const current = window.__aoaEval?.selection().selectedSessionIds ?? [];
        return current.length === 2 && ids.every((id) => current.includes(id));
      },
      [first.id, second.id],
      { timeout: 5000 },
    );
    await expect(page.getByTestId('selected-chip')).toHaveCount(2);

    const prompt = 'Patrol the gate together 2';
    await assign(page, prompt);
    await expect.poll(async () => rowFor(page, prompt).count(), { timeout: 5000 }).toBe(2);
    for (const index of [0, 1]) {
      await expect
        .poll(async () => rowFor(page, prompt).nth(index).getAttribute('data-state'), { timeout: 9000 })
        .toBe('completed');
      await expect(rowFor(page, prompt).nth(index)).toHaveAttribute('data-execution', 'simulated');
    }
    const runIds = await rowFor(page, prompt).evaluateAll((rows) => rows.map((row) => row.getAttribute('data-run-id')));
    expect(new Set(runIds).size).toBe(2);
    const status = await fetchCommandStatus(page);
    expect(status.tasks.filter((task) => task.prompt === prompt)).toHaveLength(2);
  });

  test('guards duplicate clicks so a repeated assign reuses one task', async ({ page }) => {
    await loadReady(page);
    await selectUnit(page);
    const prompt = 'Dedupe mission 3';
    await page.getByTestId('instruction-input').fill(prompt);
    await page.getByTestId('assign-button').dblclick();
    await waitRowState(page, prompt, 'completed');
    await page.waitForTimeout(500);
    await expect(rowFor(page, prompt)).toHaveCount(1);
    const status = await fetchCommandStatus(page);
    expect(status.tasks.filter((task) => task.prompt === prompt)).toHaveLength(1);
    const submissions = await page.evaluate(
      (value) => window.__aoaEval!.commands().submissions.filter((sub) => sub.prompt === value),
      prompt,
    );
    expect(submissions).toHaveLength(1);
  });

  test('queues an offline command while disconnected, resyncs once and keeps a running task during reconnect', async ({
    page,
  }) => {
    await loadReady(page);
    await selectUnit(page);
    const offlinePrompt = 'Offline queued 4';
    await page.getByTestId('instruction-input').fill(offlinePrompt);
    expect(await page.evaluate(() => window.__aoaEval!.reconnect())).toBe(true);
    await page.waitForFunction(() => window.__aoaEval?.metrics().connected === false, undefined, {
      timeout: 3000,
    });
    await page.getByTestId('assign-button').click();
    await expect(rowFor(page, offlinePrompt)).toHaveCount(1, { timeout: 2000 });
    await expect(rowFor(page, offlinePrompt)).toHaveAttribute('data-state', 'pending');
    await expect(rowFor(page, offlinePrompt)).toHaveAttribute('data-execution', 'simulated');
    await expect(rowFor(page, offlinePrompt).getByTestId('task-simulated')).toBeVisible();
    await expect(rowFor(page, offlinePrompt).getByTestId('waiting-connection')).toBeVisible();
    const pending = await page.evaluate(
      (prompt) => window.__aoaEval!.commands().submissions.filter((sub) => sub.prompt === prompt),
      offlinePrompt,
    );
    expect(pending).toHaveLength(1);
    expect(pending[0].transportPending).toBe(true);

    await waitForCommandConnected(page);
    await expect.poll(async () => rowFor(page, offlinePrompt).count(), { timeout: 5000 }).toBe(1);
    await waitRowState(page, offlinePrompt, 'completed');
    await expect(rowFor(page, offlinePrompt)).toHaveCount(1);
    await expect(rowFor(page, offlinePrompt).getByTestId('waiting-connection')).toHaveCount(0);
    const offlineStatus = await fetchCommandStatus(page);
    expect(offlineStatus.tasks.filter((task) => task.prompt === offlinePrompt)).toHaveLength(1);
    const settled = await page.evaluate(
      (prompt) => window.__aoaEval!.commands().submissions.filter((sub) => sub.prompt === prompt),
      offlinePrompt,
    );
    expect(settled).toHaveLength(1);
    expect(settled[0].transportPending).toBe(false);

    const runningPrompt = 'Survive running 5';
    await assign(page, runningPrompt);
    await waitRowState(page, runningPrompt, 'running');
    const before = await page.evaluate((prompt) => {
      const task = window.__aoaEval!.commands().tasks.find((item) => item.prompt === prompt);
      return task ? { taskId: task.taskId, runId: task.runId } : null;
    }, runningPrompt);
    expect(before).toBeTruthy();
    expect(await page.evaluate(() => window.__aoaEval!.reconnect())).toBe(true);
    await page.waitForFunction(() => window.__aoaEval?.metrics().connected === false, undefined, {
      timeout: 3000,
    });
    await waitForCommandConnected(page);
    await waitRowState(page, runningPrompt, 'completed');
    await expect(rowFor(page, runningPrompt)).toHaveCount(1);
    const after = await page.evaluate((prompt) => {
      const tasks = window.__aoaEval!.commands().tasks.filter((item) => item.prompt === prompt);
      return tasks.map((task) => ({ taskId: task.taskId, runId: task.runId, state: task.state }));
    }, runningPrompt);
    expect(after).toEqual([{ taskId: before!.taskId, runId: before!.runId, state: 'completed' }]);
    const status = await fetchCommandStatus(page);
    expect(status.tasks.filter((task) => task.prompt === runningPrompt)).toHaveLength(1);
  });
});

test.describe('demo failure and retry', () => {
  let retryServer: DemoServer;

  test.beforeAll(async () => {
    retryServer = await startDemoServer(RETRY_ARGS);
    await waitForServerPaused(retryServer);
  });

  test.afterAll(async () => {
    await retryServer?.stop();
  });

  test('shows a failed simulated task and retries it as a new run on the same task', async ({ page }) => {
    await loadReady(page, retryServer);
    await selectUnit(page);
    const prompt = 'Fragile mission 6';
    await assign(page, prompt);
    await waitRowState(page, prompt, 'failed', 6000);
    const row = rowFor(page, prompt).first();
    await expect(row).toHaveAttribute('data-attempt', '1');
    await expect(row).toHaveAttribute('data-execution', 'simulated');
    await expect(row.getByTestId('task-failure')).toContainText('Simulated task failed');
    const firstRunId = await row.getAttribute('data-run-id');
    const firstTaskId = await row.getAttribute('data-task-id');
    expect(firstRunId).toBeTruthy();
    expect(firstTaskId).toBeTruthy();
    const retryButton = row.getByTestId('retry-button');
    await expect(retryButton).toBeVisible();
    await expect(retryButton).toHaveAttribute('data-capability', 'demo-only');
    await expect(retryButton).toBeEnabled();
    await retryButton.click();

    await waitRowState(page, prompt, 'completed', 6000);
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-attempt', '2');
    await expect(row).toHaveAttribute('data-task-id', firstTaskId!);
    const secondRunId = await row.getAttribute('data-run-id');
    expect(secondRunId).toBeTruthy();
    expect(secondRunId).not.toBe(firstRunId);
    await expect(row.getByTestId('task-summary')).toContainText('Simulated task completed');
    await expect(row.locator('[data-testid="task-step"][data-phase="failed"]')).toHaveAttribute('data-reached', 'true');
    await expect(row.locator('[data-testid="task-step"][data-phase="completed"]')).toHaveAttribute(
      'data-reached',
      'true',
    );
    await expect(row.getByTestId('retry-button')).toHaveCount(0);
    const status = await fetchCommandStatus(page);
    const tasks = status.tasks.filter((task) => task.prompt === prompt);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].state).toBe('completed');
    expect(tasks[0].attempt).toBe(2);
  });
});

test.describe('observation mode remains monitoring-only', () => {
  let observedServer: DemoServer;

  test.beforeAll(async () => {
    const home = mkdtempSync(join(tmpdir(), 'aoa-observed-'));
    const projectDir = join(home, '.claude', 'projects', '-tmp-observed-project');
    mkdirSync(projectDir, { recursive: true });
    const now = new Date().toISOString();
    writeFileSync(
      join(projectDir, 'observed-session-1.jsonl'),
      `${JSON.stringify({
        type: 'queue-operation',
        operation: 'enqueue',
        timestamp: now,
        content: 'Inspect the keep',
      })}\n${JSON.stringify({
        type: 'assistant',
        timestamp: now,
        message: { id: 'msg-1', model: 'claude-sonnet-4-5', content: [{ type: 'text', text: 'Watching.' }] },
      })}\n`,
    );
    observedServer = await startDemoServer([], { home });
  });

  test.afterAll(async () => {
    await observedServer?.stop();
  });

  test('labels an observed agent as observation-only and disables task assignment', async ({ page }) => {
    await page.setViewportSize(VIEWPORT);
    await page.goto(`${observedServer.url}/?eval=frozen`);
    await page.waitForFunction(
      () => {
        const metrics = window.__aoaEval?.metrics();
        return Boolean(metrics && metrics.connected && metrics.sceneReady && metrics.heroes >= 1);
      },
      undefined,
      { timeout: 20_000 },
    );
    await page.evaluate(() => window.__aoaEval!.renderScene());
    await waitForCommandAgents(page, 1);
    await waitForCommandConnected(page);
    await selectUnit(page);
    await expect(page.getByTestId('observed-label')).toBeVisible();
    await expect(page.getByTestId('capability-badge').first()).toHaveAttribute('data-capability', 'observed');
    await expect(page.getByTestId('unsupported-capability')).toBeVisible();
    await expect(page.getByTestId('instruction-input')).toBeDisabled();
    await expect(page.getByTestId('assign-button')).toBeDisabled();
    await expect(page.getByTestId('assign-button')).toHaveAttribute('data-capability', 'unsupported');
    await expect(page.getByTestId('task-row')).toHaveCount(0);
  });
});

test.describe('server restart resync', () => {
  test('drops stale command history in a restarted world and accepts new commands', async ({ page }) => {
    const first = await startDemoServer(RESTART_ARGS);
    await waitForServerPaused(first);
    let second: DemoServer | undefined;
    try {
      await loadReady(page, first);
      await selectUnit(page);
      const oldPrompt = 'Before restart 7';
      await assign(page, oldPrompt);
      await waitRowState(page, oldPrompt, 'completed');
      const before = await page.evaluate(() => window.__aoaEval!.commands());
      expect(before.worldId).toBeTruthy();
      expect(before.tasks.some((task) => task.prompt === oldPrompt)).toBe(true);

      const port = first.port;
      const home = first.home;
      await first.stop({ keepHome: true });
      await page.waitForFunction(() => window.__aoaEval?.metrics().connected === false, undefined, {
        timeout: 5000,
      });
      second = await startDemoServer(RESTART_ARGS, { port, home });
      await waitForServerPaused(second);
      await waitForPausedScene(page, second, 5);
      await waitForCommandConnected(page);
      await page.waitForFunction(
        (oldWorld) => {
          const commands = window.__aoaEval?.commands();
          return Boolean(commands && commands.connected && commands.worldId && commands.worldId !== oldWorld);
        },
        before.worldId,
        { timeout: 10_000 },
      );
      await waitForCommandAgents(page, 5);
      const after = await page.evaluate(() => window.__aoaEval!.commands());
      expect(after.worldId).not.toBe(before.worldId);
      expect(after.tasks).toHaveLength(0);
      expect(after.submissions).toHaveLength(0);
      await expect(rowFor(page, oldPrompt)).toHaveCount(0);

      await selectUnit(page);
      const newPrompt = 'After restart 8';
      await assign(page, newPrompt);
      await waitRowState(page, newPrompt, 'completed');
      const status = await fetchCommandStatus(page);
      expect(status.worldId).toBe(after.worldId);
      expect(status.tasks).toHaveLength(1);
      expect(status.tasks[0].prompt).toBe(newPrompt);
    } finally {
      await second?.stop();
      if (!second) await first.stop();
    }
  });
});
