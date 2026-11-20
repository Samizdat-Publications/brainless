// Shape of the CPU-side state the `physarum` scenario hands to detectors as
// DetectorInput.meta (see ../scenario.ts). Kept here, GPU-free, so detectors
// and their tests do not import the sim.
//
// Cross-snapshot memory: detectors are called once per snapshot, and D9 and
// D11 need to know what happened between snapshots. Rather than keeping
// mutable state inside detectors, the scenario accumulates a compact history
// (one entry per CPU update) and a merge log, and every snapshot carries the
// whole record so far. Detectors stay pure functions of their input.

export interface ColonyRow {
  id: number;
  slot: number;
  cells: number;
  alive: number;
  massBudget: number;
  h: number;
  /** 0 ACTIVE, 1 DRYING, 2 SCLEROTIUM, 3 REVIVING. */
  state: number;
  /** Centroid in dish units (0..1 across the field). */
  cx: number;
  cy: number;
}

/** One CPU update (after sim.update) of the run. */
export interface HistoryEntry {
  /** Sim step at the update. */
  t: number;
  /** State of the largest colony (by alive), -1 when there is none. */
  s: number;
  /** Total alive agents. */
  a: number;
  /** Significant colonies: those holding at least SIGNIFICANT_FRACTION of all labeled cells. */
  n: number;
}

/** A parent or child in a merge log entry. */
export interface MergeColony {
  id: number;
  h: number;
  /** Mass weight: the alive count the tracker used at this labeling. */
  alive: number;
}

/**
 * One labeling at which a colony id vanished while a surviving colony kept
 * its id (the tracker's merge: the dominant parent keeps its id).
 */
export interface MergeEntry {
  t: number;
  /** Surviving colony after the merge. */
  child: MergeColony;
  /** The survivor before the merge plus every colony id that vanished at this labeling. */
  parents: MergeColony[];
}

/** Record of a setH event as applied. */
export interface SetHEntry {
  t: number;
  hLeft: number;
  hRight: number;
  assigned: { id: number; h: number; side: 'left' | 'right' }[];
}

export interface PhysarumMeta {
  step: number;
  simSeconds: number;
  aliveTotal: number;
  colonies: ColonyRow[];
  food: { id: number; x: number; y: number; remaining: number }[];
  history: HistoryEntry[];
  merges: MergeEntry[];
  setH: SetHEntry[];
}

/** A colony counts toward `n` when it holds at least this fraction of all labeled cells. */
export const SIGNIFICANT_FRACTION = 0.05;

export interface ScenarioEventLike {
  tick: number;
  action: string;
  [k: string]: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Events from scenario params, sorted by tick (invalid entries skipped). */
export function eventsOf(params: Readonly<Record<string, unknown>>): ScenarioEventLike[] {
  const ev = params.events;
  if (!Array.isArray(ev)) return [];
  return ev
    .filter((e): e is ScenarioEventLike => isObj(e) && typeof e.tick === 'number' && typeof e.action === 'string')
    .sort((a, b) => a.tick - b.tick);
}

/** Narrows DetectorInput.meta to PhysarumMeta (shallow check). */
export function asPhysarumMeta(meta: Readonly<Record<string, unknown>> | undefined): PhysarumMeta | null {
  if (!meta) return null;
  if (!Array.isArray(meta.history) || !Array.isArray(meta.merges) || !Array.isArray(meta.colonies)) return null;
  return meta as unknown as PhysarumMeta;
}
