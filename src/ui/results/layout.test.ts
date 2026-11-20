import { describe, expect, it } from 'vitest';
import { assertNoOverlaps, findOverlaps, layoutLabels, textSize, wrapText, type Box } from './layout';
import { planPlate, planPlateStrict, PLATE_H, PLATE_W } from './plate';
import { LEVELS } from '../../data/levels/index';
import type { HighwayMap } from '../../data/maps/index';
import { buildPlate, type RunRecord } from '../../modes/experiments/plates';
import uk from '../../data/maps/uk.json';
import usa from '../../data/maps/usa.json';
import { mstGraph } from '../../analysis/proximity';
import { TOKYO } from '../../data/tokyo';

describe('label layout', () => {
  it('finds overlaps and throws on them', () => {
    const a: Box = { id: 'a', x: 0, y: 0, w: 10, h: 10 };
    expect(findOverlaps([a, { id: 'b', x: 5, y: 5, w: 10, h: 10 }])).toEqual([['a', 'b']]);
    expect(findOverlaps([a, { id: 'c', x: 10, y: 0, w: 10, h: 10 }])).toEqual([]);
    expect(() => assertNoOverlaps([a, { id: 'b', x: 9, y: 9, w: 2, h: 2 }])).toThrow(/a \/ b/);
  });

  it('places crowded labels without overlaps inside the frame', () => {
    const frame = { id: 'f', x: 0, y: 0, w: 600, h: 200 };
    const obstacles: Box[] = [{ id: 'axis', x: 0, y: 95, w: 600, h: 10 }];
    const labels = [300, 304, 309, 312, 318, 330].map((x, i) => ({ id: `l${i}`, ax: x, ay: 100, ...textSize(`label ${i} 0.85`, 13) }));
    const placed = layoutLabels(labels, obstacles, frame);
    expect(placed).toHaveLength(labels.length);
    expect(placed.every((p) => !p.forced)).toBe(true);
    expect(findOverlaps([...placed, ...obstacles])).toEqual([]);
    for (const p of placed) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + p.w).toBeLessThanOrEqual(600);
    }
  });

  it('wraps text to a width', () => {
    const lines = wrapText('one two three four five six seven eight nine ten eleven twelve', 18, 120);
    expect(lines.length).toBeGreaterThan(2);
    for (const l of lines) expect(textSize(l, 18, 'serif').w).toBeLessThanOrEqual(120 + 18 * 6);
  });
});

const run = (levelId: string, extra: Partial<RunRecord> = {}): RunRecord => ({
  levelId, simHours: 26, pass: true, medal: 'silver', graph: mstGraph(TOKYO.foodNodes.map(([x, y]) => ({ x, y }))),
  metrics: { pass: true, 'net.tl': 1.79, 'net.md': 0.85, 'net.ft': 0.95, budgetFraction: 0.4 }, ...extra,
});

/** En and em dash code points (never in plate text). */
const DASHES = [0x2013, 0x2014];

describe('results plates', () => {
  it('every level plate lays out with no overlapping text, at close and far values', () => {
    const variants: Partial<RunRecord>[] = [
      {},
      { medal: null, pass: false, metrics: { pass: false, 'net.tl': Number.NaN, 'net.md': 2, 'net.ft': 0 } },
      { medal: 'gold', metrics: { pass: true, 'net.tl': 1.8, 'net.md': 0.85, 'net.ft': 0.96, budgetFraction: 0.6 } },
    ];
    // Pending levels (5 to 9) have no results plate until their detectors land.
    for (const level of LEVELS.filter((l) => !l.pending)) {
      for (const v of variants) {
        for (const map of level.id === 'level4' ? [uk, usa] : [null]) {
          const rec = run(level.id, { oatsReached: 5, joinedHour: 2.2, reached: 30, water: 0.004, similarity: 0.62, maze: { pathMm: 41, optimalMm: 40, ratio: 1.02, retracted: 0.95, hoursAfterFood: 7.5, routes: 1, peakMm: 60 }, ...v });
          const data = buildPlate(level, rec, map as unknown as HighwayMap | null);
          const plan = planPlate(data);
          expect(plan.overlaps, `${level.id} ${JSON.stringify(v.metrics ?? {})}`).toEqual([]);
          expect(() => planPlateStrict(data)).not.toThrow();
          for (const t of plan.texts) {
            expect(t.x, t.id).toBeGreaterThanOrEqual(0);
            expect(t.x + t.w, t.id).toBeLessThanOrEqual(PLATE_W);
            expect(t.y + t.h, t.id).toBeLessThanOrEqual(PLATE_H);
            expect([...t.text].some((ch) => DASHES.includes(ch.charCodeAt(0))), t.id).toBe(false);
          }
        }
      }
    }
  });
});
