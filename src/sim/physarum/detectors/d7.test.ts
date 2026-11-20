import { describe, expect, it } from 'vitest';
import { detectD7, dipAt, measureD7, metricsD7, pulseTrains } from './d7';
import type { PhysarumMeta, SpeedEntry } from './meta';
import { anticOnset, anticPeriods, isCorrective } from '../sim';

/** Speed every 30 steps: control lanes 1; trained lanes dip by depth[k] (Gaussian, sd 100 steps) around each time at[k]. */
function speeds(at: number[], depth: number[], end = 19000): SpeedEntry[] {
  const out: SpeedEntry[] = [];
  for (let t = 30; t <= end; t += 30) {
    let f = 1;
    at.forEach((e, k) => { f -= (depth[k] ?? 0) * Math.exp(-((t - e) ** 2) / (2 * 100 * 100)); });
    out.push({ t, v: [f, 1, 1, f] });
  }
  return out;
}

function meta(h: SpeedEntry[]): PhysarumMeta {
  return {
    step: 19000, simSeconds: 38000, aliveTotal: 0, colonies: [], food: [], history: [], merges: [], setH: [], secondsPerStep: 2,
    lanes: { side: 2, groups: [{ name: 'trained', lanes: [0, 3] }, { name: 'control', lanes: [1, 2] }], intake: [] },
    pulses: [1800, 3600, 5400, 16200].map((s) => ({ start: s, end: s + 300, lanes: [0, 3] })),
    speedHistory: h,
  };
}

const run = (m: PhysarumMeta, params: Record<string, unknown> = {}) =>
  detectD7({ tick: 19000, seed: 1, data: new ArrayBuffer(4), params, meta: m as unknown as Record<string, unknown> });

describe('D7 anticipation', () => {
  it('groups pulses into trains', () => {
    expect(pulseTrains([5400, 1800, 3600, 16200])).toEqual([[1800, 3600, 5400], [16200]]);
  });

  it('passes on a timed dip after the pulses stop, and reports recall', () => {
    const m = meta(speeds([7200, 9000, 18000], [0.3, 0.1, 0.3]));
    const r = run(m);
    expect(r.passed).toBe(true);
    const d = measureD7(m, {}, { window: 0.2, minDip: 0.15, cycles: 2, smoothSteps: 150 });
    expect(d.tau).toBe(1800);
    expect(d.expected).toEqual([7200, 9000]);
    expect(d.lanes[0]!.dips[0]).toBeGreaterThan(0.2);
    expect(Math.abs(d.control[0]!.dips[0]!)).toBeLessThan(1e-9);
    const met = metricsD7(d);
    expect(met['anticipate.hitRate']).toBeCloseTo(0.5, 9);
    expect(met['anticipate.recall']).toBe(true);
  });

  it('fails without a dip, or with a dip away from the expected time', () => {
    expect(run(meta(speeds([], []))).passed).toBe(false);
    expect(run(meta(speeds([8100], [0.4]))).passed).toBe(false);
  });

  it('dipAt compares the window minimum with the median of the rest of the cycle', () => {
    const s: [number, number][] = Array.from({ length: 61 }, (_, i) => [i * 30, i === 30 ? 0.5 : 1]);
    expect(dipAt(s, 900, 1800, 0.2)).toBeCloseTo(0.5, 9);
  });
});

describe('anticipation oscillator bank', () => {
  it('pulses an hour apart build memory in the one-hour oscillators only, and a long quiet spell keeps it', () => {
    const periods = anticPeriods(10, 180);
    const st = { tLast: -Infinity, A: new Float64Array(periods.length), M: new Float64Array(periods.length), onsets: 0 };
    for (const t of [0, 3600, 7200]) anticOnset(st, t, periods, 0.6);
    let best = 0;
    for (let j = 1; j < periods.length; j++) if ((st.M[j] ?? 0) > (st.M[best] ?? 0)) best = j;
    expect(Math.abs((periods[best] ?? 0) - 3600) / 3600).toBeLessThan(0.07);
    expect(st.M[best]).toBeGreaterThan(0.8);
    // Harmonics (half an hour) never learn.
    const half = periods.findIndex((p) => p > 1700);
    expect(st.M[half] ?? 1).toBeLessThan(0.05);
    const kept = st.M[best] ?? 0;
    anticOnset(st, 7200 + 3 * 3600, periods, 0.6); // one recall pulse three hours later
    expect(st.M[best]).toBeCloseTo(kept, 9);
    expect(st.A[best]).toBeGreaterThanOrEqual(kept);
  });
});

describe('nutrient hunger', () => {
  it('a food is corrective when it lies on the far side of the target from the intake', () => {
    // Intake 3:1 (too much protein): a 1:2 food corrects, a 6:1 food does not, nor a 2.5:1 food.
    expect(isCorrective(75, 25, 1 / 3, 2, 0.5)).toBe(true);
    expect(isCorrective(75, 25, 6 / 7, 2, 0.5)).toBe(false);
    expect(isCorrective(75, 25, 2.5 / 3.5, 2, 0.5)).toBe(false);
    // At the target nothing is corrective.
    expect(isCorrective(100, 50, 1 / 3, 2, 0.5)).toBe(false);
  });
});
