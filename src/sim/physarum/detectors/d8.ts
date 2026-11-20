// D8 Speed vs accuracy (QA.md D8; Latty and Beekman 2011, Proc R Soc B).
//
// The scenario runs the three-disc choice (patches of different quality) as lanes of one GPU run: a calm lane group
// (dark) and a stressed lane group (lit). Each lane runs with choiceMode on, so the sim records the first food the
// lane commits to (meta.choices: the step, and whether it was the best patch in the lane). Time to commit is that
// step (lanes start at step 0); a lane that never commits counts as the run's last step and as a wrong choice.
//
// Pass when the stressed group's median time to commit is at most `maxTimeRatio` (default 0.75, "drops by at least
// 25%") of the calm group's, and the calm group's correct-choice rate exceeds the stressed group's by at least
// `minAccuracyGap` (default 0.1, two trials in twenty: "drops measurably"). `requireAccuracy: false` judges the time
// alone (level 9 passes on time; gold asks for the accuracy gap). Groups: `d8Calm` (default "calm") and `d8Stressed`
// (default "stressed"). Level metrics (metricsD8): speed.timeRatio and speed.accuracyGap.

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { asPhysarumMeta, type ChoiceRow, type PhysarumMeta } from './meta';

export const D8_ID = 'physarum.d8';

export interface D8Group {
  name: string;
  lanes: number;
  decided: number;
  correct: number;
  /** Correct choices over lanes (undecided lanes count as wrong). */
  accuracy: number;
  /** Time to commit per lane in steps, ascending (undecided lanes at the run's last step). */
  times: number[];
  medianTime: number;
}

export interface D8Measure {
  calm: D8Group;
  stressed: D8Group;
  /** stressed.medianTime / calm.medianTime. */
  timeRatio: number;
  /** calm.accuracy - stressed.accuracy. */
  accuracyGap: number;
}

const median = (a: readonly number[]): number => {
  if (a.length === 0) return Number.NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

/** First choice of each lane (by step). */
export function firstChoices(choices: readonly ChoiceRow[]): Map<number, ChoiceRow> {
  const out = new Map<number, ChoiceRow>();
  for (const c of choices) { const o = out.get(c.lane); if (!o || c.step < o.step) out.set(c.lane, c); }
  return out;
}

function group(meta: PhysarumMeta, name: string, first: Map<number, ChoiceRow>, end: number): D8Group {
  const lanes = meta.lanes?.groups.find((g) => g.name === name)?.lanes ?? [];
  const times: number[] = [];
  let decided = 0; let correct = 0;
  for (const l of lanes) {
    const c = first.get(l);
    if (c) { decided++; if (c.best) correct++; times.push(c.step); } else times.push(end);
  }
  times.sort((a, b) => a - b);
  return { name, lanes: lanes.length, decided, correct, accuracy: lanes.length ? correct / lanes.length : 0, times, medianTime: median(times) };
}

export function measureD8(meta: PhysarumMeta, calmName = 'calm', stressedName = 'stressed'): D8Measure {
  const first = firstChoices(meta.choices ?? []);
  const calm = group(meta, calmName, first, meta.step);
  const stressed = group(meta, stressedName, first, meta.step);
  return { calm, stressed, timeRatio: stressed.medianTime / calm.medianTime, accuracyGap: calm.accuracy - stressed.accuracy };
}

/** The level 9 medal metrics (src/data/levels/types.ts). */
export function metricsD8(m: D8Measure): Record<'speed.timeRatio' | 'speed.accuracyGap', number> {
  return { 'speed.timeRatio': m.timeRatio, 'speed.accuracyGap': m.accuracyGap };
}

export function detectD8(input: DetectorInput): DetectorResult {
  const meta = asPhysarumMeta(input.meta);
  if (!meta?.lanes) return { passed: false, value: 0, detail: 'no lanes in physarum meta (D8 needs a laneGroups scenario)' };
  const p = input.params;
  const calmName = typeof p.d8Calm === 'string' ? p.d8Calm : 'calm';
  const stressedName = typeof p.d8Stressed === 'string' ? p.d8Stressed : 'stressed';
  const maxRatio = typeof p.maxTimeRatio === 'number' ? p.maxTimeRatio : 0.75;
  const minGap = typeof p.minAccuracyGap === 'number' ? p.minAccuracyGap : 0.1;
  const requireAccuracy = p.requireAccuracy !== false;
  const m = measureD8(meta, calmName, stressedName);
  if (m.calm.lanes === 0 || m.stressed.lanes === 0) {
    return { passed: false, value: 0, detail: `lane groups "${calmName}" (${m.calm.lanes} lanes) and "${stressedName}" (${m.stressed.lanes} lanes) must both be non-empty` };
  }
  const sps = meta.secondsPerStep ?? 2;
  const hrs = (steps: number): string => (steps * sps / 3600).toFixed(2);
  const faster = Number.isFinite(m.timeRatio) && m.timeRatio <= maxRatio;
  const lessAccurate = m.accuracyGap >= minGap - 1e-9;
  const passed = faster && (!requireAccuracy || lessAccurate);
  const g = (x: D8Group): string => `${x.name} ${x.decided}/${x.lanes} decided, median ${hrs(x.medianTime)} h, best patch ${x.correct}/${x.lanes}`;
  const detail = `${g(m.calm)}; ${g(m.stressed)}; time ratio ${m.timeRatio.toFixed(2)} (need at most ${maxRatio}), `
    + `accuracy gap ${m.accuracyGap.toFixed(2)} (need at least ${minGap}${requireAccuracy ? '' : ', not required'}) by step ${meta.step}`;
  // Debug aid: per lane, each food's quality, first bite (h) and remaining fraction, and the choice.
  const dbg = p.debugMeta === true ? ' | ' + [...new Set(meta.food.map((f) => f.lane ?? 0))].map((l) => {
    const ch = firstChoices(meta.choices ?? []).get(l);
    const fs = meta.food.filter((f) => (f.lane ?? 0) === l).map((f) => `q${f.quality ?? 1}:${(f.firstBite ?? -1) < 0 ? '-' : hrs(f.firstBite ?? 0)}/${f.remaining.toFixed(2)}`);
    return `L${l}[${fs.join(' ')}]${ch ? `>q${ch.quality}@${hrs(ch.step)}s${ch.share.toFixed(2)}` : ''}`;
  }).join(' ') : '';
  return { passed, value: Number.isFinite(m.timeRatio) ? m.timeRatio : 0, detail: detail + dbg };
}
