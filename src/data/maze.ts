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
