// A stand-in for Tero et al. 2010's Tokyo arena, for solver regression runs before the digitised
// 36 node positions exist (and for SOM-style experiments without the GPU sim). Not Tokyo: a land
// region with a bay cut in from the south, the hub (index 0) at the head of the bay with pick weight
// 7 (Tero modelled Tokyo as an aggregate of seven food sources), and 35 more food points placed at
// random (seeded) with a minimum spacing. Coordinates in dish units.

import type { Graph } from '../graph';
import { meshLattice, randomFood, type Region } from './mesh';

export interface StandIn {
  region: Region;
  food: [number, number][];
  /** Pick weight per food point (hub 7, the rest 1). */
  weights: number[];
  /** Jittered lattice mesh over the region with the food points as nodes. */
  graph: Graph;
}

export const BAY_REGION: Region = {
  kind: 'polygon',
  points: [
    [0.05, 0.1],
    [0.95, 0.1],
    [0.95, 0.9],
    [0.62, 0.9],
    [0.6, 0.7],
    [0.56, 0.58],
    [0.5, 0.54],
    [0.44, 0.58],
    [0.4, 0.7],
    [0.38, 0.9],
    [0.05, 0.9],
  ],
};

export const HUB: [number, number] = [0.5, 0.49];

export interface StandInOptions {
  /** Layout seed (food placement). Default 3. */
  seed?: number;
  /** Food point count including the hub. Default 36. */
  count?: number;
  /** Minimum food spacing. Default 0.08. */
  minDist?: number;
  /** Mesh spacing. Default 0.025 (about 1200 nodes and 3450 edges). */
  spacing?: number;
  /** Hub pick weight. Default 7. */
  hubWeight?: number;
}

export function tokyoStandIn(opts: StandInOptions = {}): StandIn {
  const count = opts.count ?? 36;
  const minDist = opts.minDist ?? 0.08;
  const others = randomFood(BAY_REGION, count + 8, minDist, opts.seed ?? 3, 0)
    .filter(([x, y]) => Math.hypot(x - HUB[0], y - HUB[1]) >= minDist)
    .slice(0, count - 1);
  if (others.length < count - 1) throw new Error('tokyoStandIn: not enough room for the food points.');
  const food: [number, number][] = [HUB, ...others];
  const weights = food.map((_, i) => (i === 0 ? (opts.hubWeight ?? 7) : 1));
  const graph = meshLattice(BAY_REGION, food, { spacing: opts.spacing ?? 0.025, seed: 3 });
  return { region: BAY_REGION, food, weights, graph };
}
