// D5 Nutrient balance (QA.md D5; Dussutour et al. 2010, PNAS).
//
// The colony's cumulative protein:carbohydrate intake converges to the target ratio (about 2:1) within
// plus or minus `d5Tol` (default 0.3). Judged per lane on the lanes of group `d5Group` (default
// "balanced"; a one-dish run without lane groups judges lane 0): the cumulative ratio P / C must sit inside
// the band at every intake record in the last `d5Window` (default 0.25) of the run's steps and at the end,
// with at least `d5MinIntake` (default 5) nutrient units eaten. Other groups (a "control" with balancing
// off) are reported in the detail, not judged. Mode `final`.

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { asPhysarumMeta, type IntakeEntry } from './meta';

export const D5_ID = 'physarum.d5';

export interface D5Lane {
  lane: number;
  P: number;
  C: number;
  /** Final cumulative P / C (Infinity when C is 0 and P is not). */
  ratio: number;
  /** Lowest and highest cumulative ratio over the judged window. */
  lo: number;
  hi: number;
  passed: boolean;
}

const ratioOf = (P: number, C: number): number => (C > 0 ? P / C : P > 0 ? Number.POSITIVE_INFINITY : Number.NaN);

/** Judges one lane's intake history against target plus or minus tol over the last `window` of [0, endStep]. */
export function measureD5Lane(hist: readonly IntakeEntry[], lane: number, endStep: number, target: number, tol: number, window: number, minIntake: number): D5Lane {
  const last = hist[hist.length - 1]?.lanes[lane] ?? [0, 0];
  const [P, C] = last;
  const ratio = ratioOf(P, C);
  const from = endStep * (1 - window);
  let lo = ratio; let hi = ratio;
  for (const e of hist) {
    if (e.t < from) continue;
    const v = e.lanes[lane];
    if (!v) continue;
    const r = ratioOf(v[0], v[1]);
    if (Number.isNaN(r)) continue;
    lo = Math.min(lo, r); hi = Math.max(hi, r);
  }
  const inBand = (r: number) => Number.isFinite(r) && Math.abs(r - target) <= tol;
  const passed = P + C >= minIntake && inBand(ratio) && inBand(lo) && inBand(hi);
  return { lane, P, C, ratio, lo, hi, passed };
}

const f2 = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : String(v));

export function detectD5(input: DetectorInput): DetectorResult {
  const meta = asPhysarumMeta(input.meta);
  if (!meta) return { passed: false, value: 0, detail: 'no physarum meta' };
  const p = input.params;
  const target = typeof p.d5Target === 'number' ? p.d5Target : 2;
  const tol = typeof p.d5Tol === 'number' ? p.d5Tol : 0.3;
  const window = typeof p.d5Window === 'number' ? p.d5Window : 0.25;
  const minIntake = typeof p.d5MinIntake === 'number' ? p.d5MinIntake : 5;
  const groupName = typeof p.d5Group === 'string' ? p.d5Group : 'balanced';
  const hist = meta.intakeHistory ?? [];
  const groups = meta.lanes?.groups ?? [];
  const judged = groups.length ? groups.find((g) => g.name === groupName)?.lanes ?? [] : [0];
  if (judged.length === 0) return { passed: false, value: 0, detail: `no lanes in group "${groupName}"` };
  const lanes = judged.map((l) => measureD5Lane(hist, l, meta.step, target, tol, window, minIntake));
  const worst = lanes.reduce((w, l) => Math.max(w, Number.isFinite(l.ratio) ? Math.abs(l.ratio - target) : 99), 0);
  const fmt = (l: D5Lane) => `lane ${l.lane} P:C ${f2(l.ratio)} (window ${f2(l.lo)} to ${f2(l.hi)}, eaten ${f2(l.P + l.C)})`;
  const others = groups.filter((g) => g.name !== groupName).map((g) => `${g.name}: ${g.lanes.map((l) => {
    const v = hist[hist.length - 1]?.lanes[l] ?? [0, 0];
    return `lane ${l} P:C ${f2(ratioOf(v[0], v[1]))}`;
  }).join(', ')}`);
  const passed = lanes.every((l) => l.passed);
  // Diagnostics for failing lanes: the cumulative ratio and amount eaten every eighth of the run, then each food's
  // remaining share and preference, and the lane's hunger.
  const trace = lanes.filter((l) => !l.passed).map((l) => {
    const pts: string[] = [];
    for (let k = 1; k <= 8; k++) {
      const t = (meta.step * k) / 8;
      let e: IntakeEntry | undefined;
      for (const x of hist) { if (x.t <= t) e = x; else break; }
      const v = e?.lanes[l.lane] ?? [0, 0];
      pts.push(`${Math.round(t)}:${f2(ratioOf(v[0], v[1]))}/${f2(v[0] + v[1])}`);
    }
    const foods = (meta.food ?? []).filter((f) => (f.lane ?? 0) === l.lane).map((f) => `food ${f2((f.P0 ?? 0) / Math.max(1e-9, f.C0 ?? 0))} left ${f2(f.remaining)} b ${f2(f.bal ?? 0)}`);
    return `[lane ${l.lane} trace ${pts.join(' ')}; ${foods.join(', ')}; hunger ${f2(meta.lanes?.hunger?.[l.lane] ?? Number.NaN)}]`;
  });
  const detail = `${groupName}: ${lanes.map(fmt).join(', ')}; target ${target} plus or minus ${tol}${others.length ? `; ${others.join('; ')}` : ''}${trace.length ? ` ${trace.join(' ')}` : ''}`;
  return { passed, value: worst, detail };
}

/**
 * The level 6 medal metrics (src/data/levels/types.ts): diet.pcRatio, the judged lanes' mean final P:C;
 * diet.mixed, true when no food on offer in those lanes is within `tol` of the target ratio (the mold had to mix
 * its own diet).
 */
export function metricsD5(lanes: readonly D5Lane[], foods: readonly { lane?: number; P0?: number; C0?: number }[], target = 2, tol = 0.25): Record<'diet.pcRatio' | 'diet.mixed', number | boolean> {
  const rs = lanes.map((l) => l.ratio).filter((r) => Number.isFinite(r));
  const judged = new Set(lanes.map((l) => l.lane));
  const offered = foods.filter((f) => judged.has(f.lane ?? 0) && (f.C0 ?? 0) > 0).map((f) => (f.P0 ?? 0) / (f.C0 ?? 1));
  return {
    'diet.pcRatio': rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : Number.NaN,
    'diet.mixed': offered.length > 0 && offered.every((r) => Math.abs(r - target) > tol),
  };
}
