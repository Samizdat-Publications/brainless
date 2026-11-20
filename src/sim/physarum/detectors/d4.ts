// D4 External memory (QA.md D4; Reid et al. 2012, PNAS).
//
// The scenario runs many U-trap trials side by side as lanes (one GPU run): a lane group of fresh agar
// and a lane group of agar pre-coated with slime, each lane holding the same trap, inoculum and glucose
// well. A trial escapes when its colony reaches the food in its lane (the food's first bite) within the
// budget (the run's ticks, or `d4Budget` if smaller). Pass when the fresh escape rate is at least
// `d4MinRatio` (default 2) times the coated rate, and the fresh rate is at least `d4MinFresh` (default 0.5,
// so "2 of 10 vs 0 of 10" does not count as memory). Mode `final`: the last snapshot carries every first bite.

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { asPhysarumMeta, type FoodRow, type LanesMeta } from './meta';

export const D4_ID = 'physarum.d4';

export interface D4Group {
  name: string;
  lanes: number;
  escaped: number;
  rate: number;
  /** Escape step per escaped lane, ascending. */
  steps: number[];
}

export interface D4Measure {
  fresh: D4Group;
  coated: D4Group;
  /** fresh.rate / coated.rate (Infinity when no coated lane escaped and some fresh lane did). */
  ratio: number;
}

/** Escape step of a lane: the earliest first bite of any food in it within the budget, or -1. */
export function laneEscape(food: readonly FoodRow[], lane: number, budget: number): number {
  let best = -1;
  for (const f of food) {
    if ((f.lane ?? 0) !== lane) continue;
    const fb = f.firstBite ?? -1;
    if (fb >= 0 && fb <= budget && (best < 0 || fb < best)) best = fb;
  }
  return best;
}

function group(lanes: LanesMeta, food: readonly FoodRow[], name: string, budget: number): D4Group {
  const g = lanes.groups.find((x) => x.name === name);
  const list = g?.lanes ?? [];
  const steps = list.map((l) => laneEscape(food, l, budget)).filter((s) => s >= 0).sort((a, b) => a - b);
  return { name, lanes: list.length, escaped: steps.length, rate: list.length ? steps.length / list.length : 0, steps };
}

export function measureD4(lanes: LanesMeta, food: readonly FoodRow[], freshName: string, coatedName: string, budget: number): D4Measure {
  const fresh = group(lanes, food, freshName, budget);
  const coated = group(lanes, food, coatedName, budget);
  const ratio = coated.rate > 0 ? fresh.rate / coated.rate : fresh.rate > 0 ? Number.POSITIVE_INFINITY : 0;
  return { fresh, coated, ratio };
}

const median = (a: readonly number[]): number => (a.length ? (a[Math.floor((a.length - 1) / 2)] as number) : Number.NaN);

export function detectD4(input: DetectorInput): DetectorResult {
  const meta = asPhysarumMeta(input.meta);
  if (!meta?.lanes) return { passed: false, value: 0, detail: 'no lanes in physarum meta (D4 needs a laneGroups scenario)' };
  const p = input.params;
  const freshName = typeof p.d4Fresh === 'string' ? p.d4Fresh : 'fresh';
  const coatedName = typeof p.d4Coated === 'string' ? p.d4Coated : 'coated';
  const minRatio = typeof p.d4MinRatio === 'number' ? p.d4MinRatio : 2;
  const minFresh = typeof p.d4MinFresh === 'number' ? p.d4MinFresh : 0.5;
  const budget = typeof p.d4Budget === 'number' ? p.d4Budget : Number.POSITIVE_INFINITY;
  const m = measureD4(meta.lanes, meta.food, freshName, coatedName, budget);
  if (m.fresh.lanes === 0 || m.coated.lanes === 0) {
    return { passed: false, value: 0, detail: `lane groups "${freshName}" (${m.fresh.lanes} lanes) and "${coatedName}" (${m.coated.lanes} lanes) must both be non-empty` };
  }
  const value = Number.isFinite(m.ratio) ? m.ratio : 99;
  const passed = m.fresh.rate >= minFresh && m.ratio >= minRatio;
  const detail = `fresh ${m.fresh.escaped}/${m.fresh.lanes} escaped (median step ${median(m.fresh.steps)}), `
    + `coated ${m.coated.escaped}/${m.coated.lanes} (median step ${median(m.coated.steps)}), `
    + `ratio ${Number.isFinite(m.ratio) ? m.ratio.toFixed(2) : 'inf'} (need ${minRatio}x and fresh at least ${minFresh}) by step ${meta.step}`;
  return { passed, value, detail };
}
