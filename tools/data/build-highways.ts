// Builds src/data/maps/<country>.json for Level 4, Highways (Adamatzky et al. 2013,
// "Are motorways rational from slime mould's point of view?", and the per-country papers):
//   - major urban areas as food nodes (Natural Earth populated places, pop_max over a per-country
//     threshold, nearby places merged into one urban area, mainland only),
//   - a light mask: everything in the dish outside the country's mainland, plus big lakes,
//     from Natural Earth 1:10m admin-0 countries and lakes, fitted inside the dish with a margin,
//   - the real motorway and trunk network between those cities from OpenStreetMap via the
//     Overpass API (tiled queries, cached), snapped to a grid, cut to town-to-town routes and
//     contracted to a Graph like Tokyo's rail, plus a motorway-only variant, with Tero metrics.
// Run: npx tsx tools/data/build-highways.ts [uk|usa|germany|italy|spain ...]
// Raw downloads are cached under assets/build/data/ (gitignored).
// Data: OpenStreetMap contributors, ODbL 1.0 (roads); Natural Earth, public domain.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { type Pt, dedupeRing, dist, pointInRing, polylineLength, ringArea, round, simplify, simplifyRing, welzlCircle } from './geo.js';
import { MASK_CELL, buildLightMask } from './mask.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE = resolve(ROOT, 'assets', 'build', 'data');
const ROAD_CACHE = resolve(CACHE, 'highways');
const OUT_DIR = resolve(ROOT, 'src', 'data', 'maps');
mkdirSync(ROAD_CACHE, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });

const DISH_MM = 170;
const DISH_RADIUS_UNITS = 0.47;
const FIT = 0.9;
const RING_TOL = 1; // mainland outline simplification, in mask cells (1/1024 of the field)
const TRUNK_COST = 3; // route cost multiplier on trunk roads // the mainland's enclosing circle sits at this fraction of the dish radius
const EARTH_KM = 6371.0088;

interface CountryCfg {
  id: string;
  name: string;
  a3: string;
  capital: string;
  capLat: number;
  capLon: number;
  popMin: number;
  mergeKm: number;
  ownKm: number;
  tileDeg: number;
  bbox: { s: number; w: number; n: number; e: number };
  paper: { citation: string; nodes: number; region: string };
  exclude?: string[];
}

const SURVEY = 'Adamatzky A, Akl S, Alonso-Sanz R, van Dessel W, Ibrahim Z, Ilachinski A, Jones J, Kayem AVDM, Martinez GJ, de Oliveira P, Prokopenko M, Schubert T, Sloot P, Strano E, Yang X-S. Are motorways rational from slime mould\'s point of view? Int J Parallel, Emergent and Distributed Systems 28(3):230-248 (2013). arXiv:1203.2851.';

const COUNTRIES: CountryCfg[] = [
  {
    id: 'uk', name: 'United Kingdom (Great Britain)', a3: 'GBR', capital: 'London', capLat: 51.5072, capLon: -0.1276,
    popMin: 400_000, mergeKm: 25, ownKm: 8, tileDeg: 3, bbox: { s: 49.8, w: -6.5, n: 59.0, e: 2.0 },
    paper: { citation: 'Adamatzky A, Jones J. Road planning with slime mould: if Physarum built motorways it would route M6/M74 through Newcastle. Int J Bifurcation and Chaos 20:3065-3084 (2010).', nodes: 10, region: 'UK' },
  },
  {
    id: 'usa', name: 'United States (lower 48)', a3: 'USA', capital: 'Washington, D.C.', capLat: 38.8951, capLon: -77.0364,
    popMin: 1_600_000, mergeKm: 60, ownKm: 15, tileDeg: 6, bbox: { s: 24.3, w: -125.0, n: 49.5, e: -66.8 },
    paper: { citation: 'Adamatzky A, Ilachinski A. Slimy interstates: slime mould imitates the USA interstates system. Complex Systems (2012).', nodes: 20, region: 'USA' },
  },
  {
    id: 'germany', name: 'Germany', a3: 'DEU', capital: 'Berlin', capLat: 52.5200, capLon: 13.4050,
    popMin: 300_000, mergeKm: 30, ownKm: 10, tileDeg: 3, bbox: { s: 47.2, w: 5.8, n: 55.1, e: 15.1 },
    paper: { citation: 'Adamatzky A, Schubert T. Schlauschleimer in Reichsautobahnen: slime mould imitates motorway network in Germany. Kybernetes 41:1050-1071 (2012).', nodes: 21, region: 'Germany' },
  },
  {
    id: 'italy', name: 'Italy (mainland)', a3: 'ITA', capital: 'Rome', capLat: 41.9028, capLon: 12.4964,
    popMin: 150_000, mergeKm: 30, ownKm: 8, tileDeg: 3, bbox: { s: 37.8, w: 6.6, n: 47.1, e: 18.6 },
    paper: { citation: 'Strano E, Adamatzky A, Jones J. Vie Physarale: evaluation of Roman roads with slime mould. Int J Nanotechnology and Molecular Computation (2011).', nodes: 11, region: 'Italy' },
  },
  {
    id: 'spain', name: 'Spain (mainland)', a3: 'ESP', capital: 'Madrid', capLat: 40.4168, capLon: -3.7038,
    popMin: 200_000, mergeKm: 30, ownKm: 8, tileDeg: 3, bbox: { s: 35.9, w: -9.4, n: 43.9, e: 3.4 },
    paper: { citation: 'Adamatzky A, Alonso-Sanz R. Rebuilding Iberian motorways with slime mould. BioSystems 105:89-100 (2011).', nodes: 23, region: 'Iberia (Spain and Portugal)' },
  },
];

