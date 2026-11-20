// Builds src/data/tokyo.json for Level 3 (Tero et al. 2010, Science 327:439):
//   - the 36 food-source towns (the paper gives no coordinates: the white dots of Fig. 1A were
//     digitised and matched to real towns, then each town is placed at its main railway station
//     from OpenStreetMap; every node is approximate),
//   - a light mask for the sea, Tokyo Bay and the big lakes from Natural Earth 1:10m land and
//     lakes, as polygon painters of at most 32 vertices on a tile grid,
//   - the real rail network between the 36 towns (JR plus the main private lines) from
//     OpenStreetMap via the Overpass API, as a Graph with polylines, and its Tero metrics.
// Run: npx tsx tools/data/build-tokyo.ts   (downloads are cached under assets/build/data/)
// Data: OpenStreetMap contributors, ODbL 1.0 (rail, stations); Natural Earth, public domain.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  type Pt, clipRingToBox, dedupeRing, dist, minEnclosingCircle, pointInRing, polylineLength, ringArea, round, simplify, simplifyRing,
} from './geo.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE = resolve(ROOT, 'assets', 'build', 'data');
const OUT = resolve(ROOT, 'src', 'data', 'tokyo.json');
mkdirSync(CACHE, { recursive: true });

// ---------------------------------------------------------------- dish and projection
const DISH_MM = 170; // the paper's arena is 17 cm wide (SCIENCE_NOTES)
const DISH_RADIUS_UNITS = 0.47; // makeLaneLayout default radiusFrac
const MM_PER_UNIT = DISH_MM / (2 * DISH_RADIUS_UNITS);
const NODE_FILL = 0.84; // the towns' enclosing circle sits at this fraction of the dish radius
const BBOX = { s: 34.6, w: 138.7, n: 37.0, e: 141.2 }; // download window (lat, lon)

