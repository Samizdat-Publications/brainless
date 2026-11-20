// physarum.highways: Level 4, Highways (DESIGN section 5, Adamatzky and colleagues' motorway
// bio-evaluation). Measures the network the player SEES, never the consolidation solver's graph.
//
// Input: the highway scenario's thickness readback (the export's R channel, block-reduced to a
// square f32 grid), as for D3. The country's map (src/data/maps/<id>.json, a HighwayMap) comes in
// params.highwayMap (the level framework and the live worker pass the loaded map object).
//
// Extract the visible tube network with the country's urban areas as food nodes (src/analysis/extract),
// score it with the Tero et al. 2010 metrics normalised to the MST (TL_MST, MD_MST, FT), measure how
// much of it lies on lit ground (outside the mainland or on a big lake: the map's light-mask polygons,
// eroded by one grid cell), and compare it with the real motorway network by buffer-overlap similarity
// (src/analysis/proximity `similarity`, F1 of "mold near real" and "real near mold" at `bufferDish`).
//
// Passes when every urban area sits on one connected network and at most `maxWater` of its length lies
// on lit ground. The similarity score and the three metrics are reported for the medal rules and the
// results plate; they do not decide the pass (the papers found partial matches everywhere).
//
// Params (scenario `params` or the level's detector params):
//   highwayMap   the HighwayMap object (required)
//   bufferDish   similarity buffer in dish units (default 0.015, about 2.6 dish mm on the 170 mm dish)
//   maxWater     allowed fraction of network length on lit ground (default 0.01)
//   snapRadius   food snap radius in dish units (default 0.012)
//   threshold, thresholdLow   extraction thresholds (default 0.10 and 0.05, the gel's drawing floor, as D3)

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { extractNetwork } from '../../../analysis/extract';
import type { Graph } from '../../../analysis/graph';
import { scoreNetwork, type NetworkScore } from '../../../analysis/metrics';
import { similarity, type Similarity } from '../../../analysis/proximity';
import type { HighwayMap, Vec2 } from '../../../data/maps/index';
import { lengthOverMask } from './d3';

export const HIGHWAYS_ID = 'physarum.highways';

export interface HighwaysOptions {
  bufferDish: number;
  maxWater: number;
  snapRadius: number;
  threshold: number;
  thresholdLow: number;
}

export interface HighwaysMeasure {
  score: NetworkScore;
  similarity: Similarity;
  /** Network length on lit ground / total network length. */
  waterFraction: number;
  /** Urban areas on the network's largest component. */
  reached: number;
  /** Names of the urban areas off that component. */
  missing: string[];
  graph: Graph;
}

const num = (p: Readonly<Record<string, unknown>>, k: string, def: number): number => {
  const v = p[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : def;
};

export function highwaysOptions(params: Readonly<Record<string, unknown>>): HighwaysOptions {
  return {
    bufferDish: num(params, 'bufferDish', 0.015),
    maxWater: num(params, 'maxWater', 0.01),
    snapRadius: num(params, 'snapRadius', 0.012),
    threshold: num(params, 'threshold', 0.1),
    thresholdLow: num(params, 'thresholdLow', 0.05),
  };
}

function pointInRing(x: number, y: number, r: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const vi = r[i]!; const vj = r[j]!;
    if ((vi[1] > y) !== (vj[1] > y) && x < ((vj[0] - vi[0]) * (y - vi[1])) / (vj[1] - vi[1]) + vi[0]) inside = !inside;
  }
  return inside;
}

/**
 * Lit cells (centre inside any mask polygon), eroded by one cell, on a w x w grid. Each polygon is
 * only tested over its bounding box, so the hundreds of coastline pieces stay cheap.
 */
export function litMask(w: number, polygons: readonly (readonly Vec2[])[]): Uint8Array {
  const raw = new Uint8Array(w * w);
  for (const poly of polygons) {
    if (poly.length < 3) continue;
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const [x, y] of poly) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const cx0 = Math.max(0, Math.floor(x0 * w)); const cx1 = Math.min(w - 1, Math.ceil(x1 * w));
    const cy0 = Math.max(0, Math.floor(y0 * w)); const cy1 = Math.min(w - 1, Math.ceil(y1 * w));
    for (let y = cy0; y <= cy1; y++) {
      for (let x = cx0; x <= cx1; x++) {
        const i = y * w + x;
        if (raw[i]) continue;
        if (pointInRing((x + 0.5) / w, (y + 0.5) / w, poly)) raw[i] = 1;
      }
    }
  }
  const out = new Uint8Array(w * w);
  for (let y = 1; y < w - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let all = 1;
      for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) if (!raw[(y + dy) * w + x + dx]) { all = 0; break; }
      out[y * w + x] = all;
    }
  }
  return out;
}

