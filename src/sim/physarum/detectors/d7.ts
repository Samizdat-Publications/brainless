// D7 Anticipation (QA.md D7; Saigusa, Tero, Nakagaki and Kuramoto 2008, Physical Review Letters).
//
// Lanes of group `d7Trained` (default "trained") get a train of periodic cold and dry pulses; lanes of `d7Control`
// (default "control") never do. Locomotion is the mean distance moved per agent-step per lane (meta.speedHistory,
// measureSpeed on). For each trained lane the ratio r(t) = its speed over the control lanes' mean speed is smoothed
// over `d7SmoothSteps` (default 150). After the first pulse train (pulses at most 1.5 intervals apart, at least 2),
// the expected times are E_k = last pulse + k * interval for k = 1..`d7Cycles` (default 2). At each E_k:
//   dip_k = 1 - min r within plus or minus `d7Window` (default 0.2) intervals of E_k
//               / median r over the rest of the cycle around E_k (plus or minus half an interval).
// A lane passes when some dip_k is at least `d7MinDip` (default 0.15); D7 passes when every trained lane does.
// Recall (gold medal, reported): when a later train holds a single pulse, its dip one interval later.
// Level metrics (metricsD7): anticipate.hitRate (share of the judged expected times with a dip), anticipate.recall.

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { asPhysarumMeta, type PhysarumMeta, type SpeedEntry } from './meta';

export const D7_ID = 'physarum.d7';

export interface D7Options { window: number; minDip: number; cycles: number; smoothSteps: number }

/** Pulse starts grouped into trains: consecutive starts at most 1.5 times the first interval (first two starts) apart. */
export function pulseTrains(starts: readonly number[]): number[][] {
  const s = [...new Set(starts)].sort((a, b) => a - b);
  if (s.length === 0) return [];
  const tau0 = s.length >= 2 ? (s[1] ?? 0) - (s[0] ?? 0) : Infinity;
  const trains: number[][] = [[s[0]!]];
  for (let i = 1; i < s.length; i++) {
    const t = s[i]!;
    if (t - (s[i - 1] ?? t) <= 1.5 * tau0) trains[trains.length - 1]!.push(t);
    else trains.push([t]);
  }
  return trains;
}

/** Smoothed ratio series of one lane against the mean of the control lanes: [t, r][]. */
export function ratioSeries(hist: readonly SpeedEntry[], lane: number, control: readonly number[], smoothSteps: number): [number, number][] {
  const raw: [number, number][] = [];
  for (const e of hist) {
    const c = control.reduce((a, l) => a + (e.v[l] ?? 0), 0) / Math.max(1, control.length);
    const v = e.v[lane] ?? 0;
    if (c > 0 && v > 0) raw.push([e.t, v / c]);
  }
  const out: [number, number][] = [];
  let j0 = 0; let sum = 0;
  for (let i = 0; i < raw.length; i++) {
    const [t, r] = raw[i]!;
    sum += r;
    while ((raw[j0]?.[0] ?? t) < t - smoothSteps) { sum -= raw[j0]![1]; j0++; }
    // Centered: shift the trailing average back by half its span.
    out.push([t - smoothSteps / 2, sum / (i - j0 + 1)]);
  }
  return out;
}

const median = (xs: number[]): number => {
  if (!xs.length) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] ?? NaN) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
};

/** Dip of a ratio series at time e: 1 - min within plus or minus w around e over the median of the rest of the cycle. */
export function dipAt(series: readonly [number, number][], e: number, tau: number, window: number): number {
  const w = window * tau;
  const inWin = series.filter(([t]) => Math.abs(t - e) <= w).map(([, r]) => r);
  const rest = series.filter(([t]) => Math.abs(t - e) > w && Math.abs(t - e) <= tau / 2).map(([, r]) => r);
  if (!inWin.length || rest.length < 3) return Number.NaN;
  return 1 - Math.min(...inWin) / median(rest);
}

export interface D7Lane { lane: number; dips: number[]; recallDip: number; passed: boolean }
export interface D7Measure { tau: number; lastPulse: number; expected: number[]; recallAt: number; lanes: D7Lane[]; control: D7Lane[] }

