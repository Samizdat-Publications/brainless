// physarum.maplab: D12, Map Lab sanity (QA.md section 1). For a Map Lab region (the UK and USA at
// minimum), the mold's network must look like the real motorway network more than a random network on
// the same urban areas does, by a clear margin, and must stay inside the land mask.
//
// Input: the region's thickness readback (the export's R channel, block-reduced to a square f32 grid),
// as for physarum.highways. The region's map (src/data/maps/<id>.json, a HighwayMap) comes in
// params.highwayMap.
//
// Measures with measureHighways (extraction with the urban areas as food nodes, Tero metrics, water
// fraction on the eroded light mask, buffer-overlap F1 against the real network), then draws a seeded
// random-network baseline on the same food nodes with the same total length as the extracted network
// (src/analysis/baseline): random spanning tree plus random extra chords, chords touching lit ground
// rejected unless the tree needs them. Each random network is scored with the same similarity at the
// same bufferDish.
//
// Passes when every urban area sits on one connected network, at most `maxWater` of its length lies on
// lit ground, and the mold's F1 clears the baseline: F1 >= mean + max(marginK * std, marginAbs).
//
// Params (scenario `params` or the level's detector params), on top of the highways params
// (highwayMap, bufferDish, maxWater, snapRadius, threshold, thresholdLow; see highways.ts):
//   baselineN         random networks drawn (default 64)
//   baselineSeed      baseline PRNG seed (default 1; fixed, not the run seed, so baselines compare)
//   baselineLocality  bias towards short chords, weight d^-locality (default 2, so the random networks spend
//                     about the same length as the mold: Stewart's ruling 2026-11-20, see docs/maplab/D12_NOTES.md)
//   baselineAvoidLit  reject random chords that touch lit ground (default true)
//   marginK           standard deviations above the baseline mean (default 2)
//   marginAbs         absolute F1 floor above the baseline mean (default 0.05)

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { beatsBaseline, randomBaseline, type BaselineDistribution, type BaselineVerdict } from '../../../analysis/baseline';
import type { HighwayMap } from '../../../data/maps/index';
import { highwaysOptions, litMask, measureHighways, type HighwaysMeasure, type HighwaysOptions } from './highways';

export const MAPLAB_ID = 'physarum.maplab';

export interface MapLabOptions extends HighwaysOptions {
  baselineN: number;
  baselineSeed: number;
  baselineLocality: number;
  baselineAvoidLit: boolean;
  marginK: number;
  marginAbs: number;
}

export interface MapLabMeasure {
  highways: HighwaysMeasure;
  baseline: BaselineDistribution;
  verdict: BaselineVerdict;
  /** Total length of the extracted network (dish units), the baseline's length budget. */
  networkLength: number;
  /**
   * Fraction of the mold's length that lies near a real road (similarity aNearB, precision). A bonus stat for
   * the poster and the results plate only; it does not decide the pass.
   */
  roadOverlap: number;
}

const num = (p: Readonly<Record<string, unknown>>, k: string, def: number): number => {
  const v = p[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : def;
};

export function mapLabOptions(params: Readonly<Record<string, unknown>>): MapLabOptions {
  return {
    ...highwaysOptions(params),
    baselineN: Math.max(1, Math.round(num(params, 'baselineN', 64))),
    baselineSeed: num(params, 'baselineSeed', 1),
    baselineLocality: num(params, 'baselineLocality', 2),
    baselineAvoidLit: params.baselineAvoidLit !== false,
    marginK: num(params, 'marginK', 2),
    marginAbs: num(params, 'marginAbs', 0.05),
  };
}

const litCache = new Map<string, Uint8Array>();

/** Lit-ground predicate on the w x w grid (the same eroded mask the water fraction uses). */
export function litPredicate(map: HighwayMap, w: number): (x: number, y: number) => boolean {
  const key = `${map.id}/${w}`;
  let lit = litCache.get(key);
  if (!lit) { lit = litMask(w, map.mask.polygons); litCache.set(key, lit); }
  const m = lit;
  return (x, y) => {
    const cx = Math.floor(x * w); const cy = Math.floor(y * w);
    return cx < 0 || cy < 0 || cx >= w || cy >= w || m[cy * w + cx] === 1;
  };
}

/** Pure measurement on a square w x w thickness grid. */
export function measureMapLabSanity(grid: Float32Array, w: number, map: HighwayMap, opts: MapLabOptions): MapLabMeasure {
  if (w <= 0 || w * w !== grid.length) throw new Error(`maplab: readback of ${grid.length} floats is not a ${w} x ${w} grid`);
  const highways = measureHighways(grid, map, opts);
  const networkLength = highways.graph.edges.reduce((s, e) => s + e.length, 0);
  const points = map.foodNodes.map(([x, y]) => ({ x, y }));
  const baseline = randomBaseline(points, map.roads.graph, networkLength, {
    n: opts.baselineN,
    seed: opts.baselineSeed,
    bufferDish: opts.bufferDish,
    locality: opts.baselineLocality,
    ...(opts.baselineAvoidLit ? { forbidden: litPredicate(map, w) } : {}),
  });
  const verdict = beatsBaseline(highways.similarity.f1, baseline, { k: opts.marginK, absMargin: opts.marginAbs });
  return { highways, baseline, verdict, networkLength, roadOverlap: highways.similarity.aNearB };
}

/** Pass rule shared by the detector and any live Map Lab flow. */
export function mapLabPassed(m: MapLabMeasure, opts: MapLabOptions): boolean {
  return m.highways.score.connected && m.highways.waterFraction <= opts.maxWater && m.verdict.passed;
}

const isMap = (v: unknown): v is HighwayMap => typeof v === 'object' && v !== null && Array.isArray((v as HighwayMap).foodNodes) && typeof (v as HighwayMap).roads === 'object';

export function detectMapLabSanity(input: DetectorInput): DetectorResult {
  const map = input.params.highwayMap;
  if (!isMap(map)) return { passed: false, value: 0, detail: 'params.highwayMap (a src/data/maps region) is required' };
  const o = mapLabOptions(input.params);
  const grid = new Float32Array(input.data);
  const w = Math.round(Math.sqrt(grid.length));
  let m: MapLabMeasure;
  try { m = measureMapLabSanity(grid, w, map, o); } catch (e) { return { passed: false, value: 0, detail: e instanceof Error ? e.message : String(e) }; }
  const h = m.highways; const b = m.baseline; const v = m.verdict;
  const z = Number.isFinite(v.z) ? v.z.toFixed(1) : v.z > 0 ? 'inf' : '-inf';
  const detail = `${map.id}: f1 ${h.similarity.f1.toFixed(3)} vs random baseline mean ${b.mean.toFixed(3)} std ${b.std.toFixed(3)} (n ${b.scores.length}, max ${b.max.toFixed(3)}), z ${z}, percentile ${v.percentile.toFixed(0)}, needs ${v.threshold.toFixed(3)} (${v.passed ? 'beats' : 'does not beat'} baseline); water ${(h.waterFraction * 100).toFixed(1)}% (limit ${(o.maxWater * 100).toFixed(0)}%); urban areas reached ${h.reached}/${map.nodes.length}${h.missing.length ? ` (missing ${h.missing.join(', ')})` : ''}; road overlap ${(m.roadOverlap * 100).toFixed(0)}% (bonus stat, not scored)`;
  return { passed: mapLabPassed(m, o), value: h.similarity.f1, detail };
}
