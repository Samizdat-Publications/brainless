// Offline catch-up (PLAN M7 task 3, DECISIONS D-009 and D-023). On load the Blob mode computes the real
// time away since the last snapshot and calls catchUp(state, msAway) before the dish steps again.
//
// The time away maps to sim time (TECH 6: one real hour is six sim hours, capped at seven sim days).
//  - Under BLOB_CATCHUP_FULL_MAX it simply runs on the full dish (look.runSteps, harness order).
//  - Otherwise the dish is copied into a coarse dish (rescale.ts: field size / 2, agents / 4, 4 s per step,
//    every parameter rewritten for the new cells and clock), run there in 100-step submits awaited with
//    onSubmittedWorkDone (far under the Windows 2 s GPU watchdog), with the same keeper rules as the live
//    mode (agar drying, status, the never-dies rule), and then upsampled back into the full dish. If the
//    projected wall time passes the budget the run moves on to a coarser dish (/ 4) mid-way; past 1.5 times
//    the budget it stops and the rest of the time away only dries the agar.
//  - Keyframes of the coarse run (thickness export plus food left) feed the "while you were away"
//    time-lapse (timelapse.ts); notable moments become journal entries at their sim times.
//  - Absences beyond the cap: after the simulated week the agar has dried out, so the Blob encysts.
import { captureGpu } from '../../core/save/index.ts';
import { PhysarumSim } from '../../sim/physarum/sim.ts';
import { ColonyState } from '../../sim/physarum/colonies/tracker.ts';
import { scaleParams, transferState } from '../../sim/physarum/rescale.ts';
import type { Params } from '../../sim/physarum/params.ts';
import type { Look } from '../../app/tools.ts';
import {
  BLOB_AWAY_CAP_SIM_SECONDS, BLOB_AWAY_SIM_PER_REAL, BLOB_CATCHUP_BUDGET_MS, BLOB_CATCHUP_FULL_MAX, BLOB_DRY_HUMIDITY, BLOB_DRY_TAU_HOURS,
  BLOB_FLOOR_AGENTS, BLOB_FLOOR_GRACE_HOURS, BLOB_KEYFRAME_SIZE, BLOB_TIMELAPSE_FRAMES,
} from '../../data/blob.ts';
import { encystAll, neverDiesCheck, statusOf, type BlobStatus } from './rules.ts';
import { KeyframeStore, type Keyframe } from './timelapse.ts';

export type CatchUpEventKind = 'dormant' | 'revived' | 'found' | 'finished' | 'hungry';

export interface CatchUpProgress {
  phase: 'prepare' | 'run' | 'return';
  /** Sim seconds simulated so far and in total. */
  simDone: number;
  simTotal: number;
  elapsedMs: number;
  /** Coarse factor in use (2: half the field size; 4: a quarter). */
  k: number;
}

export interface CatchUpState {
  look: Look;
  sim: PhysarumSim;
  /** Adds a journal entry stamped with `simSeconds` (default: the current sim time). */
  log: (kind: CatchUpEventKind, note?: string, simSeconds?: number) => void;
  /** Sim seconds since the Blob last woke (born, revived or imported), for the never-dies grace. */
  sinceWake?: number;
  onProgress?: (p: CatchUpProgress) => void;
  /** QA: called after every colony update with the dish and its agent multiplier (k^2). */
  trace?: (sim: PhysarumSim, agentScale: number) => void;
  /** Wall-time budget in ms (default BLOB_CATCHUP_BUDGET_MS). */
  budgetMs?: number;
  /** Keyframes to record (default BLOB_TIMELAPSE_FRAMES; 0 = none). */
  frames?: number;
  /** Coarse factor to start on: 2 (default) or 4; 1 runs the whole absence on the full dish (QA fidelity check). */
  k?: number;
}

export interface CatchUpNote { simSeconds: number; kind: CatchUpEventKind; note?: string }

export interface CatchUpResult {
  /** Real milliseconds away. */
  msAway: number;
  /** Sim seconds the time away maps to (TECH 6: 1 real hour = 6 sim hours, capped at 7 sim days). */
  simAway: number;
  /** Sim seconds actually simulated. */
  simulated: number;
  /** Sim time when the absence began and ended (the dish clock). */
  simStart: number;
  simEnd: number;
  /** True when the Blob went dormant during the absence. */
  wentDormant: boolean;
  /** How it was simulated. */
  mode: 'none' | 'full' | 'coarse';
  /** Coarse factor at the end of the run (1 = full resolution). */
  k: number;
  /** Wall time of the catch-up (ms), and of the coarse stepping alone. */
  wallMs: number;
  runMs: number;
  /** True when the time budget cut the run short. */
  truncated: boolean;
  /** Sim seconds the clock was moved on without stepping, the Blob asleep (nothing moves in a sclerotium). */
  slept: number;
  /** True when the absence was longer than the cap. */
  overCap: boolean;
  /** Food eaten while away (nutrient units, P + C). */
  eaten: number;
  /** Status before and after. */
  before: BlobStatus;
  after: BlobStatus;
  /** Moments of the absence (also logged to the journal). */
  notes: CatchUpNote[];
  /** Keyframes for the time-lapse (null when none were recorded). The caller owns and destroys it. */
  keyframes: KeyframeStore | null;
}

