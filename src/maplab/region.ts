// Map Lab regions (M6 task 2): the projection from any window on Earth into dish units, and the
// rule that turns a region's cities into oat flakes. Pure functions, no I/O, no GPU, so the region
// picker, the daily challenge, the offline data builders and the tests share one implementation.
//
// Projection: Lambert azimuthal equal-area (Snyder 1987, spherical form) about the window centre,
// y down and north up, the same projection tools/data/build-highways.ts used for the Level 4 maps
// (the tests reproduce the stored UK and USA node positions from their lat and lon to check that).
// Equal-area keeps the mold's growth per square km the same everywhere in a region.
//
// Dish units: 0 to 1 across the field, dish circle centre (0.5, 0.5), radius 0.47. A region window
// of radius R km fills `fit` of the dish radius (default 0.9, as the Level 4 maps), so
// kmPerUnit = R / (0.47 * fit).

export type LatLon = { lat: number; lon: number };
export type Vec2 = [number, number];

export const EARTH_KM = 6371.0088;
export const DISH_RADIUS_UNITS = 0.47;
export const DISH_CENTRE: Vec2 = [0.5, 0.5];
/** The physical dish the field shows (mm across the dish circle), as the Level 4 maps. */
export const DISH_MM = 170;
export const MM_PER_UNIT = DISH_MM / (2 * DISH_RADIUS_UNITS);

const RAD = Math.PI / 180;

export interface Laea {
  lat0: number;
  lon0: number;
  /** Forward: km east (x) and km south (y) of the centre. */
  toKm(lat: number, lon: number): Vec2;
  /** Inverse of toKm. Returns NaN for points beyond the antipode circle. */
  toGeo(xKm: number, yKm: number): LatLon;
}

/** Spherical Lambert azimuthal equal-area about (lat0, lon0), y down (south positive). */
export function laea(lat0: number, lon0: number, radiusKm = EARTH_KM): Laea {
  const sinP0 = Math.sin(lat0 * RAD);
  const cosP0 = Math.cos(lat0 * RAD);
  return {
    lat0,
    lon0,
    toKm(lat: number, lon: number): Vec2 {
      const p = lat * RAD;
      const dl = (lon - lon0) * RAD;
      const k = Math.sqrt(2 / (1 + sinP0 * Math.sin(p) + cosP0 * Math.cos(p) * Math.cos(dl)));
      return [radiusKm * k * Math.cos(p) * Math.sin(dl), -radiusKm * k * (cosP0 * Math.sin(p) - sinP0 * Math.cos(p) * Math.cos(dl))];
    },
    toGeo(xKm: number, yKm: number): LatLon {
      const x = xKm;
      const y = -yKm; // north positive for Snyder's formulas
      const rho = Math.hypot(x, y);
      if (rho === 0) return { lat: lat0, lon: lon0 };
      const s = rho / (2 * radiusKm);
      if (s > 1) return { lat: NaN, lon: NaN };
      const c = 2 * Math.asin(s);
      const sinC = Math.sin(c);
      const cosC = Math.cos(c);
      const lat = Math.asin(Math.max(-1, Math.min(1, cosC * sinP0 + (y * sinC * cosP0) / rho))) / RAD;
      let lon = lon0 + Math.atan2(x * sinC, rho * cosP0 * cosC - y * sinP0 * sinC) / RAD;
      lon = ((((lon + 180) % 360) + 360) % 360) - 180;
      return { lat, lon };
    },
  };
}

/** A Map Lab window: a circle on the ground that the dish circle shows. */
export interface RegionWindow {
  /** Window centre. */
  lat: number;
  lon: number;
  /** Ground radius shown inside `fit` of the dish radius. */
  radiusKm: number;
  /** Fraction of the dish radius the window fills (default 0.9). */
  fit?: number;
  /** Display name, when the window came from a named region. */
  name?: string;
}

export interface RegionProjection {
  window: Required<Omit<RegionWindow, 'name'>> & { name?: string };
  laea: Laea;
  kmPerUnit: number;
  /** Ground km per printed or displayed dish mm. */
  kmPerMm: number;
  toDish(lat: number, lon: number): Vec2;
  toGeo(x: number, y: number): LatLon;
  /** True when the dish point is inside the dish circle, less `marginUnits`. */
  inDish(p: Vec2, marginUnits?: number): boolean;
}