// ---------------------------------------------------------------- the 36 towns
// Order follows the digitised Fig. 1A dots (top to bottom). px is the dot centre in our 600 dpi
// scan of panel A (830 px = 17 cm), kept for provenance. lat/lon is a fallback near the main
// station; the build snaps it to the OSM station of that name when one lies within 6 km.
interface Town { id: string; name: string; station: string; lat: number; lon: number; px: [number, number]; hub?: boolean }
const TOWNS: Town[] = [
  { id: 'hitachi', name: 'Hitachi', station: '日立', lat: 36.5900, lon: 140.6611, px: [697, 90] },
  { id: 'utsunomiya', name: 'Utsunomiya', station: '宇都宮', lat: 36.5590, lon: 139.8985, px: [395, 120] },
  { id: 'maebashi', name: 'Maebashi', station: '前橋', lat: 36.3833, lon: 139.0731, px: [68, 182] },
  { id: 'kiryu', name: 'Kiryu', station: '桐生', lat: 36.4146, lon: 139.3354, px: [168, 185] },
  { id: 'mito', name: 'Mito', station: '水戸', lat: 36.3708, lon: 140.4764, px: [632, 210] },
  { id: 'takasaki', name: 'Takasaki', station: '高崎', lat: 36.3225, lon: 139.0128, px: [36, 211] },
  { id: 'ashikaga', name: 'Ashikaga', station: '足利', lat: 36.3333, lon: 139.4536, px: [225, 215] },
  { id: 'oyama', name: 'Oyama', station: '小山', lat: 36.3125, lon: 139.8064, px: [358, 227] },
  { id: 'kumagaya', name: 'Kumagaya', station: '熊谷', lat: 36.1393, lon: 139.3895, px: [185, 300] },
  { id: 'tsuchiura', name: 'Tsuchiura', station: '土浦', lat: 36.0784, lon: 140.2063, px: [525, 342] },
  { id: 'ageo', name: 'Ageo', station: '上尾', lat: 35.9776, lon: 139.5931, px: [268, 399] },
  { id: 'sawara', name: 'Sawara (Katori)', station: '佐原', lat: 35.8920, lon: 140.4990, px: [656, 438] },
  { id: 'urawa', name: 'Saitama (Urawa)', station: '浦和', lat: 35.8587, lon: 139.6571, px: [285, 452] },
  { id: 'kashiwa', name: 'Kashiwa', station: '柏', lat: 35.8622, lon: 139.9709, px: [430, 456] },
  { id: 'narita', name: 'Narita', station: '成田', lat: 35.7766, lon: 140.3183, px: [581, 499] },
  { id: 'asahi', name: 'Asahi', station: '旭', lat: 35.7200, lon: 140.6470, px: [722, 536] },
  { id: 'sakura', name: 'Sakura', station: '佐倉', lat: 35.7228, lon: 140.2236, px: [541, 537] },
  { id: 'choshi', name: 'Choshi', station: '銚子', lat: 35.7297, lon: 140.8270, px: [797, 549] },
  { id: 'hachioji', name: 'Hachioji', station: '八王子', lat: 35.6557, lon: 139.3389, px: [146, 547] },
  { id: 'funabashi', name: 'Funabashi', station: '船橋', lat: 35.7019, lon: 139.9853, px: [426, 548] },
  { id: 'chiba', name: 'Chiba', station: '千葉', lat: 35.6130, lon: 140.1135, px: [482, 599] },
  { id: 'sagamihara', name: 'Sagamihara (Hashimoto)', station: '橋本', lat: 35.5948, lon: 139.3449, px: [162, 602] },
  { id: 'togane', name: 'Togane', station: '東金', lat: 35.5600, lon: 140.3653, px: [620, 601] },
  { id: 'ichihara', name: 'Ichihara (Goi)', station: '五井', lat: 35.5120, lon: 140.0880, px: [468, 654] },
  { id: 'yokohama', name: 'Yokohama', station: '横浜', lat: 35.4660, lon: 139.6223, px: [288, 684] },
  { id: 'kisarazu', name: 'Kisarazu', station: '木更津', lat: 35.3812, lon: 139.9256, px: [404, 715] },
  { id: 'mobara', name: 'Mobara', station: '茂原', lat: 35.4290, lon: 140.2878, px: [599, 714] },
  { id: 'fujisawa', name: 'Fujisawa', station: '藤沢', lat: 35.3388, lon: 139.4877, px: [184, 730] },
  { id: 'hiratsuka', name: 'Hiratsuka', station: '平塚', lat: 35.3277, lon: 139.3504, px: [140, 734] },
  { id: 'kamakura', name: 'Kamakura', station: '鎌倉', lat: 35.3190, lon: 139.5504, px: [248, 757] },
  { id: 'odawara', name: 'Odawara', station: '小田原', lat: 35.2563, lon: 139.1553, px: [68, 762] },
  { id: 'yokosuka', name: 'Yokosuka', station: '横須賀', lat: 35.2786, lon: 139.6626, px: [295, 781] },
  { id: 'katsuura', name: 'Katsuura', station: '勝浦', lat: 35.1520, lon: 140.3210, px: [578, 836] },
  { id: 'tateyama', name: 'Tateyama', station: '館山', lat: 34.9922, lon: 139.8697, px: [386, 935] },
  { id: 'ito', name: 'Ito', station: '伊東', lat: 34.9750, lon: 139.0925, px: [31, 950] },
  { id: 'tokyo', name: 'Tokyo', station: '東京', lat: 35.6812, lon: 139.7671, px: [320, 545], hub: true },
];
const HUB_WEIGHT = 7; // the solver treats Tokyo as seven food sources (SCIENCE_NOTES)
const CLUSTER_KM = 1.5; // track within this distance of a town's station belongs to the town
const HUB_CLUSTER_KM = 8; // Tokyo is a big blob in Fig. 1A (about 18 km across)

// ---------------------------------------------------------------- downloads (cached)
async function fetchCached(file: string, get: () => Promise<Response>): Promise<string> {
  const path = resolve(CACHE, file);
  if (existsSync(path)) return readFileSync(path, 'utf8');
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await get();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      writeFileSync(path, text);
      return text;
    } catch (err) {
      console.warn(`${file}: attempt ${attempt} failed (${String(err)})`);
      await new Promise((r) => setTimeout(r, 4000 * attempt));
    }
  }
  throw new Error(`could not download ${file}`);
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
      signal: AbortSignal.timeout(150_000),
    });
  };
}
const NE = (name: string) => () => fetch(`https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${name}.geojson`);

const bboxQ = `${BBOX.s},${BBOX.w},${BBOX.n},${BBOX.e}`;
const RAIL_QUERY = `[out:json][timeout:300];\nway["railway"="rail"][!"service"](${bboxQ});\nout body geom qt;`;
// Natural Earth 1:10m has no Kasumigaura, so the big Kanto lakes come from OSM.
const LAKE_QUERY = [
  '[out:json][timeout:150];',
  '(relation["natural"="water"]["water"="lake"](35.85,140.15,36.25,140.65);way["natural"="water"]["water"="lake"](35.7,139.95,36.25,140.65););',
  'out geom qt;',
].join('\n');
const LAKE_NAMES = /霞ヶ浦|北浦|印旛沼|手賀沼|外浪逆浦/;
const STATION_QUERY = `[out:json][timeout:120];\nnode["railway"="station"]["name"~"^(${TOWNS.map((t) => t.station).join('|')})$"](${bboxQ});\nout body qt;`;

