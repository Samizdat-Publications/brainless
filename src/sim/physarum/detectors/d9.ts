// D9 Sclerotium cycle (QA.md D9, M1_DESIGN sections 10 and 14).
//
// Pass when, across the run, the colony (the largest one by alive count)
// reached SCLEROTIUM, and after the scheduled `water` event it returned to
// ACTIVE with total alive at least `d9Regrowth` (default 1.2, i.e. 20% more)
// times its sclerotium minimum. Cross-snapshot memory is the scenario's
// history (meta.history, one entry per CPU update), so this stays a pure
// function and runs in mode `final` (the last snapshot sees the whole run).

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { asPhysarumMeta, eventsOf, type HistoryEntry } from './meta';

export const D9_ID = 'physarum.d9';

const SCLEROTIUM = 2;
const ACTIVE = 0;

export interface D9Measure {
  /** First step seen in SCLEROTIUM, -1 if never. */
  scleroAt: number;
  /** Minimum total alive while in SCLEROTIUM (NaN if never). */
  scleroMin: number;
  /** First step after the water event seen ACTIVE with alive >= regrowth * scleroMin, -1 if never. */
  revivedAt: number;
  /** First step after water seen ACTIVE at all, -1 if never. */
  activeAfterWaterAt: number;
  /** Best ratio of alive (ACTIVE, after water) to scleroMin. */
  bestRatio: number;
}

export function measureD9(history: readonly HistoryEntry[], waterTick: number, regrowth: number): D9Measure {
  let scleroAt = -1;
  let scleroMin = Number.POSITIVE_INFINITY;
  for (const e of history) {
    if (e.s !== SCLEROTIUM) continue;
    if (scleroAt < 0) scleroAt = e.t;
    scleroMin = Math.min(scleroMin, e.a);
  }
  const m: D9Measure = { scleroAt, scleroMin: scleroAt < 0 ? Number.NaN : scleroMin, revivedAt: -1, activeAfterWaterAt: -1, bestRatio: 0 };
  if (scleroAt < 0) return m;
  for (const e of history) {
    if (e.t <= waterTick || e.t <= scleroAt || e.s !== ACTIVE) continue;
    if (m.activeAfterWaterAt < 0) m.activeAfterWaterAt = e.t;
    const ratio = scleroMin > 0 ? e.a / scleroMin : (e.a > 0 ? Number.POSITIVE_INFINITY : 0);
    if (ratio > m.bestRatio) m.bestRatio = ratio;
    if (m.revivedAt < 0 && ratio >= regrowth) m.revivedAt = e.t;
  }
  return m;
}

export function detectD9(input: DetectorInput): DetectorResult {
  const meta = asPhysarumMeta(input.meta);
  if (!meta) return { passed: false, value: 0, detail: 'no physarum meta (scenario must provide meta())' };
  const water = eventsOf(input.params).find((e) => e.action === 'water');
  if (!water) return { passed: false, value: 0, detail: 'scenario has no water event' };
  const regrowth = typeof input.params.d9Regrowth === 'number' ? input.params.d9Regrowth : 1.2;
  const m = measureD9(meta.history, water.tick, regrowth);
  const ratio = Number.isFinite(m.bestRatio) ? m.bestRatio : 0;
  if (m.scleroAt < 0) return { passed: false, value: 0, detail: `never reached SCLEROTIUM by step ${meta.step}` };
  if (m.scleroAt > water.tick) return { passed: false, value: ratio, detail: `SCLEROTIUM at step ${m.scleroAt}, after the water event at ${water.tick}` };
  if (m.activeAfterWaterAt < 0) {
    return { passed: false, value: 0, detail: `SCLEROTIUM at step ${m.scleroAt} (min alive ${m.scleroMin}); not ACTIVE again after water at ${water.tick}` };
  }
  const base = `SCLEROTIUM at step ${m.scleroAt} (min alive ${m.scleroMin}), water at ${water.tick}, ACTIVE at ${m.activeAfterWaterAt}`;
  if (m.revivedAt < 0) return { passed: false, value: ratio, detail: `${base}; best regrowth ${ratio.toFixed(2)}x < ${regrowth}x` };
  return { passed: true, value: ratio, detail: `${base}; regrowth ${regrowth}x reached at step ${m.revivedAt} (best ${ratio.toFixed(2)}x)` };
}
