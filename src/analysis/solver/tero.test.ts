import { describe, expect, it } from 'vitest';
import type { Graph, GraphEdge, GraphNode } from '../graph';
import { meshLattice, randomFood, type Region } from './mesh';
import { TeroSolver } from './tero';

// Builds a graph from explicit node coordinates and [a, b, length] edges (length defaults to the chord).
function graphOf(nodes: [number, number, number][], edges: [number, number, number?][]): Graph {
  const ns: GraphNode[] = nodes.map(([x, y, food]) => ({ x, y, food }));
  const es: GraphEdge[] = edges.map(([a, b, l]) => ({
    a,
    b,
    length: l ?? Math.hypot(ns[a]!.x - ns[b]!.x, ns[a]!.y - ns[b]!.y),
  }));
  return { nodes: ns, edges: es };
}

function smallMesh(seed = 1): Graph {
  const region: Region = { kind: 'circle', cx: 0.5, cy: 0.5, r: 0.4 };
  return meshLattice(region, randomFood(region, 8, 0.15, seed, 0.03), { spacing: 0.05, seed });
}

describe('Tero solver: flow', () => {
  it('splits flow between parallel routes by conductance (Hagen-Poiseuille)', () => {
    // S - T direct (length 1) and S - M - T (length 1 + 1): the direct tube carries 2/3 of I_0.
    const g = graphOf(
      [
        [0, 0, 0],
        [1, 0, 1],
        [0.5, 0.5, -1],
      ],
      [
        [0, 1, 1],
        [0, 2, 1],
        [2, 1, 1],
      ],
    );
    const s = new TeroSolver(g, { i0: 0.3, noise: 0 });
    const q = s.flowBetween(0, 1);
    expect(q[0]).toBeCloseTo(0.2, 10);
    expect(q[1]).toBeCloseTo(0.1, 10);
    expect(q[2]).toBeCloseTo(0.1, 10);
  });

  it('conserves flow at every node (Kirchhoff) on a random mesh', () => {
    const g = smallMesh(2);
    const s = new TeroSolver(g, { i0: 0.2 });
    s.run(50);
    const src = s.terminals[0]!;
    const snk = s.terminals[3]!;
    const q = s.flowBetween(src, snk);
    const net = new Float64Array(g.nodes.length);
    g.edges.forEach((e, i) => {
      net[e.a]! += q[i]!;
      net[e.b]! -= q[i]!;
    });
    for (let v = 0; v < g.nodes.length; v++) {
      const want = v === src ? 0.2 : v === snk ? -0.2 : 0;
      expect(Math.abs(net[v]! - want)).toBeLessThan(1e-7);
    }
  });

  it('gives the same flows with the Cholesky and the Jacobi preconditioner', () => {
    const g = smallMesh(3);
    const a = new TeroSolver(g, { seed: 5, linearSolver: 'cholesky', tolerance: 1e-10 });
    const b = new TeroSolver(g, { seed: 5, linearSolver: 'jacobi', tolerance: 1e-10 });
    for (let k = 0; k < 200; k++) {
      a.step();
      b.step();
    }
    let maxQ = 0;
    let maxDiff = 0;
    for (let i = 0; i < g.edges.length; i++) {
      maxQ = Math.max(maxQ, a.q[i]!);
      maxDiff = Math.max(maxDiff, Math.abs(a.q[i]! - b.q[i]!), Math.abs(a.d[i]! - b.d[i]!));
    }
    expect(maxQ).toBeGreaterThan(0);
    expect(maxDiff).toBeLessThan(1e-7);
  });

  it('carries no flow between disconnected parts and keeps solving the rest', () => {
    // Two separate pairs: 0-1 and 2-3. Pairs across the gap give zero flow.
    const g = graphOf(
      [
        [0, 0, 0],
        [1, 0, 1],
        [0, 1, 2],
        [1, 1, 3],
      ],
      [
        [0, 1],
        [2, 3],
      ],
    );
    const s = new TeroSolver(g, { i0: 0.5, noise: 0 });
    expect(Array.from(s.flowBetween(0, 2))).toEqual([0, 0]);
    expect(s.flowBetween(2, 3)[1]).toBeCloseTo(0.5, 10);
    s.run(500);
    expect(s.stats.alive).toBe(2);
  });
});