// ---------------------------------------------------------------- main
interface OsmWay { type: 'way'; id: number; nodes: number[]; geometry: { lat: number; lon: number }[]; tags?: Record<string, string> }
interface OsmNode { type: 'node'; id: number; lat: number; lon: number; tags?: Record<string, string> }
type GeoJson = { features: { properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } }[] };

const railText = await fetchCached('rail_raw.json', overpass(RAIL_QUERY));
const stationText = await fetchCached('stations_raw.json', overpass(STATION_QUERY));
const landText = await fetchCached('ne_10m_land.geojson', NE('ne_10m_land'));
const lakesText = await fetchCached('ne_10m_lakes.geojson', NE('ne_10m_lakes'));
const osmLakesText = await fetchCached('lakes_osm.json', overpass(LAKE_QUERY));

// ---- stations
const stations = (JSON.parse(stationText) as { elements: OsmNode[] }).elements;
const haversineKm = (la1: number, lo1: number, la2: number, lo2: number): number => {
  const r = Math.PI / 180;
  const a = Math.sin(((la2 - la1) * r) / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(((lo2 - lo1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
};
const towns = TOWNS.map((t) => {
  let best: OsmNode | null = null;
  let bd = 6;
  for (const s of stations) {
    if (s.tags?.name !== t.station) continue;
    const d = haversineKm(t.lat, t.lon, s.lat, s.lon);
    if (d < bd) { bd = d; best = s; }
  }
  return { ...t, lat: best ? best.lat : t.lat, lon: best ? best.lon : t.lon, osmStation: best ? best.id : null };
});
const snapped = towns.filter((t) => t.osmStation !== null).length;

// ---- projection: local equirectangular, then the towns' enclosing circle fitted in the dish
const lat0 = towns.reduce((s, t) => s + t.lat, 0) / towns.length;
const lon0 = towns.reduce((s, t) => s + t.lon, 0) / towns.length;
const KX = 111.32 * Math.cos((lat0 * Math.PI) / 180);
const KY = 110.574;
const toKm = (lat: number, lon: number): Pt => [(lon - lon0) * KX, (lat0 - lat) * KY]; // y down (north up)
const townKm = towns.map((t) => toKm(t.lat, t.lon));
const mec = minEnclosingCircle(townKm);
const KM_PER_UNIT = mec.r / (DISH_RADIUS_UNITS * NODE_FILL);
const kmToDish = (p: Pt): Pt => [0.5 + (p[0] - mec.c[0]) / KM_PER_UNIT, 0.5 + (p[1] - mec.c[1]) / KM_PER_UNIT];
const geoToDish = (lat: number, lon: number): Pt => kmToDish(toKm(lat, lon));
const dishToLatLon = (p: Pt): [number, number] => {
  const kx = (p[0] - 0.5) * KM_PER_UNIT + mec.c[0];
  const ky = (p[1] - 0.5) * KM_PER_UNIT + mec.c[1];
  return [lat0 - ky / KY, lon0 + kx / KX];
};
const townDish = townKm.map(kmToDish);

// ---------------------------------------------------------------- light mask
// Water = not land, or a lake. Tiles on a 1/64 grid (subdivided to 1/256) so every tile edge sits
// on a cell boundary of a 256-multiple field and adjacent tiles leave no seam. A tile with some
// land gets one polygon: the tile ring plus each land piece hung off it by a doubled path along
// the tile edge, so even-odd filling paints exactly the water. Lakes are painted as their own
// pieces on the same grid.
const CELL = 1 / 1024;
function geoRings(text: string, keep: (props: Record<string, unknown>) => boolean): Pt[][] {
  const gj = JSON.parse(text) as GeoJson;
  const rings: Pt[][] = [];
  for (const f of gj.features) {
    if (!keep(f.properties)) continue;
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates as number[][][]] : f.geometry.type === 'MultiPolygon' ? (f.geometry.coordinates as number[][][][]) : [];
    for (const poly of polys) {
      const outer = poly[0];
      if (!outer) continue;
      if (!outer.some(([lo, la]) => la! >= BBOX.s && la! <= BBOX.n && lo! >= BBOX.w && lo! <= BBOX.e)) continue;
      const ring = outer.map(([lo, la]) => geoToDish(la!, lo!));
      const clipped = dedupeRing(clipRingToBox(ring, -0.01, -0.01, 1.01, 1.01));
      if (clipped.length < 3 || Math.abs(ringArea(clipped)) < 1e-8) continue;
      rings.push(dedupeRing(simplifyRing(clipped, 0.3 * CELL)));
    }
  }
  return rings;
}
const landRings = geoRings(landText, () => true);
const lakeRings = geoRings(lakesText, () => true);
// OSM lakes: closed ways, and multipolygon relations whose outer ways are joined into rings
{
  type G = { lat: number; lon: number }[];
  const els = (JSON.parse(osmLakesText) as { elements: { type: string; tags?: Record<string, string>; geometry?: G; members?: { role: string; geometry?: G }[] }[] }).elements;
  const addRing = (g: G): void => {
    const ring = g.map((q) => geoToDish(q.lat, q.lon));
    const c = dedupeRing(simplifyRing(dedupeRing(ring), 0.3 * CELL));
    if (c.length >= 3) lakeRings.push(c);
  };
  const same = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): boolean => Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lon - b.lon) < 1e-7;
  for (const e of els) {
    if (!LAKE_NAMES.test(e.tags?.name ?? '')) continue;
    if (e.type === 'way' && e.geometry) { addRing(e.geometry); continue; }
    const parts = (e.members ?? []).filter((m) => m.role === 'outer' && m.geometry && m.geometry.length > 1).map((m) => m.geometry!.slice());
    while (parts.length) {
      let ring = parts.shift()!;
      for (let grew = true; grew && !same(ring[0]!, ring[ring.length - 1]!);) {
        grew = false;
        for (let k = 0; k < parts.length; k++) {
          const q = parts[k]!;
          const end = ring[ring.length - 1]!;
          if (same(end, q[0]!)) ring = [...ring, ...q.slice(1)];
          else if (same(end, q[q.length - 1]!)) ring = [...ring, ...q.slice(0, -1).reverse()];
          else continue;
          parts.splice(k, 1);
          grew = true;
          break;
        }
      }
      if (same(ring[0]!, ring[ring.length - 1]!)) addRing(ring);
    }
  }
}

const inDishBox = (x0: number, y0: number, s: number): boolean => {
  // the tile touches the dish circle
  const cx = Math.max(x0, Math.min(0.5, x0 + s));
  const cy = Math.max(y0, Math.min(0.5, y0 + s));
  return Math.hypot(cx - 0.5, cy - 0.5) <= DISH_RADIUS_UNITS + 0.002;
};

function piecesIn(rings: Pt[][], x0: number, y0: number, s: number, tol: number): Pt[][] {
  const out: Pt[][] = [];
  for (const r of rings) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of r) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
    if (maxX <= x0 || minX >= x0 + s || maxY <= y0 || minY >= y0 + s) continue;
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
/** Perimeter parameter from the top-left corner, clockwise in screen space (x right, y down). */
function perim(p: Pt, x0: number, y0: number, s: number): number {
  const e = 1e-12;
  if (Math.abs(p[1] - y0) < e) return p[0] - x0;
  if (Math.abs(p[0] - x0 - s) < e) return s + (p[1] - y0);
  if (Math.abs(p[1] - y0 - s) < e) return 2 * s + (x0 + s - p[0]);
  return 3 * s + (y0 + s - p[1]);
}

/** Even-odd water polygon for a tile, or null when a land piece floats free of the tile edge. */
function waterPolygon(land: Pt[][], x0: number, y0: number, s: number): Pt[] | null {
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

const waterPolys: Pt[][] = [];
const lakePolys: Pt[][] = [];
const MIN_TILE = 1 / 256;
function tile(x0: number, y0: number, s: number): void {
  if (!inDishBox(x0, y0, s)) return;
  const land = piecesIn(landRings, x0, y0, s, 0);
  const landArea = land.reduce((a, r) => a + Math.abs(ringArea(r)), 0);
  if (land.length === 0) {
    waterPolys.push([[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]]);
  } else if (!(land.length === 1 && landArea >= s * s * (1 - 1e-9))) {
    let poly = waterPolygon(land, x0, y0, s);
    if ((!poly || poly.length > 32) && s > MIN_TILE + 1e-12) {
      const h = s / 2;
      tile(x0, y0, h); tile(x0 + h, y0, h); tile(x0, y0 + h, h); tile(x0 + h, y0 + h, h);
      return;
    }
    for (let tol = CELL; (!poly || poly.length > 32) && tol < 64 * CELL; tol *= 1.5) poly = waterPolygon(piecesIn(landRings, x0, y0, s, tol), x0, y0, s);
    if (!poly || poly.length > 32) throw new Error(`tile ${x0},${y0},${s}: cannot fit the coast in 32 vertices`);
    waterPolys.push(poly);
  }
}
// Lakes (water inside the land) get their own pass on the same grid.
function lakeTile(x0: number, y0: number, s: number): void {
  if (!inDishBox(x0, y0, s)) return;
  const lakes = piecesIn(lakeRings, x0, y0, s, 0);
  if (lakes.length === 0) return;
  if (lakes.some((r) => r.length > 32) && s > MIN_TILE + 1e-12) {
    const h = s / 2;
    lakeTile(x0, y0, h); lakeTile(x0 + h, y0, h); lakeTile(x0, y0 + h, h); lakeTile(x0 + h, y0 + h, h);
    return;
  }
  for (let r of lakes) {
    for (let tol = CELL; r.length > 32; tol *= 1.5) r = dedupeRing(simplifyRing(r, tol));
    lakePolys.push(r);
  }
}
const TOP = 1 / 16;
for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) tile(i * TOP, j * TOP, TOP);
for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) lakeTile(i * TOP, j * TOP, TOP);

