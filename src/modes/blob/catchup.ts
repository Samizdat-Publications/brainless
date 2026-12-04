// Offline catch-up hook (PLAN M7 task 3, DECISIONS D-009). On load the Blob mode computes the real time
// away since the last snapshot and calls catchUp(state, msAway) before the dish steps again.
//
// INTERFACE (for the catch-up track, built after M7 part 1):
//   catchUp(state, msAway) receives the restored dish (state.sim: the PhysarumSim, its GPU buffers already
//   restored; state.look: the look build, for its device and runSteps) and the real milliseconds away.
//   It may advance the sim (state.sim.stepIndex and every buffer), change colony records, and add journal
//   entries through state.log. It resolves a CatchUpResult the mode uses for the "while you were away"
//   card, and the mode snapshots right after it.
//
// TODO(catch-up): simulate the time away on a downscaled sim (lower field resolution and agent count, a
// bigger step) in small submits under the GPU watchdog, upsample back into the full sim, capture frames
// for the time-lapse (D-009; 7 sim days in 60 s or less on High). Until then catchUp does not advance the
// clock: it only applies the dormancy rules when the Blob would have run out of food while away.
import { ColonyState } from '../../sim/physarum/colonies/tracker.ts';
import type { PhysarumSim } from '../../sim/physarum/sim.ts';
import type { Look } from '../../app/tools.ts';
import { BLOB_AWAY_CAP_SIM_SECONDS, BLOB_AWAY_SIM_PER_REAL, BLOB_DRY_HUMIDITY, BLOB_DRY_TAU_HOURS } from '../../data/blob.ts';

export interface CatchUpState {
  look: Look;
  sim: PhysarumSim;
  /** Adds a journal entry (kind and an optional note), stamped with the current sim time. */
  log: (kind: 'dormant', note?: string) => void;
}

export interface CatchUpResult {
  /** Real milliseconds away. */
  msAway: number;
  /** Sim seconds the time away maps to (TECH 6: 1 real hour = 6 sim hours, capped at 7 sim days). */
  simAway: number;
  /** Sim seconds actually simulated (0 until the catch-up track lands). */
  simulated: number;
  /** True when the dormancy rule put the Blob into a sclerotium. */
  wentDormant: boolean;
}

/** Sim seconds a real absence maps to. */
export function awaySimSeconds(msAway: number): number {
  return Math.max(0, Math.min(BLOB_AWAY_CAP_SIM_SECONDS, (msAway / 1000) * BLOB_AWAY_SIM_PER_REAL));
}

/** Food left on the dish (nutrient units, P + C). */
export function foodLeft(sim: PhysarumSim): number {
  return sim.food.reduce((s, f) => s + f.P + f.C, 0);
}

/**
 * Applies the time away. For now: the agar dries while the player is gone, and if the Blob had no food
 * left it would have starved and dried, so every active colony becomes a sclerotium (the end state of the
 * D9 state machine: dryness 1, budget kept at scleroMassFraction of its agents).
 */
export async function catchUp(state: CatchUpState, msAway: number): Promise<CatchUpResult> {
  const { sim } = state;
  const simAway = awaySimSeconds(msAway);
  const res: CatchUpResult = { msAway, simAway, simulated: 0, wentDormant: false };
  if (simAway < 60) return res;
  // The agar dries toward its base humidity over the time away.
  sim.relaxHumidity(BLOB_DRY_HUMIDITY, 1 - Math.exp(-simAway / 3600 / BLOB_DRY_TAU_HOURS));
  const p = sim.params[0]!;
  // Starvation needs no food on the dish; drying then takes starveHours plus dryingHours from the last meal.
  if (foodLeft(sim) > 1e-3) return res;
  let changed = false;
  for (const c of sim.tracker.colonies) {
    if (c.state !== ColonyState.ACTIVE && c.state !== ColonyState.DRYING) continue;
    const hoursLeft = Math.max(0, p.starveHours - c.starveSeconds / 3600) + p.dryingHours * (1 - c.dryness);
    if (simAway / 3600 < hoursLeft) continue;
    c.state = ColonyState.SCLEROTIUM;
    c.dryness = 1;
    c.starveSeconds += simAway;
    c.massBudget = Math.max(1, c.alive * p.scleroMassFraction);
    changed = true;
  }
  if (changed) {
    res.wentDormant = true;
    state.log('dormant', 'while you were away');
  }
  return res;
}
