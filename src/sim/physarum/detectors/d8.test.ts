import { describe, expect, it } from 'vitest';
import { detectD8, firstChoices, measureD8, metricsD8 } from './d8';
import type { ChoiceRow, PhysarumMeta } from './meta';

const groups = [{ name: 'calm', lanes: [0, 2, 4, 6] }, { name: 'stressed', lanes: [1, 3, 5, 7] }];

const choice = (lane: number, step: number, best: boolean): ChoiceRow => ({
  lane, food: lane * 3 + 1, step, quality: best ? 1 : 0.8, bestQuality: 1, best, share: 0.1, evidence: 0.01, threshold: 0.01, light: lane % 2 ? 0.6 : 0,
});

function meta(choices: ChoiceRow[], step = 10000): PhysarumMeta {
  return {
    step, simSeconds: 0, aliveTotal: 0, colonies: [], food: [], history: [], merges: [], setH: [], secondsPerStep: 2,
    lanes: { side: 3, groups, intake: [] }, choices,
  };
}

const run = (m: PhysarumMeta, params: Record<string, unknown> = {}) =>
  detectD8({ tick: m.step, seed: 1, data: new ArrayBuffer(4), params, meta: m as unknown as Record<string, unknown> });

// Calm: all four decide at 1000 to 4000, three on the best patch. Stressed: decide at 100 to 400, one on the best patch.
const typical = [
  choice(0, 1000, true), choice(2, 2000, true), choice(4, 3000, true), choice(6, 4000, false),
  choice(1, 100, true), choice(3, 200, false), choice(5, 300, false), choice(7, 400, false),
];

describe('D8 speed vs accuracy', () => {
  it('firstChoices keeps the earliest choice per lane', () => {
    const f = firstChoices([choice(0, 500, false), choice(0, 300, true), choice(1, 50, true)]);
    expect(f.get(0)?.step).toBe(300);
    expect(f.size).toBe(2);
  });

  it('measures median time and accuracy per group, undecided lanes at the run end and wrong', () => {
    const m = measureD8(meta(typical));
    expect(m.calm.medianTime).toBe(2500);
    expect(m.stressed.medianTime).toBe(250);
    expect(m.timeRatio).toBeCloseTo(0.1, 9);
    expect(m.calm.accuracy).toBe(0.75);
    expect(m.stressed.accuracy).toBe(0.25);
    expect(m.accuracyGap).toBeCloseTo(0.5, 9);
    expect(metricsD8(m)).toEqual({ 'speed.timeRatio': m.timeRatio, 'speed.accuracyGap': m.accuracyGap });
    const undecided = measureD8(meta(typical.filter((c) => c.lane !== 6)));
    expect(undecided.calm.decided).toBe(3);
    expect(undecided.calm.times).toEqual([1000, 2000, 3000, 10000]);
  });

  it('passes on faster and less accurate stressed molds', () => {
    const r = run(meta(typical));
    expect(r.passed).toBe(true);
    expect(r.value).toBeCloseTo(0.1, 9);
  });

  it('fails when stress is not fast enough or not less accurate', () => {
    const slow = typical.map((c) => (c.lane % 2 ? { ...c, step: c.step * 9 } : c)); // ratio 0.9
    expect(run(meta(slow)).passed).toBe(false);
    expect(run(meta(slow), { maxTimeRatio: 0.95 }).passed).toBe(true);
    const accurate = typical.map((c) => (c.lane % 2 ? { ...c, best: true } : c));
    expect(run(meta(accurate)).passed).toBe(false);
    expect(run(meta(accurate), { requireAccuracy: false }).passed).toBe(true);
  });

  it('needs both lane groups', () => {
    const m = { ...meta(typical), lanes: { side: 3, groups: [groups[0]!], intake: [] } };
    expect(run(m).passed).toBe(false);
    expect(run({ ...meta(typical), lanes: undefined } as PhysarumMeta).passed).toBe(false);
  });
});
