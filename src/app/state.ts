// App state (M4 shell): Preact signals for the mode router, loading screen, HUD and settings.
// Pure state only; the side effects (look lifecycle, tools) live in shell.ts and tools.ts.
import { signal, computed, effect } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import type { SpeedId } from './speed.ts';

export type Mode = 'boot' | 'menu' | 'experiment' | 'sandbox' | 'maplab' | 'blob' | 'beat';
export type MenuPage = 'home' | 'experiments' | 'settings' | 'credits';
export type ToolId = 'tweezers' | 'pipette' | 'projector' | 'salt' | 'scalpel';
export type PillId = 'rail' | 'mst' | 'gabriel' | 'rng' | 'delaunay' | 'light' | 'labels';
export type ViewId = 'bench' | 'macro';

export const ALL_TOOLS: readonly ToolId[] = ['tweezers', 'pipette', 'projector', 'salt', 'scalpel'];
export const ALL_PILLS: readonly PillId[] = ['rail', 'mst', 'gabriel', 'rng', 'delaunay', 'light', 'labels'];

export const mode = signal<Mode>('boot');
export const menuPage = signal<MenuPage>('home');

export interface LoadingState { visible: boolean; frac: number; stage: string; title: string; error: string | null }
export const loading = signal<LoadingState>({ visible: true, frac: 0, stage: 'fonts', title: 'Preparing the lab', error: null });

/** Guidance card (top left): phase name, one plain-English line, one action. */
export interface Guidance { phase: string; line: string; action?: { label: string; run: () => void } }

export const hud = {
  simSeconds: signal(0),
  speed: signal<SpeedId>('10x'),
  achievedX: signal(0),
  view: signal<ViewId>('macro'),
  lightBox: signal(false),
  overlays: signal<Record<PillId, boolean>>({ rail: false, mst: false, gabriel: false, rng: false, delaunay: false, light: true, labels: false }),
  /** Pills the current dish supports (rail and labels need a map level, light needs a light mask). */
  pillsAvailable: signal<ReadonlySet<PillId>>(new Set()),
  tool: signal<ToolId | null>(null),
  toolsAllowed: signal<readonly ToolId[]>(ALL_TOOLS),
  /** Automatic guidance from the sandbox phase reader. */
  autoGuidance: signal<Guidance | null>(null),
  /** Guidance set by a level script; wins over the automatic one. */
  guidanceOverride: signal<Guidance | null>(null),
  /** Increments on every tool use (the tray flashes the active object). */
  toolUses: signal(0),
};
export const guidance = computed(() => hud.guidanceOverride.value ?? hud.autoGuidance.value);

/** Results-screen slot: a level flow renders its journal plate here (shown over the run). */
export const resultsSlot = signal<ComponentChildren | null>(null);

// ---------- settings (persisted per browser; storage may be unavailable) ----------
export type QualityTier = 'low' | 'medium' | 'high';
export interface Settings { quality: QualityTier; master: number; music: number; sfx: number; reduceMotion: boolean }
const DEFAULTS: Settings = { quality: 'high', master: 0.8, music: 0.6, sfx: 0.8, reduceMotion: false };
const KEY = 'brainless.settings.v1';

function loadSettings(): Settings {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch { /* private window or blocked storage: defaults */ }
  return { ...DEFAULTS };
}
export const settings = signal<Settings>(typeof window === 'undefined' ? { ...DEFAULTS } : loadSettings());
export function updateSettings(p: Partial<Settings>): void { settings.value = { ...settings.value, ...p }; }
if (typeof window !== 'undefined') {
  effect(() => {
    const s = settings.value;
    try { window.localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
  });
}

/** Render scale per quality tier (drawing buffer against CSS pixels times devicePixelRatio). */
export const RENDER_SCALE: Record<QualityTier, number> = { low: 0.6, medium: 0.8, high: 1 };
