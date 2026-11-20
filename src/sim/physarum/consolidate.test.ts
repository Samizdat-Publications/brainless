import { describe, expect, it } from 'vitest';
import type { Graph } from '../../analysis/graph';
import { Consolidator, erodedLit, foodBridges, litRun, rasterizeFlat, reachedFoods } from './consolidate';
import { blockedGrid, densify, distanceField, pullTaut, pushClear } from './taut';
import { mazeInoculumPoints, mazeBarrierMask } from './maze-geom';

const ring = (): Graph => ({
  // two foods joined by a short and a long route, plus a dead end and an unreached food
  nodes: [
    { x: 0.2, y: 0.5, food: 0 }, { x: 0.8, y: 0.5, food: 1 }, { x: 0.5, y: 0.45, food: -1 }, { x: 0.5, y: 0.2, food: -1 },
    { x: 0.5, y: 0.8, food: -1 }, { x: 0.9, y: 0.9, food: 2 },
  ],
  edges: [
    { a: 0, b: 2, length: 0.31, path: [[0.2, 0.5], [0.5, 0.45]] }, { a: 2, b: 1, length: 0.31, path: [[0.5, 0.45], [0.8, 0.5]] },
    { a: 0, b: 3, length: 0.42, path: [[0.2, 0.5], [0.5, 0.2]] }, { a: 3, b: 1, length: 0.42, path: [[0.5, 0.2], [0.8, 0.5]] },
    { a: 2, b: 4, length: 0.35, path: [[0.5, 0.45], [0.5, 0.8]] },
  ],
});

describe('consolidation', () => {
  it('reachedFoods returns the foods on the largest food-bearing component', () => {
    expect(reachedFoods(ring()).sort()).toEqual([0, 1]);
    expect(reachedFoods({ nodes: [{ x: 0, y: 0, food: 0 }], edges: [] })).toEqual([]);
  });

  it('maze mode keeps the short route and drops the long route and the dead end', () => {
    const c = new Consolidator({ mode: 'maze', iterations: 600, initialFloor: 1, thicknessWeight: 0, warmStart: false });
    const res = c.solve(ring(), [0, 1], 64);
    expect(res).not.toBeNull();
    const at = (g: Float32Array, x: number, y: number) => g[Math.floor(y * 64) * 64 + Math.floor(x * 64)]!;
    // guidance on the short route, none on the long route or the dead end
    expect(at(res!.guide, 0.35, 0.475)).toBeGreaterThan(0.8);
    expect(at(res!.guide, 0.35, 0.35)).toBeLessThan(0.05);
    expect(at(res!.guide, 0.5, 0.7)).toBeLessThan(0.05);
    // the verdict channel marks the losers as seen and weak (> 0, tiny), the winner strong
    expect(at(res!.keep, 0.35, 0.35)).toBeGreaterThan(0);
    expect(at(res!.keep, 0.35, 0.35)).toBeLessThan(0.05);
    expect(at(res!.keep, 0.35, 0.475)).toBeGreaterThan(0.8);
    // untouched agar stays 0 (no kill there)
    expect(at(res!.keep, 0.1, 0.9)).toBe(0);
  });

  it('foodBridges marks only live tubes whose loss cuts a food off', () => {
    // ring() plus a spoke 1-5 to food 2: the loop edges are not bridges, the dead end 2-4 holds no food
    const g = ring();
    g.edges.push({ a: 1, b: 5, length: 0.41, path: [[0.8, 0.5], [0.9, 0.9]] });
    const all = g.edges.map(() => true);
    expect(Array.from(foodBridges(g, all, [0, 1, 5]))).toEqual([0, 0, 0, 0, 0, 1]);
    // with the long route dead, the short route's two edges become bridges too
    const live = [true, true, false, false, true, true];
    expect(Array.from(foodBridges(g, live, [0, 1, 5]))).toEqual([1, 1, 0, 0, 0, 1]);
  });

  it('bridgeFloor lifts a weak spoke to a food in guidance and keep', () => {
    const g = ring();
    g.edges.push({ a: 1, b: 5, length: 0.41, path: [[0.8, 0.5], [0.9, 0.9]] });
    const at = (f: Float32Array, x: number, y: number) => f[Math.floor(y * 64) * 64 + Math.floor(x * 64)]!;
    const opts = { mode: 'tokyo' as const, iterations: 600, initialFloor: 1, thicknessWeight: 0, warmStart: false, exponent: 0.3 };
    const off = new Consolidator(opts).solve(g, [0, 1, 2], 64)!;
    const on = new Consolidator({ ...opts, bridgeFloor: 0.9 }).solve(g, [0, 1, 2], 64)!;
    expect(at(on.guide, 0.85, 0.7)).toBeGreaterThanOrEqual(0.89);
    expect(at(on.guide, 0.85, 0.7)).toBeGreaterThanOrEqual(at(off.guide, 0.85, 0.7));
    expect(at(on.keep, 0.85, 0.7)).toBeCloseTo(1, 5);
  });

  it('litRun measures the longest stretch over open (eroded) light', () => {
    const w = 32;
    const light = new Float32Array(w * w);
    for (let y = 0; y < w; y++) for (let x = 10; x < 22; x++) light[y * w + x] = 1; // a strait 12 cells wide
    const lit = erodedLit(light, w, 0.5);
    expect(lit[5 * w + 10]).toBe(0); // the shore cell is not open water
    expect(lit[5 * w + 11]).toBe(1);
    const across: [number, number][] = [[2 / w, 5.5 / w], [30 / w, 5.5 / w]];
    expect(litRun(across, lit, w)).toBeCloseTo(10, 0);
    const along: [number, number][] = [[9.5 / w, 2 / w], [9.5 / w, 30 / w]];
    expect(litRun(along, lit, w)).toBe(0);
  });

  it('needs two reached terminals', () => {
    const c = new Consolidator({ mode: 'maze' });
    expect(c.solve(ring(), [0], 64)).toBeNull();
  });

  it('rasterizeFlat stamps every edge flat across its width', () => {
    const g: Graph = { nodes: [{ x: 0.1, y: 0.5, food: 0 }, { x: 0.9, y: 0.5, food: 1 }], edges: [{ a: 0, b: 1, length: 0.8 }] };
    const out = rasterizeFlat(g, [0.25], 32, 2, 0.5);
    expect(out[16 * 32 + 16]).toBeCloseTo(1, 6); // its own max: (0.25 / 0.25)^0.5
    expect(out[17 * 32 + 16]).toBeCloseTo(1, 6); // flat, no falloff inside the radius
    expect(out[20 * 32 + 16]).toBe(0);
  });

  it('warm start carries conductivity from one consolidation to the next', () => {
    const c = new Consolidator({ mode: 'maze', iterations: 600, warmIterations: 0, warmNew: 0, memoryRadius: 1.5, initialFloor: 1, thicknessWeight: 0 });
    const first = c.solve(ring(), [0, 1], 64, undefined, null, 64)!;
    // zero warm iterations: the second solve is the memory mapped back onto the same graph
    const second = c.solve(ring(), [0, 1], 64, undefined, null, 64)!;
    const at = (g: Float32Array, x: number, y: number) => g[Math.floor(y * 64) * 64 + Math.floor(x * 64)]!;
    expect(at(second.guide, 0.35, 0.475)).toBeGreaterThan(0.8);
    expect(at(second.guide, 0.35, 0.35)).toBeLessThan(0.05);
    expect(at(first.guide, 0.35, 0.475)).toBeGreaterThan(0.8);
  });
});

