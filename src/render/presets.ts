// Dish setups for the look build and the qa:shots list. Positions in dish units (0..1).
import type { FieldPainter } from '../core/fields/ops.ts';

export interface Preset {
  capacity?: number;
  humidity?: number;
  spf?: number;
  warm?: number;
  params?: Record<string, number>;
  inoculum: { x: number; y: number; radius: number; agents: number }[];
  food: { x: number; y: number; r: number; P: number; C: number }[];
  paint?: FieldPainter[];
}

const oat = (x: number, y: number, r = 0.012, amt = 90) => ({ x, y, r, P: (amt * 2) / 3, C: amt / 3 });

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
} satisfies Record<string, Preset>;
