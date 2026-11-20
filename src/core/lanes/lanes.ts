// core/lanes: tiled multi-dish layout. A field of size N is split into
// L x L tiles; each tile holds one independent dish (its own circle, a margin
// and a barrier ring) and its own parameter block. One lane is the normal
// game; 16 lanes run 16 trials in one GPU run.
//
// Coordinates: "dish units" are 0..1 across one lane's tile; "field cells"
// are 0..N across the whole field. All conversions live here.

export interface LaneLayout {
  /** Lanes per side (1, 2, 3, 4 ...); lane count = side * side. */
  side: number;
  /** Field size in cells. */
  size: number;
  /** Tile size in cells. */
  tile: number;
  /** Dish radius as a fraction of the tile (default 0.47). */
  radiusFrac: number;
}

export function makeLaneLayout(size: number, side = 1, radiusFrac = 0.47): LaneLayout {
  if (!Number.isInteger(side) || side < 1) throw new Error('lanes: side must be a positive integer');
  return { side, size, tile: size / side, radiusFrac };
}

export function laneCount(l: LaneLayout): number {
  return l.side * l.side;
}

/** Lane index of a field cell position, row-major from the top-left tile. */
export function laneAt(l: LaneLayout, x: number, y: number): number {
  const tx = Math.min(l.side - 1, Math.max(0, Math.floor(x / l.tile)));
  const ty = Math.min(l.side - 1, Math.max(0, Math.floor(y / l.tile)));
  return ty * l.side + tx;
}

/** Dish units (0..1 within a lane) to field cells. */
export function dishToCells(l: LaneLayout, lane: number, u: number, v: number): [number, number] {
  const tx = lane % l.side;
  const ty = Math.floor(lane / l.side);
  return [(tx + u) * l.tile, (ty + v) * l.tile];
}

/** Field cells to dish units within the given lane. */
export function cellsToDish(l: LaneLayout, lane: number, x: number, y: number): [number, number] {
  const tx = lane % l.side;
  const ty = Math.floor(lane / l.side);
  return [x / l.tile - tx, y / l.tile - ty];
}

/** Dish units (0..1 within a lane) to whole-field units (0..1 across the field), for painters. */
export function dishToField(l: LaneLayout, lane: number, u: number, v: number): [number, number] {
  const [x, y] = dishToCells(l, lane, u, v);
  return [x / l.size, y / l.size];
}

/** Center and radius of a lane's dish in field cells. */
export function laneDish(l: LaneLayout, lane: number): { cx: number; cy: number; r: number } {
  const [cx, cy] = dishToCells(l, lane, 0.5, 0.5);
  return { cx, cy, r: l.tile * l.radiusFrac };
}

/** WGSL helper: the lane of a cell position and its dish circle (the caller passes side and tile). */
export const LANES_WGSL = /* wgsl */ `
fn laneOf(p: vec2f, side: u32, tile: f32) -> u32 {
  let t = clamp(vec2u(p / tile), vec2u(0u), vec2u(side - 1u));
  return t.y * side + t.x;
}
fn laneCenter(lane: u32, side: u32, tile: f32) -> vec2f {
  return (vec2f(f32(lane % side), f32(lane / side)) + 0.5) * tile;
}
`;
