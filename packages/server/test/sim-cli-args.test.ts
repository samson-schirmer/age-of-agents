import { describe, expect, it } from 'vitest';
import { parseArgs, simConfigFromCli } from '../src/cli-args.js';

describe('simulator CLI flags', () => {
  it('parses simulator options in both space and equals forms', () => {
    const opts = parseArgs([
      '--demo',
      '--agents=5',
      '--seed',
      '7',
      '--scenario',
      'visual',
      '--loop-ms=60000',
      '--pause-at',
      '4000',
      '--faults',
      'duplicateEvery=3,reorderEvery=5',
    ]);
    expect(opts.demo).toBe(true);
    expect(opts.sim).toEqual({
      agents: 5,
      seed: 7,
      scenario: 'visual',
      loopMs: 60000,
      pauseAtMs: 4000,
    });
    expect(opts.faultsSpec).toBe('duplicateEvery=3,reorderEvery=5');
    expect(simConfigFromCli(opts)).toEqual(opts.sim);
    expect(parseArgs([]).sim).toBeUndefined();
    expect(simConfigFromCli(parseArgs(['--demo']))).toBeUndefined();
  });

  it('rejects malformed simulator option values', () => {
    expect(() => parseArgs(['--agents', 'five'])).toThrow(/Invalid --agents/);
    expect(() => parseArgs(['--seed=1.5'])).toThrow(/Invalid --seed/);
    expect(() => parseArgs(['--scenario', 'chaos'])).toThrow(/Invalid --scenario/);
    expect(() => parseArgs(['--pause-at'])).toThrow(/Invalid --pause-at/);
    expect(() => parseArgs(['--unknown'])).toThrow(/Unknown option/);
  });

  it('returns only a fault spec as an empty sim override for the server defaults', () => {
    const opts = parseArgs(['--faults', 'duplicateEvery=4']);
    expect(simConfigFromCli(opts)).toEqual({});
    expect(opts.faultsSpec).toBe('duplicateEvery=4');
  });
});
