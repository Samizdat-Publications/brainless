// export/manifold: closed-mesh validation for STL exports (PLAN M6 exit "STL validates manifold").
// Welds vertices by quantised position, then checks what a slicer needs: no degenerate triangles,
// every edge shared by exactly two triangles, the two uses running in opposite directions
// (consistent winding), and a positive signed volume (outward normals). Reports components,
// Euler characteristic and the bounding box for information.
//
// Accepts an indexed mesh (positions + indices) or an unindexed triangle soup (9 floats per
// triangle, as readBinaryStl returns). Pure TypeScript, no DOM, so the CLI and vitest share it.

export interface ManifoldReport {
  /** True when every hard check passes (degenerate, open, non-manifold, winding, volume). */
  ok: boolean;
  triangles: number;
  /** Distinct vertices after welding. */
  vertices: number;
  /** Distinct undirected edges. */
  edges: number;
  /** Triangles with a repeated vertex after welding, or with (near) zero area. */
  degenerate: number;
  /** Edges used by exactly one triangle (holes). */
  openEdges: number;
  /** Edges used by three or more triangles. */
  nonManifoldEdges: number;
  /** Edges used twice in the same direction (a flipped neighbour). */
  inconsistentEdges: number;
  /** Connected shells (triangles linked through shared edges). */
  components: number;
  /** V - E + F; 2 per closed sphere-like shell. */
  euler: number;
  /** Sum of genus over the shells, valid when the mesh is closed: components - euler / 2. */
  genus: number;
  /** Signed volume in cubic units (mm^3 for our STLs); positive when wound outward. */
  volume: number;
  bbox: { min: [number, number, number]; max: [number, number, number]; size: [number, number, number] };
  /** Human-readable reasons when ok is false. */
  problems: string[];
}

export interface ManifoldOptions {
  /** Weld tolerance in mesh units. Default 1e-4 (mm). */
  tolerance: number;
  /** Twice-area below this counts as degenerate. Default 1e-10. */
  areaEpsilon: number;
}

/**
 * Validate a triangle mesh. With `indices` omitted, `positions` is a soup of 9 floats per triangle.
 */
