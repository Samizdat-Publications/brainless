import { describe, expect, it } from 'vitest';
import type { Graph } from '../../../analysis/graph';
import { mstGraph } from '../../../analysis/proximity';
import { canvas, rasterGraph } from '../../../analysis/test-helpers';
import type { HighwayMap } from '../../../data/maps/index';
import uk from '../../../data/maps/uk.json';
import { detectHighways, highwaysOptions, litMask, measureHighways } from './highways';

const MAP = uk as unknown as HighwayMap;
const W = 256;
const raster = (g: Graph): Float32Array => { const c = canvas(W); rasterGraph(c, g, 1.2); return c.grid; };
const towns = MAP.foodNodes.map(([x, y]) => ({ x, y }));

describe('physarum.highways', () => {
  it('scores the real motorway network as a near perfect match with itself', { timeout: 30000 }, () => {
    const m = measureHighways(raster(MAP.roads.graph), MAP, highwaysOptions({}));
    expect(m.similarity.f1).toBeGreaterThan(0.85);
    expect(m.reached).toBe(MAP.nodes.length);
    expect(m.waterFraction).toBeLessThan(0.01);
    expect(m.score.connected).toBe(true);
  });

  it('measures the MST at TL near 1 and similarity near the stored baseline', { timeout: 30000 }, () => {
    const m = measureHighways(raster(mstGraph(towns)), MAP, highwaysOptions({}));
    expect(m.score.tl).toBeGreaterThan(0.9);
    expect(m.score.tl).toBeLessThan(1.15);
    expect(Math.abs(m.similarity.f1 - MAP.baselines.mst.f1)).toBeLessThan(0.15);
  });

  it('fails an empty dish and needs the map', () => {
    const empty = new Float32Array(W * W);
    const r = detectHighways({ tick: 1, seed: 1, data: empty.buffer, params: { highwayMap: MAP } });
    expect(r.passed).toBe(false);
    expect(detectHighways({ tick: 1, seed: 1, data: empty.buffer, params: {} }).detail).toMatch(/highwayMap/);
  });

  it('lit mask covers the sea outside Britain and not London', () => {
    const lit = litMask(128, MAP.mask.polygons);
    const at = (x: number, y: number) => lit[Math.floor(y * 128) * 128 + Math.floor(x * 128)];
    const london = MAP.nodes.find((n) => n.capital)!;
    expect(at(london.x, london.y)).toBe(0);
    expect(lit.reduce((s, v) => s + v, 0)).toBeGreaterThan(128 * 128 * 0.2);
  });
});
