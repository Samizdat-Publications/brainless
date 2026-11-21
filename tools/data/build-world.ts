// Builds the Map Lab global coarse dataset in src/data/world/ (PLAN M6 task 1). Everything ships
// preprocessed and is lazy-loaded only in Map Lab (no runtime fetching from map services):
//   cities.json  GeoNames cities15000 (CC BY 4.0) with population >= 30,000: [lonE3, latE3, pop, name, cc, admin1]
//   land.json    Natural Earth 1:50m land rings (public domain), simplified, [lonE2, latE2, ...] flat
//   lakes.json   Natural Earth 1:50m lakes rings, same format
//   roads.json   Natural Earth 1:10m roads: expressways, major highways and beltways (public domain),
//                simplified polylines, same flat format
//   clips.json   curated region outlines (countries from NE 1:10m admin-0, states from NE 1:50m admin-1)
//   elev.bin     coarse global elevation, 1080 x 540 equirectangular u8 (20 arc-minute cells, rows from
//                90N), value = round(sqrt(max(0, metres)) * 2.6), 0 at or below sea level. Source: AWS
//                Terrain Tiles (Mapzen terrarium encoding, zoom 3), whose sources include SRTM, GMTED and
//                ETOPO1 (attribution in credits).
// Run: npx tsx tools/data/build-world.ts   (raw downloads cached under assets/build/data/, gitignored)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { type Pt, ringArea, simplify, simplifyRing } from './geo.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE = resolve(ROOT, 'assets', 'build', 'data');
const TILES = resolve(CACHE, 'terrarium3');
const OUT = resolve(ROOT, 'src', 'data', 'world');
mkdirSync(TILES, { recursive: true });
mkdirSync(OUT, { recursive: true });

async function cached(name: string, url: string, binary = false): Promise<Buffer> {
  const path = resolve(CACHE, name);
  if (existsSync(path)) return readFileSync(path);
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'brainless-data-builder/0.1' }, signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      writeFileSync(path, buf);
      return buf;
    } catch (e) {
      console.warn(`  ${name}: attempt ${attempt} failed (${String(e)})`);
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
  throw new Error(`could not download ${name}${binary ? ' (binary)' : ''}`);
}
const NE = (n: string) => `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/${n}.geojson`;
type Feature = { properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } | null };
type GeoJson = { features: Feature[] };
const gj = async (n: string): Promise<GeoJson> => JSON.parse((await cached(`${n}.geojson`, NE(n))).toString('utf8')) as GeoJson;

const q2 = (v: number) => Math.round(v * 100);
const flat = (r: readonly Pt[]): number[] => r.flatMap(([lo, la]) => [q2(lo), q2(la)]);

/** Every outer and inner ring of a (Multi)Polygon, [lon, lat]. */
function rings(f: Feature): Pt[][] {
  const g = f.geometry;
  if (!g) return [];
  const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
  return polys.flatMap((p) => p.map((r) => r.map((c) => [c[0]!, c[1]!] as Pt)));
}
function lines(f: Feature): Pt[][] {
  const g = f.geometry;
  if (!g) return [];
  const ls = g.type === 'LineString' ? [g.coordinates as number[][]] : g.type === 'MultiLineString' ? (g.coordinates as number[][][]) : [];
  return ls.map((l) => l.map((c) => [c[0]!, c[1]!] as Pt));
}
function ringsOut(fs: Feature[], tol: number, minArea: number): number[][] {
  const out: number[][] = [];
  for (const f of fs) for (const r of rings(f)) {
    if (Math.abs(ringArea(r)) < minArea) continue;
    const s = simplifyRing(r, tol);
    if (s.length >= 4) out.push(flat(s));
  }
  return out;
}

// ---------------------------------------------------------------- cities (GeoNames)
function buildCities(): void {
  const txt = execFileSync('unzip', ['-p', resolve(CACHE, 'cities15000.zip'), 'cities15000.txt'], { maxBuffer: 64 << 20 }).toString('utf8');
  const rows: [number, number, number, string, string, string][] = [];
  for (const line of txt.split('\n')) {
    const c = line.split('\t');
    if (c.length < 15) continue;
    const pop = Number(c[14]);
    const fcode = c[7] ?? '';
    if (!(pop >= 30_000) || fcode === 'PPLX' || fcode === 'PPLH') continue; // drop city sections and historical places
    rows.push([Math.round(Number(c[5]) * 1000), Math.round(Number(c[4]) * 1000), pop, c[2] || c[1]!, c[8]!, c[10] ?? '']);
  }
  rows.sort((a, b) => b[2] - a[2]);
  writeFileSync(resolve(OUT, 'cities.json'), JSON.stringify(rows));
  console.log(`cities: ${rows.length}`);
}

