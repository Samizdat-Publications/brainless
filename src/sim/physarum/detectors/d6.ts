// D6 Habituation and transfer by fusion (QA.md D6; Boisseau, Vogel and Dussutour 2016; Vogel and Dussutour 2016).
//
// The scenario runs lanes in groups. Every lane crosses a bridge to food once per session ("day"); each new day
// resets the lane (sim.resetLane) and carries the colony's habituation h over. The crossing delay of a session is
// the time from the lane's first contact with repellent agar (the bitter bridge) to its first bite of the food beyond
// it (meta.sessions, exact steps from GPU atomicMin words, times secondsPerStep).
//
// Pass when:
//   1. every lane of group `d6Trained` (default "trained") has at least `d6MinDays` (default 3) days, every day has a
//      finite delay, and the delay falls strictly from each day to the next (monotone over all its days);
//   2. on the last day, the mean delay of group `d6Fused` (default "fused": a trained piece and a naive piece fused
//      before crossing) is within `d6FusedTol` (default 0.2, relative) of the trained lanes' mean delay that day.
// Group `d6Naive` (default "naive": no bitter bridge until the last day) is reported, not judged.
// Level metrics (metricsD6): habit.delayDrop (1 - last day over first day, trained mean), habit.daysImproved
// (fewest day-to-day drops over the trained lanes), habit.fusedRatio (fused over trained on the last day).

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { asPhysarumMeta, type PhysarumMeta, type SessionRow } from './meta';

export const D6_ID = 'physarum.d6';

/** Crossing delay of a session in sim seconds: Infinity when it touched the bridge but never ate, NaN without contact. */
export function sessionDelay(s: SessionRow, secondsPerStep: number): number {
  if (s.contact < 0) return Number.NaN;
  if (s.bite < s.contact) return s.bite < 0 ? Number.POSITIVE_INFINITY : 0;
  return (s.bite - s.contact) * secondsPerStep;
}

export interface D6Lane { lane: number; delays: number[]; monotone: boolean; drops: number }

export interface D6Measure {
  trained: D6Lane[];
  fused: D6Lane[];
  naive: D6Lane[];
  /** Mean last-day delay of the trained and fused lanes (s). */
  trainedLast: number;
  fusedLast: number;
  /** fusedLast / trainedLast. */
  fusedRatio: number;
  /** 1 - trained mean last-day delay / trained mean first-day delay. */
  delayDrop: number;
  /** Fewest day-to-day drops over the trained lanes. */
  daysImproved: number;
}

const groupLanes = (meta: PhysarumMeta, name: string): number[] => meta.lanes?.groups.find((g) => g.name === name)?.lanes ?? [];

function laneDelays(meta: PhysarumMeta, lane: number, sps: number): D6Lane {
  const delays = (meta.sessions ?? []).filter((s) => s.lane === lane).sort((a, b) => a.day - b.day).map((s) => sessionDelay(s, sps));
  let drops = 0;
  let monotone = delays.length > 0 && delays.every((d) => Number.isFinite(d));
  for (let i = 1; i < delays.length; i++) {
    if ((delays[i] ?? NaN) < (delays[i - 1] ?? NaN)) drops++;
    else monotone = false;
  }
  return { lane, delays, monotone, drops };
}

const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Number.NaN);

export function measureD6(meta: PhysarumMeta, p: Readonly<Record<string, unknown>>): D6Measure {
  const sps = meta.secondsPerStep ?? 2;
  const name = (k: string, d: string): string => (typeof p[k] === 'string' ? (p[k] as string) : d);
  const trained = groupLanes(meta, name('d6Trained', 'trained')).map((l) => laneDelays(meta, l, sps));
  const fused = groupLanes(meta, name('d6Fused', 'fused')).map((l) => laneDelays(meta, l, sps));
  const naive = groupLanes(meta, name('d6Naive', 'naive')).map((l) => laneDelays(meta, l, sps));
  const last = (ls: D6Lane[]): number => mean(ls.map((l) => l.delays[l.delays.length - 1] ?? NaN));
  const trainedLast = last(trained);
  const fusedLast = last(fused);
  const trainedFirst = mean(trained.map((l) => l.delays[0] ?? NaN));
  return {
    trained, fused, naive, trainedLast, fusedLast,
    fusedRatio: fusedLast / trainedLast,
    delayDrop: 1 - trainedLast / trainedFirst,
    daysImproved: trained.length ? Math.min(...trained.map((l) => l.drops)) : 0,
  };
}

