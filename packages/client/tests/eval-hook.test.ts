import './_setup-localstorage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evalHookEnabled, installEvalHook } from '../src/eval-hook';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('eval diagnostics hook gating', () => {
  it('enables the hook only for explicit eval query values', () => {
    expect(evalHookEnabled('')).toBe(false);
    expect(evalHookEnabled('?theme=fantasy')).toBe(false);
    expect(evalHookEnabled('?eval=0')).toBe(false);
    expect(evalHookEnabled('?eval=1')).toBe(true);
    expect(evalHookEnabled('?eval=frozen')).toBe(true);
  });

  it('leaves a normal page without window.__aoaEval and installs it when requested', () => {
    const normal = { location: { search: '' } } as unknown as Window & typeof globalThis;
    vi.stubGlobal('window', normal);
    installEvalHook();
    expect(normal.__aoaEval).toBeUndefined();

    const evalMode = { location: { search: '?eval=1' } } as unknown as Window & typeof globalThis;
    vi.stubGlobal('window', evalMode);
    installEvalHook();
    expect(typeof evalMode.__aoaEval?.commands).toBe('function');
  });
});
