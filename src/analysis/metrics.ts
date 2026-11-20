// Tero et al. 2010 network metrics (docs/SCIENCE_NOTES.md, "Metrics"), normalised to the
// Euclidean MST over the same food nodes:
//   TL_MST = total network length / MST length
//   MD_MST = mean shortest path over all food pairs through the network / the same on the MST
//   FT     = 1 - (links whose removal disconnects any food node) / links   (unweighted)
//   alpha  = FT / TL_MST
// Before measuring, the graph is reduced to food-relevant structure: dead-end branches that end
// on no food are stripped (iteratively) and components holding no food are dropped. For FT,
// chains of degree-2 non-food nodes count as one link, since Tero's links run between junctions
// or food nodes.
//
// `scoreNetwork` is the public scoring API for any graph, including a hand-drawn one (Beat the
// Mold, D-018). Pure CPU code.

import type { Graph, NetworkMetrics } from './graph';
import { mstPairs, type Point } from './proximity';

export interface NetworkScore extends NetworkMetrics {
  /** Total length of the reduced network (dish units). */
  totalLength: number;
  /** Euclidean MST length over the food points. */
  mstLength: number;
  /** Mean shortest-path distance over reachable food pairs through the network. */
  meanPath: number;
  /** Mean MST path distance over the same pairs. */
  meanPathMst: number;
  /** Links after contracting degree-2 chains (the FT denominator). */
  links: number;
  /** Links whose removal disconnects a food node from another food node. */
  bridges: number;
  /** Food points expected. */
  foodCount: number;
  /** Food points that have a node in the reduced graph. */
  foodPresent: number;
  /** Fraction of food pairs that are connected through the network. */
  reachablePairs: number;
}

interface Adj {
  /** Per node: list of [neighbour, edge index]. */
  nbr: [number, number][][];
  len: number[];
}

/** Reduced working graph: node and edge lists with lengths, food index per node. */
interface Work {
  n: number;
  food: Int32Array;
  ea: number[];
  eb: number[];
  len: number[];
}

function buildAdj(w: Work, alive: Uint8Array): Adj {
  const nbr: [number, number][][] = Array.from({ length: w.n }, () => []);
  for (let e = 0; e < w.ea.length; e++) {
    if (!alive[e]) continue;
    const a = w.ea[e] as number;
    const b = w.eb[e] as number;
    (nbr[a] as [number, number][]).push([b, e]);
    if (a !== b) (nbr[b] as [number, number][]).push([a, e]);
  }
  return { nbr, len: w.len };
}

/** Strip dead ends (non-food degree-1 nodes, iteratively), self-loops and food-free components. */
function reduce(w: Work): Uint8Array {
  const m = w.ea.length;
  const alive = new Uint8Array(m).fill(1);
  const deg = new Int32Array(w.n);
  for (let e = 0; e < m; e++) {
    if (w.ea[e] === w.eb[e]) { alive[e] = 0; continue; }
    const a = w.ea[e] as number;
    const b = w.eb[e] as number;
    deg[a] = (deg[a] as number) + 1;
    deg[b] = (deg[b] as number) + 1;
  }
  const adj = buildAdj(w, alive);
  const stack: number[] = [];
  for (let v = 0; v < w.n; v++) if (deg[v] === 1 && (w.food[v] as number) < 0) stack.push(v);
  while (stack.length) {
    const v = stack.pop() as number;
    if (deg[v] !== 1) continue;
    for (const [u, e] of adj.nbr[v] as [number, number][]) {
      if (!alive[e]) continue;
      alive[e] = 0;
      deg[v] = (deg[v] as number) - 1;
      deg[u] = (deg[u] as number) - 1;
      if (deg[u] === 1 && (w.food[u] as number) < 0) stack.push(u);
    }
  }
  // Drop components without food.
  const comp = components(w, alive);
  const hasFood = new Uint8Array(comp.count);
  for (let v = 0; v < w.n; v++) if ((w.food[v] as number) >= 0) hasFood[comp.id[v] as number] = 1;
  for (let e = 0; e < m; e++) {
    if (alive[e] && !hasFood[comp.id[w.ea[e] as number] as number]) alive[e] = 0;
  }
  return alive;
}

