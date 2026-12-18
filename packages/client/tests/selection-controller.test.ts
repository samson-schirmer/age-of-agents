import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeroSnapshot } from '@agent-citadel/shared';
import { useWorld } from '../src/store';
import { SelectionController } from '../src/game/selection-controller';

type Listener = (event: Record<string, unknown>) => void;

class FakeTarget {
  readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string, event: Record<string, unknown>): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function hero(id: string): HeroSnapshot {
  return {
    sessionId: id,
    title: `Hero ${id}`,
    projectDir: '/proj',
    teamColor: 0,
    state: 'idle',
    tokens: { input: 0, output: 0 },
    startedAt: '2026-12-18T00:00:00.000Z',
    lastActivityAt: '2026-12-18T00:00:00.000Z',
  };
}

const UNITS = [
  { id: 'h1', x: 100, y: 100, isPeon: false },
  { id: 'h2', x: 300, y: 100, isPeon: false },
  { id: 'h3', x: 500, y: 100, isPeon: false },
];

describe('SelectionController pointer gestures', () => {
  let canvas: FakeTarget & { getBoundingClientRect: () => DOMRect };
  let win: FakeTarget;
  let controller: SelectionController;
  let buildingAt: (point: { x: number; y: number }) => string | undefined;
  let buildingPoints: { x: number; y: number }[];

  beforeEach(() => {
    useWorld.setState({
      heroes: { h1: hero('h1'), h2: hero('h2'), h3: hero('h3') },
      peons: {},
      selectedSessionIds: [],
      selectedBuildingId: undefined,
      autofollow: false,
    });
    canvas = Object.assign(new FakeTarget(), {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    });
    win = new FakeTarget();
    buildingAt = () => undefined;
    buildingPoints = [];
    const fakeDocument = {
      createElement: () => ({
        dataset: {},
        style: {},
        setAttribute: () => {},
        remove: () => {},
      }),
      elementFromPoint: () => canvas,
    };
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', win);
    const host = { appendChild: () => {} };
    controller = new SelectionController({
      canvas: canvas as unknown as HTMLCanvasElement,
      host: host as unknown as HTMLElement,
      unitPoints: () => UNITS,
      hitRadius: () => 20,
      buildingAt: (point) => {
        buildingPoints.push(point);
        return buildingAt(point);
      },
    });
  });

  afterEach(() => {
    controller.destroy();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function down(x: number, y: number, shift = false, pointerType = 'mouse'): void {
    canvas.dispatch('pointerdown', { button: 0, pointerType, pointerId: 1, clientX: x, clientY: y, shiftKey: shift });
  }

  function move(x: number, y: number): void {
    win.dispatch('pointermove', { pointerId: 1, clientX: x, clientY: y, preventDefault: () => {} });
  }

  function up(x: number, y: number, shift = false): void {
    win.dispatch('pointerup', { pointerId: 1, clientX: x, clientY: y, shiftKey: shift });
  }

  it('drives touch/click, box, shift-box and empty-click clear through one selection list', () => {
    down(100, 100, false, 'touch');
    up(100, 100);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h1']);

    down(100, 100);
    up(100, 100);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h1']);

    down(250, 50, true);
    move(350, 150);
    up(350, 150, true);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h1', 'h2']);

    down(250, 50);
    move(550, 150);
    up(550, 150);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h2', 'h3']);

    down(700, 500);
    up(700, 500);
    expect(useWorld.getState().selectedSessionIds).toEqual([]);
  });

  it('resolves clicks as unit, then building, then empty with one store write each', () => {
    buildingAt = () => 'citadel';
    const writes: { ids: string[]; building?: string }[] = [];
    const unsubscribe = useWorld.subscribe((state) =>
      writes.push({ ids: [...state.selectedSessionIds], building: state.selectedBuildingId }),
    );
    const settle = (): void => {
      unsubscribe();
    };
    try {
      useWorld.getState().setSelection(['h1']);
      writes.length = 0;

      // A unit standing over a building wins without consulting the building hit.
      down(300, 100);
      up(300, 100);
      expect(buildingPoints).toEqual([]);
      expect(writes).toEqual([{ ids: ['h2'], building: undefined }]);

      // Empty of units, the same click selects the building in one write.
      writes.length = 0;
      down(400, 300);
      up(400, 300);
      expect(buildingPoints).toEqual([{ x: 400, y: 300 }]);
      expect(writes).toEqual([{ ids: [], building: 'citadel' }]);

      // Terrain clears selection in one write.
      writes.length = 0;
      buildingAt = () => undefined;
      down(700, 500);
      up(700, 500);
      expect(writes).toEqual([{ ids: [], building: undefined }]);

      // A box drag ending over a building commits only the box selection.
      useWorld.getState().setSelection(['h1']);
      buildingAt = () => 'citadel';
      buildingPoints = [];
      writes.length = 0;
      down(50, 50);
      move(550, 150);
      up(550, 150);
      expect(buildingPoints).toEqual([]);
      expect(writes).toEqual([{ ids: ['h1', 'h2', 'h3'], building: undefined }]);
    } finally {
      settle();
    }
  });
});
