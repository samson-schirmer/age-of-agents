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

  it('drives touch/click, box, shift-box, empty-click clear and click suppression through one selection list', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);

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
    expect(controller.shouldSuppressClick()).toBe(true);

    now.mockReturnValue(1120);
    expect(controller.shouldSuppressClick()).toBe(false);

    down(250, 50);
    move(550, 150);
    up(550, 150);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h2', 'h3']);
    expect(controller.shouldSuppressClick()).toBe(true);

    down(700, 500);
    up(700, 500);
    expect(useWorld.getState().selectedSessionIds).toEqual([]);
  });
});
