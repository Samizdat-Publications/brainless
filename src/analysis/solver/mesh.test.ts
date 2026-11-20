import { describe, expect, it } from 'vitest';
import type { Graph } from '../graph';
import { insideRegion, meshLattice, randomFood, type Region } from './mesh';
import { extractNetwork } from './network';
import { BAY_REGION, tokyoStandIn } from './standin';

function connected(g: Graph): boolean {
  const adj: number[][] = g.nodes.map(() => []);
  for (const e of g.edges) {
    adj[e.a]!.push(e.b);
    adj[e.b]!.push(e.a);
  }
  const seen = new Uint8Array(g.nodes.length);
  const st = [0];
  seen[0] = 1;
  let n = 1;
  while (st.length) {
    for (const u of adj[st.pop()!]!) {
      if (!seen[u]) {
        seen[u] = 1;
        n++;
        st.push(u);
      }
    }
  }
  return n === g.nodes.length;
}

describe('meshLattice', () => {
  it('meshes a circle with the food points as nodes, connected, at the expected density', () => {
    const region: Region = { kind: 'circle', cx: 0.5, cy: 0.5, r: 0.4 };
    const food = randomFood(region, 12, 0.1, 7, 0.02);
    const g = meshLattice(region, food, { spacing: 0.03, seed: 2 });
    // Triangular lattice: one node per s^2 sqrt(3)/2 of area.
    const expected = (Math.PI * 0.4 * 0.4) / ((0.03 * 0.03 * Math.sqrt(3)) / 2);
    expect(g.nodes.length).toBeGreaterThan(0.9 * expected);
    expect(g.nodes.length).toBeLessThan(1.1 * expected);
    expect(g.edges.length / g.nodes.length).toBeGreaterThan(2.6); // close to 3 for a triangular lattice
    expect(connected(g)).toBe(true);
    food.forEach(([x, y], i) => {
      const nodes = g.nodes.filter((v) => v.food === i);
      expect(nodes.length).toBe(1);
      expect(nodes[0]!.x).toBe(x);
      expect(nodes[0]!.y).toBe(y);
    });
    for (const e of g.edges) expect(e.length).toBeGreaterThan(0);
  });

  it('keeps nodes and edge midpoints inside a concave polygon (no chords across the bay)', () => {
    const si = tokyoStandIn({ seed: 4 });
    const g = si.graph;
    for (const v of g.nodes) expect(insideRegion(BAY_REGION, v.x, v.y)).toBe(true);
    for (const e of g.edges) {
      const a = g.nodes[e.a]!;
      const b = g.nodes[e.b]!;
      expect(insideRegion(BAY_REGION, (a.x + b.x) / 2, (a.y + b.y) / 2)).toBe(true);
    }
    expect(g.nodes.filter((v) => v.food >= 0).length).toBe(36);
    expect(connected(g)).toBe(true);
  });

  it('is deterministic for a seed', () => {
    const region: Region = { kind: 'circle', cx: 0.5, cy: 0.5, r: 0.3 };
    const a = meshLattice(region, [[0.5, 0.5]], { spacing: 0.05, seed: 9 });
    const b = meshLattice(region, [[0.5, 0.5]], { spacing: 0.05, seed: 9 });
    expect(b).toEqual(a);
  });
});

describe('extractNetwork', () => {
  it('drops weak edges, prunes food-free dead ends and collapses chains into links', () => {
    // Food 0 - x - y - food 1 chain, plus a dead-end spur x - z, plus a weak shortcut 0 - 1.
    const g: Graph = {
      nodes: [
        { x: 0, y: 0, food: 0 },
        { x: 1, y: 0, food: -1 },
        { x: 2, y: 0, food: -1 },
        { x: 3, y: 0, food: 1 },
        { x: 1, y: 1, food: -1 },
      ],
      edges: [
        { a: 0, b: 1, length: 1 },
        { a: 1, b: 2, length: 1 },
        { a: 2, b: 3, length: 1 },
        { a: 1, b: 4, length: 1 },
        { a: 0, b: 3, length: 3 },
      ],
    };
    const net = extractNetwork(g, [1, 1, 1, 1, 1e-6], { threshold: 1e-3 });
    expect(net.nodes.map((v) => v.food).sort()).toEqual([0, 1]);
    expect(net.edges.length).toBe(1);
    expect(net.edges[0]!.length).toBe(3);
    expect(net.edges[0]!.path).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ]);
  });

  it('keeps a loop hanging off a junction as two parallel links with its full length', () => {
    // Food 0 - j - food 1, and a loop j - p - q - j.
    const g: Graph = {
      nodes: [
        { x: 0, y: 0, food: 0 },
        { x: 1, y: 0, food: -1 },
        { x: 2, y: 0, food: 1 },
        { x: 1, y: 1, food: -1 },
        { x: 1.5, y: 1, food: -1 },
      ],
      edges: [
        { a: 0, b: 1, length: 1 },
        { a: 1, b: 2, length: 1 },
        { a: 1, b: 3, length: 1 },
        { a: 3, b: 4, length: 0.5 },
        { a: 4, b: 1, length: 1.2 },
      ],
    };
    const net = extractNetwork(g, [1, 1, 1, 1, 1]);
    const total = net.edges.reduce((s, e) => s + e.length, 0);
    expect(total).toBeCloseTo(4.7, 10);
    for (const e of net.edges) expect(e.a).not.toBe(e.b);
  });
});
