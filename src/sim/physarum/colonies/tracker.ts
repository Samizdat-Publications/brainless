// Colony tracking across successive labelings (M1_DESIGN section 7, D11).
//
// Pure TypeScript, no GPU and no DOM. Each update takes a fresh label grid
// (from labelComponents) and matches its components to the colonies of the
// previous update by cell overlap with the previous grid:
//   - one old colony overlapping two or more new components is a split
//   - two or more old colonies overlapping one new component is a merge
//   - a new component with no overlap is a new colony
//   - an old colony with no overlap is lost
// Mixed cases (an old colony splitting while one of its pieces also merges
// with another colony) fall out of the same general rule: every old colony
// hands its extensive quantities to its overlapping new components in
// proportion to their cell counts, then every new component blends whatever
// it received.
//
// Id rule: each new component claims the id of its dominant parent (the
// parent with the most cells last update, ties to the lower id). When several
// components claim the same id, the largest (ties to the lower label) keeps it
// and the others get fresh ids.
//
// Slots: colony ids map to compact slots 1..maxSlots (default 63) for the GPU
// table; slot 0 means none. A colony keeps its slot for life. Slots of lost or
// merged-away colonies return to the pool one update later, so a slot never
// changes meaning between two consecutive uploads. Colonies that cannot get a
// slot (more than maxSlots alive) get slot 0, largest first served, and are
// counted in `slotOverflow`.
//
// Returned records are the tracker's live objects. The step pipeline may write
// into them (h, oscPhase, state, massBudget and so on) between updates and the
// tracker carries those values forward.

import type { ComponentInfo } from './label';

export const ColonyState = {
  ACTIVE: 0,
  DRYING: 1,
  SCLEROTIUM: 2,
  REVIVING: 3,
  /** Long starvation plus light: the network froze and turned into fruiting bodies (terminal; D10). */
  SPORULATING: 4,
} as const;
export type ColonyStateValue = (typeof ColonyState)[keyof typeof ColonyState];

/** Higher is more active. Used to resolve the state of a merged colony. */
const ACTIVITY_RANK: Record<ColonyStateValue, number> = {
  [ColonyState.ACTIVE]: 3,
  [ColonyState.REVIVING]: 2,
  [ColonyState.DRYING]: 1,
  [ColonyState.SCLEROTIUM]: 0,
  [ColonyState.SPORULATING]: -1,
};

export function mostActiveState(states: readonly ColonyStateValue[]): ColonyStateValue {
  let best: ColonyStateValue = ColonyState.SPORULATING;
  for (const s of states) if (ACTIVITY_RANK[s] > ACTIVITY_RANK[best]) best = s;
  return best;
}

export interface ColonyRecord {
  id: number;
  /** GPU table row, 1..63, or 0 when the colony has no slot. */
  slot: number;
  /** Cells in the latest label grid. */
  cells: number;
  /** Centroid in label-grid units (cell centers). Doubles as the pacemaker. */
  cx: number;
  cy: number;
  /** Live agent count. From alivePerSlot when given, otherwise equal to cells. */
  alive: number;
  /** Max agents the colony may hold. Extensive: splits and adds. */
  massBudget: number;
  /** Habituation, 0..1. */
  h: number;
  /** Oscillator phase in radians, [0, 2pi). Blended as a circular mean. */
  oscPhase: number;
  /** Oscillator period in sim seconds. */
  oscPeriod: number;
  state: ColonyStateValue;
  starveSeconds: number;
  dryness: number;
  /** Cumulative nutrient intake. Extensive: splits and adds. */
  intakeP: number;
  intakeC: number;
  /** Strain index. Categorical: a merge takes the dominant parent's strain. */
  strain: number;
}

/** The fields a factory provides for a brand new colony. */
export type ColonySeed = Omit<ColonyRecord, 'id' | 'slot' | 'cells' | 'cx' | 'cy' | 'alive'>;

export function defaultColonySeed(): ColonySeed {
  return {
    massBudget: 0,
    h: 0,
    oscPhase: 0,
    oscPeriod: 120,
    state: ColonyState.ACTIVE,
    starveSeconds: 0,
    dryness: 0,
    intakeP: 0,
    intakeC: 0,
    strain: 0,
  };
}

export type ColonyEvent =
  | { type: 'new'; id: number }
  | { type: 'lost'; id: number }
  | { type: 'split'; parent: number; children: number[] }
  | { type: 'merge'; parents: number[]; child: number };

export interface ColonyTrackerOptions {
  /** Highest usable slot. Default 63 (64 table rows, row 0 unused). */
  maxSlots?: number;
  /** State for a brand new colony. Default defaultColonySeed(). */
  factory?: (component: ComponentInfo) => Partial<ColonySeed>;
}