export function checkManifold(
  positions: Float32Array | Float64Array | readonly number[],
  indices?: Uint32Array | readonly number[] | null,
  opts: Partial<ManifoldOptions> = {},
): ManifoldReport {
  const tol = opts.tolerance ?? 1e-4;
  const areaEps = opts.areaEpsilon ?? 1e-10;
  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
  const corner = (t: number, k: number): number => (indices ? indices[3 * t + k]! : 3 * t + k);

  // Weld: quantised position -> welded id.
  const srcCount = indices ? Math.floor(positions.length / 3) : triCount * 3;
  const weld = new Int32Array(srcCount).fill(-1);
  const key = new Map<string, number>();
  const wpos: number[] = [];
  const welded = (v: number): number => {
    let id = weld[v]!;
    if (id >= 0) return id;
    const x = positions[3 * v]!, y = positions[3 * v + 1]!, z = positions[3 * v + 2]!;
    const k = `${Math.round(x / tol)},${Math.round(y / tol)},${Math.round(z / tol)}`;
    const found = key.get(k);
    if (found === undefined) {
      id = wpos.length / 3;
      key.set(k, id);
      wpos.push(x, y, z);
    } else id = found;
    weld[v] = id;
    return id;
  };

  const tri = new Int32Array(triCount * 3);
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let degenerate = 0;
  let volume = 0;
  const good = new Uint8Array(triCount);
  for (let t = 0; t < triCount; t++) {
    const p: number[] = [];
    for (let k = 0; k < 3; k++) {
      const v = corner(t, k);
      tri[3 * t + k] = welded(v);
      for (let d = 0; d < 3; d++) {
        const c = positions[3 * v + d]!;
        p.push(c);
        if (c < min[d]!) min[d] = c;
        if (c > max[d]!) max[d] = c;
      }
    }
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p as [number, number, number, number, number, number, number, number, number];
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const area2 = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    const a = tri[3 * t]!, b = tri[3 * t + 1]!, c = tri[3 * t + 2]!;
    if (a === b || b === c || a === c || !(area2 > areaEps)) degenerate++;
    else good[t] = 1;
  }

  // Directed edges of the non-degenerate triangles, packed as (lo * V + hi) * 2 + reversed, sorted.
  const V = wpos.length / 3;
  const packed: number[] = [];
  const owner: number[] = [];
  for (let t = 0; t < triCount; t++) {
    if (!good[t]) continue;
    for (let k = 0; k < 3; k++) {
      const a = tri[3 * t + k]!, b = tri[3 * t + ((k + 1) % 3)]!;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      packed.push((lo * V + hi) * 2 + (a > b ? 1 : 0));
      owner.push(t);
    }
  }
  const order = Array.from(packed.keys()).sort((i, j) => packed[i]! - packed[j]!);

  // Union-find over triangles for components.
  const parent = new Int32Array(triCount);
  for (let t = 0; t < triCount; t++) parent[t] = t;
  const find = (x: number): number => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; }
    return x;
  };
  const union = (a: number, b: number): void => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };

  let edges = 0, openEdges = 0, nonManifoldEdges = 0, inconsistentEdges = 0;
  for (let s = 0; s < order.length;) {
    const e = Math.floor(packed[order[s]!]! / 2);
    let f = s, fwd = 0, rev = 0;
    while (f < order.length && Math.floor(packed[order[f]!]! / 2) === e) {
      if (packed[order[f]!]! % 2) rev++; else fwd++;
      union(owner[order[s]!]!, owner[order[f]!]!);
      f++;
    }
    edges++;
    const uses = f - s;
    if (uses === 1) openEdges++;
    else if (uses > 2) nonManifoldEdges++;
    else if (fwd !== 1 || rev !== 1) inconsistentEdges++;
    s = f;
  }

  const roots = new Set<number>();
  for (let t = 0; t < triCount; t++) if (good[t]) roots.add(find(t));
  const components = roots.size;
  const faces = triCount - degenerate;
  const euler = V - edges + faces;

  const problems: string[] = [];
  if (triCount === 0) problems.push('no triangles');
  if (degenerate) problems.push(`${degenerate} degenerate triangle(s)`);
  if (openEdges) problems.push(`${openEdges} open edge(s) (holes)`);
  if (nonManifoldEdges) problems.push(`${nonManifoldEdges} non-manifold edge(s) (3 or more triangles)`);
  if (inconsistentEdges) problems.push(`${inconsistentEdges} edge(s) with inconsistent winding`);
  if (!(volume > 0)) problems.push(`signed volume ${volume.toFixed(3)} is not positive (normals point inward)`);
  const empty = triCount === 0;
  return {
    ok: problems.length === 0,
    triangles: triCount,
    vertices: V,
    edges,
    degenerate,
    openEdges,
    nonManifoldEdges,
    inconsistentEdges,
    components,
    euler,
    genus: components - euler / 2,
    volume,
    bbox: {
      min: empty ? [0, 0, 0] : min,
      max: empty ? [0, 0, 0] : max,
      size: empty ? [0, 0, 0] : [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    },
    problems,
  };
}

/** Multi-line plain text summary of a report. */
export function formatManifoldReport(r: ManifoldReport): string {
  const f = (n: number): string => n.toFixed(2);
  const lines = [
    `triangles ${r.triangles}, vertices ${r.vertices}, edges ${r.edges}`,
    `degenerate ${r.degenerate}, open edges ${r.openEdges}, non-manifold edges ${r.nonManifoldEdges}, inconsistent winding ${r.inconsistentEdges}`,
    `components ${r.components}, Euler characteristic ${r.euler}, genus ${r.genus}`,
    `signed volume ${f(r.volume)} mm^3 (${f(r.volume / 1000)} cm^3)`,
    `bounding box ${f(r.bbox.size[0])} x ${f(r.bbox.size[1])} x ${f(r.bbox.size[2])} mm (min ${r.bbox.min.map(f).join(', ')}, max ${r.bbox.max.map(f).join(', ')})`,
    r.ok ? 'manifold: OK' : `manifold: FAIL (${r.problems.join('; ')})`,
  ];
  return lines.join('\n');
}