const isWater = (p: Pt): boolean => waterPolys.some((q) => pointInRing(p, q)) || lakePolys.some((q) => pointInRing(p, q));
const townsInWater = towns.filter((_, i) => isWater(townDish[i]!)).map((t) => t.name);
// A coastal station can fall in the sea of the coarse 1:10m coastline: move it to the nearest
// unlit point (within 3 km) and record the shift.
const nudgedKm: number[] = towns.map(() => 0);
towns.forEach((t, i) => {
  if (!isWater(townDish[i]!)) return;
  for (let rKm = 0.1; rKm <= 3; rKm += 0.1) {
    let hit: Pt | null = null;
    for (let k = 0; k < 72 && !hit; k++) {
      const a = (k / 72) * 2 * Math.PI;
      const q: Pt = [townDish[i]![0] + (rKm / KM_PER_UNIT) * Math.cos(a), townDish[i]![1] + (rKm / KM_PER_UNIT) * Math.sin(a)];
      if (!isWater(q)) hit = q;
    }
    if (hit) {
      // half a cell further inland so the node does not sit on the antialiased edge
      const [la, lo] = dishToLatLon(hit);
      t.lat = la; t.lon = lo;
      townDish[i] = geoToDish(la, lo);
      townKm[i] = toKm(la, lo);
      nudgedKm[i] = round(rKm, 2);
      return;
    }
  }
  throw new Error(`${t.name} has no land within 3 km`);
});

