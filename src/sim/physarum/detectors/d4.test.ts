import { describe, expect, it } from 'vitest';
import { detectD4, laneEscape, measureD4 } from './d4';
import type { FoodRow, PhysarumMeta } from './meta';

const groups = [{ name: 'fresh', lanes: [0, 2, 4, 6] }, { name: 'coated', lanes: [1, 3, 5, 7] }];

function foodFor(bites: Record<number, number>): FoodRow[] {
  return Array.from({ length: 8 }, (_, lane) => ({ id: lane + 1, x: 0, y: 0, remaining: 1, lane, firstBite: bites[lane] ?? -1 }));
}

function meta(food: FoodRow[]): PhysarumMeta {
  return {
    step: 24000, simSeconds: 0, aliveTotal: 0, colonies: [], food, history: [], merges: [], setH: [],
    lanes: { side: 3, groups, intake: [] },
  };
}

const run = (m: PhysarumMeta, params: Record<string, unknown> = {}) =>
  detectD4({ tick: 24000, seed: 1, data: new ArrayBuffer(4), params, meta: m as unknown as Record<string, unknown> });

describe('D4 external memory', () => {
  it('laneEscape takes the earliest first bite in the lane within the budget', () => {
    const food: FoodRow[] = [
      { id: 1, x: 0, y: 0, remaining: 1, lane: 2, firstBite: 900 },
      { id: 2, x: 0, y: 0, remaining: 1, lane: 2, firstBite: 400 },
      { id: 3, x: 0, y: 0, remaining: 1, lane: 3, firstBite: 100 },
    ];
    expect(laneEscape(food, 2, Infinity)).toBe(400);
    expect(laneEscape(food, 2, 300)).toBe(-1);
    expect(laneEscape(food, 0, Infinity)).toBe(-1);
  });

  it('passes when fresh escapes at least twice as often as coated', () => {
    const r = run(meta(foodFor({ 0: 3000, 2: 5000, 4: 7000, 6: 9000, 1: 1500 })));
    expect(r.passed).toBe(true);
    expect(r.value).toBeCloseTo(4, 9);
    expect(r.detail).toContain('fresh 4/4');
  });

  it('fails at a ratio under 2 and when coated escapes as often', () => {
    expect(run(meta(foodFor({ 0: 1, 2: 1, 4: 1, 1: 1, 3: 1 }))).passed).toBe(false); // 3/4 vs 2/4
    expect(run(meta(foodFor({ 0: 1, 1: 1 }))).passed).toBe(false); // 1/4 vs 1/4
  });

  it('needs the fresh rate to reach d4MinFresh even when coated never escapes', () => {
    const m = meta(foodFor({ 0: 10 }));
    expect(run(m).passed).toBe(false); // 1/4 < 0.5
    expect(run(m, { d4MinFresh: 0.25 }).passed).toBe(true);
    expect(run(m, { d4MinFresh: 0.25 }).value).toBe(99);
  });

  it('respects d4Budget and needs both groups', () => {
    const m = meta(foodFor({ 0: 100, 2: 100, 4: 30000, 1: 30000, 3: 30000 }));
    expect(measureD4(m.lanes!, m.food, 'fresh', 'coated', 24000).coated.escaped).toBe(0);
    expect(run(m, { d4Budget: 24000 }).passed).toBe(true);
    expect(run(m).passed).toBe(false); // without the budget: 3/4 vs 2/4
    const none = { ...m, lanes: { side: 3, groups: [groups[0]!], intake: [] } };
    expect(run(none).passed).toBe(false);
    expect(run({ ...m, lanes: undefined } as PhysarumMeta).passed).toBe(false);
  });
});
