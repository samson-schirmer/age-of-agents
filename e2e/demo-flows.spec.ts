import { test, expect } from '@playwright/test';
import { pickClickableUnit, startDemoServer, waitForPausedScene, type DemoServer } from './helpers';

const VISUAL_ARGS = [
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

let server: DemoServer;

test.beforeAll(async () => {
  server = await startDemoServer(VISUAL_ARGS);
});

test.afterAll(async () => {
  await server?.stop();
});

test('loads the simulated realm with a visible simulation label', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url}/?eval=1`);
  await waitForPausedScene(page, server, 5);
  const banner = page.getByTestId('simulation-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('SIMULATED');
  await expect(banner).toContainText('visual');
  await expect(banner).toContainText('5 agents');
  await expect(banner).toContainText('seed 7');
  const metrics = await page.evaluate(() => window.__aoaEval!.metrics());
  expect(metrics.heroes).toBe(5);
  expect(metrics.themeId).toBe('fantasy');
  expect(metrics.sceneReady).toBe(true);
  expect(errors).toEqual([]);
});

test('selects a unit by clicking its sprite and shows the side panel', async ({ page }) => {
  await page.goto(`${server.url}/?eval=1`);
  await waitForPausedScene(page, server, 5);
  const unit = await pickClickableUnit(page);
  await page.mouse.click(unit.x, unit.y);
  await page.waitForFunction((id) => window.__aoaEval?.metrics().selectedSessionId === id, unit.id, {
    timeout: 5000,
  });
  const metrics = await page.evaluate(() => window.__aoaEval!.metrics());
  expect(metrics.selectedTitle).toContain('#');
  expect(typeof metrics.selectedState).toBe('string');
  const panel = page.locator('.sidepanel');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(metrics.selectedTitle!);
  // Closing the panel clears selection without touching execution state.
  const before = await page.evaluate(() => window.__aoaEval!.metrics());
  await panel.getByRole('button', { name: '✕' }).click();
  await expect(panel).toBeHidden();
  const after = await page.evaluate(() => window.__aoaEval!.metrics());
  expect(after.heroes).toBe(before.heroes);
});

test('switches themes through the toolbar and keeps the simulation label', async ({ page }) => {
  await page.goto(`${server.url}/?eval=1`);
  await waitForPausedScene(page, server, 5);
  // The toolbar starts collapsed; expand it before touching the theme buttons.
  await page.getByRole('button', { name: 'Agent controls' }).click();
  await page.getByRole('button', { name: /Sci-Fi/ }).click();
  await page.waitForFunction(() => window.__aoaEval?.metrics().themeId === 'scifi', null, { timeout: 15_000 });
  await expect(page.getByTestId('simulation-banner')).toBeVisible();
  await expect(page.getByTestId('simulation-banner')).toContainText('SIMULATED');
  expect(await page.evaluate(() => localStorage.getItem('agent-citadel.theme'))).toBe('scifi');
  await page.waitForFunction(() => window.__aoaEval?.metrics().sceneReady === true, null, { timeout: 15_000 });
  await page.getByRole('button', { name: /Fantasy/ }).click();
  await page.waitForFunction(() => window.__aoaEval?.metrics().themeId === 'fantasy', null, { timeout: 15_000 });
  await expect(page.getByTestId('simulation-banner')).toBeVisible();
});

test('zooms the camera with the visible zoom controls', async ({ page }) => {
  await page.goto(`${server.url}/?eval=1`);
  await waitForPausedScene(page, server, 5);
  const initial = await page.evaluate(() => window.__aoaEval!.metrics().cameraZoom);
  expect(initial).toBeGreaterThan(0);
  const buttons = page.locator('.zoom-controls button');
  await buttons.nth(0).click();
  await page.waitForFunction((z) => (window.__aoaEval?.metrics().cameraZoom ?? 0) > z, initial);
  const zoomedIn = await page.evaluate(() => window.__aoaEval!.metrics().cameraZoom);
  await buttons.nth(1).click();
  await page.waitForFunction((z) => (window.__aoaEval?.metrics().cameraZoom ?? 0) < z, zoomedIn);
  await buttons.nth(2).click();
  await expect(page.locator('canvas').first()).toBeVisible();
});

test('reconnects within 5 seconds after the server returns and resyncs the world', async ({ page }) => {
  await page.goto(`${server.url}/?eval=1`);
  await waitForPausedScene(page, server, 5);
  const { port, home } = server;
  await server.stop({ keepHome: true });
  // The socket close surfaces as disconnected; restart the same endpoint.
  await page.waitForFunction(() => window.__aoaEval?.metrics().connected === false, null, { timeout: 15_000 });
  server = await startDemoServer(VISUAL_ARGS, { port, home });
  const started = Date.now();
  await page.waitForFunction(() => window.__aoaEval?.metrics().connected === true, null, { timeout: 5000 });
  expect(Date.now() - started).toBeLessThanOrEqual(5000);
  await waitForPausedScene(page, server, 5);
  const metrics = await page.evaluate(() => window.__aoaEval!.metrics());
  expect(metrics.reconnects).toBeGreaterThanOrEqual(1);
  expect(metrics.heroes).toBe(5);
  const status = await server.status();
  expect(metrics.appliedSeq).toBeGreaterThanOrEqual(status.seq);
});

test('observation mode (no --demo) does not show the simulation label', async ({ page }) => {
  const observation = await startDemoServer([]);
  try {
    await page.goto(`${observation.url}/?eval=1`);
    await page.waitForFunction(() => window.__aoaEval?.metrics().connected === true, null, { timeout: 20_000 });
    await expect(page.getByTestId('simulation-banner')).toHaveCount(0);
    const metrics = await page.evaluate(() => window.__aoaEval!.metrics());
    expect(metrics.simulation).toBeUndefined();
  } finally {
    await observation.stop();
  }
});
