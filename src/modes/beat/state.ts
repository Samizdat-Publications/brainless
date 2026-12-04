// Beat the Mold (D-018, PLAN M4 task 10): mode state and lifecycle. The mold grows its own network on
// the Tokyo dish (the Tokyo experiment's scenario with consolidation) while the player draws one on
// the notebook map (BeatLayer.tsx). Both are scored with scoreNetwork on TL_MST, MD_MST and FT; the
// mold on its visible extracted network at hour 26, exactly what the D3 detector reads.
// M8 (backlog M9): the same game on any Map Lab region. The dish is the region's Map Lab dish (the Tokyo
// scenario's settings with the region's towns and light, D-021), read at the same step from its
// consolidation's highways measure; bests are kept per region.
import { effect, signal } from '@preact/signals';
import { h } from 'preact';
import type { Graph } from '../../analysis/graph.ts';
import type { NetworkScore } from '../../analysis/metrics.ts';
import { mode, resultsSlot, hud } from '../../app/state.ts';
import { getLook, onDishFrame, setSpeed, showToast, startBeatDish } from '../../app/shell.ts';
import type { Look } from '../../app/tools.ts';
import { simRateFor } from '../../app/speed.ts';
import D3_TOKYO from '../../../qa/scenarios/d3-tokyo.json';
import { compare, hasEdge, largestLinked, mergeBests, parseBests, reachedTowns, scorePlayer, verdict, type BestKey, type Bests, type Comparison, type Edge } from './score.ts';
import { regionBeatMap, tokyoBeatMap, type BeatMap } from './context.ts';
import { mapForRegion } from '../../maplab/regions.ts';
import { ResultsPlate } from './ResultsPlate.tsx';

/** The step the D3 detector reads the network at (26 sim hours at 15.6 s per step). */
export const MOLD_TICKS = D3_TOKYO.ticks;
export const MOLD_HOURS = (D3_TOKYO.ticks * D3_TOKYO.params.secondsPerStep) / 3600;

export type Phase = 'drawing' | 'sealed' | 'results';
export interface MoldResult { score: NetworkScore; graph: Graph; reached: number; step: number }
export interface BeatResult { map: BeatMap; you: NetworkScore; mold: MoldResult; edges: Edge[]; cmp: Comparison; verdict: string; bests: Bests; improved: BestKey[] }

export const beat = {
  /** The map being played: Tokyo, or a Map Lab region. */
  map: signal<BeatMap>(tokyoBeatMap()),
  edges: signal<Edge[]>([]),
  /** Town the pen is resting on (the next click lays track from here). */
  pending: signal<number | null>(null),
  phase: signal<Phase>('drawing'),
  /** Mold progress in sim hours (for the page's status line). */
  moldHours: signal(0),
  mold: signal<MoldResult | null>(null),
  result: signal<BeatResult | null>(null),
  /** True after the player asks to fast forward (the dish runs at 1000x in harness order). */
  fastForwarding: signal(false),
};

/** Personal bests per map: Tokyo keeps its original slot; a region's sits under its map id. */
export const bestsSlot = (key: string): string => (key === 'tokyo' ? 'brainless.beat.tokyo.v1' : `brainless.beat.region.${key}.v1`);
export function loadBests(key: string = beat.map.value.key): Bests {
  try { return parseBests(window.localStorage.getItem(bestsSlot(key))); } catch { return { runs: 0 }; }
}
function saveBests(b: Bests, key: string): void {
  try { window.localStorage.setItem(bestsSlot(key), JSON.stringify(b)); } catch { /* private window or blocked storage */ }
}

// ---------- the pen ----------
const history: Edge[][] = [];
function commit(next: Edge[]): void { history.push(beat.edges.value); if (history.length > 200) history.shift(); beat.edges.value = next; }
export const canEdit = (): boolean => beat.phase.value === 'drawing';

export function addEdge(a: number, b: number): void {
  const n = beat.map.value.towns.length;
  if (!canEdit() || a === b || a < 0 || b < 0 || a >= n || b >= n || hasEdge(beat.edges.value, a, b)) return;
  commit([...beat.edges.value, [a, b] as const]);
}
export function removeEdge(i: number): void {
  if (!canEdit() || i < 0 || i >= beat.edges.value.length) return;
  commit(beat.edges.value.filter((_, j) => j !== i));
}
export function undo(): void { if (canEdit() && history.length) beat.edges.value = history.pop()!; beat.pending.value = null; }
export function clearAll(): void { if (canEdit() && beat.edges.value.length) commit([]); beat.pending.value = null; }
export const isConnected = (): boolean => largestLinked(beat.edges.value, beat.map.value.towns.length) === beat.map.value.towns.length;

// ---------- lifecycle ----------
let attempt = 0;
let unFrame: (() => void) | null = null;

/**
 * Menu entry: a fresh dish and the notebook map. With no region it is Tokyo; with a Map Lab region token
 * the player draws over that region's towns against the mold grown on its Map Lab dish. The last drawing
 * stays on the page when the map is the same; a new map starts a blank page.
 */