/** Sim seconds a real absence maps to, uncapped. */
export function awaySimUncapped(msAway: number): number { return Math.max(0, (msAway / 1000) * BLOB_AWAY_SIM_PER_REAL); }

/** Sim seconds a real absence maps to. */
export function awaySimSeconds(msAway: number): number { return Math.min(BLOB_AWAY_CAP_SIM_SECONDS, awaySimUncapped(msAway)); }

/** Food left on the dish (nutrient units, P + C). */
export function foodLeft(sim: PhysarumSim): number {
  return sim.food.reduce((s, f) => s + f.P + f.C, 0);
}

/**
 * The live mode's rules, applied after every colony update of the away run: agar drying, status changes,
 * the never-dies rule (agent floor scaled to the dish), first bites and finished oats.
 */
class Keeper {
  private lastRelax: number;
  private lastStatus: BlobStatus;
  private wokeAt: number;
  private readonly found = new Set<number>();
  private readonly finished = new Set<number>();
  readonly notes: CatchUpNote[] = [];
  floor: number;

  constructor(sim: PhysarumSim, sinceWake: number, private readonly log: CatchUpState['log']) {
    this.lastRelax = sim.simSeconds;
    this.lastStatus = statusOf(sim);
    this.asleep = this.lastStatus === 'dormant';
    this.asleepSince = sim.simSeconds;
    this.wokeAt = sim.simSeconds - sinceWake;
    this.floor = BLOB_FLOOR_AGENTS;
    for (const f of sim.food) {
      if (f.firstBite >= 0) this.found.add(f.id);
      if (f.P0 + f.C0 > 0 && f.P + f.C <= 1e-6) this.finished.add(f.id);
    }
  }

  /** True from a dormant note until the Blob wakes (one note per sleep, however the pieces flicker). */
  asleep = false;
  /** Sim time it last fell asleep. */
  asleepSince = 0;

  private note(kind: CatchUpEventKind, t: number, note?: string): void {
    if (kind === 'dormant') { if (this.asleep) return; this.asleep = true; this.asleepSince = t; }
    if (kind === 'revived') this.asleep = false;
    this.notes.push({ simSeconds: t, kind, ...(note ? { note } : {}) });
    this.log(kind, note, t);
  }

  after(sim: PhysarumSim): void {
    const t = sim.simSeconds;
    const dtH = (t - this.lastRelax) / 3600;
    if (dtH > 0) { sim.relaxHumidity(BLOB_DRY_HUMIDITY, 1 - Math.exp(-dtH / BLOB_DRY_TAU_HOURS)); this.lastRelax = t; }
    // Nobody waters it while you are away: the agar under a sclerotium stays dry (the never-dies paint, kept
    // up), so the base agar, still above wetHumidity in its first half day, cannot wake it to starve again.
    // Once it sleeps it stays asleep until someone waters it: a piece the labeling relabels as new, or a
    // merge with one (merges take the most active state), would otherwise wake it to starve in its grace.
    if (this.asleep) encystAll(sim);
    const lw = sim.size / 8;
    for (const c of sim.tracker.colonies) {
      if (c.alive > 0 && c.state === ColonyState.SCLEROTIUM) sim.paint({ channel: 'humidity', shape: { circle: [c.cx / lw, c.cy / lw, 0.09] }, value: BLOB_DRY_HUMIDITY, mode: 'set' });
    }
    const sps = sim.params[0]!.secondsPerStep;
    for (const f of sim.food) {
      if (f.firstBite >= 0 && !this.found.has(f.id)) { this.found.add(f.id); this.note('found', Math.min(t, f.firstBite * sps)); }
      if (f.P0 + f.C0 > 0 && f.P + f.C <= 1e-6 && !this.finished.has(f.id)) { this.finished.add(f.id); this.note('finished', t); }
    }
    const st = statusOf(sim);
    if (st !== this.lastStatus) {
      if (st === 'dormant') this.note('dormant', t);
      else if (st === 'reviving' && this.lastStatus === 'dormant') { this.note('revived', t); this.wokeAt = t; }
      else if (st === 'hungry' && this.lastStatus === 'active') this.note('hungry', t);
    }
    this.lastStatus = st;
    if (neverDiesCheck(sim, st, this.floor, t - this.wokeAt, BLOB_FLOOR_GRACE_HOURS * 3600)) {
      this.lastStatus = 'dormant';
      this.note('dormant', t, 'too hungry to keep moving');
    }
  }

