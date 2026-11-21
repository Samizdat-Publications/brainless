// STL relief export (DESIGN section 11, TECH section 7, PLAN M6 task 6): the visible network as a raised
// relief on a square base plate, in millimetres, sized for a typical consumer printer bed.
//
// The thickness grid (the gel's coverage, 0..1, w x w over the dish square) is sampled at every vertex of
// a regular grid; a tube is any cell at or above `threshold`, dilated so the narrowest printed line is
// at least `minLineMm` wide (two FDM nozzle widths). Tube height grows with thickness from `minReliefMm`
// to `maxReliefMm` above the base. The mesh is one closed heightfield solid: the top grid, four walls of
// matching segments down to z = 0, and a bottom fan from its centre to every boundary vertex, so every
// edge is shared by exactly two faces with opposite winding (a watertight 2-manifold by construction;
// tools/qa/stl-check.mjs and stl.test.ts verify it). Optional outline (the region's town positions) adds
// small raised dots for the towns.

export interface StlOptions {
  plateMm: number;
  cellMm: number;
  baseMm: number;
  minReliefMm: number;
  maxReliefMm: number;
  minLineMm: number;
  threshold: number;
  /** Town dots (dish units) raised to the max relief, 1.6 mm across. */
  towns?: readonly [number, number][];
}

export const STL_DEFAULTS: StlOptions = { plateMm: 150, cellMm: 0.4, baseMm: 2, minReliefMm: 0.8, maxReliefMm: 3, minLineMm: 0.8, threshold: 0.12 };

/** Heights in mm on an (n + 1) x (n + 1) vertex grid, row 0 at the dish's bottom edge (y up). */
export function reliefHeights(grid: Float32Array, w: number, o: StlOptions): { n: number; h: Float32Array } {
  const n = Math.round(o.plateMm / o.cellMm);
  const v = n + 1;
  const thick = new Float32Array(v * v);
  const mask = new Uint8Array(v * v);
  const sample = (u: number, t: number): number => { // bilinear over the dish square
    const x = Math.min(w - 1.001, Math.max(0, u * w - 0.5)); const y = Math.min(w - 1.001, Math.max(0, t * w - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const g = (xx: number, yy: number) => grid[yy * w + xx] ?? 0;
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
  };
  for (let j = 0; j < v; j++) for (let i = 0; i < v; i++) {
    const t = sample(i / n, 1 - j / n);
    thick[j * v + i] = t;
    if (t >= o.threshold) mask[j * v + i] = 1;
  }
  // dilate by the radius that makes a one-sample line minLineMm wide
  const rad = Math.max(0, Math.ceil(o.minLineMm / o.cellMm / 2 - 0.5));
  const dil = new Uint8Array(v * v);
  const near = new Float32Array(v * v);
  for (let j = 0; j < v; j++) for (let i = 0; i < v; i++) {
    let best = 0; let hit = 0;
    for (let dj = -rad; dj <= rad; dj++) for (let di = -rad; di <= rad; di++) {
      if (di * di + dj * dj > rad * rad + 0.5) continue;
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= v || jj >= v) continue;
      const k = jj * v + ii;
      if (mask[k]) { hit = 1; best = Math.max(best, thick[k]!); }
    }
    dil[j * v + i] = hit; near[j * v + i] = best;
  }
  for (const [tx, ty] of o.towns ?? []) {
    const ci = tx * n; const cj = (1 - ty) * n; const r = 0.8 / o.cellMm;
    for (let j = Math.max(0, Math.floor(cj - r)); j <= Math.min(n, Math.ceil(cj + r)); j++) for (let i = Math.max(0, Math.floor(ci - r)); i <= Math.min(n, Math.ceil(ci + r)); i++) {
      if ((i - ci) ** 2 + (j - cj) ** 2 <= r * r) { dil[j * v + i] = 1; near[j * v + i] = 1; }
    }
  }
  const h = new Float32Array(v * v);
  for (let k = 0; k < v * v; k++) {
    const s = Math.min(1, Math.max(0, (near[k]! - o.threshold) / (0.85 - o.threshold)));
    h[k] = o.baseMm + (dil[k] ? o.minReliefMm + (o.maxReliefMm - o.minReliefMm) * s * s * (3 - 2 * s) : 0);
  }
  // the plate's rim stays at the base height so the walls are plain
  for (let i = 0; i < v; i++) { h[i] = o.baseMm; h[n * v + i] = o.baseMm; h[i * v] = o.baseMm; h[i * v + n] = o.baseMm; }
  return { n, h };
}

/** Binary STL of the heightfield solid. */
export function heightfieldStl(n: number, h: Float32Array, cellMm: number, header = 'BRAINLESS network relief (mm)'): ArrayBuffer {
  const v = n + 1;
  const boundary: number[] = [];
  for (let i = 0; i < n; i++) boundary.push(i); // bottom row, +x
  for (let j = 0; j < n; j++) boundary.push(j * v + n); // right column, +y
  for (let i = n; i > 0; i--) boundary.push(n * v + i); // top row, -x
  for (let j = n; j > 0; j--) boundary.push(j * v); // left column, -y
  const tris = 2 * n * n + 2 * boundary.length + boundary.length;
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  for (let i = 0; i < Math.min(80, header.length); i++) dv.setUint8(i, header.charCodeAt(i) & 127);
  dv.setUint32(80, tris, true);
  let o = 84;
  const P = (k: number, z?: number): [number, number, number] => [(k % v) * cellMm, Math.floor(k / v) * cellMm, z ?? h[k]!];
  const tri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const val of [nx, ny, nz, ...a, ...b, ...c]) { dv.setFloat32(o, val, true); o += 4; }
    dv.setUint16(o, 0, true); o += 2;
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * v + i, b = a + 1, c = a + v + 1, d = a + v;
    // split along the diagonal that follows the surface better
    if (Math.abs(h[a]! - h[c]!) <= Math.abs(h[b]! - h[d]!)) { tri(P(a), P(b), P(c)); tri(P(a), P(c), P(d)); }
    else { tri(P(a), P(b), P(d)); tri(P(b), P(c), P(d)); }
  }
  const half = (n * cellMm) / 2;
  const centre: [number, number, number] = [half, half, 0];
  for (let k = 0; k < boundary.length; k++) {
    const p = boundary[k]!; const q = boundary[(k + 1) % boundary.length]!;
    const pb = P(p, 0), qb = P(q, 0);
    tri(pb, qb, P(q)); tri(pb, P(q), P(p));
    tri(centre, qb, pb);
  }
  return buf;
}