// ---------------------------------------------------------------- land, lakes, roads, clips
async function buildVectors(): Promise<void> {
  const land = ringsOut((await gj('ne_50m_land')).features, 0.03, 0.02);
  writeFileSync(resolve(OUT, 'land.json'), JSON.stringify(land));
  const lakes = ringsOut((await gj('ne_50m_lakes')).features, 0.03, 0.05);
  writeFileSync(resolve(OUT, 'lakes.json'), JSON.stringify(lakes));
  console.log(`land rings ${land.length}, lake rings ${lakes.length}`);

  const roadsGj = JSON.parse(readFileSync(resolve(CACHE, 'ne_10m_roads.geojson'), 'utf8')) as GeoJson;
  const roads: number[][] = [];
  let pts = 0;
  for (const f of roadsGj.features) {
    const p = f.properties;
    const keep = p.expressway === 1 || p.type === 'Major Highway' || p.type === 'Beltway';
    if (!keep) continue;
    for (const l of lines(f)) {
      const s = simplify(l, 0.01);
      if (s.length < 2) continue;
      const fl = flat(s);
      roads.push(fl);
      pts += s.length;
    }
  }
  writeFileSync(resolve(OUT, 'roads.json'), JSON.stringify(roads));
  console.log(`roads: ${roads.length} polylines, ${pts} points`);

  // Curated outlines: the polygon that holds a reference point (the mainland), simplified.
  const adm0 = JSON.parse(readFileSync(resolve(CACHE, 'ne_10m_admin_0_countries.geojson'), 'utf8')) as GeoJson;
  const adm1 = await gj('ne_50m_admin_1_states_provinces');
  const pick = (fs: Feature[], test: (p: Record<string, unknown>) => boolean, ref: Pt): Pt[] => {
    const f = fs.find((x) => test(x.properties));
    if (!f || !f.geometry) throw new Error('clip feature not found');
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : (g.coordinates as number[][][][]);
    const inRing = (r: Pt[]) => { let ins = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i]!, b = r[j]!; if ((a[1] > ref[1]) !== (b[1] > ref[1]) && ref[0] < ((b[0] - a[0]) * (ref[1] - a[1])) / (b[1] - a[1]) + a[0]) ins = !ins; } return ins; };
    for (const p of polys) { const r = p[0]!.map((c) => [c[0]!, c[1]!] as Pt); if (inRing(r)) return r; }
    throw new Error('no polygon holds the reference point');
  };
  const clips: Record<string, number[]> = {};
  const A0: [string, string, Pt][] = [['GBR', 'uk', [-1.5, 52.5]], ['USA', 'usa', [-98, 39]], ['DEU', 'germany', [10, 51]], ['ITA', 'italy', [12.5, 42]], ['ESP', 'spain', [-3.7, 40.4]], ['JPN', 'japan', [138.5, 36.2]], ['FRA', 'france', [2.5, 46.5]], ['NLD', 'netherlands', [5.3, 52.2]], ['IRL', 'ireland', [-8, 53.3]]];
  for (const [a3, id, ref] of A0) clips[id] = flat(simplifyRing(pick(adm0.features, (p) => p.ADM0_A3 === a3, ref), id === 'usa' ? 0.03 : 0.012));
  const A1: [string, string, Pt][] = [['Ohio', 'ohio', [-82.8, 40.2]], ['Pennsylvania', 'pennsylvania', [-77.6, 40.9]], ['Texas', 'texas', [-99, 31]], ['California', 'california', [-119.5, 37]]];
  for (const [name, id, ref] of A1) clips[id] = flat(simplifyRing(pick(adm1.features, (p) => p.name === name && p.adm0_a3 === 'USA', ref), 0.01));
  writeFileSync(resolve(OUT, 'clips.json'), JSON.stringify(clips));
  console.log(`clips: ${Object.keys(clips).join(', ')}`);
}

// ---------------------------------------------------------------- elevation (terrarium tiles, zoom 3)
/** Minimal PNG decoder: 8-bit RGB or RGBA, non-interlaced (what the terrarium tiles use). */
function decodePng(buf: Buffer): { w: number; h: number; ch: number; px: Uint8Array } {
  let o = 8; let w = 0; let h = 0; let ch = 0; const idat: Buffer[] = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o); const type = buf.toString('latin1', o + 4, o + 8); const data = buf.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0); h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error('png: only 8-bit non-interlaced');
      ch = data[9] === 2 ? 3 : data[9] === 6 ? 4 : 0;
      if (!ch) throw new Error(`png: colour type ${data[9]}`);
    } else if (type === 'IDAT') idat.push(data);
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(w * h * ch); const stride = w * ch;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!; const src = y * (stride + 1) + 1; const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[dst + x - ch]! : 0; const b = y > 0 ? px[dst - stride + x]! : 0; const c = x >= ch && y > 0 ? px[dst - stride + x - ch]! : 0;
      let v = raw[src + x]!;
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[dst + x] = v & 255;
    }
  }
  return { w, h, ch, px };
}

async function buildElevation(): Promise<void> {
  const Z = 3; const N = 1 << Z; const T = 256; const W = N * T;
  const merc = new Float32Array(W * W);
  for (let ty = 0; ty < N; ty++) for (let tx = 0; tx < N; tx++) {
    const png = decodePng(await cached(`terrarium3/${tx}_${ty}.png`, `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${tx}/${ty}.png`, true));
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const i = (y * T + x) * png.ch;
      merc[(ty * T + y) * W + tx * T + x] = png.px[i]! * 256 + png.px[i + 1]! + png.px[i + 2]! / 256 - 32768;
    }
  }
  const EW = 1080; const EH = 540;
  const out = new Uint8Array(EW * EH);
  for (let j = 0; j < EH; j++) {
    const lat = 90 - (j + 0.5) * (180 / EH);
    const latC = Math.max(-85.05, Math.min(85.05, lat));
    const my = (1 - Math.log(Math.tan(Math.PI / 4 + (latC * Math.PI) / 360)) / Math.PI) / 2 * W;
    for (let i = 0; i < EW; i++) {
      const mx = ((i + 0.5) / EW) * W;
      // 3x3 box over the Mercator pixels this cell covers (keeps peaks from aliasing away)
      let s = 0; let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = Math.min(W - 1, Math.max(0, Math.floor(my) + dy)); const xx = (Math.floor(mx) + dx + W) % W;
        s += merc[yy * W + xx]!; n++;
      }
      const m = s / n;
      out[j * EW + i] = Math.min(255, Math.round(Math.sqrt(Math.max(0, m)) * 2.6));
    }
  }
  writeFileSync(resolve(OUT, 'elev.bin'), out);
  console.log(`elevation ${EW}x${EH} written`);
}

buildCities();
await buildVectors();
await buildElevation();