export async function startBeat(region?: string | null): Promise<void> {
  attempt++;
  unFrame?.(); unFrame = null;
  let bm = tokyoBeatMap();
  if (region) {
    try { bm = regionBeatMap(await mapForRegion(region), region); } catch (e) { showToast(`That region could not be drawn: ${e instanceof Error ? e.message : String(e)}`); return; }
  }
  if (bm.key !== beat.map.value.key) { beat.edges.value = []; history.length = 0; }
  beat.map.value = bm;
  beat.phase.value = 'drawing';
  beat.pending.value = null;
  beat.mold.value = null;
  beat.result.value = null;
  beat.moldHours.value = 0;
  reading = false; ourCap = -1; natCap = 160; stepDebt = 0; pumping = false;
  beat.fastForwarding.value = false;
  const l = await startBeatDish(attempt, bm.token);
  if (!l) return;
  unFrame = onDishFrame(frame);
}

/** The player hands in a connected network; the mold may still be growing. */
export function seal(): void {
  if (beat.phase.value !== 'drawing' || !isConnected()) return;
  beat.pending.value = null;
  beat.phase.value = 'sealed';
  if (beat.mold.value) finish();
}

/** Back to the pen from a sealed network the mold has not finished against. */
export function unseal(): void { if (beat.phase.value === 'sealed') beat.phase.value = 'drawing'; }

/**
 * Runs the mold to hour 26 at the top speed. The dish is held at each consolidation point until that
 * consolidation is back (frame below), as the harness does, so the result matches the D3 detector's:
 * free-running 1000x outruns the consolidation worker and leaves the Tokyo network unpruned.
 */
export function fastForward(): void {
  if (beat.mold.value || mode.value !== 'beat') return;
  beat.fastForwarding.value = true;
  if (hud.speed.value !== '1000x') setSpeed('1000x');
}

let reading = false;
/** The shell's adapted step cap, and the value this mode last wrote over it. */
let natCap = 160; let ourCap = -1;

/** Region dishes: steps owed to the pump and whether a runSteps call is in flight. */
let stepDebt = 0; let pumping = false;
const PUMP_MAX = 400;

function frame(l: Look, dt = 0): void {
  if (mode.value !== 'beat') return;
  beat.moldHours.value = Math.min(MOLD_HOURS, l.sim.simSeconds / 3600);
  if (beat.mold.value || reading) return;
  const left = MOLD_TICKS - l.sim.stepIndex;
  if (beat.map.value.token) {
    // A Map Lab region steps in harness order through runSteps, as Map Lab itself does (its consolidation
    // every 40 steps is awaited inside the call); holding the free-running loop at each one instead left
    // every readback waiting on a frame and the dish crawled.
    l.externalStepping = true;
    if (left > 0 || pumping) {
      const sps = l.sim.params[0]?.secondsPerStep ?? 2;
      if (hud.speed.value === 'pause') stepDebt = 0;
      else stepDebt = Math.min(PUMP_MAX, stepDebt + (simRateFor(hud.speed.value) * dt) / sps);
      const n = Math.min(Math.floor(stepDebt), left);
      if (!pumping && n > 0) {
        stepDebt -= n; pumping = true;
        void l.runSteps(n, { keepHistory: true }).catch(() => {}).finally(() => { pumping = false; });
      }
      return;
    }
  } else if (l.maxSpf !== ourCap) natCap = l.maxSpf; // the shell re-adapted it this second
  if (left > 0) {
    // Harness order at any speed: the next frame's steps stop at the next consolidation point (and at
    // the detector's step), and the dish holds there while a consolidation is in flight.
    const c = l.consolidation;
    const due = c ? c.stepsUntilDue(l.sim) : Infinity;
    const hold = !!c && c.busy && due === 0;
    const speedPaused = hud.speed.value === 'pause';
    if (!speedPaused) l.paused = hold;
    ourCap = Math.max(1, Math.min(natCap, left, due > 0 ? due : natCap));
    l.maxSpf = ourCap;
    return;
  }
  // Hour 26: stop the dish and read the network the way D3 does, from a consolidation taken now.
  reading = true;
  beat.fastForwarding.value = false;
  setSpeed('pause');
  l.paused = true;
  void (async () => {
    try {
      await l.consolidation?.settle();
      if (!l.live || l.live.step < MOLD_TICKS) await l.consolidation?.start(l.sim);
      const live = l.live;
      if (!live || mode.value !== 'beat' || getLook() !== l) return;
      beat.mold.value = { score: live.score, graph: live.graph, reached: reachedTowns(live.graph), step: live.step };
      beat.moldHours.value = MOLD_HOURS;
      if (beat.phase.value === 'sealed') finish();
    } finally {
      reading = false;
      if (!beat.map.value.token) { l.maxSpf = natCap; ourCap = -1; }
    }
  })();
}

function finish(): void {
  const mold = beat.mold.value;
  if (!mold) return;
  const edges = beat.edges.value;
  const bm = beat.map.value;
  const you = scorePlayer(edges, bm.towns);
  const cmp = compare(you, mold.score);
  const { next, improved } = mergeBests(loadBests(bm.key), you, cmp.wins.length);
  saveBests(next, bm.key);
  const r: BeatResult = { map: bm, you, mold, edges, cmp, verdict: verdict(cmp), bests: next, improved };
  beat.result.value = r;
  beat.phase.value = 'results';
  resultsSlot.value = h(ResultsPlate, { r });
}

// Leaving the mode (Esc, the Notebook button) stops listening to the dish.
effect(() => {
  const on = mode.value === 'beat';
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('bl-mode-beat', on);
  if (!on && unFrame) { unFrame(); unFrame = null; beat.pending.value = null; }
});

declare global { interface Window { __BEAT__?: Record<string, unknown> } }
if (typeof window !== 'undefined') window.__BEAT__ = { beat, hud, startBeat, seal, MOLD_TICKS, MOLD_HOURS };
