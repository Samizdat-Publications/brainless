// Dish setups for the look build and the qa:shots list. Positions in dish units (0..1).
// The maze and tokyo presets are VISUAL setups for the look build and shots (S4, S5); the real
// harness scenarios and solver feedback live in src/sim/**.
import type { FieldPainter } from '../core/fields/ops.ts';
import { MAZE, type Vec2 } from '../data/maze.ts';
import { TOKYO, tokyoMaskPainters } from '../data/tokyo.ts';

export type LevelId = 'maze' | 'tokyo';

export interface Preset {
  capacity?: number;
  humidity?: number;
  spf?: number;
  warm?: number;
  params?: Record<string, number>;
  inoculum: { x: number; y: number; radius: number; agents: number }[];
  food: { x: number; y: number; r: number; P: number; C: number; hidden?: boolean }[];
  paint?: FieldPainter[];
  /** Level props and overlays the look build adds (maze walls, light mask, rail overlay, results panel). */
  level?: LevelId;
}

const oat = (x: number, y: number, r = 0.012, amt = 90) => ({ x, y, r, P: (amt * 2) / 3, C: amt / 3 });

/**
 * dishMm: the growth and cities presets are a 90 mm dish on a field of about 95.7 mm. A level with
 * a bigger arena (Tokyo: 170 mm) keeps real-world object sizes, so oats and inoculum shrink in
 * dish units by this factor. (The sim's own length scales are per cell; see the M3 report.)
 */
const REF_MM_PER_UNIT = 95.744681;
const mmScale = (mmPerUnit: number) => REF_MM_PER_UNIT / mmPerUnit;

/** Evenly spaced points along a polyline (dish units), endpoints included. */
function samplePath(path: readonly Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [path[0]!];
  let carry = 0;
  for (let i = 1; i < path.length; i++) {
    const [x0, y0] = path[i - 1]!; const [x1, y1] = path[i]!;
    const L = Math.hypot(x1 - x0, y1 - y0);
    let t = step - carry;
    while (t <= L) { out.push([x0 + ((x1 - x0) * t) / L, y0 + ((y1 - y0) * t) / L]); t += step; }
    carry = L - (t - step);
  }
  return out;
}

/** Maze (Nakagaki 2000): the plasmodium is cut into pieces spread through the corridors, then two agar food blocks. */
function mazePreset(): Preset {
  const paths = [MAZE.routes.alpha1.path, MAZE.routes.alpha2.path, MAZE.routes.beta1.path, MAZE.routes.beta2.path, MAZE.leads.in.path, MAZE.leads.out.path];
  const pts: Vec2[] = [];
  for (const p of paths) {
    for (const q of samplePath(p, 0.07)) if (!pts.some((o) => Math.hypot(o[0] - q[0], o[1] - q[1]) < 0.045)) pts.push(q);
  }
  // Each food block is a rectangle of oat agar: covered by circles of food along its long axis
  // (hidden from the oat renderer; the block is drawn as a slab by render/level.ts).
  const food: Preset['food'] = [];
  for (const b of MAZE.foodBlocks) {
    const [x0, y0, x1, y1] = b.rect;
    const w = x1 - x0; const h = y1 - y0;
    const r = Math.min(w, h) * 0.42;
    const n = Math.max(1, Math.round(Math.max(w, h) / (2 * r)));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = w >= h ? x0 + w * t : b.center[0];
      const y = w >= h ? b.center[1] : y0 + h * t;
      food.push({ x, y, r, P: 240, C: 120, hidden: true });
    }
  }
  return {
    warm: 0,
    level: 'maze',
    inoculum: pts.map(([x, y]) => ({ x, y, radius: 0.012, agents: 900 })),
    food,
    paint: MAZE.paint.map((p) => ({ ...p }) as FieldPainter),
  };
}

/** Tokyo (Tero 2010): 36 oats at the towns (Tokyo, the hub, bigger), sea and lakes lit, inoculum at Tokyo. */
function tokyoPreset(): Preset {
  const k = mmScale(TOKYO.mmPerUnit);
  const hub = TOKYO.nodes.find((n) => n.id === TOKYO.hub) ?? TOKYO.nodes[0]!;
  return {
    warm: 0,
    level: 'tokyo',
    inoculum: [{ x: hub.x, y: hub.y, radius: 0.035 * k, agents: 6000 }],
    food: TOKYO.nodes.map((n) => oat(n.x, n.y, (n.hub ? 0.014 : 0.0066) * k, n.hub ? 90 * TOKYO.hubWeight : 90)),
    paint: tokyoMaskPainters() as FieldPainter[],
  };
}

export const PRESETS = {
  /** Mid-growth: inoculum at the left, oats spread to the right, so a broad front advances. */
  growth: {
    warm: 0,
    inoculum: [{ x: 0.3, y: 0.52, radius: 0.035, agents: 6000 }],
    food: [oat(0.22, 0.4), oat(0.5, 0.3), oat(0.62, 0.6), oat(0.78, 0.42), oat(0.45, 0.75), oat(0.75, 0.75, 0.014)],
  },
  /** A network linking oats arranged like towns (light-box showcase, S3). */
  cities: {
    warm: 0,
    inoculum: [{ x: 0.5, y: 0.5, radius: 0.035, agents: 6000 }],
    food: [
      oat(0.5, 0.5, 0.016), oat(0.36, 0.42), oat(0.62, 0.38), oat(0.66, 0.6), oat(0.42, 0.66), oat(0.26, 0.55),
      oat(0.3, 0.3), oat(0.5, 0.22), oat(0.74, 0.28), oat(0.8, 0.5), oat(0.72, 0.76), oat(0.52, 0.8), oat(0.28, 0.74), oat(0.18, 0.42),
    ],
  },
  maze: mazePreset(),
  tokyo: tokyoPreset(),
} satisfies Record<string, Preset>;
