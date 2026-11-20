// Builds src/data/maze-nakagaki2000.json: the Level 2 maze after Nakagaki, Yamada and Toth 2000
// (Nature 407:470), Fig. 1. Run: npx tsx tools/data/build-maze.ts
//
// The paper gives no drawing, only photographs, so the layout is a schematic reconstruction of
// Fig. 1a and 1c (approximate): start on the left edge, end on the bottom edge, two choices in
// series (alpha1 outer loop vs alpha2 inner shortcut, then beta1 inner corridor that jogs round a
// foot vs beta2 outer corridor), and the dead ends the photos show (a comb in the middle, pockets
// at the bottom left and bottom middle, a closed-top pocket between the betas).
//
// Each route is the taut line a tube would take: the shortest path that keeps at least
// CLEAR mm of agar between the tube centreline and the plastic (paper Fig. 1a draws the routes
// the same way). Four wall parameters are tuned by bisection so the four taut lengths are exactly
// the paper's 41, 33, 44 and 45 mm; the design is then scaled uniformly into the 90 mm dish, so
// every ratio is exact. Everything outside the maze frame except the two food blocks is plastic
// (barrier), as in the experiment.
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Pt, dist, minEnclosingCircle, polylineLength, polylineSegDist, round, segSegDist } from './geo.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = resolve(ROOT, 'src', 'data', 'maze-nakagaki2000.json');

// Dish: field units 0..1, dish circle centre 0.5, radius 0.47 (makeLaneLayout default radiusFrac).
const DISH_MM = 90;
const DISH_RADIUS_UNITS = 0.47;
const MM_PER_UNIT = DISH_MM / (2 * DISH_RADIUS_UNITS);
const FILL = 0.94; // the farthest maze or block point sits at this fraction of the dish radius

// ---- design (paper mm, x right, y down) ----
const WALL_R = 0.75; // half thickness of the plastic film strips
const CLEAR = 1.0; // agar between the tube centreline and the plastic edge
const R = WALL_R + CLEAR; // centreline to wall centreline
const W = 38; // frame centre lines at x = 0 and x = W
const H = 40; // and y = 0 and y = H
const J: Pt = [22.5, 5.5]; // the doorway every route passes: the alphas end here and the betas begin
const EY = 37; // end point height, by the gap to the end block

const PAPER = { alpha1: 41, alpha2: 33, beta1: 44, beta2: 45 } as const;
type RouteId = keyof typeof PAPER;
const ROUTES: RouteId[] = ['alpha1', 'alpha2', 'beta1', 'beta2'];

interface Params {
  sy: number; // start point height (alpha1 length)
  g1y: number; // bottom end of Gamma 1's upright, which alpha2 bends round (alpha2 length)
  fx: number; // left end of the beta separator's foot (beta1 length)
  ex: number; // x of the end point E and the end gap (beta2 length)
}

interface Wall { id: string; a: Pt; b: Pt }

