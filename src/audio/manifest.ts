// Audio manifest: every sound the game will ask for, by id, and how an id becomes a file under
// assets/audio/{music,ambience,sfx,voice}/. Presence is decided by the files on disk (engine.ts
// globs them), so an entry flips from missing to present when its file lands. Present now: the
// PI voice memos in RECORDED_VOICE_IDS. Everything else still resolves as missing and callers
// fall back quietly.
//
// File naming (what the generation step must write):
//   sfx:   assets/audio/sfx/<id>-<n>.ogg        n = 1..variants (3 to 5 takes each)
//   other: assets/audio/<category>/<id>.ogg
// Each file is Opus in Ogg (.ogg or .opus) with an AAC fallback (.m4a) next to it for Safari.

export type AudioCategory = 'music' | 'ambience' | 'sfx' | 'voice';

export interface ManifestEntry {
  id: string;
  category: AudioCategory;
  /** Number of takes (one-shots: 3 to 5; everything else 1). */
  variants: number;
  /** Looping bed or music loop. */
  loop?: boolean;
  /** Plain note of what the sound is (from ART_AUDIO 5). */
  note: string;
}

const sfx = (id: string, note: string, variants = 4): ManifestEntry => ({ id, category: 'sfx', variants, note });
const music = (id: string, note: string, loop = false): ManifestEntry => ({ id, category: 'music', variants: 1, loop, note });
const amb = (id: string, note: string, loop = true): ManifestEntry => ({ id, category: 'ambience', variants: 1, loop, note });
const voice = (id: string): ManifestEntry => ({ id, category: 'voice', variants: 1, note: `PI voice memo ${id} (docs/VO_SCRIPT.md)` });

const VOICE_IDS = [
  'L1-BRIEF', 'L1-MATCHED', 'L1-BEAT', 'L1-MISSED',
  'L2-BRIEF', 'L2-MATCHED', 'L2-BEAT', 'L2-MISSED',
  'L3-BRIEF', 'L3-MATCHED', 'L3-BEAT', 'L3-MISSED',
  'L4-BRIEF', 'L4-MATCHED', 'L4-BEAT', 'L4-MISSED',
  'BLOB-WELCOME', 'BLOB-DORMANT', 'MENU-WELCOME', 'MENU-RETURN',
] as const;

/** Voice ids with recorded files in assets/audio/voice/ (.ogg and .m4a). The rest are missing. */
export const RECORDED_VOICE_IDS: readonly (typeof VOICE_IDS)[number][] = [
  'L1-BRIEF', 'L1-MATCHED', 'L1-BEAT', 'L1-MISSED',
  'L2-BRIEF', 'L2-MATCHED', 'L2-BEAT', 'L2-MISSED',
  'L3-BRIEF', 'L3-MATCHED', 'L3-BEAT', 'L3-MISSED',
  'L4-BRIEF', 'L4-MATCHED', 'L4-BEAT', 'L4-MISSED',
];