export interface ColonyUpdateOptions {
  /**
   * GPU alive counts indexed by slot, as of the table uploaded after the
   * previous update. Applied to the old colonies before matching, so merge
   * weights and split shares use them.
   */
  alivePerSlot?: ArrayLike<number> | null;
}

export interface ColonyUpdateResult {
  /** All tracked colonies, sorted by id. Live objects. */
  colonies: ColonyRecord[];
  events: ColonyEvent[];
  /** The label grid rewritten as slot indices (0 = none). */
  slotGrid: Uint8Array;
  /** Colonies that got slot 0 because all slots were taken. */
  slotOverflow: number;
}

const TWO_PI = Math.PI * 2;

/**
 * Habituation of a fused colony (TECH 2.3; Vogel and Dussutour 2016): the mass-weighted mean of the parents' h,
 * pulled toward the most habituated (lowest h) parent by `bias` (0 = plain mass-weighted blend, 1 = the lowest h).
 * With a bias, an unset h (0 or less) reads as naive (1), as in the agent pass. Weights of 0 everywhere fall back to
 * equal weights.
 */
export function fuseH(parents: readonly { h: number; w: number }[], bias = 0): number {
  if (parents.length === 0) return Number.NaN;
  const hv = (h: number): number => (bias > 0 && !(h > 0) ? 1 : h);
  let wSum = 0; let s = 0; let lo = Infinity;
  for (const p of parents) { wSum += p.w; s += p.w * hv(p.h); lo = Math.min(lo, hv(p.h)); }
  const mean = wSum > 0 ? s / wSum : parents.reduce((a, p) => a + hv(p.h), 0) / parents.length;
  return bias > 0 ? mean + Math.min(1, bias) * (lo - mean) : mean;
}

function wrapPhase(p: number): number {
  const r = p % TWO_PI;
  return r < 0 ? r + TWO_PI : r;
}

interface Contribution {
  parent: ColonyRecord;
  /** Share of the parent's extensive quantities given to this component. */
  fraction: number;
}

export class ColonyTracker {
  private readonly maxSlots: number;
  private readonly factory: (component: ComponentInfo) => Partial<ColonySeed>;
  private readonly byId = new Map<number, ColonyRecord>();
  /** Colony id per cell from the previous update, 0 = none. */
  private prevGrid: Int32Array | null = null;
  private nextId = 1;
  private freeSlots: number[] = [];
  private pendingFree: number[] = [];
  /** Fusion bias of h toward the most habituated parent (fuseH); 0 = mass-weighted blend. Set by the sim from fuseBias. */
  hFuseBias = 0;

  constructor(opts: ColonyTrackerOptions = {}) {
    this.maxSlots = Math.min(255, Math.max(1, opts.maxSlots ?? 63));
    this.factory = opts.factory ?? (() => ({}));
    // Pop from the end, so push in reverse to hand out low slots first.
    for (let s = this.maxSlots; s >= 1; s--) this.freeSlots.push(s);
  }

  get colonies(): ColonyRecord[] {
    return [...this.byId.values()].sort((a, b) => a.id - b.id);
  }

  get(id: number): ColonyRecord | undefined {
    return this.byId.get(id);
  }

  /** Everything needed to continue tracking after a reload (M7 persistence): records, last grid, id and slot pools. */
  persist(): Record<string, unknown> {
    return { byId: new Map([...this.byId].map(([k, c]) => [k, { ...c }])), prevGrid: this.prevGrid, nextId: this.nextId, freeSlots: [...this.freeSlots], pendingFree: [...this.pendingFree], hFuseBias: this.hFuseBias };
  }

  /** Inverse of persist(). */
  restore(s: Readonly<Record<string, unknown>>): void {
    this.byId.clear();
    for (const [k, c] of (s.byId as Map<number, ColonyRecord> | undefined) ?? []) this.byId.set(k, { ...c });
    this.prevGrid = (s.prevGrid as Int32Array | null | undefined) ?? null;
    this.nextId = (s.nextId as number | undefined) ?? 1;
    this.freeSlots = [...((s.freeSlots as number[] | undefined) ?? [])];
    this.pendingFree = [...((s.pendingFree as number[] | undefined) ?? [])];
    this.hFuseBias = (s.hFuseBias as number | undefined) ?? 0;
  }

  /** Forget everything (new dish). */
  reset(): void {
    this.byId.clear();
    this.prevGrid = null;
    this.nextId = 1;
    this.freeSlots = [];
    this.pendingFree = [];
    for (let s = this.maxSlots; s >= 1; s--) this.freeSlots.push(s);
  }