export function measureD7(meta: PhysarumMeta, p: Readonly<Record<string, unknown>>, o: D7Options): D7Measure {
  const name = (k: string, d: string): string => (typeof p[k] === 'string' ? (p[k] as string) : d);
  const groups = meta.lanes?.groups ?? [];
  const trained = groups.find((g) => g.name === name('d7Trained', 'trained'))?.lanes ?? [];
  const control = groups.find((g) => g.name === name('d7Control', 'control'))?.lanes ?? [];
  const starts = (meta.pulses ?? []).filter((x) => x.lanes.some((l) => trained.includes(l))).map((x) => x.start);
  const trains = pulseTrains(starts);
  const first = trains.find((t) => t.length >= 2) ?? [];
  const tau = first.length >= 2 ? median(first.slice(1).map((t, i) => t - (first[i] ?? 0))) : Number.NaN;
  const lastPulse = first[first.length - 1] ?? Number.NaN;
  const expected = Array.from({ length: o.cycles }, (_, k) => lastPulse + (k + 1) * tau);
  const recallTrain = trains.slice(trains.indexOf(first) + 1).find((t) => t.length === 1);
  const recallAt = recallTrain ? (recallTrain[0] ?? NaN) + tau : Number.NaN;
  const hist = meta.speedHistory ?? [];
  const judge = (lane: number, ref: readonly number[]): D7Lane => {
    const series = ratioSeries(hist, lane, ref, o.smoothSteps);
    const dips = expected.map((e) => dipAt(series, e, tau, o.window));
    const recallDip = Number.isFinite(recallAt) ? dipAt(series, recallAt, tau, o.window) : Number.NaN;
    return { lane, dips, recallDip, passed: dips.some((d) => d >= o.minDip) };
  };
  // Control lanes judged against the other control lanes (or themselves when alone): their dips should be near 0.
  const lanes = trained.map((l) => judge(l, control));
  const ctrl = control.map((l) => judge(l, control.length > 1 ? control.filter((c) => c !== l) : [l]));
  return { tau, lastPulse, expected, recallAt, lanes, control: ctrl };
}

/** The level 8 medal metrics (src/data/levels/types.ts). */
export function metricsD7(m: D7Measure, minDip = 0.15): Record<'anticipate.hitRate' | 'anticipate.recall', number | boolean> {
  const all = m.lanes.flatMap((l) => l.dips);
  const hits = all.filter((d) => d >= minDip).length;
  return {
    'anticipate.hitRate': all.length ? hits / all.length : 0,
    'anticipate.recall': m.lanes.length > 0 && m.lanes.every((l) => l.recallDip >= minDip),
  };
}

const f2 = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : String(v));

export function detectD7(input: DetectorInput): DetectorResult {
  const meta = asPhysarumMeta(input.meta);
  if (!meta) return { passed: false, value: 0, detail: 'no physarum meta' };
  const p = input.params;
  const n = (k: string, d: number): number => (typeof p[k] === 'number' ? (p[k] as number) : d);
  const o: D7Options = { window: n('d7Window', 0.2), minDip: n('d7MinDip', 0.15), cycles: Math.round(n('d7Cycles', 2)), smoothSteps: n('d7SmoothSteps', 150) };
  const m = measureD7(meta, p, o);
  if (!Number.isFinite(m.tau)) return { passed: false, value: 0, detail: 'no pulse train of 2 or more pulses in the trained lanes' };
  if (m.lanes.length === 0) return { passed: false, value: 0, detail: 'no trained lanes' };
  const best = Math.min(...m.lanes.map((l) => Math.max(...l.dips.map((d) => (Number.isFinite(d) ? d : -1)))));
  const fmt = (l: D7Lane): string => `lane ${l.lane} dips [${l.dips.map(f2).join(', ')}]${Number.isFinite(l.recallDip) ? ` recall ${f2(l.recallDip)}` : ''}`;
  const met = metricsD7(m, o.minDip);
  const detail = `interval ${m.tau} steps, last pulse ${m.lastPulse}, expected ${m.expected.join(', ')}; trained ${m.lanes.map(fmt).join('; ')}; `
    + `control ${m.control.map(fmt).join('; ')}; need a dip of ${o.minDip} within ${o.window} interval; hit rate ${f2(met['anticipate.hitRate'] as number)}, recall ${String(met['anticipate.recall'])}`;
  return { passed: m.lanes.every((l) => l.passed), value: best, detail };
}