function buildWalls(p: Params): Wall[] {
  const S: Pt = [2.75, p.sy];
  const E = endOf(p);
  const w = (id: string, x0: number, y0: number, x1: number, y1: number): Wall => ({ id, a: [x0, y0], b: [x1, y1] });
  return [
    // frame, with a gap on the left at S and a gap on the bottom at E
    w('frame-top', 0, 0, W, 0),
    w('frame-right', W, 0, W, H),
    w('frame-left-upper', 0, 0, 0, S[1] - 3),
    w('frame-left-lower', 0, S[1] + 3, 0, H),
    w('frame-bottom-left', 0, H, E[0] - 3, H),
    w('frame-bottom-right', E[0] + 3, H, W, H),
    // Gamma 1: separates alpha1 (outside) from alpha2 (inside)
    w('g1-vertical', 5.5, 5.5, 5.5, p.g1y),
    w('g1-top', 5.5, 5.5, 17, 5.5),
    // Gamma 2: the long left spine, the bar under alpha2 and the left wall of beta1
    w('g2-spine', G2X, G2Y, G2X, H),
    w('g2-top', G2X, G2Y, 22.5, G2Y),
    // the partition between the alpha and beta halves, with one doorway at J
    w('door-upper', J[0], 0, J[0], J[1] - 2),
    w('door-lower', J[0], J[1] + 2, J[0], 19),
    // comb dead ends inside Gamma 2
    w('comb-1', 22.5, 15, 15, 15),
    w('comb-2', G2X, 19.5, 18, 19.5),
    w('comb-3', 14, 32, 14, 26.5),
    // beta separator with its foot (beta1 jogs round the foot's end)
    w('beta-separator', 28.5, 5.5, 28.5, 26.5),
    w('beta-foot', p.fx, 26.5, 28.5, 26.5),
    // closed-top pocket between the betas (a dead end opening into the end plaza)
    w('pocket-top', 28.5, 5.5, 32.5, 5.5),
    w('pocket-wall', 32.5, 5.5, 32.5, 22),
    // bottom bar with a stem (two dead-end bays off the end plaza)
    w('bottom-bar', G2X, 32, 26, 32),
    w('bottom-stem', 17, 32, 17, 36.5),
    // pocket below the start, with teeth
    w('left-pocket-wall', 5.5, S[1] + 4, 5.5, H),
    w('left-tooth-1', G2X, S[1] + 8, 8, S[1] + 8),
    w('left-tooth-2', 5.5, S[1] + 12, 8.5, S[1] + 12),
  ];
}

// Virtual walls that close the other branch, so each route is the shortest path through its own corridor.
const G2X = 10.5; // Gamma 2's spine
const G2Y = 10; // Gamma 2's top bar
const blockers = (p: Params): Record<RouteId, Wall[]> => ({
  alpha1: [{ id: 'block-alpha2', a: [5.5, p.g1y], b: [G2X, p.g1y] }],
  alpha2: [{ id: 'block-alpha1', a: [0, 9], b: [5.5, 9] }],
  beta1: [{ id: 'block-beta2', a: [26, 0], b: [26, 5.5] }],
  beta2: [{ id: 'block-beta1', a: [22.5, 14], b: [28.5, 14] }],
});

function clearOf(p: Pt, q: Pt, walls: readonly Wall[], r: number): boolean {
  for (const w of walls) if (segSegDist(p, q, w.a, w.b) < r) return false;
  return true;
}

/** Shortest path from a to b keeping centreline-to-wall distance >= R (visibility graph on octagons round wall ends). */
function shortest(a: Pt, b: Pt, walls: readonly Wall[]): Pt[] {
  const K = 16;
  const rr = R / Math.cos(Math.PI / K) + 1e-6; // polygon circumscribing the clearance circle
  const ends = new Map<string, Pt>();
  for (const w of walls) for (const e of [w.a, w.b]) ends.set(`${e[0]},${e[1]}`, e);
  const nodes: Pt[] = [a, b];
  for (const e of ends.values()) {
    for (let k = 0; k < K; k++) {
      const t = (2 * Math.PI * (k + 0.5)) / K;
      const q: Pt = [e[0] + rr * Math.cos(t), e[1] + rr * Math.sin(t)];
      if (q[0] < 0 || q[0] > W || q[1] < 0 || q[1] > H) continue;
      if (walls.every((w) => segSegDist(q, q, w.a, w.b) >= R - 1e-9)) nodes.push(q);
    }
  }
  const n = nodes.length;
  const d = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  d[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || d[i]! < d[u]!)) u = i;
    if (u < 0 || d[u] === Infinity) break;
    if (u === 1) break;
    done[u] = 1;
    for (let v = 0; v < n; v++) {
      if (done[v]) continue;
      const nd = d[u]! + dist(nodes[u]!, nodes[v]!);
      if (nd >= d[v]!) continue;
      if (!clearOf(nodes[u]!, nodes[v]!, walls, R - 1e-9)) continue;
      d[v] = nd;
      prev[v] = u;
    }
  }
  if (d[1] === Infinity) throw new Error('no path');
  const path: Pt[] = [];
  for (let i = 1; i >= 0; i = prev[i]!) path.push(nodes[i]!);
  return path.reverse();
}

