// Tero's current-reinforcement Physarum solver (Tero et al. 2010; Nakagaki and Guy 2008 for the maze
// variant; Becker et al. 2018 for the discrete update). Pure, deterministic TypeScript: no GPU, no DOM.
//
// Model, per iteration:
//   1. Pick a source food node and a different sink food node at random (seeded RNG, each terminal
//      weighted, so an aggregated hub such as Tokyo can count as several food sources).
//   2. Hagen-Poiseuille flow: Q_ij = D_ij (p_i - p_j) / L_ij, inflow I_0 at the source, outflow I_0 at
//      the sink, conservation everywhere else. Pressures come from the weighted graph Laplacian
//      (weights D/L), solved by preconditioned conjugate gradient with one grounded node.
//   3. Conductivity update dD/dt = f(|Q|) - a D by forward Euler with a fixed step h:
//      D <- D + h (f(|Q|) - a D). Becker et al. 2018 prove this explicit update converges without the
//      step having to shrink with the accuracy target. h also sets how many random source/sink pairs
//      each D averages over (about 1/h iterations), so it doubles as a noise filter.
//      Tokyo:  f(Q) = Q^gamma / (1 + Q^gamma)   (sigmoid; Tero 2010, default gamma 1.15, I_0 0.20)
//      Maze:   f(Q) = |Q|^m, m = 1               (the original Physarum solver; Nakagaki and Guy 2008)
//   4. An edge whose D falls below floor * (max live D) counts as removed and leaves the Laplacian.
//
// Exact reductions keep the linear solves small (they change nothing in the result):
//   - Dead-end branches with no terminal carry no flow; they are left out of the solve (Q = 0 there,
//     so they decay on their own).
//   - Chains of degree-2 non-terminal nodes are tubes in series: one reduced link with conductance
//     1 / sum(L / D), and every segment of the chain carries the link's flow ('jacobi' path; the
//     factorization eliminates such nodes cheaply on its own).
//   - Disconnected parts: components are labelled over the live graph and one terminal per component
//     is grounded (an identity row); a pair split across components carries no flow that iteration.
//
// Pressure solve (default): conjugate gradient preconditioned by a sparse LDL^T factor of the
// grounded Laplacian (ldl.ts, nested dissection order). The factor lags behind D and is refreshed
// when CG starts needing more than a few iterations, so most iterations cost about one
// factorization or a handful of cheap preconditioned CG steps. The symbolic structure is rebuilt
// when the live network has thinned to 70 % of what it was built for.
//
// Alternative ('jacobi'): plain Jacobi-preconditioned CG on the chain-reduced graph, using
// linearity: for each terminal k it keeps the potential x_k solving L x_k = e_k with the ground held
// at 0, so a pair (s, t) has pressures I_0 (x_s - x_t). Only x_s and x_t are re-solved each
// iteration, warm started from their cached values rescaled by the energy-optimal factor. About 7
// times slower on fine meshes; kept as an independent cross-check (the tests compare the two).

import type { Graph } from '../graph';
import { LaplacianLdl } from './ldl';
import { mulberry32, type Rng } from './rng';

export type TeroMode = 'tokyo' | 'maze';

