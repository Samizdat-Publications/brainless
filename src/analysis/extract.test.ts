import { describe, expect, it } from 'vitest';
import { extractNetwork, thinMask, type FoodSource } from './extract';
import type { Graph } from './graph';
import { computeMetrics, scoreNetwork } from './metrics';
import { gabrielGraph, type Point } from './proximity';
import { canvas, circlePoints, disc, polyline, rasterGraph, rng, segment } from './test-helpers';

const N = 256;
const HALF = 2.5; // tube half-width in pixels
const FR = 0.012; // food radius in dish units

function foodsAt(pts: [number, number][], r = FR): FoodSource[] {
  return pts.map(([x, y]) => ({ x, y, r }));
}

function paintFoods(c: ReturnType<typeof canvas>, foods: FoodSource[]): void {
  for (const f of foods) disc(c, f.x, f.y, f.r);
}

function foodNodes(g: Graph): number {
  return g.nodes.filter((n) => n.food >= 0).length;
}

function totalLength(g: Graph): number {
  return g.edges.reduce((s, e) => s + e.length, 0);
}

describe('thinMask', () => {
  it('thins a thick bar to a one-pixel line whose chain pixels have two neighbours', () => {
    const w = 40, h = 20;
    const m = new Uint8Array(w * h);
    for (let y = 7; y < 13; y++) for (let x = 5; x < 35; x++) m[y * w + x] = 1;
    const s = thinMask(m, w, h);
    let count = 0;
    for (let x = 0; x < w; x++) {
      let col = 0;
      for (let y = 0; y < h; y++) col += s[y * w + x] as number;
      expect(col).toBeLessThanOrEqual(1);
      count += col;
    }
    expect(count).toBeGreaterThan(20);
  });
});

