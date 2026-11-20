import { describe, expect, it } from 'vitest';
import { blendH, detectD11 } from './d11';
import type { PhysarumMeta } from './meta';

const params = {
  events: [
    { tick: 1000, action: 'cut', capsule: [0.5, 0, 0.5, 1, 0.02] },
    { tick: 1000, action: 'setH', line: [0.5, 0, 0.5, 1], hLeft: 0.2, hRight: 0.8 },
  ],
};

function base(): PhysarumMeta {
  return {
    step: 5000, simSeconds: 0, aliveTotal: 0, colonies: [], food: [],
    history: [
      { t: 900, s: 0, a: 1000, n: 1 },
      { t: 1100, s: 0, a: 900, n: 2 },
      { t: 3000, s: 0, a: 1500, n: 2 },
      { t: 3100, s: 0, a: 1600, n: 1 },
    ],
    setH: [{ t: 1100, hLeft: 0.2, hRight: 0.8, assigned: [{ id: 1, h: 0.2, side: 'left' }, { id: 2, h: 0.8, side: 'right' }] }],
    merges: [{
      t: 3100,
      child: { id: 1, h: (600 * 0.2 + 400 * 0.8) / 1000, alive: 1000 },
      parents: [{ id: 1, h: 0.2, alive: 600 }, { id: 2, h: 0.8, alive: 400 }],
    }],
  };
}
const run = (m: PhysarumMeta) => detectD11({ tick: 5000, seed: 1, data: new ArrayBuffer(4), params, meta: m as unknown as Record<string, unknown> });

describe('D11 split and fuse', () => {
  it('blendH is the alive-weighted mean', () => {
    expect(blendH([{ h: 0.2, alive: 600 }, { h: 0.8, alive: 400 }])).toBeCloseTo(0.44, 12);
    expect(blendH([{ h: 0.2, alive: 0 }, { h: 0.8, alive: 0 }])).toBeCloseTo(0.5, 12);
  });

  it('passes on split, blended merge and a single colony', () => {
    const r = run(base());
    expect(r.passed).toBe(true);
    expect(r.value).toBeLessThan(1e-9);
  });

  it('fails when the merged h is off by more than 5%', () => {
    const m = base();
    const merge = m.merges[0];
    if (!merge) throw new Error('fixture');
    merge.child.h = 0.44 * 1.06;
    expect(run(m).passed).toBe(false);
    merge.child.h = 0.44 * 1.04;
    expect(run(m).passed).toBe(true);
  });

  it('fails without 2 colonies after the cut', () => {
    const m = base();
    m.history = m.history.map((e) => ({ ...e, n: 1 }));
    expect(run(m).detail).toContain('exactly 2');
  });

  it('ignores merges among one half (same side h)', () => {
    const m = base();
    m.merges = [{ t: 2000, child: { id: 2, h: 0.8, alive: 500 }, parents: [{ id: 2, h: 0.8, alive: 450 }, { id: 5, h: 0.8, alive: 50 }] }];
    expect(run(m).detail).toContain('never merged');
  });

  it('fails when it never gets back to one colony', () => {
    const m = base();
    m.history = m.history.filter((e) => e.n !== 1 || e.t < 1000);
    expect(run(m).detail).toContain('never down to 1');
  });
});
