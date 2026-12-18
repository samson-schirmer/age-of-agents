import { describe, expect, it } from 'vitest';
import { generateTrace } from '../src/simulator/engine.js';
import type { SimTraceEvent } from '../src/simulator/types.js';

/**
 * Angielski jest językiem bazowym. Treść demo (tytuły misji, rozmowa, opisy
 * pomocników, szczegóły narzędzi) emitowana jest przez serwer niezależnie od
 * języka klienta, więc musi być po angielsku — inaczej UI miesza języki.
 *
 * Strażnik wykrywa polskie litery diakrytyczne w każdym tekście zdarzeń
 * symulatora dla wszystkich wbudowanych scenariuszy. Nie wyłapie polszczyzny
 * bez diakrytyków, dlatego pełną treść demo weryfikujemy też na żywo.
 */
const POLISH = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;

function userFacingText(event: SimTraceEvent): string[] {
  const out: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(event.payload);
  return out;
}

describe('Język bazowy = angielski: treść demo', () => {
  it('przez pełną pętlę symulatora nie emituje polskich (zlokalizowanych) napisów', () => {
    for (const scenario of ['standard', 'bursts', 'visual'] as const) {
      const trace = generateTrace({
        seed: 7,
        agents: 20,
        scenario,
        loopMs: 60_000,
        epochMs: 1_767_225_600_000,
      });
      const offenders = trace.events.flatMap(userFacingText).filter((text) => POLISH.test(text));
      expect(offenders).toEqual([]);
    }
  });
});
