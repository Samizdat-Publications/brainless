// Pure audio math (no Web Audio here, so vitest can run it in node): decibels, slider tapers,
// one-shot variant picking with pitch and gain jitter, and the ducking envelope that the
// engine schedules with AudioParam.setTargetAtTime.

export type Rng = () => number;

export function dbToGain(db: number): number {
  return db <= -120 ? 0 : 10 ** (db / 20);
}

export function gainToDb(gain: number): number {
  return gain <= 0 ? -Infinity : 20 * Math.log10(gain);
}

/** Settings slider (0 to 1) to linear gain. A squared taper so the slider feels even to the ear. */
export function sliderToGain(v: number): number {
  const c = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
  return c * c;
}

/**
 * Picks a variant index in [0, count) and never repeats the previous pick when there is a choice
 * (STUDIO_PIPELINE 5: one-shots have 3 to 5 variants, so a repeat would be audible).
 */
export function pickVariant(count: number, previous: number | null, rng: Rng = Math.random): number {
  if (count <= 1) return 0;
  if (previous === null || previous < 0 || previous >= count) return Math.min(count - 1, Math.floor(rng() * count));
  const k = Math.min(count - 2, Math.floor(rng() * (count - 1)));
  return k >= previous ? k + 1 : k;
}

export const PITCH_JITTER = 0.03;   // plus or minus 3 percent playback rate
export const GAIN_JITTER_DB = 1.5;  // plus or minus 1.5 dB

/** Random playback rate and gain for one one-shot. */
export function jitter(rng: Rng = Math.random): { rate: number; gainDb: number; gain: number } {
  const rate = 1 + (rng() * 2 - 1) * PITCH_JITTER;
  const gainDb = (rng() * 2 - 1) * GAIN_JITTER_DB;
  return { rate, gainDb, gain: dbToGain(gainDb) };
}

// ---------- ducking ----------

export interface DuckShape {
  /** How far music and ambience drop under a voice memo, in dB (negative). */
  depthDb: number;
  /** Seconds to reach about 95 percent of the duck once a voice starts. */
  attack: number;
  /** Seconds to recover about 95 percent after the voice stops. */
  release: number;
}

export const DUCK: DuckShape = { depthDb: -10, attack: 0.25, release: 0.9 };

/** setTargetAtTime time constant that reaches 95 percent of the way in `seconds` (3 time constants). */
export function timeConstant(seconds: number): number {
  return Math.max(0.001, seconds / 3);
}

/**
 * Duck gain at time t for one voice span [start, end) (end = Infinity while it plays). It is the
 * same exponential approach setTargetAtTime produces, so the tests describe what the ear hears:
 * 1 before the voice, easing to the duck depth, then easing back to 1 after it stops.
 */
export function duckGainAt(t: number, start: number, end: number, shape: DuckShape = DUCK): number {
  const low = dbToGain(shape.depthDb);
  if (t <= start) return 1;
  const tauA = timeConstant(shape.attack);
  const approach = (from: number, to: number, dt: number, tau: number) => to + (from - to) * Math.exp(-dt / tau);
  if (t < end) return approach(1, low, t - start, tauA);
  const atEnd = approach(1, low, end - start, tauA);
  return approach(atEnd, 1, t - end, timeConstant(shape.release));
}

/** Clamp and wrap helpers for the VO scrubber. */
export function clampTime(t: number, duration: number): number {
  if (!Number.isFinite(t) || t < 0) return 0;
  return duration > 0 ? Math.min(t, duration) : 0;
}

/** RMS of a time-domain block (floats in -1..1), mapped to a 0..1 meter level with a soft knee. */
export function meterLevel(block: ArrayLike<number>): number {
  if (block.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < block.length; i++) { const v = block[i]!; s += v * v; }
  const rms = Math.sqrt(s / block.length);
  const db = gainToDb(rms);
  // -48 dBFS reads as silence, -6 dBFS as full scale.
  return Math.min(1, Math.max(0, (db + 48) / 42));
}
