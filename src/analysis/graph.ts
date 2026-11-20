// Shared network types for M3 (analysis worker, metrics, Tero solver, detectors D2 and D3).
// Coordinates are in dish units (0..1 across the field, same as scenarios and painters) unless a
// function says otherwise; lengths are in dish units too (multiply by the scenario's mm per dish
// unit for millimetres).

export interface GraphNode {
  x: number;
  y: number;
  /** Index into the scenario's food list when this node is a food source, else -1. */
  food: number;
}

export interface GraphEdge {
  a: number;
  b: number;
  /** Path length along the tube (not the straight chord). */
  length: number;
  /** Mean thickness along the edge (0..1 from the readback), when known. */
  thickness?: number;
  /** Polyline in dish units, endpoints included, when known (for overlays and solver feedback). */
  path?: [number, number][];
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** The three Tero et al. 2010 metrics, normalised to the MST on the same food nodes (SCIENCE_NOTES). */
export interface NetworkMetrics {
  /** Total length / MST length (cost). */
  tl: number;
  /** Mean shortest-path distance over food pairs / the same on the MST (transport efficiency; lower is better). */
  md: number;
  /** 1 minus the fraction of edges whose removal disconnects any food node. */
  ft: number;
  /** ft / tl. */
  alpha: number;
  /** True when every food node is connected. */
  connected: boolean;
}