function components(w: Work, alive: Uint8Array): { id: Int32Array; count: number } {
  const adj = buildAdj(w, alive);
  const id = new Int32Array(w.n).fill(-1);
  let count = 0;
  const q: number[] = [];
  for (let s = 0; s < w.n; s++) {
    if (id[s] !== -1) continue;
    id[s] = count;
    q.length = 0;
    q.push(s);
    while (q.length) {
      const v = q.pop() as number;
      for (const [u] of adj.nbr[v] as [number, number][]) {
        if (id[u] === -1) { id[u] = count; q.push(u); }
      }
    }
    count++;
  }
  return { id, count };
}

/** Contract chains of degree-2 non-food nodes into single links. Returns link endpoints. */
function contractLinks(w: Work, alive: Uint8Array): [number, number][] {
  const adj = buildAdj(w, alive);
  const deg = (v: number): number => (adj.nbr[v] as [number, number][]).length;
  const isKey = (v: number): boolean => (w.food[v] as number) >= 0 || deg(v) !== 2;
  const used = new Uint8Array(w.ea.length);
  const links: [number, number][] = [];
  for (let s = 0; s < w.n; s++) {
    if (!isKey(s)) continue;
    for (const [first, e0] of adj.nbr[s] as [number, number][]) {
      if (used[e0]) continue;
      used[e0] = 1;
      let cur = first;
      while (!isKey(cur)) {
        let next = -1;
        for (const [u, e] of adj.nbr[cur] as [number, number][]) {
          if (used[e]) continue;
          used[e] = 1;
          next = u;
          break;
        }
        if (next < 0) break;
        cur = next;
      }
      links.push([s, cur]);
    }
  }
  // Pure cycles of degree-2 non-food nodes have no key node; they hold no food so reduce()
  // already removed them.
  return links;
}

/**
 * Links whose removal disconnects a food node from another food node (Tarjan bridges, iterative,
 * multi-edge aware: parallel links are never bridges).
 */
function foodBridges(n: number, links: [number, number][], food: Int32Array): number {
  const nbr: [number, number][][] = Array.from({ length: n }, () => []);
  links.forEach(([a, b], i) => {
    if (a === b) return;
    (nbr[a] as [number, number][]).push([b, i]);
    (nbr[b] as [number, number][]).push([a, i]);
  });
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const sub = new Int32Array(n); // food nodes in the DFS subtree
  let time = 0;
  let count = 0;
  for (let root = 0; root < n; root++) {
    if (disc[root] !== -1 || (nbr[root] as [number, number][]).length === 0) continue;
    // First pass: DFS to get disc, low and subtree food counts; record tree edges.
    const treeChild: [number, number, number][] = []; // [parent, child, link]
    const stack: [number, number, number][] = [[root, -1, 0]]; // node, parent link, next nbr index
    disc[root] = low[root] = time++;
    sub[root] = (food[root] as number) >= 0 ? 1 : 0;
    while (stack.length) {
      const top = stack[stack.length - 1] as [number, number, number];
      const [v, pl] = top;
      const list = nbr[v] as [number, number][];
      if (top[2] < list.length) {
        const [u, li] = list[top[2]++] as [number, number];
        if (li === pl) continue;
        if (disc[u] === -1) {
          disc[u] = low[u] = time++;
          sub[u] = (food[u] as number) >= 0 ? 1 : 0;
          treeChild.push([v, u, li]);
          stack.push([u, li, 0]);
        } else {
          low[v] = Math.min(low[v] as number, disc[u] as number);
        }
      } else {
        stack.pop();
        if (stack.length) {
          const p = (stack[stack.length - 1] as [number, number, number])[0];
          low[p] = Math.min(low[p] as number, low[v] as number);
          sub[p] = (sub[p] as number) + (sub[v] as number);
        }
      }
    }
    const total = sub[root] as number;
    for (const [v, u] of treeChild) {
      if ((low[u] as number) > (disc[v] as number)) {
        const inside = sub[u] as number;
        if (inside > 0 && total - inside > 0) count++;
      }
    }
  }
  return count;
}