// ---------------------------------------------------------------- downloads (cached)
async function fetchCached(path: string, get: () => Promise<Response>, accept?: (text: string) => boolean): Promise<string> {
  if (existsSync(path)) return readFileSync(path, 'utf8');
  let last = '';
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await get();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (accept && !accept(text)) throw new Error('rejected response');
      writeFileSync(path, text);
      return text;
    } catch (err) {
      last = String(err);
      console.warn(`  ${path.split(/[\\/]/).pop()}: attempt ${attempt} failed (${last})`);
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
  throw new Error(`could not download ${path}: ${last}`);
}
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
let overpassTurn = 0;
function overpass(query: string): () => Promise<Response> {
  return () => {
    const url = OVERPASS[overpassTurn++ % OVERPASS.length]!;
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'brainless-data-builder/0.1' },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(240_000),
    });
  };
}
const NE = (name: string) => () => fetch(`https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${name}.geojson`);

type Feature = { properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } };
type GeoJson = { features: Feature[] };
const countriesGj = JSON.parse(await fetchCached(resolve(CACHE, 'ne_10m_admin_0_countries.geojson'), NE('ne_10m_admin_0_countries'))) as GeoJson;
const placesGj = JSON.parse(await fetchCached(resolve(CACHE, 'ne_10m_populated_places_simple.geojson'), NE('ne_10m_populated_places_simple'))) as GeoJson;
const SOURCE: 'osm' | 'ne' = process.argv.includes('--source=ne') ? 'ne' : 'osm';
let roadsCache: GeoJson | null = null;
function roadsNe(): GeoJson {
  roadsCache ??= JSON.parse(readFileSync(resolve(CACHE, 'ne_10m_roads.geojson'), 'utf8')) as GeoJson;
  return roadsCache;
}
const lakesGj = JSON.parse(await fetchCached(resolve(CACHE, 'ne_10m_lakes.geojson'), NE('ne_10m_lakes'))) as GeoJson;

interface Score { tl: number; md: number; ft: number; alpha: number; connected: boolean; links: number; bridges: number }
interface GNode { x: number; y: number; food: number }
interface GEdge { a: number; b: number; length: number; path?: [number, number][] }
interface G { nodes: GNode[]; edges: GEdge[] }
const metricsMod = (await import(pathToFileURL(resolve(ROOT, 'src', 'analysis', 'metrics.ts')).href)) as { computeMetrics: (g: G) => Score };
const proxMod = (await import(pathToFileURL(resolve(ROOT, 'src', 'analysis', 'proximity.ts')).href)) as {
  mstGraph: (p: { x: number; y: number }[]) => G; gabrielGraph: (p: { x: number; y: number }[]) => G; rngGraph: (p: { x: number; y: number }[]) => G;
  similarity: (a: G, b: G, d: number) => { bNearA: number; aNearB: number; f1: number };
};
const pick = (m: Score) => ({ tl: round(m.tl, 4), md: round(m.md, 4), ft: round(m.ft, 4), alpha: round(m.alpha, 4), connected: m.connected, links: m.links, bridges: m.bridges });

