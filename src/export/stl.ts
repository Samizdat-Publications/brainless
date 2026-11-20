// export/stl: the tube network as a printable relief (DESIGN section "STL relief export", TECH
// "STL"). Thickness field -> relief height map in mm -> watertight column mesh on a base plate ->
// binary STL. Pure TypeScript with no GPU, DOM or three.js, so the harness, a worker and the QA
// scripts can all run it headless.
//
// Input grid: the sim's thickness readback, row-major Float32Array, w x w, values 0..1, cell (x, y)
// centred at dish ((x + 0.5) / w, (y + 0.5) / w) with y down (the detectors' layout). The dish circle
// is centre (0.5, 0.5), radius 0.47.
//
// Relief: cells at or above `threshold` (or at or above `thresholdLow` and 8-connected to one above
// `threshold`, the game's drawing hysteresis) are raised minReliefMm..maxReliefMm, scaled by
// thickness with `gamma`, rounded to `stepMm` (one print layer). Raised features narrower than
// minLineMm are widened so an FDM nozzle can lay them down (two 0.4 mm lines by default).
//
// Mesh: every plate cell is a flat-topped prism from z = 0 to baseMm + relief. Walls exist only where
// neighbouring tops differ (or at the plate edge), every face is split at exactly the vertices its
// neighbours use (no T-junctions), and 2 x 2 blocks whose solids would meet only along a diagonal
// edge are filled, so the result is closed, edge-manifold and outward-wound by construction. Flat
// tops and the bottom are merged into row runs. Millimetres, Z up, the dish centre on the origin,
// dish "up" (y = 0) toward +Y so the print reads like the screen when seen from above. A round plate
// has a stair-stepped rim (one cell, about 0.3 mm at 512 cells), which slicers print as a smooth edge.

/** Height value marking a cell with no plate under it (outside a round plate). */
export const NO_PLATE = -1;

export type PlateShape = 'round' | 'square';

export interface ReliefOptions {
  /** Plate diameter (round) or edge length (square) in mm. Default 150, fits 180 to 256 mm beds. */
  plateMm: number;
  plate: PlateShape;
  /** Base plate thickness in mm under everything. Default 2. */
  baseMm: number;
  /** Relief height range above the plate in mm. Defaults 0.8 (four 0.2 mm layers) and 4. */
  minReliefMm: number;
  maxReliefMm: number;
  /** Height curve: relief = min + (max - min) * t^gamma, t the thickness above threshold. Default 1. */
  gamma: number;
  /** Relief heights are rounded to this step (a print layer). 0 keeps them continuous. Default 0.2. */
  stepMm: number;
  /** Drawing thresholds on thickness (the gel's floor). Defaults 0.10 and 0.05. */
  threshold: number;
  thresholdLow: number;
  /** Narrowest raised line in mm. Default 0.8 (two 0.4 mm nozzle widths). 0 turns widening off. */
  minLineMm: number;
  /** Zero the relief outside the dish circle (a round plate always crops). Default true. */
  cropToDish: boolean;
  dishCenterX: number;
  dishCenterY: number;
  dishRadius: number;
  /** Mirror dish rows so dish y = 0 lands at +Y (reads like the screen from above). Default true. */
  flipY: boolean;
  /** Block-max downsample factor applied by exportReliefStl before anything else. Default 1. */
  downsample: number;
  /**
   * exportReliefStl doubles the downsample factor until the STL is at most this many bytes.
   * Default 40 MB (a realistic 512 network is about 9 MB; worst-case 512 noise is about 44 MB).
   */
  maxBytes: number;
}

export const RELIEF_DEFAULTS: Readonly<ReliefOptions> = {
  plateMm: 150,
  plate: 'round',
  baseMm: 2,
  minReliefMm: 0.8,
  maxReliefMm: 4,
  gamma: 1,
  stepMm: 0.2,
  threshold: 0.1,
  thresholdLow: 0.05,
  minLineMm: 0.8,
  cropToDish: true,
  dishCenterX: 0.5,
  dishCenterY: 0.5,
  dishRadius: 0.47,
  flipY: true,
  downsample: 1,
  maxBytes: 40 * 1024 * 1024,
};

