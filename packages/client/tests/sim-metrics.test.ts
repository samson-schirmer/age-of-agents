import { beforeEach, describe, expect, it } from 'vitest';
import type { GameEvent } from '@agent-citadel/shared';
import {
  gateSimEvent,
  getClientSimMetrics,
  recordApplied,
  resetSimMetrics,
  setResyncRequester,
} from '../src/sim-metrics';
import { useWorld } from '../src/store';

const transcript = (text: string, seq: number | undefined): GameEvent => ({
  type: 'transcript-line',
  line: { sessionId: 's1', role: 'assistant', text, ts: '2026-01-01T00:00:00.000Z' },
  ...(seq === undefined ? {} : { sim: { seq, logicalTimeMs: seq * 10, emittedAt: 100 } }),
});

const snapshot = (seq: number | undefined): GameEvent => ({
  type: 'snapshot',
  heroes: [],
  peons: [],
  missions: [],
  transcripts: [],
  arsenals: [],
  ...(seq === undefined ? {} : { sim: { seq, logicalTimeMs: seq * 10, emittedAt: 100 } }),
});

describe('simulator sequencing gate', () => {
  beforeEach(() => {
    resetSimMetrics();
    setResyncRequester(undefined);
  });

  it('applies contiguous events, ignores duplicates, and asks for one resync per gap window', () => {
    const calls: number[] = [];
    setResyncRequester(() => calls.push(1));
    expect(gateSimEvent(snapshot(0)).apply).toBe(true);
    expect(gateSimEvent(transcript('a', 1)).apply).toBe(true);
    expect(gateSimEvent(transcript('a', 1)).apply).toBe(false); // duplicate
    expect(gateSimEvent(transcript('b', 3), 1000).apply).toBe(false); // gap (missing 2)
    expect(gateSimEvent(transcript('c', 4), 1050).apply).toBe(false); // gap within throttle window
    expect(gateSimEvent(transcript('d', 5), 1200).apply).toBe(false); // gap after throttle window
    expect(calls.length).toBe(2);
    // A snapshot resets the sequence window and following events apply again.
    expect(gateSimEvent(snapshot(5), 1201).apply).toBe(true);
    expect(gateSimEvent(transcript('e', 6)).apply).toBe(true);
    const metrics = getClientSimMetrics();
    expect(metrics.duplicatesIgnored).toBe(1);
    expect(metrics.gapsDetected).toBe(3);
    expect(metrics.resyncsRequested).toBe(2);
    expect(metrics.appliedSeq).toBe(6);
  });

  it('passes events without simulator metadata untouched', () => {
    gateSimEvent(snapshot(0));
    expect(gateSimEvent(transcript('plain', undefined)).apply).toBe(true);
    expect(gateSimEvent(transcript('plain2', undefined)).apply).toBe(true);
    expect(getClientSimMetrics().appliedSeq).toBe(0);
  });

  it('records apply and render latency samples and clears counters on reset', () => {
    gateSimEvent(snapshot(0), 100);
    recordApplied(snapshot(0), 100);
    gateSimEvent(transcript('a', 1), 120);
    recordApplied(transcript('a', 1), 120);
    const metrics = getClientSimMetrics();
    expect(metrics.applied).toBe(2);
    expect(metrics.applyLag.samples).toBe(2);
    expect(metrics.applyLag.maxMs).toBe(20);
    resetSimMetrics();
    const cleared = getClientSimMetrics();
    expect(cleared.applied).toBe(0);
    expect(cleared.applyLag.samples).toBe(0);
    expect(cleared.appliedSeq).toBe(1);
  });

  it('keeps the store idempotent for duplicate deliveries and drops out-of-order events', () => {
    useWorld.setState({ heroes: {}, peons: {}, missions: {}, transcripts: {}, pending: {} });
    const apply = (event: GameEvent): void => useWorld.getState().apply(event);
    apply(snapshot(0));
    const first = transcript('hello', 1);
    apply(first);
    apply(first); // duplicate delivery must not duplicate the transcript
    apply(transcript('skipped', 3)); // gap is dropped until resync
    expect(useWorld.getState().transcripts.s1?.map((line) => line.text)).toEqual(['hello']);
    // Resync snapshot (with current content) restores state and advances the sequence.
    const resync: GameEvent = {
      ...snapshot(3),
      transcripts: [{ sessionId: 's1', role: 'assistant', text: 'restored', ts: '2026-01-01T00:00:00.000Z' }],
    };
    apply(resync);
    apply(transcript('after', 4));
    expect(useWorld.getState().transcripts.s1?.map((line) => line.text)).toEqual(['restored', 'after']);
  });
});
