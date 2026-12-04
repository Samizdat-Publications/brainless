// Quality tier auto benchmark (STUDIO_PIPELINE 6.4, M8 S3). Runs once on first start (and on request
// from the settings page): 3 seconds of whole frames on the live menu dish at the High render scale,
// each one awaited on the GPU (onSubmittedWorkDone), so the number is the frame's real cost and not
// the display's refresh rate. The median picks the tier.
import type { QualityTier, Settings } from './state.ts';
import { RENDER_SCALE } from './state.ts';

/** A dish the benchmark can drive (the look API's subset). */
export interface BenchDish {
  holdLoop: boolean;
  frames(n: number, dt?: number): Promise<void>;
  setRenderScale(s: number): void;
}

/**
 * Median ms per frame to tier. The budget is 16.6 ms at 1440p on High (6.4): a High frame at 11 ms or
 * less leaves room; Ultra (1.35x supersampled, about 1.8x the pixels) needs a High frame of 6 ms or less;
 * Medium (0.8x scale, about 0.64x the pixels) fits up to 20 ms; slower than that is Low.
 */
export function tierForMs(ms: number): QualityTier {
  if (!Number.isFinite(ms) || ms <= 0) return 'high';
  if (ms <= 6) return 'ultra';
  if (ms <= 11) return 'high';
  if (ms <= 20) return 'medium';
  return 'low';
}

export function median(xs: readonly number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The first run, or ?bench=1 in the URL. A tier the player picked is never re-benchmarked on its own. */
export function needsBenchmark(s: Settings, search = typeof location === 'undefined' ? '' : location.search): boolean {
  const q = new URLSearchParams(search);
  if (q.get('bench') === '0') return false;
  if (q.get('bench') === '1') return true;
  // Automated QA runs (Playwright) keep the default tier unless they ask: their captures must not depend
  // on how busy the GPU was during a 3 s sample.
  if (typeof navigator !== 'undefined' && navigator.webdriver) return false;
  return s.qualitySource === 'default';
}

/**
 * Times frames for `seconds` (after 5 warm-up frames that are not counted). Returns the median ms, or
 * null when nothing could be measured. The live loop is held meanwhile so frames are not doubled.
 */
export async function runBenchmark(dish: BenchDish, seconds = 3, onProgress?: (f: number) => void): Promise<number | null> {
  dish.holdLoop = true;
  dish.setRenderScale(RENDER_SCALE.high);
  const times: number[] = [];
  try {
    for (let i = 0; i < 5; i++) await dish.frames(1);
    const t0 = performance.now();
    let lastReport = t0;
    while (performance.now() - t0 < seconds * 1000) {
      const a = performance.now();
      await dish.frames(1);
      times.push(performance.now() - a);
      // Let the page breathe between frames (input, the loading bar).
      if (times.length % 4 === 0) await new Promise<void>((r) => setTimeout(r, 0));
      const now = performance.now();
      if (onProgress && now - lastReport > 100) { lastReport = now; onProgress(Math.min(1, (now - t0) / (seconds * 1000))); }
    }
  } finally {
    dish.holdLoop = false;
  }
  onProgress?.(1);
  return times.length >= 5 ? Math.round(median(times) * 100) / 100 : null;
}
