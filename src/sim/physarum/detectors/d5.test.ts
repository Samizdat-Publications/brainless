import { describe, expect, it } from 'vitest';
import { detectD5, measureD5Lane } from './d5';
import type { IntakeEntry, PhysarumMeta } from './meta';
import { foodBalance } from '../sim';

/** Cumulative intake history where lane k's ratio walks from r0[k] to r1[k] while total intake grows linearly. */
function history(r0: number[], r1: number[], end = 12000, n = 24): IntakeEntry[] {
  const out: IntakeEntry[] = [];
  for (let i = 1; i <= n; i++) {
    const f = i / n;
    out.push({
      t: Math.round(end * f),
      lanes: r0.map((a, k): [number, number] => {
        const r = a + ((r1[k] as number) - a) * f;
        const tot = 200 * f;
        return [(tot * r) / (1 + r), tot / (1 + r)];
      }),
    });
  }
  return out;
}

function meta(h: IntakeEntry[]): PhysarumMeta {
  return {
    step: 12000, simSeconds: 0, aliveTotal: 0, colonies: [], food: [], history: [], merges: [], setH: [],
    lanes: { side: 2, groups: [{ name: 'balanced', lanes: [0, 1] }, { name: 'control', lanes: [2, 3] }], intake: [] },
    intakeHistory: h,
  };
}

const run = (m: PhysarumMeta, params: Record<string, unknown> = {}) =>
  detectD5({ tick: 12000, seed: 1, data: new ArrayBuffer(4), params, meta: m as unknown as Record<string, unknown> });

describe('D5 nutrient balance', () => {
  it('passes when the balanced lanes stay within 2 plus or minus 0.3 over the last quarter', () => {
    const r = run(meta(history([1.4, 1.5, 1.4, 1.4], [2.05, 1.9, 1.3, 0.8])));
    expect(r.passed).toBe(true);
    expect(r.value).toBeCloseTo(0.1, 6);
    expect(r.detail).toContain('control: lane 2 P:C 1.30');
  });

  it('fails when a balanced lane ends outside the band or leaves it inside the window', () => {
    expect(run(meta(history([1.4, 1.5, 0, 0], [2.4, 2.0, 0, 0]))).passed).toBe(false);
    // Ends at 2.0 but was at 1.65 three quarters of the way through (inside the judged window).
    const h = history([0.6, 1.9, 0, 0], [2.0, 2.0, 0, 0]);
    expect(measureD5Lane(h, 0, 12000, 2, 0.3, 0.25, 5).lo).toBeLessThan(1.7);
    expect(run(meta(h)).passed).toBe(false);
    expect(run(meta(h), { d5Window: 0.05 }).passed).toBe(true);
  });

  it('needs enough intake and judges lane 0 without lane groups', () => {
    const tiny = history([2, 2, 2, 2], [2, 2, 2, 2]).map((e) => ({ ...e, lanes: e.lanes.map(([P, C]): [number, number] => [P / 100, C / 100]) }));
    expect(run(meta(tiny)).passed).toBe(false);
    const solo = { ...meta(history([2, 9], [2, 9])), lanes: undefined } as PhysarumMeta;
    expect(run(solo).passed).toBe(true);
  });
});

describe('foodBalance (Dussutour et al. 2010 preference)', () => {
  it('is 0 at the target, positive for the food that corrects the diet, negative for the other', () => {
    expect(foodBalance(200, 100, 6 / 7, 2, 60, 0.5)).toBeCloseTo(0, 12);
    expect(foodBalance(0, 0, 1 / 3, 2, 60, 0.5)).toBeCloseTo(0, 12); // the prior sits at the target
    // Protein-poor intake (1:1): the 6:1 food is preferred, the 1:2 food avoided.
    expect(foodBalance(100, 100, 6 / 7, 2, 60, 0.5)).toBeGreaterThan(0);
    expect(foodBalance(100, 100, 1 / 3, 2, 60, 0.5)).toBeLessThan(0);
    // Protein-rich intake (4:1): the reverse.
    expect(foodBalance(400, 100, 6 / 7, 2, 60, 0.5)).toBeLessThan(0);
    expect(foodBalance(400, 100, 1 / 3, 2, 60, 0.5)).toBeGreaterThan(0);
  });

  it('is clamped to -1..1 and 0 with no gain', () => {
    expect(foodBalance(0, 100, 1, 2, 1000, 0)).toBe(1);
    expect(foodBalance(20, 80, 0, 2, 1000, 0)).toBe(-1);
    expect(foodBalance(10, 100, 1, 2, 0, 0)).toBe(0);
  });
});
