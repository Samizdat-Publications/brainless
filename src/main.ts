// BRAINLESS entry. `?harness=<scenario>` runs the QA harness; otherwise the
// M0 placeholder. No three.js on this path.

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
    show('BRAINLESS: M0');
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

void boot();
