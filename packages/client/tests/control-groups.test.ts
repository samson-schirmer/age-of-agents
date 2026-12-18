import './_setup-localstorage'; // shortcuts reaches getGameView -> settings, which reads localStorage at init
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeroSnapshot } from '@agent-citadel/shared';
import { useWorld } from '../src/store';
import { installGlobalShortcuts, isEditableTarget, resolveShortcut } from '../src/shortcuts';

const { panBy } = vi.hoisted(() => ({ panBy: vi.fn(() => true) }));
vi.mock('../src/game/view', () => ({ getGameView: () => ({ panBy }) }));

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

beforeEach(() => {
  useWorld.setState({
    heroes: { h1: hero('h1'), h2: hero('h2'), h3: hero('h3') },
    selectedSessionIds: [],
    controlGroups: {},
    selectedBuildingId: undefined,
    autofollow: false,
  });
  panBy.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('control groups 1-9', () => {
  it('Ctrl+1 assignment stores the selection and digit recall restores its live members', () => {
    useWorld.getState().setSelection(['h1', 'h2']);
    useWorld.getState().assignControlGroup(1);
    useWorld.getState().setSelection(['h3']);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h3']);

    useWorld.getState().recallControlGroup(1);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h1', 'h2']);
    expect(useWorld.getState().selectedSessionIds[0]).toBe('h1');
  });

  it('ignores invalid group numbers and empty selections', () => {
    useWorld.getState().setSelection(['h1']);
    useWorld.getState().assignControlGroup(0);
    useWorld.getState().assignControlGroup(10);
    expect(useWorld.getState().controlGroups).toEqual({});
    useWorld.getState().setSelection([]);
    useWorld.getState().assignControlGroup(2);
    expect(useWorld.getState().controlGroups).toEqual({});
  });

  it('filters dead heroes from groups before recall', () => {
    useWorld.getState().setSelection(['h1', 'h2']);
    useWorld.getState().assignControlGroup(3);
    useWorld.getState().apply({ type: 'hero-removed', sessionId: 'h1' });
    expect(useWorld.getState().controlGroups['3']).toEqual(['h2']);
    useWorld.getState().recallControlGroup(3);
    expect(useWorld.getState().selectedSessionIds).toEqual(['h2']);
  });
});

describe('selection shortcut guards', () => {
  const base = { key: '1', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, editable: false };

  it('maps Ctrl+1-9 to assign and bare 1-9 to recall', () => {
    expect(resolveShortcut({ ...base, ctrlKey: true })).toEqual({ kind: 'assign-group', group: 1 });
    expect(resolveShortcut({ ...base, key: '9', code: 'Numpad9', ctrlKey: true })).toEqual({ kind: 'assign-group', group: 9 });
    expect(resolveShortcut({ ...base, key: '2', code: 'Digit2' })).toEqual({ kind: 'recall-group', group: 2 });
    expect(resolveShortcut({ ...base, key: '3' })).toEqual({ kind: 'recall-group', group: 3 });
    expect(resolveShortcut({ ...base, key: 'ArrowLeft' })).toEqual({ kind: 'pan', dx: -96, dy: 0 });
    expect(resolveShortcut({ ...base, key: 'ArrowRight' })).toEqual({ kind: 'pan', dx: 96, dy: 0 });
    expect(resolveShortcut({ ...base, key: 'ArrowUp' })).toEqual({ kind: 'pan', dx: 0, dy: -96 });
    expect(resolveShortcut({ ...base, key: 'ArrowDown' })).toEqual({ kind: 'pan', dx: 0, dy: 96 });
  });

  it('does not steal typing, OS shortcuts or other combinations', () => {
    expect(resolveShortcut({ ...base, editable: true, ctrlKey: true })).toBeNull();
    expect(resolveShortcut({ ...base, editable: true })).toBeNull();
    expect(resolveShortcut({ ...base, editable: true, key: 'Escape' })).toBeNull();
    expect(resolveShortcut({ ...base, metaKey: true, key: '1' })).toBeNull();
    expect(resolveShortcut({ ...base, altKey: true, key: '1' })).toBeNull();
    expect(resolveShortcut({ ...base, ctrlKey: true, shiftKey: true })).toBeNull();
    expect(resolveShortcut({ ...base, shiftKey: true })).toBeNull();
    expect(resolveShortcut({ ...base, key: 'ArrowLeft', editable: true })).toBeNull();
    expect(resolveShortcut({ ...base, key: 'ArrowLeft', metaKey: true })).toBeNull();
    expect(resolveShortcut({ ...base, key: 'ArrowLeft', ctrlKey: true })).toBeNull();
    expect(resolveShortcut({ ...base, key: 'a' })).toBeNull();
  });

  it('recognizes input, textarea, select and contenteditable targets but not ordinary buttons', () => {
    expect(isEditableTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableTarget({ tagName: 'textarea' })).toBe(true);
    expect(isEditableTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', getAttribute: (name) => (name === 'role' ? 'textbox' : null) })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', getAttribute: (name) => (name === 'contenteditable' ? 'true' : null) })).toBe(true);
    expect(isEditableTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it('maps Escape to clear-selection only outside editing targets', () => {
    expect(resolveShortcut({ ...base, key: 'Escape' })).toEqual({ kind: 'clear-selection' });
  });

  it('repeats held arrow panning but ignores repeats of other shortcuts', () => {
    expect(resolveShortcut({ ...base, key: 'ArrowRight', repeat: true })).toEqual({ kind: 'pan', dx: 96, dy: 0 });
    expect(resolveShortcut({ ...base, key: '1', repeat: true })).toBeNull();
    expect(resolveShortcut({ ...base, key: '1', ctrlKey: true, repeat: true })).toBeNull();
    expect(resolveShortcut({ ...base, key: 'Escape', repeat: true })).toBeNull();
  });

  it('installed keydown listener forwards repeated arrows and drops repeated control-group keys', () => {
    const listeners: Array<(event: KeyboardEvent) => void> = [];
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (event: KeyboardEvent) => void) => {
        if (type === 'keydown') listeners.push(fn);
      },
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal('document', { activeElement: null });
    useWorld.getState().setSelection(['h1']);
    const uninstall = installGlobalShortcuts();

    const heldArrow = {
      key: 'ArrowRight', code: 'ArrowRight', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
      repeat: true, target: null, preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;
    listeners[0](heldArrow);
    expect(panBy).toHaveBeenCalledWith(96, 0);
    expect(heldArrow.preventDefault).toHaveBeenCalled();

    const repeatedAssign = {
      key: '1', code: 'Digit1', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false,
      repeat: true, target: null, preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;
    listeners[0](repeatedAssign);
    expect(useWorld.getState().controlGroups).toEqual({});
    expect(repeatedAssign.preventDefault).not.toHaveBeenCalled();

    uninstall();
  });
});
