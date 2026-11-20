import { describe, expect, it } from 'vitest';
import { computeMetrics } from '../analysis/metrics';
import { TOKYO, type Vec2, tokyoMaskPainters, tokyoProject } from './tokyo';

const inDish = (x: number, y: number, r = 0.47): boolean => Math.hypot(x - 0.5, y - 0.5) <= r;

function pointInRing(p: Vec2, r: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const vi = r[i]!;
    const vj = r[j]!;
    if ((vi[1] > p[1]) !== (vj[1] > p[1]) && p[0] < ((vj[0] - vi[0]) * (p[1] - vi[1])) / (vj[1] - vi[1]) + vi[0]) inside = !inside;
  }
  return inside;
}

describe('tokyo (Tero et al. 2010)', () => {
  it('has 36 approximate food nodes, all inside the dish, with Tokyo as the hub', () => {
    expect(TOKYO.nodes).toHaveLength(36);
    expect(TOKYO.foodNodes).toHaveLength(36);
    expect(new Set(TOKYO.nodes.map((n) => n.id)).size).toBe(36);
    for (const n of TOKYO.nodes) {
      expect(n.approximate).toBe(true);
      expect(inDish(n.x, n.y, 0.47 * 0.95), n.name).toBe(true);
      expect(n.name.length).toBeGreaterThan(0);
    }
    const hubs = TOKYO.nodes.filter((n) => n.hub);
    expect(hubs).toHaveLength(1);
    expect(hubs[0]!.id).toBe('tokyo');
    expect(hubs[0]!.weight).toBe(7);
    expect(TOKYO.hub).toBe('tokyo');
    expect(TOKYO.dishMm).toBe(170);
  });

  it('projects the real coordinates consistently', () => {
    for (const n of TOKYO.nodes) {
      const [x, y] = tokyoProject(n.lat, n.lon);
      expect(Math.abs(x - n.x)).toBeLessThan(1e-4);
      expect(Math.abs(y - n.y)).toBeLessThan(1e-4);
    }
    // north is up: Hitachi above Tateyama; east is right: Choshi right of Odawara
    const at = (id: string) => TOKYO.nodes.find((n) => n.id === id)!;
    expect(at('hitachi').y).toBeLessThan(at('tateyama').y);
    expect(at('choshi').x).toBeGreaterThan(at('odawara').x);
    // Tokyo to Yokohama is about 27 km in a straight line
    const km = Math.hypot(at('tokyo').x - at('yokohama').x, at('tokyo').y - at('yokohama').y) * TOKYO.kmPerUnit;
    expect(km).toBeGreaterThan(22);
    expect(km).toBeLessThan(32);
  });

  it('mask polygons are valid light painters and leave every town on land', () => {
    expect(TOKYO.mask.polygons.length).toBeGreaterThan(0);
    for (const poly of TOKYO.mask.polygons) {
      expect(poly.length).toBeGreaterThanOrEqual(3);
      expect(poly.length).toBeLessThanOrEqual(32);
      for (const [x, y] of poly) {
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
        expect(x).toBeGreaterThanOrEqual(-0.02);
        expect(x).toBeLessThanOrEqual(1.02);
        expect(y).toBeGreaterThanOrEqual(-0.02);
        expect(y).toBeLessThanOrEqual(1.02);
      }
    }
    const painters = tokyoMaskPainters();
    expect(painters.every((p) => p.channel === 'light' && p.mode === 'max' && p.value === 1)).toBe(true);
    for (const n of TOKYO.nodes) {
      const lit = TOKYO.mask.polygons.some((poly) => pointInRing([n.x, n.y], poly));
      expect(lit, `${n.name} is in the water`).toBe(false);
    }
    // the middle of Tokyo Bay and the open Pacific off Choshi are lit
    const bay = tokyoProject(35.5, 139.85);
    const ocean = tokyoProject(35.3, 140.75);
    expect(TOKYO.mask.polygons.some((poly) => pointInRing(bay, poly))).toBe(true);
    expect(TOKYO.mask.polygons.some((poly) => pointInRing(ocean, poly))).toBe(true);
  });

  it('rail graph is connected over the 36 towns and its metrics are recorded', () => {
    const g = TOKYO.rail.graph;
    const foods = g.nodes.filter((v) => v.food >= 0);
    expect(foods).toHaveLength(36);
    for (const e of g.edges) {
      expect(e.a).not.toBe(e.b);
      expect(e.length).toBeGreaterThan(0);
      expect(e.path!.length).toBeGreaterThanOrEqual(2);
    }
    // connectivity by BFS
    const adj: number[][] = g.nodes.map(() => []);
    for (const e of g.edges) { adj[e.a]!.push(e.b); adj[e.b]!.push(e.a); }
    const seen = new Set<number>([0]);
    const stack = [0];
    while (stack.length) for (const v of adj[stack.pop()!]!) if (!seen.has(v)) { seen.add(v); stack.push(v); }
    for (let i = 0; i < g.nodes.length; i++) if (g.nodes[i]!.food >= 0) expect(seen.has(i), `node ${i}`).toBe(true);

    const m = computeMetrics(g);
    expect(m.connected).toBe(true);
    expect(Math.abs(m.tl - TOKYO.rail.metrics.tl)).toBeLessThan(1e-3);
    expect(Math.abs(m.md - TOKYO.rail.metrics.md)).toBeLessThan(1e-3);
    expect(Math.abs(m.ft - TOKYO.rail.metrics.ft)).toBeLessThan(1e-3);
    // a real rail network: costlier than the MST, more efficient, and mostly fault tolerant
    expect(m.tl).toBeGreaterThan(1.2);
    expect(m.md).toBeLessThan(1);
    expect(m.ft).toBeGreaterThan(0.7);
  });
});