const maskCache = new Map<string, Uint8Array>();

/** Pure measurement on a square thickness grid. */
export function measureHighways(grid: Float32Array, map: HighwayMap, opts: HighwaysOptions): HighwaysMeasure {
  const w = Math.round(Math.sqrt(grid.length));
  if (w * w !== grid.length || w === 0) throw new Error(`highways: readback of ${grid.length} floats is not a square grid`);
  const nodes = map.foodNodes;
  const foods = nodes.map(([x, y]) => ({ x, y, r: opts.snapRadius }));
  const g = extractNetwork(grid, w, w, foods, { threshold: opts.threshold, thresholdLow: opts.thresholdLow });
  const score = scoreNetwork(g, nodes.map(([x, y]) => ({ x, y })));
  const key = `${map.id}/${w}`;
  let lit = maskCache.get(key);
  if (!lit) { lit = litMask(w, map.mask.polygons); maskCache.set(key, lit); }
  const { total, over } = lengthOverMask(g, lit, w);
  const sim = g.edges.length > 0 ? similarity(g, map.roads.graph, opts.bufferDish) : { aNearB: 0, bNearA: 0, f1: 0 };
  // Largest component's urban areas.
  const parent = Int32Array.from({ length: g.nodes.length }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (const e of g.edges) { const a = find(e.a); const b = find(e.b); if (a !== b) parent[a] = b; }
  const counts = new Map<number, number>();
  g.nodes.forEach((v, i) => { if (v.food >= 0) counts.set(find(i), (counts.get(find(i)) ?? 0) + 1); });
  let bestRoot = -1; let reached = 0;
  for (const [r, c] of counts) if (c > reached) { reached = c; bestRoot = r; }
  const on = new Set<number>();
  g.nodes.forEach((v, i) => { if (v.food >= 0 && find(i) === bestRoot) on.add(v.food); });
  const missing = map.nodes.filter((_, k) => !on.has(k)).map((n) => n.name);
  return { score, similarity: sim, waterFraction: total > 0 ? over / total : 0, reached, missing, graph: g };
}

/** Pass rule shared by the detector and the live level flow. */
export function highwaysPassed(m: HighwaysMeasure, opts: HighwaysOptions): boolean {
  return m.score.connected && m.waterFraction <= opts.maxWater;
}

const isMap = (v: unknown): v is HighwayMap => typeof v === 'object' && v !== null && Array.isArray((v as HighwayMap).foodNodes) && typeof (v as HighwayMap).roads === 'object';

export function detectHighways(input: DetectorInput): DetectorResult {
  const map = input.params.highwayMap;
  if (!isMap(map)) return { passed: false, value: 0, detail: 'params.highwayMap (a src/data/maps country) is required' };
  const o = highwaysOptions(input.params);
  let m: HighwaysMeasure;
  try { m = measureHighways(new Float32Array(input.data), map, o); } catch (e) { return { passed: false, value: 0, detail: e instanceof Error ? e.message : String(e) }; }
  const s = m.score;
  const f = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '-');
  const r = map.roads.metrics;
  const detail = `${map.id}: similarity F1 ${m.similarity.f1.toFixed(2)} (real near mold ${m.similarity.bNearA.toFixed(2)}, mold near real ${m.similarity.aNearB.toFixed(2)}); TL ${f(s.tl)} (real ${f(r.tl)}), MD ${f(s.md)} (real ${f(r.md)}), FT ${f(s.ft)} (real ${f(r.ft)}); lit ground ${(m.waterFraction * 100).toFixed(1)}% (limit ${(o.maxWater * 100).toFixed(0)}%); urban areas reached ${m.reached}/${map.nodes.length}${m.missing.length ? ` (missing ${m.missing.join(', ')})` : ''}`;
  return { passed: highwaysPassed(m, o), value: m.similarity.f1, detail };
}
