import { useWorld } from './store';
import { getGameView } from './game/view';

/** Minimal editable-target shape so the guard is testable without a DOM. */
export interface EditableLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
}

export function isEditableTarget(target: EditableLike | null | undefined): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') return true;
  if (target.isContentEditable === true) return true;
  const role = target.getAttribute?.('role');
  if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;
  const editable = target.getAttribute?.('contenteditable');
  return editable === 'true' || editable === '' || editable === 'plaintext-only';
}

export interface ClosestLike {
  closest?: (selector: string) => unknown;
}

/** True when keyboard focus sits inside a modal dialog (e.g. a pending question). */
export function isDialogTarget(target: ClosestLike | null | undefined): boolean {
  return Boolean(target?.closest?.('[role="dialog"]'));
}

export interface ShortcutInput {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  editable: boolean;
  repeat?: boolean;
}

export type ShortcutAction =
  | { kind: 'assign-group'; group: number }
  | { kind: 'recall-group'; group: number }
  | { kind: 'pan'; dx: number; dy: number }
  | { kind: 'clear-selection' }
  | null;

const ARROW_PAN_PX = 96;

function arrowPan(key: string): { dx: number; dy: number } | undefined {
  if (key === 'ArrowLeft') return { dx: -ARROW_PAN_PX, dy: 0 };
  if (key === 'ArrowRight') return { dx: ARROW_PAN_PX, dy: 0 };
  if (key === 'ArrowUp') return { dx: 0, dy: -ARROW_PAN_PX };
  if (key === 'ArrowDown') return { dx: 0, dy: ARROW_PAN_PX };
  return undefined;
}

function digitFrom(input: { key: string; code?: string }): number | undefined {
  const fromKey = /^([1-9])$/.exec(input.key)?.[1];
  if (fromKey) return Number(fromKey);
  const fromCode = /^(?:Digit|Numpad)([1-9])$/.exec(input.code ?? '')?.[1];
  return fromCode ? Number(fromCode) : undefined;
}

/**
 * Control-group and selection shortcuts. Editable targets, dialogs and
 * Alt/Meta combos are ignored so typing and OS shortcuts keep working;
 * Ctrl+1-9, 1-9 and Escape are claimed only when the selection action changes
 * something. Held arrows repeat camera panning; repeats of other shortcuts are
 * ignored.
 */
function resolveShortcutOnce(input: ShortcutInput): ShortcutAction {
  if (input.editable) return null;
  if (input.altKey || input.metaKey) return null;
  if (input.ctrlKey) {
    if (input.shiftKey) return null;
    const digit = digitFrom(input);
    return digit === undefined ? null : { kind: 'assign-group', group: digit };
  }
  if (!input.shiftKey && input.key === 'Escape') return { kind: 'clear-selection' };
  if (input.shiftKey) return null;
  const pan = arrowPan(input.key);
  if (pan) return { kind: 'pan', dx: pan.dx, dy: pan.dy };
  const digit = digitFrom(input);
  return digit === undefined ? null : { kind: 'recall-group', group: digit };
}

export function resolveShortcut(input: ShortcutInput): ShortcutAction {
  const action = resolveShortcutOnce(input);
  return input.repeat && action?.kind !== 'pan' ? null : action;
}

export function installGlobalShortcuts(): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (isDialogTarget(document.activeElement as ClosestLike | null)) return;
    const editable =
      isEditableTarget(event.target as EditableLike | null) ||
      isEditableTarget(document.activeElement as EditableLike | null);
    const action = resolveShortcut({
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      editable,
      repeat: event.repeat,
    });
    if (!action) return;
    const world = useWorld.getState();
    if (action.kind === 'assign-group') {
      if (world.assignControlGroup(action.group)) event.preventDefault();
      return;
    }
    if (action.kind === 'recall-group') {
      if (world.recallControlGroup(action.group)) event.preventDefault();
      return;
    }
    if (action.kind === 'pan') {
      if (getGameView()?.panBy(action.dx, action.dy)) event.preventDefault();
      return;
    }
    const hasSelection = world.selectedSessionIds.length > 0 || world.selectedBuildingId !== undefined;
    if (!hasSelection) return;
    event.preventDefault();
    world.clearSelection();
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}
