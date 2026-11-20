// Light-mask builder shared by the map data builders (same tiling as build-tokyo.ts, made
// reusable): everything inside the dish circle that is not "land" is painted as light polygons of
// at most 32 vertices on a tile grid aligned to 1/256 of the field, and lakes inside the land are
// painted as their own pieces on the same grid. Even-odd filling of each polygon paints exactly
// the lit area, as the sim's painters and the look's mask expect.
import { type Pt, clipRingToBox, dedupeRing, ringArea, simplifyRing } from './geo.js';

export const MASK_CELL = 1 / 1024;
const MIN_TILE = 1 / 256;
const MAX_VERTS = 32;

export interface MaskOptions {
  /** Dish circle radius in dish units (centre 0.5, 0.5). */
  dishRadius: number;
}

function inDishBox(x0: number, y0: number, s: number, r: number): boolean {
  const cx = Math.max(x0, Math.min(0.5, x0 + s));
  const cy = Math.max(y0, Math.min(0.5, y0 + s));
  return Math.hypot(cx - 0.5, cy - 0.5) <= r + 0.002;
}

function bboxOf(r: readonly Pt[]): [number, number, number, number] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of r) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  return [minX, minY, maxX, maxY];
}

function piecesIn(rings: readonly { r: Pt[]; bb: [number, number, number, number] }[], x0: number, y0: number, s: number, tol: number): Pt[][] {
  const out: Pt[][] = [];
  for (const { r, bb } of rings) {
    if (bb[2] <= x0 || bb[0] >= x0 + s || bb[3] <= y0 || bb[1] >= y0 + s) continue;
    let c = dedupeRing(clipRingToBox(r, x0, y0, x0 + s, y0 + s));
    if (c.length < 3 || Math.abs(ringArea(c)) < 1e-12) continue;
    if (tol > 0) c = dedupeRing(simplifyRing(c, tol));
    if (c.length >= 3) out.push(c);
  }
  return out;
}

const onEdge = (p: Pt, x0: number, y0: number, s: number): boolean => {
  const e = 1e-12;
  return Math.abs(p[0] - x0) < e || Math.abs(p[0] - x0 - s) < e || Math.abs(p[1] - y0) < e || Math.abs(p[1] - y0 - s) < e;
};

function perim(p: Pt, x0: number, y0: number, s: number): number {
  const e = 1e-12;
  if (Math.abs(p[1] - y0) < e) return p[0] - x0;
  if (Math.abs(p[0] - x0 - s) < e) return s + (p[1] - y0);
  if (Math.abs(p[1] - y0 - s) < e) return 2 * s + (x0 + s - p[0]);
  return 3 * s + (y0 + s - p[1]);
}

function lightPolygon(land: Pt[][], x0: number, y0: number, s: number): Pt[] | null {
  const corners: Pt[] = [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]];
  const poly: Pt[] = [...corners, corners[0]!];
  for (const piece of land) {
    const k = piece.findIndex((p) => onEdge(p, x0, y0, s));
    if (k < 0) return null;
    const ring = [...piece.slice(k), ...piece.slice(0, k)];
    const t = perim(ring[0]!, x0, y0, s);
    const path: Pt[] = [];
    for (let c = 1; c < 4; c++) if (c * s < t) path.push(corners[c]!);
    poly.push(...path, ...ring, ring[0]!, ...path.slice().reverse(), corners[0]!);
  }
  return poly;
}

/** Light polygons: the dish outside `land`, plus `lakes` (all rings in dish units). */
export function buildLightMask(landRings: Pt[][], lakeRings: Pt[][], opts: MaskOptions): { outside: Pt[][]; lakes: Pt[][] } {
  const land = landRings.map((r) => ({ r, bb: bboxOf(r) }));
  const lakesIn = lakeRings.map((r) => ({ r, bb: bboxOf(r) }));
  const outside: Pt[][] = [];
  const lakes: Pt[][] = [];
  const R = opts.dishRadius;
  const tile = (x0: number, y0: number, s: number): void => {
    if (!inDishBox(x0, y0, s, R)) return;
    const pieces = piecesIn(land, x0, y0, s, 0);
    const area = pieces.reduce((a, r) => a + Math.abs(ringArea(r)), 0);
    if (pieces.length === 0) { outside.push([[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]]); return; }
    if (pieces.length === 1 && area >= s * s * (1 - 1e-9)) return;
    let poly = lightPolygon(pieces, x0, y0, s);
    if ((!poly || poly.length > MAX_VERTS) && s > MIN_TILE + 1e-12) {
      const h = s / 2;
      tile(x0, y0, h); tile(x0 + h, y0, h); tile(x0, y0 + h, h); tile(x0 + h, y0 + h, h);
      return;
    }
    for (let tol = MASK_CELL; (!poly || poly.length > MAX_VERTS) && tol < 64 * MASK_CELL; tol *= 1.5) poly = lightPolygon(piecesIn(land, x0, y0, s, tol), x0, y0, s);
    if (!poly || poly.length > MAX_VERTS) throw new Error(`tile ${x0},${y0},${s}: cannot fit the outline in ${MAX_VERTS} vertices`);
    outside.push(poly);
  };
  const lakeTile = (x0: number, y0: number, s: number): void => {
    if (!inDishBox(x0, y0, s, R)) return;
    const pieces = piecesIn(lakesIn, x0, y0, s, 0);
    if (pieces.length === 0) return;
    if (pieces.some((r) => r.length > MAX_VERTS) && s > MIN_TILE + 1e-12) {
      const h = s / 2;
      lakeTile(x0, y0, h); lakeTile(x0 + h, y0, h); lakeTile(x0, y0 + h, h); lakeTile(x0 + h, y0 + h, h);
      return;
    }
    for (let r of pieces) {
      for (let tol = MASK_CELL; r.length > MAX_VERTS; tol *= 1.5) r = dedupeRing(simplifyRing(r, tol));
      if (r.length >= 3) lakes.push(r);
    }
  };
  const TOP = 1 / 16;
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) tile(i * TOP, j * TOP, TOP);
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) lakeTile(i * TOP, j * TOP, TOP);
  return { outside, lakes };
}