export interface TeroOptions {
  /** 'tokyo' (sigmoid f, default) or 'maze' (power f with m = 1). */
  mode?: TeroMode;
  /** Sigmoid exponent for 'tokyo'. Default 1.15 (the SOM rail-matching setting, Fig. S2B). */
  gamma?: number;
  /** Power for 'maze' (f = |Q|^m). Default 1. */
  m?: number;
  /** Decay rate a in dD/dt = f(|Q|) - a D. Default 1. */
  decay?: number;
  /** Inflow at the source per iteration. Default 0.20 for 'tokyo', 1 for 'maze' (scale only there). */
  i0?: number;
  /** Forward Euler step h. Default 0.05 (each D averages roughly the last 20 source/sink pairs). */
  dt?: number;
  /** Seed for source/sink picks and the initial fluctuations. Default 1. */
  seed?: number;
  /** Initial conductivity. Default 1. */
  d0?: number;
  /** Relative amplitude of the uniform random initial fluctuation of D. Default 0.1. */
  noise?: number;
  /** Edges whose D drops below floor times the max live D are removed. Default 1e-9. */
  floor?: number;
  /** Terminal (food) node indices. Default: every node with food >= 0, in node order. */
  terminals?: number[];
  /** Pick weight per terminal (same order as terminals). Default 1 each. An aggregated hub gets more. */
  weights?: number[];
  /** CG stop: residual 2-norm below this times the right-hand side norm. Default 1e-6. */
  tolerance?: number;
  /** CG iteration cap per solve. Default 4 times the node count (at least 50). */
  maxCgIterations?: number;
  /** Start from these conductivities instead of d0 plus noise (length = edge count). */
  initialD?: ArrayLike<number>;
  /**
   * Preconditioner for the conjugate gradient pressure solve. 'cholesky' (default): a sparse LDL^T
   * factor of the grounded Laplacian (nested dissection order), lagged and refreshed when CG starts
   * needing more than `refactorAfter` iterations. 'jacobi': diagonal preconditioner on the
   * chain-reduced graph with per-terminal warm starts; slower, kept as an independent cross-check.
   * Both converge to the same pressures (to the tolerance).
   */
  linearSolver?: 'cholesky' | 'jacobi';
  /** 'cholesky' only: refactor when a solve needed more than this many CG iterations. Default 3. */
  refactorAfter?: number;
}

export interface TeroStats {
  /** Solver iterations run so far. */
  iterations: number;
  /** Total CG iterations so far (performance diagnostic). */
  cgIterations: number;
  /** Numeric LDL^T factorizations so far ('cholesky' preconditioner only). */
  factorizations: number;
  /** Live edges. */
  alive: number;
  /** Max |D now - D at the last snapshot| over max D, snapshots every 100 iterations (0 = settled). */
  change: number;
}

const SNAPSHOT_EVERY = 100;

export class TeroSolver {
  readonly n: number;
  readonly e: number;
  /** Per-edge conductivity (0 once removed). */
  readonly d: Float64Array;
  /** Per-edge |Q| from the latest iteration. */
  readonly q: Float64Array;
  /** 1 while the edge is live. */
  readonly alive: Uint8Array;
  readonly terminals: Int32Array;

  private readonly ea: Int32Array;
  private readonly eb: Int32Array;
  private readonly len: Float64Array;
  private readonly isTerm: Uint8Array;
  private readonly adjStart: Int32Array;
  private readonly adjNode: Int32Array;
  private readonly adjEdge: Int32Array;

  // Reduced topology, rebuilt whenever an edge dies.
  private dirty = true;
  private nChains = 0;
  private chainA: Int32Array;
  private chainB: Int32Array;
  private chainStart: Int32Array;
  private chainEdges: Int32Array;
  private readonly radjStart: Int32Array;
  private radjNode: Int32Array;
  private radjChain: Int32Array;
  private readonly comp: Int32Array;
  private compGround = new Int32Array(0);
  private compStart = new Int32Array(0);
  private compNodes = new Int32Array(0);
  private core: Uint8Array;
  private readonly fixed: Uint8Array;
  private activeCount = 0;
  private coreCount = 0;
  private ldlEdges = 0;
  private factorStale = true;
  private readonly rebuildAt = 0.7;
  private factorizations = 0;
  private readonly refactorAfter: number;
  private readonly maxPcg = 25;
  private readonly xw: Float64Array;
  private readonly direct: boolean;
  private ldl: LaplacianLdl | null = null;
  private readonly xs: Float64Array;
  private readonly ys: Float64Array;
  private readonly wE: Float64Array;
  private readonly press: Float64Array;

  private readonly W: Float64Array;
  private readonly diag: Float64Array;
  private readonly cache: Float64Array[];
  private readonly zero: Float64Array;
  private readonly r: Float64Array;
  private readonly z: Float64Array;
  private readonly p: Float64Array;
  private readonly ap: Float64Array;
  private readonly cumW: Float64Array;
  private readonly snap: Float64Array;
  private readonly rng: Rng;

