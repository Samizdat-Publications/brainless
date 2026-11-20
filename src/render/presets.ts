// Dish setups for the look build and the qa:shots list. Positions in dish units (0..1).
// The maze and tokyo presets run the harness scenarios qa/scenarios/d2-maze.json and d3-tokyo.json
// (same dish, events and consolidation, via src/sim/physarum/run.ts) for the look build and shots S4, S5.
import type { FieldPainter } from '../core/fields/ops.ts';
import D2_MAZE from '../../qa/scenarios/d2-maze.json';
import D3_TOKYO from '../../qa/scenarios/d3-tokyo.json';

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
  /** Harness scenario params (qa/scenarios/*.json `params`): when set, the dish is built from them and inoculum, food, paint, params and capacity are ignored. */
  scenario?: Record<string, unknown>;
  /** Food drawn by the level props, not as oats (the maze's agar blocks). */
  hideFood?: boolean;
  /** Live detector-style score for the results panel ('d3': Tokyo). */
  measure?: 'd3';
  /** Render-only scale on drawn oat radii (the sim keeps the scenario's food radius). Default 1. */
  oatScale?: number;
}

const oat = (x: number, y: number, r = 0.012, amt = 90) => ({ x, y, r, P: (amt * 2) / 3, C: amt / 3 });

/**
 * A level preset runs a harness scenario's dish exactly (src/sim/physarum/run.ts builds both): its
 * layout, inoculum, food timing, params, steps per sim hour and consolidation. The look only adds the
 * level props, overlays and the results panel.
 */
const scenarioPreset = (level: LevelId, cfg: { params: Record<string, unknown> }, spf: number, extra: Partial<Preset> = {}): Preset => ({
  warm: 0, level, spf, inoculum: [], food: [], scenario: cfg.params, ...extra,
});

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
  /** Nakagaki 2000 maze: qa/scenarios/d2-maze.json (fill 2000 steps, food blocks, 8 h of consolidation). */
  maze: scenarioPreset('maze', D2_MAZE, 4, { hideFood: true }),
  /** Tero 2010 Tokyo: qa/scenarios/d3-tokyo.json (spread, then consolidation; network read at 26 h). */
  // Oats drawn at 0.4x the solver's food radius: about real oat size on the 170 mm arena (the earlier
  // visual preset's size); the sim's 0.009 radius is a snap and feeding radius, not the flake.
  tokyo: scenarioPreset('tokyo', D3_TOKYO, 4, { measure: 'd3', oatScale: 0.4 }),
} satisfies Record<string, Preset>;