export function regionProjection(w: RegionWindow): RegionProjection {
  if (!(w.radiusKm > 0)) throw new Error('regionProjection: radiusKm must be positive');
  if (!(Math.abs(w.lat) <= 90)) throw new Error('regionProjection: lat out of range');
  const fit = w.fit ?? 0.9;
  if (!(fit > 0 && fit <= 1)) throw new Error('regionProjection: fit must be in (0, 1]');
  // A window bigger than a quarter of the globe distorts too much to read as a map.
  if (w.radiusKm > 5000) throw new Error('regionProjection: radiusKm above 5000 km is not supported');
  const proj = laea(w.lat, w.lon);
  const kmPerUnit = w.radiusKm / (DISH_RADIUS_UNITS * fit);
  return {
    window: { lat: w.lat, lon: w.lon, radiusKm: w.radiusKm, fit, name: w.name },
    laea: proj,
    kmPerUnit,
    kmPerMm: kmPerUnit / MM_PER_UNIT,
    toDish(lat: number, lon: number): Vec2 {
      const [x, y] = proj.toKm(lat, lon);
      return [0.5 + x / kmPerUnit, 0.5 + y / kmPerUnit];
    },
    toGeo(x: number, y: number): LatLon {
      return proj.toGeo((x - 0.5) * kmPerUnit, (y - 0.5) * kmPerUnit);
    },
    inDish(p: Vec2, marginUnits = 0): boolean {
      return Math.hypot(p[0] - 0.5, p[1] - 0.5) <= DISH_RADIUS_UNITS - marginUnits;
    },
  };
}

/** Great-circle distance in km (haversine). */
export function haversineKm(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

// ------------------------------------------------------------------------------- cities to oats

export interface City extends LatLon {
  name: string;
  /** Metropolitan population (Natural Earth pop_max or GeoNames population). */
  pop: number;
  /** Optional id (GeoNames id, Natural Earth ne_id). */
  id?: string;
}

export interface Oat {
  name: string;
  /** Dish position. */
  x: number;
  y: number;
  /** Oat flake radius in dish units (scales with log population). */
  r: number;
  pop: number;
  /** Smaller places folded into this one. */
  merged: string[];
  /** The biggest city in the region (the inoculation point, as the papers put it at the capital). */
  inoculate?: true;
}

export interface OatOptions {
  /** Cities below this population are ignored (default 100000). */
  popMin: number;
  /** Cities within this ground distance of a bigger one merge into it (default 25 km, as Level 4). */
  mergeKm: number;
  /** At most this many oats, biggest first (default 40, about the paper's 36 Tokyo towns). */
  maxOats: number;
  /** Minimum oat spacing in dish units after merging (default 0.035, about 6 dish mm). */
  minSpacing: number;
  /** Keep oats this far inside the dish rim, in dish units (default 0.02). */
  rimMargin: number;
  /** Oat radius range in dish units, by log population (defaults 0.008 to 0.016). */
  rMin: number;
  rMax: number;
  /**
   * Optional ground test (dish point to true when lit, for example water). A lit city is moved to the
   * nearest unlit point within `nudgeKm`, or dropped.
   */
  isLit?: (p: Vec2) => boolean;
  nudgeKm: number;
}

export const DEFAULT_OAT_OPTIONS: OatOptions = {
  popMin: 100_000,
  mergeKm: 25,
  maxOats: 40,
  minSpacing: 0.035,
  rimMargin: 0.02,
  rMin: 0.008,
  rMax: 0.016,
  nudgeKm: 10,
};

export interface OatResult {
  oats: Oat[];
  /** Cities dropped, with the reason (for the region picker's notes and the tests). */
  dropped: { name: string; reason: 'small' | 'outside' | 'water' | 'crowded' | 'cap' }[];
}

/**
 * Turns a region's cities into oat flakes: filter by population and the dish circle, merge nearby
 * places into the biggest (ground distance), keep the biggest `maxOats` that are at least
 * `minSpacing` apart in the dish, nudge lit (water) cities inland, and size each oat by log
 * population. Deterministic for a given input order (ties broken by name).
 */
export function citiesToOats(cities: readonly City[], proj: RegionProjection, options: Partial<OatOptions> = {}): OatResult {
  const o: OatOptions = { ...DEFAULT_OAT_OPTIONS, ...options };
  const dropped: OatResult['dropped'] = [];
  const sorted = cities
    .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon) && Number.isFinite(c.pop))
    .slice()
    .sort((a, b) => b.pop - a.pop || a.name.localeCompare(b.name));

  interface Cand { city: City; p: Vec2; merged: string[] }
  const kept: Cand[] = [];
  for (const c of sorted) {
    if (c.pop < o.popMin) { dropped.push({ name: c.name, reason: 'small' }); continue; }
    const p = proj.toDish(c.lat, c.lon);
    if (!proj.inDish(p, o.rimMargin)) { dropped.push({ name: c.name, reason: 'outside' }); continue; }
    const near = kept.find((k) => haversineKm(k.city, c) < o.mergeKm);
    if (near) { near.merged.push(c.name); continue; }
    kept.push({ city: c, p, merged: [] });
  }

  // Water: nudge inland along rings of increasing radius, or drop.
  const dry: Cand[] = [];
  for (const k of kept) {
    if (!o.isLit || !o.isLit(k.p)) { dry.push(k); continue; }
    const moved = nudgeInland(k.p, o.isLit, o.nudgeKm / proj.kmPerUnit);
    if (moved && proj.inDish(moved, o.rimMargin)) dry.push({ ...k, p: moved });
    else dropped.push({ name: k.city.name, reason: 'water' });
  }

  // Spacing and cap, biggest first.
  const out: Cand[] = [];
  for (const k of dry) {
    if (out.length >= o.maxOats) { dropped.push({ name: k.city.name, reason: 'cap' }); continue; }
    const crowd = out.find((q) => Math.hypot(q.p[0] - k.p[0], q.p[1] - k.p[1]) < o.minSpacing);
    if (crowd) { crowd.merged.push(k.city.name, ...k.merged); dropped.push({ name: k.city.name, reason: 'crowded' }); continue; }
    out.push(k);
  }

  const pops = out.map((k) => Math.log10(Math.max(1, k.city.pop)));
  const lo = Math.min(...pops);
  const hi = Math.max(...pops);
  const oats: Oat[] = out.map((k, i) => {
    const t = hi > lo ? (pops[i]! - lo) / (hi - lo) : 1;
    const oat: Oat = { name: k.city.name, x: k.p[0], y: k.p[1], r: o.rMin + t * (o.rMax - o.rMin), pop: k.city.pop, merged: k.merged };
    if (i === 0) oat.inoculate = true;
    return oat;
  });
  return { oats, dropped };
}

