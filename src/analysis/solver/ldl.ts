// Sparse LDL^T factorization of a grounded weighted graph Laplacian, for the solver's pressure solves.
// The elimination order is nested dissection by coordinates (recursive median bisection with a
// vertex separator ordered last), which keeps the fill near n log n on planar meshes; the symbolic
// part (elimination tree, column counts) follows Tim Davis's LDL (up-looking, row by row). The
// symbolic structure is built once for a node set and an edge set; each iteration refactors it with
// new edge weights. Edges may drop to weight 0 and nodes may become fixed (identity rows: grounds,
// nodes out of the solve) without rebuilding, since the structure stays a superset.

export interface LaplacianStructureInput {
  /** Original node ids to include. */
  nodes: ArrayLike<number>;
  /** Node coordinates by original id (for the ordering). */
  xs: ArrayLike<number>;
  ys: ArrayLike<number>;
  /** Candidate edges: endpoints by original id (edges with an endpoint outside `nodes` are ignored). */
  ea: ArrayLike<number>;
  eb: ArrayLike<number>;
  /** Only edges with mask[e] = 1 enter the structure. */
  mask: ArrayLike<number>;
  /** Total original node count (for the index maps). */
  nodeCount: number;
}

export class LaplacianLdl {
  /** Size of the factored system. */
  readonly size: number;
  /** New index to original node id. */
  readonly perm: Int32Array;
  /** Original node id to new index (-1 when not included). */
  readonly pinv: Int32Array;
  private readonly colStart: Int32Array;
  private readonly colRow: Int32Array;
  private readonly colEdge: Int32Array;
  private readonly parent: Int32Array;
  private readonly lp: Int32Array;
  private readonly lnz: Int32Array;
  private readonly li: Int32Array;
  private readonly lx: Float64Array;
  private readonly dv: Float64Array;
  private readonly y: Float64Array;
  private readonly pattern: Int32Array;
  private readonly flag: Int32Array;
  private readonly fx: Uint8Array;
  private readonly dg: Float64Array;
  private w: ArrayLike<number> = [];
  /** Number of stored off-diagonal entries of L. */
  readonly fill: number;

  constructor(inp: LaplacianStructureInput) {
    const n = inp.nodes.length;
    this.size = n;
    const N = inp.nodeCount;
    const inSet = new Int32Array(N).fill(-1);
    for (let k = 0; k < n; k++) inSet[inp.nodes[k]!] = k;

    // Local adjacency (local ids) over masked edges inside the set.
    const deg = new Int32Array(n + 1);
    const E = inp.ea.length;
    for (let e = 0; e < E; e++) {
      if (!inp.mask[e]) continue;
      const a = inSet[inp.ea[e]!]!;
      const b = inSet[inp.eb[e]!]!;
      if (a < 0 || b < 0) continue;
      deg[a]!++;
      deg[b]!++;
    }
    const aStart = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) aStart[k + 1] = aStart[k]! + deg[k]!;
    const aNode = new Int32Array(aStart[n]!);
    const aEdge = new Int32Array(aStart[n]!);
    const fillPos = aStart.slice(0, n);
    for (let e = 0; e < E; e++) {
      if (!inp.mask[e]) continue;
      const a = inSet[inp.ea[e]!]!;
      const b = inSet[inp.eb[e]!]!;
      if (a < 0 || b < 0) continue;
      let s = fillPos[a]!++;
      aNode[s] = b;
      aEdge[s] = e;
      s = fillPos[b]!++;
      aNode[s] = a;
      aEdge[s] = e;
    }