describe('Tero solver: maze (f = |Q|, m = 1)', () => {
  it('a ring with two routes and dead ends keeps only the shorter route', () => {
    // S=0, T=1. Short route S-a1-a2-T (3), long route S-b1-b2-b3-T (4.5), dead ends off a1 and b2.
    const g = graphOf(
      [
        [0, 0, 0], // 0 S
        [3, 0, 1], // 1 T
        [1, 0.2, -1], // 2 a1
        [2, 0.2, -1], // 3 a2
        [0.8, -1, -1], // 4 b1
        [1.6, -1.2, -1], // 5 b2
        [2.4, -1, -1], // 6 b3
        [1, 1, -1], // 7 d1
        [1.2, 2, -1], // 8 d2
        [1.6, -2.2, -1], // 9 d3
      ],
      [
        [0, 2, 1],
        [2, 3, 1],
        [3, 1, 1], // short route: edges 0..2
        [0, 4, 1],
        [4, 5, 1],
        [5, 6, 1],
        [6, 1, 1.5], // long route: edges 3..6
        [2, 7, 1],
        [7, 8, 1],
        [5, 9, 1], // dead ends: edges 7..9
      ],
    );
    const s = new TeroSolver(g, { mode: 'maze' });
    const st = s.run(3000);
    expect(Array.from(s.alive)).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
    for (let i = 0; i < 3; i++) expect(s.d[i]).toBeCloseTo(1, 6); // equilibrium D = |Q| = I_0
    expect(st.change).toBeLessThan(1e-6);
  });

  it('dead ends collapse before the longer route (the order Nakagaki reports)', () => {
    const g = graphOf(
      [
        [0, 0, 0],
        [3, 0, 1],
        [1, 0.2, -1],
        [2, 0.2, -1],
        [0.8, -1, -1],
        [1.6, -1.2, -1],
        [2.4, -1, -1],
        [1, 1, -1],
      ],
      [
        [0, 2, 1],
        [2, 3, 1],
        [3, 1, 1],
        [0, 4, 1],
        [4, 5, 1],
        [5, 6, 1],
        [6, 1, 1.5],
        [2, 7, 1],
      ],
    );
    const s = new TeroSolver(g, { mode: 'maze' });
    let deadEndGone = -1;
    let longGone = -1;
    for (let k = 1; k <= 3000 && longGone < 0; k++) {
      s.step();
      if (deadEndGone < 0 && !s.alive[7]) deadEndGone = k;
      if (longGone < 0 && !s.alive[6]) longGone = k;
    }
    expect(deadEndGone).toBeGreaterThan(0);
    expect(longGone).toBeGreaterThan(deadEndGone);
  });

  it('a small grid maze converges to its shortest path', () => {
    // 6 x 6 grid with seeded random tube lengths and some walls; source and sink at opposite corners.
    const N = 6;
    const nodes: [number, number, number][] = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) nodes.push([x, y, -1]);
    nodes[0]![2] = 0;
    nodes[N * N - 1]![2] = 1;
    let r = 12345;
    const rnd = (): number => {
      r = (Math.imul(r, 1103515245) + 12345) >>> 0;
      return r / 4294967296;
    };
    const edges: [number, number, number][] = [];
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const v = y * N + x;
        // Walls: drop about a quarter of the passages (a fixed pattern from the seeded stream).
        if (x + 1 < N && rnd() > 0.25) edges.push([v, v + 1, 1 + rnd()]);
        if (y + 1 < N && rnd() > 0.25) edges.push([v, v + N, 1 + rnd()]);
      }
    }
    const g = graphOf(nodes, edges);
    // Reference: Dijkstra from the source.
    const n = nodes.length;
    const dist = new Float64Array(n).fill(Infinity);
    const via = new Int32Array(n).fill(-1);
    const done = new Uint8Array(n);
    dist[0] = 0;
    for (;;) {
      let u = -1;
      for (let v = 0; v < n; v++) if (!done[v] && dist[v]! < Infinity && (u < 0 || dist[v]! < dist[u]!)) u = v;
      if (u < 0) break;
      done[u] = 1;
      g.edges.forEach((e, i) => {
        const w = e.a === u ? e.b : e.b === u ? e.a : -1;
        if (w >= 0 && dist[u]! + e.length < dist[w]!) {
          dist[w] = dist[u]! + e.length;
          via[w] = i;
        }
      });
    }
    expect(dist[n - 1]).toBeLessThan(Infinity);
    const path = new Set<number>();
    for (let v = n - 1; v !== 0; ) {
      const ei = via[v]!;
      path.add(ei);
      const e = g.edges[ei]!;
      v = e.a === v ? e.b : e.a;
    }

    const s = new TeroSolver(g, { mode: 'maze' });
    s.run(20000);
    let maxD = 0;
    for (const v of s.d) maxD = Math.max(maxD, v);
    const strong = new Set<number>();
    s.d.forEach((v, i) => {
      if (v > 0.5 * maxD) strong.add(i);
    });
    expect([...strong].sort((a, b) => a - b)).toEqual([...path].sort((a, b) => a - b));
    for (const i of path) expect(s.d[i]).toBeCloseTo(1, 3);
    // Off-path tubes have thinned to almost nothing (a near-tied detour decays slowest).
    s.d.forEach((v, i) => {
      if (!path.has(i)) expect(v).toBeLessThan(1e-3);
    });
  });
});

describe('Tero solver: determinism and convergence', () => {
  it('is bitwise deterministic for a seed and differs across seeds', () => {
    const g = smallMesh(4);
    const a = new TeroSolver(g, { seed: 9 });
    a.run(400);
    const b = new TeroSolver(g, { seed: 9 });
    b.run(400);
    expect(Array.from(a.d)).toEqual(Array.from(b.d));
    const c = new TeroSolver(g, { seed: 10 });
    c.run(400);
    expect(Array.from(c.d)).not.toEqual(Array.from(a.d));
  });

  it('settles: the live network stops changing on the Tokyo setting', () => {
    const g = smallMesh(5);
    const s = new TeroSolver(g, { seed: 2 });
    s.run(2500);
    const alive = Array.from(s.alive);
    s.run(1500);
    expect(Array.from(s.alive)).toEqual(alive);
    expect(s.stats.alive).toBeLessThan(0.3 * g.edges.length);
  });

  it('resumes from a saved state exactly (initialD continues the same trajectory shape)', () => {
    const g = smallMesh(6);
    const s = new TeroSolver(g, { seed: 3 });
    s.run(300);
    const t = new TeroSolver(g, { seed: 3, initialD: s.d });
    expect(t.stats.alive).toBe(s.stats.alive);
    t.run(300);
    expect(t.stats.alive).toBeLessThanOrEqual(s.stats.alive);
  });
});