export function reliefOptions(opts: Partial<ReliefOptions> = {}): ReliefOptions {
  const o = { ...RELIEF_DEFAULTS, ...opts };
  if (!(o.plateMm > 0)) throw new Error('plateMm must be positive');
  if (!(o.baseMm > 0)) throw new Error('baseMm must be positive (the plate closes the bottom)');
  if (!(o.minReliefMm > 0) || o.maxReliefMm < o.minReliefMm) throw new Error('need 0 < minReliefMm <= maxReliefMm');
  if (!(o.downsample >= 1)) throw new Error('downsample must be 1 or more');
  return o;
}

/** Size of one grid cell in mm on the finished plate. */
export function cellMm(w: number, opts: Partial<ReliefOptions> = {}): number {
  const o = { ...RELIEF_DEFAULTS, ...opts };
  return o.plate === 'round' ? o.plateMm / (2 * o.dishRadius * w) : o.plateMm / w;
}

/** Block-max downsample of a w x w grid by an integer factor (ceil(w / f) cells a side). */
export function downsampleMax(grid: Float32Array, w: number, factor: number): { grid: Float32Array; w: number } {
  const f = Math.max(1, Math.floor(factor));
  if (f === 1) return { grid, w };
  const g = Math.ceil(w / f);
  const out = new Float32Array(g * g);
  for (let y = 0; y < w; y++) {
    const oy = Math.floor(y / f) * g;
    for (let x = 0; x < w; x++) {
      const v = grid[y * w + x]!;
      const k = oy + Math.floor(x / f);
      if (v > out[k]!) out[k] = v;
    }
  }
  return { grid: out, w: g };
}

/** Offsets (dx, dy) of the disk of radius r cells (centre distance <= r). */
function diskOffsets(r: number): Int32Array {
  const R = Math.floor(r);
  const out: number[] = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) if (dx * dx + dy * dy <= r * r + 1e-9) out.push(dx, dy);
  return Int32Array.from(out);
}

/** Morphological dilation of a mask by a disk (cells outside the grid count as unset). */
function dilate(mask: Uint8Array, w: number, disk: Int32Array): Uint8Array {
  const out = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      for (let k = 0; k < disk.length; k += 2) {
        const nx = x + disk[k]!, ny = y + disk[k + 1]!;
        if (nx >= 0 && ny >= 0 && nx < w && ny < w) out[ny * w + nx] = 1;
      }
    }
  }
  return out;
}

/** Morphological erosion by a disk (cells outside the grid count as unset). */
function erode(mask: Uint8Array, w: number, disk: Int32Array): Uint8Array {
  const out = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      let keep = 1;
      for (let k = 0; k < disk.length && keep; k += 2) {
        const nx = x + disk[k]!, ny = y + disk[k + 1]!;
        if (nx < 0 || ny < 0 || nx >= w || ny >= w || !mask[ny * w + nx]) keep = 0;
      }
      out[y * w + x] = keep;
    }
  }
  return out;
}

/**
 * Relief heights in mm per cell (w x w, same layout as the input): 0 for bare plate, minReliefMm to
 * maxReliefMm for tissue, NO_PLATE (-1) for cells outside a round plate.
 */