    // Nested dissection order (local ids).
    const order = new Int32Array(n);
    let emitted = 0;
    const side = new Uint8Array(n);
    const lx = new Float64Array(n);
    const ly = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      lx[k] = inp.xs[inp.nodes[k]!]!;
      ly[k] = inp.ys[inp.nodes[k]!]!;
    }
    const dissect = (list: number[]): void => {
      if (list.length <= 16) {
        for (const v of list) order[emitted++] = v;
        return;
      }
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const v of list) {
        x0 = Math.min(x0, lx[v]!);
        x1 = Math.max(x1, lx[v]!);
        y0 = Math.min(y0, ly[v]!);
        y1 = Math.max(y1, ly[v]!);
      }
      const key = x1 - x0 >= y1 - y0 ? lx : ly;
      list.sort((u, v) => key[u]! - key[v]! || u - v);
      const half = list.length >> 1;
      const A = list.slice(0, half);
      for (const v of A) side[v] = 1;
      const B: number[] = [];
      const S: number[] = [];
      for (let j = half; j < list.length; j++) {
        const v = list[j]!;
        let touches = false;
        for (let s = aStart[v]!; s < aStart[v + 1]!; s++) {
          if (side[aNode[s]!] === 1) {
            touches = true;
            break;
          }
        }
        (touches ? S : B).push(v);
      }
      for (const v of A) side[v] = 0;
      dissect(A);
      dissect(B);
      for (const v of S) order[emitted++] = v;
    };
    dissect(Array.from({ length: n }, (_, k) => k));

    this.perm = new Int32Array(n);
    this.pinv = new Int32Array(N).fill(-1);
    const localNew = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      const local = order[k]!;
      localNew[local] = k;
      this.perm[k] = inp.nodes[local]!;
      this.pinv[inp.nodes[local]!] = k;
    }

    // Upper triangle of P A P^T by column: entries (i < k) with their edge ids.
    const cnt = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) {
      const local = order[k]!;
      for (let s = aStart[local]!; s < aStart[local + 1]!; s++) if (localNew[aNode[s]!]! < k) cnt[k + 1]!++;
    }
    for (let k = 0; k < n; k++) cnt[k + 1] = cnt[k + 1]! + cnt[k]!;
    this.colStart = cnt;
    this.colRow = new Int32Array(cnt[n]!);
    this.colEdge = new Int32Array(cnt[n]!);
    for (let k = 0; k < n; k++) {
      const local = order[k]!;
      let p = cnt[k]!;
      for (let s = aStart[local]!; s < aStart[local + 1]!; s++) {
        const i = localNew[aNode[s]!]!;
        if (i < k) {
          this.colRow[p] = i;
          this.colEdge[p] = aEdge[s]!;
          p++;
        }
      }
    }

    // Symbolic: elimination tree and column counts.
    this.parent = new Int32Array(n);
    this.lnz = new Int32Array(n);
    this.flag = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      this.parent[k] = -1;
      this.flag[k] = k;
      this.lnz[k] = 0;
      for (let p = cnt[k]!; p < cnt[k + 1]!; p++) {
        let i = this.colRow[p]!;
        for (; this.flag[i] !== k; i = this.parent[i]!) {
          if (this.parent[i] === -1) this.parent[i] = k;
          this.lnz[i]!++;
          this.flag[i] = k;
        }
      }
    }
    this.lp = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) this.lp[k + 1] = this.lp[k]! + this.lnz[k]!;
    this.fill = this.lp[n]!;
    this.li = new Int32Array(this.fill);
    this.lx = new Float64Array(this.fill);
    this.dv = new Float64Array(n);
    this.y = new Float64Array(n);
    this.pattern = new Int32Array(n);
    this.fx = new Uint8Array(n);
    this.dg = new Float64Array(n);
  }

  /**
   * Loads the matrix values. `w[e]` is the conductance of edge e (0 drops it), `diag[v]` the matrix
   * diagonal by original node id, and fixed[v] = 1 makes node v an identity row (a ground, or a node
   * out of the solve): its off-diagonal entries are dropped. The arrays are read, not copied, by
   * `factor` and `multiply`, so load again after changing them.
   */
  setValues(w: ArrayLike<number>, diag: ArrayLike<number>, fixed: ArrayLike<number>): void {
    const { perm, fx, dg } = this;
    for (let k = 0; k < this.size; k++) {
      const v = perm[k]!;
      const f = fixed[v] === 1;
      fx[k] = f ? 1 : 0;
      dg[k] = f ? 1 : diag[v]!;
    }
    this.w = w;
  }

  /** y = A x for the loaded values (new indices). */
  multiply(x: Float64Array, y: Float64Array): void {
    const n = this.size;
    const { colStart, colRow, colEdge, fx, dg } = this;
    const w = this.w;
    for (let k = 0; k < n; k++) y[k] = dg[k]! * x[k]!;
    for (let k = 0; k < n; k++) {
      if (fx[k]) continue;
      const xk = x[k]!;
      let yk = y[k]!;
      for (let p = colStart[k]!; p < colStart[k + 1]!; p++) {
        const i = colRow[p]!;
        if (fx[i]) continue;
        const wv = w[colEdge[p]!]!;
        yk -= wv * x[i]!;
        y[i]! -= wv * xk;
      }
      y[k] = yk;
    }
  }

  /** Numeric factorization of the loaded values. */
  factor(): void {
    const n = this.size;
    const { colStart, colRow, colEdge, parent, lp, lnz, li, lx, dv, y, pattern, flag, perm, fx, dg } = this;
    const w = this.w;
    for (let k = 0; k < n; k++) lnz[k] = 0;
    for (let k = 0; k < n; k++) {
      if (fx[k] === 1) {
        // Identity row: row k of L is empty and the pivot is 1.
        dv[k] = 1;
        continue;
      }
      y[k] = dg[k]!;
      let top = n;
      flag[k] = k;
      for (let p = colStart[k]!; p < colStart[k + 1]!; p++) {
        let i = colRow[p]!;
        if (fx[i] === 0) y[i]! -= w[colEdge[p]!]!;
        let len = 0;
        for (; flag[i] !== k; i = parent[i]!) {
          pattern[len++] = i;
          flag[i] = k;
        }
        while (len > 0) pattern[--top] = pattern[--len]!;
      }
      let dk = y[k]!;
      y[k] = 0;
      for (; top < n; top++) {
        const i = pattern[top]!;
        const yi = y[i]!;
        if (yi === 0) continue; // structural zero (dropped edge or identity row): nothing to store
        y[i] = 0;
        const p2 = lp[i]! + lnz[i]!;
        for (let p = lp[i]!; p < p2; p++) y[li[p]!]! -= lx[p]! * yi;
        const lki = yi / dv[i]!;
        dk -= lki * yi;
        li[p2] = k;
        lx[p2] = lki;
        lnz[i]!++;
      }
      if (!(dk > 0)) throw new Error(`LDL: non-positive pivot at ${k} (node ${perm[k]}); a component lacks a ground.`);
      dv[k] = dk;
    }
  }

  /** Solves A x = b in place; `b` and the result are indexed by new index (use perm / pinv). */
  solveInPlace(x: Float64Array): void {
    const n = this.size;
    const { lp, li, lx, dv } = this;
    const { lnz } = this;
    for (let j = 0; j < n; j++) {
      const xj = x[j]!;
      if (xj !== 0) for (let p = lp[j]!, pe = p + lnz[j]!; p < pe; p++) x[li[p]!]! -= lx[p]! * xj;
    }
    for (let j = 0; j < n; j++) x[j]! /= dv[j]!;
    for (let j = n - 1; j >= 0; j--) {
      let xj = x[j]!;
      for (let p = lp[j]!, pe = p + lnz[j]!; p < pe; p++) xj -= lx[p]! * x[li[p]!]!;
      x[j] = xj;
    }
  }
}
