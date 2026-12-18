import type { GameEvent } from '@agent-citadel/shared';

/**
 * Client-side sequencing and latency accounting for simulator GameEvents.
 * Events carrying `sim.seq` must arrive contiguously: duplicates and stale
 * deliveries are ignored, and a gap asks the server for a snapshot resync.
 */
const MAX_SAMPLES = 4000;
const RESYNC_THROTTLE_MS = 150;

let appliedSeq = 0;
let received = 0;
let applied = 0;
let duplicatesIgnored = 0;
let gapsDetected = 0;
let resyncsRequested = 0;
let reconnects = 0;
let socketsOpened = 0;
let resyncRequester: (() => void) | undefined;
let lastResyncRequestAt = Number.NEGATIVE_INFINITY;
const applySamples: number[] = [];
const renderSamples: number[] = [];
let pendingRender: { emittedAt: number; applyLag: number }[] = [];
let rafScheduled = false;

export interface LagSummary {
  samples: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface ClientSimMetrics {
  appliedSeq: number;
  received: number;
  applied: number;
  duplicatesIgnored: number;
  gapsDetected: number;
  resyncsRequested: number;
  reconnects: number;
  applyLag: LagSummary;
  renderLag: LagSummary;
}

export function setResyncRequester(fn: (() => void) | undefined): void {
  resyncRequester = fn;
}

export function noteSocketOpen(): void {
  socketsOpened += 1;
  if (socketsOpened > 1) reconnects += 1;
}

/** Clears counters and lag samples while keeping the applied sequence position. */
export function resetSimMetrics(): void {
  received = 0;
  applied = 0;
  duplicatesIgnored = 0;
  gapsDetected = 0;
  resyncsRequested = 0;
  applySamples.length = 0;
  renderSamples.length = 0;
  pendingRender = [];
  lastResyncRequestAt = Number.NEGATIVE_INFINITY;
}

export function gateSimEvent(event: GameEvent, now = Date.now()): { apply: boolean } {
  const meta = event.sim;
  if (!meta) return { apply: true };
  received += 1;
  if (event.type === 'snapshot') {
    appliedSeq = meta.seq;
    return { apply: true };
  }
  if (meta.seq <= appliedSeq) {
    duplicatesIgnored += 1;
    return { apply: false };
  }
  if (meta.seq > appliedSeq + 1) {
    gapsDetected += 1;
    if (now - lastResyncRequestAt >= RESYNC_THROTTLE_MS) {
      lastResyncRequestAt = now;
      resyncsRequested += 1;
      resyncRequester?.();
    }
    return { apply: false };
  }
  appliedSeq = meta.seq;
  return { apply: true };
}

function pushSample(samples: number[], value: number): void {
  samples.push(value);
  if (samples.length > MAX_SAMPLES) samples.splice(0, samples.length - MAX_SAMPLES);
}

const round = (value: number): number => Math.round(value * 100) / 100;

function summarize(samples: number[]): LagSummary {
  if (samples.length === 0) return { samples: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const pick = (pct: number): number => {
    const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
    return round(sorted[index]);
  };
  return {
    samples: sorted.length,
    p50Ms: pick(50),
    p95Ms: pick(95),
    p99Ms: pick(99),
    maxMs: round(sorted[sorted.length - 1]),
  };
}

/** Records an applied event; render lag is sampled on the next animation frame. */
export function recordApplied(event: GameEvent, now = Date.now()): void {
  applied += 1;
  const meta = event.sim;
  if (!meta) return;
  const applyLag = Math.max(0, now - meta.emittedAt);
  if (typeof requestAnimationFrame !== 'function') {
    pushSample(applySamples, applyLag);
    pushSample(renderSamples, applyLag);
    return;
  }
  pendingRender.push({ emittedAt: meta.emittedAt, applyLag });
  if (rafScheduled) return;
  rafScheduled = true;
  requestAnimationFrame(() => {
    rafScheduled = false;
    const frameAt = Date.now();
    const batch = pendingRender;
    pendingRender = [];
    for (const item of batch) {
      pushSample(applySamples, item.applyLag);
      pushSample(renderSamples, Math.max(0, frameAt - item.emittedAt));
    }
  });
}

export function getClientSimMetrics(): ClientSimMetrics {
  return {
    appliedSeq,
    received,
    applied,
    duplicatesIgnored,
    gapsDetected,
    resyncsRequested,
    reconnects,
    applyLag: summarize(applySamples),
    renderLag: summarize(renderSamples),
  };
}
