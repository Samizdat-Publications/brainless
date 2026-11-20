// Connected-component labeling for the colony pass (M1_DESIGN section 7).
//
// Pure TypeScript, no GPU and no DOM. A cell is foreground when its value is
// strictly greater than `threshold`. Union-find with path halving and
// union-by-smaller-root, three linear passes over the grid:
//   1. provisional labels plus unions with already-visited neighbors
//   2. resolve every cell to its root and count cells per root
//   3. assign final 1-based labels in raster order of first appearance,
//      dropping components smaller than `minCells`, and gather stats
// Labels are deterministic for a given input. 0 means empty.

export interface ComponentInfo {
  /** Final 1-based label of this component in `labels`. */
  id: number;
  /** Number of cells in the component. */
  cells: number;
  /** Centroid in grid units, measured at cell centers (x + 0.5, y + 0.5). */
  cx: number;
  cy: number;
  /** Inclusive bounding box in cell indices. */
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface LabelOptions {
  /** 4 (edge neighbors) or 8 (edge plus corner neighbors). Default 8. */
  connectivity?: 4 | 8;
  /** Components with fewer cells are dropped (label 0). Default 1. */
  minCells?: number;
}

export interface LabelResult {
  /** Row-major w*h grid of labels, 0 = empty, 1..count = component. */
  labels: Int32Array;
  count: number;
  /** components[i] has id i + 1. */
  components: ComponentInfo[];
}

// Scratch buffers are reused across calls of the same size to keep the
// once-per-second labeling pass allocation free apart from the result.
let scratchParent = new Int32Array(0);
let scratchSize = new Int32Array(0);
let scratchRemap = new Int32Array(0);

function ensureScratch(n: number): void {
  if (scratchParent.length < n) {
    scratchParent = new Int32Array(n);
    scratchSize = new Int32Array(n);
    scratchRemap = new Int32Array(n);
  }
}

export function labelComponents(
  occ: Uint8Array | Float32Array,
  w: number,
  h: number,
  threshold: number,
  opts: LabelOptions = {},
): LabelResult {
  const n = w * h;
  if (occ.length < n) throw new Error(`labelComponents: grid has ${occ.length} cells, expected ${n}`);
  const eight = (opts.connectivity ?? 8) === 8;
  const minCells = Math.max(1, opts.minCells ?? 1);
  const labels = new Int32Array(n);

  // Provisional labels start at 1; index 0 of parent is unused.
  ensureScratch(n + 1);
  const parent = scratchParent;
  let next = 1;

  const find = (a: number): number => {
    let x = a;
    let p = parent[x] as number;
    while (p !== x) {
      const gp = parent[p] as number;
      parent[x] = gp;
      x = gp;
      p = parent[x] as number;
    }
    return x;
  };
  const union = (a: number, b: number): number => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return ra;
    if (ra < rb) {
      parent[rb] = ra;
      return ra;
    }
    parent[ra] = rb;
    return rb;
  };

  // Pass 1.
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (!((occ[i] as number) > threshold)) continue;
      let l = 0;
      if (x > 0) {
        const v = labels[i - 1] as number;
        if (v) l = v;
      }
      if (y > 0) {
        const up = i - w;
        const vn = labels[up] as number;
        if (vn) l = l ? union(l, vn) : vn;
        if (eight) {
          if (x > 0) {
            const vnw = labels[up - 1] as number;
            if (vnw) l = l ? union(l, vnw) : vnw;
          }
          if (x < w - 1) {
            const vne = labels[up + 1] as number;
            if (vne) l = l ? union(l, vne) : vne;
          }
        }
      }
      if (!l) {
        l = next++;
        parent[l] = l;
      }
      labels[i] = l;
    }
  }

  // Pass 2: resolve roots and count.
  const size = scratchSize;
  size.fill(0, 0, next);
  for (let i = 0; i < n; i++) {
    const l = labels[i] as number;
    if (!l) continue;
    const r = find(l);
    labels[i] = r;
    size[r] = (size[r] as number) + 1;
  }

  // Pass 3: final ids in raster order, stats.
  const remap = scratchRemap;
  remap.fill(0, 0, next);
  const components: ComponentInfo[] = [];
  const sumX: number[] = [];
  const sumY: number[] = [];
  let count = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const r = labels[i] as number;
      if (!r) continue;
      let id = remap[r] as number;
      if (id === 0) {
        if ((size[r] as number) < minCells) {
          remap[r] = -1;
          labels[i] = 0;
          continue;
        }
        id = ++count;
        remap[r] = id;
        components.push({ id, cells: 0, cx: 0, cy: 0, minX: x, minY: y, maxX: x, maxY: y });
        sumX.push(0);
        sumY.push(0);
      } else if (id < 0) {
        labels[i] = 0;
        continue;
      }
      labels[i] = id;
      const c = components[id - 1] as ComponentInfo;
      c.cells++;
      sumX[id - 1] = (sumX[id - 1] as number) + x;
      sumY[id - 1] = (sumY[id - 1] as number) + y;
      if (x < c.minX) c.minX = x;
      if (x > c.maxX) c.maxX = x;
      if (y > c.maxY) c.maxY = y;
    }
  }
  for (let k = 0; k < count; k++) {
    const c = components[k] as ComponentInfo;
    c.cx = (sumX[k] as number) / c.cells + 0.5;
    c.cy = (sumY[k] as number) / c.cells + 0.5;
  }
  return { labels, count, components };
}