describe('extractNetwork', () => {
  it('a cross: one junction, four food tips, arm lengths preserved', () => {
    const c = canvas(N);
    const tips: [number, number][] = [[0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]];
    segment(c, 0.2, 0.5, 0.8, 0.5, HALF);
    segment(c, 0.5, 0.2, 0.5, 0.8, HALF);
    const foods = foodsAt(tips);
    paintFoods(c, foods);
    const g = extractNetwork(c.grid, c.w, c.h, foods);
    expect(g.nodes).toHaveLength(5);
    expect(g.edges).toHaveLength(4);
    expect(foodNodes(g)).toBe(4);
    const j = g.nodes.find((n) => n.food < 0);
    expect(j?.x).toBeCloseTo(0.5, 2);
    expect(j?.y).toBeCloseTo(0.5, 2);
    for (const e of g.edges) {
      expect(e.length).toBeGreaterThan(0.29);
      expect(e.length).toBeLessThan(0.31);
      expect(e.thickness).toBeCloseTo(1, 5);
      expect(e.path?.length).toBeGreaterThanOrEqual(2);
    }
    const m = computeMetrics(g);
    expect(m.ft).toBe(0);
    expect(m.connected).toBe(true);
  });

  it('a ring through three foods: three edges, FT 1, length near 2 pi r', () => {
    const c = canvas(N);
    const R = 0.3;
    polyline(c, circlePoints(0.5, 0.5, R, 180), HALF);
    const pts: [number, number][] = [0, 1, 2].map((k) => {
      const a = (k / 3) * Math.PI * 2 + 0.3;
      return [0.5 + R * Math.cos(a), 0.5 + R * Math.sin(a)];
    });
    const foods = foodsAt(pts);
    paintFoods(c, foods);
    const g = extractNetwork(c.grid, c.w, c.h, foods);
    expect(g.nodes).toHaveLength(3);
    expect(g.edges).toHaveLength(3);
    expect(totalLength(g)).toBeGreaterThan(2 * Math.PI * R * 0.97);
    expect(totalLength(g)).toBeLessThan(2 * Math.PI * R * 1.03);
    const m = computeMetrics(g);
    expect(m.ft).toBe(1);
    expect(m.links).toBe(3);
  });

  it('a bare ring with no food is dropped; kept with keepUnfed', () => {
    const c = canvas(N);
    polyline(c, circlePoints(0.5, 0.5, 0.3, 180), HALF);
    const far = foodsAt([[0.5, 0.5]]);
    const g = extractNetwork(c.grid, c.w, c.h, far);
    expect(g.edges).toHaveLength(0);
    expect(g.nodes).toHaveLength(1); // the isolated food
    const kept = extractNetwork(c.grid, c.w, c.h, far, { keepUnfed: true });
    expect(kept.edges.length).toBeGreaterThan(0);
  });

  it('a ladder: six foods at the corners, seven links, FT 1', () => {
    const c = canvas(N);
    const xs = [0.25, 0.5, 0.75];
    const ys = [0.35, 0.65];
    for (const y of ys) segment(c, 0.25, y, 0.75, y, HALF);
    for (const x of xs) segment(c, x, 0.35, x, 0.65, HALF);
    const foods = foodsAt(ys.flatMap((y) => xs.map((x): [number, number] => [x, y])));
    paintFoods(c, foods);
    const g = extractNetwork(c.grid, c.w, c.h, foods);
    expect(foodNodes(g)).toBe(6);
    const m = computeMetrics(g);
    expect(m.links).toBe(7);
    expect(m.ft).toBe(1);
    // Rails 2 x 0.5 plus rungs 3 x 0.3 = 1.9, over an MST of 4 x 0.25 + 0.3 = 1.3.
    expect(m.tl).toBeGreaterThan((1.9 / 1.3) * 0.97);
    expect(m.tl).toBeLessThan((1.9 / 1.3) * 1.03);
  });

  it('a tree (Y with a forked arm) has FT 0', () => {
    const c = canvas(N);
    segment(c, 0.5, 0.5, 0.5, 0.2, HALF);
    segment(c, 0.5, 0.5, 0.25, 0.7, HALF);
    segment(c, 0.5, 0.5, 0.75, 0.7, HALF);
    segment(c, 0.75, 0.7, 0.85, 0.55, HALF);
    segment(c, 0.75, 0.7, 0.8, 0.85, HALF);
    const foods = foodsAt([[0.5, 0.2], [0.25, 0.7], [0.85, 0.55], [0.8, 0.85]]);
    paintFoods(c, foods);
    const g = extractNetwork(c.grid, c.w, c.h, foods);
    expect(g.nodes).toHaveLength(6);
    expect(g.edges).toHaveLength(5);
    const m = computeMetrics(g);
    expect(m.ft).toBe(0);
    expect(m.connected).toBe(true);
  });

  it('prunes short spurs, keeps long branches and spurs that end on food', () => {
    const c = canvas(N);
    segment(c, 0.2, 0.5, 0.8, 0.5, HALF);
    segment(c, 0.35, 0.5, 0.35, 0.5 - 6 / N, HALF); // short spur: 6 px of stem beyond the tube edge
    segment(c, 0.65, 0.5, 0.65, 0.3, HALF); // long branch, no food
    const foods = foodsAt([[0.2, 0.5], [0.8, 0.5]]);
    paintFoods(c, foods);
    const g = extractNetwork(c.grid, c.w, c.h, foods, { spurLength: 8 });
    // Line (split by the long branch) plus the branch: foods 2, junction 1, tip 1.
    expect(g.nodes).toHaveLength(4);
    expect(g.edges).toHaveLength(3);
    // A short spur ending on a small food is kept.
    const c2 = canvas(N);
    segment(c2, 0.2, 0.5, 0.8, 0.5, HALF);
    segment(c2, 0.5, 0.5, 0.5, 0.5 - 7 / N, HALF);
    const foods2 = foodsAt([[0.2, 0.5], [0.8, 0.5], [0.5, 0.5 - 7 / N]]);
    paintFoods(c2, foods2.slice(0, 2));
    const g2 = extractNetwork(c2.grid, c2.w, c2.h, foods2, { spurLength: 12 });
    expect(foodNodes(g2)).toBe(3);
    expect(g2.edges).toHaveLength(3);
    expect(computeMetrics(g2).connected).toBe(true);
  });

  it('snaps food: on a tube splits it, beside a tube attaches by a straight edge, far away stays isolated', () => {
    const c = canvas(N);
    segment(c, 0.2, 0.5, 0.8, 0.5, HALF);
    const foods: FoodSource[] = [
      { x: 0.2, y: 0.5, r: FR },
      { x: 0.8, y: 0.5, r: FR },
      { x: 0.4, y: 0.5, r: FR }, // on the tube, not painted: splits the edge
      { x: 0.6, y: 0.515, r: 0.01 }, // beside the tube, outside its disc but within reach (2 r)
      { x: 0.5, y: 0.8, r: 0.01 }, // far away
    ];
    paintFoods(c, foods.slice(0, 2));
    const g = extractNetwork(c.grid, c.w, c.h, foods);
    expect(foodNodes(g)).toBe(5);
    const byFood = (f: number): number => g.nodes.findIndex((n) => n.food === f);
    const deg = (v: number): number => g.edges.filter((e) => e.a === v || e.b === v).length;
    expect(deg(byFood(2))).toBe(2);
    expect(deg(byFood(3))).toBe(1);
    expect(deg(byFood(4))).toBe(0);
    const node2 = g.nodes[byFood(2)];
    expect(node2?.x).toBeCloseTo(0.4, 6);
    const m = computeMetrics(g);
    expect(m.connected).toBe(false);
    expect(m.reachablePairs).toBeCloseTo(6 / 10, 9);
  });

  it('respects the dish circle: nothing outside it is extracted', () => {
    const c = canvas(N);
    segment(c, 0.0, 0.5, 1.0, 0.5, HALF); // runs out of the dish on both sides
    c.grid.fill(1, 0, N * 10); // a lit band along the top edge, outside the dish
    const foods = foodsAt([[0.3, 0.5], [0.7, 0.5]]);
    const g = extractNetwork(c.grid, c.w, c.h, foods, { dish: { cx: 0.5, cy: 0.5, r: 0.45 } });
    for (const n of g.nodes) expect(Math.hypot(n.x - 0.5, n.y - 0.5)).toBeLessThanOrEqual(0.451);
    for (const e of g.edges) for (const [x, y] of e.path ?? []) expect(Math.hypot(x - 0.5, y - 0.5)).toBeLessThanOrEqual(0.451);
    const m = computeMetrics(g);
    expect(m.connected).toBe(true);
    expect(m.tl).toBeCloseTo(1, 1);
  });

  it('hysteresis keeps faint tube sections connected to strong ones', () => {
    const c = canvas(N);
    segment(c, 0.2, 0.5, 0.5, 0.5, HALF, 0.9);
    segment(c, 0.5, 0.5, 0.8, 0.5, HALF, 0.2); // faint half
    const foods = foodsAt([[0.2, 0.5], [0.8, 0.5]]);
    paintFoods(c, foods.slice(0, 1));
    const plain = computeMetrics(extractNetwork(c.grid, c.w, c.h, foods, { threshold: 0.5 }));
    expect(plain.connected).toBe(false);
    const hyst = computeMetrics(extractNetwork(c.grid, c.w, c.h, foods, { threshold: 0.5, thresholdLow: 0.15 }));
    expect(hyst.connected).toBe(true);
  });

  it('round trip: rasterise a Gabriel graph at 512, extract it back, metrics within 5%', () => {
    const W = 512;
    const r = rng(42);
    const pts: Point[] = [];
    while (pts.length < 14) {
      const p = { x: 0.15 + 0.7 * r(), y: 0.15 + 0.7 * r() };
      if (Math.hypot(p.x - 0.5, p.y - 0.5) > 0.38) continue;
      if (pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.12)) continue;
      pts.push(p);
    }
    const truth = gabrielGraph(pts);
    const c = canvas(W);
    rasterGraph(c, truth, 2.5);
    const foods: FoodSource[] = pts.map((p) => ({ x: p.x, y: p.y, r: 0.012 }));
    paintFoods(c, foods);
    const t0 = performance.now();
    const g = extractNetwork(c.grid, c.w, c.h, foods);
    const ms = performance.now() - t0;
    const want = scoreNetwork(truth, pts);
    const got = scoreNetwork(g, pts);
    console.log(`round trip 512^2: ${ms.toFixed(1)} ms; truth TL ${want.tl.toFixed(3)} MD ${want.md.toFixed(3)} FT ${want.ft.toFixed(3)} links ${want.links}; got TL ${got.tl.toFixed(3)} MD ${got.md.toFixed(3)} FT ${got.ft.toFixed(3)} links ${got.links}`);
    expect(got.connected).toBe(true);
    expect(Math.abs(got.tl / want.tl - 1)).toBeLessThan(0.05);
    expect(Math.abs(got.md / want.md - 1)).toBeLessThan(0.05);
    expect(Math.abs(got.ft - want.ft)).toBeLessThan(0.05);
    // Tubes leaving a food at a narrow angle can fuse just outside it (a Y), adding a link.
    expect(Math.abs(got.links - want.links)).toBeLessThanOrEqual(2);
  });

  it('runs 512 squared on a dense mesh in well under 250 ms', () => {
    // A perf smoke test, not a gate: alone it stays under 100 ms, but with the whole suite in
    // parallel workers it has measured 110 to 124 ms, so the limit is 250 ms (catches a gross regression only).
    const PERF_LIMIT_MS = 250;
    const W = 512;
    const r = rng(3);
    const pts: Point[] = Array.from({ length: 300 }, () => {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * 0.44;
      return { x: 0.5 + d * Math.cos(a), y: 0.5 + d * Math.sin(a) };
    });
    const c = canvas(W);
    rasterGraph(c, gabrielGraph(pts), 2);
    // Some thick trunks too.
    segment(c, 0.15, 0.5, 0.85, 0.5, 8);
    segment(c, 0.5, 0.15, 0.5, 0.85, 8);
    const foods: FoodSource[] = pts.slice(0, 36).map((p) => ({ x: p.x, y: p.y, r: 0.01 }));
    extractNetwork(c.grid, c.w, c.h, foods); // warm-up (JIT)
    const runs: number[] = [];
    let g: Graph | null = null;
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      g = extractNetwork(c.grid, c.w, c.h, foods);
      runs.push(performance.now() - t0);
    }
    runs.sort((a, b) => a - b);
    const t1 = performance.now();
    const m = computeMetrics(g as Graph);
    const mms = performance.now() - t1;
    console.log(`dense 512^2: extract median ${(runs[2] as number).toFixed(1)} ms (min ${(runs[0] as number).toFixed(1)}), metrics ${mms.toFixed(1)} ms, ${g?.nodes.length} nodes, ${g?.edges.length} edges, FT ${m.ft.toFixed(2)}`);
    expect(runs[2] as number).toBeLessThan(PERF_LIMIT_MS);
    // Worst case for thinning: the whole dish filled (early colonisation).
    const full = new Float32Array(W * W).fill(1);
    extractNetwork(full, W, W, foods.slice(0, 1));
    const t2 = performance.now();
    extractNetwork(full, W, W, foods.slice(0, 1));
    const fullMs = performance.now() - t2;
    console.log(`filled dish 512^2: ${fullMs.toFixed(1)} ms`);
    expect(fullMs).toBeLessThan(PERF_LIMIT_MS);
  });
});
