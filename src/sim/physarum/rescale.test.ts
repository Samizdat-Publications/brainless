import { describe, expect, it } from 'vitest';
import { defaultParams } from './params.ts';
import { resampleGrid, scaleParams } from './rescale.ts';

describe('scaleParams (coarse dish for the Blob catch-up, D-023)', () => {
  const p = { ...defaultParams(), secondsPerStep: 2 };
  const q = scaleParams(p, 2);
  it('keeps agent speed in mm per sim second', () => {
    // SS cells per step, cells k times wider, steps k times longer
    expect(q.SS).toBe(p.SS);
    expect(q.secondsPerStep).toBe(4);
    expect(q.SO).toBe(p.SO / 2);
  });
  it('keeps trail decay per sim second and the steady trail', () => {
    const perSec = (d: number, sps: number) => Math.pow(1 - d, 1 / sps);
    expect(perSec(q.trailDecay, 4)).toBeCloseTo(perSec(p.trailDecay, 2), 10);
    expect(q.deposit / q.trailDecay).toBeCloseTo(p.deposit / p.trailDecay, 10);
  });
  it('keeps eating and mass per sim second for agents that stand for k^2 each', () => {
    // nutrient per sim second = agents * bites per agent per second * eatRate
    const full = 4 * (1 / 2) * p.eatRate; const coarse = 1 * (1 / 4) * q.eatRate;
    expect(coarse).toBeCloseTo(full, 12);
    expect(q.massPerNutrient * 4).toBeCloseTo(p.massPerNutrient, 10);
  });
  it('keeps the growth check interval in sim seconds and the starvation chance per check', () => {
    expect(q.growthEvery * q.secondsPerStep).toBe(p.growthEvery * p.secondsPerStep);
    expect(q.starveRate * q.growthEvery).toBeCloseTo(p.starveRate * p.growthEvery, 12);
    expect(q.frontAge * q.secondsPerStep).toBe(p.frontAge * p.secondsPerStep);
  });
});

describe('resampleGrid', () => {
  it('averages down and interpolates back up', () => {
    const src = Float32Array.from({ length: 16 }, (_, i) => i);
    const down = new Float32Array(4);
    resampleGrid(src, 4, down, 2, 'mean');
    expect(Array.from(down)).toEqual([2.5, 4.5, 10.5, 12.5]);
    const up = new Float32Array(16);
    resampleGrid(down, 2, up, 4, 'mean');
    expect(up[0]).toBeCloseTo(2.5);
    expect(up.reduce((a, b) => a + b, 0) / 16).toBeCloseTo(7.5);
  });
  it('keeps the earliest nonzero stamp in a block', () => {
    const src = new Float32Array([0, 9, 0, 0, 5, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3]);
    const down = new Float32Array(4);
    resampleGrid(src, 4, down, 2, 'min0');
    expect(Array.from(down)).toEqual([5, 0, 0, 3]);
  });
});
