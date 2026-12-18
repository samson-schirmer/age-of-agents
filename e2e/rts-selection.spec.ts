import { test, expect, type Page } from '@playwright/test';
import {
  pickClickableUnits,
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
  await waitForServerPaused(server);
});

test.afterAll(async () => {
  await server?.stop();
});

async function loadScene(page: Page): Promise<void> {
  await page.setViewportSize(VIEWPORT);
  await page.goto(`${server.url}/?eval=frozen`);
  await waitForPausedScene(page, server, 5);
  await waitForCommandAgents(page, 5);
}

async function renderScene(page: Page): Promise<void> {
  await page.evaluate(() => window.__aoaEval!.renderScene());
}

async function waitForStableUnits(page: Page): Promise<void> {
  // Eased zoom animations start with near-zero velocity and pixi-viewport pan
  // decelerates over several frames; wait past the start, then require three
  // consecutive still samples before aiming a selection box.
  await page.waitForTimeout(300);
  let previous = await page.evaluate(() => window.__aoaEval!.unitPositions());
  let stableSamples = 0;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    await page.waitForTimeout(100);
    const next = await page.evaluate(() => window.__aoaEval!.unitPositions());
    const still =
      next.length === previous.length &&
      next.every((unit) => {
        const before = previous.find((candidate) => candidate.id === unit.id);
        return before && Math.hypot(unit.x - before.x, unit.y - before.y) < 0.1;
      });
    stableSamples = still ? stableSamples + 1 : 0;
    if (stableSamples >= 3) return;
    previous = next;
  }
  throw new Error('Camera did not settle after zoom/pan');
}

async function selection(page: Page): Promise<{
  selectedSessionIds: string[];
  selectedSessionId?: string;
  selectionRingIds: string[];
  controlGroups: Record<string, string[]>;
}> {
  return page.evaluate(() => window.__aoaEval!.selection());
}

async function findSingleUnitBox(
  page: Page,
  excludeIds: string[] = [],
): Promise<{ id: string; x: number; y: number; startX: number; startY: number; endX: number; endY: number }> {
  const found = await page.evaluate((excluded) => {
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    if (!rect) return null;
    const allPoints = window.__aoaEval?.unitPositions() ?? [];
    const units = allPoints.filter((unit) => !unit.isPeon);
    const visible = units
      .map((unit) => ({ id: unit.id, x: unit.x, y: unit.y, sx: rect.left + unit.x, sy: rect.top + unit.y }))
      .filter(
        (unit) =>
          unit.sx > rect.left + 30 &&
          unit.sy > rect.top + 80 &&
          unit.sx < rect.right - 30 &&
          unit.sy < rect.bottom - 80,
      );
    for (const half of [10, 8, 12, 14, 6]) {
      for (const target of visible) {
        if (excluded.includes(target.id)) continue;
        const startX = target.sx - half;
        const startY = target.sy - half;
        const endX = target.sx + half;
        const endY = target.sy + half;
        if (document.elementFromPoint(startX, startY) !== canvas) continue;
        if (document.elementFromPoint(endX, endY) !== canvas) continue;
        // Peons map to their parent hero on box selection, so the box must contain
        // no other unit point (hero or peon) at all.
        const inside = allPoints.filter(
          (unit) => Math.abs(unit.x - target.x) <= half && Math.abs(unit.y - target.y) <= half,
        );
        if (inside.length !== 1 || inside[0].id !== target.id) continue;
        return { id: target.id, x: target.x, y: target.y, startX, startY, endX, endY };
      }
    }
    return null;
  }, excludeIds);
  if (!found) throw new Error('No unambiguous selection box around a unit was found');
  return found;
}

async function findEmptyCanvasPoint(page: Page): Promise<{ x: number; y: number }> {
  const point = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    if (!rect) return null;
    const units = window.__aoaEval?.unitPositions() ?? [];
    let best: { x: number; y: number; distance: number } | null = null;
    for (let y = rect.top + 50; y <= rect.bottom - 50; y += 24) {
      for (let x = rect.left + 40; x <= rect.right - 40; x += 24) {
        if (document.elementFromPoint(x, y) !== canvas) continue;
        let distance = Number.POSITIVE_INFINITY;
        for (const unit of units) {
          distance = Math.min(distance, Math.hypot(rect.left + unit.x - x, rect.top + unit.y - y));
        }
        if (distance > 70 && (!best || distance > best.distance)) best = { x, y, distance };
      }
    }
    return best;
  });
  if (!point) throw new Error('No unobstructed empty canvas point was found');
  return { x: point.x, y: point.y };
}