export function reliefHeightmap(grid: Float32Array, w: number, opts: Partial<ReliefOptions> = {}): Float32Array {
  const o = reliefOptions(opts);
  if (grid.length < w * w) throw new Error(`grid has ${grid.length} cells, expected ${w * w}`);
  const n = w * w;
  const hi = o.threshold;
  const lo = Math.min(hi, o.thresholdLow);
  const r2 = o.dishRadius * o.dishRadius;
  const inDish = new Uint8Array(n);
  for (let y = 0; y < w; y++) {
    const dy = (y + 0.5) / w - o.dishCenterY;
    for (let x = 0; x < w; x++) {
      const dx = (x + 0.5) / w - o.dishCenterX;
      inDish[y * w + x] = dx * dx + dy * dy <= r2 ? 1 : 0;
    }
  }
  const crop = o.cropToDish || o.plate === 'round';
  const value = (k: number): number => {
    const v = grid[k]!;
    return Number.isFinite(v) && (!crop || inDish[k]) ? v : 0;
  };

  // Hysteresis: strong cells seed an 8-connected flood through weak cells.
  const raised = new Uint8Array(n);
  const stack: number[] = [];
  for (let k = 0; k < n; k++) if (value(k) >= hi) { raised[k] = 1; stack.push(k); }
  while (stack.length) {
    const k = stack.pop()!;
    const x = k % w, y = (k - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= w) continue;
        const nk = ny * w + nx;
        if (!raised[nk] && value(nk) >= lo) { raised[nk] = 1; stack.push(nk); }
      }
    }
  }

  const span = o.maxReliefMm - o.minReliefMm;
  const quant = (h: number): number => {
    const q = o.stepMm > 0 ? Math.round(h / o.stepMm) * o.stepMm : h;
    return Math.min(o.maxReliefMm, Math.max(o.minReliefMm, q));
  };
  const heights = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    if (!raised[k]) continue;
    const t = Math.min(1, Math.max(0, (value(k) - lo) / Math.max(1e-6, 1 - lo)));
    heights[k] = quant(o.minReliefMm + span * Math.pow(t, o.gamma));
  }

  // Minimum line width: a disk of radius R cells spans 2R + 1 cells, so R is the smallest integer
  // with (2R + 1) * cell >= minLineMm. Raised cells that disk cannot fit inside (not covered by the
  // morphological opening) are thin; grow them by R, taking the tallest raised height in reach (at
  // least minReliefMm).
  const cell = cellMm(w, o);
  const R = Math.max(0, Math.ceil((o.minLineMm / cell - 1) / 2 - 1e-9));
  if (R > 0) {
    const disk = diskOffsets(R);
    const covered = dilate(erode(raised, w, disk), w, disk);
    const thin = new Uint8Array(n);
    let any = false;
    for (let k = 0; k < n; k++) if (raised[k] && !covered[k]) { thin[k] = 1; any = true; }
    if (any) {
      const grow = dilate(thin, w, disk);
      const src = heights.slice();
      for (let y = 0; y < w; y++) {
        for (let x = 0; x < w; x++) {
          const k = y * w + x;
          if (!grow[k] || raised[k] || (crop && !inDish[k])) continue;
          let best = o.minReliefMm;
          for (let d = 0; d < disk.length; d += 2) {
            const nx = x + disk[d]!, ny = y + disk[d + 1]!;
            if (nx < 0 || ny < 0 || nx >= w || ny >= w) continue;
            const nk = ny * w + nx;
            if (raised[nk] && src[nk]! > best) best = src[nk]!;
          }
          heights[k] = best;
        }
      }
    }
  }

  if (o.plate === 'round') for (let k = 0; k < n; k++) if (!inDish[k]) heights[k] = NO_PLATE;
  return heights;
}

export interface Mesh {
  /** xyz per vertex, mm. */
  positions: Float32Array;
  /** Three vertex indices per triangle, counter-clockwise seen from outside. */
  indices: Uint32Array;
}

/**
 * Column tops (baseMm + relief) per cell with 0 for no plate, after filling every 2 x 2 block whose
 * solid parts would touch only along the shared corner line (that edge would carry four faces).
 * Tops only ever rise, to values already present, so the loop terminates.
 */
