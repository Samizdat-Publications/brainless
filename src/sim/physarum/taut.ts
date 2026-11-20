// Tube tension for the consolidation stage: string-pulls solver tube polylines inside free agar.
//
// Physarum tubes under tension straighten between their anchors (food, junctions) as far as walls and
// light let them; Nakagaki et al. 2000 draw the maze routes as such taut lines. Tero's flow solver has
// no tension term, and tubes re-extracted from the agents' skeleton keep their meanders, so before the
// solver tubes are rasterized back into the guidance field each polyline is shortened by greedy
// string pulling: from each kept vertex, jump to the farthest later vertex whose straight segment stays
// on free cells and keeps every skipped vertex within `maxDev` of the segment. The deviation cap makes
// the straightening gradual (a corner is cut a little more at each consolidation, which the agents can
// follow), never a jump across open agar. Pure TypeScript.

export interface TautOptions {
  /** Blocked grid (1 = wall or light), w squared, same orientation as dish units. */
  blocked: Uint8Array;
  w: number;
  /** Largest distance (dish units) a skipped vertex may lie from the new segment. */
  maxDev: number;
}

function segmentFree(ax: number, ay: number, bx: number, by: number, o: TautOptions): boolean {
  const w = o.w;
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * w * 2));
  for (let s = 0; s <= n; s++) {
    const t = s / n;
    const x = Math.floor((ax + (bx - ax) * t) * w);
    const y = Math.floor((ay + (by - ay) * t) * w);
    if (x < 0 || y < 0 || x >= w || y >= w || o.blocked[y * w + x]) return false;
  }
  return true;
}

function maxDeviation(path: readonly [number, number][], i: number, j: number): number {
  const [ax, ay] = path[i]!;
  const [bx, by] = path[j]!;
  const dx = bx - ax; const dy = by - ay;
  const ll = dx * dx + dy * dy;
  let m = 0;
  for (let k = i + 1; k < j; k++) {
    const [px, py] = path[k]!;
    const t = ll > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / ll)) : 0;
    m = Math.max(m, Math.hypot(px - ax - t * dx, py - ay - t * dy));
  }
  return m;
}

/** Densifies a polyline so no segment is longer than `step` (dish units). */
export function densify(path: readonly [number, number][], step: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k < path.length; k++) {
    const p = path[k]!;
    if (k > 0) {
      const q = path[k - 1]!;
      const n = Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / step);
      for (let s = 1; s < n; s++) out.push([q[0] + ((p[0] - q[0]) * s) / n, q[1] + ((p[1] - q[1]) * s) / n]);
    }
    out.push([p[0], p[1]]);
  }
  return out;
}

/** Greedy string pulling of one polyline (endpoints kept). */
export function pullTaut(path: readonly [number, number][], o: TautOptions): [number, number][] {
  if (path.length < 3) return path.map(([x, y]) => [x, y]);
  // Densify so deviation checks see the whole curve, not only the simplified vertices.
  const p = densify(path, 1 / o.w);
  const out: [number, number][] = [p[0]!];
  let i = 0;
  while (i < p.length - 1) {
    let j = i + 1;
    for (let k = p.length - 1; k > i + 1; k--) {
      if (maxDeviation(p, i, k) > o.maxDev) continue;
      if (!segmentFree(p[i]![0], p[i]![1], p[k]![0], p[k]![1], o)) continue;
      j = k;
      break;
    }
    out.push(p[j]!);
    i = j;
  }
  return out;
}

/** Blocked grid from barrier and light grids (w squared each), dilated by `clearance` cells. */
export function blockedGrid(w: number, barrier: ArrayLike<number> | null, light: ArrayLike<number> | null, lightBlock: number, clearance: number): Uint8Array {
  const raw = new Uint8Array(w * w);
  for (let i = 0; i < w * w; i++) {
    if ((barrier && (barrier[i] ?? 0) > 0.5) || (light && (light[i] ?? 0) >= lightBlock)) raw[i] = 1;
  }
  const r = Math.max(0, Math.round(clearance));
  if (r === 0) return raw;
  const out = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      if (!raw[y * w + x]) continue;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r) continue;
          const xx = x + dx; const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < w) out[yy * w + xx] = 1;
        }
      }
    }
  }
  return out;
}

