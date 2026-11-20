import { describe, expect, it } from 'vitest';
import { canvas, disc, polyline } from '../../../analysis/test-helpers';
import { MAZE, type Vec2 } from '../../../data/maze';
import { mazeDeadEndMask } from '../maze-geom';
import { PROBE_D2_DEAD_ENDS, coverage, d2Options, deadEndLengthMm, detectD2, lengthOutside, measureD2, shortestPathPolyline } from './d2';

const W = 256;
const opts = d2Options({});

/** A thickness grid with the food blocks as blobs and the given routes as tubes. */
function mazeGrid(routes: Vec2[][], extra: Vec2[][] = []): Float32Array {
  const c = canvas(W);
  for (const b of MAZE.foodBlocks) disc(c, b.center[0], b.center[1], 0.03, 0.8);
  polyline(c, MAZE.leads.in.path.concat([]), 1.2, 0.6);
  polyline(c, [MAZE.foodNodes[0]!, MAZE.leads.in.path[0]!], 1.2, 0.6);
  polyline(c, MAZE.leads.out.path, 1.2, 0.6);
  polyline(c, [MAZE.leads.out.path[1]!, MAZE.foodNodes[1]!], 1.2, 0.6);
  for (const r of routes) polyline(c, r, 1.2, 0.6);
  for (const r of extra) polyline(c, r, 1.2, 0.6);
  return c.grid;
}

const A1 = MAZE.routes.alpha1.path;
const A2 = MAZE.routes.alpha2.path;
const B1 = MAZE.routes.beta1.path;
const B2 = MAZE.routes.beta2.path;

/** Tubes into the dead ends: the centre line of each dead-end region, approximated by its cells. */
function deadEndTubes(): Vec2[][] {
  const m = mazeDeadEndMask(64, opts.reachMm);
  const out: Vec2[][] = [];
  for (let y = 0; y < 64; y++) {
    let run: number[] = [];
    for (let x = 0; x <= 64; x++) {
      if (x < 64 && m.mask[y * 64 + x]) { run.push(x); continue; }
      if (run.length >= 3 && y % 3 === 0) out.push([[(run[0]! + 0.5) / 64, (y + 0.5) / 64], [(run[run.length - 1]! + 0.5) / 64, (y + 0.5) / 64]]);
      run = [];
    }
  }
  return out;
}

function input(grid: Float32Array, series: { t: number; v: number }[]) {
  return {
    tick: 6000, seed: 1, data: grid.buffer as ArrayBuffer,
    params: { events: [{ tick: 2000, action: 'layoutFood' }] },
    meta: { probes: { [PROBE_D2_DEAD_ENDS]: series } },
  };
}

describe('D2 maze solved', () => {
  it('the dead-end mask leaves the routes out and covers the pockets', () => {
    const m = mazeDeadEndMask(W, opts.reachMm);
    expect(m.fraction).toBeGreaterThan(0.15);
    expect(m.fraction).toBeLessThan(0.5);
    for (const r of [A1, A2, B1, B2]) {
      for (const [x, y] of r) expect(m.mask[Math.floor(y * W) * W + Math.floor(x * W)]).toBe(0);
    }
    // routes alone have no dead-end length; tubes into the pockets do
    expect(deadEndLengthMm(mazeGrid([A2, B1]), W, opts.threshold, opts.reachMm)).toBeLessThan(2);
    expect(deadEndLengthMm(mazeGrid([A2, B1], deadEndTubes()), W, opts.threshold, opts.reachMm)).toBeGreaterThan(50);
  });

  it('passes on the optimal route (alpha2 + beta1) with the dead ends retracted', () => {
    const g = mazeGrid([A2, B1]);
    const m = measureD2(g, opts, 120);
    expect(m.connected).toBe(true);
    expect(m.ratio).toBeGreaterThan(0.95);
    expect(m.ratio).toBeLessThan(1.05);
    expect(m.alpha2).toBeGreaterThan(0.9);
    expect(m.alpha1).toBeLessThan(0.4);
    expect(m.retracted).toBeGreaterThan(0.95);
    const r = detectD2(input(g, [{ t: 1000, v: 400 }, { t: 2000, v: 120 }, { t: 4000, v: 60 }]));
    expect(r.passed, r.detail).toBe(true);
  });

  it('passes on alpha2 + beta2 and on a network keeping both betas', () => {
    expect(detectD2(input(mazeGrid([A2, B2]), [{ t: 2000, v: 120 }])).passed).toBe(true);
    const both = measureD2(mazeGrid([A2, B1, B2]), opts, 120);
    expect(both.ratio).toBeLessThan(1.05);
  });

  it('fails on the alpha1 routes the real mold never chose', () => {
    const m = measureD2(mazeGrid([A1, B1]), opts, 120);
    expect(m.connected).toBe(true);
    expect(m.alpha1).toBeGreaterThan(0.9);
    expect(m.alpha2).toBeLessThan(0.5);
    const r = detectD2(input(mazeGrid([A1, B1]), [{ t: 2000, v: 120 }]));
    expect(r.passed).toBe(false);
  });

  it('fails while the dead ends still hold tube', () => {
    const g = mazeGrid([A2, B1], deadEndTubes());
    const now = deadEndLengthMm(g, W, opts.threshold, opts.reachMm);
    const r = detectD2(input(g, [{ t: 2000, v: now * 1.5 }]));
    expect(r.passed).toBe(false);
    expect(r.detail).toMatch(/retracted 3\d%/);
  });

  it('ignores the dead-end peak before the food went in, and needs a real peak', () => {
    const g = mazeGrid([A2, B1]);
    // a huge value at t 500 (dense inoculum pieces) is outside the window; the window peak is tiny
    const r = detectD2(input(g, [{ t: 500, v: 1000 }, { t: 2500, v: 5 }]));
    expect(r.passed).toBe(false);
    expect(r.detail).toMatch(/never filled/);
  });

  it('fails when the blocks are not joined', () => {
    const r = detectD2(input(mazeGrid([A2]), [{ t: 2000, v: 120 }]));
    expect(r.passed).toBe(false);
    expect(r.detail).toMatch(/not joined/);
  });

  it('path helpers: shortest path, clipping, coverage', () => {
    const g = {
      nodes: [{ x: 0, y: 0, food: 0 }, { x: 1, y: 0, food: -1 }, { x: 1, y: 1, food: 1 }, { x: 0, y: 1, food: -1 }],
      edges: [
        { a: 0, b: 1, length: 1, path: [[0, 0], [1, 0]] as [number, number][] },
        { a: 1, b: 2, length: 1, path: [[1, 0], [1, 1]] as [number, number][] },
        { a: 0, b: 3, length: 1.5 },
        { a: 3, b: 2, length: 1.5 },
      ],
    };
    const p = shortestPathPolyline(g, 0, 2)!;
    expect(p[0]).toEqual([0, 0]);
    expect(p[p.length - 1]).toEqual([1, 1]);
    expect(p.length).toBe(3);
    expect(lengthOutside(p, [])).toBeCloseTo(2, 6);
    expect(lengthOutside(p, [[-0.1, -0.1, 0.5, 0.1]])).toBeCloseTo(1.5, 1);
    expect(coverage([[0, 0], [1, 0]], p, 0.01)).toBe(1);
    expect(coverage([[0, 1], [1, 1]], p, 0.01)).toBeLessThan(0.1);
  });
});
