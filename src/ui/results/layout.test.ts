import { describe, expect, it } from 'vitest';
import { assertNoOverlaps, findOverlaps, layoutLabels, textSize, wrapText, type Box } from './layout';
import { planPlate, planPlateStrict, PLATE_H, PLATE_W } from './plate';
import { LEVELS } from '../../data/levels/index';
import type { HighwayMap } from '../../data/maps/index';
import { buildPlate, type RunRecord } from '../../modes/experiments/plates';
import type { LabRecord } from '../../modes/experiments/labs';
import type { LabKind } from '../../data/levels/lab-params';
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

const LAB_KIND: Record<string, LabKind> = { level5: 'memory', level6: 'diet', level7: 'ignore', level8: 'anticipate', level9: 'haste' };
const lane = mstGraph([[0.2, 0.5], [0.5, 0.2], [0.8, 0.5], [0.5, 0.8]].map(([x, y]) => ({ x: x!, y: y! })));
const nodes = [{ x: 0.22, y: 0.5 }, { x: 0.64, y: 0.5 }];
/** Lab plates at typical, extreme and unmeasured values (levels 5 to 9). */
function labVariants(kind: LabKind): Partial<RunRecord>[] {
  const lab = (values: Record<string, number>, lanes: [number, number] = [0, 1]): LabRecord => ({ kind, detail: 'detail', lanes, values, panels: [{ lane: lanes[0], graph: lane, nodes }, { lane: lanes[1], graph: null, nodes }] });
  const typical: Record<LabKind, Record<string, number>> = {
    memory: { fresh: 0.9, coated: 0.3, ratio: 3, freshN: 9, freshOf: 10, coatedN: 3, coatedOf: 10, freshHours: 21.5 },
    diet: { ratio: 2.05, control: 1.4, drift: 0.2, eaten: 40, target: 2, tol: 0.5, mixed: 1 },
    ignore: { first: 49.3, last: 23.1, fusedRatio: 1.05, drop: 0.53, fused: 24.9, days: 3, tol: 0.25 },
    anticipate: { hitRate: 0.75, bestDip: 0.32, recall: 0.2, minDip: 0.15, intervalMin: 60, controlDip: 0.02 },
    haste: { timeRatio: 0.62, calmAcc: 0.55, stressedAcc: 0.4, calmHours: 3.1, stressedHours: 1.9, maxRatio: 0.9 },
  };
  const far: Record<string, number> = Object.fromEntries(Object.keys(typical[kind]).map((k) => [k, k === 'mixed' ? 0 : 1e6]));
  const nan: Record<string, number> = Object.fromEntries(Object.keys(typical[kind]).map((k) => [k, Number.NaN]));
  return [
    { lab: lab(typical[kind]), metrics: { pass: true } },
    { medal: null, pass: false, lab: lab(far, [47, 48]), metrics: { pass: false } },
    { medal: 'gold', lab: lab(nan), metrics: { pass: true, 'anticipate.recall': true } },
    { medal: null, pass: false, metrics: { pass: false } },
  ];
}

/** En and em dash code points (never in plate text). */
const DASHES = [0x2013, 0x2014];

describe('results plates', () => {
  it('every level plate lays out with no overlapping text, at close and far values', () => {
    const variants: Partial<RunRecord>[] = [
      {},
      { medal: null, pass: false, metrics: { pass: false, 'net.tl': Number.NaN, 'net.md': 2, 'net.ft': 0 } },
      { medal: 'gold', metrics: { pass: true, 'net.tl': 1.8, 'net.md': 0.85, 'net.ft': 0.96, budgetFraction: 0.6 } },
    ];
    for (const level of LEVELS) {
      const kind = LAB_KIND[level.id];
      for (const v of kind ? labVariants(kind) : variants) {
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