  update(labels: Int32Array, components: readonly ComponentInfo[], opts: ColonyUpdateOptions = {}): ColonyUpdateResult {
    const n = labels.length;
    const count = components.length;
    const events: ColonyEvent[] = [];

    // Slots freed last update become usable now.
    for (const s of this.pendingFree) this.freeSlots.push(s);
    this.pendingFree = [];
    this.freeSlots.sort((a, b) => b - a);

    // Bring GPU alive counts into the old records.
    const alivePerSlot = opts.alivePerSlot ?? null;
    if (alivePerSlot) {
      for (const c of this.byId.values()) {
        if (c.slot > 0 && c.slot < alivePerSlot.length) c.alive = alivePerSlot[c.slot] as number;
      }
    }

    // Overlap between old colonies and new components.
    // overlap: old id -> (new label -> cells)
    const overlap = new Map<number, Map<number, number>>();
    const prev = this.prevGrid && this.prevGrid.length === n ? this.prevGrid : null;
    if (prev) {
      for (let i = 0; i < n; i++) {
        const nl = labels[i] as number;
        if (!nl) continue;
        const oid = prev[i] as number;
        if (!oid) continue;
        let m = overlap.get(oid);
        if (!m) {
          m = new Map();
          overlap.set(oid, m);
        }
        m.set(nl, (m.get(nl) ?? 0) + 1);
      }
    }

    // Contributions per new component, from each overlapping old colony.
    const contribs: Contribution[][] = [];
    for (let k = 0; k < count; k++) contribs.push([]);
    const childrenOf = new Map<number, number[]>();
    for (const [oid, m] of overlap) {
      const parent = this.byId.get(oid);
      if (!parent) continue;
      const kids = [...m.keys()].sort((a, b) => a - b);
      childrenOf.set(oid, kids);
      let total = 0;
      for (const nl of kids) total += (components[nl - 1] as ComponentInfo).cells;
      for (const nl of kids) {
        const cells = (components[nl - 1] as ComponentInfo).cells;
        (contribs[nl - 1] as Contribution[]).push({ parent, fraction: total > 0 ? cells / total : 1 / kids.length });
      }
    }

    // Each component claims the id of its dominant parent.
    const claimOf = new Int32Array(count + 1); // label -> claimed old id, 0 = none
    for (let k = 0; k < count; k++) {
      const list = contribs[k] as Contribution[];
      let best: ColonyRecord | null = null;
      for (const { parent } of list) {
        if (!best || parent.cells > best.cells || (parent.cells === best.cells && parent.id < best.id)) best = parent;
      }
      if (best) claimOf[k + 1] = best.id;
    }
    // Resolve competing claims: largest component wins.
    const winnerOf = new Map<number, number>(); // old id -> winning label
    for (let nl = 1; nl <= count; nl++) {
      const oid = claimOf[nl] as number;
      if (!oid) continue;
      const cur = winnerOf.get(oid);
      if (cur === undefined) {
        winnerOf.set(oid, nl);
        continue;
      }
      const a = components[nl - 1] as ComponentInfo;
      const b = components[cur - 1] as ComponentInfo;
      if (a.cells > b.cells) winnerOf.set(oid, nl);
    }

    // Build the new records.
    const newById = new Map<number, ColonyRecord>();
    const labelToId = new Int32Array(count + 1);
    const surviving = new Set<number>();
    for (let nl = 1; nl <= count; nl++) {
      const comp = components[nl - 1] as ComponentInfo;
      const list = contribs[nl - 1] as Contribution[];
      const claimed = claimOf[nl] as number;
      let id: number;
      if (claimed && winnerOf.get(claimed) === nl) {
        id = claimed;
        surviving.add(id);
      } else {
        id = this.nextId++;
      }
      labelToId[nl] = id;

      let rec: ColonyRecord;
      if (list.length === 0) {
        rec = {
          ...defaultColonySeed(),
          ...this.factory(comp),
          id,
          slot: 0,
          cells: comp.cells,
          cx: comp.cx,
          cy: comp.cy,
          alive: comp.cells,
        };
        events.push({ type: 'new', id });
      } else if (list.length === 1) {
        const { parent, fraction } = list[0] as Contribution;
        rec = {
          ...parent,
          id,
          slot: id === parent.id ? parent.slot : 0,
          cells: comp.cells,
          cx: comp.cx,
          cy: comp.cy,
          alive: parent.alive * fraction,
          massBudget: parent.massBudget * fraction,
          intakeP: parent.intakeP * fraction,
          intakeC: parent.intakeC * fraction,
        };
      } else {
        rec = blend(list, id, comp, this.hFuseBias);
        const self = this.byId.get(id);
        rec.slot = self ? self.slot : 0;
      }
      if (!alivePerSlot) rec.alive = comp.cells;
      newById.set(id, rec);
    }

    // Events for splits and merges.
    for (const [oid, kids] of childrenOf) {
      if (kids.length >= 2) events.push({ type: 'split', parent: oid, children: kids.map((nl) => labelToId[nl] as number) });
    }
    for (let nl = 1; nl <= count; nl++) {
      const list = contribs[nl - 1] as Contribution[];
      if (list.length >= 2) {
        const parents = list.map((c) => c.parent.id).sort((a, b) => a - b);
        events.push({ type: 'merge', parents, child: labelToId[nl] as number });
      }
    }

    // Old colonies that did not survive: lost (no overlap) or absorbed.
    for (const [oid, old] of this.byId) {
      if (surviving.has(oid)) continue;
      if (!childrenOf.has(oid)) events.push({ type: 'lost', id: oid });
      if (old.slot > 0) this.pendingFree.push(old.slot);
    }

    // Hand out slots to colonies without one, largest first.
    const unslotted = [...newById.values()].filter((c) => c.slot === 0).sort((a, b) => b.cells - a.cells || a.id - b.id);
    let slotOverflow = 0;
    for (const c of unslotted) {
      const s = this.freeSlots.pop();
      if (s === undefined) {
        slotOverflow++;
        continue;
      }
      c.slot = s;
    }

    // Grids.
    const labelToSlot = new Uint8Array(count + 1);
    for (let nl = 1; nl <= count; nl++) labelToSlot[nl] = (newById.get(labelToId[nl] as number) as ColonyRecord).slot;
    const slotGrid = new Uint8Array(n);
    const idGrid = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const nl = labels[i] as number;
      if (!nl) continue;
      slotGrid[i] = labelToSlot[nl] as number;
      idGrid[i] = labelToId[nl] as number;
    }
    this.prevGrid = idGrid;

