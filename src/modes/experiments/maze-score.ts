// The maze result in the paper's own terms (level 2): which corridors the scored tube took, and that
// route's length as Nakagaki, Yamada and Toth (2000) measured it. Pure. The results plate, the guidance
// card and the medal text all read this one record, so the numbers a player sees agree with each other.
//
// Why route lengths and not the traced tube's millimetres: the visible tube hugs the inside corners and
// cuts across the leads, so it measures 4 to 8% shorter than the data's taut centreline (SCIENCE_NOTES,
// "D2 (maze)"). A tube "shorter than the shortest route" reads as a bug, so the plate reports the route
// the tube follows (alpha by the D2 coverage rule, beta by the closer centreline) and its paper length.
import type { Graph } from '../../analysis/graph.ts';
import { MAZE, type Vec2 } from '../../data/maze.ts';
import { coverage, shortestPathPolyline } from '../../sim/physarum/detectors/d2.ts';

export type Alpha = 'alpha1' | 'alpha2';
export type Beta = 'beta1' | 'beta2';

export interface MazeRouteInfo {
  alpha: Alpha;
  beta: Beta;
  /** Route length in the paper (mm): alpha plus beta corridor, for example 33 + 44 = 77. */
  paperMm: number;
  /** The paper's shortest route (77 mm). */
  shortestMm: number;
  /** paperMm / shortestMm (1.00 for alpha2 + beta1, 1.01 for alpha2 + beta2, 1.10 or more through alpha1). */
  ratio: number;
}

export interface MazeTube {
  /** The scored food-to-food tube (dish units), or null when the blocks are not joined. */
  path: Vec2[] | null;
  route: MazeRouteInfo | null;
}

/** Greek corridor names with subscripts, as the paper writes them. */
export const CORRIDOR: Record<Alpha | Beta, string> = { alpha1: 'α₁', alpha2: 'α₂', beta1: 'β₁', beta2: 'β₂' };

export const routeLabel = (r: MazeRouteInfo): string => `${CORRIDOR[r.alpha]} + ${CORRIDOR[r.beta]}`;

/** Shortest route in the paper's millimetres (the optimal alpha2 + beta1). */
export const SHORTEST_PAPER_MM = MAZE.optimal.paperMm;

/** Classifies a food-to-food polyline by corridor (alpha: the more covered centreline, as D2 checks; beta likewise). */
export function classifyRoute(path: readonly Vec2[], tolMm: number): MazeRouteInfo {
  const tol = tolMm / MAZE.mmPerUnit;
  const cov = (id: Alpha | Beta): number => coverage(MAZE.routes[id].path, path as [number, number][], tol);
  const alpha: Alpha = cov('alpha2') >= cov('alpha1') ? 'alpha2' : 'alpha1';
  const beta: Beta = cov('beta1') >= cov('beta2') ? 'beta1' : 'beta2';
  const paperMm = MAZE.routes[alpha].paperMm + MAZE.routes[beta].paperMm;
  return { alpha, beta, paperMm, shortestMm: SHORTEST_PAPER_MM, ratio: paperMm / SHORTEST_PAPER_MM };
}

/** The scored tube on an extracted maze network (food nodes 0 and 1 are the two blocks). */
export function mazeTube(g: Graph | null, tolMm: number): MazeTube {
  if (!g) return { path: null, route: null };
  const n0 = g.nodes.findIndex((v) => v.food === 0);
  const n1 = g.nodes.findIndex((v) => v.food === 1);
  const path = n0 >= 0 && n1 >= 0 ? shortestPathPolyline(g, n0, n1) : null;
  return { path, route: path ? classifyRoute(path, tolMm) : null };
}
