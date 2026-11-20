import { describe, expect, it } from 'vitest';
import { detectD9, measureD9 } from './d9';
import type { HistoryEntry, PhysarumMeta } from './meta';

function meta(history: HistoryEntry[]): PhysarumMeta {
  return { step: history.at(-1)?.t ?? 0, simSeconds: 0, aliveTotal: 0, colonies: [], food: [], history, merges: [], setH: [] };
}
const params = { events: [{ tick: 3000, action: 'water', circle: [0.5, 0.5, 0.3] }] };
const run = (h: HistoryEntry[]) => detectD9({ tick: 6000, seed: 1, data: new ArrayBuffer(4), params, meta: meta(h) as unknown as Record<string, unknown> });

const cycle: HistoryEntry[] = [
  { t: 500, s: 0, a: 10000, n: 1 },
  { t: 1500, s: 1, a: 9000, n: 1 },
  { t: 2000, s: 2, a: 4000, n: 1 },
  { t: 2800, s: 2, a: 3000, n: 1 },
  { t: 3200, s: 3, a: 3100, n: 1 },
  { t: 3800, s: 0, a: 3300, n: 1 },
  { t: 4500, s: 0, a: 4200, n: 1 },
];

describe('D9 sclerotium cycle', () => {
  it('passes on sclerotium then active regrowth of 20% after water', () => {
    const r = run(cycle);
    expect(r.passed).toBe(true);
    expect(r.value).toBeCloseTo(1.4, 6);
    expect(measureD9(cycle, 3000, 1.2).revivedAt).toBe(4500);
  });

  it('fails when regrowth stays under 20%', () => {
    const r = run(cycle.slice(0, 6));
    expect(r.passed).toBe(false);
    expect(r.detail).toContain('best regrowth');
  });

  it('fails without a sclerotium', () => {
    expect(run(cycle.filter((e) => e.s !== 2)).passed).toBe(false);
  });

  it('does not count ACTIVE before the water event', () => {
    const h: HistoryEntry[] = [{ t: 2000, s: 2, a: 1000, n: 1 }, { t: 2500, s: 0, a: 5000, n: 1 }];
    expect(run(h).passed).toBe(false);
  });

  it('fails without meta or a water event', () => {
    expect(detectD9({ tick: 0, seed: 1, data: new ArrayBuffer(4), params }).passed).toBe(false);
    expect(detectD9({ tick: 0, seed: 1, data: new ArrayBuffer(4), params: {}, meta: meta(cycle) as unknown as Record<string, unknown> }).passed).toBe(false);
  });
});
