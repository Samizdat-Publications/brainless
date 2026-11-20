// Turns the solver state into the network it describes: live edges above a conductivity threshold,
// dead-end branches without food pruned, and chains of degree-2 nodes collapsed into single links
// (so link counts, and with them fault tolerance, refer to tubes between junctions and food, not to
// mesh segments). Lengths are summed along each chain and the chain polyline is kept in `path`.

import type { Graph, GraphEdge, GraphNode } from '../graph';

export interface NetworkOptions {
  /** Keep edges with D above this fraction of the max D. Default 1e-3. */
  threshold?: number;
  /** Nodes that are never pruned or collapsed. Default: nodes with food >= 0. */
  terminals?: number[];
}

/** Returns the collapsed network; `thickness` on each edge is the mean D/maxD along the chain. */
export function extractNetwork(graph: Graph, d: ArrayLike<number>, opts: NetworkOptions = {}): Graph {
  const n = graph.nodes.length;
  const E = graph.edges.length;
  let maxD = 0;
  for (let i = 0; i < E; i++) maxD = Math.max(maxD, d[i]!);
  const cut = (opts.threshold ?? 1e-3) * maxD;
  const isTerm = new Uint8Array(n);
  if (opts.terminals) for (const t of opts.terminals) isTerm[t] = 1;
  else graph.nodes.forEach((nd, i) => { if (nd.food >= 0) isTerm[i] = 1; });

  const keep = new Uint8Array(E);
  const deg = new Int32Array(n);
  const inc: number[][] = graph.nodes.map(() => []);
  for (let i = 0; i < E; i++) {
    if (!(d[i]! > cut) || maxD <= 0) continue;
    keep[i] = 1;
    const ed = graph.edges[i]!;
    deg[ed.a]!++;
    deg[ed.b]!++;
    inc[ed.a]!.push(i);
    inc[ed.b]!.push(i);
  }
  // Prune non-terminal leaves repeatedly.
  const stack: number[] = [];
  for (let v = 0; v < n; v++) if (deg[v] === 1 && !isTerm[v]) stack.push(v);
  while (stack.length) {
    const v = stack.pop()!;
    if (deg[v] !== 1) continue;
    for (const ei of inc[v]!) {
      if (!keep[ei]) continue;
      keep[ei] = 0;
      deg[v]!--;
      const ed = graph.edges[ei]!;
      const u = ed.a === v ? ed.b : ed.a;
      deg[u]!--;
      if (deg[u] === 1 && !isTerm[u]) stack.push(u);
    }
  }
  // Network nodes: terminals and any node whose degree is not 2.
  const isKey = (v: number): boolean => deg[v]! > 0 && (isTerm[v] === 1 || deg[v] !== 2);
  const remap = new Int32Array(n).fill(-1);
  const nodes: GraphNode[] = [];
  for (let v = 0; v < n; v++) {
    if (isTerm[v] || (deg[v]! > 0 && deg[v] !== 2)) {
      remap[v] = nodes.length;
      const nd = graph.nodes[v]!;
      nodes.push({ x: nd.x, y: nd.y, food: nd.food });
    }
  }
  const used = new Uint8Array(E);
  const edges: GraphEdge[] = [];
  const walk = (start: number, first: number): void => {
    let v = start;
    let ei = first;
    let length = 0;
    let dsum = 0;
    let segs = 0;
    const path: [number, number][] = [[graph.nodes[v]!.x, graph.nodes[v]!.y]];
    for (;;) {
      used[ei] = 1;
      const ed = graph.edges[ei]!;
      length += ed.length;
      dsum += d[ei]!;
      segs++;
      const u = ed.a === v ? ed.b : ed.a;
      if (ed.path && ed.path.length > 2) {
        const pts = ed.a === v ? ed.path.slice(1) : ed.path.slice(0, -1).reverse();
        for (const pt of pts) path.push([pt[0], pt[1]]);
      } else {
        path.push([graph.nodes[u]!.x, graph.nodes[u]!.y]);
      }
      v = u;
      if (isKey(v)) break;
      const next = inc[v]!.find((x) => keep[x] && !used[x]);
      if (next === undefined) break; // closed loop of degree-2 nodes back to start
      ei = next;
    }
    if (remap[v]! < 0) {
      // A cycle with no key node on it: promote the end node.
      remap[v] = nodes.length;
      const nd = graph.nodes[v]!;
      nodes.push({ x: nd.x, y: nd.y, food: nd.food });
    }
    const thickness = dsum / segs / maxD;
    if (remap[start] === remap[v]) {
      // A loop back to its own node: split it at the middle of its polyline so it stays a simple
      // graph (two parallel links) and keeps its length.
      if (path.length < 3) return;
      const mid = path.length >> 1;
      const [mx, my] = path[mid]!;
      const half = (pts: [number, number][]): number => {
        let s = 0;
        for (let k = 1; k < pts.length; k++) s += Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]);
        return s;
      };
      const p1 = path.slice(0, mid + 1);
      const p2 = path.slice(mid);
      const l1 = half(p1);
      const l2 = half(p2);
      const scale = l1 + l2 > 0 ? length / (l1 + l2) : 0.5;
      const m = nodes.length;
      nodes.push({ x: mx, y: my, food: -1 });
      edges.push({ a: remap[start]!, b: m, length: l1 * scale, thickness, path: p1 });
      edges.push({ a: m, b: remap[v]!, length: l2 * scale, thickness, path: p2 });
      return;
    }
    edges.push({ a: remap[start]!, b: remap[v]!, length, thickness, path });
  };
  for (let v = 0; v < n; v++) {
    if (!isKey(v)) continue;
    for (const ei of inc[v]!) if (keep[ei] && !used[ei]) walk(v, ei);
  }
  // Isolated cycles of degree-2 nodes (no key node at all).
  for (let i = 0; i < E; i++) {
    if (!keep[i] || used[i]) continue;
    const a = graph.edges[i]!.a;
    remap[a] = nodes.length;
    const nd = graph.nodes[a]!;
    nodes.push({ x: nd.x, y: nd.y, food: nd.food });
    walk(a, i);
  }
  return { nodes, edges };
}