function startOf(p: Params): Pt {
  return [2.75, p.sy];
}

function endOf(p: Params): Pt {
  return [p.ex, EY];
}

function route(id: RouteId, p: Params): Pt[] {
  const walls = [...buildWalls(p), ...blockers(p)[id]];
  return id.startsWith('alpha') ? shortest(startOf(p), J, walls) : shortest(J, endOf(p), walls);
}

function bisect(f: (x: number) => number, lo: number, hi: number, label: string): number {
  let flo = f(lo);
  const fhi = f(hi);
  if (Math.sign(flo) === Math.sign(fhi)) throw new Error(`${label}: not bracketed (${flo}, ${fhi})`);
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; } else hi = mid;
    if (hi - lo < 1e-9) break;
  }
  return (lo + hi) / 2;
}

// Tune: alpha1 depends only on sy, alpha2 on sy and g1y, beta1 on fx and ex, beta2 on ex.
const p: Params = { sy: 24, g1y: 13, fx: 22, ex: 32 };
// A few Gauss-Seidel sweeps settle the small cross-couplings.
for (let sweep = 0; sweep < 4; sweep++) {
  p.sy = bisect((v) => polylineLength(route('alpha1', { ...p, sy: v })) - PAPER.alpha1, 18, 30, 'alpha1');
  p.g1y = bisect((v) => polylineLength(route('alpha2', { ...p, g1y: v })) - PAPER.alpha2, 10, 22, 'alpha2');
  p.fx = bisect((v) => polylineLength(route('beta1', { ...p, fx: v })) - PAPER.beta1, 18, 25.5, 'beta1');
  p.ex = bisect((v) => polylineLength(route('beta2', { ...p, ex: v })) - PAPER.beta2, 28, 34, 'beta2');
  const worst = Math.max(...ROUTES.map((id) => Math.abs(polylineLength(route(id, p)) - PAPER[id])));
  if (worst < 1e-6) break;
}

const walls = buildWalls(p);
const S = startOf(p);
const E = endOf(p);
const routes = {} as Record<RouteId, Pt[]>;
for (const id of ROUTES) {
  const path = route(id, p);
  const len = polylineLength(path);
  if (Math.abs(len - PAPER[id]) > 1e-4) throw new Error(`${id}: length ${len} != ${PAPER[id]}`);
  for (const w of walls) {
    const dd = polylineSegDist(path, w.a, w.b);
    if (dd < R - 1e-6) throw new Error(`${id} passes ${dd.toFixed(3)} mm from ${w.id}`);
  }
  routes[id] = path;
}
// The shortest start-to-end path with no blockers must be alpha2 then beta1 (about 77 mm).
const free = shortest(S, E, walls);
const freeLen = polylineLength(free);
const alphaUsed = polylineLength(shortest(S, J, walls));
if (Math.abs(alphaUsed - PAPER.alpha2) > 1e-3) throw new Error(`free S to J is ${alphaUsed}, expected alpha2`);
const betaUsed = polylineLength(shortest(J, E, walls));
if (Math.abs(betaUsed - PAPER.beta1) > 1e-3) throw new Error(`free J to E is ${betaUsed}, expected beta1`);
// Each whole start-to-end route, taut through the doorway, should match the sum of its two parts.
const combos: [RouteId, RouteId][] = [['alpha2', 'beta1'], ['alpha2', 'beta2'], ['alpha1', 'beta1'], ['alpha1', 'beta2']];
const tautTotals: Record<string, number> = {};
for (const [al, be] of combos) {
  const len = polylineLength(shortest(S, E, [...walls, ...blockers(p)[al], ...blockers(p)[be]]));
  const sum = PAPER[al] + PAPER[be];
  if (Math.abs(len - sum) / sum > 0.01) throw new Error(`${al}+${be}: taut ${len} vs ${sum}`);
  tautTotals[`${al}+${be}`] = len;
}