export const MANIFEST: readonly ManifestEntry[] = [
  music('menu-theme', 'Main theme: felt piano, soft pads, marimba, 72 bpm', true),
  music('lab-loop-a', 'Lab loop A, low intensity', true),
  music('lab-loop-b', 'Lab loop B, low intensity', true),
  music('stinger-matched', 'Results stinger: matched'),
  music('stinger-beat', 'Results stinger: beat it'),
  music('stinger-missed', 'Results stinger: missed'),
  music('stinger-discovery', 'Discovery stinger, 3 s'),
  music('blob-welcome', 'Blob welcome back, 6 s'),
  amb('room-tone', 'Lab at night: HVAC hum, faint electrical buzz'),
  amb('incubator', 'Incubator compressor cycling (occasional)', false),
  amb('rain', 'Rain on a large window, indoors'),
  amb('distant-building', 'Far door, building creaks (rare)', false),
  sfx('tweezers-oat', 'Tweezers placing an oat on agar'),
  sfx('pipette-drip', 'Pipette drip'),
  sfx('petri-lid', 'Petri lid lift and set, glass clink'),
  sfx('lightbox-click', 'Light box click on and off'),
  sfx('salt-sprinkle', 'Salt sprinkle'),
  sfx('scalpel-slice', 'Scalpel through gel, soft and wet'),
  sfx('maze-wall', 'Maze wall placement, plastic tick'),
  sfx('page-turn', 'Notebook page turn'),
  sfx('pencil-scribble', 'Pencil scribble'),
  sfx('stamp', 'Stamp thunk'),
  sfx('shutter', 'Camera shutter (photo mode)', 3),
  sfx('timelapse', 'Time-lapse start and stop', 3),
  sfx('medal-chime', 'Medal award chime', 3),
  sfx('discovery-chime', 'Discovery chime, subtle and warm', 3),
  ...VOICE_IDS.map(voice),
];

export const EXTENSIONS = ['ogg', 'opus', 'm4a'] as const;
export type AudioExt = typeof EXTENSIONS[number];

/** Repo-relative stem (no extension) for one take of an entry. */
export function stemPath(e: ManifestEntry, take: number): string {
  return e.category === 'sfx' ? `assets/audio/sfx/${e.id}-${take + 1}` : `assets/audio/${e.category}/${e.id}`;
}

export interface ResolvedTake { urls: Partial<Record<AudioExt, string>> }
export interface ResolvedEntry extends ManifestEntry {
  /** Takes that exist on disk, in take order (missing takes are skipped). */
  takes: ResolvedTake[];
  missing: boolean;
}

/**
 * Normalizes a bundler glob key ("../../assets/audio/sfx/x-1.ogg" or "/assets/...") to the
 * repo-relative form "assets/audio/sfx/x-1.ogg".
 */
export function normalizeKey(k: string): string {
  const i = k.indexOf('assets/audio/');
  return i >= 0 ? k.slice(i) : k;
}

/**
 * Resolves the manifest against the files that exist (a map from path to served URL). Anything
 * absent is marked missing; nothing is fetched to find out, so a missing file never reaches the
 * network or the console.
 */
export function resolveManifest(available: Record<string, string>, entries: readonly ManifestEntry[] = MANIFEST): Map<string, ResolvedEntry> {
  const files = new Map<string, string>();
  for (const [k, url] of Object.entries(available)) files.set(normalizeKey(k), url);
  const out = new Map<string, ResolvedEntry>();
  for (const e of entries) {
    const takes: ResolvedTake[] = [];
    for (let t = 0; t < Math.max(1, e.variants); t++) {
      const stem = stemPath(e, t);
      const urls: Partial<Record<AudioExt, string>> = {};
      for (const ext of EXTENSIONS) { const u = files.get(`${stem}.${ext}`); if (u) urls[ext] = u; }
      if (Object.keys(urls).length) takes.push({ urls });
    }
    out.set(e.id, { ...e, takes, missing: takes.length === 0 });
  }
  return out;
}

/**
 * Chooses the URL to load for one take: Opus in Ogg when the browser can decode it, AAC otherwise,
 * or null when the browser can play neither of the files present.
 */
export function chooseUrl(take: ResolvedTake, canPlay: (mime: string) => boolean): string | null {
  const opus = canPlay('audio/ogg; codecs=opus');
  if (opus && take.urls.ogg) return take.urls.ogg;
  if (opus && take.urls.opus) return take.urls.opus;
  if (take.urls.m4a && canPlay('audio/mp4; codecs=mp4a.40.2')) return take.urls.m4a;
  return null;
}

/** Entries of one category (for preloading a set). */
export function idsOf(category: AudioCategory, entries: readonly ManifestEntry[] = MANIFEST): string[] {
  return entries.filter((e) => e.category === category).map((e) => e.id);
}