function solidTops(heights: Float32Array, w: number, baseMm: number, flipY: boolean): Float32Array {
  const T = new Float32Array(w * w);
  for (let y = 0; y < w; y++) {
    const sy = flipY ? w - 1 - y : y;
    for (let x = 0; x < w; x++) {
      const h = heights[sy * w + x]!;
      T[y * w + x] = h >= 0 && Number.isFinite(h) ? baseMm + h : 0;
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (let y = 0; y + 1 < w; y++) {
      for (let x = 0; x + 1 < w; x++) {
        const a = y * w + x, b = a + 1, c = a + w + 1, d = a + w;
        const A = T[a]!, B = T[b]!, C = T[c]!, D = T[d]!;
        if (Math.min(A, C) > Math.max(B, D)) {
          const raise = B >= D ? b : d;
          T[raise] = Math.min(A, C);
          changed = true;
        } else if (Math.min(B, D) > Math.max(A, C)) {
          const raise = A >= C ? a : c;
          T[raise] = Math.min(B, D);
          changed = true;
        }
      }
    }
  }
  return T;
}

/**
 * Watertight relief mesh from a w x w height map (reliefHeightmap output). The grid is w * cellMm
 * across, centred on the origin, z = 0 at the bottom of the plate.
 */
export function buildReliefMesh(heights: Float32Array, w: number, opts: Partial<ReliefOptions> = {}): Mesh {
  const o = reliefOptions(opts);
  if (heights.length < w * w) throw new Error(`heights has ${heights.length} cells, expected ${w * w}`);
  const T = solidTops(heights, w, o.baseMm, o.flipY);
  const cell = cellMm(w, o);
  const half = (w * cell) / 2;
  const top = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= w ? 0 : T[y * w + x]!);
  const W1 = w + 1;

  // Walls: one per cell edge whose two sides differ. Stored as corner P, corner Q (P -> Q with
  // the solid side such that (Q - P) x up points outward), lo, hi.
  const wallP: number[] = [], wallQ: number[] = [], wallLo: number[] = [], wallHi: number[] = [];
  const levels: (number[] | undefined)[] = new Array(W1 * W1);
  const addLevel = (c: number, z: number): void => {
    const l = levels[c];
    if (!l) levels[c] = [z];
    else if (!l.includes(z)) l.push(z);
  };
  const addWall = (p: number, q: number, lo: number, hi: number): void => {
    wallP.push(p); wallQ.push(q); wallLo.push(lo); wallHi.push(hi);
    addLevel(p, lo); addLevel(p, hi); addLevel(q, lo); addLevel(q, hi);
  };
  // Edges on vertical grid lines x = i between cells (i - 1, j) and (i, j).
  for (let j = 0; j < w; j++) {
    for (let i = 0; i <= w; i++) {
      const L = top(i - 1, j), R = top(i, j);
      if (L === R) continue;
      const lower = j * W1 + i, upper = (j + 1) * W1 + i;
      if (L > R) addWall(lower, upper, R, L); // outward +x
      else addWall(upper, lower, L, R); // outward -x
    }
  }
  // Edges on horizontal grid lines y = j between cells (i, j - 1) and (i, j).
  for (let j = 0; j <= w; j++) {
    for (let i = 0; i < w; i++) {
      const B = top(i, j - 1), A = top(i, j);
      if (A === B) continue;
      const left = j * W1 + i, right = j * W1 + i + 1;
      if (B > A) addWall(right, left, A, B); // outward +y
      else addWall(left, right, B, A); // outward -y
    }
  }
  for (const l of levels) l?.sort((a, b) => a - b);

  // Vertices: one per (corner, level) in use.
  const pos: number[] = [];
  const vidx: (number[] | undefined)[] = new Array(W1 * W1);
  const vertex = (c: number, z: number): number => {
    const l = levels[c]!;
    let v = vidx[c];
    if (!v) { v = new Array<number>(l.length).fill(-1); vidx[c] = v; }
    const k = l.indexOf(z);
    if (k < 0) throw new Error('internal: level not registered at corner');
    if (v[k]! < 0) {
      const cx = c % W1, cy = (c - cx) / W1;
      v[k] = pos.length / 3;
      pos.push(cx * cell - half, cy * cell - half, z);
    }
    return v[k]!;
  };
  const idx: number[] = [];

  for (let k = 0; k < wallP.length; k++) {
    const p = wallP[k]!, q = wallQ[k]!, lo = wallLo[k]!, hi = wallHi[k]!;
    const lp = levels[p]!.filter((z) => z >= lo && z <= hi);
    const lq = levels[q]!.filter((z) => z >= lo && z <= hi);
    let i = 0, j = 0;
    while (i < lp.length - 1 || j < lq.length - 1) {
      if (i < lp.length - 1 && (j === lq.length - 1 || lp[i + 1]! <= lq[j + 1]!)) {
        idx.push(vertex(p, lp[i]!), vertex(q, lq[j]!), vertex(p, lp[i + 1]!));
        i++;
      } else {
        idx.push(vertex(p, lp[i]!), vertex(q, lq[j]!), vertex(q, lq[j + 1]!));
        j++;
      }
    }
  }

  // Horizontal faces as row runs. Chain vertices: the corners along the run's two long edges whose
  // level list holds z (exactly the vertices the neighbouring faces use there).
  const chain = (row: number, x0: number, x1: number, z: number): number[] => {
    const out: number[] = [];
    for (let x = x0; x <= x1; x++) {
      const c = row * W1 + x;
      if (levels[c]?.includes(z)) out.push(c);
      else if (x === x0 || x === x1) throw new Error('internal: run end without a wall');
    }
    return out;
  };
  const zipper = (b: number[], u: number[], z: number, up: boolean): void => {
    let i = 0, j = 0;
    const x = (c: number): number => c % W1;
    while (i < b.length - 1 || j < u.length - 1) {
      let t: [number, number, number];
      if (i < b.length - 1 && (j === u.length - 1 || x(b[i + 1]!) <= x(u[j + 1]!))) {
        t = [vertex(b[i]!, z), vertex(b[i + 1]!, z), vertex(u[j]!, z)];
        i++;
      } else {
        t = [vertex(b[i]!, z), vertex(u[j + 1]!, z), vertex(u[j]!, z)];
        j++;
      }
      if (up) idx.push(t[0], t[1], t[2]);
      else idx.push(t[0], t[2], t[1]);
    }
  };
  for (let y = 0; y < w; y++) {
    // Tops: runs of equal height.
    let x = 0;
    while (x < w) {
      const z = T[y * w + x]!;
      let e = x;
      while (e + 1 < w && T[y * w + e + 1] === z) e++;
      if (z > 0) zipper(chain(y, x, e + 1, z), chain(y + 1, x, e + 1, z), z, true);
      x = e + 1;
    }
    // Bottom: runs of plate cells.
    x = 0;
    while (x < w) {
      if (T[y * w + x]! <= 0) { x++; continue; }
      let e = x;
      while (e + 1 < w && T[y * w + e + 1]! > 0) e++;
      zipper(chain(y, x, e + 1, 0), chain(y + 1, x, e + 1, 0), 0, false);
      x = e + 1;
    }
  }

  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

const HEADER_BYTES = 80;
const FACET_BYTES = 50;

/** Binary STL (little-endian): 80-byte header, uint32 count, 50 bytes per facet with unit normals. */
export function writeBinaryStl(mesh: Mesh, name = 'BRAINLESS relief'): Uint8Array {
  const { positions: P, indices: I } = mesh;
  const n = Math.floor(I.length / 3);
  const bytes = new Uint8Array(HEADER_BYTES + 4 + n * FACET_BYTES);
  const dv = new DataView(bytes.buffer);
  // ASCII header; never starting with "solid", which some readers take for an ASCII STL.
  let head = `BRAINLESS ${name}`.replace(/[^\x20-\x7e]/g, '?');
  if (/^solid/i.test(head)) head = `_${head}`;
  for (let i = 0; i < Math.min(HEADER_BYTES, head.length); i++) bytes[i] = head.charCodeAt(i);
  dv.setUint32(HEADER_BYTES, n, true);
  let off = HEADER_BYTES + 4;
  for (let t = 0; t < n; t++) {
    const a = I[3 * t]! * 3, b = I[3 * t + 1]! * 3, c = I[3 * t + 2]! * 3;
    const ux = P[b]! - P[a]!, uy = P[b + 1]! - P[a + 1]!, uz = P[b + 2]! - P[a + 2]!;
    const vx = P[c]! - P[a]!, vy = P[c + 1]! - P[a + 1]!, vz = P[c + 2]! - P[a + 2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len > 0) { nx /= len; ny /= len; nz /= len; }
    dv.setFloat32(off, nx, true); dv.setFloat32(off + 4, ny, true); dv.setFloat32(off + 8, nz, true);
    off += 12;
    for (const v of [a, b, c]) {
      dv.setFloat32(off, P[v]!, true); dv.setFloat32(off + 4, P[v + 1]!, true); dv.setFloat32(off + 8, P[v + 2]!, true);
      off += 12;
    }
    dv.setUint16(off, 0, true);
    off += 2;
  }
  return bytes;
}

export interface StlData {
  header: string;
  /** Unindexed: 9 floats (three xyz vertices) per triangle. */
  positions: Float32Array;
  /** 3 floats per triangle, as stored in the file. */
  normals: Float32Array;
  triangles: number;
}

/** Parse a binary STL. Throws if the size does not match the facet count. */
export function readBinaryStl(bytes: Uint8Array): StlData {
  if (bytes.length < HEADER_BYTES + 4) throw new Error('too short for a binary STL');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(HEADER_BYTES, true);
  const want = HEADER_BYTES + 4 + n * FACET_BYTES;
  if (bytes.length !== want) throw new Error(`binary STL claims ${n} facets (${want} bytes) but has ${bytes.length} bytes`);
  let header = '';
  for (let i = 0; i < HEADER_BYTES; i++) {
    const ch = bytes[i]!;
    if (ch === 0) break;
    header += String.fromCharCode(ch);
  }
  const positions = new Float32Array(n * 9);
  const normals = new Float32Array(n * 3);
  let off = HEADER_BYTES + 4;
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) normals[3 * t + k] = dv.getFloat32(off + 4 * k, true);
    off += 12;
    for (let k = 0; k < 9; k++) positions[9 * t + k] = dv.getFloat32(off + 4 * k, true);
    off += 36 + 2;
  }
  return { header: header.trim(), positions, normals, triangles: n };
}