  /** Re-reads the status after a change of dish (the coarse factor), without logging. */
  resync(sim: PhysarumSim): void { this.lastStatus = statusOf(sim); }
}

/** A coarse copy of the dish for factor k (empty: transferState fills it). */
function coarseDish(device: GPUDevice, full: PhysarumSim, fullParams: readonly Params[], k: number): PhysarumSim {
  return new PhysarumSim(device, {
    size: full.size / k, capacity: Math.ceil(full.agents.capacity / (k * k)), seed: 101 + k,
    params: scaleParams(fullParams[0]!, k), humidity: 0.8, labelThreshold: full.labelThreshold,
  });
}

const foodState = (sim: PhysarumSim) => Float32Array.from(sim.food, (f) => (f.P0 + f.C0 > 0 ? (f.P + f.C) / (f.P0 + f.C0) : 0));

/** Applies the time away (see the file header). The dish on screen redraws only twice a second meanwhile. */
export async function catchUp(state: CatchUpState, msAway: number): Promise<CatchUpResult> {
  const draw = state.look.minDrawInterval;
  state.look.minDrawInterval = Math.max(draw, 0.5);
  try { return await run(state, msAway); } finally { state.look.minDrawInterval = draw; }
}

async function run(state: CatchUpState, msAway: number): Promise<CatchUpResult> {
  const { look } = state;
  const full = look.sim;
  const device = look.device;
  const t0 = performance.now();
  const raw = awaySimUncapped(msAway);
  const simAway = awaySimSeconds(msAway);
  const simStart = full.simSeconds;
  const res: CatchUpResult = {
    msAway, simAway, simulated: 0, simStart, simEnd: simStart, wentDormant: false, mode: 'none', k: 1, wallMs: 0, runMs: 0,
    truncated: false, slept: 0, overCap: raw > BLOB_AWAY_CAP_SIM_SECONDS + 3600, eaten: 0, before: statusOf(full), after: statusOf(full), notes: [], keyframes: null,
  };
  if (simAway < 60) return res;
  const food0 = foodLeft(full);
  const keeper = new Keeper(full, state.sinceWake ?? Infinity, state.log);
  const progress = (p: Omit<CatchUpProgress, 'elapsedMs' | 'simTotal'>) => state.onProgress?.({ ...p, simTotal: simAway, elapsedMs: performance.now() - t0 });

  if (simAway < BLOB_CATCHUP_FULL_MAX || state.k === 1) {
    // Short absence: the full dish itself, in harness order.
    res.mode = 'full';
    const sps = full.params[0]!.secondsPerStep;
    const target = full.stepIndex + Math.round(simAway / sps);
    while (full.stepIndex < target) {
      await look.runSteps(Math.min(600, target - full.stepIndex), { keepHistory: true, onUpdate: () => { keeper.after(full); state.trace?.(full, 1); } });
      progress({ phase: 'run', simDone: full.simSeconds - simStart, k: 1 });
    }
  } else {
    res.mode = 'coarse';
    progress({ phase: 'prepare', simDone: 0, k: state.k ?? 2 });
    const fullParams = full.params.map((p) => ({ ...p }));
    const fullEntries = await captureGpu(device, full.persistBuffers());
    let k = state.k ?? 2;
    let coarse = coarseDish(device, full, fullParams, k);
    await transferState(device, full, coarse, { dstParams: [scaleParams(fullParams[0]!, k)], srcEntries: fullEntries, seed: 3 });
    keeper.floor = BLOB_FLOOR_AGENTS / (k * k);
    keeper.resync(coarse);
    const nFrames = state.frames ?? BLOB_TIMELAPSE_FRAMES;
    const store = nFrames > 1 ? new KeyframeStore(device, BLOB_KEYFRAME_SIZE, nFrames) : null;
    const kfEvery = simAway / Math.max(1, nFrames - 1);
    let nextKf = simStart;
    const simEnd = simStart + simAway;
    const captureKf = () => {
      if (!store) return;
      const enc = device.createCommandEncoder();
      coarse.encodeExport(enc);
      store.capture(enc, coarse.thickness, { simSeconds: coarse.simSeconds, food: foodState(coarse), dormant: statusOf(coarse) === 'dormant' } satisfies Keyframe);
      device.queue.submit([enc.finish()]);
      nextKf += kfEvery;
    };
    captureKf();
    const budget = state.budgetMs ?? BLOB_CATCHUP_BUDGET_MS;
    const tRun = performance.now();
    const prepMs = tRun - t0;
    let lastProgress = 0;
    while (coarse.simSeconds < simEnd - 1) {
      const sps = coarse.params[0]!.secondsPerStep;
      // Asleep for a settled sim hour: nobody waters it while you are away, so it sleeps to the end. A
      // sclerotium does not move, eat or die, so the clock moves on without stepping; the agar keeps drying
      // (the keeper relaxes humidity over the skipped time) and the time-lapse repeats the sleeping picture.
      if (keeper.asleep && coarse.simSeconds - keeper.asleepSince >= 3600) {
        const t0s = coarse.simSeconds;
        if (store) {
          while (nextKf < simEnd - 1 && store.frames.length < nFrames - 1) {
            store.repeat({ simSeconds: nextKf, food: foodState(coarse), dormant: true });
            nextKf += kfEvery;
          }
        }
        coarse.advanceClock((simEnd - coarse.simSeconds) / sps);
        keeper.after(coarse);
        res.slept = coarse.simSeconds - t0s;
        break;
      }
      const toEnd = Math.ceil((simEnd - coarse.simSeconds) / sps);
      const toKf = store && !store.full ? Math.max(1, Math.ceil((nextKf - coarse.simSeconds) / sps)) : Infinity;
      const n = Math.max(1, Math.min(100, toEnd, toKf));
      const enc = device.createCommandEncoder();
      coarse.encodeSteps(enc, n);
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      await coarse.update({ labelEverySteps: 100 });
      keeper.after(coarse);
      state.trace?.(coarse, k * k);
      if (store && !store.full && coarse.simSeconds >= nextKf - 1) captureKf();
      const now = performance.now();
      const done = coarse.simSeconds - simStart;
      if (now - lastProgress > 100) { lastProgress = now; progress({ phase: 'run', simDone: done, k }); }
      // Time budget: project the rest from the pace so far; move to a coarser dish once if it will not fit.
      // Never with the Blob asleep: a thinned sclerotium (thin strands lose density by k per halving) falls
      // under the labeling threshold at / 4, its colony is lost and its agents starve; and sleeping is cheap.
      const elapsed = now - tRun;
      if (k < 4 && !keeper.asleep && elapsed > 8000 && done > 0 && prepMs + (elapsed * simAway) / done > budget) {
        const next = coarseDish(device, full, fullParams, 4);
        await transferState(device, coarse, next, { dstParams: [scaleParams(fullParams[0]!, 4)], seed: 5 });
        coarse.destroy();
        coarse = next; k = 4;
        keeper.floor = BLOB_FLOOR_AGENTS / 16;
        keeper.resync(coarse);
      }
      if (prepMs + elapsed > budget * 1.5) { res.truncated = true; break; }
    }
    if (store && !store.full && store.frames[store.frames.length - 1]!.simSeconds < coarse.simSeconds - 1) captureKf();
    res.runMs = performance.now() - tRun;
    progress({ phase: 'return', simDone: coarse.simSeconds - simStart, k });
    // Back into the full dish (its own rim and parameters), then a minute of full-resolution steps so the
    // density and trail fields settle around the upsampled agents before anyone looks.
    await transferState(device, coarse, full, { dstParams: fullParams, dstBase: fullEntries, seed: 9 });
    coarse.destroy();
    await look.runSteps(30, { keepHistory: false });
    const rest = simEnd - full.simSeconds;
    if (rest > 60) full.relaxHumidity(BLOB_DRY_HUMIDITY, 1 - Math.exp(-rest / 3600 / BLOB_DRY_TAU_HOURS));
    res.k = k;
    res.keyframes = store;
  }
  res.simEnd = full.simSeconds;
  res.simulated = full.simSeconds - simStart;
  if (res.overCap) {
    // Weeks past the cap: the agar has dried out, so whatever was still moving encysts.
    encystAll(full);
    full.relaxHumidity(BLOB_DRY_HUMIDITY, 1);
    const weeks = Math.max(1, Math.round(raw / BLOB_AWAY_SIM_PER_REAL / (7 * 86400)));
    keeper.notes.push({ simSeconds: full.simSeconds, kind: 'dormant', note: `the agar dried out over ${weeks} ${weeks === 1 ? 'week' : 'weeks'}` });
    state.log('dormant', keeper.notes[keeper.notes.length - 1]!.note, full.simSeconds);
  }
  full.syncTable();
  res.notes = keeper.notes;
  res.after = statusOf(full);
  res.wentDormant = res.after === 'dormant' && res.before !== 'dormant';
  res.eaten = Math.max(0, food0 - foodLeft(full));
  res.wallMs = performance.now() - t0;
  return res;
}