/** Nearest unlit point to p within maxUnits (rings of 24 directions), or null. */
export function nudgeInland(p: Vec2, isLit: (q: Vec2) => boolean, maxUnits: number, steps = 20): Vec2 | null {
  for (let s = 1; s <= steps; s++) {
    const r = (s / steps) * maxUnits;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI;
      const q: Vec2 = [p[0] + r * Math.cos(a), p[1] + r * Math.sin(a)];
      if (!isLit(q)) return q;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------- terrain light

export interface TerrainLightOptions {
  /** Light from slope starts at this slope in degrees (default 4) and saturates at slopeFull (default 25). */
  slopeStart: number;
  slopeFull: number;
  /** Light from elevation starts at elevStart m (default 1000) and saturates at elevFull m (default 3000). */
  elevStart: number;
  elevFull: number;
  /** Weight of slope vs elevation in the max (default 1 and 0.8). */
  slopeWeight: number;
  elevWeight: number;
  /** Water (elevation at or below 0 with the water flag, or the flag alone) is fully lit. */
  waterLight: number;
}

export const DEFAULT_TERRAIN_LIGHT: TerrainLightOptions = {
  slopeStart: 4,
  slopeFull: 25,
  elevStart: 1000,
  elevFull: 3000,
  slopeWeight: 1,
  elevWeight: 0.8,
  waterLight: 1,
};

const smooth = (e0: number, e1: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/**
 * DESIGN: "terrain becomes light (the mold avoids light)". Turns an elevation grid (metres, row-major
 * n x n over the dish field, cell size cellKm on the ground) and an optional water flag grid into a
 * light grid 0..1: steep ground and high ground are lit, so the mold routes along valleys and
 * passes the way roads do; water is fully lit. Light is the max of the slope and elevation terms.
 */
export function terrainLight(elev: Float32Array, n: number, cellKm: number, water?: Uint8Array, options: Partial<TerrainLightOptions> = {}): Float32Array {
  if (elev.length !== n * n) throw new Error('terrainLight: elevation grid is not n x n');
  const o: TerrainLightOptions = { ...DEFAULT_TERRAIN_LIGHT, ...options };
  const out = new Float32Array(n * n);
  const cellM = cellKm * 1000;
  const at = (x: number, y: number): number => elev[Math.min(n - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))]!;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (water && water[i]) { out[i] = o.waterLight; continue; }
      // Central differences (one-sided at the edges by clamping).
      const gx = (at(x + 1, y) - at(x - 1, y)) / (2 * cellM);
      const gy = (at(x, y + 1) - at(x, y - 1)) / (2 * cellM);
      const slopeDeg = Math.atan(Math.hypot(gx, gy)) / RAD;
      const s = o.slopeWeight * smooth(o.slopeStart, o.slopeFull, slopeDeg);
      const e = o.elevWeight * smooth(o.elevStart, o.elevFull, elev[i]!);
      out[i] = Math.min(1, Math.max(s, e));
    }
  }
  return out;
}
