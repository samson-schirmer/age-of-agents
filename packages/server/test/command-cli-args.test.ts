import { describe, expect, it } from 'vitest';
import type { TaskSnapshot } from '@agent-citadel/shared';
import { commandConfigFromCli, parseArgs } from '../src/cli-args.js';

describe('demo command CLI flags', () => {
  it('parses command timing and fail-first demo fault in both flag forms', () => {
    const spaced = parseArgs(['--demo', '--command-ms', '750', '--fail-first-task']);
    expect(spaced.commandRunMs).toBe(750);
    expect(spaced.failFirstTask).toBe(true);
    const equals = parseArgs(['--command-ms=1200']);
    expect(equals.commandRunMs).toBe(1200);
    expect(equals.failFirstTask).toBeUndefined();
    expect(commandConfigFromCli(parseArgs(['--demo']))).toBeUndefined();
  });

  it('rejects malformed command timing values', () => {
    expect(() => parseArgs(['--command-ms', '0'])).toThrow(/Invalid --command-ms/);
    expect(() => parseArgs(['--command-ms=fast'])).toThrow(/Invalid --command-ms/);
    expect(() => parseArgs(['--command-ms'])).toThrow(/Invalid --command-ms/);
  });

  it('requires --demo for command timing and fault flags', () => {
    expect(() => commandConfigFromCli(parseArgs(['--command-ms=1200']))).toThrow(/require --demo/);
    expect(() => commandConfigFromCli(parseArgs(['--fail-first-task']))).toThrow(/require --demo/);
  });

  it('fail-first fault fails attempt one and succeeds on retry', () => {
    const config = commandConfigFromCli(parseArgs(['--demo', '--fail-first-task']));
    expect(config?.runMs).toBeUndefined();
    const attempt = (n: number): TaskSnapshot => ({ attempt: n } as TaskSnapshot);
    expect(config!.outcome!(attempt(1), 'run-1' as never)).toBe('failure');
    expect(config!.outcome!(attempt(2), 'run-2' as never)).toBe('success');
  });
});
