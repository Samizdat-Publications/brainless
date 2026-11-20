import { describe, expect, it } from 'vitest';
import { computeMetrics } from '../../analysis/metrics';
import { HIGHWAY_COUNTRIES, type HighwayCountryId, type Vec2, highwayMaskPainters, highwayProject, loadHighwayMap } from './index';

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

/** A point that must be lit (sea or a neighbouring country) and one that must be dark, per country. */
const PROBES: Record<HighwayCountryId, { lit: [number, number]; dark: [number, number]; capital: string; north: string; south: string }> = {
  uk: { lit: [54.0, 1.0], dark: [52.5, -1.5], capital: 'london', north: 'glasgow', south: 'brighton' },
  usa: { lit: [27.5, -90.0], dark: [39.0, -98.0], capital: 'washington-d-c', north: 'seattle', south: 'miami' },
  germany: { lit: [50.08, 14.43], dark: [51.0, 10.0], capital: 'berlin', north: 'hamburg', south: 'munich' },
  italy: { lit: [40.0, 12.0], dark: [43.0, 12.5], capital: 'rome', north: 'milan', south: 'reggio-di-calabria' },
  spain: { lit: [38.72, -9.14], dark: [40.0, -4.0], capital: 'madrid', north: 'bilbao', south: 'malaga' },
};

describe.each(HIGHWAY_COUNTRIES)('highways map %s', (id) => {
  it('has 15 to 30 urban areas inside the dish, one capital, all approximate', async () => {
    const m = await loadHighwayMap(id);
    expect(m.id).toBe(id);
    expect(m.nodes.length).toBeGreaterThanOrEqual(15);
    expect(m.nodes.length).toBeLessThanOrEqual(30);
    expect(m.foodNodes).toHaveLength(m.nodes.length);
    expect(new Set(m.nodes.map((n) => n.id)).size).toBe(m.nodes.length);
    for (const n of m.nodes) expect(inDish(n.x, n.y, 0.47 * 0.95), n.name).toBe(true);
    const caps = m.nodes.filter((n) => n.capital);
    expect(caps).toHaveLength(1);
    expect(caps[0]!.id).toBe(PROBES[id].capital);
    expect(m.capital).toBe(PROBES[id].capital);
    expect(m.approximate).toBe(true);
    expect(m.citation).toMatch(/Adamatzky/);
  });

  it('projects real coordinates consistently, north up', async () => {
    const m = await loadHighwayMap(id);
    for (const n of m.nodes) {
      if (n.nudgedKm) continue;
      const [x, y] = highwayProject(m, n.lat, n.lon);
      expect(Math.abs(x - n.x)).toBeLessThan(1e-4);
      expect(Math.abs(y - n.y)).toBeLessThan(1e-4);
    }
    const at = (nid: string) => m.nodes.find((n) => n.id === nid)!;
    expect(at(PROBES[id].north).y).toBeLessThan(at(PROBES[id].south).y);
  });

  it('mask lights the outside and leaves every urban area dark', async () => {
    const m = await loadHighwayMap(id);
    expect(m.mask.polygons.length).toBeGreaterThan(0);
    for (const poly of m.mask.polygons) {
      expect(poly.length).toBeGreaterThanOrEqual(3);
      expect(poly.length).toBeLessThanOrEqual(32);
      for (const [x, y] of poly) {
        expect(x).toBeGreaterThanOrEqual(-0.02);
        expect(x).toBeLessThanOrEqual(1.02);
        expect(y).toBeGreaterThanOrEqual(-0.02);
        expect(y).toBeLessThanOrEqual(1.02);
      }
    }
    expect(highwayMaskPainters(m).every((p) => p.channel === 'light' && p.mode === 'max' && p.value === 1)).toBe(true);
    const lit = (p: Vec2): boolean => m.mask.polygons.some((poly) => pointInRing(p, poly));
    for (const n of m.nodes) expect(lit([n.x, n.y]), `${n.name} is lit`).toBe(false);
    const sea = highwayProject(m, ...PROBES[id].lit);
    if (inDish(sea[0], sea[1], 0.46)) expect(lit(sea)).toBe(true);
    expect(lit(highwayProject(m, ...PROBES[id].dark))).toBe(false);
    // the dish rim beyond the country is lit
    expect(lit([0.5, 0.04])).toBe(true);
  });

  it('real road network is connected over every urban area and its metrics are recorded', async () => {
    const m = await loadHighwayMap(id);
    const g = m.roads.graph;
    expect(g.nodes.filter((v) => v.food >= 0)).toHaveLength(m.nodes.length);
    for (const e of g.edges) {
      expect(e.a).not.toBe(e.b);
      expect(e.length).toBeGreaterThan(0);
      expect(e.path!.length).toBeGreaterThanOrEqual(2);
    }
    const adj: number[][] = g.nodes.map(() => []);
    for (const e of g.edges) { adj[e.a]!.push(e.b); adj[e.b]!.push(e.a); }
    const seen = new Set<number>([0]);
    const stack = [0];
    while (stack.length) for (const v of adj[stack.pop()!]!) if (!seen.has(v)) { seen.add(v); stack.push(v); }
    for (let i = 0; i < g.nodes.length; i++) if (g.nodes[i]!.food >= 0) expect(seen.has(i), `node ${i}`).toBe(true);
    const met = computeMetrics(g);
    expect(met.connected).toBe(true);
    expect(Math.abs(met.tl - m.roads.metrics.tl)).toBeLessThan(1e-3);
    expect(Math.abs(met.md - m.roads.metrics.md)).toBeLessThan(1e-3);
    expect(Math.abs(met.ft - m.roads.metrics.ft)).toBeLessThan(1e-3);
    // a real road network: costlier than the MST, shorter trips, mostly fault tolerant
    expect(met.tl).toBeGreaterThan(1.2);
    expect(met.md).toBeLessThan(1);
    expect(met.ft).toBeGreaterThan(0.7);
    // proximity baselines are recorded and overlap the real network at least partly
    for (const b of [m.baselines.mst, m.baselines.gabriel, m.baselines.rng]) {
      expect(b.f1).toBeGreaterThan(0.2);
      expect(b.f1).toBeLessThanOrEqual(1);
    }
  });
});
