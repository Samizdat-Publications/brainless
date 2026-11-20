// Small geometry helpers for the offline data builders in tools/data. Pure functions, no I/O.

export type Pt = [number, number];

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function polylineLength(p: readonly Pt[]): number {
  let s = 0;
  for (let i = 1; i < p.length; i++) s += dist(p[i - 1]!, p[i]!);
  return s;
}

/** Distance from point p to segment ab. */
export function pointSegDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function orient(a: Pt, b: Pt, c: Pt): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** True when segments ab and cd properly intersect or touch. */
export function segsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
  return pointSegDist(c, a, b) === 0 || pointSegDist(d, a, b) === 0 || pointSegDist(a, c, d) === 0 || pointSegDist(b, c, d) === 0;
}

/** Minimum distance between segments ab and cd. */
export function segSegDist(a: Pt, b: Pt, c: Pt, d: Pt): number {
  if (segsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
}

/** Minimum distance from a polyline to a segment. */
export function polylineSegDist(p: readonly Pt[], a: Pt, b: Pt): number {
  let m = Infinity;
  for (let i = 1; i < p.length; i++) m = Math.min(m, segSegDist(p[i - 1]!, p[i]!, a, b));
  return m;
}

/** Douglas-Peucker simplification of an open polyline (endpoints kept). */
export function simplify(p: readonly Pt[], tol: number): Pt[] {
  if (p.length <= 2) return p.slice();
  const keep = new Uint8Array(p.length);
  keep[0] = 1;
  keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop()!;
    let md = -1;
    let mi = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const d = pointSegDist(p[i]!, p[i0]!, p[i1]!);
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol && mi > 0) {
      keep[mi] = 1;
      stack.push([i0, mi], [mi, i1]);
    }
  }
  return p.filter((_, i) => keep[i] === 1);
}

/** Signed area (positive when counter-clockwise in a y-up frame). */
export function ringArea(r: readonly Pt[]): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j]![0] * r[i]![1]) - (r[i]![0] * r[j]![1]);
  return s / 2;
}

/** Even-odd point in polygon. */
export function pointInRing(p: Pt, r: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const vi = r[i]!;
    const vj = r[j]!;
    if ((vi[1] > p[1]) !== (vj[1] > p[1]) && p[0] < ((vj[0] - vi[0]) * (p[1] - vi[1])) / (vj[1] - vi[1]) + vi[0]) inside = !inside;
  }
  return inside;
}

/** Sutherland-Hodgman clip of a (possibly concave) ring against an axis-aligned box. */
export function clipRingToBox(ring: readonly Pt[], x0: number, y0: number, x1: number, y1: number): Pt[] {
  type Edge = { inside: (p: Pt) => boolean; cut: (a: Pt, b: Pt) => Pt };
  const edges: Edge[] = [
    { inside: (p) => p[0] >= x0, cut: (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[0] <= x1, cut: (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])] },
    { inside: (p) => p[1] >= y0, cut: (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0] },
    { inside: (p) => p[1] <= y1, cut: (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1] },
  ];
  let out: Pt[] = ring.slice();
  for (const e of edges) {
    if (out.length === 0) break;
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const cur = inp[i]!;
      const prev = inp[(i + inp.length - 1) % inp.length]!;
      const ci = e.inside(cur);
      const pi = e.inside(prev);
      if (ci) {
        if (!pi) out.push(e.cut(prev, cur));
        out.push(cur);
      } else if (pi) {
        out.push(e.cut(prev, cur));
      }
    }
  }
  return out;
}

/** Simplify a closed ring with Douglas-Peucker (split at the two farthest-apart vertices). */
export function simplifyRing(r: readonly Pt[], tol: number): Pt[] {
  if (r.length <= 4) return r.slice();
  let far = 0;
  let fd = -1;
  for (let i = 1; i < r.length; i++) {
    const d = dist(r[0]!, r[i]!);
    if (d > fd) { fd = d; far = i; }
  }
  const a = simplify(r.slice(0, far + 1), tol);
  const b = simplify([...r.slice(far), r[0]!], tol);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/** Remove consecutive duplicate vertices (and a closing duplicate). */
export function dedupeRing(r: readonly Pt[], eps = 1e-9): Pt[] {
  const out: Pt[] = [];
  for (const p of r) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > eps || Math.abs(q[1] - p[1]) > eps) out.push(p);
  }
  while (out.length > 1 && dist(out[0]!, out[out.length - 1]!) <= eps) out.pop();
  return out;
}

/** Smallest circle containing every point (brute force over pairs and triples; fine for a few hundred points). */
export function minEnclosingCircle(pts: readonly Pt[]): { c: Pt; r: number } {
  const eps = 1e-9;
  const covers = (c: Pt, r: number): boolean => pts.every((p) => dist(p, c) <= r + eps);
  let best: { c: Pt; r: number } = { c: pts[0] ?? [0, 0], r: Infinity };
  const consider = (c: Pt, r: number): void => {
    if (r < best.r && covers(c, r)) best = { c, r };
  };
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i]!;
      const b = pts[j]!;
      consider([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist(a, b) / 2);
      for (let k = j + 1; k < pts.length; k++) {
        const c = pts[k]!;
        const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
        if (Math.abs(d) < eps) continue;
        const a2 = a[0] * a[0] + a[1] * a[1];
        const b2 = b[0] * b[0] + b[1] * b[1];
        const c2 = c[0] * c[0] + c[1] * c[1];
        const ux = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
        const uy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
        consider([ux, uy], dist([ux, uy], a));
      }
    }
  }
  return best;
}

export function round(v: number, digits = 5): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}

/** Smallest enclosing circle by Welzl's algorithm (iterative, expected linear time; any size). */
export function welzlCircle(input: readonly Pt[]): { c: Pt; r: number } {
  const pts = input.slice();
  // deterministic shuffle (LCG) so builds are reproducible
  let s = 12345;
  for (let i = pts.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [pts[i], pts[j]] = [pts[j]!, pts[i]!];
  }
  const eps = 1e-9;
  const inC = (c: { c: Pt; r: number }, p: Pt): boolean => dist(c.c, p) <= c.r + eps;
  const two = (a: Pt, b: Pt): { c: Pt; r: number } => ({ c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], r: dist(a, b) / 2 });
  const three = (a: Pt, b: Pt, c: Pt): { c: Pt; r: number } => {
    const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-12) {
      const cands = [two(a, b), two(a, c), two(b, c)];
      return cands.reduce((m, x) => (x.r > m.r ? x : m));
    }
    const a2 = a[0] * a[0] + a[1] * a[1];
    const b2 = b[0] * b[0] + b[1] * b[1];
    const c2 = c[0] * c[0] + c[1] * c[1];
    const ux = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
    const uy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
    return { c: [ux, uy], r: dist([ux, uy], a) };
  };
  if (pts.length === 0) return { c: [0, 0], r: 0 };
  let c = { c: pts[0]!, r: 0 };
  for (let i = 1; i < pts.length; i++) {
    if (inC(c, pts[i]!)) continue;
    c = { c: pts[i]!, r: 0 };
    for (let j = 0; j < i; j++) {
      if (inC(c, pts[j]!)) continue;
      c = two(pts[i]!, pts[j]!);
      for (let k = 0; k < j; k++) if (!inC(c, pts[k]!)) c = three(pts[i]!, pts[j]!, pts[k]!);
    }
  }
  return c;
}
