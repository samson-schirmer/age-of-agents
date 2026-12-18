/**
 * Deterministic 32-bit PRNG (mulberry32) with named forks. No Date/Math.random
 * so a seed reproduces the same stream on every machine and Node build.
 */
export interface Rng {
  /** Uniform value in [0, 1). */
  next(): number;
  /** Uniform integer in [min, max], both inclusive. */
  int(min: number, max: number): number;
  chance(probability: number): boolean;
  pick<T>(items: readonly T[]): T;
  /** Independent stream derived from this seed and a label. */
  fork(label: string): Rng;
}

function fnv1a(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function createRng(seed: number | string): Rng {
  const base = typeof seed === 'number' ? seed >>> 0 : fnv1a(seed);
  const make = (state: number): Rng => {
    let a = state >>> 0;
    const next = (): number => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
      next,
      int: (min, max) => min + Math.floor(next() * (max - min + 1)),
      chance: (probability) => next() < probability,
      pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
      fork: (label: string) => make((base ^ fnv1a(label)) >>> 0),
    };
  };
  return make(base);
}