// ---------------------------------------------------------------- rail graph
// metrics: src/analysis/metrics.ts (loaded at run time so tools/ keeps its own module settings)
interface Score { tl: number; md: number; ft: number; alpha: number; connected: boolean; links: number; bridges: number }
const metricsMod = (await import(pathToFileURL(resolve(ROOT, 'src', 'analysis', 'metrics.ts')).href)) as { computeMetrics: (g: unknown) => Score };
const pick = (m: Score) => ({ tl: round(m.tl, 4), md: round(m.md, 4), ft: round(m.ft, 4), alpha: round(m.alpha, 4), connected: m.connected, links: m.links, bridges: m.bridges });
const allWays = (JSON.parse(railText) as { elements: OsmWay[] }).elements;
const JR_OPERATORS = ['東日本旅客鉄道', '東海旅客鉄道'];
const MAIN_OPERATORS = ['東日本旅客鉄道', '東海旅客鉄道', '東武鉄道', '西武鉄道', '京浜急行電鉄', '小田急電鉄', '東急電鉄', '東京急行電鉄', '京王電鉄', '京成電鉄', '相模鉄道', '首都圏新都市鉄道', '北総鉄道', '成田高速鉄道アクセス', '成田空港高速鉄道'];
function buildRail(operators: string[]) {
const ways = allWays.filter((w) => {
  const t = w.tags ?? {};
  if (t.railway !== 'rail' || t.service || t.highspeed === 'yes') return false;
  if (t.usage && !['main', 'branch'].includes(t.usage)) return false;
  if (/貨物|臨海|Parked/.test(t.name ?? '')) return false;
  if (t.operator && !operators.some((o) => t.operator!.startsWith(o))) return false;
  return Array.isArray(w.nodes) && Array.isArray(w.geometry) && w.nodes.length === w.geometry.length;
});

// track graph in km
const idx = new Map<number, number>();
const tp: Pt[] = [];
const tadj: [number, number][][] = [];
const nodeOf = (id: number, lat: number, lon: number): number => {
  let i = idx.get(id);
  if (i === undefined) { i = tp.length; idx.set(id, i); tp.push(toKm(lat, lon)); tadj.push([]); }
  return i;
};
for (const w of ways) {
  for (let k = 1; k < w.nodes.length; k++) {
    const a = nodeOf(w.nodes[k - 1]!, w.geometry[k - 1]!.lat, w.geometry[k - 1]!.lon);
    const b = nodeOf(w.nodes[k]!, w.geometry[k]!.lat, w.geometry[k]!.lon);
    if (a === b) continue;
    const d = dist(tp[a]!, tp[b]!);
    tadj[a]!.push([b, d]);
    tadj[b]!.push([a, d]);
  }
}
const NT = tp.length;
// OSM sometimes leaves two ways ending a few metres apart without a shared node: join loose ends
// to the nearest track node within 50 m.
{
  const SNAP_KM = 0.05;
  const grid = new Map<string, number[]>();
  const cellOf = (p: Pt): [number, number] => [Math.floor(p[0] / SNAP_KM), Math.floor(p[1] / SNAP_KM)];
  for (let i = 0; i < NT; i++) {
    const [cx, cy] = cellOf(tp[i]!);
    const k = `${cx},${cy}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(i);
  }
  for (let i = 0; i < NT; i++) {
    if (tadj[i]!.length !== 1) continue;
    const [cx, cy] = cellOf(tp[i]!);
    let best = -1;
    let bd = SNAP_KM;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const j of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
        if (j === i || tadj[i]!.some(([n]) => n === j)) continue;
        const d = dist(tp[i]!, tp[j]!);
        if (d < bd) { bd = d; best = j; }
      }
    }
    if (best >= 0) { tadj[i]!.push([best, bd]); tadj[best]!.push([i, bd]); }
  }
}
// which town each track node belongs to (nearest station within its radius)
const owner = new Int32Array(NT).fill(-1);
for (let i = 0; i < NT; i++) {
  let bd = Infinity;
  towns.forEach((t, ti) => {
    const d = dist(tp[i]!, townKm[ti]!);
    const lim = t.hub ? HUB_CLUSTER_KM : CLUSTER_KM;
    if (d <= lim && d < bd) { bd = d; owner[i] = ti; }
  });
}
const townsOnTrack = new Set(owner);

// From each town, Dijkstra that stops at other towns: each first arrival is an adjacency.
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
interface Adj { a: number; b: number; km: number; track: number[] }
const adjBest = new Map<string, Adj>();
for (let ti = 0; ti < towns.length; ti++) {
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
      continue; // do not run through another town
    }
    for (const [v, w] of tadj[u]!) {
      const nd = du + w;
      if (nd < d[v]!) { d[v] = nd; prev[v] = u; h.push(nd, v); }
    }
  }
}

// Union of the adjacency paths, contracted to towns and track junctions.
const usedEdges = new Set<string>();
const eKey = (a: number, b: number): string => (a < b ? `${a}_${b}` : `${b}_${a}`);
for (const adj of adjBest.values()) {
  const tr = adj.track;
  for (let k = 1; k < tr.length; k++) {
    if (owner[tr[k - 1]!]! >= 0 && owner[tr[k - 1]!] === owner[tr[k]!]) continue; // inside a town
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
// super nodes: town clusters, and junctions (degree >= 3 outside towns) merged within 1 km
const JUNCTION_MERGE_KM = 1.0;
const superOf = new Map<number, number>(); // track node -> super id (town index or 1000 + junction id)
for (const [n] of hAdj) if (owner[n]! >= 0) superOf.set(n, owner[n]!);
const junctionPts: Pt[][] = [];
for (const [n, nb] of hAdj) {
  if (owner[n]! >= 0 || nb.length < 3) continue;
  let found = -1;
  for (let j = 0; j < junctionPts.length && found < 0; j++) if (junctionPts[j]!.some((q) => dist(q, tp[n]!) <= JUNCTION_MERGE_KM)) found = j;
  if (found < 0) { found = junctionPts.length; junctionPts.push([]); }
  junctionPts[found]!.push(tp[n]!);
  superOf.set(n, 1000 + found);
}
// walk chains between super nodes
interface Chain { a: number; b: number; pts: Pt[]; km: number }
const chains: Chain[] = [];
const walked = new Set<string>();
for (const [start] of hAdj) {
  if (!superOf.has(start)) continue;
  for (const nb of hAdj.get(start)!) {
    if (walked.has(eKey(start, nb))) continue;
    const pts: Pt[] = [tp[start]!];
    let prevN = start;
    let cur = nb;
    walked.add(eKey(start, nb));
    // stay inside the same super node: skip
    while (!superOf.has(cur)) {
      pts.push(tp[cur]!);
      const nx = hAdj.get(cur)!.find((x) => x !== prevN && !walked.has(eKey(cur, x)));
      if (nx === undefined) break;
      walked.add(eKey(cur, nx));
      prevN = cur;
      cur = nx;
    }
    if (!superOf.has(cur)) continue; // dangling end
    pts.push(tp[cur]!);
    const a = superOf.get(start)!;
    const b = superOf.get(cur)!;
    if (a === b) continue;
    chains.push({ a, b, pts, km: polylineLength(pts) });
  }
}
// simplify the super graph: shortest of parallel chains, splice degree-2 junctions, drop dangling ones
const centre = (s: number): Pt => {
  if (s < 1000) return townKm[s]!;
  const ps = junctionPts[s - 1000]!;
  return [ps.reduce((a, p) => a + p[0], 0) / ps.length, ps.reduce((a, p) => a + p[1], 0) / ps.length];
};
let links = chains.map((c) => ({ ...c, pts: [centre(c.a), ...c.pts.slice(1, -1), centre(c.b)] }));
for (let iter = 0; iter < 50; iter++) {
  const best = new Map<string, (typeof links)[number]>();
  for (const l of links) {
    if (l.a === l.b) continue;
    const k = l.a < l.b ? `${l.a}-${l.b}` : `${l.b}-${l.a}`;
    const len = polylineLength(l.pts);
    const cur = best.get(k);
    if (!cur || len < polylineLength(cur.pts)) best.set(k, l);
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
  links.push({ a, b, pts: [...p1, ...p2.slice(1)], km: 0 });
}
// final graph in dish units (towns first, in TOWNS order, then junctions)
const superIds = [...new Set(links.flatMap((l) => [l.a, l.b]))].sort((x, y) => x - y);
const gIndex = new Map<number, number>();
const gNodes: { x: number; y: number; food: number }[] = [];
towns.forEach((_, ti) => { gIndex.set(ti, gNodes.length); const p = townDish[ti]!; gNodes.push({ x: round(p[0], 6), y: round(p[1], 6), food: ti }); });
for (const s of superIds) {
  if (s < 1000) continue;
  gIndex.set(s, gNodes.length);
  const p = kmToDish(centre(s));
  gNodes.push({ x: round(p[0], 6), y: round(p[1], 6), food: -1 });
}
const gEdges = links.map((l) => {
  const pathKm = simplify(l.pts, 0.25);
  const path = pathKm.map((p) => kmToDish(p).map((v) => round(v, 6)) as [number, number]);
  return { a: gIndex.get(l.a)!, b: gIndex.get(l.b)!, length: round(polylineLength(path), 6), path };
});
const railGraph = { nodes: gNodes, edges: gEdges };
const chordGraph = { nodes: gNodes, edges: gEdges.map((e) => ({ a: e.a, b: e.b, length: Math.hypot(gNodes[e.b]!.x - gNodes[e.a]!.x, gNodes[e.b]!.y - gNodes[e.a]!.y) })) };
const mTrack = metricsMod.computeMetrics(railGraph);
const mChord = metricsMod.computeMetrics(chordGraph);
const stats = `${ways.length} ways, ${NT} track nodes; towns on track ${[...townsOnTrack].filter((v) => v >= 0).length}/36; graph ${gNodes.length} nodes (${gNodes.length - towns.length} junctions), ${gEdges.length} edges`;
return { railGraph, mTrack, mChord, stats };
}
const main = buildRail(MAIN_OPERATORS);
const jrOnly = buildRail(JR_OPERATORS);

// ---------------------------------------------------------------- output
const out = {
  id: 'tokyo-tero2010',
  title: 'Tokyo (Tero et al. 2010)',
  citation: 'Tero A, Takagi S, Saigusa T, Ito K, Bebber DP, Fricker MD, Yumiki K, Kobayashi R, Nakagaki T. Rules for biologically inspired adaptive network design. Science 327:439-442 (2010).',
  approximate: true,
  notes: [
    'The paper gives no coordinates. The 36 white dots of Fig. 1A were digitised and matched to real towns; each town sits at its main OSM railway station. Every node is approximate.',
    'Positions are dish units (0 to 1 across the field; the dish circle has centre 0.5, 0.5 and radius 0.47). dishMm 170 matches the paper arena width.',
    'Tokyo is the hub: the solver aggregates seven food sources there (weight 7).',
    'mask: light painters (value 1, mode max) covering the sea, Tokyo Bay and the big lakes, from Natural Earth 1:10m land (public domain) and the big lakes from OpenStreetMap (ODbL). Tile edges sit on a 1/256 grid, so fields whose size is a multiple of 256 show no seams.',
    'rail: JR plus the main private lines between the 36 towns, from OpenStreetMap (ODbL 1.0, OpenStreetMap contributors) via the Overpass API; towns own the track within 1.5 km of their station (8 km for Tokyo); junctions of the track are kept as non-food nodes.',
  ],
  dishMm: DISH_MM,
  mmPerUnit: round(MM_PER_UNIT, 6),
  kmPerUnit: round(KM_PER_UNIT, 4),
  kmPerMm: round(KM_PER_UNIT / MM_PER_UNIT, 4),
  projection: { type: 'equirectangular', lat0: round(lat0, 6), lon0: round(lon0, 6), kmPerDegLon: round(KX, 4), kmPerDegLat: KY, centerKm: [round(mec.c[0], 4), round(mec.c[1], 4)], kmPerUnit: round(KM_PER_UNIT, 6) },
  hub: 'tokyo',
  hubWeight: HUB_WEIGHT,
  nodes: towns.map((t, i) => ({
    id: t.id,
    name: t.name,
    station: t.station,
    osmStation: t.osmStation,
    lat: round(t.lat, 6),
    lon: round(t.lon, 6),
    x: round(townDish[i]![0], 6),
    y: round(townDish[i]![1], 6),
    figPx: t.px,
    approximate: true,
    ...(nudgedKm[i]! > 0 ? { nudgedKm: nudgedKm[i] } : {}),
    ...(t.hub ? { hub: true, weight: HUB_WEIGHT } : { weight: 1 }),
  })),
  foodNodes: townDish.map((p) => [round(p[0], 6), round(p[1], 6)]),
  mask: {
    channel: 'light',
    value: 1,
    mode: 'max',
    source: 'Natural Earth 1:10m physical land and lakes (public domain, naturalearthdata.com); Kasumigaura, Kitaura, Sotonasakaura, Inbanuma and Teganuma from OpenStreetMap (ODbL 1.0)',
    polygons: [...waterPolys, ...lakePolys].map((q) => q.map((p) => [round(p[0], 6), round(p[1], 6)])),
  },
  rail: {
    source: 'OpenStreetMap via the Overpass API (railway=rail, no service tag, not high speed; JR East, JR Central and the main private operators)',
    licence: 'ODbL 1.0, (c) OpenStreetMap contributors',
    graph: main.railGraph,
    metrics: pick(main.mTrack),
    metricsChord: pick(main.mChord),
    jrOnly: { graph: jrOnly.railGraph, metrics: pick(jrOnly.mTrack), metricsChord: pick(jrOnly.mChord) },
    paper: { tl: 1.8, md: 0.85, ft: 0.96 },
  },
};
writeFileSync(OUT, JSON.stringify(out) + '\n');

console.log(`wrote ${OUT} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB)`);
console.log(`stations snapped ${snapped}/${towns.length}; missing: ${towns.filter((t) => t.osmStation === null).map((t) => t.name).join(', ') || 'none'}`);
console.log(`scale ${(KM_PER_UNIT / MM_PER_UNIT).toFixed(3)} km per dish mm; towns' circle radius ${mec.r.toFixed(1)} km`);
console.log(`mask: ${waterPolys.length} water + ${lakePolys.length} lake polygons; towns in water (moved inland): ${townsInWater.map((n) => `${n} ${nudgedKm[towns.findIndex((t) => t.name === n)]} km`).join(', ') || 'none'}`);
for (const [label, r] of [['JR + main private', main], ['JR only', jrOnly]] as const) {
  console.log(`rail ${label}: ${r.stats}`);
  console.log(`  metrics (track lengths): ${JSON.stringify(pick(r.mTrack))}`);
  console.log(`  metrics (straight links): ${JSON.stringify(pick(r.mChord))}`);
}
console.log(`paper rail: TL 1.8, MD 0.85, FT 0.96`);
