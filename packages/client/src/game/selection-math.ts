/**
 * Pure geometry for click and drag-box selection. Coordinates are screen
 * pixels relative to the canvas, so the same rules work at any zoom or camera
 * offset once unit positions are projected by the view.
 */

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const DRAG_THRESHOLD_PX = 4;

export function normalizeBox(x1: number, y1: number, x2: number, y2: number): BoxRect {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

export function isDragGesture(start: ScreenPoint, end: ScreenPoint, threshold = DRAG_THRESHOLD_PX): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) >= threshold;
}

/** Unit centers inside the rectangle, inclusive of its edges. */
export function unitsInBox<T extends ScreenPoint>(units: readonly T[], box: BoxRect): T[] {
  const right = box.x + box.w;
  const bottom = box.y + box.h;
  return units.filter(
    (u) => u.x >= box.x && u.x <= right && u.y >= box.y && u.y <= bottom,
  );
}

export function clickableUnitPoints<T extends ScreenPoint>(
  units: readonly T[],
  rect: { left: number; top: number; width: number; height: number },
  isCanvasAt: (clientX: number, clientY: number) => boolean,
): T[] {
  return units.filter(
    (unit) =>
      unit.x >= 0 &&
      unit.y >= 0 &&
      unit.x <= rect.width &&
      unit.y <= rect.height &&
      isCanvasAt(rect.left + unit.x, rect.top + unit.y),
  );
}

export function nearestUnit<T extends ScreenPoint>(
  units: readonly T[],
  point: ScreenPoint,
  maxDistance: number,
): T | undefined {
  let best: T | undefined;
  let bestDistance = maxDistance;
  for (const unit of units) {
    const d = Math.hypot(unit.x - point.x, unit.y - point.y);
    if (d <= bestDistance) {
      bestDistance = d;
      best = unit;
    }
  }
  return best;
}

export function clampBoxToBounds(box: BoxRect, width: number, height: number): BoxRect {
  const x1 = Math.max(0, Math.min(width, box.x));
  const y1 = Math.max(0, Math.min(height, box.y));
  const x2 = Math.max(0, Math.min(width, box.x + box.w));
  const y2 = Math.max(0, Math.min(height, box.y + box.h));
  return normalizeBox(x1, y1, x2, y2);
}
