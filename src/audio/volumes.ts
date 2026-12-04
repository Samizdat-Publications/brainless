// Bus volumes from the settings sliders (0 to 1), persisted per browser. Storage may be missing or
// blocked (private window), so every read and write is guarded and defaults always work.
import { effect, signal } from '@preact/signals';

export type BusId = 'master' | 'music' | 'ambience' | 'sfx' | 'voice' | 'organism';
export type Volumes = Record<BusId, number>;

export const BUS_IDS: readonly BusId[] = ['master', 'music', 'ambience', 'sfx', 'voice', 'organism'];
/** Organism sonification starts low (ART_AUDIO 5). */
// Organism sonification is off by default and ambience a little lower (blind critic r02: a harsh buzz
// and rattle under the music); both can be raised in Settings.
export const DEFAULT_VOLUMES: Volumes = { master: 0.8, music: 0.6, ambience: 0.45, sfx: 0.8, voice: 0.9, organism: 0 };

const KEY = 'brainless.audio.v1';
/** The M4 shell kept master, music and effects in the general settings; seed from them once. */
const LEGACY_KEY = 'brainless.settings.v1';

function clamp01(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d;
}

/** Merges stored values over the defaults, dropping anything malformed. */
export function sanitizeVolumes(raw: unknown, base: Volumes = DEFAULT_VOLUMES): Volumes {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...base };
  for (const k of BUS_IDS) out[k] = clamp01(o[k], base[k]);
  return out;
}

function storage(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}

function read(key: string): unknown {
  try { const s = storage()?.getItem(key); return s ? JSON.parse(s) as unknown : null; } catch { return null; }
}

export function loadVolumes(): Volumes {
  const own = read(KEY);
  if (own) return sanitizeVolumes(own);
  const legacy = read(LEGACY_KEY) as Record<string, unknown> | null;
  return sanitizeVolumes(legacy ? { master: legacy.master, music: legacy.music, sfx: legacy.sfx } : null);
}

export const volumes = signal<Volumes>(loadVolumes());

export function setVolume(bus: BusId, v: number): void {
  volumes.value = { ...volumes.value, [bus]: clamp01(v, volumes.value[bus]) };
}

if (typeof window !== 'undefined') {
  effect(() => {
    const v = volumes.value;
    try { storage()?.setItem(KEY, JSON.stringify(v)); } catch { /* storage blocked: keep in memory */ }
  });
}
