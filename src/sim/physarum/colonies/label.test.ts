import { describe, expect, it } from 'vitest';
import { labelComponents } from './label';
import { grid } from './test-helpers';

describe('labelComponents', () => {
  it('labels a single blob with correct stats', () => {
    const { occ, w, h } = grid([
      '......',
      '.###..',
      '.###..',
      '......',
    ]);
    const r = labelComponents(occ, w, h, 0.5);
    expect(r.count).toBe(1);
    const c = r.components[0];
    expect(c).toBeDefined();
    expect(c?.cells).toBe(6);
    expect(c?.cx).toBeCloseTo(2.5, 9);
    expect(c?.cy).toBeCloseTo(2.0, 9);
    expect([c?.minX, c?.minY, c?.maxX, c?.maxY]).toEqual([1, 1, 3, 2]);
    expect(r.labels[0]).toBe(0);
    expect(r.labels[1 * w + 1]).toBe(1);
  });

  it('labels two blobs in raster order', () => {
    const { occ, w, h } = grid([
      '##....',
      '##..##',
      '....##',
    ]);
    const r = labelComponents(occ, w, h, 0.5);
    expect(r.count).toBe(2);
    expect(r.labels[0]).toBe(1);
    expect(r.labels[1 * w + 4]).toBe(2);
    expect(r.components.map((c) => c.cells)).toEqual([4, 4]);
  });

  it('a ring is one component, its hole stays empty', () => {
    const { occ, w, h } = grid([
      '#####',
      '#...#',
      '#...#',
      '#####',
    ]);
    const r = labelComponents(occ, w, h, 0.5, { connectivity: 4 });
    expect(r.count).toBe(1);
    expect(r.components[0]?.cells).toBe(14);
    expect(r.labels[1 * w + 2]).toBe(0);
  });

  it('merges U shapes whose arms join late (union across rows)', () => {
    const { occ, w, h } = grid([
      '#.#.#',
      '#.#.#',
      '#####',
    ]);
    const r = labelComponents(occ, w, h, 0.5, { connectivity: 4 });
    expect(r.count).toBe(1);
    expect(r.components[0]?.cells).toBe(11);
  });

  it('diagonal touching: separate with 4-connectivity, one with 8', () => {
    const { occ, w, h } = grid([
      '#...',
      '.#..',
      '..#.',
      '...#',
    ]);
    expect(labelComponents(occ, w, h, 0.5, { connectivity: 4 }).count).toBe(4);
    expect(labelComponents(occ, w, h, 0.5, { connectivity: 8 }).count).toBe(1);
    const anti = grid([
      '...#',
      '..#.',
      '.#..',
    ]);
    expect(labelComponents(anti.occ, anti.w, anti.h, 0.5, { connectivity: 8 }).count).toBe(1);
  });

  it('drops components smaller than minCells and keeps labels compact', () => {
    const { occ, w, h } = grid([
      '#..###',
      '...###',
      '.#....',
      '....##',
    ]);
    const r = labelComponents(occ, w, h, 0.5, { minCells: 2, connectivity: 4 });
    expect(r.count).toBe(2);
    expect(r.components.map((c) => c.cells)).toEqual([6, 2]);
    expect(r.labels[0]).toBe(0);
    expect(r.labels[2 * w + 1]).toBe(0);
    expect(r.labels[3 * w + 4]).toBe(2);
  });

  it('thresholds float input strictly', () => {
    const occ = new Float32Array([0, 0.2, 0.6, 0.5]);
    const r = labelComponents(occ, 4, 1, 0.5);
    expect(r.count).toBe(1);
    expect(Array.from(r.labels)).toEqual([0, 0, 1, 0]);
  });

  it('labels 256 by 256 random blobs in under 10 ms', () => {
    const w = 256;
    const h = 256;
    const occ = new Float32Array(w * h);
    let s = 12345;
    const rnd = (): number => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let k = 0; k < 300; k++) {
      const cx = rnd() * w;
      const cy = rnd() * h;
      const rad = 2 + rnd() * 10;
      for (let y = Math.max(0, Math.floor(cy - rad)); y < Math.min(h, cy + rad); y++) {
        for (let x = Math.max(0, Math.floor(cx - rad)); x < Math.min(w, cx + rad); x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 < rad * rad) occ[y * w + x] = 1 + rnd();
        }
      }
    }
    for (let i = 0; i < w * h; i++) if (rnd() < 0.05) occ[i] = 2;
    for (let i = 0; i < 3; i++) labelComponents(occ, w, h, 0.5);
    let best = Infinity;
    let count = 0;
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      count = labelComponents(occ, w, h, 0.5, { minCells: 2 }).count;
      best = Math.min(best, performance.now() - t0);
    }
    console.log(`labelComponents 256x256: ${best.toFixed(3)} ms, ${count} components`);
    expect(count).toBeGreaterThan(10);
    expect(best).toBeLessThan(10);
  });
});