/** The level 7 medal metrics (src/data/levels/types.ts). */
export function metricsD6(m: D6Measure): Record<'habit.delayDrop' | 'habit.daysImproved' | 'habit.fusedRatio', number> {
  return { 'habit.delayDrop': m.delayDrop, 'habit.daysImproved': m.daysImproved, 'habit.fusedRatio': m.fusedRatio };
}

const min = (s: number): string => (Number.isFinite(s) ? `${(s / 60).toFixed(1)}` : String(s));

export function detectD6(input: DetectorInput): DetectorResult {
  const meta = asPhysarumMeta(input.meta);
  if (!meta) return { passed: false, value: 0, detail: 'no physarum meta' };
  const p = input.params;
  const minDays = typeof p.d6MinDays === 'number' ? p.d6MinDays : 3;
  const tol = typeof p.d6FusedTol === 'number' ? p.d6FusedTol : 0.2;
  const m = measureD6(meta, p);
  if (m.trained.length === 0) return { passed: false, value: 0, detail: 'no trained lanes' };
  const habituated = m.trained.every((l) => l.monotone && l.delays.length >= minDays);
  const transferred = m.fused.length > 0 && Number.isFinite(m.fusedRatio) && Math.abs(m.fusedRatio - 1) <= tol;
  const fmt = (l: D6Lane): string => `lane ${l.lane} [${l.delays.map(min).join(', ')}]`;
  const detail = `delays in sim min: trained ${m.trained.map(fmt).join('; ')}${m.trained.some((l) => !l.monotone) ? ' (not monotone)' : ''}; `
    + `fused ${m.fused.map(fmt).join('; ')}; naive ${m.naive.map(fmt).join('; ')}; `
    + `last day fused/trained ${Number.isFinite(m.fusedRatio) ? m.fusedRatio.toFixed(2) : String(m.fusedRatio)} (tolerance ${tol}); `
    + `delay drop ${Number.isFinite(m.delayDrop) ? m.delayDrop.toFixed(2) : String(m.delayDrop)}; `
    + `h by day ${m.trained.map((l) => (meta.sessions ?? []).filter((s) => s.lane === l.lane).map((s) => s.h.toFixed(2)).join('/')).join(', ')}`;
  if (typeof p.debugAsciiLane === 'number' && input.data) {
    // Debug aid: the readback (density, N/4, max pooled) of one lane as text, 2 x 4 readback cells per character.
    const f = new Float32Array(input.data);
    const w = Math.round(Math.sqrt(f.length)); const side = meta.lanes?.side ?? 1; const t = w / side;
    const lane = p.debugAsciiLane; const ox = (lane % side) * t; const oy = Math.floor(lane / side) * t;
    const rows: string[] = [];
    for (let y = 0; y < t; y += 8) {
      let r = '';
      for (let x = 0; x < t; x += 4) { const v = f[(oy + y) * w + ox + x] ?? 0; r += v > 1 ? '#' : v > 0.3 ? '+' : v > 0.05 ? '.' : ' '; }
      rows.push(r);
    }
    return { passed: false, value: 0, detail: `${detail} | ascii/${rows.join('/')}` };
  }
  const dbg = p.debugMeta === true ? ` | sessions ${JSON.stringify(meta.sessions)} | colonies ${meta.colonies.map((c) => `#${c.id}(${Math.round(c.alive)}a,b${Math.round(c.massBudget)},h${c.h.toFixed(2)},@${c.cx.toFixed(2)},${c.cy.toFixed(2)})`).join(' ')}` : '';
  return { passed: habituated && transferred, value: Number.isFinite(m.fusedRatio) ? m.fusedRatio : 0, detail: detail + dbg };
}
