import { describe, expect, it } from 'vitest';
import { canvas, segment } from '../../analysis/test-helpers';
import { fruitingPoints, sporeClock, spreadPick } from './sporulation';

describe('sporulation (D10)', () => {
  it('the light clock runs only while starved and lit, and runs back down otherwise', () => {
    expect(sporeClock(0, true, true, 0.5)).toBe(0.5);
    expect(sporeClock(1, false, true, 0.25)).toBe(0.75);
    expect(sporeClock(1, true, false, 0.25)).toBe(0.75);
    expect(sporeClock(0.1, false, false, 0.5)).toBe(0);
  });

  it('spreadPick keeps at most max points, well spread', () => {
    const pts = [{ x: 0, y: 0 }, { x: 0.01, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 0 }];
    const s = spreadPick(pts, 3);
    expect(s).toHaveLength(3);
    expect(s).toContainEqual({ x: 1, y: 0 });
    expect(s).toContainEqual({ x: 0.5, y: 0 });
    expect(spreadPick(pts, 10)).toHaveLength(4);
  });

  it('puts fruiting bodies at network junctions inside the mask', () => {
    // A plus sign and a T in the left half; a separate bar in the right half (masked out).
    const c = canvas(128);
    const seg = (x0: number, y0: number, x1: number, y1: number): void => segment(c, x0 / 128, y0 / 128, x1 / 128, y1 / 128, 1.5);
    seg(10, 40, 60, 40);
    seg(35, 15, 35, 65);
    seg(15, 95, 55, 95);
    seg(35, 95, 35, 120);
    seg(80, 20, 120, 100);
    const pts = fruitingPoints(c.grid, 128, (x) => x < 64, 10, { min: 2 });
    expect(pts.length).toBeGreaterThanOrEqual(2);
    for (const p of pts) expect(p.x).toBeLessThan(0.5);
    const near = (x: number, y: number): boolean => pts.some((p) => Math.hypot(p.x - x / 128, p.y - y / 128) < 0.05);
    expect(near(35, 40)).toBe(true);
    expect(near(35, 95)).toBe(true);
  });

  it('falls back to the thickest cells without a network and returns nothing on an empty mask', () => {
    const c = canvas(64);
    for (let y = 28; y < 36; y++) for (let x = 28; x < 36; x++) c.grid[y * 64 + x] = 0.9;
    const pts = fruitingPoints(c.grid, 64, () => true, 4, { min: 3 });
    expect(pts.length).toBeGreaterThanOrEqual(1);
    expect(pts.length).toBeLessThanOrEqual(4);
    expect(fruitingPoints(c.grid, 64, () => false, 4)).toEqual([]);
  });
});