  private readonly tokyo: boolean;
  private readonly gamma: number;
  private readonly m: number;
  private readonly decay: number;
  private readonly i0: number;
  private readonly dt: number;
  private readonly floor: number;
  private readonly tol: number;
  private readonly maxCg: number;

  private its = 0;
  private cgIts = 0;
  private aliveCount = 0;
  private lastChange = 1;
  private maxD = 0;

  constructor(graph: Graph, opts: TeroOptions = {}) {
    this.tokyo = (opts.mode ?? 'tokyo') === 'tokyo';
    this.gamma = opts.gamma ?? 1.15;
    this.m = opts.m ?? 1;
    this.decay = opts.decay ?? 1;
    this.i0 = opts.i0 ?? (this.tokyo ? 0.2 : 1);
    this.dt = opts.dt ?? 0.05;
    this.floor = opts.floor ?? 1e-9;
    const n = graph.nodes.length;
    const e = graph.edges.length;
    this.n = n;
    this.e = e;
    this.tol = opts.tolerance ?? 1e-6;
    this.maxCg = opts.maxCgIterations ?? Math.max(50, 4 * n);
    this.rng = mulberry32(opts.seed ?? 1);
    this.direct = (opts.linearSolver ?? 'cholesky') === 'cholesky';
    this.refactorAfter = opts.refactorAfter ?? 3;
    this.xs = Float64Array.from(graph.nodes, (nd) => nd.x);
    this.ys = Float64Array.from(graph.nodes, (nd) => nd.y);

    const terms = opts.terminals ?? graph.nodes.flatMap((nd, i) => (nd.food >= 0 ? [i] : []));
    if (terms.length < 2) throw new Error('Tero solver needs at least two terminals (food nodes).');
    this.terminals = Int32Array.from(terms);
    this.isTerm = new Uint8Array(n);
    for (const t of terms) {
      if (t < 0 || t >= n) throw new Error(`terminal ${t} is not a node.`);
      if (this.isTerm[t]) throw new Error(`terminal ${t} is listed twice.`);
      this.isTerm[t] = 1;
    }
    const weights = opts.weights ?? terms.map(() => 1);
    if (weights.length !== terms.length) throw new Error('weights must match terminals.');
    this.cumW = new Float64Array(terms.length);
    let acc = 0;
    for (let k = 0; k < terms.length; k++) {
      const wk = weights[k]!;
      if (!(wk > 0)) throw new Error('terminal weights must be positive.');
      acc += wk;
      this.cumW[k] = acc;
    }

    this.ea = new Int32Array(e);
    this.eb = new Int32Array(e);
    this.len = new Float64Array(e);
    const deg = new Int32Array(n);
    for (let i = 0; i < e; i++) {
      const ed = graph.edges[i]!;
      if (ed.a === ed.b) throw new Error(`edge ${i} is a self loop.`);
      if (!(ed.length > 0)) throw new Error(`edge ${i} has non-positive length.`);
      this.ea[i] = ed.a;
      this.eb[i] = ed.b;
      this.len[i] = ed.length;
      deg[ed.a]!++;
      deg[ed.b]!++;
    }
    this.adjStart = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) this.adjStart[i + 1] = this.adjStart[i]! + deg[i]!;
    this.adjNode = new Int32Array(2 * e);
    this.adjEdge = new Int32Array(2 * e);
    const fill = this.adjStart.slice(0, n);
    for (let i = 0; i < e; i++) {
      const a = this.ea[i]!;
      const b = this.eb[i]!;
      let s = fill[a]!++;
      this.adjNode[s] = b;
      this.adjEdge[s] = i;
      s = fill[b]!++;
      this.adjNode[s] = a;
      this.adjEdge[s] = i;
    }

