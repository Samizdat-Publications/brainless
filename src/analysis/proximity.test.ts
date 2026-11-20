import { describe, expect, it } from 'vitest';
import type { Graph } from './graph';
import { delaunayGraph, gabrielGraph, mstGraph, mstLength, rngGraph, similarity, type Point } from './proximity';
import { rng } from './test-helpers';

function edgeSet(g: Graph): Set<string> {
  return new Set(g.edges.map((e) => (e.a < e.b ? `${e.a}-${e.b}` : `${e.b}-${e.a}`)));
}

const SQUARE: Point[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

describe('proximity graphs', () => {
  it('Delaunay of a square is its four sides plus one diagonal', () => {
    const d = delaunayGraph(SQUARE);
    expect(d.edges).toHaveLength(5);
    const s = edgeSet(d);
    for (const k of ['0-1', '1-2', '2-3', '0-3']) expect(s.has(k)).toBe(true);
    expect(s.has('0-2') !== s.has('1-3')).toBe(true);
    expect(d.nodes.map((n) => n.food)).toEqual([0, 1, 2, 3]);
    const total = d.edges.reduce((sum, e) => sum + e.length, 0);
    expect(total / mstLength(SQUARE)).toBeCloseTo((4 + Math.SQRT2) / 3, 12);
  });

  it('Delaunay of a square with its centre has 8 edges', () => {
    expect(delaunayGraph([...SQUARE, { x: 0.5, y: 0.5 }]).edges).toHaveLength(8);
  });

  it('MST of collinear points, and the degenerate Delaunay falls back to the sorted chain', () => {
    const pts: Point[] = [{ x: 3, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 }];
    expect(mstLength(pts)).toBeCloseTo(3, 12);
    expect(edgeSet(mstGraph(pts))).toEqual(new Set(['1-2', '0-2']));
    expect(edgeSet(delaunayGraph(pts))).toEqual(new Set(['1-2', '0-2']));
  });

  it('Gabriel and RNG drop the long side of an obtuse triangle', () => {
    const pts: Point[] = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0.5 }];
    expect(edgeSet(delaunayGraph(pts)).has('0-1')).toBe(true);
    expect(edgeSet(gabrielGraph(pts))).toEqual(new Set(['0-2', '1-2']));
    expect(edgeSet(rngGraph(pts))).toEqual(new Set(['0-2', '1-2']));
    // An equilateral triangle keeps all three edges in both (exact ties do not block).
    const eq: Point[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: Math.sqrt(3) / 2 }];
    expect(gabrielGraph(eq).edges).toHaveLength(3);
    expect(rngGraph(eq).edges).toHaveLength(3);
  });

  it('MST is inside RNG, inside Gabriel, inside Delaunay on random points, and matches brute force', () => {
    const r = rng(7);
    const pts: Point[] = Array.from({ length: 80 }, () => ({ x: r(), y: r() }));
    const mst = edgeSet(mstGraph(pts));
    const rn = edgeSet(rngGraph(pts));
    const gb = edgeSet(gabrielGraph(pts));
    const dl = edgeSet(delaunayGraph(pts));
    for (const k of mst) expect(rn.has(k)).toBe(true);
    for (const k of rn) expect(gb.has(k)).toBe(true);
    for (const k of gb) expect(dl.has(k)).toBe(true);
    expect(mst.size).toBe(79);
    expect(rn.size).toBeLessThan(gb.size);
    expect(gb.size).toBeLessThan(dl.size);
    const d2 = (a: Point, b: Point): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
    for (const k of dl) {
      const [i, j] = k.split('-').map(Number) as [number, number];
      const a = pts[i] as Point;
      const b = pts[j] as Point;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const isGabriel = pts.every((p, q) => q === i || q === j || d2(p, m) >= d2(a, b) / 4);
      const isRng = pts.every((p, q) => q === i || q === j || Math.max(d2(p, a), d2(p, b)) >= d2(a, b));
      expect(gb.has(k)).toBe(isGabriel);
      expect(rn.has(k)).toBe(isRng);
    }
  });
});

describe('similarity', () => {
  const line = (y: number, x0 = 0, x1 = 1): Graph => ({
    nodes: [{ x: x0, y, food: -1 }, { x: x1, y, food: -1 }],
    edges: [{ a: 0, b: 1, length: x1 - x0 }],
  });

  it('identical networks overlap fully; far apart ones not at all', () => {
    expect(similarity(line(0.5), line(0.5), 0.01)).toEqual({ bNearA: 1, aNearB: 1, f1: 1 });
    const far = similarity(line(0.5), line(0.6), 0.01);
    expect(far.bNearA).toBe(0);
    expect(far.aNearB).toBe(0);
    expect(far.f1).toBe(0);
  });

  it('measures partial overlap in both directions', () => {
    // a spans x 0..1, b spans x 0.5..2 at a 0.005 offset: half of a, a third of b.
    const s = similarity(line(0.5, 0, 1), line(0.505, 0.5, 2), 0.01);
    expect(s.aNearB).toBeCloseTo(0.5, 1);
    expect(s.bNearA).toBeCloseTo(1 / 3, 1);
  });
});
