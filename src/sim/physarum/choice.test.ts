import { describe, expect, it } from 'vitest';
import { accumulateEvidence, choicePreference, commitThreshold, hashGauss, pickCommit } from './choice';

describe('food choice (level 9, D8)', () => {
  it('light lowers the commitment threshold', () => {
    expect(commitThreshold(0.1, 0, 1)).toBe(0.1);
    expect(commitThreshold(0.1, 4, 0)).toBe(0.1);
    expect(commitThreshold(0.1, 4, 0.5)).toBeCloseTo(0.1 / 3, 12);
  });

  it('evidence grows with the lead over the best rival and is floored at 0', () => {
    const e = accumulateEvidence([0, 0, 0], [0.3, 0.1, 0.2], 2);
    expect(e[0]).toBeCloseTo(0.2, 12); // (0.3 - 0.2) * 2
    expect(e[1]).toBe(0);
    expect(e[2]).toBe(0);
    const e2 = accumulateEvidence([0.05, 0, 0], [0.1, 0.2, 0.1], 0.5);
    expect(e2[0]).toBe(0); // 0.05 - 0.05
    expect(e2[1]).toBeCloseTo(0.05, 12);
  });

  it('perception noise scales with presence and sqrt(dt)', () => {
    const e = accumulateEvidence([1, 1], [0.2, 0.2], 4, 0.5, [0.1, 0], [1, 1]);
    expect(e[0]).toBeCloseTo(1 + 0.5 * 0.1 * 2, 12);
    expect(e[1]).toBe(1); // no presence, no noise
  });

  it('hashGauss is deterministic and roughly standard normal', () => {
    expect(hashGauss(1, 2, 3)).toBe(hashGauss(1, 2, 3));
    expect(hashGauss(1, 2, 3)).not.toBe(hashGauss(1, 2, 4));
    let s = 0; let s2 = 0; const n = 20000;
    for (let i = 0; i < n; i++) { const g = hashGauss(7, i, 11); s += g; s2 += g * g; }
    expect(Math.abs(s / n)).toBeLessThan(0.05);
    expect(Math.abs(s2 / n - 1)).toBeLessThan(0.08);
  });

  it('commits to the largest value at or above the threshold', () => {
    expect(pickCommit([0.1, 0.3, 0.2], 0.15)).toBe(1);
    expect(pickCommit([0.1, 0.1], 0.15)).toBe(-1);
    expect(pickCommit([0.2, 0.2], 0.2)).toBe(0);
  });

  it('tastes quality before commitment and pulls to the choice after', () => {
    expect(choicePreference(1, 0.8, 2, null, 5, 0.5)).toBeCloseTo(0.4, 12);
    expect(choicePreference(0.6, 0.8, 2, null, 5, 0.5)).toBeCloseTo(-0.4, 12);
    expect(choicePreference(0.6, 0.8, 2, 5, 5, 0.5)).toBe(0.5);
    expect(choicePreference(1, 0.8, 2, 4, 5, 0.5)).toBe(-0.5);
  });
});
