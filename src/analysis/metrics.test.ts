import { describe, expect, it } from 'vitest';
import type { Graph } from './graph';
import { computeMetrics, scoreNetwork } from './metrics';
import { mstGraph, type Point } from './proximity';

/** Build a graph from points (all food unless listed in `junctions`) and straight edges. */
function g(points: [number, number][], edges: [number, number][], junctions: number[] = []): Graph {
  let f = 0;
  const nodes = points.map(([x, y], i) => ({ x, y, food: junctions.includes(i) ? -1 : f++ }));
  return {
    nodes,
    edges: edges.map(([a, b]) => {
      const pa = points[a] as [number, number];
      const pb = points[b] as [number, number];
      return { a, b, length: Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) };
    }),
  };
}

const SQUARE: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];

describe('metrics', () => {
  it('a known MST scores TL 1, MD 1, FT 0', () => {
    const pts: Point[] = [{ x: 0, y: 0 }, { x: 0.3, y: 0.1 }, { x: 0.5, y: 0.6 }, { x: 0.9, y: 0.2 }, { x: 0.1, y: 0.8 }];
    const m = scoreNetwork(mstGraph(pts), pts);
    expect(m.tl).toBeCloseTo(1, 12);
    expect(m.md).toBeCloseTo(1, 12);
    expect(m.ft).toBe(0);
    expect(m.alpha).toBe(0);
    expect(m.connected).toBe(true);
  });

  it('a tree has FT 0 (every link is a bridge between food)', () => {
    // Star: a junction in the middle and four food tips.
    const m = computeMetrics(g([[0.5, 0.5], [0, 0.5], [1, 0.5], [0.5, 0], [0.5, 1]], [[0, 1], [0, 2], [0, 3], [0, 4]], [0]));
    expect(m.ft).toBe(0);
    expect(m.links).toBe(4);
    expect(m.bridges).toBe(4);
    // The Steiner star beats the MST on length.
    expect(m.tl).toBeLessThan(1);
  });

  it('a cycle has FT 1 and the square values for TL and MD', () => {
    const m = computeMetrics(g(SQUARE, [[0, 1], [1, 2], [2, 3], [3, 0]]));
    expect(m.ft).toBe(1);
    expect(m.tl).toBeCloseTo(4 / 3, 12);
    // Network: four pairs at 1, two diagonals at 2, so 8/6. MST path: 1,2,3,1,2,1, so 10/6.
    expect(m.md).toBeCloseTo(0.8, 12);
    expect(m.alpha).toBeCloseTo(0.75, 12);
  });

  it('counts a degree-2 chain as one link', () => {
    // Square with a midpoint junction on every side.
    const pts: [number, number][] = [...SQUARE, [0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
    const m = computeMetrics(g(pts, [[0, 4], [4, 1], [1, 5], [5, 2], [2, 6], [6, 3], [3, 7], [7, 0]], [4, 5, 6, 7]));
    expect(m.links).toBe(4);
    expect(m.ft).toBe(1);
    expect(m.tl).toBeCloseTo(4 / 3, 12);
    // A path of three foods with chain nodes: two links, both bridges.
    const path = computeMetrics(g([[0, 0], [0.5, 0], [1, 0], [1.5, 0], [2, 0]], [[0, 1], [1, 2], [2, 3], [3, 4]], [1, 3]));
    expect(path.links).toBe(2);
    expect(path.ft).toBe(0);
  });

  it('a ladder is fully fault tolerant; a pendant food adds one disconnecting link', () => {
    const pts: [number, number][] = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]];
    const edges: [number, number][] = [[0, 1], [1, 2], [3, 4], [4, 5], [0, 3], [1, 4], [2, 5]];
    const m = computeMetrics(g(pts, edges));
    expect(m.links).toBe(7);
    expect(m.ft).toBe(1);
    const m2 = computeMetrics(g([...pts, [3, 0]], [...edges, [2, 6]]));
    expect(m2.links).toBe(8);
    expect(m2.bridges).toBe(1);
    expect(m2.ft).toBeCloseTo(7 / 8, 12);
  });

  it('strips dead ends that reach no food and ignores food-free components', () => {
    const base = computeMetrics(g(SQUARE, [[0, 1], [1, 2], [2, 3], [3, 0]]));
    // Dangling junction branch off corner 1, plus a separate unfed segment.
    const pts: [number, number][] = [...SQUARE, [1.5, 0], [1.8, 0.2], [5, 5], [6, 5]];
    const m = computeMetrics(g(pts, [[0, 1], [1, 2], [2, 3], [3, 0], [1, 4], [4, 5], [6, 7]], [4, 5, 6, 7]));
    expect(m.tl).toBeCloseTo(base.tl, 12);
    expect(m.ft).toBe(1);
    expect(m.links).toBe(4);
  });

  it('parallel links are not bridges', () => {
    const graph = g([[0, 0], [1, 0]], [[0, 1]]);
    graph.edges.push({ a: 0, b: 1, length: 1.4 });
    const m = computeMetrics(graph);
    expect(m.links).toBe(2);
    expect(m.ft).toBe(1);
    expect(m.md).toBeCloseTo(1, 12);
  });

  it('reports disconnection and reachable pairs', () => {
    const m = computeMetrics(g(SQUARE, [[0, 1], [2, 3]]));
    expect(m.connected).toBe(false);
    expect(m.reachablePairs).toBeCloseTo(2 / 6, 12);
    // Food 3 missing from the graph entirely.
    const pts: Point[] = SQUARE.map(([x, y]) => ({ x, y }));
    const s = scoreNetwork(g(SQUARE.slice(0, 3), [[0, 1], [1, 2]]), pts);
    expect(s.connected).toBe(false);
    expect(s.foodPresent).toBe(3);
  });

  it('scoreNetwork scores a hand-drawn graph with unlabelled nodes via snapTolerance', () => {
    const pts: Point[] = SQUARE.map(([x, y]) => ({ x, y }));
    const drawn: Graph = {
      nodes: SQUARE.map(([x, y]) => ({ x: x + 0.001, y: y - 0.001, food: -1 })),
      edges: [[0, 1], [1, 2], [2, 3], [3, 0]].map(([a, b]) => ({ a: a as number, b: b as number, length: 1 })),
    };
    expect(scoreNetwork(drawn, pts).connected).toBe(false);
    const m = scoreNetwork(drawn, pts, { snapTolerance: 0.01 });
    expect(m.connected).toBe(true);
    expect(m.ft).toBe(1);
    expect(m.tl).toBeCloseTo(4 / 3, 12);
  });
});
