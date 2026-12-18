import { useWorld } from './store';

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

export interface ShortcutInput {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  editable: boolean;
}

export type ShortcutAction =
  | { kind: 'assign-group'; group: number }
  | { kind: 'recall-group'; group: number }
  | { kind: 'clear-selection' }
  | null;

function digitFrom(input: { key: string; code?: string }): number | undefined {
  const fromKey = /^([1-9])$/.exec(input.key)?.[1];
  if (fromKey) return Number(fromKey);
  const fromCode = /^(?:Digit|Numpad)([1-9])$/.exec(input.code ?? '')?.[1];
  return fromCode ? Number(fromCode) : undefined;
}

/**
 * Control-group and selection shortcuts. Editable targets and Alt/Meta combos
 * are ignored so typing and OS shortcuts keep working; outside editable
 * targets the game claims Ctrl+1-9/1-9/Escape with preventDefault, taking
 * browser tab-number shortcuts while the game view is focused.
 */
export function resolveShortcut(input: ShortcutInput): ShortcutAction {
  if (input.editable) return null;
  if (input.altKey || input.metaKey) return null;
  if (input.ctrlKey) {
    if (input.shiftKey) return null;
    const digit = digitFrom(input);
    return digit === undefined ? null : { kind: 'assign-group', group: digit };
  }
  if (!input.shiftKey && input.key === 'Escape') return { kind: 'clear-selection' };
  if (input.shiftKey) return null;
  const digit = digitFrom(input);
  return digit === undefined ? null : { kind: 'recall-group', group: digit };
}

export function installGlobalShortcuts(): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return;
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
    });
    if (!action) return;
    const world = useWorld.getState();
    if (action.kind === 'assign-group') {
      event.preventDefault();
      world.assignControlGroup(action.group);
      return;
    }
    if (action.kind === 'recall-group') {
      event.preventDefault();
      world.recallControlGroup(action.group);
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
