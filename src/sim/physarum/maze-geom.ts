// CPU geometry of the Level 2 maze (src/data/maze-nakagaki2000.json) for the maze scenario and D2:
// a barrier raster, the dead-end regions and inoculum points across the corridors. Pure TypeScript.
//
// Dead-end regions (D2): every free agar cell inside the maze frame whose geodesic distance (through
// free agar, 8-connected chamfer) from all four route centrelines and the two leads is more than
// `routeReachMm`. The routes run through every corridor that joins the two food blocks (alpha1,
// alpha2, beta1, beta2), so what is left is the comb, the pockets and the bays the paper calls dead
// ends. The default reach (5 mm) is about one corridor width: a tube anywhere across a route corridor
// stays outside the dead-end mask, a pseudopod reaching into a pocket enters it within a few mm.

import { MAZE, type MazeData, type Vec2 } from '../../data/maze';

const DISH = { cx: 0.5, cy: 0.5, r: 0.47 };

function pointInPoly(x: number, y: number, pts: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!;
    const [xj, yj] = pts[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const ll = dx * dx + dy * dy;
  let t = ll > 0 ? ((px - ax) * dx + (py - ay) * dy) / ll : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** 1 where the maze (plastic, walls, the dish rim) blocks agar, for a w x w grid over the field. */
export function mazeBarrierMask(w: number, maze: MazeData = MAZE): Uint8Array {
  const out = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) {
    const v = (y + 0.5) / w;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      let bar = Math.hypot(u - DISH.cx, v - DISH.cy) > DISH.r;
      if (!bar) {
        for (const p of maze.paint) {
          const sh = p.shape;
          if ('polygon' in sh) { if (pointInPoly(u, v, sh.polygon)) { bar = true; break; } }
          else {
            const [x0, y0, x1, y1, r] = sh.capsule as [number, number, number, number, number];
            if (segDist(u, v, x0, y0, x1, y1) <= r) { bar = true; break; }
          }
        }
      }
      out[y * w + x] = bar ? 1 : 0;
    }
  }
  return out;
}

/** The frame's bounding box in dish units (the outer walls). */
export function mazeFrame(maze: MazeData = MAZE): [number, number, number, number] {
  const f = maze.walls.filter((wl) => wl.id.startsWith('frame'));
  const xs = f.flatMap((wl) => [wl.capsule[0], wl.capsule[2]]);
  const ys = f.flatMap((wl) => [wl.capsule[1], wl.capsule[3]]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Route centrelines (the four routes and the two leads), dish units. */
export function mazeCentrelines(maze: MazeData = MAZE): Vec2[][] {
  return [maze.routes.alpha1.path, maze.routes.alpha2.path, maze.routes.beta1.path, maze.routes.beta2.path, maze.leads.in.path, maze.leads.out.path];
}

/** Geodesic (8-connected chamfer) distance in dish units from the seed cells through free cells. */
export function geodesicDistance(free: Uint8Array, w: number, seeds: readonly number[]): Float32Array {
  const dist = new Float32Array(w * w).fill(Infinity);
  // Dijkstra with a binary heap (small grids, run once per scenario).
  const heapI: number[] = [];
  const heapD: number[] = [];
  const push = (i: number, d: number): void => {
    let k = heapI.length;
    heapI.push(i); heapD.push(d);
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (heapD[p]! <= d) break;
      heapI[k] = heapI[p]!; heapD[k] = heapD[p]!; k = p;
    }
    heapI[k] = i; heapD[k] = d;
  };
  const pop = (): [number, number] => {
    const ti = heapI[0]!; const td = heapD[0]!;
    const li = heapI.pop()!; const ld = heapD.pop()!;
    const n = heapI.length;
    if (n > 0) {
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && heapD[r]! < heapD[l]! ? r : l;
        if (heapD[c]! >= ld) break;
        heapI[k] = heapI[c]!; heapD[k] = heapD[c]!; k = c;
      }
      heapI[k] = li; heapD[k] = ld;
    }
    return [ti, td];
  };
  for (const s of seeds) { if (free[s]) { dist[s] = 0; push(s, 0); } }
  const step = 1 / w;
  const diag = Math.SQRT2 / w;
  while (heapI.length) {
    const [i, d] = pop();
    if (d > dist[i]!) continue;
    const x = i % w;
    const y = (i / w) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx; const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= w) continue;
        const j = ny * w + nx;
        if (!free[j]) continue;
        const nd = d + (dx && dy ? diag : step);
        if (nd < dist[j]!) { dist[j] = nd; push(j, nd); }
      }
    }
  }
  return dist;
}