/**
 * Distance (in cells) from every cell to the nearest blocked cell (two-pass chamfer, 1 and sqrt 2);
 * blocked cells read 0, a grid with no blocked cell reads a large number everywhere.
 */
export function distanceField(blocked: Uint8Array, w: number): Float32Array {
  const big = 1e6;
  const d = new Float32Array(w * w);
  for (let i = 0; i < w * w; i++) d[i] = blocked[i] ? 0 : big;
  const s2 = Math.SQRT2;
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i]!;
      if (x > 0) v = Math.min(v, d[i - 1]! + 1);
      if (y > 0) {
        v = Math.min(v, d[i - w]! + 1);
        if (x > 0) v = Math.min(v, d[i - w - 1]! + s2);
        if (x < w - 1) v = Math.min(v, d[i - w + 1]! + s2);
      }
      d[i] = v;
    }
  }
  for (let y = w - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let v = d[i]!;
      if (x < w - 1) v = Math.min(v, d[i + 1]! + 1);
      if (y < w - 1) {
        v = Math.min(v, d[i + w]! + 1);
        if (x < w - 1) v = Math.min(v, d[i + w + 1]! + s2);
        if (x > 0) v = Math.min(v, d[i + w - 1]! + s2);
      }
      d[i] = v;
    }
  }
  return d;
}

export interface ClearOptions {
  /** Distance field from distanceField (cells), w squared. */
  dist: Float32Array;
  w: number;
  /** Wanted distance from blocked cells, in cells. */
  clearance: number;
  /** Largest move of one vertex per call, in cells (gradual, so the agents can follow). */
  maxShift: number;
}

/** Bilinear sample of a w x w cell grid at dish coordinates (cell centres at (k + 0.5) / w). */
function sampleGrid(g: Float32Array, w: number, x: number, y: number): number {
  const fx = Math.min(w - 1, Math.max(0, x * w - 0.5)); const fy = Math.min(w - 1, Math.max(0, y * w - 0.5));
  const x0 = Math.floor(fx); const y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1); const y1 = Math.min(w - 1, y0 + 1);
  const tx = fx - x0; const ty = fy - y0;
  const a = g[y0 * w + x0]! * (1 - tx) + g[y0 * w + x1]! * tx;
  const b = g[y1 * w + x0]! * (1 - tx) + g[y1 * w + x1]! * tx;
  return a * (1 - ty) + b * ty;
}

/**
 * Moves the interior vertices of a polyline that lie closer than `clearance` cells to blocked cells
 * (light, walls) up the distance gradient, by at most `maxShift` cells, then smooths the moved stretch
 * once and pushes again. Endpoints (food, junctions) stay. A tube the extraction found hugging a lit
 * shore is redrawn a little inland, where the agents guided onto it do not stray into the light.
 */
export function pushClear(path: readonly [number, number][], o: ClearOptions): [number, number][] {
  const p = densify(path, 1 / o.w);
  if (p.length < 3) return p;
  const h = 1 / o.w;
  const push = (q: [number, number][]): boolean => {
    let moved = false;
    for (let k = 1; k < q.length - 1; k++) {
      const [x, y] = q[k]!;
      const d = sampleGrid(o.dist, o.w, x, y);
      if (d >= o.clearance) continue;
      const gx = sampleGrid(o.dist, o.w, x + h, y) - sampleGrid(o.dist, o.w, x - h, y);
      const gy = sampleGrid(o.dist, o.w, x, y + h) - sampleGrid(o.dist, o.w, x, y - h);
      const gl = Math.hypot(gx, gy);
      if (!(gl > 1e-6)) continue;
      const s = Math.min(o.clearance - d, o.maxShift) * h;
      q[k] = [x + (gx / gl) * s, y + (gy / gl) * s];
      moved = true;
    }
    return moved;
  };
  if (!push(p)) return p;
  const sm: [number, number][] = p.map((v, k) => (k === 0 || k === p.length - 1
    ? v
    : [0.25 * p[k - 1]![0] + 0.5 * v[0] + 0.25 * p[k + 1]![0], 0.25 * p[k - 1]![1] + 0.5 * v[1] + 0.25 * p[k + 1]![1]]));
  push(sm);
  return sm;
}
