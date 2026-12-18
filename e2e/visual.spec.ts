import { test, expect, type Page } from '@playwright/test';
import {
  pickClickableUnit,
  startDemoServer,
  waitForCommandAgents,
  waitForPausedScene,
  waitForServerPaused,
  VIEWPORT,
  type DemoServer,
} from './helpers';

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
  // Open no page before the trace is paused: every baseline then starts from the
  // same snapshot instead of a timing-dependent tail of live notifications.
  await waitForServerPaused(server);
});

test.afterAll(async () => {
  await server?.stop();
});

async function waitScene(page: Page): Promise<void> {
  const status = await waitForPausedScene(page, server, 5);
  await page.waitForFunction(
    (seq) => (window.__aoaEval?.metrics().appliedSeq ?? -1) >= seq,
    status.seq,
    { timeout: 10_000 },
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.__aoaEval!.renderScene();
  });
  await page.waitForTimeout(150);
}

test.describe('deterministic visual baselines', () => {
  for (const theme of ['fantasy', 'scifi'] as const) {
    test(`${theme} theme baseline including the simulation label`, async ({ page }) => {
      await page.setViewportSize(VIEWPORT);
      await page.addInitScript((value) => localStorage.setItem('agent-citadel.theme', value), theme);
      await page.goto(`${server.url}/?eval=frozen`);
      await waitScene(page);
      await expect(page.getByTestId('simulation-banner')).toBeVisible();
      await expect(page).toHaveScreenshot(`demo-${theme}.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.001,
      });
    });

    test(`${theme} selected-unit overlay baseline`, async ({ page }) => {
      await page.setViewportSize(VIEWPORT);
      await page.addInitScript((value) => localStorage.setItem('agent-citadel.theme', value), theme);
      await page.goto(`${server.url}/?eval=frozen`);
      await waitScene(page);
      await waitForCommandAgents(page, 5);
      const unit = await pickClickableUnit(page);
      await page.mouse.click(unit.x, unit.y);
      await page.waitForFunction(
        (id) => window.__aoaEval?.metrics().selectedSessionId === id,
        unit.id,
        { timeout: 5000 },
      );
      await expect(page.getByTestId('command-panel')).toBeVisible();
      await waitScene(page);
      await expect(page).toHaveScreenshot(`demo-${theme}-selected.png`, {
        animations: 'disabled',
        maxDiffPixelRatio: 0.001,
      });
    });
  }
});
