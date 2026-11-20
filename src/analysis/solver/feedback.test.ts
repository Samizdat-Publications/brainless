import { describe, expect, it } from 'vitest';
import type { Graph } from '../graph';
import { rasterizeConductivity } from './feedback';

const line: Graph = {
  nodes: [
    { x: 0.25, y: 0.5, food: 0 },
    { x: 0.75, y: 0.5, food: 1 },
    { x: 0.25, y: 0.25, food: -1 },
    { x: 0.75, y: 0.25, food: -1 },
  ],
  edges: [
    { a: 0, b: 1, length: 0.5 },
    { a: 2, b: 3, length: 0.5 },
  ],
};

describe('rasterizeConductivity', () => {
  it('stamps normalised conductivity along edges into a size x size grid', () => {
    const size = 64;
    const out = rasterizeConductivity(line, [2, 1], { size, radius: 1.5 });
    expect(out.length).toBe(size * size);
    let max = 0;
    for (const v of out) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      max = Math.max(max, v);
    }
    // The strongest edge reaches 1 on its centre line (row 32 sits on y = 0.5 within half a cell).
    expect(max).toBeGreaterThan(0.95);
    const at = (x: number, y: number): number => out[y * size + x]!;
    expect(at(32, 31) + at(32, 32)).toBeGreaterThan(0.9);
    // The weaker edge (D half the max) peaks near 0.5.
    expect(Math.max(at(32, 15), at(32, 16))).toBeGreaterThan(0.4);
    expect(Math.max(at(32, 15), at(32, 16))).toBeLessThanOrEqual(0.5 + 1e-6);
    // Off the edges and past their ends it stays empty.
    expect(at(32, 45)).toBe(0);
    expect(at(5, 32)).toBe(0);
    expect(at(60, 32)).toBe(0);
  });

  it('follows the edge polyline when one is given, skips weak edges and reuses the out buffer', () => {
    const bent: Graph = {
      nodes: [
        { x: 0.1, y: 0.1, food: 0 },
        { x: 0.9, y: 0.1, food: 1 },
      ],
      edges: [
        {
          a: 0,
          b: 1,
          length: 1.6,
          path: [
            [0.1, 0.1],
            [0.5, 0.9],
            [0.9, 0.1],
          ],
        },
      ],
    };
    const size = 32;
    const buf = new Float32Array(size * size).fill(7);
    const out = rasterizeConductivity(bent, [1], { size, out: buf });
    expect(out).toBe(buf);
    // The apex of the polyline is lit; the straight chord between the endpoints is not.
    expect(Math.max(out[28 * size + 16]!, out[28 * size + 15]!)).toBeGreaterThan(0.5);
    expect(out[3 * size + 16]).toBe(0);
    const none = rasterizeConductivity(line, [1, 1e-9], { size, minRelative: 1e-3 });
    // Only the first edge is drawn.
    expect(Math.max(none[8 * size + 16]!, none[7 * size + 16]!)).toBe(0);
  });
});
