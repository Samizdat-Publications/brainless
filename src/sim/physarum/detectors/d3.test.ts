import { describe, expect, it } from 'vitest';
import type { Graph } from '../../../analysis/graph';
import { delaunayGraph, mstGraph } from '../../../analysis/proximity';
import { insideRegion, meshLattice, TeroSolver } from '../../../analysis/solver';
import { canvas, polyline, rasterGraph } from '../../../analysis/test-helpers';
import { TOKYO } from '../../../data/tokyo';
import { D3_BANDS, d3Options, detectD3, lengthOverMask, measureD3, waterMask } from './d3';

const W = 256;
const towns = TOKYO.foodNodes.map(([x, y]) => ({ x, y }));
const raster = (g: Graph): Float32Array => { const c = canvas(W); rasterGraph(c, g, 1.2); return c.grid; };
const input = (grid: Float32Array, params: Record<string, unknown> = {}) => ({ tick: 6000, seed: 1, data: grid.buffer as ArrayBuffer, params });
const wet = (x: number, y: number): boolean => TOKYO.mask.polygons.some((p) => insideRegion({ kind: 'polygon', points: p as [number, number][] }, x, y));

describe('D3 Tokyo replicated', () => {
  it('bands are the SCIENCE_NOTES draft bands', () => {
    expect(D3_BANDS.tl).toEqual([1.45, 2.05]);
    expect(D3_BANDS.md).toEqual([0.81, 0.89]);
    expect(D3_BANDS.ft).toEqual([0.78, 0.98]);
  });

  it('measures the MST at TL 1, MD 1, FT 0 and fails it (tree, and its chords cross the bay)', () => {
    const m = measureD3(raster(mstGraph(towns)), d3Options({}));
    expect(m.score.connected).toBe(true);
    expect(m.reached).toBe(36);
    expect(m.score.tl).toBeGreaterThan(0.95);
    expect(m.score.tl).toBeLessThan(1.1);
    expect(m.score.ft).toBe(0);
    expect(m.waterFraction).toBeGreaterThan(0.01);
    expect(detectD3(input(raster(mstGraph(towns)))).passed).toBe(false);
  });

  it('fails the Delaunay triangulation on cost', () => {
    const r = detectD3(input(raster(delaunayGraph(towns))));
    expect(r.passed).toBe(false);
    expect(r.value).toBeGreaterThan(3);
  });

  it('passes a Tero solver network grown on a land-only lattice (gamma 1.15, I0 0.20)', { timeout: 30000 }, () => {
    const g0 = meshLattice({ kind: 'circle', cx: 0.5, cy: 0.5, r: 0.47 }, TOKYO.foodNodes as [number, number][], { spacing: 0.02, seed: 1 });
    const edges = g0.edges.filter((e) => {
      const a = g0.nodes[e.a]!; const b = g0.nodes[e.b]!;
      return (a.food >= 0 || !wet(a.x, a.y)) && (b.food >= 0 || !wet(b.x, b.y)) && !wet((a.x + b.x) / 2, (a.y + b.y) / 2);
    });
    const g: Graph = { nodes: g0.nodes, edges };
    const s = new TeroSolver(g, { gamma: 1.15, i0: 0.2, weights: TOKYO.nodes.map((n) => n.weight), seed: 1 });
    s.run(3000);
    const grid = raster({ nodes: g.nodes, edges: g.edges.filter((_, i) => s.alive[i]) });
    const m = measureD3(grid, d3Options({}));
    expect(m.score.connected).toBe(true);
    expect(m.waterFraction).toBe(0);
    const r = detectD3(input(grid));
    expect(r.passed, r.detail).toBe(true);
    // a narrower band from the scenario params is honoured
    expect(detectD3(input(grid, { d3Tl: [1.0, 1.2] })).passed).toBe(false);
  });

  it('fails when a town is cut off', () => {
    const g = mstGraph(towns);
    const hub = towns.findIndex((_, i) => TOKYO.nodes[i]!.hub);
    // drop every MST edge touching one leaf town other than the hub
    const deg = new Array(towns.length).fill(0) as number[];
    for (const e of g.edges) { deg[e.a]!++; deg[e.b]!++; }
    const leaf = deg.findIndex((d, i) => d === 1 && i !== hub);
    const cut: Graph = { nodes: g.nodes, edges: g.edges.filter((e) => e.a !== leaf && e.b !== leaf) };
    const r = detectD3(input(raster(cut)));
    expect(r.passed).toBe(false);
    expect(r.detail).toMatch(/not every town connected/);
  });

  it('water mask: the bay is water, towns are not, and length over water is measured', () => {
    const m = waterMask(W);
    for (const n of TOKYO.nodes) expect(m[Math.floor(n.y * W) * W + Math.floor(n.x * W)], n.name).toBe(0);
    // a straight line across Tokyo Bay (Yokohama to Kisarazu) lies mostly over water
    const yok = TOKYO.nodes.find((n) => n.id === 'yokohama')!;
    const kis = TOKYO.nodes.find((n) => n.id === 'kisarazu')!;
    const g: Graph = { nodes: [{ x: yok.x, y: yok.y, food: -1 }, { x: kis.x, y: kis.y, food: -1 }], edges: [{ a: 0, b: 1, length: 1 }] };
    const r = lengthOverMask(g, m, W);
    expect(r.over / r.total).toBeGreaterThan(0.5);
    // and a grid with that tube fails the water rule even with bands opened wide
    const c = canvas(W);
    rasterGraph(c, mstGraph(towns), 1.2);
    polyline(c, [[yok.x, yok.y], [kis.x, kis.y]], 1.2);
    const det = detectD3(input(c.grid, { d3Tl: [0, 10], d3Md: [0, 10], d3Ft: [0, 1] }));
    expect(det.passed).toBe(false);
    expect(det.detail).toMatch(/water/);
  });
});