    this.byId.clear();
    for (const [id, rec] of newById) this.byId.set(id, rec);
    return { colonies: this.colonies, events, slotGrid, slotOverflow };
  }
}

/** Blend several parents into one record (merge). */
function blend(list: readonly Contribution[], id: number, comp: ComponentInfo, hBias = 0): ColonyRecord {
  let wSum = 0;
  let h = 0;
  let oscPeriod = 0;
  let starveSeconds = 0;
  let dryness = 0;
  let sinSum = 0;
  let cosSum = 0;
  let alive = 0;
  let massBudget = 0;
  let intakeP = 0;
  let intakeC = 0;
  let dominant = (list[0] as Contribution).parent;
  let dominantW = -1;
  const states: ColonyStateValue[] = [];
  for (const { parent: p, fraction: f } of list) {
    const base = p.alive > 0 ? p.alive : p.cells;
    const w = base * f;
    wSum += w;
    h += w * p.h;
    oscPeriod += w * p.oscPeriod;
    starveSeconds += w * p.starveSeconds;
    dryness += w * p.dryness;
    sinSum += w * Math.sin(p.oscPhase);
    cosSum += w * Math.cos(p.oscPhase);
    alive += p.alive * f;
    massBudget += p.massBudget * f;
    intakeP += p.intakeP * f;
    intakeC += p.intakeC * f;
    states.push(p.state);
    if (w > dominantW || (w === dominantW && p.id < dominant.id)) {
      dominant = p;
      dominantW = w;
    }
  }
  const inv = wSum > 0 ? 1 / wSum : 0;
  const useEqual = wSum <= 0;
  const eq = 1 / list.length;
  const mean = (sel: (p: ColonyRecord) => number, weighted: number): number => {
    if (!useEqual) return weighted * inv;
    let s = 0;
    for (const { parent } of list) s += sel(parent) * eq;
    return s;
  };
  const resultant = Math.hypot(sinSum, cosSum);
  const oscPhase = resultant > 1e-9 * Math.max(1, wSum) ? wrapPhase(Math.atan2(sinSum, cosSum)) : dominant.oscPhase;
  return {
    id,
    slot: 0,
    cells: comp.cells,
    cx: comp.cx,
    cy: comp.cy,
    alive,
    massBudget,
    h: hBias > 0
      ? fuseH(list.map(({ parent: p, fraction: f }) => ({ h: p.h, w: (p.alive > 0 ? p.alive : p.cells) * f })), hBias)
      : mean((p) => p.h, h),
    oscPhase,
    oscPeriod: mean((p) => p.oscPeriod, oscPeriod),
    state: mostActiveState(states),
    starveSeconds: mean((p) => p.starveSeconds, starveSeconds),
    dryness: mean((p) => p.dryness, dryness),
    intakeP,
    intakeC,
    strain: dominant.strain,
  };
}