async function findClickablePeon(page: Page): Promise<{ id: string; parentSessionId: string; x: number; y: number }> {
  const peon = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    const summary = window.__aoaEval?.worldSummary();
    if (!rect || !summary) return null;
    const heroes = new Set(summary.heroes.map((item) => item.sessionId));
    const parents = new Map(summary.peons.map((item) => [item.agentId, item.parentSessionId]));
    const points = window.__aoaEval?.unitPositions() ?? [];
    const candidates = points
      .filter((unit) => unit.isPeon)
      .map((unit) => ({
        id: unit.id,
        parentSessionId: parents.get(unit.id),
        x: rect.left + unit.x,
        y: rect.top + unit.y,
        screenX: unit.x,
        screenY: unit.y,
      }))
      .filter(
        (unit) =>
          unit.parentSessionId !== undefined &&
          heroes.has(unit.parentSessionId) &&
          unit.x > rect.left + 20 &&
          unit.y > rect.top + 70 &&
          unit.x < rect.right - 20 &&
          unit.y < rect.bottom - 80 &&
          document.elementFromPoint(unit.x, unit.y) === canvas,
      );
    const best = candidates.sort((a, b) => {
      const nearest = (candidate: (typeof candidates)[number]): number => {
        let distance = Number.POSITIVE_INFINITY;
        for (const other of points) {
          if (other.id === candidate.id) continue;
          distance = Math.min(distance, Math.hypot(other.x - candidate.screenX, other.y - candidate.screenY));
        }
        return distance;
      };
      return nearest(b) - nearest(a);
    })[0];
    return best ? { id: best.id, parentSessionId: best.parentSessionId!, x: best.x, y: best.y } : null;
  });
  if (!peon) throw new Error('No clickable peon with a live parent hero was found');
  return peon;
}

async function findMultiUnitBox(
  page: Page,
): Promise<{ startX: number; startY: number; endX: number; endY: number; expectedIds: string[] }> {
  const found = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const rect = canvas?.getBoundingClientRect();
    const summary = window.__aoaEval?.worldSummary();
    if (!rect || !summary) return null;
    const heroes = new Set(summary.heroes.map((item) => item.sessionId));
    const peonParents = new Map(summary.peons.map((item) => [item.agentId, item.parentSessionId]));
    const targetOf = (id: string): string | undefined =>
      heroes.has(id) ? id : peonParents.get(id);
    const allPoints = window.__aoaEval?.unitPositions() ?? [];
    const heroPoints = allPoints
      .filter((point) => heroes.has(point.id))
      .map((point) => ({
        x: point.x,
        y: point.y,
        screenX: rect.left + point.x,
        screenY: rect.top + point.y,
      }))
      .filter(
        (point) =>
          point.screenX > rect.left + 30 &&
          point.screenY > rect.top + 80 &&
          point.screenX < rect.right - 30 &&
          point.screenY < rect.bottom - 100,
      );
    const pairs: { minX: number; minY: number; maxX: number; maxY: number; area: number }[] = [];
    for (let i = 0; i < heroPoints.length; i += 1) {
      for (let j = i + 1; j < heroPoints.length; j += 1) {
        const minX = Math.min(heroPoints[i].x, heroPoints[j].x);
        const maxX = Math.max(heroPoints[i].x, heroPoints[j].x);
        const minY = Math.min(heroPoints[i].y, heroPoints[j].y);
        const maxY = Math.max(heroPoints[i].y, heroPoints[j].y);
        pairs.push({ minX, maxX, minY, maxY, area: (maxX - minX) * (maxY - minY) });
      }
    }
    pairs.sort((a, b) => a.area - b.area);
    for (const pad of [8, 12, 16, 20]) {
      for (const pair of pairs) {
        const left = pair.minX - pad;
        const top = pair.minY - pad;
        const right = pair.maxX + pad;
        const bottom = pair.maxY + pad;
        if (
          left < 10 ||
          top < 10 ||
          right > rect.width - 10 ||
          bottom > rect.height - 10
        ) {
          continue;
        }
        const startX = rect.left + left;
        const startY = rect.top + top;
        const endX = rect.left + right;
        const endY = rect.top + bottom;
        if (document.elementFromPoint(startX, startY) !== canvas) continue;
        if (document.elementFromPoint(endX, endY) !== canvas) continue;
        const expectedIds: string[] = [];
        for (const point of allPoints) {
          if (point.x < left || point.x > right || point.y < top || point.y > bottom) continue;
          const target = targetOf(point.id);
          if (target && !expectedIds.includes(target)) expectedIds.push(target);
        }
        if (expectedIds.length >= 2) return { startX, startY, endX, endY, expectedIds };
      }
    }
    return null;
  });
  if (!found) throw new Error('No single drag box enclosing multiple heroes was found');
  return found;
}