describe('tube tension (taut.ts)', () => {
  it('pulls a detour straight when nothing blocks it, keeping the endpoints', () => {
    const w = 64;
    const blocked = new Uint8Array(w * w);
    const path: [number, number][] = [[0.1, 0.5], [0.3, 0.6], [0.5, 0.62], [0.7, 0.6], [0.9, 0.5]];
    const out = pullTaut(path, { blocked, w, maxDev: 0.5 });
    expect(out[0]).toEqual([0.1, 0.5]);
    expect(out[out.length - 1]).toEqual([0.9, 0.5]);
    expect(out.length).toBe(2);
  });

  it('pushClear moves a tube off a lit shore, keeping its endpoints', () => {
    const w = 32;
    const blocked = new Uint8Array(w * w);
    for (let y = 0; y < w; y++) for (let x = 20; x < w; x++) blocked[y * w + x] = 1; // lit to the east
    const dist = distanceField(blocked, w);
    expect(dist[5 * w + 19]).toBe(1);
    expect(dist[5 * w + 20]).toBe(0);
    const path: [number, number][] = [[19.5 / w, 2 / w], [19.5 / w, 16 / w], [19.5 / w, 30 / w]];
    const out = pushClear(path, { dist, w, clearance: 3, maxShift: 1 });
    expect(out[0]).toEqual(path[0]);
    expect(out[out.length - 1]).toEqual(path[2]);
    const mid = out[Math.floor(out.length / 2)]!;
    expect(mid[0] * w).toBeLessThan(19.5 - 0.9);
    expect(mid[0] * w).toBeGreaterThan(19.5 - 2.1);
  });

  it('respects walls and the deviation cap', () => {
    const w = 64;
    const blocked = new Uint8Array(w * w);
    for (let y = 20; y < 40; y++) for (let x = 30; x < 34; x++) blocked[y * w + x] = 1; // a wall across the straight line
    const path: [number, number][] = [[0.1, 0.5], [0.45, 0.75], [0.9, 0.5]];
    const out = pullTaut(path, { blocked, w, maxDev: 1 });
    for (let k = 1; k < out.length; k++) {
      const d = densify([out[k - 1]!, out[k]!], 0.5 / w);
      for (const [x, y] of d) expect(blocked[Math.floor(y * w) * w + Math.floor(x * w)]).toBe(0);
    }
    // a small cap keeps the bend nearly where it was
    const capped = pullTaut([[0.1, 0.5], [0.5, 0.7], [0.9, 0.5]], { blocked: new Uint8Array(w * w), w, maxDev: 0.02 });
    const lowest = Math.max(...capped.map((p) => p[1]));
    expect(lowest).toBeGreaterThan(0.68);
  });

  it('blockedGrid merges barrier and light and dilates', () => {
    const w = 16;
    const bar = new Float32Array(w * w); bar[8 * w + 8] = 1;
    const light = new Float32Array(w * w); light[2 * w + 2] = 0.9;
    const b = blockedGrid(w, bar, light, 0.5, 1);
    expect(b[8 * w + 9]).toBe(1);
    expect(b[2 * w + 3]).toBe(1);
    expect(b[12 * w + 12]).toBe(0);
  });
});

describe('maze inoculum', () => {
  it('puts pieces on free agar across the corridors', () => {
    const pts = mazeInoculumPoints(0.05, 0.016);
    expect(pts.length).toBeGreaterThan(40);
    const w = 512;
    const bar = mazeBarrierMask(w);
    for (const [x, y] of pts) expect(bar[Math.floor(y * w) * w + Math.floor(x * w)]).toBe(0);
  });
});
