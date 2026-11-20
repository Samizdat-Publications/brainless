// Campaign progress (medals, unlocks, last country) per browser. localStorage for M4, wrapped so a
// private window or blocked storage just means nothing is remembered; IndexedDB arrives in M7.
import { bestMedal, type MedalTier } from './medals.ts';

export interface LevelProgress { medal: MedalTier | null; runs: number; country?: string }
export interface Progress { v: 1; levels: Record<string, LevelProgress>; unlocks: string[] }

const KEY = 'brainless.progress.v1';
const empty = (): Progress => ({ v: 1, levels: {}, unlocks: [] });

export interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }
function store(): StorageLike | null {
  try { return typeof window !== 'undefined' ? window.localStorage : null; } catch { return null; }
}

export function loadProgress(s: StorageLike | null = store()): Progress {
  try {
    const raw = s?.getItem(KEY);
    if (!raw) return empty();
    const p = JSON.parse(raw) as Partial<Progress>;
    if (p.v !== 1 || typeof p.levels !== 'object' || !p.levels) return empty();
    return { v: 1, levels: p.levels, unlocks: Array.isArray(p.unlocks) ? p.unlocks.filter((x): x is string => typeof x === 'string') : [] };
  } catch { return empty(); }
}

export function saveProgress(p: Progress, s: StorageLike | null = store()): void {
  try { s?.setItem(KEY, JSON.stringify(p)); } catch { /* storage full or blocked: keep playing */ }
}

/** Records one finished run: keeps the best medal, counts runs, adds the level's unlocks when it earned a medal. */
export function recordRun(p: Progress, levelId: string, medal: MedalTier | null, unlocks: readonly string[], extra: Partial<LevelProgress> = {}): Progress {
  const prev = p.levels[levelId] ?? { medal: null, runs: 0 };
  const levels = { ...p.levels, [levelId]: { ...prev, ...extra, medal: bestMedal(prev.medal, medal), runs: prev.runs + 1 } };
  const u = new Set(p.unlocks);
  if (medal) for (const x of unlocks) u.add(x);
  return { v: 1, levels, unlocks: [...u] };
}
