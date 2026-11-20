// BRAINLESS entry. `?harness=<scenario>` runs the QA harness; otherwise the
// look build (render/look.ts). three.js loads only on the look path.

import { parseHarnessParams } from './core/harness/params';

const app = document.getElementById('app');

function show(text: string): void {
  if (app) app.textContent = text;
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
    await bootLook();
    return;
  }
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
