// Drives the game (app shell: loading screen, main menu, HUD) in real Chrome.
//   node tools/qa/app.mjs [mode] [out.png]     mode: menu | sandbox | experiments | settings | credits | stub | tokyo | tokyo-results
// Exported withApp() for qa:shots (S9). Screenshots the whole page (DOM UI over the canvas).
import { createServer } from 'vite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { launchChrome, openPage } from './browser.mjs';

export async function withApp(query, fn, opts = {}) {
  const server = await createServer({ server: { port: Number(process.env.BRAINLESS_QA_PORT ?? 5207), strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const b = await launchChrome();
  try {
    const w = opts.width ?? 2560; const h = opts.height ?? 1440;
    const { page, errors } = await openPage(b, `${base}/?w=${w}&h=${h}${query ? `&${query}` : ''}`, { width: w, height: h });
    await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, 600000, errors);
    return await fn(page, errors);
  } finally {
    await b.close();
    await server.close();
  }
}

export async function waitFor(page, pred, timeout = 120000, errors = []) {
  const t0 = Date.now();
  for (;;) {
    if (await page.evaluate(pred)) return;
    const err = await page.evaluate(() => window.__APP__?.loading?.value?.error ?? null);
    if (err) throw new Error(`app error: ${err}`);
    if (Date.now() - t0 > timeout) throw new Error(`timeout: ${errors.slice(0, 3).join(' | ')}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

export async function shot(page, path) {
  mkdirSync(dirname(path), { recursive: true });
  await page.screenshot({ path });
  console.log('shot', path);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Puts the app in a state for a capture. */
export async function goState(page, state) {
  if (state === 'menu') { await sleep(1500); return; }
  if (['experiments', 'settings', 'credits'].includes(state)) {
    await page.evaluate((p) => window.__APP__.goToMenu(p), state);
    await sleep(900); return;
  }
  if (state === 'stub') { await page.evaluate(() => window.__APP__.openStub('maplab')); await sleep(900); return; }
  if (state === 'sandbox') {
    await page.evaluate(() => window.__APP__.startSandbox());
    await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible);
    await sleep(2500); return;
  }
  if (state === 'tokyo') {
    await page.evaluate(() => window.__APP__.startExperiment('tokyo'));
    await waitFor(page, () => window.__APP__.mode.value === 'experiment' && !window.__APP__.loading.value.visible);
    await sleep(2500); return;
  }
  if (state === 'tokyo-results') {
    // The Tokyo experiment played through at the top speed to its results plate (shot S10).
    await page.evaluate(() => window.__APP__.startExperiment('tokyo'));
    await waitFor(page, () => window.__LEVEL__?.flow().phase === 'brief' && !window.__APP__.loading.value.visible, 600000);
    await sleep(500);
    await page.locator('.bl-begin').click();
    await waitFor(page, () => window.__LEVEL__?.flow().phase === 'run');
    await page.locator('.bl-chip', { hasText: '1000x' }).first().click();
    await waitFor(page, () => window.__LEVEL__?.flow().phase === 'results', 1500000);
    await sleep(2500); return;
  }
  throw new Error(`unknown state ${state}`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const state = process.argv[2] ?? 'menu';
  const out = process.argv[3] ?? `qa/shots/dev/app-${state}.png`;
  const W = Number(process.env.W ?? 2560); const H = Number(process.env.H ?? 1440);
  await withApp('', async (page, errors) => {
    await goState(page, state);
    await shot(page, out);
    const e = errors.filter((x) => !x.includes('404'));
    if (e.length) console.log('console errors:', e.slice(0, 10).join(' | '));
  }, { width: W, height: H });
}
