// core/harness/result: the JSON a harness run publishes on window.__HARNESS_RESULT__.

import type { GpuAdapterSummary } from '../gpu/device';

export interface HarnessDetectorResult {
  id: string;
  mode: string;
  passed: boolean;
  /** Headline number; null when not a finite number (JSON has no NaN). */
  value: number | null;
  detail: string;
  /** Snapshots evaluated. */
  samples: number;
  /** Tick the value and detail come from (-1 when none). */
  tick: number;
}

export interface HarnessTimings {
  /** Page-side wall time from harness start to result. */
  totalMs: number;
  loadScenarioMs: number;
  gpuInitMs: number;
  setupMs: number;
  runMs: number;
  drainMs: number;
  ticksPerSecond: number;
  chunks: number;
  avgChunkMs: number;
  maxChunkMs: number;
  peakChunkTicks: number;
  readbacksRequested: number;
  readbacksCompleted: number;
  readbacksSkipped: number;
  achievedSpeed?: number;
}

export interface HarnessResult {
  scenario: string;
  seed: number;
  ticks: number;
  /** Ticks actually run (equals `ticks` unless the run aborted). */
  ticksRun: number;
  speed: 'max' | number;
  passed: boolean;
  detectors: HarnessDetectorResult[];
  timings: Partial<HarnessTimings>;
  adapter: GpuAdapterSummary | null;
  errors: string[];
  startedAt: string;
}

declare global {
  interface Window {
    __HARNESS_RESULT__?: HarnessResult;
  }
}

/** JSON-safe number. */
export function jsonNumber(v: number): number | null {
  return Number.isFinite(v) ? v : null;
}

/** Publishes the result for the QA runner (and logs a one-line summary). */
export function writeHarnessResult(result: HarnessResult): void {
  if (typeof window !== 'undefined') window.__HARNESS_RESULT__ = result;
  const verdict = result.passed ? 'PASS' : 'FAIL';
  console.log(`[harness] ${verdict} ${result.scenario} seed=${result.seed} ticks=${result.ticksRun}/${result.ticks}`);
}
