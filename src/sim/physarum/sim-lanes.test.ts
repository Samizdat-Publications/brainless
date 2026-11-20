import { describe, expect, it } from 'vitest';
import { makeLaneLayout } from '../../core/lanes/lanes';
import { laneToField } from './sim';

describe('laneToField (painters in dish units of a lane)', () => {
  const l = makeLaneLayout(2000, 5);
  it('maps circles, capsules, polygons and feather into whole-field units', () => {
    const c = laneToField(l, 7, { channel: 'slime', shape: { circle: [0.5, 0.5, 0.5] }, value: 4, mode: 'set', feather: 0.01 });
    expect(c.shape).toEqual({ circle: [0.5, 0.3, 0.1] }); // lane 7 = column 2, row 1
    expect(c.feather).toBeCloseTo(0.002, 12);
    const k = laneToField(l, 0, { channel: 'barrier', shape: { capsule: [0.4, 0.2, 0.4, 0.8, 0.01] }, value: 0.4, mode: 'max' });
    const cap = (k.shape as { capsule: number[] }).capsule;
    [0.08, 0.04, 0.08, 0.16, 0.002].forEach((v, i) => expect(cap[i]).toBeCloseTo(v, 12));
    const p = laneToField(l, 24, { channel: 'light', shape: { polygon: [[0, 0], [1, 1]] }, value: 1, mode: 'max' });
    expect((p.shape as { polygon: number[][] }).polygon.map((q) => q.map((v) => Math.round(v * 1e9) / 1e9))).toEqual([[0.8, 0.8], [1, 1]]);
  });
  it('leaves one-lane painters alone', () => {
    const one = makeLaneLayout(1024, 1);
    const pt = { channel: 'light', shape: { circle: [0.3, 0.3, 0.1] as [number, number, number] }, value: 1, mode: 'max' as const };
    expect(laneToField(one, 0, pt)).toBe(pt);
  });
});
