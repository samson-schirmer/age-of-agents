import { test, expect } from '@playwright/test';
import { startDemoServer, type DemoServer } from './helpers';

let server: DemoServer;

const FAULT_ARGS = [
  '--demo',
  '--agents',
  '5',
  '--seed',
  '7',
  '--scenario',
  'standard',
  '--loop-ms',
  '4000',
  '--faults',
  'duplicateEvery=3,reorderEvery=5,delayMs=40,delayEvery=7',
];

test.beforeAll(async () => {
  server = await startDemoServer(FAULT_ARGS);
});

test.afterAll(async () => {
  await server?.stop();
});

test('client ignores duplicate deliveries and resyncs out-of-order gaps', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${server.url}/?eval=1`);
  await page.waitForFunction(
    () => {
      const metrics = window.__aoaEval?.metrics();
      return !!metrics && metrics.connected && metrics.sceneReady && metrics.heroes >= 5;
    },
    null,
    { timeout: 30_000 },
  );
  await page.waitForFunction(
    () => {
      const metrics = window.__aoaEval?.metrics();
      return !!metrics && metrics.duplicatesIgnored > 0 && metrics.resyncsRequested > 0 && metrics.appliedSeq > 25;
    },
    null,
    { timeout: 20_000 },
  );
  const metrics = await page.evaluate(() => window.__aoaEval!.metrics());
  expect(metrics.gapsDetected).toBeGreaterThan(0);
  expect(metrics.resyncsRequested).toBeGreaterThan(0);
  expect(metrics.duplicatesIgnored).toBeGreaterThan(0);
  expect(metrics.heroes).toBe(5);
  expect(errors).toEqual([]);

  // Reconnect during active fault injection restores the full snapshot and keeps streaming.
  const { port, home } = server;
  await server.stop({ keepHome: true });
  await page.waitForFunction(() => window.__aoaEval?.metrics().connected === false, null, { timeout: 15_000 });
  server = await startDemoServer(FAULT_ARGS, { port, home });
  const started = Date.now();
  await page.waitForFunction(() => window.__aoaEval?.metrics().connected === true, null, { timeout: 5000 });
  expect(Date.now() - started).toBeLessThanOrEqual(5000);
  await page.waitForFunction(() => (window.__aoaEval?.metrics().appliedSeq ?? 0) > 25, null, { timeout: 15_000 });
  const after = await page.evaluate(() => window.__aoaEval!.metrics());
  expect(after.reconnects).toBeGreaterThanOrEqual(1);
  expect(after.heroes).toBe(5);
  expect(errors).toEqual([]);
});
