import { test, expect } from '@playwright/test';
import { startDemoServer, waitForPausedScene, waitForServerPaused, type DemoServer } from './helpers';

// Pause inside sim-agent-0003's first approval window (requested at 1236 ms,
// auto-resolved at 2328 ms in the seed-7 standard trace) so the card is open.
const APPROVAL_ARGS = [
  '--demo',
  '--agents',
  '5',
  '--seed',
  '7',
  '--scenario',
  'standard',
  '--loop-ms',
  '60000',
  '--pause-at',
  '2000',
];

let server: DemoServer;

test.beforeAll(async () => {
  server = await startDemoServer(APPROVAL_ARGS);
  await waitForServerPaused(server);
});

test.afterAll(async () => {
  await server?.stop();
});

test('clicking Deny on a simulated permission card fails the task instead of completing it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url}/?eval=1`);
  await waitForPausedScene(page, server, 5);

  const point = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    const unit = window.__aoaEval?.unitPositions().find((item) => item.id === 'sim-agent-0003');
    if (!rect || !unit) return null;
    const x = rect.left + unit.x;
    const y = rect.top + unit.y;
    return { x, y, onCanvas: document.elementFromPoint(x, y) === canvas };
  });
  expect(point).not.toBeNull();
  expect(point!.onCanvas, JSON.stringify(point)).toBe(true);
  await page.mouse.click(point!.x, point!.y);
  await page.waitForFunction(() => window.__aoaEval?.metrics().selectedSessionId === 'sim-agent-0003', null, {
    timeout: 5000,
  });

  const panel = page.locator('.sidepanel');
  await expect(panel).toBeVisible();
  const deny = panel.getByRole('button', { name: 'Deny', exact: true });
  await expect(deny).toBeVisible();
  await expect(panel).toContainText('Bash');
  await expect(panel).toContainText('npm test');
  await deny.click();

  await expect(deny).toHaveCount(0);
  await page.waitForFunction(() => window.__aoaEval?.metrics().selectedState === 'idle', null, {
    timeout: 5000,
  });
  await expect(panel).toContainText('Permission denied: Bash (npm test)');
  await expect(panel).not.toContainText('Completed: Draft the onboarding guide');

  await panel.getByRole('button', { name: '✕' }).click();
  await expect(panel).toBeHidden();
  const failedRow = page.locator('.hud-panel.missions .mission').filter({
    hasText: '💀 Draft the onboarding guide',
  });
  await expect(failedRow).toHaveCount(1);
  const completedRow = page.locator('.hud-panel.missions .mission').filter({
    hasText: '✅ Draft the onboarding guide',
  });
  await expect(completedRow).toHaveCount(0);
  expect(errors).toEqual([]);
});