// Food blocks: 0.5 x 1 x 2 cm agar blocks (footprint 1 x 2 cm), outside the frame at the gaps.
type Rect = [number, number, number, number];
const blocks: { id: string; rect: Rect }[] = [
  { id: 'start', rect: [-0.75 - 10, S[1] - 10, -0.75, S[1] + 10] },
  { id: 'end', rect: [E[0] - 10, H + 0.75, E[0] + 10, H + 0.75 + 10] },
];
const leadIn: Pt[] = [[-0.75, S[1]], S];
const leadOut: Pt[] = [E, [E[0], H + 0.75]];

// ---- fit into the dish ----
const pts: Pt[] = [];
for (const w of walls) pts.push(w.a, w.b);
for (const b of blocks) pts.push([b.rect[0], b.rect[1]], [b.rect[2], b.rect[1]], [b.rect[2], b.rect[3]], [b.rect[0], b.rect[3]]);
const mec = minEnclosingCircle(pts);
const [cx, cy] = mec.c;
const rMax = mec.r + WALL_R;
const dishRadiusMm = DISH_MM / 2;
const scale = (FILL * dishRadiusMm) / rMax; // dish mm per paper mm
const toDish = (q: Pt): [number, number] => [round(0.5 + ((q[0] - cx) * scale) / MM_PER_UNIT, 6), round(0.5 + ((q[1] - cy) * scale) / MM_PER_UNIT, 6)];
const toDishLen = (mmv: number): number => round((mmv * scale) / MM_PER_UNIT, 6);
const mm = (paperMm: number): number => round(paperMm * scale, 4);

// Plastic outside the frame: the complement of (interior, blocks, gap strips) inside the dish box,
// as rectangles from a breakpoint grid, merged along rows.
const open: Rect[] = [
  [0, 0, W, H],
  [blocks[0]!.rect[0], blocks[0]!.rect[1], 0, blocks[0]!.rect[3]],
  [blocks[1]!.rect[0], H, blocks[1]!.rect[2], blocks[1]!.rect[3]],
];
const half = (dishRadiusMm / scale) * 1.02;
const box: Rect = [cx - half, cy - half, cx + half, cy + half];
const xs = [...new Set([box[0], box[2], ...open.flatMap((r) => [r[0], r[2]])])].filter((v) => v >= box[0] && v <= box[2]).sort((u, v) => u - v);
const ys = [...new Set([box[1], box[3], ...open.flatMap((r) => [r[1], r[3]])])].filter((v) => v >= box[1] && v <= box[3]).sort((u, v) => u - v);
const plastic: Rect[] = [];
for (let j = 0; j + 1 < ys.length; j++) {
  let runStart = -1;
  for (let i = 0; i + 1 <= xs.length; i++) {
    const inBand = i + 1 < xs.length;
    const mx = inBand ? (xs[i]! + xs[i + 1]!) / 2 : 0;
    const my = (ys[j]! + ys[j + 1]!) / 2;
    const covered = inBand && !open.some((r) => mx > r[0] && mx < r[2] && my > r[1] && my < r[3]);
    if (covered && runStart < 0) runStart = i;
    if (!covered && runStart >= 0) {
      plastic.push([xs[runStart]!, ys[j]!, xs[i]!, ys[j + 1]!]);
      runStart = -1;
    }
  }
}
const rectPoly = (r: Rect): [number, number][] => [toDish([r[0], r[1]]), toDish([r[2], r[1]]), toDish([r[2], r[3]]), toDish([r[0], r[3]])];

const wr = toDishLen(WALL_R);
const wallOut = walls.map((w) => ({ id: w.id, capsule: [...toDish(w.a), ...toDish(w.b), wr] as number[] }));
const routeOut = Object.fromEntries(
  ROUTES.map((id) => [id, { path: routes[id].map(toDish), lengthMm: mm(polylineLength(routes[id])), paperMm: PAPER[id] }]),
);
const blockOut = blocks.map((b) => {
  const [x0, y0] = toDish([b.rect[0], b.rect[1]]);
  const [x1, y1] = toDish([b.rect[2], b.rect[3]]);
  return {
    id: b.id,
    rect: [x0, y0, x1, y1],
    polygon: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
    center: [round((x0 + x1) / 2, 6), round((y0 + y1) / 2, 6)],
    paperSizeCm: [0.5, 1, 2],
  };
});
const leadInMm = polylineLength(leadIn);
const leadOutMm = polylineLength(leadOut);