export interface StlCheck { triangles: number; vertices: number; edges: number; boundaryEdges: number; nonManifoldEdges: number; flippedEdges: number; degenerate: number; euler: number; volumeMm3: number; size: [number, number, number]; ok: boolean }

/** Watertight 2-manifold check of a binary STL (vertices welded on exact coordinates). */
export function checkStl(buf: ArrayBuffer): StlCheck {
  const dv = new DataView(buf);
  const t = dv.getUint32(80, true);
  if (84 + t * 50 !== buf.byteLength) throw new Error('stl: size does not match the triangle count');
  const ids = new Map<string, number>();
  const pts: number[] = [];
  const vid = (x: number, y: number, z: number): number => { const k = `${x},${y},${z}`; let i = ids.get(k); if (i === undefined) { i = pts.length / 3; ids.set(k, i); pts.push(x, y, z); } return i; };
  const edges = new Map<string, number>(); // "a,b" (directed) -> count
  let degenerate = 0; let vol = 0;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let f = 0; f < t; f++) {
    const o = 84 + f * 50 + 12;
    const c: number[] = [];
    for (let k = 0; k < 9; k++) c.push(dv.getFloat32(o + k * 4, true));
    for (let k = 0; k < 9; k++) { lo[k % 3] = Math.min(lo[k % 3]!, c[k]!); hi[k % 3] = Math.max(hi[k % 3]!, c[k]!); }
    const a = vid(c[0]!, c[1]!, c[2]!), b = vid(c[3]!, c[4]!, c[5]!), d = vid(c[6]!, c[7]!, c[8]!);
    if (a === b || b === d || a === d) { degenerate++; continue; }
    const ux = c[3]! - c[0]!, uy = c[4]! - c[1]!, uz = c[5]! - c[2]!, wx = c[6]! - c[0]!, wy = c[7]! - c[1]!, wz = c[8]! - c[2]!;
    if (Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) < 1e-12) degenerate++;
    vol += (c[0]! * (c[4]! * c[8]! - c[5]! * c[7]!) - c[1]! * (c[3]! * c[8]! - c[5]! * c[6]!) + c[2]! * (c[3]! * c[7]! - c[4]! * c[6]!)) / 6;
    for (const [p, q] of [[a, b], [b, d], [d, a]] as const) edges.set(`${p},${q}`, (edges.get(`${p},${q}`) ?? 0) + 1);
  }
  let boundaryEdges = 0, nonManifold = 0, flipped = 0;
  const seen = new Set<string>();
  for (const [k, cnt] of edges) {
    const [p, q] = k.split(',');
    const u = p! < q! ? `${p},${q}` : `${q},${p}`;
    if (seen.has(u)) continue;
    seen.add(u);
    const rev = edges.get(`${q},${p}`) ?? 0;
    if (cnt > 1 || rev > 1) nonManifold++;
    else if (rev === 0) boundaryEdges++;
    if (cnt === 1 && rev === 0) continue;
    if (cnt === 2 && rev === 0) flipped++;
  }
  const V = pts.length / 3, E = seen.size, F = t - degenerate;
  const euler = V - E + F;
  const ok = boundaryEdges === 0 && nonManifold === 0 && flipped === 0 && degenerate === 0 && euler === 2 && vol > 0;
  return { triangles: t, vertices: V, edges: E, boundaryEdges, nonManifoldEdges: nonManifold, flippedEdges: flipped, degenerate, euler, volumeMm3: vol, size: [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!], ok };
}

/** The network as an STL file (binary), from the gel thickness grid. */
export function networkStl(grid: Float32Array, w: number, opts: Partial<StlOptions> = {}): ArrayBuffer {
  const o = { ...STL_DEFAULTS, ...opts };
  const { n, h } = reliefHeights(grid, w, o);
  return heightfieldStl(n, h, o.cellMm);
}