export interface ReliefStats {
  triangles: number;
  bytes: number;
  /** Bounding box in mm: widthMm along X, depthMm along Y, heightMm along Z (plate plus relief). */
  widthMm: number;
  heightMm: number;
  depthMm: number;
  /** Grid cells a side after downsampling, the size of one cell in mm, and the factor used. */
  cells: number;
  cellMm: number;
  downsample: number;
}

export interface ReliefExport {
  bytes: Uint8Array;
  mesh: Mesh;
  stats: ReliefStats;
}

/** Thickness grid to binary STL bytes in one call (downsampling further if over maxBytes). */
export function exportReliefStl(grid: Float32Array, w: number, opts: Partial<ReliefOptions> = {}, name?: string): ReliefExport {
  const o = reliefOptions(opts);
  let factor = Math.floor(o.downsample);
  for (;;) {
    const ds = downsampleMax(grid, w, factor);
    const heights = reliefHeightmap(ds.grid, ds.w, o);
    const mesh = buildReliefMesh(heights, ds.w, o);
    // 84 header bytes plus 50 per facet, known before writing.
    if (84 + (mesh.indices.length / 3) * 50 <= o.maxBytes || ds.w <= 8) return finish(mesh, ds.w, factor, o, name);
    factor *= 2;
  }
}

function finish(mesh: Mesh, cells: number, factor: number, o: ReliefOptions, name?: string): ReliefExport {
  const bytes = writeBinaryStl(mesh, name);
  const P = mesh.positions;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = P[i + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  }
  const ext = (k: number): number => (P.length ? max[k]! - min[k]! : 0);
  return {
    bytes,
    mesh,
    stats: {
      triangles: mesh.indices.length / 3,
      bytes: bytes.length,
      widthMm: ext(0),
      depthMm: ext(1),
      heightMm: ext(2),
      cells,
      cellMm: cellMm(cells, o),
      downsample: factor,
    },
  };
}
