// BRAINLESS entry.
//   ?harness=<scenario>   the QA harness (no three.js)
//   ?look=1 or ?preset=   the bare look build (render/look.ts), as driven by tools/qa/shots.mjs
//   otherwise             the game: app shell, loading screen, main menu (src/app)

import { parseHarnessParams } from './core/harness/params';

const app = document.getElementById('app');

function show(text: string): void {
  if (app) app.textContent = text;
}

/** The static loading backdrop from index.html (M8 S1); the game's loading screen takes over from it. */
function dropBootScreen(fade = false): void {
  const b = document.getElementById('boot');
  if (!b) return;
  if (!fade) { b.remove(); return; }
  b.classList.add('is-gone');
  window.setTimeout(() => b.remove(), 450);
}

async function boot(): Promise<void> {
  let params;
  try {
    params = parseHarnessParams(window.location.search);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    show(msg);
    console.error(`[harness] ${msg}`);
    return;
  }
  if (!params) {
    const q = new URLSearchParams(window.location.search);
    if (q.get('look') === '1' || q.has('preset')) { dropBootScreen(); await bootLook(); }
    else await bootGame();
    return;
  }
  dropBootScreen();
  const p = params;
  // Scenario kinds and detectors register themselves on import.
  await import('./sim/dummy/counter');
  await import('./sim/physarum/scenario');
  const { runHarness } = await import('./core/harness/run');
  const lines: string[] = [`harness: ${p.scenario} seed ${p.seed}`];
  await runHarness(p, {
    onStatus: (line) => {
      lines.push(line);
      show(lines.join('\n'));
    },
  });
}

async function bootGame(): Promise<void> {
  const canvas = document.getElementById('c') as HTMLCanvasElement | null;
  const root = document.getElementById('ui');
  if (!canvas || !root) { show('BRAINLESS'); return; }
  const { bootApp } = await import('./app/index.tsx');
  await bootApp(root, canvas, () => dropBootScreen(true));
}

async function bootLook(): Promise<void> {
  const canvas = document.getElementById('c') as HTMLCanvasElement | null;
  if (!canvas) { show('BRAINLESS'); return; }
  show('growing a slime mold');
  try {
    const { startLook } = await import('./render/look');
    await startLook(canvas, app);
  } catch (e) {
    const msg = e instanceof Error ? `${e.message}
${e.stack ?? ''}` : String(e);
    show(`BRAINLESS could not start: ${msg}`);
    console.error(e);
    window.__LOOK__ = { ready: false, error: msg } as unknown as typeof window.__LOOK__;
  }
}

void boot();
