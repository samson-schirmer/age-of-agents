import { describe, it, expect, beforeEach } from 'vitest';
import { useWorld } from '../src/store';
import type { HeroSnapshot, ProjectArsenal, TranscriptLine } from '@agent-citadel/shared';

function hero(sessionId: string): HeroSnapshot {
  return {
    sessionId,
    title: `Hero ${sessionId}`,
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
    autofollow: false,
    selectedSessionId: undefined,
    selectedSessionIds: [],
    selectedBuildingId: undefined,
    heroes: { 'hero-1': hero('hero-1'), 'hero-2': hero('hero-2') },
  });
});

describe('autofollow in store', () => {
  it('disabled by default', () => {
    expect(useWorld.getState().autofollow).toBe(false);
  });

  it('setAutofollow(true) enables it', () => {
    useWorld.getState().setAutofollow(true);
    expect(useWorld.getState().autofollow).toBe(true);
  });

  it('selection change to a DIFFERENT unit resets autofollow', () => {
    useWorld.getState().select('hero-1');
    useWorld.getState().setAutofollow(true);
    useWorld.getState().select('hero-2');
    expect(useWorld.getState().autofollow).toBe(false);
    expect(useWorld.getState().selectedSessionId).toBe('hero-2');
  });

  it('clicking the SAME followed unit again does NOT break autofollow', () => {
    useWorld.getState().select('hero-1');
    useWorld.getState().setAutofollow(true);
    useWorld.getState().select('hero-1');
    expect(useWorld.getState().autofollow).toBe(true);
  });

  it('closing the panel (select(undefined)) resets autofollow', () => {
    useWorld.getState().select('hero-1');
    useWorld.getState().setAutofollow(true);
    useWorld.getState().select(undefined);
    expect(useWorld.getState().autofollow).toBe(false);
  });

  it('selectBuilding resetuje autofollow', () => {
    useWorld.getState().select('hero-1');
    useWorld.getState().setAutofollow(true);
    useWorld.getState().selectBuilding('forge');
    expect(useWorld.getState().autofollow).toBe(false);
  });

  it('removing the FOLLOWED hero clears selection and autofollow', () => {
    useWorld.getState().select('hero-1');
    useWorld.getState().setAutofollow(true);
    useWorld.getState().apply({ type: 'hero-removed', sessionId: 'hero-1' });
    expect(useWorld.getState().selectedSessionId).toBeUndefined();
    expect(useWorld.getState().autofollow).toBe(false);
  });

  it('removing a DIFFERENT hero does not change selection/autofollow', () => {
    useWorld.getState().select('hero-1');
    useWorld.getState().setAutofollow(true);
    useWorld.getState().apply({ type: 'hero-removed', sessionId: 'hero-2' });
    expect(useWorld.getState().selectedSessionId).toBe('hero-1');
    expect(useWorld.getState().autofollow).toBe(true);
  });
});

function arsenal(over: Partial<ProjectArsenal>): ProjectArsenal {
  return { projectDir: 'PD', projectName: 'p', activeSessions: 1, skills: [], connectors: [], hooks: [], agents: [], refreshedAt: 1, ...over };
}

function transcript(over: Partial<TranscriptLine>): TranscriptLine {
  return { sessionId: 's1', role: 'assistant', text: 'Ready', ts: '2026-06-20T12:00:00.000Z', ...over };
}

describe('store arsenal-updated', () => {
  it('stores arsenal per projectDir', () => {
    useWorld.getState().apply({ type: 'arsenal-updated', arsenal: arsenal({ projectDir: 'PD' }) });
    expect(useWorld.getState().arsenal['PD']?.projectName).toBe('p');
  });
});

describe('store snapshot', () => {
  beforeEach(() => useWorld.setState({ arsenal: {}, transcripts: {} }));

  it('hydrates transcripts and arsenal from one snapshot', () => {
    useWorld.getState().apply({
      type: 'snapshot',
      heroes: [],
      peons: [],
      missions: [],
      transcripts: [
        transcript({ sessionId: 's1', role: 'user', text: 'Start' }),
        transcript({ sessionId: 's1', role: 'assistant', text: 'Ready' }),
      ],
      arsenals: [arsenal({ projectDir: 'PD' })],
    });

    expect(useWorld.getState().transcripts['s1']?.map((line) => line.text)).toEqual(['Start', 'Ready']);
    expect(useWorld.getState().arsenal['PD']?.projectName).toBe('p');
  });

  it('accepts legacy snapshots without arsenal data', () => {
    const legacySnapshot = {
      type: 'snapshot',
      heroes: [],
      peons: [],
      missions: [],
      transcripts: [transcript({ sessionId: 'legacy', text: 'Old snapshot' })],
    };
    useWorld.getState().apply(legacySnapshot as never);

    expect(useWorld.getState().transcripts['legacy']?.map((line) => line.text)).toEqual(['Old snapshot']);
    expect(useWorld.getState().arsenal).toEqual({});
  });
});