    this.d = new Float64Array(e);
    this.q = new Float64Array(e);
    this.alive = new Uint8Array(e);
    const d0 = opts.d0 ?? 1;
    const noise = opts.noise ?? 0.1;
    for (let i = 0; i < e; i++) {
      const v = opts.initialD ? opts.initialD[i]! : d0 * (1 + noise * (2 * this.rng() - 1));
      if (v > this.maxD) this.maxD = v;
      this.d[i] = v;
    }
    for (let i = 0; i < e; i++) {
      if (this.d[i]! > 0 && this.d[i]! >= this.floor * this.maxD) {
        this.alive[i] = 1;
        this.aliveCount++;
      } else {
        this.d[i] = 0;
      }
    }

    this.chainA = new Int32Array(e);
    this.chainB = new Int32Array(e);
    this.chainStart = new Int32Array(e + 1);
    this.chainEdges = new Int32Array(e);
    this.radjStart = new Int32Array(n + 1);
    this.radjNode = new Int32Array(2 * e);
    this.radjChain = new Int32Array(2 * e);
    this.comp = new Int32Array(n);
    this.core = new Uint8Array(e);
    this.fixed = new Uint8Array(n);
    this.wE = new Float64Array(e);
    this.press = new Float64Array(n);
    this.xw = new Float64Array(n);
    this.W = new Float64Array(e);
    this.diag = new Float64Array(n);
    this.cache = terms.map(() => new Float64Array(n));
    this.zero = new Float64Array(n);
    this.r = new Float64Array(n);
    this.z = new Float64Array(n);
    this.p = new Float64Array(n);
    this.ap = new Float64Array(n);
    this.snap = Float64Array.from(this.d);
  }

  get stats(): TeroStats {
    return {
      iterations: this.its,
      cgIterations: this.cgIts,
      factorizations: this.factorizations,
      alive: this.aliveCount,
      change: this.lastChange,
    };
  }

  /** Runs `count` solver iterations. */
  run(count: number): TeroStats {
    for (let k = 0; k < count; k++) this.step();
    return this.stats;
  }

  /** One iteration: pick a pair, solve the flow, update conductivities. */
  step(): void {
    const si = this.pick(-1);
    const ti = this.pick(si);
    if (this.dirty) this.buildTopology();

    const s = this.terminals[si]!;
    const t = this.terminals[ti]!;
    const c = this.comp[s]!;
    const q = this.q;
    q.fill(0);
    if (c >= 0 && c === this.comp[t]!) {
      if (this.direct) this.flowCholesky(s, t);
      else this.flowJacobi(si, ti, c);
    }
    this.updateConductivity();
    this.its++;
    if (this.its % SNAPSHOT_EVERY === 0) {
      let maxDiff = 0;
      for (let i = 0; i < this.e; i++) {
        const diff = Math.abs(this.d[i]! - this.snap[i]!);
        if (diff > maxDiff) maxDiff = diff;
      }
      this.lastChange = this.maxD > 0 ? maxDiff / this.maxD : 0;
      this.snap.set(this.d);
    }
  }

  /** Flows by Jacobi-preconditioned CG on the chain-reduced graph (per-terminal warm starts). */
  private flowJacobi(si: number, ti: number, c: number): void {
    const q = this.q;
    const { W, d, len, diag, chainA, chainB, chainStart, chainEdges } = this;
    diag.fill(0);
    for (let k = 0; k < this.nChains; k++) {
      let res = 0;
      for (let j = chainStart[k]!; j < chainStart[k + 1]!; j++) {
        const ei = chainEdges[j]!;
        res += len[ei]! / d[ei]!;
      }
      const wk = 1 / res;
      W[k] = wk;
      diag[chainA[k]!]! += wk;
      diag[chainB[k]!]! += wk;
    }
    const xs = this.solveTerminal(si, c);
    const xt = this.solveTerminal(ti, c);
    const i0 = this.i0;
    for (let k = 0; k < this.nChains; k++) {
      const a = chainA[k]!;
      if (this.comp[a] !== c) continue;
      const b = chainB[k]!;
      const qk = Math.abs(W[k]! * i0 * (xs[a]! - xt[a]! - xs[b]! + xt[b]!));
      for (let j = chainStart[k]!; j < chainStart[k + 1]!; j++) q[chainEdges[j]!] = qk;
    }
  }

  /**
   * Pressures and flows by conjugate gradient preconditioned with a sparse LDL^T factor of the
   * Laplacian. The factor is lagged: it is recomputed only when the topology changed or when the
   * previous solve needed more than `refactorAfter` iterations, since D drifts slowly and an older
   * factor still preconditions almost perfectly (a fresh one converges in a single iteration).
   */
  private flowCholesky(s: number, t: number): void {
    this.pressuresCholesky(s, t);
    const { wE, core, ea, eb, q, press } = this;
    for (let i = 0; i < this.e; i++) {
      if (!core[i]) continue;
      q[i] = Math.abs(wE[i]! * (press[ea[i]!]! - press[eb[i]!]!));
    }
  }

  /**
   * Signed flow on every edge (positive from edge.a to edge.b) for inflow I_0 at node `source` and
   * outflow at node `sink`, with the current conductivities. Does not advance the solver. Zero
   * everywhere when the two are not connected. Meant for flow overlays and the dye tracer.
   */
  flowBetween(source: number, sink: number, out?: Float64Array): Float64Array {
    const res = out ?? new Float64Array(this.e);
    res.fill(0);
    if (this.dirty) this.buildTopology();
    const c = this.comp[source]!;
    if (source === sink || c < 0 || c !== this.comp[sink]) return res;
    this.pressuresCholesky(source, sink);
    const { wE, core, ea, eb, press } = this;
    for (let i = 0; i < this.e; i++) if (core[i]) res[i] = wE[i]! * (press[ea[i]!]! - press[eb[i]!]!);
    return res;
  }

  /** Fills `press` (by node id; 0 off the solve) for the pair, by Cholesky-preconditioned CG. */
  private pressuresCholesky(s: number, t: number): void {
    // Rebuild the symbolic structure when the network has thinned to half of what it was built for.
    if (!this.ldl || this.activeCount < this.rebuildAt * this.ldl.size || this.coreCount < this.rebuildAt * this.ldlEdges) {
      const nodes: number[] = [];
      for (let v = 0; v < this.n; v++) if (this.comp[v]! >= 0) nodes.push(v);
      this.ldl = new LaplacianLdl({
        nodes,
        xs: this.xs,
        ys: this.ys,
        ea: this.ea,
        eb: this.eb,
        mask: this.core,
        nodeCount: this.n,
      });
      this.ldlEdges = this.coreCount;
      this.factorStale = true;
    }
    const ldl = this.ldl;
    const m = ldl.size;
    const { wE, diag, d, len, core, ea, eb, fixed, press } = this;
    diag.fill(0);
    for (let i = 0; i < this.e; i++) {
      const wi = core[i] ? d[i]! / len[i]! : 0;
      wE[i] = wi;
      diag[ea[i]!]! += wi;
      diag[eb[i]!]! += wi;
    }
    ldl.setValues(wE, diag, fixed);
    if (this.factorStale) {
      ldl.factor();
      this.factorStale = false;
      this.factorizations++;
    }
    const x = this.xw.subarray(0, m);
    const r = this.r.subarray(0, m);
    const z = this.z.subarray(0, m);
    const p = this.p.subarray(0, m);
    const ap = this.ap.subarray(0, m);
    const solve = (): number => {
      x.fill(0);
      r.fill(0);
      let bb = 0;
      if (!fixed[s]) {
        r[ldl.pinv[s]!] = this.i0;
        bb += this.i0 * this.i0;
      }
      if (!fixed[t]) {
        r[ldl.pinv[t]!] = -this.i0;
        bb += this.i0 * this.i0;
      }
      z.set(r);
      ldl.solveInPlace(z);
      p.set(z);
      let rz = 0;
      for (let k = 0; k < m; k++) rz += r[k]! * z[k]!;
      const tol2 = this.tol * this.tol * bb;
      let rr = bb;
      let it = 0;
      while (rr > tol2 && it < this.maxPcg) {
        ldl.multiply(p, ap);
        let pap = 0;
        for (let k = 0; k < m; k++) pap += p[k]! * ap[k]!;
        if (!(pap > 0)) break;
        const alpha = rz / pap;
        rr = 0;
        for (let k = 0; k < m; k++) {
          x[k]! += alpha * p[k]!;
          const rk = r[k]! - alpha * ap[k]!;
          r[k] = rk;
          rr += rk * rk;
        }
        it++;
        if (rr <= tol2) break;
        z.set(r);
        ldl.solveInPlace(z);
        let rzNew = 0;
        for (let k = 0; k < m; k++) rzNew += r[k]! * z[k]!;
        const beta = rzNew / rz;
        rz = rzNew;
        for (let k = 0; k < m; k++) p[k] = z[k]! + beta * p[k]!;
      }
      this.cgIts += it;
      return rr <= tol2 ? it : -1;
    };
    let its = solve();
    if (its < 0) {
      // The lagged factor was too far off: refactor and solve again (one iteration).
      ldl.factor();
      this.factorizations++;
      its = solve();
    }
    if (its > this.refactorAfter) this.factorStale = true;
    for (let k = 0; k < m; k++) {
      const v = ldl.perm[k]!;
      press[v] = fixed[v] ? 0 : x[k]!;
    }
  }

  private pick(exclude: number): number {
    const cw = this.cumW;
    const T = cw.length;
    const wOf = (k: number): number => cw[k]! - (k > 0 ? cw[k - 1]! : 0);
    const total = cw[T - 1]! - (exclude >= 0 ? wOf(exclude) : 0);
    let u = this.rng() * total;
    for (let k = 0; k < T; k++) {
      if (k === exclude) continue;
      const wk = wOf(k);
      if (u < wk) return k;
      u -= wk;
    }
    // Floating point fallthrough: last eligible terminal.
    return exclude === T - 1 ? T - 2 : T - 1;
  }

  private updateConductivity(): void {
    const { d, q, alive, dt, decay } = this;
    const cut = this.floor * this.maxD;
    const tokyo = this.tokyo;
    const g = this.gamma;
    const m = this.m;
    let maxD = 0;
    for (let i = 0; i < this.e; i++) {
      if (!alive[i]) continue;
      const aq = q[i]!;
      let f = 0;
      if (aq > 0) {
        if (tokyo) {
          const p = Math.pow(aq, g);
          f = p / (1 + p);
        } else {
          f = m === 1 ? aq : Math.pow(aq, m);
        }
      }
      const v = d[i]! + dt * (f - decay * d[i]!);
      if (v < cut || !(v > 0)) {
        d[i] = 0;
        alive[i] = 0;
        this.aliveCount--;
        this.dirty = true;
      } else {
        d[i] = v;
        if (v > maxD) maxD = v;
      }
    }
    this.maxD = maxD;
  }

  /**
   * Rebuilds the reduced graph over the live edges: prunes terminal-free dead ends, collapses
   * degree-2 chains into links, labels components and picks one ground per component.
   */
  private buildTopology(): void {
    const { n, alive, isTerm, adjStart, adjNode, adjEdge, ea, eb } = this;
    const deg = new Int32Array(n);
    const core = new Uint8Array(this.e);
    for (let i = 0; i < this.e; i++) {
      if (!alive[i]) continue;
      core[i] = 1;
      deg[ea[i]!]!++;
      deg[eb[i]!]!++;
    }
    // Prune non-terminal leaves repeatedly.
    const stack: number[] = [];
    for (let v = 0; v < n; v++) if (deg[v] === 1 && !isTerm[v]) stack.push(v);
    while (stack.length) {
      const v = stack.pop()!;
      if (deg[v] !== 1) continue;
      for (let s = adjStart[v]!; s < adjStart[v + 1]!; s++) {
        const ei = adjEdge[s]!;
        if (!core[ei]) continue;
        core[ei] = 0;
        deg[v]!--;
        const u = adjNode[s]!;
        deg[u]!--;
        if (deg[u] === 1 && !isTerm[u]) stack.push(u);
        break;
      }
    }
    const key = new Uint8Array(n);
    for (let v = 0; v < n; v++) if (isTerm[v] || (deg[v]! > 0 && deg[v] !== 2)) key[v] = 1;

    // Walk chains between key nodes.
    const used = new Uint8Array(this.e);
    let nc = 0;
    let ne = 0;
    this.chainStart[0] = 0;
    for (let v0 = 0; v0 < n; v0++) {
      if (!key[v0]) continue;
      for (let s0 = adjStart[v0]!; s0 < adjStart[v0 + 1]!; s0++) {
        let ei = adjEdge[s0]!;
        if (!core[ei] || used[ei]) continue;
        const begin = ne;
        let v = v0;
        for (;;) {
          used[ei] = 1;
          this.chainEdges[ne++] = ei;
          v = ea[ei] === v ? eb[ei]! : ea[ei]!;
          if (key[v]) break;
          let next = -1;
          for (let s = adjStart[v]!; s < adjStart[v + 1]!; s++) {
            const ej = adjEdge[s]!;
            if (core[ej] && !used[ej]) {
              next = ej;
              break;
            }
          }
          if (next < 0) break;
          ei = next;
        }
        if (v === v0 || !key[v]) {
          ne = begin; // a loop back to its own node carries no flow
          continue;
        }
        this.chainA[nc] = v0;
        this.chainB[nc] = v;
        nc++;
        this.chainStart[nc] = ne;
      }
    }
    this.nChains = nc;
    // Edges in no chain (pruned dead ends, pure loops) are simply never given flow.

    // Reduced adjacency for the CG path (over original node ids).
    const rdeg = new Int32Array(n);
    for (let k = 0; k < nc; k++) {
      rdeg[this.chainA[k]!]!++;
      rdeg[this.chainB[k]!]!++;
    }
    const rs = this.radjStart;
    rs[0] = 0;
    for (let v = 0; v < n; v++) rs[v + 1] = rs[v]! + rdeg[v]!;
    const rfill = rs.slice(0, n);
    for (let k = 0; k < nc; k++) {
      const a = this.chainA[k]!;
      const b = this.chainB[k]!;
      let s = rfill[a]!++;
      this.radjNode[s] = b;
      this.radjChain[s] = k;
      s = rfill[b]!++;
      this.radjNode[s] = a;
      this.radjChain[s] = k;
    }

    // Components over the core edges (every active node), by union-find.
    const parent = new Int32Array(n);
    for (let v = 0; v < n; v++) parent[v] = v;
    const find = (x: number): number => {
      while (parent[x] !== x) {
        const px = parent[x]!;
        parent[x] = parent[px]!;
        x = px;
      }
      return x;
    };
    for (let i = 0; i < this.e; i++) {
      if (!core[i]) continue;
      const ra = find(ea[i]!);
      const rb = find(eb[i]!);
      if (ra !== rb) {
        if (ra < rb) parent[rb] = ra;
        else parent[ra] = rb;
      }
    }
    const id = new Int32Array(n).fill(-1);
    let ncomp = 0;
    let active = 0;
    for (let v = 0; v < n; v++) {
      if (deg[v] === 0 && !isTerm[v]) {
        this.comp[v] = -1;
        continue;
      }
      active++;
      const r = find(v);
      if (id[r] === -1) id[r] = ncomp++;
      this.comp[v] = id[r]!;
    }
    const ground = new Int32Array(ncomp).fill(-1);
    for (let k = 0; k < this.terminals.length; k++) {
      const node = this.terminals[k]!;
      const c = this.comp[node]!;
      if (ground[c] === -1) ground[c] = node;
    }
    for (let v = 0; v < n; v++) {
      const c = this.comp[v]!;
      if (c >= 0 && ground[c] === -1) ground[c] = v;
    }
    // Fixed rows for the direct path: grounds and every node out of the solve.
    for (let v = 0; v < n; v++) {
      const c = this.comp[v]!;
      this.fixed[v] = c < 0 || ground[c] === v ? 1 : 0;
    }
    this.core = core;
    this.activeCount = active;
    let cc = 0;
    for (let i = 0; i < this.e; i++) cc += core[i]!;
    this.coreCount = cc;
    // Key nodes per component for the CG path (ground excluded).
    const count = new Int32Array(ncomp + 1);
    for (let v = 0; v < n; v++) {
      const c = this.comp[v]!;
      if (c >= 0 && key[v] && ground[c] !== v) count[c + 1]!++;
    }
    for (let c = 0; c < ncomp; c++) count[c + 1] = count[c + 1]! + count[c]!;
    const nodes = new Int32Array(count[ncomp]!);
    const cfill = count.slice(0, ncomp);
    for (let v = 0; v < n; v++) {
      const c = this.comp[v]!;
      if (c >= 0 && key[v] && ground[c] !== v) nodes[cfill[c]!++] = v;
    }
    this.compGround = ground;
    this.compStart = count;
    this.compNodes = nodes;
    this.dirty = false;
  }

  /** Solves L x = e_k on component c (ground held at 0), warm started from the cached x_k. */
  private solveTerminal(k: number, c: number): Float64Array {
    const node = this.terminals[k]!;
    const g = this.compGround[c]!;
    if (node === g) return this.zero;
    const x = this.cache[k]!;
    const { r, z, p, ap, diag, W, radjStart, radjNode, radjChain, compNodes } = this;
    const lo = this.compStart[c]!;
    const hi = this.compStart[c + 1]!;
    // Re-ground the warm start (the ground may have moved since x was cached).
    const off = x[g]!;
    if (off !== 0) for (let j = lo; j < hi; j++) x[compNodes[j]!]! -= off;
    x[g] = 0;
    p[g] = 0;

    // Energy-optimal rescale of the warm start: alpha = (b . x0) / (x0 . A x0).
    let xax = 0;
    for (let j = lo; j < hi; j++) {
      const i = compNodes[j]!;
      let v = diag[i]! * x[i]!;
      for (let s = radjStart[i]!; s < radjStart[i + 1]!; s++) v -= W[radjChain[s]!]! * x[radjNode[s]!]!;
      ap[i] = v;
      xax += x[i]! * v;
    }
    let scale = xax > 0 ? x[node]! / xax : 0;
    if (!(scale > 0) || !Number.isFinite(scale)) scale = 0;

    // r = b - A x, z = M^-1 r, p = z.
    let rz = 0;
    let rr = 0;
    for (let j = lo; j < hi; j++) {
      const i = compNodes[j]!;
      x[i]! *= scale;
      const ri = (i === node ? 1 : 0) - scale * ap[i]!;
      r[i] = ri;
      const zi = ri / diag[i]!;
      z[i] = zi;
      p[i] = zi;
      rz += ri * zi;
      rr += ri * ri;
    }
    const tol2 = this.tol * this.tol;
    let it = 0;
    while (rr > tol2 && it < this.maxCg) {
      let pap = 0;
      for (let j = lo; j < hi; j++) {
        const i = compNodes[j]!;
        let v = diag[i]! * p[i]!;
        for (let s = radjStart[i]!; s < radjStart[i + 1]!; s++) v -= W[radjChain[s]!]! * p[radjNode[s]!]!;
        ap[i] = v;
        pap += p[i]! * v;
      }
      if (!(pap > 0)) break;
      const alpha = rz / pap;
      let rzNew = 0;
      rr = 0;
      for (let j = lo; j < hi; j++) {
        const i = compNodes[j]!;
        x[i]! += alpha * p[i]!;
        const ri = r[i]! - alpha * ap[i]!;
        r[i] = ri;
        const zi = ri / diag[i]!;
        z[i] = zi;
        rzNew += ri * zi;
        rr += ri * ri;
      }
      const beta = rzNew / rz;
      rz = rzNew;
      for (let j = lo; j < hi; j++) {
        const i = compNodes[j]!;
        p[i] = z[i]! + beta * p[i]!;
      }
      it++;
    }
    this.cgIts += it;
    return x;
  }
}

/** Convenience: build a solver, run it, return the solver (read .d, .alive, .stats). */
export function solveTero(graph: Graph, iterations: number, opts: TeroOptions = {}): TeroSolver {
  const solver = new TeroSolver(graph, opts);
  solver.run(iterations);
  return solver;
}
