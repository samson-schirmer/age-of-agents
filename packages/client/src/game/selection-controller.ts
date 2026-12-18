import { useWorld } from '../store';
import {
  clampBoxToBounds,
  clickableUnitPoints,
  isDragGesture,
  nearestUnit,
  normalizeBox,
  unitsInBox,
  type BoxRect,
  type ScreenPoint,
} from './selection-math';

export interface SelectionUnitPoint extends ScreenPoint {
  id: string;
  isPeon: boolean;
}

export interface SelectionControllerOptions {
  canvas: HTMLCanvasElement;
  host: HTMLElement;
  /** Canvas-relative screen centers of live units (heroes and peons). */
  unitPoints: () => SelectionUnitPoint[];
  /** Click hit radius in screen pixels at the current zoom. */
  hitRadius: () => number;
}

interface DragState {
  pointerId: number;
  start: ScreenPoint;
  current: ScreenPoint;
  shift: boolean;
  dragging: boolean;
}

/**
 * Left-button selection on the Pixi canvas: click selects (shift toggles), drag
 * draws a box and selects units whose centers fall inside it. Middle/right drag
 * and wheel stay with pixi-viewport for camera control. The box is a DOM
 * overlay inside the canvas host so it needs no render ticker (deterministic
 * under frozen visual capture too).
 */
export class SelectionController {
  private readonly boxEl: HTMLDivElement;
  private drag: DragState | undefined;
  private suppressUntil = 0;
  private disposed = false;

  constructor(private readonly opts: SelectionControllerOptions) {
    this.boxEl = document.createElement('div');
    this.boxEl.dataset.testid = 'selection-box';
    this.boxEl.setAttribute('aria-hidden', 'true');
    Object.assign(this.boxEl.style, {
      position: 'absolute',
      display: 'none',
      pointerEvents: 'none',
      zIndex: '10',
      border: '1.5px solid #ffe08a',
      background: 'rgba(255, 224, 138, 0.12)',
      boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.7)',
    });
    opts.host.appendChild(this.boxEl);
    opts.canvas.addEventListener('pointerdown', this.onDown);
    opts.canvas.addEventListener('contextmenu', this.onContextMenu);
    // Capture so box-drag suppression and empty-terrain clearing happen before
    // Pixi's target-phase building pointertap on the same pointerup.
    window.addEventListener('pointermove', this.onMove, true);
    window.addEventListener('pointerup', this.onUp, true);
    window.addEventListener('pointercancel', this.onCancel, true);
  }

  /** True right after a box drag, so a building tap on release does not override the box. */
  shouldSuppressClick(): boolean {
    return performance.now() < this.suppressUntil;
  }

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.opts.canvas.removeEventListener('pointerdown', this.onDown);
    this.opts.canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('pointermove', this.onMove, true);
    window.removeEventListener('pointerup', this.onUp, true);
    window.removeEventListener('pointercancel', this.onCancel, true);
    this.boxEl.remove();
    this.drag = undefined;
  }

  private readonly onContextMenu = (event: Event): void => {
    // Right drag pans the camera; suppress the browser menu on the canvas only.
    event.preventDefault();
  };

  private toCanvasPoint(event: PointerEvent): ScreenPoint {
    const rect = this.opts.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private readonly onDown = (event: PointerEvent): void => {
    if (event.button !== 0 || event.pointerType === 'touch') return;
    this.drag = {
      pointerId: event.pointerId,
      start: this.toCanvasPoint(event),
      current: this.toCanvasPoint(event),
      shift: event.shiftKey,
      dragging: false,
    };
  };

  private readonly onMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.current = this.toCanvasPoint(event);
    if (!drag.dragging && isDragGesture(drag.start, drag.current)) drag.dragging = true;
    if (!drag.dragging) return;
    event.preventDefault();
    this.drawBox(normalizeBox(drag.start.x, drag.start.y, drag.current.x, drag.current.y));
  };

  private readonly onUp = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.current = this.toCanvasPoint(event);
    this.drag = undefined;
    this.hideBox();
    if (drag.dragging) {
      this.suppressUntil = performance.now() + 120;
      this.commitBoxSelection(drag);
      return;
    }
    this.commitClick(drag);
  };

  private readonly onCancel = (event: PointerEvent): void => {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;
    this.drag = undefined;
    this.hideBox();
  };

  private selectablePoints(): { id: string; x: number; y: number }[] {
    const state = useWorld.getState();
    const out: { id: string; x: number; y: number }[] = [];
    for (const point of this.opts.unitPoints()) {
      const target = point.isPeon ? state.peons[point.id]?.parentSessionId : point.id;
      if (!target || !state.heroes[target]) continue;
      out.push({ id: target, x: point.x, y: point.y });
    }
    return out;
  }

  private commitClick(drag: DragState): void {
    const state = useWorld.getState();
    const rect = this.opts.canvas.getBoundingClientRect();
    const visible = clickableUnitPoints(
      this.selectablePoints(),
      rect,
      (clientX, clientY) => document.elementFromPoint(clientX, clientY) === this.opts.canvas,
    );
    const hit = nearestUnit(visible, drag.current, this.opts.hitRadius());
    if (hit) {
      if (drag.shift) state.toggleSelect(hit.id);
      else state.select(hit.id);
      return;
    }
    // A plain click on empty terrain clears selection; a building's own tap
    // handler replaces it with building selection when that click landed there.
    if (!drag.shift) state.clearSelection();
  }

  private commitBoxSelection(drag: DragState): void {
    const rect = this.opts.canvas.getBoundingClientRect();
    const raw = normalizeBox(drag.start.x, drag.start.y, drag.current.x, drag.current.y);
    const box = clampBoxToBounds(raw, rect.width, rect.height);
    const points = this.selectablePoints();
    const hits = unitsInBox(points, box);
    const hitIds: string[] = [];
    for (const unit of hits) {
      if (!hitIds.includes(unit.id)) hitIds.push(unit.id);
    }
    const state = useWorld.getState();
    if (!drag.shift) {
      state.setSelection(hitIds);
      return;
    }
    const combined: string[] = [];
    for (const id of [...state.selectedSessionIds, ...hitIds]) {
      if (!combined.includes(id) && state.heroes[id]) combined.push(id);
    }
    if (combined.length === state.selectedSessionIds.length) return;
    state.setSelection(combined, combined[0]);
  }

  private drawBox(box: BoxRect): void {
    const rect = this.opts.canvas.getBoundingClientRect();
    const clamped = clampBoxToBounds(box, rect.width, rect.height);
    this.boxEl.style.display = 'block';
    this.boxEl.style.left = `${clamped.x}px`;
    this.boxEl.style.top = `${clamped.y}px`;
    this.boxEl.style.width = `${clamped.w}px`;
    this.boxEl.style.height = `${clamped.h}px`;
  }

  private hideBox(): void {
    this.boxEl.style.display = 'none';
  }
}
