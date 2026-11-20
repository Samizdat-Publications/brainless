// core/detectors/aggregate: folds a detector's per-snapshot results into one verdict.
//
// Modes:
//   final  the verdict is the last snapshot (state at the end of the budget)
//   any    passes once any snapshot passes ("shows the phenomenon within the budget")
//   all    passes only if every snapshot passes (an invariant that must always hold)

import type { DetectorResult } from './registry';

export type DetectorMode = 'final' | 'any' | 'all';

export const DETECTOR_MODES: readonly DetectorMode[] = ['final', 'any', 'all'];

export interface DetectorSample extends DetectorResult {
  tick: number;
}

export interface DetectorVerdict extends DetectorResult {
  /** Number of snapshots evaluated. */
  samples: number;
  /** Tick of the snapshot the verdict's value and detail come from (-1 when none). */
  tick: number;
}

export function aggregateDetector(mode: DetectorMode, samples: readonly DetectorSample[]): DetectorVerdict {
  const last = samples[samples.length - 1];
  if (!last) return { passed: false, value: Number.NaN, detail: 'no snapshot was evaluated', samples: 0, tick: -1 };
  const n = samples.length;
  if (mode === 'final') return { ...pick(last), samples: n };
  if (mode === 'any') {
    const hit = samples.find((s) => s.passed);
    return { ...pick(hit ?? last), samples: n };
  }
  const miss = samples.find((s) => !s.passed);
  if (miss) return { ...pick(miss), detail: `failed at tick ${miss.tick}: ${miss.detail}`, samples: n };
  return { ...pick(last), detail: `all ${n} snapshots passed; last: ${last.detail}`, samples: n };
}

function pick(s: DetectorSample): DetectorResult & { tick: number } {
  return { passed: s.passed, value: s.value, detail: s.detail, tick: s.tick };
}
