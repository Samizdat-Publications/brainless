// BRAINLESS app shell: boot plus the public hooks the level flow builds on (PLAN M4 tasks 1 to 5).
//
//   startExperiment(levelId)    load a registered experiment's dish and open the run HUD
//   registerExperiment(def)     add or replace a level in the notebook index (preset, tools, query)
//   onExperimentStart(cb)       called with (levelId, look) once the level's dish is ready
//   onDishFrame(cb)             per-frame callback with (look, dt) for level scripts and detectors
//   hudApi                      guidance card, tool tray, overlays, speed, view (below)
//   resultsSlot                 set to a Preact node to show the results plate over the run
//   startSandbox(), goToMenu(page?), openStub(mode)
import { render } from 'preact';
import { App } from './App.tsx';
import { dishToScreen } from './tools.ts';
import { benchmarkQuality, benchState, resumeStats, boot as bootShell, getCanvas, selectTool, setOverlay, setSpeed, setView, toggleLightBox, startExperiment, startSandbox, goToMenu, openStub, getLook, registerExperiment, listExperiments, onExperimentStart, onDishFrame, currentExperimentId } from './shell.ts';
import { hud, loading, mode, resultsSlot, settings, updateSettings, type Guidance, type PillId, type ToolId } from './state.ts';
import { keys } from './keys.ts';
import { menuVoState, organismStats } from './sfx.ts';
import { audioLog } from '../audio/engine.ts';
import { effect } from '@preact/signals';
import type { SpeedId } from './speed.ts';

export { startExperiment, startSandbox, goToMenu, openStub, getLook, registerExperiment, listExperiments, onExperimentStart, onDishFrame, currentExperimentId, resultsSlot, mode };
export type { ExperimentDef } from './shell.ts';
export type { Guidance, PillId, ToolId };

/** HUD API for level scripts. */
export const hudApi = {
  /** Replace the automatic guidance (null hands it back to the sandbox phase reader). */
  setGuidance(g: Guidance | null): void { hud.guidanceOverride.value = g; },
  /** Which tray objects can be picked up. */
  setTools(tools: readonly ToolId[]): void { hud.toolsAllowed.value = tools; if (hud.tool.value && !tools.includes(hud.tool.value)) hud.tool.value = null; },
  selectTool,
  setOverlay: (p: PillId, on: boolean) => setOverlay(p, on),
  setSpeed: (s: SpeedId) => setSpeed(s),
  setView, toggleLightBox,
  /** Read-only signals: sim seconds, achieved speed, current tool, tool-use counter. */
  state: hud,
  /** Dish units to CSS px in the canvas (QA scripts aim real pointer events with it). */
  dishToScreen(x: number, y: number): { x: number; y: number } | null {
    const l = getLook(); const c = getCanvas();
    return l && c ? dishToScreen(l, c, { x, y }) : null;
  },
};

declare global { interface Window { __APP__?: Record<string, unknown> } }

/** Loading timeline for QA (tools/qa/polish.mjs): [ms, stage, frac, visible] on every change. */
const loadLog: [number, string, number, boolean][] = [];
effect(() => { const l = loading.value; loadLog.push([Math.round(performance.now()), l.stage, Math.round(l.frac * 1000) / 1000, l.visible]); });

export async function bootApp(root: HTMLElement, canvas: HTMLCanvasElement, onMounted?: () => void): Promise<void> {
  loading.value = { ...loading.value, visible: true, stage: 'fonts', frac: 0.01 };
  render(<App />, root);
  onMounted?.();
  // Levels 1 to 4 register over the notebook index before the menu shows.
  const { installExperiments } = await import('../modes/experiments/index.tsx');
  installExperiments();
  window.__APP__ = { mode, loading, hud, startExperiment, startSandbox, goToMenu, openStub, getLook, hudApi, settings, updateSettings, keys, benchmarkQuality, benchState, resumeStats, menuVoState, loadLog, organismStats, audioLog };
  // The bible's two families only: load them before any text is shown.
  try {
    await Promise.all(['700 1em Literata', '600 1em Literata', '400 1em Literata', 'italic 400 1em Literata', '400 1em "IBM Plex Mono"', '500 1em "IBM Plex Mono"'].map((f) => document.fonts.load(f)));
    loading.value = { ...loading.value, frac: 0.02 };
  } catch { /* fonts still fall back */ }
  await bootShell(canvas);
}