const out = {
  id: 'maze-nakagaki2000',
  title: 'The Maze (Nakagaki, Yamada and Toth 2000)',
  citation: 'Nakagaki T, Yamada H, Toth A. Maze-solving by an amoeboid organism. Nature 407:470 (2000).',
  approximate: true,
  notes: [
    'Schematic reconstruction of the maze photographed in Fig. 1a and 1c; wall positions are approximate. Built by tools/data/build-maze.ts.',
    'Each route is the taut tube line (shortest path keeping 1 mm of agar from the plastic at the paper scale), tuned to exactly 41, 33, 44 and 45 mm at the paper scale; the design is scaled uniformly, so every ratio is exact.',
    'Positions are dish units (0 to 1 across the field; the dish circle has centre 0.5, 0.5 and radius 0.47). Fields ending in Mm are dish millimetres. paint holds barrier painters: plastic outside the frame, then the walls.',
    'Food blocks: agar with 0.1 mg per g ground oat flakes, 0.5 x 1 x 2 cm (footprint 1 x 2 cm at the paper scale, scaled with the maze).',
    'Optimal route alpha2 then beta1. D2 passes a tube within 1.05x of the optimal (DECISIONS D-016); compare alpha plus beta lengths, the short leads to the blocks are common to every route.',
  ],
  dishMm: DISH_MM,
  mmPerUnit: round(MM_PER_UNIT, 6),
  scale: round(scale, 6),
  wallRadius: wr,
  clearanceMm: mm(CLEAR),
  start: toDish(S),
  junction: toDish(J),
  end: toDish(E),
  foodNodes: [blockOut[0]!.center, blockOut[1]!.center],
  foodBlocks: blockOut,
  walls: wallOut,
  plastic: plastic.map(rectPoly),
  paint: [
    ...plastic.map((r) => ({ channel: 'barrier', shape: { polygon: rectPoly(r) }, value: 1, mode: 'max' })),
    ...wallOut.map((w) => ({ channel: 'barrier', shape: { capsule: w.capsule }, value: 1, mode: 'max' })),
  ],
  routes: routeOut,
  leads: {
    in: { path: leadIn.map(toDish), lengthMm: mm(leadInMm) },
    out: { path: leadOut.map(toDish), lengthMm: mm(leadOutMm) },
  },
  optimal: {
    route: ['alpha2', 'beta1'],
    lengthMm: mm(PAPER.alpha2 + PAPER.beta1),
    paperMm: PAPER.alpha2 + PAPER.beta1,
    blockToBlockMm: mm(PAPER.alpha2 + PAPER.beta1 + leadInMm + leadOutMm),
    tautStartToEndMm: mm(freeLen),
  },
  tautTotalsMm: Object.fromEntries(Object.entries(tautTotals).map(([k, v]) => [k, mm(v)])),
  totals: {
    'alpha2+beta1': mm(PAPER.alpha2 + PAPER.beta1),
    'alpha2+beta2': mm(PAPER.alpha2 + PAPER.beta2),
    'alpha1+beta1': mm(PAPER.alpha1 + PAPER.beta1),
    'alpha1+beta2': mm(PAPER.alpha1 + PAPER.beta2),
  },
};

writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(`wrote ${OUT}`);
console.log(`params ${JSON.stringify(Object.fromEntries(Object.entries(p).map(([k, v]) => [k, round(v, 4)])))}`);
console.log(`scale ${scale.toFixed(4)} dish mm per paper mm; maze ${(W * scale).toFixed(1)} x ${(H * scale).toFixed(1)} mm in the ${DISH_MM} mm dish`);
for (const id of ROUTES) console.log(`${id}: ${routeOut[id]!.lengthMm} mm (paper ${PAPER[id]})`);
console.log(`free taut S to E ${freeLen.toFixed(3)} paper mm (alpha2 + beta1 = 77); plastic rects ${plastic.length}`);
