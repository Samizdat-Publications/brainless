// Cuts the Gemini oat-flake sheet (12 flakes on white) into a texture atlas for src/render/food.ts.
//   node tools/gen/food-atlas.mjs [assets/build/gen/food/oats-02.png]
// Outputs (committed): assets/food/oat-albedo.png (RGBA, straight alpha, colors bled past the edge),
// assets/food/oat-normal.png (RGB tangent-space normal, A = relative thickness), assets/food/oat-atlas.json.
// The source is a JPEG with a .png name (the Gemini CLI default), so Chrome decodes it.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';
import { launchChrome } from '../qa/browser.mjs';

const SRC = process.argv[2] ?? 'assets/build/gen/food/oats-02.png';
const OUT = 'assets/food';
const COLS = 4, ROWS = 3, CELL = 512;

// ---- decode via Chrome ---------------------------------------------------------
async function decode(file) {
  const b = await launchChrome();
  try {
    const page = await b.newPage();
    const uri = `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
    /* global Image, OffscreenCanvas, btoa -- these run inside Chrome */
    const res = await page.evaluate(async (u) => {
      const img = new Image(); img.src = u; await img.decode();
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let s = ''; const CH = 0x8000;
      for (let i = 0; i < d.length; i += CH) s += String.fromCharCode.apply(null, d.subarray(i, i + CH));
      return { w: c.width, h: c.height, b64: btoa(s) };
    }, uri);
    return { w: res.w, h: res.h, px: new Uint8Array(Buffer.from(res.b64, 'base64')) };
  } finally { await b.close(); }
}

// ---- PNG encode ------------------------------------------------------------------
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) { let c = -1; for (const x of buf) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  // Filter: Paeth on every row (good for photos).
  const stride = w * 4; const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 4;
    for (let i = 0; i < stride; i++) {
      const x = rgba[y * stride + i]; const a = i >= 4 ? rgba[y * stride + i - 4] : 0;
      const b = y > 0 ? rgba[(y - 1) * stride + i] : 0; const c = y > 0 && i >= 4 ? rgba[(y - 1) * stride + i - 4] : 0;
      const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      raw[y * (stride + 1) + 1 + i] = (x - pr) & 255;
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- helpers ---------------------------------------------------------------------
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { let s = 0; for (let x = -r; x <= r; x++) s += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) { tmp[y * w + x] = s / (2 * r + 1); s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)]; } }
  for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = s / (2 * r + 1); s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; } }
  return out;
}
/** Chamfer distance (in px) from every inside pixel to the nearest outside pixel. */
function distanceInside(mask, w, h) {
  const INF = 1e9; const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = mask[i] ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (!d[i]) continue;
    d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414); }
  return d;
}

// ---- main ------------------------------------------------------------------------
const { w, h, px } = await decode(SRC);
console.log(`decoded ${SRC}: ${w}x${h}`);
// "Inkness": distance from paper white. Oat is warm (blue channel low); shadows are neutral gray.
const ink = new Float32Array(w * h);
for (let i = 0; i < w * h; i++) {
  const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
  const chroma = r - b; const dark = 255 - (r + g + b) / 3;
  ink[i] = chroma * 1.6 + Math.max(0, dark - 45) * 0.5; // neutral gray shadows stay out
}
const hard = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) hard[i] = ink[i] > 22 ? 1 : 0;

// Connected components (4-neighbour) on the hard mask.
const label = new Int32Array(w * h); const comps = [];
for (let s = 0; s < w * h; s++) {
  if (!hard[s] || label[s]) continue;
  const id = comps.length + 1; const stack = [s]; label[s] = id;
  let n = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
  while (stack.length) {
    const i = stack.pop(); const x = i % w, y = (i / w) | 0; n++;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    for (const j of [i - 1, i + 1, i - w, i + w]) {
      if (j < 0 || j >= w * h || label[j] || !hard[j]) continue;
      if ((j === i - 1 && x === 0) || (j === i + 1 && x === w - 1)) continue;
      label[j] = id; stack.push(j);
    }
  }
  comps.push({ id, n, x0, y0, x1, y1 });
}
const flakes = comps.filter((c) => c.n > 8000).sort((a, b) => b.n - a.n).slice(0, COLS * ROWS);
if (flakes.length !== COLS * ROWS) throw new Error(`expected ${COLS * ROWS} flakes, found ${flakes.length}`);
flakes.sort((a, b) => (Math.round((a.y0 + a.y1) / 2 / (h / ROWS)) - Math.round((b.y0 + b.y1) / 2 / (h / ROWS))) || a.x0 - b.x0);

const PAD = 10;
const maxDim = Math.max(...flakes.map((f) => Math.max(f.x1 - f.x0, f.y1 - f.y0))) + 2 * PAD;
const scale = Math.min(1, CELL / maxDim); // one scale for all, so relative flake sizes survive
const AW = COLS * CELL, AH = ROWS * CELL;
const albedo = new Uint8Array(AW * AH * 4); const normal = new Uint8Array(AW * AH * 4);
const manifest = { source: SRC, cols: COLS, rows: ROWS, cell: CELL, pxPerCellUnit: CELL, sourceScale: scale, variants: [] };

const sample = (arr, ch, sx, sy) => { // bilinear on the source, channel ch of 4
  const x = Math.min(w - 1.001, Math.max(0, sx)), y = Math.min(h - 1.001, Math.max(0, sy));
  const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi; const i = (yi * w + xi) * 4 + ch;
  return (arr[i] * (1 - fx) + arr[i + 4] * fx) * (1 - fy) + (arr[i + w * 4] * (1 - fx) + arr[i + w * 4 + 4] * fx) * fy;
};
const sampleF = (arr, sx, sy) => {
  const x = Math.min(w - 1.001, Math.max(0, sx)), y = Math.min(h - 1.001, Math.max(0, sy));
  const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi; const i = yi * w + xi;
  return (arr[i] * (1 - fx) + arr[i + 1] * fx) * (1 - fy) + (arr[i + w] * (1 - fx) + arr[i + w + 1] * fx) * fy;
};

flakes.forEach((f, k) => {
  const col = k % COLS, row = (k / COLS) | 0;
  const cx = (f.x0 + f.x1) / 2, cy = (f.y0 + f.y1) / 2;
  // Per-cell working buffers.
  const a = new Float32Array(CELL * CELL); const rgb = new Float32Array(CELL * CELL * 3); const lum = new Float32Array(CELL * CELL);
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
    const sx = cx + (x + 0.5 - CELL / 2) / scale, sy = cy + (y + 0.5 - CELL / 2) / scale;
    const xi = Math.round(sx), yi = Math.round(sy);
    const own = xi >= 0 && yi >= 0 && xi < w && yi < h && (label[yi * w + xi] === f.id || label[yi * w + xi] === 0);
    const ik = sampleF(ink, sx, sy);
    const i = y * CELL + x;
    a[i] = own ? smooth(18, 44, ik) : 0;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = sample(px, c, sx, sy);
    lum[i] = (rgb[i * 3] * 0.3 + rgb[i * 3 + 1] * 0.59 + rgb[i * 3 + 2] * 0.11) / 255;
  }
  // Keep only the flake's own blob: remove alpha specks not connected to the main body (small blur gate).
  const inside = new Uint8Array(CELL * CELL); for (let i = 0; i < inside.length; i++) inside[i] = a[i] > 0.5 ? 1 : 0;
  // Fill holes (pale ridges inside the flake read as "white"): flood the outside from the border.
  const outside = new Uint8Array(CELL * CELL); const st = [];
  for (let x = 0; x < CELL; x++) st.push(x, (CELL - 1) * CELL + x);
  for (let y = 0; y < CELL; y++) st.push(y * CELL, y * CELL + CELL - 1);
  while (st.length) {
    const i = st.pop(); if (outside[i] || inside[i]) continue; outside[i] = 1;
    const x = i % CELL, y = (i / CELL) | 0;
    if (x > 0) st.push(i - 1); if (x < CELL - 1) st.push(i + 1); if (y > 0) st.push(i - CELL); if (y < CELL - 1) st.push(i + CELL);
  }
  for (let i = 0; i < inside.length; i++) if (!outside[i] && !inside[i]) { inside[i] = 1; a[i] = 1; }
  // Morphological closing (r px): pale papery notches on the rim read as white; close them so the
  // silhouette stays whole. Closed-in pixels get alpha 1 and colors bled from their neighbors.
  const R = 9; const filled = new Uint8Array(CELL * CELL);
  {
    const notIn = inside.map((v) => 1 - v); const dOut = distanceInside(notIn, CELL, CELL);
    const dil = dOut.map((v, i) => (inside[i] || v <= R ? 1 : 0)); const dIn = distanceInside(dil, CELL, CELL);
    for (let i = 0; i < inside.length; i++) if (!inside[i] && dIn[i] > R) { inside[i] = 1; filled[i] = 1; a[i] = 1; }
  }
  const dist = distanceInside(inside, CELL, CELL);
  let dmax = 0; for (const v of dist) if (v > dmax) dmax = v;
  // Solid body: alpha is only soft in a thin band at the silhouette (pale ridges inside stay opaque,
  // keeping their real color), and the band is choked about 1 px so no paper or shadow fringe survives.
  for (let i = 0; i < a.length; i++) { if (dist[i] > 3) a[i] = 1; else a[i] *= smooth(0.5, 2.5, dist[i]); }
  // Un-blend the white paper from semi-transparent edge pixels, then bleed solid colors outward.
  const solid = new Uint8Array(CELL * CELL);
  for (let i = 0; i < CELL * CELL; i++) {
    if (filled[i]) continue;
    if (a[i] > 0.85) { solid[i] = 1; continue; }
    if (a[i] > 0.2) { for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.min(255, Math.max(0, (rgb[i * 3 + c] - (1 - a[i]) * 255) / a[i])); solid[i] = 1; }
  }
  for (let pass = 0; pass < 24; pass++) {
    const add = [];
    for (let y = 1; y < CELL - 1; y++) for (let x = 1; x < CELL - 1; x++) {
      const i = y * CELL + x; if (solid[i]) continue;
      let n = 0; const s = [0, 0, 0];
      for (const j of [i - 1, i + 1, i - CELL, i + CELL]) if (solid[j]) { n++; for (let c = 0; c < 3; c++) s[c] += rgb[j * 3 + c]; }
      if (n) add.push([i, s[0] / n, s[1] / n, s[2] / n]);
    }
    for (const [i, r, g, b] of add) { rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b; solid[i] = 1; }
  }
  // Beyond the bleed band: one flat color (compresses to nothing; never visible).
  for (let i = 0; i < CELL * CELL; i++) if (!solid[i]) { rgb[i * 3] = 200; rgb[i * 3 + 1] = 180; rgb[i * 3 + 2] = 140; }
  // Height: a soft dome from the edge distance (thin papery rim, thick middle) plus fine texture
  // from luminance detail (dark creases low, pale ridges high).
  const lumBlur = boxBlur(lum, CELL, CELL, 6);
  const height = new Float32Array(CELL * CELL); const thick = new Float32Array(CELL * CELL);
  for (let i = 0; i < CELL * CELL; i++) {
    const t = Math.min(1, dist[i] / Math.max(1, dmax * 0.55));
    thick[i] = Math.sqrt(t);
    height[i] = 0.55 * thick[i] * 6 + (lum[i] - lumBlur[i]) * 13 * a[i];
  }
  const hs = boxBlur(height, CELL, CELL, 1);
  const ox = col * CELL, oy = row * CELL;
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
    const i = y * CELL + x; const o = ((oy + y) * AW + ox + x) * 4;
    albedo[o] = rgb[i * 3]; albedo[o + 1] = rgb[i * 3 + 1]; albedo[o + 2] = rgb[i * 3 + 2]; albedo[o + 3] = Math.round(a[i] * 255);
    const xl = Math.max(0, x - 1), xr = Math.min(CELL - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(CELL - 1, y + 1);
    const dx = (hs[y * CELL + xr] - hs[y * CELL + xl]) * 0.5, dy = (hs[yd * CELL + x] - hs[yu * CELL + x]) * 0.5;
    // Tangent space: +X = u, +Y = v up (image rows go down, so flip dy).
    let nx = -dx, ny = dy, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    normal[o] = Math.round((nx * 0.5 + 0.5) * 255); normal[o + 1] = Math.round((ny * 0.5 + 0.5) * 255); normal[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    normal[o + 3] = Math.round(thick[i] * 255);
  }
  // Size in cell units (1 = CELL px) and in source px, for the mesh aspect.
  let bx0 = CELL, by0 = CELL, bx1 = 0, by1 = 0;
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) if (a[y * CELL + x] > 0.5) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
  manifest.variants.push({ index: k, col, row, bbox: [bx0 / CELL, by0 / CELL, (bx1 + 1) / CELL, (by1 + 1) / CELL], areaPx: f.n });
});

mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/oat-albedo.png`, encodePng(AW, AH, albedo));
// Normal map at half resolution (the fine detail lives in the albedo; keeps the repo lean).
const HW = AW / 2, HH = AH / 2; const half = new Uint8Array(HW * HH * 4);
for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
  const s = [0, 0, 0, 0];
  for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const o = ((2 * y + dy) * AW + 2 * x + dx) * 4; for (let c = 0; c < 4; c++) s[c] += normal[o + c] / 255; }
  let nx = s[0] / 2 - 1, ny = s[1] / 2 - 1, nz = s[2] / 2 - 1; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  const o = (y * HW + x) * 4;
  half[o] = Math.round((nx * 0.5 + 0.5) * 255); half[o + 1] = Math.round((ny * 0.5 + 0.5) * 255); half[o + 2] = Math.round((nz * 0.5 + 0.5) * 255); half[o + 3] = Math.round(s[3] / 4 * 255);
}
writeFileSync(`${OUT}/oat-normal.png`, encodePng(HW, HH, half));
writeFileSync(`${OUT}/oat-atlas.json`, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote ${OUT}/oat-albedo.png, oat-normal.png, oat-atlas.json (${AW}x${AH}, ${flakes.length} variants, scale ${scale.toFixed(3)})`);

// Preview (not committed): the atlas composited over agar-dark, to check the cut edges.
const prev = new Uint8Array(AW * AH * 4);
for (let i = 0; i < AW * AH; i++) {
  const al = albedo[i * 4 + 3] / 255; const bg = [0x2a, 0x36, 0x3e];
  for (let c = 0; c < 3; c++) prev[i * 4 + c] = Math.round(albedo[i * 4 + c] * al + bg[c] * (1 - al));
  prev[i * 4 + 3] = 255;
}
mkdirSync('assets/build/gen/food', { recursive: true });
writeFileSync('assets/build/gen/food/oat-preview.png', encodePng(AW, AH, prev));
