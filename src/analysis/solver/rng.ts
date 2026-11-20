// Small seeded PRNG for the solver and mesh generator (mulberry32). Deterministic across platforms:
// only 32-bit integer math, so the same seed gives the same stream in Node and every browser.

export type Rng = () => number;

/** Returns a function that yields uniform numbers in [0, 1). */
export function mulberry32(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
