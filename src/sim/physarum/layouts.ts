// Level layouts the `physarum` scenario kind can load from src/data (M3): the Nakagaki 2000 maze and
// the Tero 2010 Tokyo arena. A layout supplies painters (barriers, light mask), food objects with their
// solver pick weights, and the dish size. Positions are dish units (0..1 across the field).

import type { FieldPainter } from '../../core/fields/ops.ts';
import { MAZE, MAZE_PAD_CORNERS } from '../../data/maze';
import { TOKYO, tokyoMaskPainters } from '../../data/tokyo';
import { mazeInoculumPoints } from './maze-geom.ts';
import type { Inoculum } from './sim.ts';

export interface LayoutFood { x: number; y: number; radius: number; P: number; C: number; weight: number }

export interface Layout {
  id: string;
  dishMm: number;
  painters: FieldPainter[];
  /** Food placed at setup. */
  food: LayoutFood[];
  /** Food placed by the `layoutFood` event (maze: the two blocks go in after the maze is filled). */
  laterFood: LayoutFood[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const opt = (o: Record<string, unknown>, k: string, def: number): number => (isNum(o[k]) ? o[k] : def);

/**
 * Maze: barrier painters from the maze data; each 1 x 2 cm food block becomes `blockDiscs` discs
 * (default 1) of radius half the block's short side along its long axis, sharing the block's nutrient.
 */
function mazeLayout(o: Record<string, unknown>): Layout {
  const P = opt(o, 'P', 200);
  const C = opt(o, 'C', 100);
  const discs = Math.max(1, Math.round(opt(o, 'blockDiscs', 1)));
  const laterFood: LayoutFood[] = [];
  for (const b of MAZE.foodBlocks) {
    const [x0, y0, x1, y1] = b.rect;
    const wx = x1 - x0; const wy = y1 - y0;
    const r = Math.min(wx, wy) / 2 * opt(o, 'blockRadiusScale', 1);
    const alongX = wx >= wy;
    for (let k = 0; k < discs; k++) {
      const t = discs === 1 ? 0.5 : (k + 0.5) / discs;
      const x = alongX ? x0 + wx * t : b.center[0];
      const y = alongX ? b.center[1] : y0 + wy * t;
      laterFood.push({ x, y, radius: r, P: P / discs, C: C / discs, weight: 1 });
    }
  }
  // The block wells get rounded corners (MAZE_PAD_CORNERS), so no straight-edged patch of plasmodium.
  const corners = MAZE_PAD_CORNERS.map((polygon) => ({ channel: 'barrier', shape: { polygon }, value: 1, mode: 'max' }) as unknown as FieldPainter);
  return { id: MAZE.id, dishMm: MAZE.dishMm, painters: [...(MAZE.paint as unknown as FieldPainter[]), ...corners], food: [], laterFood };
}

/** Tokyo: the water mask painted into light (strength `light`, default 1), 36 oats, the hub bigger and weighted. */
function tokyoLayout(o: Record<string, unknown>): Layout {
  const light = opt(o, 'light', 1);
  const painters = tokyoMaskPainters().map((p) => ({ ...p, value: light }) as FieldPainter);
  const oat = opt(o, 'oatRadius', 0.008);
  const hubR = opt(o, 'hubRadius', 0.02);
  const P = opt(o, 'P', 40);
  const C = opt(o, 'C', 20);
  const food = TOKYO.nodes.map((n) => ({
    x: n.x, y: n.y, radius: n.hub ? hubR : oat, P: n.hub ? P * opt(o, 'hubNutrient', 3) : P, C: n.hub ? C * opt(o, 'hubNutrient', 3) : C, weight: n.weight,
  }));
  return { id: TOKYO.id, dishMm: TOKYO.dishMm, painters, food, laterFood: [] };
}

export function loadLayout(spec: unknown): Layout | null {
  if (spec === undefined || spec === null) return null;
  const o = typeof spec === 'string' ? { id: spec } : (spec as Record<string, unknown>);
  if (typeof o !== 'object' || o === null || typeof o.id !== 'string') throw new Error('physarum: layout must be a string or { id, ... }');
  if (o.id === 'maze-nakagaki2000' || o.id === 'maze') return mazeLayout(o);
  if (o.id === 'tokyo') return tokyoLayout(o);
  throw new Error(`physarum: unknown layout "${o.id}" (maze-nakagaki2000, tokyo)`);
}

/**
 * Inoculum pieces across the maze corridors (the paper's small pieces that spread and fuse):
 * `{ "layout": "corridors", "spacing": 0.05, "clearance": 0.015, "radius": 0.008, "agents": 400 }`
 * with `agents` per piece.
 */
export function mazeCorridorInoculum(o: Record<string, unknown>): Inoculum[] {
  const spacing = opt(o, 'spacing', 0.05);
  const clearance = opt(o, 'clearance', 0.015);
  const radius = opt(o, 'radius', 0.008);
  const agents = Math.round(opt(o, 'agents', 400));
  return mazeInoculumPoints(spacing, clearance).map(([x, y]) => ({ x, y, radius, agents }));
}

/** The Tokyo hub's dish position (inoculum default for the Tokyo scenario). */
export function tokyoHub(): [number, number] {
  const hub = TOKYO.nodes.find((n) => n.hub) ?? TOKYO.nodes[0]!;
  return [hub.x, hub.y];
}