// ---------------------------------------------------------------- min-heap
class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size(): number { return this.k.length; }
  push(key: number, val: number): void {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!; v[i] = v[p]!; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): [number, number] {
    const k = this.k, v = this.v;
    const top: [number, number] = [k[0]!, v[0]!];
    const lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        let mk = lk;
        if (l < k.length && k[l]! < mk) { m = l; mk = k[l]!; }
        if (r < k.length && k[r]! < mk) m = r;
        if (m === i) break;
        k[i] = k[m]!; v[i] = v[m]!; i = m;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

// ---------------------------------------------------------------- one country
async function buildCountry(cfg: CountryCfg): Promise<void> {
  console.log(`\n== ${cfg.name}`);
  // ---- mainland polygon: the country polygon that contains the capital
  const feat = countriesGj.features.find((f) => f.properties.ADM0_A3 === cfg.a3);
  if (!feat) throw new Error(`no country ${cfg.a3}`);
  const polys = feat.geometry.type === 'Polygon' ? [feat.geometry.coordinates as number[][][]] : (feat.geometry.coordinates as number[][][][]);
  const mainland = polys.find((p) => pointInRing([cfg.capLon, cfg.capLat], p[0]!.map((q) => [q[0]!, q[1]!] as Pt)));
  if (!mainland) throw new Error(`${cfg.id}: no polygon holds the capital`);
  const ringLL: Pt[] = mainland[0]!.map((q) => [q[0]!, q[1]!]); // [lon, lat]

  // ---- projection: Lambert azimuthal equal-area about the mainland's bbox centre (y down, north up)
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lo, la] of ringLL) { minLon = Math.min(minLon, lo); maxLon = Math.max(maxLon, lo); minLat = Math.min(minLat, la); maxLat = Math.max(maxLat, la); }
  const lat0 = (minLat + maxLat) / 2;
  const lon0 = (minLon + maxLon) / 2;
  const r = Math.PI / 180;
  const sinP0 = Math.sin(lat0 * r), cosP0 = Math.cos(lat0 * r);
  const toKm = (lat: number, lon: number): Pt => {
    const p = lat * r, dl = (lon - lon0) * r;
    const k = Math.sqrt(2 / (1 + sinP0 * Math.sin(p) + cosP0 * Math.cos(p) * Math.cos(dl)));
    return [EARTH_KM * k * Math.cos(p) * Math.sin(dl), -EARTH_KM * k * (cosP0 * Math.sin(p) - sinP0 * Math.cos(p) * Math.cos(dl))];
  };
  const ringKm = ringLL.map(([lo, la]) => toKm(la, lo));
  const mec = welzlCircle(ringKm);
  const KM_PER_UNIT = mec.r / (DISH_RADIUS_UNITS * FIT);
  const MM_PER_UNIT = DISH_MM / (2 * DISH_RADIUS_UNITS);
  const kmToDish = (p: Pt): Pt => [0.5 + (p[0] - mec.c[0]) / KM_PER_UNIT, 0.5 + (p[1] - mec.c[1]) / KM_PER_UNIT];
  const geoToDish = (lat: number, lon: number): Pt => kmToDish(toKm(lat, lon));
  const ringDish = dedupeRing(simplifyRing(dedupeRing(ringKm.map(kmToDish)), RING_TOL * MASK_CELL));
  if (ringArea(ringDish) === 0) throw new Error('empty ring');

  // inside test on a raster of the mainland (dish units), dilated by 2 cells for roads on the coast
  const RS = 2048;
  const inside = new Uint8Array(RS * RS);
  {
    for (let j = 0; j < RS; j++) {
      const y = (j + 0.5) / RS;
      const xs: number[] = [];
      for (let i = 0, k = ringDish.length - 1; i < ringDish.length; k = i++) {
        const a = ringDish[k]!, b = ringDish[i]!;
        if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
      xs.sort((p, q) => p - q);
      for (let t = 0; t + 1 < xs.length; t += 2) {
        const i0 = Math.max(0, Math.ceil(xs[t]! * RS - 0.5)), i1 = Math.min(RS - 1, Math.floor(xs[t + 1]! * RS - 0.5));
        for (let i = i0; i <= i1; i++) inside[j * RS + i] = 1;
      }
    }
  }
  const insideD = new Uint8Array(RS * RS);
  const DIL = 3;
  for (let j = 0; j < RS; j++) for (let i = 0; i < RS; i++) {
    if (!inside[j * RS + i]) continue;
    for (let dj = -DIL; dj <= DIL; dj++) for (let di = -DIL; di <= DIL; di++) {
      const jj = j + dj, ii = i + di;
      if (jj >= 0 && jj < RS && ii >= 0 && ii < RS) insideD[jj * RS + ii] = 1;
    }
  }
  const isIn = (p: Pt, grid = insideD): boolean => {
    const i = Math.floor(p[0] * RS), j = Math.floor(p[1] * RS);
    return i >= 0 && j >= 0 && i < RS && j < RS && grid[j * RS + i] === 1;
  };

  // ---- lakes inside the mainland (big ones only)
  const lakeRings: Pt[][] = [];
  for (const f of lakesGj.features) {
    const lp = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as number[][][]] : f.geometry.type === 'MultiPolygon' ? (f.geometry.coordinates as number[][][][]) : [];
    for (const poly of lp) {
      const outer = poly[0];
      if (!outer) continue;
      const ring = dedupeRing(outer.map(([lo, la]) => geoToDish(la!, lo!)));
      if (ring.length < 3 || Math.abs(ringArea(ring)) < 6e-5) continue; // small lakes (under about 2 dish mm squared) are skipped
      if (!ring.some((p) => isIn(p, inside))) continue;
      lakeRings.push(dedupeRing(simplifyRing(ring, 0.3 * MASK_CELL)));
    }
  }
  const mask = buildLightMask([ringDish], lakeRings, { dishRadius: DISH_RADIUS_UNITS });
  const maskPolys = [...mask.outside, ...mask.lakes];
  const isLit = (p: Pt): boolean => maskPolys.some((q) => pointInRing(p, q));

  // ---- cities: Natural Earth populated places over the threshold, merged into urban areas
  interface City { name: string; lat: number; lon: number; pop: number; capital: boolean; merged: string[] }
  const raw = placesGj.features
    .map((f) => f.properties)
    .filter((p) => p.adm0_a3 === cfg.a3 && Number(p.pop_max) >= cfg.popMin)
    .map((p) => ({ name: String(p.name).replace(/[^\p{L}\p{N} .,'-]/gu, '').replace(/\s+/g, ' ').trim(), lat: Number(p.latitude), lon: Number(p.longitude), pop: Number(p.pop_max) }))
    .filter((c) => isIn(geoToDish(c.lat, c.lon), insideD))
    .sort((a, b) => b.pop - a.pop);
  const cities: City[] = [];
  for (const c of raw) {
    const near = cities.find((k) => dist(toKm(k.lat, k.lon), toKm(c.lat, c.lon)) < cfg.mergeKm);
    if (near) { near.merged.push(c.name); continue; }
    cities.push({ ...c, capital: false, merged: [] });
  }
  const cap = cities.reduce((best, c) => (dist(toKm(c.lat, c.lon), toKm(cfg.capLat, cfg.capLon)) < dist(toKm(best.lat, best.lon), toKm(cfg.capLat, cfg.capLon)) ? c : best));
  cap.capital = true;
  const cityDish = cities.map((c) => geoToDish(c.lat, c.lon));
  const cityKm = cities.map((c) => toKm(c.lat, c.lon));
  // coastal city in the lit area: move to the nearest unlit point within 10 km
  const nudgedKm = cities.map(() => 0);
  cities.forEach((c, i) => {
    if (!isLit(cityDish[i]!)) return;
    for (let rKm = 0.5; rKm <= 10; rKm += 0.5) {
      for (let k = 0; k < 72; k++) {
        const a = (k / 72) * 2 * Math.PI;
        const q: Pt = [cityDish[i]![0] + ((rKm / KM_PER_UNIT) * Math.cos(a)), cityDish[i]![1] + ((rKm / KM_PER_UNIT) * Math.sin(a))];
        if (!isLit(q)) {
          // one more cell inland
          const v: Pt = [q[0] - cityDish[i]![0], q[1] - cityDish[i]![1]];
          const l = Math.hypot(v[0], v[1]);
          const q2: Pt = [q[0] + (v[0] / l) * MASK_CELL, q[1] + (v[1] / l) * MASK_CELL];
          cityDish[i] = isLit(q2) ? q : q2;
          cityKm[i] = [(cityDish[i]![0] - 0.5) * KM_PER_UNIT + mec.c[0], (cityDish[i]![1] - 0.5) * KM_PER_UNIT + mec.c[1]];
          nudgedKm[i] = rKm;
          return;
        }
      }
    }
    throw new Error(`${c.name}: no land within 10 km`);
  });
  console.log(`  ${cities.length} urban areas (from ${raw.length} places at pop_max >= ${cfg.popMin}); capital ${cap.name}`);

  // ---- roads: tiled Overpass queries, cached; split a tile on failure
  const GRID_KM = Math.min(4, Math.max(1.5, (KM_PER_UNIT / 1024) * 0.8));
  interface Cells { idx: Map<string, number>; pos: Pt[]; cnt: number[]; kind: number[]; adj: Map<number, number>[] }
  const cells: Cells = { idx: new Map(), pos: [], cnt: [], kind: [], adj: [] };
  const cellOf = (p: Pt, kind: number): number => {
    const key = `${Math.floor(p[0] / GRID_KM)},${Math.floor(p[1] / GRID_KM)}`;
    let i = cells.idx.get(key);
    if (i === undefined) { i = cells.pos.length; cells.idx.set(key, i); cells.pos.push([0, 0]); cells.cnt.push(0); cells.kind.push(kind); cells.adj.push(new Map()); }
    cells.pos[i] = [cells.pos[i]![0] + p[0], cells.pos[i]![1] + p[1]];
    cells.cnt[i]! += 1;
    if (kind < cells.kind[i]!) cells.kind[i] = kind;
    return i;
  };
  const link = (a: number, b: number, kind: number): void => {
    const ka = cells.adj[a]!.get(b);
    if (ka === undefined || kind < ka) { cells.adj[a]!.set(b, kind); cells.adj[b]!.set(a, kind); }
  };
  let ways = 0, tilesDone = 0, kmRoad = 0;
  const KIND = { motorway: 0, trunk: 1 } as const;
  const tileHasLand = (s: number, w: number, n: number, e: number): boolean => {
    for (let a = 0; a <= 8; a++) for (let b = 0; b <= 8; b++) if (isIn(geoToDish(s + ((n - s) * a) / 8, w + ((e - w) * b) / 8), insideD)) return true;
    return ringLL.some(([lo, la]) => la >= s && la <= n && lo >= w && lo <= e);
  };
  const okOverpass = (t: string): boolean => t.trimStart().startsWith('{') && !/"remark":\s*"runtime error/.test(t.slice(-2000));
  async function tileQuery(kind: keyof typeof KIND, s: number, w: number, n: number, e: number, depth: number): Promise<void> {
    if (!tileHasLand(s, w, n, e)) return;
    const file = resolve(ROAD_CACHE, `${cfg.id}_${kind}_${s.toFixed(3)}_${w.toFixed(3)}_${n.toFixed(3)}_${e.toFixed(3)}.json`);
    const q = `[out:json][timeout:180][maxsize:536870912];\nway["highway"="${kind}"](${s},${w},${n},${e});\nout skel geom qt;`;
    let text: string;
    try {
      text = await fetchCached(file, overpass(q), okOverpass);
    } catch (err) {
      if (depth >= 3) throw err;
      console.warn(`  splitting ${kind} tile ${s},${w},${n},${e}`);
      const ms = (s + n) / 2, mw = (w + e) / 2;
      await tileQuery(kind, s, w, ms, mw, depth + 1); await tileQuery(kind, s, mw, ms, e, depth + 1);
      await tileQuery(kind, ms, w, n, mw, depth + 1); await tileQuery(kind, ms, mw, n, e, depth + 1);
      return;
    }
    const els = (JSON.parse(text) as { elements: { type: string; geometry?: { lat: number; lon: number }[] }[] }).elements;
    tilesDone++;
    for (const el of els) if (el.type === 'way' && el.geometry && el.geometry.length >= 2) ingest(el.geometry, KIND[kind]);
  }
  function ingest(geometry: ({ lat: number; lon: number } | null)[], kind: number): void {
    ways++;
    let prevCell = -1;
    let prevKm: Pt | null = null;
    for (const g of geometry) {
      if (!g) { prevCell = -1; prevKm = null; continue; }
      const km = toKm(g.lat, g.lon);
      if (!isIn(kmToDish(km))) { prevCell = -1; prevKm = null; continue; }
      if (prevKm) {
        const d = dist(prevKm, km);
        kmRoad += d;
        const steps = Math.max(1, Math.ceil(d / (GRID_KM / 3)));
        for (let t = 1; t <= steps; t++) {
          const p: Pt = [prevKm[0] + ((km[0] - prevKm[0]) * t) / steps, prevKm[1] + ((km[1] - prevKm[1]) * t) / steps];
          const c = cellOf(p, kind);
          if (prevCell >= 0 && c !== prevCell) link(prevCell, c, kind);
          prevCell = c;
        }
      } else {
        prevCell = cellOf(km, kind);
      }
      prevKm = km;
    }
  }
  if (SOURCE === 'ne') {
    // Natural Earth 1:10m roads: expressway=1 stands in for motorway; non-expressway Major and
    // Secondary Highways stand in for trunk. Ferries and minor roads are left out.
    const b = cfg.bbox;
    for (const f of roadsNe().features) {
      const p = f.properties;
      if (p.type === 'Ferry Route' || p.type === 'Road' || p.type === 'Unknown') continue;
      const kind = Number(p.expressway) === 1 ? 0 : p.type === 'Major Highway' || p.type === 'Secondary Highway' || p.type === 'Beltway' || p.type === 'Bypass' ? 1 : -1;
      if (kind < 0) continue;
      const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates as number[][]] : f.geometry.type === 'MultiLineString' ? (f.geometry.coordinates as number[][][]) : [];
      for (const line of lines) {
        if (!line.some(([lo, la]) => la! >= b.s && la! <= b.n && lo! >= b.w && lo! <= b.e)) continue;
        ingest(line.map(([lo, la]) => ({ lat: la!, lon: lo! })), kind);
      }
    }
  } else for (const kind of ['motorway', 'trunk'] as const) {
    for (let s = cfg.bbox.s; s < cfg.bbox.n - 1e-9; s += cfg.tileDeg) {
      for (let w = cfg.bbox.w; w < cfg.bbox.e - 1e-9; w += cfg.tileDeg) {
        await tileQuery(kind, round(s, 3), round(w, 3), round(Math.min(cfg.bbox.n, s + cfg.tileDeg), 3), round(Math.min(cfg.bbox.e, w + cfg.tileDeg), 3), 0);
      }
    }
  }
  const NT = cells.pos.length;
  const cpos: Pt[] = cells.pos.map((p, i) => [p[0] / cells.cnt[i]!, p[1] / cells.cnt[i]!]);
  console.log(`  roads: ${tilesDone} tiles, ${ways} ways, ${Math.round(kmRoad)} km of carriageway inside, ${NT} grid cells of ${GRID_KM.toFixed(2)} km`);

  // ---- town-to-town routes, contracted to a graph (same method as the Tokyo rail)
  function buildNet(maxKind: number) {
    // trunk roads cost more to travel, so town-to-town routes keep to motorways where they exist
    const tadj: [number, number][][] = cells.adj.map((m, i) => [...m].filter(([, k]) => k <= maxKind).map(([j, k]) => [j, dist(cpos[i]!, cpos[j]!) * (k === 1 ? TRUNK_COST : 1)] as [number, number]));
    const owner = new Int32Array(NT).fill(-1);
    const ownR = cities.map(() => cfg.ownKm);
    const ownerDist = new Float64Array(NT).fill(Infinity);
    for (let ti = 0; ti < cities.length; ti++) {
      // widen the radius for a town with no road nearby (up to 3x), and record it
      for (let pass = 0; pass < 5; pass++) {
        let any = false;
        for (let i = 0; i < NT; i++) {
          if (tadj[i]!.length === 0) continue;
          const d = dist(cpos[i]!, cityKm[ti]!);
          if (d <= ownR[ti]!) { any = true; if (d < ownerDist[i]!) { ownerDist[i] = d; owner[i] = ti; } }
        }
        if (any) break;
        ownR[ti] = ownR[ti]! * 1.3;
      }
    }
    const adjBest = new Map<string, { a: number; b: number; km: number; track: number[] }>();
    for (let ti = 0; ti < cities.length; ti++) {
      const d = new Float64Array(NT).fill(Infinity);
      const prev = new Int32Array(NT).fill(-1);
      const h = new Heap();
      for (let i = 0; i < NT; i++) if (owner[i] === ti) { d[i] = 0; h.push(0, i); }
      const reached = new Set<number>();
      while (h.size) {
        const [du, u] = h.pop();
        if (du > d[u]!) continue;
        const o = owner[u]!;
        if (o >= 0 && o !== ti) {
          if (!reached.has(o)) {
            reached.add(o);
            const track: number[] = [];
            for (let x = u; x >= 0; x = prev[x]!) track.push(x);
            const key = ti < o ? `${ti}-${o}` : `${o}-${ti}`;
            const cur = adjBest.get(key);
            if (!cur || du < cur.km) adjBest.set(key, { a: ti, b: o, km: du, track: track.reverse() });
          }
          continue;
        }
        for (const [v, w] of tadj[u]!) {
          const nd = du + w;
          if (nd < d[v]!) { d[v] = nd; prev[v] = u; h.push(nd, v); }
        }
      }
    }
    const eKey = (a: number, b: number): string => (a < b ? `${a}_${b}` : `${b}_${a}`);
    const usedEdges = new Set<string>();
    for (const adj of adjBest.values()) {
      const tr = adj.track;
      for (let k = 1; k < tr.length; k++) {
        if (owner[tr[k - 1]!]! >= 0 && owner[tr[k - 1]!] === owner[tr[k]!]) continue;
        usedEdges.add(eKey(tr[k - 1]!, tr[k]!));
      }
    }
    const hAdj = new Map<number, number[]>();
    for (const k of usedEdges) {
      const [a, b] = k.split('_').map(Number) as [number, number];
      if (!hAdj.has(a)) hAdj.set(a, []);
      if (!hAdj.has(b)) hAdj.set(b, []);
      hAdj.get(a)!.push(b);
      hAdj.get(b)!.push(a);
    }
    const JM = 3 * GRID_KM;
    const superOf = new Map<number, number>();
    for (const [n] of hAdj) if (owner[n]! >= 0) superOf.set(n, owner[n]!);
    const junctionPts: Pt[][] = [];
    for (const [n, nb] of hAdj) {
      if (owner[n]! >= 0 || nb.length < 3) continue;
      let found = -1;
      for (let j = 0; j < junctionPts.length && found < 0; j++) if (junctionPts[j]!.some((q) => dist(q, cpos[n]!) <= JM)) found = j;
      if (found < 0) { found = junctionPts.length; junctionPts.push([]); }
      junctionPts[found]!.push(cpos[n]!);
      superOf.set(n, 1000 + found);
    }
    interface Chain { a: number; b: number; pts: Pt[] }
    const chains: Chain[] = [];
    const walked = new Set<string>();
    for (const [start] of hAdj) {
      if (!superOf.has(start)) continue;
      for (const nb of hAdj.get(start)!) {
        if (walked.has(eKey(start, nb))) continue;
        const pts: Pt[] = [cpos[start]!];
        let prevN = start;
        let cur = nb;
        walked.add(eKey(start, nb));
        while (!superOf.has(cur)) {
          pts.push(cpos[cur]!);
          const nx = hAdj.get(cur)!.find((x) => x !== prevN && !walked.has(eKey(cur, x)));
          if (nx === undefined) break;
          walked.add(eKey(cur, nx));
          prevN = cur;
          cur = nx;
        }
        if (!superOf.has(cur)) continue;
        pts.push(cpos[cur]!);
        const a = superOf.get(start)!;
        const b = superOf.get(cur)!;
        if (a === b) continue;
        chains.push({ a, b, pts });
      }
    }
    const centre = (s: number): Pt => {
      if (s < 1000) return cityKm[s]!;
      const ps = junctionPts[s - 1000]!;
      return [ps.reduce((a, p) => a + p[0], 0) / ps.length, ps.reduce((a, p) => a + p[1], 0) / ps.length];
    };
    let links = chains.map((c) => ({ ...c, pts: [centre(c.a), ...c.pts.slice(1, -1), centre(c.b)] }));
    for (let iter = 0; iter < 500; iter++) {
      const best = new Map<string, (typeof links)[number]>();
      for (const l of links) {
        if (l.a === l.b) continue;
        const k = l.a < l.b ? `${l.a}-${l.b}` : `${l.b}-${l.a}`;
        const cur = best.get(k);
        if (!cur || polylineLength(l.pts) < polylineLength(cur.pts)) best.set(k, l);
      }
      links = [...best.values()];
      const deg = new Map<number, number>();
      for (const l of links) { deg.set(l.a, (deg.get(l.a) ?? 0) + 1); deg.set(l.b, (deg.get(l.b) ?? 0) + 1); }
      const dangling = links.find((l) => (l.a >= 1000 && deg.get(l.a) === 1) || (l.b >= 1000 && deg.get(l.b) === 1));
      if (dangling) { links = links.filter((l) => l !== dangling); continue; }
      const j2 = [...deg].find(([s, d]) => s >= 1000 && d === 2)?.[0];
      if (j2 === undefined) break;
      const [l1, l2] = links.filter((l) => l.a === j2 || l.b === j2) as [(typeof links)[number], (typeof links)[number]];
      const p1 = l1.b === j2 ? l1.pts : l1.pts.slice().reverse();
      const p2 = l2.a === j2 ? l2.pts : l2.pts.slice().reverse();
      const a = l1.b === j2 ? l1.a : l1.b;
      const b = l2.a === j2 ? l2.b : l2.a;
      links = links.filter((l) => l !== l1 && l !== l2);
      links.push({ a, b, pts: [...p1, ...p2.slice(1)] });
    }
    const superIds = [...new Set(links.flatMap((l) => [l.a, l.b]))].sort((x, y) => x - y);
    const gIndex = new Map<number, number>();
    const gNodes: GNode[] = [];
    cities.forEach((_, ti) => { gIndex.set(ti, gNodes.length); const p = cityDish[ti]!; gNodes.push({ x: round(p[0], 6), y: round(p[1], 6), food: ti }); });
    for (const s of superIds) {
      if (s < 1000) continue;
      gIndex.set(s, gNodes.length);
      const p = kmToDish(centre(s));
      gNodes.push({ x: round(p[0], 6), y: round(p[1], 6), food: -1 });
    }
    const gEdges: GEdge[] = links.map((l) => {
      const path = simplify(l.pts, GRID_KM).map((p) => kmToDish(p).map((v) => round(v, 6)) as [number, number]);
      return { a: gIndex.get(l.a)!, b: gIndex.get(l.b)!, length: round(polylineLength(path), 6), path };
    });
    const graph: G = { nodes: gNodes, edges: gEdges };
    const chord: G = { nodes: gNodes, edges: gEdges.map((e) => ({ a: e.a, b: e.b, length: Math.hypot(gNodes[e.b]!.x - gNodes[e.a]!.x, gNodes[e.b]!.y - gNodes[e.a]!.y) })) };
    const widened = cities.map((c, i) => (ownR[i]! > cfg.ownKm ? `${c.name} ${ownR[i]!.toFixed(0)} km` : '')).filter(Boolean);
    return { graph, m: metricsMod.computeMetrics(graph), mChord: metricsMod.computeMetrics(chord), widened, junctions: gNodes.length - cities.length };
  }
  const main = buildNet(1);
  const mwOnly = buildNet(0);

  // proximity-graph baselines and their similarity to the real network
  const fp = cityDish.map((p) => ({ x: p[0], y: p[1] }));
  const BUF = 0.015;
  const base = (g: G) => {
    const s = proxMod.similarity(g, main.graph, BUF);
    const m = metricsMod.computeMetrics(g);
    return { f1: round(s.f1, 4), realNear: round(s.bNearA, 4), near: round(s.aNearB, 4), tl: round(m.tl, 4), md: round(m.md, 4), ft: round(m.ft, 4) };
  };
  const baselines = { bufferDish: BUF, mst: base(proxMod.mstGraph(fp)), gabriel: base(proxMod.gabrielGraph(fp)), rng: base(proxMod.rngGraph(fp)) };

  const ids = new Set<string>();
  const slug = (s: string): string => {
    let b = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    while (ids.has(b)) b += '-2';
    ids.add(b);
    return b;
  };
  const out = {
    id: cfg.id,
    title: `${cfg.name} motorways`,
    country: cfg.name,
    citation: SURVEY,
    countryPaper: cfg.paper,
    approximate: true,
    notes: [
      `Urban areas: Natural Earth 1:10m populated places (public domain) with pop_max (metropolitan population) at least ${cfg.popMin}; places within ${cfg.mergeKm} km of a bigger one are merged into it; mainland only. The paper used ${cfg.paper.nodes} urban areas for ${cfg.paper.region}; ours is a denser, approximate set chosen in the same spirit.`,
      'Positions are dish units (0 to 1 across the field; dish circle centre 0.5, 0.5, radius 0.47). Projection: Lambert azimuthal equal-area about the mainland bounding-box centre; the mainland\'s enclosing circle sits at 0.9 of the dish radius.',
      'mask: light painters (value 1, mode max) over everything in the dish outside the mainland (sea and neighbouring countries, as Adamatzky\'s agar was cut to the country shape) and the big lakes, from Natural Earth 1:10m admin-0 countries and lakes.',
      `roads: ${SOURCE === 'osm' ? 'OpenStreetMap highway=motorway and highway=trunk (ODbL 1.0, OpenStreetMap contributors) via the Overpass API' : 'FALLBACK: Natural Earth 1:10m roads (public domain), expressways as motorways and other major and secondary highways as trunk roads, because the public Overpass servers were at capacity at build time; rebuild with OSM when they are free'}, snapped to a ${GRID_KM.toFixed(2)} km grid (so carriageways and interchanges merge and crossings connect), cut to the shortest road route from each urban area to each neighbour it reaches first, and contracted to urban areas plus road junctions (non-food nodes). Urban areas own the road within ${cfg.ownKm} km.`,
      `The plasmodium is inoculated at the capital (${cap.name}), as in the papers.`,
    ],
    dishMm: DISH_MM,
    mmPerUnit: round(MM_PER_UNIT, 6),
    kmPerUnit: round(KM_PER_UNIT, 4),
    kmPerMm: round(KM_PER_UNIT / MM_PER_UNIT, 4),
    projection: { type: 'laea' as const, lat0: round(lat0, 6), lon0: round(lon0, 6), radiusKm: EARTH_KM, centerKm: [round(mec.c[0], 4), round(mec.c[1], 4)], kmPerUnit: round(KM_PER_UNIT, 6) },
    capital: '',
    nodes: cities.map((c, i) => ({
      id: slug(c.name), name: c.name, lat: round(c.lat, 5), lon: round(c.lon, 5), x: round(cityDish[i]![0], 6), y: round(cityDish[i]![1], 6), pop: c.pop,
      ...(c.capital ? { capital: true } : {}), ...(c.merged.length ? { merged: c.merged } : {}), ...(nudgedKm[i]! > 0 ? { nudgedKm: nudgedKm[i] } : {}),
    })),
    foodNodes: cityDish.map((p) => [round(p[0], 6), round(p[1], 6)]),
    mask: {
      channel: 'light', value: 1, mode: 'max',
      source: 'Natural Earth 1:10m cultural admin-0 countries and physical lakes (public domain, naturalearthdata.com)',
      polygons: maskPolys.map((q) => q.map((p) => [round(p[0], 6), round(p[1], 6)])),
    },
    roads: {
      source: SOURCE === 'osm' ? 'OpenStreetMap via the Overpass API (highway=motorway and highway=trunk)' : 'Natural Earth 1:10m cultural roads (expressway=1 as motorway; other Major and Secondary Highways as trunk); Overpass fallback',
      licence: SOURCE === 'osm' ? 'ODbL 1.0, (c) OpenStreetMap contributors' : 'Public domain (Natural Earth)',
      fallback: SOURCE === 'ne',
      gridKm: round(GRID_KM, 3),
      graph: main.graph,
      metrics: pick(main.m),
      metricsChord: pick(main.mChord),
      motorwayOnly: { graph: mwOnly.graph, metrics: pick(mwOnly.m), metricsChord: pick(mwOnly.mChord) },
    },
    baselines,
  };
  out.capital = out.nodes.find((n) => 'capital' in n)!.id;
  const file = resolve(OUT_DIR, `${cfg.id}.json`);
  writeFileSync(file, JSON.stringify(out) + '\n');
  console.log(`  wrote ${file} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB); scale ${(KM_PER_UNIT / MM_PER_UNIT).toFixed(2)} km per dish mm`);
  console.log(`  cities: ${cities.map((c) => c.name).join(', ')}`);
  console.log(`  mask: ${mask.outside.length} outside + ${mask.lakes.length} lake polygons; nudged: ${cities.filter((_, i) => nudgedKm[i]! > 0).map((c) => c.name).join(', ') || 'none'} (${i18(nudgedKm)})`);
  console.log(`  motorway+trunk: ${main.graph.edges.length} links, ${main.junctions} junctions, ${JSON.stringify(pick(main.m))}; chord ${JSON.stringify(pick(main.mChord))}; widened ${main.widened.join(', ') || 'none'}`);
  console.log(`  motorway only:  ${mwOnly.graph.edges.length} links, ${JSON.stringify(pick(mwOnly.m))}; widened ${mwOnly.widened.join(', ') || 'none'}`);
  console.log(`  baselines f1 vs real: MST ${baselines.mst.f1}, Gabriel ${baselines.gabriel.f1}, RNG ${baselines.rng.f1}`);
}
const i18 = (a: number[]): string => a.filter((v) => v > 0).join(', ');

const want = process.argv.slice(2).filter((a) => !a.startsWith('--'));
for (const c of COUNTRIES) if (want.length === 0 || want.includes(c.id)) await buildCountry(c);
