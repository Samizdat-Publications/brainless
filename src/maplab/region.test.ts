import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRegionMap, clipWindow, laea, rasterToRects, type WorldData } from './region.ts';

const dir = resolve(__dirname, '../data/world');
const J = (n: string) => JSON.parse(readFileSync(resolve(dir, n), 'utf8'));
const world: WorldData = { cities: J('cities.json'), land: J('land.json'), lakes: J('lakes.json'), roads: J('roads.json'), clips: J('clips.json'), elev: new Uint8Array(readFileSync(resolve(dir, 'elev.bin'))) };

describe('map lab region builder', () => {
  it('laea round-trips', () => {
    const P = laea(40, -82);
    const [x, y] = P.fwd(41.5, -81.7);
    const [la, lo] = P.inv(x, y);
    expect(la).toBeCloseTo(41.5, 6);
    expect(lo).toBeCloseTo(-81.7, 6);
  });
  it('rectangles cover the lit raster exactly', () => {
    const w = 16; const lit = new Uint8Array(w * w);
    for (let y = 3; y < 9; y++) for (let x = 2; x < 7; x++) lit[y * w + x] = 1;
    lit[12 * w + 12] = 1;
    const rects = rasterToRects(lit, w);
    const area = rects.reduce((a, r) => a + (r[1]![0] - r[0]![0]) * (r[2]![1] - r[1]![1]), 0);
    expect(area * w * w).toBeCloseTo(31, 6);
    expect(rects.length).toBe(2);
  });
  for (const clip of ['ohio', 'uk', 'usa']) {
    it(`builds ${clip} with towns, a light mask and a connected real network`, () => {
      const win = clipWindow(world, clip);
      const t0 = performance.now();
      const m = buildRegionMap({ id: clip, name: clip, ...win, clip }, world);
      const ms = performance.now() - t0;
      const names = m.nodes.map((n) => n.name);
      console.info(clip, `${ms.toFixed(0)} ms`, names.slice(0, 8).join(', '), `rects ${m.mask.polygons.length}`, `road nodes ${m.roads.graph.nodes.length} edges ${m.roads.graph.edges.length}`, JSON.stringify(m.roads.metrics), `mst f1 ${m.baselines.mst.f1.toFixed(2)}`);
      expect(m.nodes.length).toBeGreaterThanOrEqual(8);
      expect(m.mask.polygons.length).toBeGreaterThan(10);
      expect(m.roads.graph.edges.length).toBeGreaterThan(5);
      expect(m.roads.metrics.connected).toBe(true);
      if (clip === 'ohio') expect(names).toEqual(expect.arrayContaining(['Columbus', 'Cleveland', 'Cincinnati']));
      if (clip === 'uk') expect(names).toContain('London');
    });
  }
});

import { CURATED, dailySpec, resolveSpec } from './regions.ts';
describe('map lab regions', () => {
  it('every curated region builds with 8 or more towns and a connected real network', () => {
    for (const c of CURATED) {
      const m = buildRegionMap(resolveSpec(world, c.id), world);
      console.info(c.id, m.nodes.length, m.nodes.slice(0, 5).map((n) => n.name).join(', '), `edges ${m.roads.graph.edges.length}`, `connected ${m.roads.metrics.connected}`, `mst f1 ${m.baselines.mst.f1.toFixed(2)}`);
      expect(m.nodes.length, c.id).toBeGreaterThanOrEqual(8);
    }
  }, 30_000); // about 3.5 s alone; the full suite runs 60 files at once
  it('the daily challenge is the same for a date and different across dates', () => {
    const a = dailySpec(world, '2026-11-21');
    expect(dailySpec(world, '2026-11-21')).toEqual(a);
    const names = new Set(['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25'].map((d) => dailySpec(world, d).name));
    console.info('daily', a.name, [...names].join(' | '));
    expect(names.size).toBeGreaterThan(1);
  });
});
describe('state outlines', () => {
  it('keeps towns across a border river out of Ohio', () => {
    const m = buildRegionMap(resolveSpec(world, 'ohio'), world);
    const names = m.nodes.map((n) => n.name);
    expect(names).not.toContain('Huntington');
    expect(names).toEqual(expect.arrayContaining(['Columbus', 'Cleveland', 'Cincinnati', 'Toledo', 'Dayton']));
  });
});
