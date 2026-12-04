// Level 2 maze data (Nakagaki, Yamada and Toth 2000), built by tools/data/build-maze.ts.
// Positions are dish units (0 to 1 across the field); fields ending in Mm are dish millimetres.
import raw from './maze-nakagaki2000.json';

export type Vec2 = [number, number];
export type MazeRouteId = 'alpha1' | 'alpha2' | 'beta1' | 'beta2';

export interface MazeRoute {
  /** Taut tube centreline in dish units. */
  path: Vec2[];
  lengthMm: number;
  /** The length the paper reports (Fig. 1a). */
  paperMm: number;
}

export interface MazePainter {
  channel: 'barrier';
  shape: { capsule: number[] } | { polygon: Vec2[] };
  value: number;
  mode: 'max';
}

export interface MazeData {
  id: string;
  title: string;
  citation: string;
  approximate: boolean;
  notes: string[];
  dishMm: number;
  mmPerUnit: number;
  /** Dish mm per paper mm. */
  scale: number;
  wallRadius: number;
  clearanceMm: number;
  start: Vec2;
  junction: Vec2;
  end: Vec2;
  foodNodes: Vec2[];
  foodBlocks: { id: string; rect: [number, number, number, number]; polygon: Vec2[]; center: Vec2; paperSizeCm: number[] }[];
  walls: { id: string; capsule: [number, number, number, number, number] }[];
  plastic: Vec2[][];
  paint: MazePainter[];
  routes: Record<MazeRouteId, MazeRoute>;
  leads: { in: { path: Vec2[]; lengthMm: number }; out: { path: Vec2[]; lengthMm: number } };
  optimal: { route: MazeRouteId[]; lengthMm: number; paperMm: number; blockToBlockMm: number; tautStartToEndMm: number };
  totals: Record<string, number>;
  tautTotalsMm: Record<string, number>;
}

export const MAZE = raw as unknown as MazeData;

/** Length of a dish-unit polyline in dish millimetres. */
export function pathLengthMm(path: readonly Vec2[], mmPerUnit = MAZE.mmPerUnit): number {
  let s = 0;
  for (let i = 1; i < path.length; i++) s += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
  return s * mmPerUnit;
}

/**
 * Rounded corners for the two food-block wells (M8 T1, O2). The plastic cut-out where each block goes
 * was a sharp rectangle, so the plasmodium filling it before the food went in drew as a square patch
 * with branches cut off at straight edges. The well is now a superellipse (exponent PAD_ROUND) inside
 * the block's rectangle: these polygons are the plastic that fills each rectangle's four corners, painted
 * as barrier with the rest of the plastic and drawn as flat film. The food disc (half the short side,
 * centred) lies wholly inside the well.
 */
export const PAD_ROUND = 2.6;
export const MAZE_PAD_CORNERS: Vec2[][] = MAZE.foodBlocks.flatMap((b) => {
  const [x0, y0, x1, y1] = b.rect;
  const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2; const ax = (x1 - x0) / 2; const ay = (y1 - y0) / 2;
  const curve = (sx: number, sy: number): Vec2[] => {
    const pts: Vec2[] = [];
    for (let k = 0; k <= 16; k++) {
      const t = (k / 16) * (Math.PI / 2);
      const c = Math.cos(t); const s = Math.sin(t);
      pts.push([cx + sx * ax * Math.pow(c, 2 / PAD_ROUND), cy + sy * ay * Math.pow(s, 2 / PAD_ROUND)]);
    }
    return pts;
  };
  // Each corner: the rectangle corner, then the superellipse arc of that quadrant (from its x-axis end to its y-axis end).
  return ([[1, 1], [-1, 1], [-1, -1], [1, -1]] as const).map(([sx, sy]) => [[cx + sx * ax, cy + sy * ay] as Vec2, ...curve(sx, sy)]);
});
