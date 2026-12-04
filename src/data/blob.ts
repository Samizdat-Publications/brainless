// The Blob's dish and clock (DECISIONS D-022). Pure data: the look build turns BLOB_SCENARIO into a
// PhysarumRun like any level preset, and src/modes/blob uses the calibration constants.
import D1_NETWORK from '../../qa/scenarios/d1-network.json';
import type { SpeedId } from '../app/speed.ts';
import { FREE_PLAY_OVERRIDES } from './freeplay.ts';

/** Sim seconds per step: the D1 organism's own tuning (D-020: per-hour rates were tuned at 2 s per step). */
export const BLOB_SECONDS_PER_STEP = 2;
/** Speeds the player can pick in The Blob. 1x is one sim hour per real minute (the lab clock's 1x). */
export const BLOB_SPEEDS: readonly SpeedId[] = ['pause', '1x', '10x', '100x'];
export const BLOB_DEFAULT_SPEED: SpeedId = '1x';
/** Fresh agar humidity (the D1 dish's 0.8). */
export const BLOB_START_HUMIDITY = 0.8;
/** Unwatered agar dries toward this (below dryHumidity 0.35, so a hungry, unwatered Blob dries into a sclerotium, D9). */
export const BLOB_DRY_HUMIDITY = 0.3;
/** Time constant (sim hours) of the agar drying toward BLOB_DRY_HUMIDITY. Water from the pipette sets 1 locally. */
export const BLOB_DRY_TAU_HOURS = 24;
/** Below this many living agents an active Blob encysts (the never-dies rule, D-022). */
export const BLOB_FLOOR_AGENTS = 1000;
/** Sim hours after waking before the never-dies rule can encyst it again (time to find food). */
export const BLOB_FLOOR_GRACE_HOURS = 6;
/** Real milliseconds between periodic snapshots. */
export const BLOB_SNAPSHOT_MS = 60_000;
/** Offline mapping for catch-up (TECH 6): one real hour away is six sim hours, capped at seven sim days. */
export const BLOB_AWAY_SIM_PER_REAL = 6;
export const BLOB_AWAY_CAP_SIM_SECONDS = 7 * 24 * 3600;
/** Wall-time budget of the offline catch-up (ms). Over it, the run moves to a coarser grid (D-023). */
export const BLOB_CATCHUP_BUDGET_MS = 57_000;
/** Absences shorter than this (sim seconds) are caught up on the full-resolution dish, with no time-lapse. */
export const BLOB_CATCHUP_FULL_MAX = 3600;
/** Keyframes the catch-up records for the time-lapse (rgba8 at BLOB_KEYFRAME_SIZE squared, 1 MB each). */
export const BLOB_TIMELAPSE_FRAMES = 180;
export const BLOB_KEYFRAME_SIZE = 512;

/** The Blob's dish: the D1 dish (1024 field, 90 mm, 6000-agent inoculum) with three oats; no sporulation. */
export const BLOB_SCENARIO: Record<string, unknown> = {
  ...D1_NETWORK.params,
  secondsPerStep: BLOB_SECONDS_PER_STEP,
  humidity: BLOB_START_HUMIDITY,
  overrides: {
    // Free-play calibration (src/data/freeplay.ts): it lives for days on a few oats, not hours.
    ...FREE_PLAY_OVERRIDES,
    // The Blob never dies (DESIGN 4): sporulation is terminal in the sim, so it is off on this dish.
    sporulation: 0,
    // Drying agar is not a periodic stress here: the anticipation model (level 8) measures stress against
    // humidityRef, and on a slowly drying dish that would read as a constant stress and slow the Blob.
    humidityRef: BLOB_DRY_HUMIDITY,
  },
  inoculum: { x: 0.5, y: 0.5, radius: 0.03, agents: 6000 },
  food: [
    { x: 0.66, y: 0.42, radius: 0.012, P: 60, C: 30 },
    { x: 0.38, y: 0.64, radius: 0.012, P: 60, C: 30 },
    { x: 0.42, y: 0.33, radius: 0.012, P: 60, C: 30 },
  ],
  foodNodes: [[0.66, 0.42], [0.38, 0.64], [0.42, 0.33]],
};
