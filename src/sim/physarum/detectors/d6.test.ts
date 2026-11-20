import { describe, expect, it } from 'vitest';
import { detectD6, measureD6, metricsD6, sessionDelay } from './d6';
import type { PhysarumMeta, SessionRow } from './meta';
import { fuseH } from '../colonies/tracker';

/** Sessions of one lane: day d starts at d * 6000, contacts at +500 and bites `delays[d]` steps later (-1 = never). */
function lane(l: number, delays: number[], h0: number[][] = []): SessionRow[] {
  return delays.map((d, day) => ({ lane: l, day, start: day * 6000, contact: day * 6000 + 500, bite: d < 0 ? -1 : day * 6000 + 500 + d, h0: h0[day] ?? [1], h: 1 }));
}

function meta(sessions: SessionRow[]): PhysarumMeta {
  return {
    step: 18000, simSeconds: 36000, aliveTotal: 0, colonies: [], food: [], history: [], merges: [], setH: [], secondsPerStep: 2,
    lanes: { side: 2, groups: [{ name: 'trained', lanes: [0, 3] }, { name: 'fused', lanes: [1] }, { name: 'naive', lanes: [2] }], intake: [] },
    sessions,
  };
}

const run = (m: PhysarumMeta, params: Record<string, unknown> = {}) =>
  detectD6({ tick: 18000, seed: 1, data: new ArrayBuffer(4), params, meta: m as unknown as Record<string, unknown> });

describe('D6 habituation and transfer', () => {
  it('passes when every trained lane gets faster each day and the fused lane crosses like the trained ones', () => {
    const m = meta([...lane(0, [2000, 1200, 800]), ...lane(3, [2400, 1300, 900]), ...lane(1, [2100, 1250, 880]), ...lane(2, [-1, -1, 2500])]);
    const r = run(m);
    expect(r.passed).toBe(true);
    expect(r.value).toBeCloseTo(880 / 850, 6);
    const met = metricsD6(measureD6(m, {}));
    expect(met['habit.delayDrop']).toBeCloseTo(1 - 850 / 2200, 6);
    expect(met['habit.daysImproved']).toBe(2);
  });

  it('fails when a trained lane is not monotone, or never crosses', () => {
    expect(run(meta([...lane(0, [2000, 1200, 1250]), ...lane(3, [2400, 1300, 900]), ...lane(1, [2000, 1200, 900])])).passed).toBe(false);
    expect(run(meta([...lane(0, [-1, 1200, 800]), ...lane(3, [2400, 1300, 900]), ...lane(1, [2000, 1200, 850])])).passed).toBe(false);
  });

  it('fails when the fused lane is more than 20% off the trained lanes on the last day', () => {
    const m = meta([...lane(0, [2000, 1200, 800]), ...lane(3, [2400, 1300, 900]), ...lane(1, [2000, 1500, 1100])]);
    expect(run(m).passed).toBe(false);
    expect(run(m, { d6FusedTol: 0.35 }).passed).toBe(true);
  });

  it('delay is bite minus contact in sim seconds; no contact is NaN, contact without a bite is Infinity', () => {
    const s = { lane: 0, day: 0, start: 0, contact: 100, bite: 400, h0: [1], h: 1 };
    expect(sessionDelay(s, 2)).toBe(600);
    expect(sessionDelay({ ...s, bite: -1 }, 2)).toBe(Infinity);
    expect(Number.isNaN(sessionDelay({ ...s, contact: -1 }, 2))).toBe(true);
  });

  it('fusion leans toward the habituated parent (fuseH)', () => {
    expect(fuseH([{ h: 0.2, w: 1 }, { h: 1, w: 1 }], 0)).toBeCloseTo(0.6, 9);
    expect(fuseH([{ h: 0.2, w: 1 }, { h: 1, w: 1 }], 0.9)).toBeCloseTo(0.6 - 0.9 * 0.4, 9);
    expect(fuseH([{ h: 0.2, w: 1 }, { h: 0, w: 1 }], 1)).toBeCloseTo(0.2, 9); // unset h reads as naive (1)
  });
});
