import { describe, expect, it } from 'vitest';
import { compileFraction } from './async-pipelines.ts';

describe('compileFraction (S10: the compile stage keeps moving)', () => {
  it('is 0 before anything compiles and 1 when all pipelines are done', () => {
    expect(compileFraction(0, 0, 0)).toBe(0);
    expect(compileFraction(41, 0, 300)).toBe(1);
  });
  it('keeps rising while one slow pipeline is pending, without reaching the end', () => {
    const at = [0, 1000, 3000, 7000, 15000].map((ms) => compileFraction(41, 1, ms));
    for (let i = 1; i < at.length; i++) expect(at[i]!).toBeGreaterThan(at[i - 1]!);
    expect(at[at.length - 1]!).toBeLessThan(1);
    // Not parked: 1 s of waiting moves it by more than a point of the stage early on.
    expect(at[1]! - at[0]!).toBeGreaterThan(0.05);
  });
  it('follows the pipelines done', () => {
    expect(compileFraction(40, 30, 0)).toBeLessThan(compileFraction(40, 10, 0));
  });
});
