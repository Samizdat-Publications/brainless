import { describe, expect, it } from 'vitest';
import { LAB_KINDS, LAB_LEVEL, labScenarioParams, type LabKind } from '../../data/levels/lab-params';
import type { PhysarumMeta } from '../../sim/physarum/detectors/meta';
import { planPlate, planPlateStrict, PLATE_H, PLATE_W } from '../../ui/results/plate';
import { judgeLab } from './labs';
import { labChart, labTiles, laneLit, laneWalls, type LabSnap } from './lab-figs';
import { buildPlate, type RunRecord } from './plates';

/** A plausible finished run of each lab scenario (groups and food from the scenario, made-up outcomes). */
function fakeMeta(kind: LabKind, scale = 1): PhysarumMeta {
  const p = labScenarioParams(kind);
  const side = Number(p.lanes);
  const groups = (p.laneGroups as { name: string; lanes: number[] }[]).map((g) => ({ name: g.name, lanes: g.lanes }));
  const lanes = groups.flatMap((g) => g.lanes);
  const steps = Number(p.labTicks);
  const s = 1 / side;
  const at = (lane: number, x: number, y: number) => ({ x: (lane % side) * s + x * s, y: Math.floor(lane / side) * s + y * s });
  const food = lanes.flatMap((l, i) => [
    { id: 2 * i, lane: l, remaining: 1, P0: 30, C0: 10, quality: 1, firstBite: groups[0]!.lanes.includes(l) ? 1500 + 300 * i : (i % 3 === 0 ? 9000 : -1), ...at(l, 0.25, 0.5) },
    { id: 2 * i + 1, lane: l, remaining: 1, P0: 10, C0: 30, quality: 0.8, firstBite: -1, ...at(l, 0.75, 0.5) },
  ]);
  const t = Array.from({ length: 60 }, (_, k) => Math.round(((k + 1) / 60) * steps));
  const ri = (l: number) => groups[0]!.lanes.includes(l);
  return {
    step: steps, simSeconds: steps * 2, aliveTotal: 1000, colonies: [], history: [], merges: [], setH: [], secondsPerStep: 2,
    food,
    lanes: { side, groups, intake: lanes.map(() => ({ P: 1, C: 1 })) },
    intakeHistory: t.map((tt, k) => ({ t: tt, lanes: Array.from({ length: side * side }, (_, l) => [k * (ri(l) ? 2 : 1) * scale, k * scale] as [number, number]) })),
    sessions: lanes.flatMap((l) => [0, 1, 2].map((d) => ({ lane: l, day: d, start: d * 6000, contact: d * 6000 + 100, bite: d * 6000 + 100 + (1500 - 400 * d) * scale, h0: [1], h: 1 }))),
    pulses: [0, 1, 2].map((k) => ({ start: 1800 * (k + 1), end: 1800 * (k + 1) + 300, lanes: groups[0]!.lanes })),
    speedHistory: Array.from({ length: 400 }, (_, k) => ({ t: Math.round((k / 400) * steps), v: Array.from({ length: side * side }, (_, l) => 1 + 0.2 * Math.sin(k / 9 + l)) })),
    choices: lanes.map((l, i) => ({ lane: l, food: 0, step: (ri(l) ? 300 : 2400) + 50 * i, quality: 1, bestQuality: 1, best: i % 2 === 0, share: 0.6, threshold: 1, light: 0 })),
  } as PhysarumMeta;
}

const snaps: LabSnap[] = [{ step: 1200, hrefs: { 0: 'data:image/png;base64,AAAA' } }, { step: 6000, hrefs: {} }];

describe('lab plate figures (E12)', () => {
  it('walls and lit lanes come from the scenario', () => {
    expect(laneWalls(labScenarioParams('memory'))).toHaveLength(3);
    const haste = labScenarioParams('haste');
    expect(laneLit(haste, 1)).toBe(true);
    expect(laneLit(haste, 0)).toBe(false);
  });

  for (const kind of LAB_KINDS) {
    it(`${kind}: Fig. 1 has four dish tiles and a chart with the run's series, and the plate lays out cleanly`, () => {
      for (const scale of [1, 40]) {
        const meta = fakeMeta(kind, scale);
        const params = labScenarioParams(kind);
        const j = judgeLab(kind, meta, params);
        const tiles = labTiles(kind, meta, params, j.lab.lanes, snaps);
        const chart = labChart(kind, meta, params, j.lab.lanes, meta.step);
        expect(tiles).toHaveLength(4);
        expect(tiles.every((t) => t.label.length > 0)).toBe(true);
        expect(chart.series.some((s) => s.yours && s.pts.length >= 1)).toBe(true);
        for (const s of chart.series) for (const [x, y] of s.pts) { expect(Number.isFinite(x)).toBe(true); expect(Number.isFinite(y)).toBe(true); }
        const level = LAB_LEVEL[kind];
        const rec: RunRecord = { levelId: level.id, simHours: 10, pass: true, metrics: j.metrics, graph: null, medal: 'gold', lab: { ...j.lab, tiles, chart }, lamp: 'the paper\'s lamp' };
        const data = buildPlate(level, rec);
        expect(data.maps[0].tiles).toHaveLength(4);
        expect(data.maps[1].chart).toBeDefined();
        const plan = planPlate(data);
        expect(plan.overlaps, `${kind} x${scale}`).toEqual([]);
        expect(() => planPlateStrict(data)).not.toThrow();
        for (const t of plan.texts) { expect(t.x, t.id).toBeGreaterThanOrEqual(0); expect(t.x + t.w, t.id).toBeLessThanOrEqual(PLATE_W); expect(t.y + t.h, t.id).toBeLessThanOrEqual(PLATE_H); }
      }
    });
  }
});
