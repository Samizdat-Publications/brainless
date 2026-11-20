import { describe, it, expect } from 'vitest';
import { makeLaneLayout, laneAt, dishToCells, cellsToDish, laneDish, dishToField, laneCount } from './lanes.ts';

describe('lanes', () => {
  it('single lane covers the field', () => {
    const l = makeLaneLayout(2048);
    expect(laneCount(l)).toBe(1);
    expect(laneAt(l, 10, 2000)).toBe(0);
    expect(dishToCells(l, 0, 0.5, 0.5)).toEqual([1024, 1024]);
    expect(laneDish(l, 0).r).toBeCloseTo(2048 * 0.47);
  });
  it('4x4 lanes round-trip coordinates', () => {
    const l = makeLaneLayout(2048, 4);
    expect(laneCount(l)).toBe(16);
    const [x, y] = dishToCells(l, 6, 0.25, 0.75);
    expect(laneAt(l, x, y)).toBe(6);
    const [u, v] = cellsToDish(l, 6, x, y);
    expect(u).toBeCloseTo(0.25);
    expect(v).toBeCloseTo(0.75);
    const [fx, fy] = dishToField(l, 15, 1, 1);
    expect(fx).toBeCloseTo(1);
    expect(fy).toBeCloseTo(1);
  });
  it('rejects bad sides', () => {
    expect(() => makeLaneLayout(1024, 0)).toThrow();
    expect(() => makeLaneLayout(1024, 1.5)).toThrow();
  });
});