async function dragBox(page: Page, box: { startX: number; startY: number; endX: number; endY: number }): Promise<void> {
  await page.mouse.move(box.startX, box.startY);
  await page.mouse.down();
  await page.mouse.move(box.endX, box.endY, { steps: 6 });
  await expect(page.getByTestId('selection-box')).toBeVisible();
  await page.mouse.up();
  await expect(page.getByTestId('selection-box')).toBeHidden();
}

test.describe('RTS selection interactions', () => {
  test('click inspects, shift-click adds/removes, clear and Escape clear indicators without changing execution', async ({
    page,
  }) => {
    await loadScene(page);
    await waitForCommandAgents(page, 5);
    const beforeWorld = await page.evaluate(() => window.__aoaEval!.worldSummary());
    const [first] = await pickClickableUnits(page, 1);

    await page.mouse.click(first.x, first.y);
    await page.waitForFunction(
      (id) => {
        const selected = window.__aoaEval?.selection();
        return selected?.selectedSessionIds.length === 1 && selected.selectedSessionIds[0] === id;
      },
      first.id,
      { timeout: 5000 },
    );
    await renderScene(page);
    expect((await selection(page)).selectionRingIds).toEqual([first.id]);
    await expect(page.locator('.sidepanel')).toBeVisible();
    await expect(page.getByTestId('command-panel')).toBeVisible();
    await expect(page.getByTestId('selected-chip')).toHaveCount(1);
    await expect(page.getByTestId('simulated-label')).toBeVisible();

    // The command and side panels open after the first selection; pick a unit
    // that is still on exposed canvas rather than covered by a panel.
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
    await renderScene(page);
    expect((await selection(page)).selectionRingIds.slice().sort()).toEqual([first.id, second.id].sort());
    await expect(page.getByTestId('selected-chip')).toHaveCount(2);
    await expect(page.locator('.portrait.selected')).toHaveCount(2);

    await page.keyboard.down('Shift');
    await page.mouse.click(second.x, second.y);
    await page.keyboard.up('Shift');
    await page.waitForFunction(
      (id) => {
        const current = window.__aoaEval?.selection().selectedSessionIds ?? [];
        return current.length === 1 && current[0] === id;
      },
      first.id,
      { timeout: 5000 },
    );
    await renderScene(page);
    expect((await selection(page)).selectionRingIds).toEqual([first.id]);
    await expect(page.locator('.portrait.selected')).toHaveCount(1);

    await page.getByTestId('clear-selection').click();
    await page.waitForFunction(() => (window.__aoaEval?.selection().selectedSessionIds.length ?? -1) === 0);
    await renderScene(page);
    expect((await selection(page)).selectionRingIds).toEqual([]);
    await expect(page.getByTestId('selection-box')).toBeHidden();
    await expect(page.getByTestId('command-panel')).toBeHidden();
    await expect(page.locator('.sidepanel')).toBeHidden();
    expect(await page.evaluate(() => window.__aoaEval!.worldSummary())).toEqual(beforeWorld);

    await page.mouse.click(first.x, first.y);
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, first.id);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => (window.__aoaEval?.selection().selectedSessionIds.length ?? -1) === 0);
    await renderScene(page);
    expect((await selection(page)).selectionRingIds).toEqual([]);
    await expect(page.getByTestId('command-panel')).toBeHidden();
    expect(await page.evaluate(() => window.__aoaEval!.worldSummary())).toEqual(beforeWorld);

    await page.mouse.click(first.x, first.y);
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, first.id);
    const empty = await findEmptyCanvasPoint(page);
    await page.mouse.click(empty.x, empty.y);
    await page.waitForFunction(() => (window.__aoaEval?.selection().selectedSessionIds.length ?? -1) === 0);
    await renderScene(page);
    expect((await selection(page)).selectionRingIds).toEqual([]);
    await expect(page.getByTestId('command-panel')).toBeHidden();
    await expect(page.locator('.sidepanel')).toBeHidden();
    expect(await page.evaluate(() => window.__aoaEval!.worldSummary())).toEqual(beforeWorld);

    const peon = await findClickablePeon(page);
    await page.mouse.click(peon.x, peon.y);
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, peon.parentSessionId, {
      timeout: 5000,
    });
    await renderScene(page);
    const selectedFromPeon = await selection(page);
    expect(selectedFromPeon.selectedSessionIds).toEqual([peon.parentSessionId]);
    expect(selectedFromPeon.selectionRingIds).toEqual([peon.parentSessionId]);
    expect(selectedFromPeon.selectedSessionId).not.toBe(peon.id);
    await expect(page.getByTestId('command-panel')).toBeVisible();
    expect(await page.evaluate(() => window.__aoaEval!.worldSummary())).toEqual(beforeWorld);
  });

  test('clicks a building to inspect it and a unit click takes priority', async ({ page }) => {
    await loadScene(page);
    // Central Citadel roof on the fixture scene, away from unit spawns and HUD panels.
    await page.mouse.click(720, 380);
    await page.waitForFunction(() => Boolean(window.__aoaEval?.metrics().selectedBuildingId), null, {
      timeout: 5000,
    });
    await expect
      .poll(async () => (await page.evaluate(() => window.__aoaEval!.metrics())).selectedBuildingId)
      .toBe('citadel');
    let metrics = await page.evaluate(() => window.__aoaEval!.metrics());
    expect((await selection(page)).selectedSessionIds).toEqual([]);
    expect(metrics.selectedCount).toBe(0);
    await expect(page.locator('.sidepanel')).toBeVisible();

    const [unit] = await pickClickableUnits(page, 1);
    await page.mouse.click(unit.x, unit.y);
    await page.waitForFunction(
      (id) => window.__aoaEval?.metrics().selectedSessionId === id,
      unit.id,
      { timeout: 5000 },
    );
    metrics = await page.evaluate(() => window.__aoaEval!.metrics());
    expect(metrics.selectedBuildingId).toBeUndefined();
    expect(metrics.selectedCount).toBeGreaterThan(0);
  });

  test('drag-box selects multiple heroes enclosed in one box', async ({ page }) => {
    await loadScene(page);
    await waitForCommandAgents(page, 5);
    const box = await findMultiUnitBox(page);
    expect(box.expectedIds.length).toBeGreaterThan(1);
    await dragBox(page, box);
    await page.waitForFunction(
      (ids) => {
        const current = window.__aoaEval?.selection().selectedSessionIds ?? [];
        return current.length === ids.length && ids.every((id) => current.includes(id));
      },
      box.expectedIds,
      { timeout: 5000 },
    );
    await renderScene(page);
    const selected = await selection(page);
    expect(selected.selectedSessionIds.slice().sort()).toEqual([...box.expectedIds].sort());
    expect(selected.selectionRingIds.slice().sort()).toEqual([...box.expectedIds].sort());
    await expect(page.getByTestId('selected-chip')).toHaveCount(box.expectedIds.length);
    await expect(page.locator('.portrait.selected')).toHaveCount(box.expectedIds.length);
  });

  test('drag-box selects across zoom and camera pan with real window coordinates', async ({ page }) => {
    await loadScene(page);
    const firstBox = await findSingleUnitBox(page);
    await dragBox(page, firstBox);
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, firstBox.id, {
      timeout: 5000,
    });
    await renderScene(page);
    let selected = await selection(page);
    expect(selected.selectedSessionIds).toEqual([firstBox.id]);
    expect(selected.selectionRingIds).toEqual([firstBox.id]);

    const secondBox = await findSingleUnitBox(page, [firstBox.id]);
    await page.keyboard.down('Shift');
    await dragBox(page, secondBox);
    await page.keyboard.up('Shift');
    await page.waitForFunction(
      (ids) => {
        const current = window.__aoaEval?.selection().selectedSessionIds ?? [];
        return current.length === 2 && ids.every((id) => current.includes(id));
      },
      [firstBox.id, secondBox.id],
      { timeout: 5000 },
    );

    const beforeZoom = await page.evaluate(() => window.__aoaEval!.metrics().cameraZoom);
    const zoomButtons = page.locator('.zoom-controls button');
    await zoomButtons.nth(0).click();
    await zoomButtons.nth(0).click();
    await page.waitForFunction((z) => (window.__aoaEval?.metrics().cameraZoom ?? 0) > z + 0.05, beforeZoom, {
      timeout: 5000,
    });
    await waitForStableUnits(page);
    const zoomBox = await findSingleUnitBox(page);
    await dragBox(page, zoomBox);
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, zoomBox.id, {
      timeout: 5000,
    });
    selected = await selection(page);
    expect(selected.selectedSessionIds).toEqual([zoomBox.id]);
    expect((await page.evaluate(() => window.__aoaEval!.metrics().cameraZoom)) > beforeZoom).toBe(true);

    const beforePan = await page.evaluate(() => window.__aoaEval!.unitPositions());
    await page.mouse.move(720, 450);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(620, 370, { steps: 8 });
    await page.mouse.up({ button: 'middle' });
    await waitForStableUnits(page);
    const afterPan = await page.evaluate(() => window.__aoaEval!.unitPositions());
    const moved = beforePan.some((unit) => {
      const next = afterPan.find((candidate) => candidate.id === unit.id);
      return next && Math.hypot(next.x - unit.x, next.y - unit.y) > 20;
    });
    expect(moved).toBe(true);

    const panBox = await findSingleUnitBox(page);
    await dragBox(page, panBox);
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, panBox.id, {
      timeout: 5000,
    });
    selected = await selection(page);
    expect(selected.selectedSessionIds).toEqual([panBox.id]);
    expect(selected.selectionRingIds).toEqual([panBox.id]);
  });

  test('control groups assign, recall and ignore editable text fields without blocking typing', async ({
    page,
  }) => {
    await loadScene(page);
    const [first] = await pickClickableUnits(page, 1);
    await page.evaluate(() => {
      const log: { key: string; ctrl: boolean; defaultPrevented: boolean; target: string }[] = [];
      (window as unknown as { __keyLog: typeof log }).__keyLog = log;
      window.addEventListener('keydown', (event) => {
        log.push({
          key: event.key,
          ctrl: event.ctrlKey,
          defaultPrevented: event.defaultPrevented,
          target: (event.target as HTMLElement | null)?.tagName ?? 'unknown',
        });
      });
    });

    await page.mouse.click(first.x, first.y);
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, first.id);
    await page.keyboard.down('Control');
    await page.keyboard.press('Digit1');
    await page.keyboard.up('Control');
    await page.waitForFunction(
      (id) => (window.__aoaEval?.selection().controlGroups['1'] ?? []).includes(id),
      first.id,
      { timeout: 5000 },
    );

    const [second] = await pickClickableUnits(page, 1, [first.id]);
    await page.mouse.click(second.x, second.y);
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, second.id);
    await page.keyboard.press('1');
    await page.waitForFunction((id) => window.__aoaEval?.selection().selectedSessionId === id, first.id, {
      timeout: 5000,
    });
    expect((await selection(page)).selectedSessionIds).toEqual([first.id]);

    const shortcutLog = await page.evaluate(
      () => (window as unknown as { __keyLog: { key: string; ctrl: boolean; defaultPrevented: boolean; target: string }[] }).__keyLog,
    );
    const assignKey = shortcutLog.find((entry) => entry.ctrl && entry.key === '1');
    const recallKey = [...shortcutLog].reverse().find((entry) => !entry.ctrl && entry.key === '1');
    expect(assignKey?.defaultPrevented).toBe(true);
    expect(recallKey?.defaultPrevented).toBe(true);

    await page.getByTestId('instruction-input').fill('12');
    await page.getByTestId('instruction-input').focus();
    await page.keyboard.type('3');
    await page.keyboard.down('Control');
    await page.keyboard.press('Digit2');
    await page.keyboard.up('Control');
    await page.keyboard.press('1');
    await expect(page.getByTestId('instruction-input')).toHaveValue('1231');
    const guardLog = await page.evaluate(
      () => (window as unknown as { __keyLog: { key: string; ctrl: boolean; defaultPrevented: boolean; target: string }[] }).__keyLog,
    );
    const ctrlTwoInInput = guardLog.find((entry) => entry.ctrl && entry.key === '2');
    const oneInInput = [...guardLog].reverse().find((entry) => entry.key === '1' && entry.target === 'TEXTAREA');
    expect(ctrlTwoInInput?.target).toBe('TEXTAREA');
    expect(ctrlTwoInInput?.defaultPrevented).toBe(false);
    expect(oneInInput).toBeDefined();
    expect(oneInInput?.defaultPrevented).toBe(false);
    expect((await selection(page)).controlGroups['2']).toBeUndefined();
    expect((await selection(page)).selectedSessionIds).toEqual([first.id]);
  });
});