/** Rasterized polyline cells (every cell whose centre is within half a cell of the line). */
function polylineCells(paths: readonly Vec2[][], w: number): number[] {
  const out = new Set<number>();
  for (const path of paths) {
    for (let k = 1; k < path.length; k++) {
      const [ax, ay] = path[k - 1]!;
      const [bx, by] = path[k]!;
      const n = Math.ceil(Math.hypot(bx - ax, by - ay) * w * 2) + 1;
      for (let s = 0; s <= n; s++) {
        const t = s / n;
        const x = Math.floor((ax + t * (bx - ax)) * w);
        const y = Math.floor((ay + t * (by - ay)) * w);
        if (x >= 0 && y >= 0 && x < w && y < w) out.add(y * w + x);
      }
    }
  }
  return [...out];
}

export interface DeadEndMask {
  w: number;
  /** 1 on dead-end agar. */
  mask: Uint8Array;
  /** 1 on free agar inside the frame (barrier excluded). */
  free: Uint8Array;
  /** Dead-end area as a fraction of the free agar inside the frame. */
  fraction: number;
}

const maskCache = new Map<string, DeadEndMask>();

/** Dead-end regions on a w x w grid (cached per w and reach). */
export function mazeDeadEndMask(w: number, routeReachMm = 5, maze: MazeData = MAZE): DeadEndMask {
  const key = `${maze.id}/${w}/${routeReachMm}`;
  const hit = maskCache.get(key);
  if (hit) return hit;
  const bar = mazeBarrierMask(w, maze);
  const [fx0, fy0, fx1, fy1] = mazeFrame(maze);
  const free = new Uint8Array(w * w);
  const allFree = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (bar[i]) continue;
      allFree[i] = 1;
      const u = (x + 0.5) / w; const v = (y + 0.5) / w;
      if (u > fx0 && u < fx1 && v > fy0 && v < fy1) free[i] = 1;
    }
  }
  const seeds = polylineCells(mazeCentrelines(maze), w).filter((i) => allFree[i]);
  const dist = geodesicDistance(allFree, w, seeds);
  const reach = routeReachMm / maze.mmPerUnit;
  const mask = new Uint8Array(w * w);
  let nFree = 0; let nDead = 0;
  for (let i = 0; i < w * w; i++) {
    if (!free[i]) continue;
    nFree++;
    if (dist[i]! > reach) { mask[i] = 1; nDead++; }
  }
  const res: DeadEndMask = { w, mask, free, fraction: nFree ? nDead / nFree : 0 };
  maskCache.set(key, res);
  return res;
}

/**
 * Inoculum points spread across the maze corridors (the paper cut a plasmodium into small pieces and
 * placed them in the maze): a jittered grid of the given spacing (dish units), keeping only points with
 * at least `clearance` of free agar around them, inside the frame.
 */
export function mazeInoculumPoints(spacing: number, clearance: number, maze: MazeData = MAZE): Vec2[] {
  const w = 512;
  const bar = mazeBarrierMask(w, maze);
  const [fx0, fy0, fx1, fy1] = mazeFrame(maze);
  const rc = Math.ceil(clearance * w);
  const clearAt = (u: number, v: number): boolean => {
    const cx = Math.floor(u * w); const cy = Math.floor(v * w);
    for (let dy = -rc; dy <= rc; dy++) {
      for (let dx = -rc; dx <= rc; dx++) {
        if (dx * dx + dy * dy > rc * rc) continue;
        const x = cx + dx; const y = cy + dy;
        if (x < 0 || y < 0 || x >= w || y >= w || bar[y * w + x]) return false;
      }
    }
    return true;
  };
  const out: Vec2[] = [];
  for (let v = fy0 + spacing / 2; v < fy1; v += spacing) {
    for (let u = fx0 + spacing / 2; u < fx1; u += spacing) {
      // Search a small neighbourhood for the clearest spot, so narrow corridors still get a piece.
      let best: Vec2 | null = null;
      for (let k = 0; k < 25 && !best; k++) {
        const du = ((k % 5) - 2) * spacing * 0.2; const dv = (Math.floor(k / 5) - 2) * spacing * 0.2;
        if (clearAt(u + du, v + dv)) best = [u + du, v + dv];
      }
      if (best) out.push(best);
    }
  }
  return out;
}
