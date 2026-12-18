import { beforeEach, describe, expect, it } from 'vitest';
import type { HeroSnapshot } from '@agent-citadel/shared';
import { useWorld } from '../src/store';
import {
  clampBoxToBounds,
  clickableUnitPoints,
  isDragGesture,
  nearestUnit,
  normalizeBox,
  unitsInBox,
} from '../src/game/selection-math';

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

function resetWorld(): void {
  useWorld.setState({
    heroes: {},
    peons: {},
    missions: {},
    selectedSessionIds: [],
    selectedBuildingId: undefined,
    controlGroups: {},
    autofollow: false,
  });
}

beforeEach(resetWorld);

describe('multi-unit selection store', () => {
  it('setSelection sets a single selection and toggleSelect adds/removes while keeping a primary', () => {
    useWorld.setState({ heroes: { h1: hero('h1'), h2: hero('h2'), h3: hero('h3') } });
    const store = useWorld.getState();
    store.setSelection(['h1']);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h1']);
    expect(useWorld.getState().selectedSessionIds[0]).toBe('h1');

    store.toggleSelect('h2');
    expect(useWorld.getState().selectedSessionIds).toEqual(['h1', 'h2']);
    expect(useWorld.getState().selectedSessionIds[0]).toBe('h1');

    store.toggleSelect('h1');
    expect(useWorld.getState().selectedSessionIds).toEqual(['h2']);
    expect(useWorld.getState().selectedSessionIds[0]).toBe('h2');

    store.toggleSelect('h2');
    expect(useWorld.getState().selectedSessionIds).toEqual([]);
    expect(useWorld.getState().selectedSessionIds[0]).toBeUndefined();
  });

  it('setSelection dedupes, ignores unknown sessions and clears with an empty list', () => {
    useWorld.setState({ heroes: { h1: hero('h1'), h2: hero('h2') } });
    useWorld.getState().setSelection(['h2', 'missing', 'h2', 'h1']);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h2', 'h1']);
    expect(useWorld.getState().selectedSessionIds[0]).toBe('h2');

    useWorld.getState().setSelection([]);
    expect(useWorld.getState().selectedSessionIds).toEqual([]);
    expect(useWorld.getState().selectedSessionIds[0]).toBeUndefined();
  });

  it('selection changes never alter hero execution snapshots', () => {
    const heroes = { h1: { ...hero('h1'), state: 'working' as const, currentTool: 'Edit' }, h2: hero('h2') };
    useWorld.setState({ heroes });
    const before = JSON.stringify(useWorld.getState().heroes);
    useWorld.getState().setSelection(['h1']);
    useWorld.getState().toggleSelect('h2');
    useWorld.getState().setSelection(['h2']);
    useWorld.getState().setSelection([]);
    expect(JSON.stringify(useWorld.getState().heroes)).toBe(before);
  });

  it('hero removal and snapshots prune selection and control groups to live heroes', () => {
    useWorld.setState({ heroes: { h1: hero('h1'), h2: hero('h2') } });
    useWorld.getState().setSelection(['h1']);
    useWorld.getState().toggleSelect('h2');
    useWorld.getState().assignControlGroup(1);

    useWorld.getState().apply({ type: 'hero-removed', sessionId: 'h2' });
    expect(useWorld.getState().selectedSessionIds).toEqual(['h1']);
    expect(useWorld.getState().selectedSessionIds[0]).toBe('h1');
    expect(useWorld.getState().controlGroups['1']).toEqual(['h1']);

    useWorld.getState().apply({
      type: 'snapshot',
      heroes: [hero('h2')],
      peons: [],
      missions: [],
      transcripts: [],
      arsenals: [],
    });
    expect(useWorld.getState().selectedSessionIds).toEqual([]);
    expect(useWorld.getState().selectedSessionIds[0]).toBeUndefined();
    expect(useWorld.getState().controlGroups).toEqual({});
  });
});

describe('selection geometry across zoom and camera offsets', () => {
  const units = [
    { id: 'a', x: 100, y: 100 },
    { id: 'b', x: 140, y: 120 },
    { id: 'c', x: 900, y: 700 },
  ];

  it('normalizes a box dragged in any direction and includes boundary centers', () => {
    const box = normalizeBox(150, 130, 90, 90);
    expect(box).toEqual({ x: 90, y: 90, w: 60, h: 40 });
    expect(unitsInBox(units, box).map((u) => u.id)).toEqual(['a', 'b']);
    const edge = normalizeBox(140, 120, 200, 200);
    expect(unitsInBox(units, edge).map((u) => u.id)).toEqual(['b']);
  });

  it('computes the same subset for shifted and scaled screen coordinates', () => {
    // Panned camera shifts every unit by the same offset; zoom scales about an origin.
    const panned = units.map((u) => ({ ...u, x: u.x - 650, y: u.y - 400 }));
    const zoomed = units.map((u) => ({ ...u, x: u.x * 2.2 + 30, y: u.y * 2.2 + 10 }));
    const pannedBox = normalizeBox(100 - 650 - 10, 100 - 400 - 10, 140 - 650 + 10, 120 - 400 + 10);
    expect(unitsInBox(panned, pannedBox).map((u) => u.id)).toEqual(['a', 'b']);
    const zoomedBox = normalizeBox(100 * 2.2 + 30 - 5, 100 * 2.2 + 10 - 5, 100 * 2.2 + 30 + 5, 100 * 2.2 + 10 + 5);
    expect(unitsInBox(zoomed, zoomedBox).map((u) => u.id)).toEqual(['a']);
  });

  it('treats small pointer movement as a click and larger movement as a drag', () => {
    expect(isDragGesture({ x: 10, y: 10 }, { x: 12, y: 11 })).toBe(false);
    expect(isDragGesture({ x: 10, y: 10 }, { x: 20, y: 10 })).toBe(true);
  });

  it('finds the nearest unit within the click radius and ignores units outside it', () => {
    expect(nearestUnit(units, { x: 145, y: 125 }, 30)?.id).toBe('b');
    expect(nearestUnit(units, { x: 300, y: 300 }, 30)).toBeUndefined();
    expect(nearestUnit(units, { x: 105, y: 100 }, 60)?.id).toBe('a');
  });

  it('clamps the selection box to the canvas bounds', () => {
    expect(clampBoxToBounds(normalizeBox(-20, -10, 30, 40), 100, 80)).toEqual({ x: 0, y: 0, w: 30, h: 40 });
  });

  it('click hit-testing ignores off-canvas and HUD-covered units', () => {
    const rect = { left: 40, top: 20, width: 800, height: 600 };
    const candidates = [
      { id: 'visible', x: 300, y: 200 },
      { id: 'covered', x: 320, y: 220 },
      { id: 'off', x: 900, y: 220 },
    ];
    const visible = clickableUnitPoints(
      candidates,
      rect,
      (clientX, clientY) => !(clientX === 360 && clientY === 240),
    );
    expect(visible.map((unit) => unit.id)).toEqual(['visible']);
    expect(nearestUnit(visible, { x: 319, y: 219 }, 40)?.id).toBe('visible');
  });
});
