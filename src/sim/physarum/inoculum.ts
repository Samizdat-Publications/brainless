// Irregular inoculum (M8 T1, O1 and O3). A real inoculum is a torn scrap of plasmodium or sclerotium:
// a lumpy blob of a few lobes with a ragged margin and a crumb or two beside it, never a stamped disc.
// Pure (no GPU): the shape, the agent positions inside it, and a colonization stamp.
//
// The stamp matters as much as the outline. The vein guide (guideFromFlow in kernels.ts) drains flow
// back along arrival times; when every inoculum cell arrives at the same step, its boundary cells are
// all roots and collect every trunk, so the inoculum draws as a hollow ring with radial spokes. Stamping
// arrival times that grow from each lobe's core to its margin (1 at a core, up to STAMP_MAX at the edge,
// all below guideHubSteps) makes the inside a drainage basin: trunks run on into the lobe cores and the
// inoculum reads as a filled, knotted blob.

/** Latest arrival step stamped at an inoculum margin (keep below guideHubSteps, 8). */
export const STAMP_MAX = 7;

export interface Lobe { x: number; y: number; r: number; amp: number[]; phase: number[] }
export interface InoculumShape { lobes: Lobe[]; /** Bounding radius around (cx, cy), cells. */ reach: number; cx: number; cy: number }

type Rnd = () => number;

/** Harmonics 2..5 of the margin, amplitude falling with order: a lumpy, ragged outline. */
function harmonics(rnd: Rnd, rough: number): { amp: number[]; phase: number[] } {
  const amp: number[] = []; const phase: number[] = [];
  for (let k = 2; k <= 6; k++) { amp.push((rough * (0.5 + rnd())) / k); phase.push(rnd() * Math.PI * 2); }
  return { amp, phase };
}

/**
 * A scrap of plasmodium centred near (cx, cy) with nominal radius R (cells): one main lobe set off
 * centre, two to four smaller lobes overlapping it, each with its own ragged margin. Its area is close
 * to the disc of radius R, so agent densities match the old disc.
 */
export function makeShape(cx: number, cy: number, R: number, rnd: Rnd): InoculumShape {
  const lobes: Lobe[] = [];
  const off = rnd() * Math.PI * 2;
  lobes.push({ x: cx + Math.cos(off) * R * 0.15, y: cy + Math.sin(off) * R * 0.15, r: R * (0.72 + 0.12 * rnd()), ...harmonics(rnd, 0.55) });
  const n = 2 + Math.floor(rnd() * 3);
  for (let i = 0; i < n; i++) {
    const a = off + Math.PI * (0.55 + 0.9 * rnd()) + (i * Math.PI * 2) / n;
    const d = R * (0.45 + 0.35 * rnd());
    lobes.push({ x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d, r: R * (0.3 + 0.25 * rnd()), ...harmonics(rnd, 0.7) });
  }
  let reach = 0;
  for (const l of lobes) reach = Math.max(reach, Math.hypot(l.x - cx, l.y - cy) + l.r * 1.6);
  return { lobes, reach, cx, cy };
}

/** Depth inside the shape at (x, y): 1 at a lobe core, 0 on the margin, negative outside. */
export function depthAt(s: InoculumShape, x: number, y: number): number {
  let best = -Infinity;
  for (const l of s.lobes) {
    const dx = x - l.x; const dy = y - l.y;
    const th = Math.atan2(dy, dx);
    let f = 1;
    for (let k = 0; k < l.amp.length; k++) f += l.amp[k]! * Math.cos((k + 2) * th + l.phase[k]!);
    const rr = l.r * Math.max(0.35, f);
    best = Math.max(best, 1 - Math.hypot(dx, dy) / rr);
  }
  return best;
}

/** n agent positions inside the shape (rejection sampling in its bounding disc), thinning toward the margin. */
export function samplePoints(s: InoculumShape, n: number, rnd: Rnd): [number, number][] {
  const out: [number, number][] = [];
  let guard = 0;
  while (out.length < n && guard++ < n * 200) {
    const r = s.reach * Math.sqrt(rnd()); const a = rnd() * Math.PI * 2;
    const x = s.cx + r * Math.cos(a); const y = s.cy + r * Math.sin(a);
    const d = depthAt(s, x, y);
    // A ragged margin: density falls off over the outer third, so the edge frays instead of ending in a line.
    if (d > 0 && rnd() < Math.min(1, 0.35 + d * 2)) out.push([x, y]);
  }
  return out;
}

/**
 * Writes arrival-time stamps for the shape into a colonized field (w x w, cells): 1 at a lobe core
 * rising to STAMP_MAX at the margin; keeps any earlier stamp already there.
 */
export function stampColonized(s: InoculumShape, field: Float32Array, w: number): void {
  const x0 = Math.max(0, Math.floor(s.cx - s.reach)); const x1 = Math.min(w - 1, Math.ceil(s.cx + s.reach));
  const y0 = Math.max(0, Math.floor(s.cy - s.reach)); const y1 = Math.min(w - 1, Math.ceil(s.cy + s.reach));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = depthAt(s, x + 0.5, y + 0.5);
      if (d <= 0) continue;
      const t = 1 + Math.round((STAMP_MAX - 1) * (1 - Math.min(1, d)));
      const i = y * w + x;
      const old = field[i]!;
      field[i] = old > 0 ? Math.min(old, t) : t;
    }
  }
}
