// The Blob's status and never-dies rule as plain functions of a dish (D-022), shared by the live mode
// (state.ts) and the offline catch-up on the coarse dish (catchup.ts), which passes its agent floor scaled
// by the agent ratio.
import { ColonyState, type ColonyRecord } from '../../sim/physarum/colonies/tracker.ts';
import type { PhysarumSim } from '../../sim/physarum/sim.ts';
import { BLOB_DRY_HUMIDITY } from '../../data/blob.ts';

export type BlobStatus = 'active' | 'hungry' | 'drying' | 'dormant' | 'reviving' | 'empty';

/** Starving this long (sim seconds) reads as hungry, before the state machine starts drying it. */
export const HUNGRY_AFTER = 2 * 3600;

function biggest(cols: readonly ColonyRecord[]): ColonyRecord | undefined {
  let b: ColonyRecord | undefined;
  for (const c of cols) if (!b || c.alive > b.alive) b = c;
  return b;
}

/** The Blob's state from its colonies (the D9 state machine). */
export function statusOf(sim: PhysarumSim): BlobStatus {
  const cols = sim.tracker.colonies.filter((c) => c.alive > 0);
  if (cols.length === 0) return sim.aliveTotal > 0 || sim.stepIndex < 400 ? 'active' : 'empty';
  const main = biggest(cols)!;
  if (cols.every((c) => c.state === ColonyState.SCLEROTIUM)) return 'dormant';
  if (main.state === ColonyState.REVIVING) return 'reviving';
  if (main.state === ColonyState.SCLEROTIUM) return 'dormant';
  if (main.state === ColonyState.DRYING) return 'drying';
  if (main.starveSeconds >= HUNGRY_AFTER) return 'hungry';
  return 'active';
}

/**
 * Encysts every active or drying colony (the D9 end state: dryness 1, budget kept at scleroMassFraction of
 * its agents) and dries the agar under it, so it stays a sclerotium until watered. Returns true if any did.
 */
export function encystAll(sim: PhysarumSim): boolean {
  const p = sim.params[0]!;
  const lw = sim.size / 8; // label grid width
  let any = false;
  for (const c of sim.tracker.colonies) {
    if (c.alive <= 0 || (c.state !== ColonyState.ACTIVE && c.state !== ColonyState.DRYING)) continue;
    c.state = ColonyState.SCLEROTIUM; c.dryness = 1;
    c.massBudget = Math.max(1, c.alive * p.scleroMassFraction);
    sim.paint({ channel: 'humidity', shape: { circle: [c.cx / lw, c.cy / lw, 0.07] }, value: BLOB_DRY_HUMIDITY, mode: 'set' });
    any = true;
  }
  return any;
}

/**
 * The never-dies rule (DESIGN 4, D-022): below `floorAgents`, more than graceSeconds after the last waking,
 * an active Blob encysts. Returns true when it did.
 */
export function neverDiesCheck(sim: PhysarumSim, st: BlobStatus, floorAgents: number, sinceWakeSeconds: number, graceSeconds: number): boolean {
  if (st === 'dormant' || st === 'reviving' || sim.aliveTotal >= floorAgents) return false;
  if (sim.tracker.colonies.every((c) => c.alive <= 0)) return false;
  if (sinceWakeSeconds < graceSeconds) return false;
  return encystAll(sim);
}
