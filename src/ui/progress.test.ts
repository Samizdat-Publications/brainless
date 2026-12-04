import { describe, expect, it } from 'vitest';
import { stepShown } from './progress.ts';

describe('drawn loading progress', () => {
  it('eases up to the real value and never runs backwards', () => {
    let s = 0;
    for (let i = 0; i < 60; i++) s = stepShown(s, 0.5, 1 / 60);
    expect(s).toBeGreaterThan(0.45);
    expect(stepShown(s, 0.4, 1 / 60)).toBeGreaterThanOrEqual(s);
  });
  it('creeps during a long step but at most 3 points ahead', () => {
    let s = 0.5;
    for (let i = 0; i < 600; i++) s = stepShown(s, 0.5, 1 / 60);
    expect(s).toBeGreaterThan(0.5);
    expect(s).toBeLessThanOrEqual(0.53 + 1e-9);
  });
  it('resets for a new load and lands on 1 when done', () => {
    expect(stepShown(0.9, 0.05, 1 / 60)).toBe(0.05);
    expect(stepShown(0.7, 1, 1 / 60)).toBe(1);
  });
});
