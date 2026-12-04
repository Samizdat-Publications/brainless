// Level 4 (Highways) map data, built by tools/data/build-highways.ts: for each country the major
// urban areas as food nodes, a light mask (everything outside the mainland, plus big lakes), and
// the real motorway and trunk network between the urban areas as a Graph with its Tero metrics.
// Positions are dish units (0 to 1 across the field; dish circle centre 0.5, 0.5, radius 0.47).
// Sources: Natural Earth (public domain) for places, outlines and lakes; roads from OpenStreetMap
// (ODbL 1.0) or, where `roads.fallback` is true, Natural Earth 1:10m roads.
// The JSON files are loaded lazily, one per country, so the campaign bundle stays small.
import type { Graph } from '../../analysis/graph';

export type Vec2 = [number, number];

export const HIGHWAY_COUNTRIES = ['uk', 'usa', 'germany', 'italy', 'spain'] as const;
export type HighwayCountryId = (typeof HIGHWAY_COUNTRIES)[number];

export interface HighwayNode {
  id: string;
  name: string;
  lat: number;
  lon: number;
  x: number;
  y: number;
  /** Natural Earth pop_max (metropolitan population). */
  pop: number;
  /** Inoculation point (the capital, as in the papers). */
  capital?: true;
  /** Smaller places folded into this urban area. */
  merged?: string[];
  /** Moved inland by this many km because the 1:10m coastline put it in the sea. */
  nudgedKm?: number;
}

export interface HighwayMetrics { tl: number; md: number; ft: number; alpha: number; connected: boolean; links: number; bridges: number }

export interface BaselineScore {
  /** Buffer-overlap F1 against the real network (bufferDish). */
  f1: number;
  realNear: number;
  near: number;
  tl: number;
  md: number;
  ft: number;
}

export interface HighwayMap {
  id: HighwayCountryId;
  title: string;
  country: string;
  /** The survey paper (Adamatzky et al. 2013). */
  citation: string;
  countryPaper: { citation: string; nodes: number; region: string };
  approximate: boolean;
  notes: string[];
  dishMm: number;
  mmPerUnit: number;
  kmPerUnit: number;
  kmPerMm: number;
  projection: { type: 'laea'; lat0: number; lon0: number; radiusKm: number; centerKm: Vec2; kmPerUnit: number };
  /** Id of the capital node. */
  capital: string;
  nodes: HighwayNode[];
  foodNodes: Vec2[];
  mask: { channel: 'light'; value: number; mode: 'max'; source: string; polygons: Vec2[][] };
  roads: {
    source: string;
    licence: string;
    /** True when Natural Earth roads stood in for OpenStreetMap. */
    fallback: boolean;
    gridKm: number;
    /** Motorway and trunk roads between the urban areas (lengths along the road). */
    graph: Graph;
    metrics: HighwayMetrics;
    /** Same links drawn straight, as the papers draw their motorway graphs. */
    metricsChord: HighwayMetrics;
    /** Motorways only (may leave some urban areas off the network: see metrics.connected). */
    motorwayOnly: { graph: Graph; metrics: HighwayMetrics; metricsChord: HighwayMetrics };
  };
  /** Proximity graphs on the same nodes, scored against the real network. */
  baselines: { bufferDish: number; mst: BaselineScore; gabriel: BaselineScore; rng: BaselineScore };
  /** Map Lab regions: geography to draw on the agar (dish units): the outline, and coasts and lake shores. */
  geo?: { outline: Vec2[][]; shores: Vec2[][] };
}

const loaders: Record<HighwayCountryId, () => Promise<{ default: unknown }>> = {
  uk: () => import('./uk.json'),
  usa: () => import('./usa.json'),
  germany: () => import('./germany.json'),
  italy: () => import('./italy.json'),
  spain: () => import('./spain.json'),
};

const cache = new Map<HighwayCountryId, HighwayMap>();

/** Loads one country's map (cached after the first call). */
export async function loadHighwayMap(id: HighwayCountryId): Promise<HighwayMap> {
  const hit = cache.get(id);
  if (hit) return hit;
  const mod = await loaders[id]();
  const map = mod.default as HighwayMap;
  cache.set(id, map);
  return map;
}

/** Light painters for the mask (FieldPainter shape, as tokyoMaskPainters). */
export function highwayMaskPainters(map: HighwayMap): { channel: 'light'; shape: { polygon: Vec2[] }; value: number; mode: 'max' }[] {
  return map.mask.polygons.map((polygon) => ({ channel: 'light', shape: { polygon }, value: map.mask.value, mode: 'max' }));
}

/** Projects a real coordinate into dish units with the map's projection (Lambert azimuthal equal-area). */
export function highwayProject(map: HighwayMap, lat: number, lon: number): Vec2 {
  const p = map.projection;
  const r = Math.PI / 180;
  const phi = lat * r;
  const dl = (lon - p.lon0) * r;
  const s0 = Math.sin(p.lat0 * r);
  const c0 = Math.cos(p.lat0 * r);
  const k = Math.sqrt(2 / (1 + s0 * Math.sin(phi) + c0 * Math.cos(phi) * Math.cos(dl)));
  const x = p.radiusKm * k * Math.cos(phi) * Math.sin(dl);
  const y = -p.radiusKm * k * (c0 * Math.sin(phi) - s0 * Math.cos(phi) * Math.cos(dl));
  return [0.5 + (x - p.centerKm[0]) / p.kmPerUnit, 0.5 + (y - p.centerKm[1]) / p.kmPerUnit];
}