/** Dijkstra from one source over the alive edges. */
function dijkstra(adj: Adj, n: number, src: number): Float64Array {
  const dist = new Float64Array(n).fill(Infinity);
  dist[src] = 0;
  // Binary heap of [dist, node].
  const hd: number[] = [0];
  const hn: number[] = [src];
  const push = (d: number, v: number): void => {
    let i = hd.length;
    hd.push(d);
    hn.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if ((hd[p] as number) <= d) break;
      hd[i] = hd[p] as number; hn[i] = hn[p] as number;
      i = p;
    }
    hd[i] = d; hn[i] = v;
  };
  const pop = (): [number, number] => {
    const d0 = hd[0] as number;
    const v0 = hn[0] as number;
    const ld = hd.pop() as number;
    const lv = hn.pop() as number;
    const size = hd.length;
    if (size > 0) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= size) break;
        const r = l + 1;
        const c = r < size && (hd[r] as number) < (hd[l] as number) ? r : l;
        if ((hd[c] as number) >= ld) break;
        hd[i] = hd[c] as number; hn[i] = hn[c] as number;
        i = c;
      }
      hd[i] = ld; hn[i] = lv;
    }
    return [d0, v0];
  };
  while (hd.length) {
    const [d, v] = pop();
    if (d > (dist[v] as number)) continue;
    for (const [u, e] of adj.nbr[v] as [number, number][]) {
      const nd = d + (adj.len[e] as number);
      if (nd < (dist[u] as number)) { dist[u] = nd; push(nd, u); }
    }
  }
  return dist;
}

export interface ScoreOptions {
  /**
   * When a food point has no node labelled with its index, label the nearest unlabelled node
   * within this distance (dish units). Default 0 (off). Useful for hand-drawn graphs whose
   * nodes were placed on the food points but not labelled.
   */
  snapTolerance?: number;
}

/**
 * Score any network against a set of food points. Food identity comes from `node.food` (index
 * into `foodPoints`); the MST uses the food point positions; network paths use edge lengths.
 */
