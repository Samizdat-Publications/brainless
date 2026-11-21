import { describe, expect, it } from 'vitest';
import type { Graph } from '../../analysis/graph';
import { computeDyeFlow, dyeSinks, nearestNetworkNode, rasterizeFlow, splitAtDrop, tubeSpeeds } from './dye-flow';

// A T: source S at the left end, junction J in the middle, food F1 right, food F2 down.
//   S(0.2,0.5) -- J(0.5,0.5) -- F1(0.8,0.5)
//                  |
//                 F2(0.5,0.8)
function tee(): Graph {
  return {
    nodes: [
      { x: 0.2, y: 0.5, food: -1 },
      { x: 0.5, y: 0.5, food: -1 },
      { x: 0.8, y: 0.5, food: 0 },
      { x: 0.5, y: 0.8, food: 1 },
    ],
    edges: [
      { a: 1, b: 0, length: 0.3, thickness: 1 }, // drawn J to S: flow S to J is negative here
      { a: 1, b: 2, length: 0.3, thickness: 0.6 },
      { a: 1, b: 3, length: 0.3, thickness: 1 },
    ],
  };
}

describe('dye flow: flow to velocity raster', () => {
  it('normalises tube speed |q| / sqrt(D) so the fastest is 1', () => {
    const v = tubeSpeeds([2, -1, 0], [4, 1, 1]);
    expect(Array.from(v)).toEqual([1, 1, 0]);
    const w = tubeSpeeds([1, -3], [1, 1]);
    expect(w[0]).toBeCloseTo(1 / 3, 12);
    expect(w[1]).toBe(1);
  });

  it('stamps direction times speed along the tube, sign from the flow', () => {
    const g: Graph = { nodes: [{ x: 0.1, y: 0.5, food: -1 }, { x: 0.9, y: 0.5, food: -1 }], edges: [{ a: 0, b: 1, length: 0.8 }] };
    const n = 20;
    const fwd = rasterizeFlow(g, [1], [1], n, 2);
    const c = 10 * n + 10; // cell (10, 10): on the line y = 0.5 * 20 = 10 (between rows 9 and 10)
    expect(fwd.vx[c]).toBeCloseTo(1, 6);
    expect(fwd.vy[c]).toBeCloseTo(0, 6);
    const back = rasterizeFlow(g, [-0.5], [0.5], n, 2);
    expect(back.vx[c]).toBeCloseTo(-0.5, 6);
    // Falls off away from the tube and is 0 beyond the radius.
    expect(Math.abs(fwd.vx[12 * n + 10]!)).toBeLessThan(1);
    expect(fwd.vx[14 * n + 10]).toBe(0);
  });

  it('picks the nearest node and the reached foods as sinks', () => {
    const g = tee();
    expect(nearestNetworkNode(g, 0.18, 0.52)).toBe(0);
    expect(dyeSinks(g, 0, 0.2, 0.5).sort()).toEqual([2, 3]);
    // No food: the leaves farthest from the drop.
    const bare: Graph = { nodes: g.nodes.map((v) => ({ ...v, food: -1 })), edges: g.edges };
    expect(dyeSinks(bare, 0, 0.2, 0.5, 1)).toEqual([2]);
  });

  it('flows from the drop to the foods with the right signs and normalisation', () => {
    const g = tee();
    const f = computeDyeFlow(g, 0.2, 0.5, { size: 40 });
    expect(f.source).toBe(0);
    // Edge 0 is drawn J to S, so the outflow from S is negative on it; edges 1 and 2 carry it onward (positive).
    expect(f.q[0]).toBeLessThan(0);
    expect(f.q[1]).toBeGreaterThan(0);
    expect(f.q[2]).toBeGreaterThan(0);
    // Conservation at J: what comes in from S leaves to F1 and F2.
    expect(-f.q[0]! - f.q[1]! - f.q[2]!).toBeCloseTo(0, 9);
    expect(Math.max(...f.speed)).toBeCloseTo(1, 12);
    // On the S-J tube the dye moves right (+x); on J-F2 it moves down (+y).
    const at = (x: number, y: number) => Math.floor(y * 40) * 40 + Math.floor(x * 40);
    expect(f.vx[at(0.35, 0.5)]!).toBeGreaterThan(0.5);
    expect(f.vy[at(0.5, 0.65)]!).toBeGreaterThan(0.1);
    expect(Math.abs(f.vx[at(0.5, 0.65)]!)).toBeLessThan(1e-6);
  });

  it('returns an empty field when there is no network', () => {
    const f = computeDyeFlow({ nodes: [{ x: 0.5, y: 0.5, food: 0 }], edges: [] }, 0.5, 0.5, { size: 8 });
    expect(f.source).toBe(-1);
    expect(f.vx.every((v) => v === 0)).toBe(true);
  });
});

describe('dye flow: injection at the drop point', () => {
  it('splits the tube under a mid-tube drop and sends dye both ways to foods at its ends', () => {
    const g: Graph = { nodes: [{ x: 0.1, y: 0.5, food: 0 }, { x: 0.9, y: 0.5, food: 1 }], edges: [{ a: 0, b: 1, length: 0.8, thickness: 1 }] };
    const sp = splitAtDrop(g, [1], 0.3, 0.51);
    expect(sp.source).toBe(2);
    expect(sp.graph.edges).toHaveLength(2);
    expect(sp.origin).toEqual([0, 0]);
    expect(sp.graph.edges[0]!.length + sp.graph.edges[1]!.length).toBeCloseTo(0.8, 9);
    const f = computeDyeFlow(g, 0.3, 0.51, { size: 40 });
    const at = (x: number, y: number) => Math.floor(y * 40) * 40 + Math.floor(x * 40);
    // Left of the drop the dye moves left, right of it right. Each sink gets one unit of flow (the flows
    // to each food are summed), so both halves of the same tube run at full speed.
    expect(f.vx[at(0.2, 0.5)]!).toBeCloseTo(-1, 6);
    expect(f.vx[at(0.6, 0.5)]!).toBeCloseTo(1, 6);
  });

  it('snaps to a node within the snap distance', () => {
    const g: Graph = { nodes: [{ x: 0.1, y: 0.5, food: 0 }, { x: 0.9, y: 0.5, food: 1 }], edges: [{ a: 0, b: 1, length: 0.8 }] };
    expect(splitAtDrop(g, [1], 0.102, 0.5).source).toBe(0);
  });
});
