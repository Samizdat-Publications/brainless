import { describe, expect, it } from 'vitest';
import { detectD10, measureD10 } from './d10';
import type { PhysarumMeta, SporulationRow } from './meta';

const groups = [
  { name: 'trigger', lanes: [0, 1] },
  { name: 'fedLit', lanes: [2, 3, 4] },
  { name: 'starvedDark', lanes: [5, 6, 7] },
];

const spore = (lane: number, t: number, n = 5): SporulationRow => ({ t, colony: lane + 1, lane, points: Array.from({ length: n }, (_, i) => ({ x: i / 10, y: 0.5 })) });

function meta(sporulations: SporulationRow[]): PhysarumMeta {
  return {
    step: 7200, simSeconds: 0, aliveTotal: 0, colonies: [], food: [], history: [], merges: [], setH: [], secondsPerStep: 2,
    lanes: { side: 3, groups, intake: [] }, sporulations,
  };
}

const run = (m: PhysarumMeta, params: Record<string, unknown> = { d10MinControls: 6 }) =>
  detectD10({ tick: m.step, seed: 1, data: new ArrayBuffer(4), params, meta: m as unknown as Record<string, unknown> });

describe('D10 sporulation', () => {
  it('passes when every trigger lane sporulates and nothing else does', () => {
    const r = run(meta([spore(0, 3600), spore(1, 4000, 3)]));
    expect(r.passed).toBe(true);
    expect(r.value).toBe(1);
    const m = measureD10(meta([spore(0, 3600), spore(1, 4000, 3)]));
    expect(m.steps).toEqual([3600, 4000]);
    expect(m.minBodies).toBe(3);
    expect(m.controlLanes).toBe(6);
  });

  it('fails on a missing trigger, a false sporulation, too few controls or no bodies', () => {
    expect(run(meta([spore(0, 3600)])).passed).toBe(false);
    expect(run(meta([spore(0, 3600)]), { d10MinControls: 6, d10MinTriggerRate: 0.5 }).passed).toBe(true);
    const falsePos = run(meta([spore(0, 3600), spore(1, 3600), spore(6, 5000)]));
    expect(falsePos.passed).toBe(false);
    expect(falsePos.detail).toContain('sporulated: lanes 6');
    expect(run(meta([spore(0, 3600), spore(1, 3600)]), {}).passed).toBe(false); // 6 controls < 20
    expect(run(meta([spore(0, 3600), spore(1, 3600, 0)])).passed).toBe(false);
  });

  it('needs lanes and a trigger group', () => {
    expect(run({ ...meta([]), lanes: undefined } as PhysarumMeta).passed).toBe(false);
    expect(run(meta([]), { d10Trigger: 'nope' }).passed).toBe(false);
  });
});
