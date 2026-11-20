// Level 3 Tokyo data (Tero et al. 2010), built by tools/data/build-tokyo.ts.
// Positions are dish units (0 to 1 across the field; dish circle centre 0.5, 0.5, radius 0.47).
// Sources: towns digitised from Fig. 1A and placed at their OSM stations (approximate); light
// mask from Natural Earth (public domain); rail graph from OpenStreetMap (ODbL 1.0).
import type { Graph } from '../analysis/graph';
import raw from './tokyo.json';

export type Vec2 = [number, number];

export interface TokyoNode {
  id: string;
  name: string;
  /** Japanese name of the station the node sits on. */
  station: string;
  /** OSM node id of that station, or null when the fallback coordinate was used. */
  osmStation: number | null;
  lat: number;
  lon: number;
  x: number;
  y: number;
  /** Dot centre in the 600 dpi scan of Fig. 1A (830 px = 17 cm), for provenance. */
  figPx: Vec2;
  approximate: true;
  hub?: true;
  /** Food sources this node stands for (Tokyo aggregates seven). */
  weight: number;
}

export interface TokyoMetrics { tl: number; md: number; ft: number; alpha: number; connected: boolean; links: number; bridges: number }

export interface TokyoData {
  id: string;
  title: string;
  citation: string;
  approximate: boolean;
  notes: string[];
  dishMm: number;
  mmPerUnit: number;
  kmPerUnit: number;
  kmPerMm: number;
  projection: { type: 'equirectangular'; lat0: number; lon0: number; kmPerDegLon: number; kmPerDegLat: number; centerKm: Vec2; kmPerUnit: number };
  hub: string;
  hubWeight: number;
  nodes: TokyoNode[];
  foodNodes: Vec2[];
  mask: { channel: 'light'; value: number; mode: 'max'; source: string; polygons: Vec2[][] };
  rail: {
    source: string;
    licence: string;
    graph: Graph;
    /** Metrics with edge lengths along the track. */
    metrics: TokyoMetrics;
    /** Metrics with straight links between nodes, as the paper draws the rail network (Fig. 2D). */
    metricsChord: TokyoMetrics;
    paper: { tl: number; md: number; ft: number };
  };
}

export const TOKYO = raw as unknown as TokyoData;

/** Light painters for the sea and lakes (FieldPainter shape). */
export function tokyoMaskPainters(data: TokyoData = TOKYO): { channel: 'light'; shape: { polygon: Vec2[] }; value: number; mode: 'max' }[] {
  return data.mask.polygons.map((polygon) => ({ channel: 'light', shape: { polygon }, value: data.mask.value, mode: 'max' }));
}

/** Project a real coordinate into dish units with the level's projection. */
export function tokyoProject(lat: number, lon: number, data: TokyoData = TOKYO): Vec2 {
  const p = data.projection;
  const kx = (lon - p.lon0) * p.kmPerDegLon;
  const ky = (p.lat0 - lat) * p.kmPerDegLat;
  return [0.5 + (kx - p.centerKm[0]) / p.kmPerUnit, 0.5 + (ky - p.centerKm[1]) / p.kmPerUnit];
}