export function scoreNetwork(graph: Graph, foodPoints: readonly Point[], opts: ScoreOptions = {}): NetworkScore {
  const n = graph.nodes.length;
  const nf = foodPoints.length;
  const food = new Int32Array(n).fill(-1);
  const nodeOfFood = new Int32Array(nf).fill(-1);
  graph.nodes.forEach((v, i) => {
    if (v.food >= 0 && v.food < nf && nodeOfFood[v.food] === -1) { food[i] = v.food; nodeOfFood[v.food] = i; }
  });
  const tol = opts.snapTolerance ?? 0;
  if (tol > 0) {
    for (let f = 0; f < nf; f++) {
      if (nodeOfFood[f] !== -1) continue;
      const p = foodPoints[f] as Point;
      let best = -1;
      let bd = tol;
      graph.nodes.forEach((v, i) => {
        if (food[i] !== -1) return;
        const d = Math.hypot(v.x - p.x, v.y - p.y);
        if (d <= bd) { bd = d; best = i; }
      });
      if (best >= 0) { food[best] = f; nodeOfFood[f] = best; }
    }
  }
  const w: Work = {
    n,
    food,
    ea: graph.edges.map((e) => e.a),
    eb: graph.edges.map((e) => e.b),
    len: graph.edges.map((e) => e.length),
  };
  const alive = reduce(w);
  let totalLength = 0;
  for (let e = 0; e < w.ea.length; e++) if (alive[e]) totalLength += w.len[e] as number;

  // Which food nodes survive in the reduced graph (an isolated food node with no edges counts as
  // present only when it is the sole food).
  const adj = buildAdj(w, alive);
  let foodPresent = 0;
  for (let f = 0; f < nf; f++) {
    const v = nodeOfFood[f] as number;
    if (v >= 0 && ((adj.nbr[v] as [number, number][]).length > 0 || nf === 1)) foodPresent++;
  }

  // MST over the food points, and tree distances on it.
  const pairs = mstPairs(foodPoints);
  let mstLength = 0;
  const tnbr: [number, number][][] = Array.from({ length: nf }, () => []);
  for (const [a, b] of pairs) {
    const pa = foodPoints[a] as Point;
    const pb = foodPoints[b] as Point;
    const d = Math.hypot(pb.x - pa.x, pb.y - pa.y);
    mstLength += d;
    (tnbr[a] as [number, number][]).push([b, d]);
    (tnbr[b] as [number, number][]).push([a, d]);
  }
  const treeDist = (s: number): Float64Array => {
    const dist = new Float64Array(nf).fill(Infinity);
    dist[s] = 0;
    const st = [s];
    while (st.length) {
      const v = st.pop() as number;
      for (const [u, d] of tnbr[v] as [number, number][]) {
        if (dist[u] === Infinity) { dist[u] = (dist[v] as number) + d; st.push(u); }
      }
    }
    return dist;
  };

  // Mean shortest path over food pairs that the network connects.
  let sumNet = 0;
  let sumMst = 0;
  let reach = 0;
  let totalPairs = 0;
  for (let f = 0; f < nf; f++) {
    const src = nodeOfFood[f] as number;
    const dn = src >= 0 ? dijkstra(adj, n, src) : null;
    const dt = treeDist(f);
    for (let g = f + 1; g < nf; g++) {
      totalPairs++;
      const dst = nodeOfFood[g] as number;
      if (!dn || dst < 0) continue;
      const d = dn[dst] as number;
      if (!Number.isFinite(d)) continue;
      reach++;
      sumNet += d;
      sumMst += dt[g] as number;
    }
  }
  const meanPath = reach > 0 ? sumNet / reach : NaN;
  const meanPathMst = reach > 0 ? sumMst / reach : NaN;

  const links = contractLinks(w, alive);
  const bridges = foodBridges(n, links, food);
  const nLinks = links.length;
  const ft = nLinks > 0 ? 1 - bridges / nLinks : 0;
  const tl = mstLength > 0 ? totalLength / mstLength : NaN;
  const md = meanPathMst > 0 ? meanPath / meanPathMst : NaN;
  const connected = totalPairs === 0 ? foodPresent === nf : reach === totalPairs;
  return {
    tl,
    md,
    ft,
    alpha: tl > 0 ? ft / tl : NaN,
    connected,
    totalLength,
    mstLength,
    meanPath,
    meanPathMst,
    links: nLinks,
    bridges,
    foodCount: nf,
    foodPresent,
    reachablePairs: totalPairs > 0 ? reach / totalPairs : 1,
  };
}

/** Metrics with the food set taken from the graph's own food nodes (positions from the nodes). */
export function computeMetrics(graph: Graph): NetworkScore {
  let nf = 0;
  for (const v of graph.nodes) if (v.food >= 0) nf = Math.max(nf, v.food + 1);
  const pts: Point[] = Array.from({ length: nf }, () => ({ x: NaN, y: NaN }));
  for (const v of graph.nodes) {
    const p = pts[v.food];
    if (v.food >= 0 && p && Number.isNaN(p.x)) { p.x = v.x; p.y = v.y; }
  }
  // Food indices with no node are excluded (they would have no position).
  const present: Point[] = [];
  const remap = new Map<number, number>();
  pts.forEach((p, i) => { if (!Number.isNaN(p.x)) { remap.set(i, present.length); present.push(p); } });
  const g: Graph = {
    nodes: graph.nodes.map((v) => ({ x: v.x, y: v.y, food: v.food >= 0 ? (remap.get(v.food) ?? -1) : -1 })),
    edges: graph.edges,
  };
  return scoreNetwork(g, present);
}
