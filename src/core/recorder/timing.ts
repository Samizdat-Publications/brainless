// Pure timing and format math for the recorder (unit-tested in timing.test.ts). Output timing is fixed by
// frame index, never by when a frame was captured: frame i of a clip at `fps` starts at i / fps seconds.

/** Presentation time of frame i in whole microseconds (exact for any fps; no drift over long clips). */
export function frameTimeUs(i: number, fps: number): number {
  return Math.round((i * 1e6) / fps);
}

/** Duration of frame i in microseconds (differences of rounded start times, so they sum exactly). */
export function frameDurationUs(i: number, fps: number): number {
  return frameTimeUs(i + 1, fps) - frameTimeUs(i, fps);
}

/**
 * GIF frame delays in centiseconds (GIF's only time unit) for n frames at `fps`. Delays alternate so the
 * running total stays exact: 30 fps gives 3, 4, 3, 3, 4, 3, ... and every three frames last 10 cs.
 */
export function gifDelaysCs(n: number, fps: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round(((i + 1) * 100) / fps) - Math.round((i * 100) / fps));
  return out;
}

/**
 * Sim steps to run before each of `frames` captured frames so the clip covers exactly `totalSteps`
 * at a steady compression: frame 0 is the starting state (0 steps), the last frame lands on the end.
 * Steps are distributed by rounding cumulative targets, so any two frames differ by at most one step.
 */
export function stepSchedule(totalSteps: number, frames: number): number[] {
  const total = Math.max(0, Math.round(totalSteps));
  const n = Math.max(1, Math.round(frames));
  const out: number[] = [0];
  if (n === 1) return out;
  let prev = 0;
  for (let i = 1; i < n; i++) {
    const at = Math.round((i * total) / (n - 1));
    out.push(at - prev);
    prev = at;
  }
  return out;
}

/** Largest even-sized box inside (maxW, maxH) with the source's aspect ratio (H.264 4:2:0 needs even sizes). */
export function fitEven(srcW: number, srcH: number, maxW: number, maxH: number): { width: number; height: number } {
  const s = Math.min(1, maxW / Math.max(1, srcW), maxH / Math.max(1, srcH));
  const even = (v: number) => Math.max(2, 2 * Math.floor(v / 2));
  return { width: even(srcW * s), height: even(srcH * s) };
}

/** H.264 levels (ITU-T H.264 Table A-1): level_idc, max frame size in macroblocks, max macroblocks per second. */
const AVC_LEVELS: readonly [number, number, number][] = [
  [30, 1620, 40500], [31, 3600, 108000], [32, 5120, 216000], [40, 8192, 245760], [41, 8192, 245760],
  [42, 8704, 522240], [50, 22080, 589824], [51, 36864, 983040], [52, 36864, 2073600],
];

/** Lowest H.264 level_idc that carries width x height at fps (null when even level 5.2 cannot). */
export function avcLevel(width: number, height: number, fps: number): number | null {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  for (const [idc, maxFs, maxMbps] of AVC_LEVELS) if (mbs <= maxFs && mbs * fps <= maxMbps) return idc;
  return null;
}

export type AvcProfile = 'high' | 'main' | 'baseline';
const PROFILE_HEX: Record<AvcProfile, string> = { high: '6400', main: '4d00', baseline: '42e0' };

/** RFC 6381 codec string, for example avc1.640028 (High profile, level 4.0). */
export function avcCodecString(profile: AvcProfile, levelIdc: number): string {
  return `avc1.${PROFILE_HEX[profile]}${levelIdc.toString(16).padStart(2, '0')}`;
}

/**
 * Codec strings to try in order: High, then Main, then Constrained Baseline, all at the lowest level that
 * fits. Windows' built-in decoder (Media Foundation) plays every one of them up to level 5.1.
 */
export function avcCandidates(width: number, height: number, fps: number): string[] {
  const lvl = avcLevel(width, height, fps);
  if (lvl === null) return [];
  return (['high', 'main', 'baseline'] as const).map((p) => avcCodecString(p, lvl));
}

/** A sensible H.264 bitrate for detailed, slowly changing footage: about 0.16 bits per pixel per frame. */
export function avcBitrate(width: number, height: number, fps: number): number {
  return Math.round(Math.min(16e6, Math.max(1.5e6, width * height * fps * 0.16)));
}
