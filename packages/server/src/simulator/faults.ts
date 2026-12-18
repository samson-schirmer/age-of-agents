import type { NormalizedFaults, SimTrace, SimTraceEvent } from './types.js';

/** One delivery attempt after fault injection; duplicates reuse the source event's seq. */
export interface DeliveredEvent {
  deliverySeq: number;
  event: SimTraceEvent;
  duplicate: boolean;
  reordered: boolean;
  delayMs: number;
}

export interface DeliveryPlan {
  items: DeliveredEvent[];
  duplicates: number;
  reordered: number;
  delayed: number;
  /** Delivery-order coverage cases merged onto the trace summary for the full matrix. */
  counts: { duplicates: number; reordered: number };
}

function delayFor(event: SimTraceEvent, faults: NormalizedFaults): number {
  return faults.delayEvery !== undefined && faults.delayMs > 0 && event.seq % faults.delayEvery === 0
    ? faults.delayMs
    : 0;
}

/**
 * Pure delivery-fault transform used by tests and replay tooling. Every source
 * event is delivered at least once; duplicates repeat an event's seq, reordered
 * pairs swap delivery order, and delayed deliveries carry their added latency.
 */
export function applyDeliveryFaults(trace: SimTrace, faults: NormalizedFaults): DeliveryPlan {
  const items: DeliveredEvent[] = [];
  let duplicates = 0;
  let reordered = 0;
  let delayed = 0;
  const pushOne = (event: SimTraceEvent, duplicate: boolean, isReordered: boolean, delayMs: number): void => {
    if (delayMs > 0) delayed += 1;
    items.push({
      deliverySeq: items.length + 1,
      event,
      duplicate,
      reordered: isReordered,
      delayMs,
    });
  };
  const push = (event: SimTraceEvent, duplicate: boolean, isReordered: boolean): void => {
    const delayMs = delayFor(event, faults);
    pushOne(event, false, isReordered, delayMs);
    if (duplicate) {
      duplicates += 1;
      pushOne(event, true, isReordered, delayMs);
    }
  };
  const isDuplicate = (event: SimTraceEvent): boolean =>
    faults.duplicateEvery !== undefined && event.seq % faults.duplicateEvery === 0;
  let index = 0;
  while (index < trace.events.length) {
    const event = trace.events[index];
    const swap =
      faults.reorderEvery !== undefined &&
      event.seq % faults.reorderEvery === 0 &&
      index + 1 < trace.events.length;
    if (swap) {
      const next = trace.events[index + 1];
      push(next, isDuplicate(next), true);
      push(event, isDuplicate(event), true);
      reordered += 2;
      index += 2;
      continue;
    }
    push(event, isDuplicate(event), false);
    index += 1;
  }
  return { items, duplicates, reordered, delayed, counts: { duplicates, reordered } };
}
