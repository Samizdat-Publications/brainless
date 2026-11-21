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
  /** 0 ACTIVE, 1 DRYING, 2 SCLEROTIUM, 3 REVIVING, 4 SPORULATING. */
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
  /** Fusion bias toward the most habituated parent in force at the merge (fuseH; absent or 0 = mass-weighted). */
  bias?: number;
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

/** A food object as the scenario reports it. */
export interface FoodRow {
  id: number;
  /** Center in field units (0..1 across the whole field). */
  x: number;
  y: number;
  remaining: number;
  /** Lane the food lies in (0 for one-dish runs). Optional in older metas. */
  lane?: number;
  /** Step of the CPU update that first saw a bite, -1 if never touched. */
  firstBite?: number;
  /** Nutrient content at placement. */
  P0?: number;
  C0?: number;
  /** Nutrient balancing preference b at the last update (-1..1). */
  bal?: number;
  /** Patch quality (level 9; 1 when not set). */
  quality?: number;
}

/** Lanes of a multi-dish run: its layout, the named lane groups and the cumulative intake per lane. */
export interface LanesMeta {
  side: number;
  groups: { name: string; lanes: number[] }[];
  intake: { P: number; C: number }[];
  /** Nutrient hunger per lane (0..1, D5 diagnostics). */
  hunger?: number[];
}

/** Cumulative intake per lane at one CPU update (sampled every update, capped). */
export interface IntakeEntry {
  t: number;
  /** [P, C] per lane. */
  lanes: [number, number][];
}

export interface PhysarumMeta {
  step: number;
  simSeconds: number;
  aliveTotal: number;
  colonies: ColonyRow[];
  food: FoodRow[];
  history: HistoryEntry[];
  merges: MergeEntry[];
  setH: SetHEntry[];
  /** Multi-lane runs and intake bookkeeping (M5). Optional in older metas. */
  lanes?: LanesMeta;
  intakeHistory?: IntakeEntry[];
  /** Lane sessions ("days", D6): first contact with repellent and first bite per session. */
  sessions?: SessionRow[];
  /** Pulses applied (D7): start and end step and lanes. */
  pulses?: { start: number; end: number; lanes: number[] }[];
  /** Mean locomotion per lane between updates (cells per agent-step; measureSpeed on), D7. */
  speedHistory?: SpeedEntry[];
  /** Simulated seconds per step (to turn step counts into time). */
  secondsPerStep?: number;
  /** Food choices of choiceMode lanes (D8): the first food each lane committed to. */
  choices?: ChoiceRow[];
  /** Sporulations (D10) with their fruiting-body positions (field units). */
  sporulations?: SporulationRow[];
}

/** A lane's commitment to one food (sim.ts updateChoices). */
export interface ChoiceRow {
  lane: number;
  food: number;
  step: number;
  quality: number;
  bestQuality: number;
  best: boolean;
  share: number;
  evidence?: number;
  threshold: number;
  light: number;
}

/** A colony that turned into fruiting bodies (sim.ts updateSporulation). */
export interface SporulationRow {
  t: number;
  colony: number;
  lane: number;
  points: { x: number; y: number }[];
}

/** One lane session (a habituation "day"); steps are -1 until seen. */
export interface SessionRow {
  lane: number;
  day: number;
  start: number;
  contact: number;
  bite: number;
  /** h of each inoculum at the session start. */
  h0: number[];
  /** Alive-weighted h of the lane's colonies at the last update of the session. */
  h: number;
}

/** Mean speed per lane over the interval ending at step t. */
export interface SpeedEntry { t: number; v: number[] }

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
