// Achieved clock speed per speed button (M8 polish T8).
//   npm run qa:speed                               Sandbox, Map Lab (Ohio) and Level 3 (Tokyo), 1600 x 900
//   npm run qa:speed -- --modes sandbox,maplab     a subset
//   BRAINLESS_HEADED=1 BRAINLESS_VSYNC=1 npm run qa:speed   on the real display with vsync (the table in docs/evidence/m8/speed.md)
// For each mode and each speed chip it sets the chip, lets the clock settle, then samples the HUD's
// achieved speed (hud.achievedX, the same number the clock shows) and the frame rate for a few seconds.
// Also reads the HUD's offered chips (hud.speedOffer) so the table shows what the buttons promise.
// Writes qa/results/speed.json. Check nvidia-smi first: other agents' Chrome processes skew it.
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, openPage, assertAdapter } from './browser.mjs';

const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const arg = (k, d) => (has(k) ? args[args.indexOf(k) + 1] : d);
const W = Number(arg('--w', 1600)); const H = Number(arg('--h', 900));
const MODES = arg('--modes', 'sandbox,maplab,tokyo').split(',');
const SPEEDS = arg('--speeds', '1x,10x,100x,1000x').split(',');
const SETTLE = Number(arg('--settle', 3000)); const SAMPLE = Number(arg('--sample', 5000));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[speed ${new Date().toISOString().slice(11, 19)}]`, ...a);

async function waitFor(page, pred, a, timeout, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(pred, a);
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}`);
    await sleep(200);
  }
}

async function measure(page, id) {
  await page.evaluate((v) => { window.__APP__.hud.speed.value = v; }, id);
  await sleep(SETTLE);
  const r = await page.evaluate(async (ms) => {
    const l = window.__APP__.getLook();
    const xs = []; let frames = 0; let run = true;
    const raf = () => { frames++; if (run) requestAnimationFrame(raf); };
    requestAnimationFrame(raf);
    const s0 = l.sim.simSeconds; const t0 = performance.now();
    const iv = window.setInterval(() => xs.push(window.__APP__.hud.achievedX.value), 250);
    await new Promise((res) => setTimeout(res, ms));
    window.clearInterval(iv); run = false;
    const dt = (performance.now() - t0) / 1000;
    const clockX = (l.sim.simSeconds - s0) / dt / 60;
    xs.sort((a, b) => a - b);
    return { hudX: xs[Math.floor(xs.length / 2)] ?? 0, clockX, fps: frames / dt, maxSpf: l.maxSpf, offer: window.__APP__.hud.speedOffer?.value ?? null };
  }, SAMPLE);
  return { speed: id, ...r };
}

const server = await createServer({ server: { port: 5231, strictPort: false, host: '127.0.0.1', hmr: false, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
const out = { when: new Date().toISOString(), headed: process.env.BRAINLESS_HEADED === '1', vsync: process.env.BRAINLESS_VSYNC === '1', w: W, h: H, modes: {} };
let ok = true;
try {
  for (const m of MODES) {
    const { page, errors } = await openPage(browser, `${base}/?w=${W}&h=${H}`, { width: W, height: H });
    if (m === MODES[0]) out.adapter = await assertAdapter(page, { requireNvidia: true }).then((i) => i.description || i.architecture);
    // A first load can die on Vite's dependency re-optimisation (hmr is off): reload and try again.
    for (let k = 0; ; k++) {
      try { await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 150000, 'main menu'); break; } catch (e) { if (k >= 2) throw e; log('reloading'); await page.reload(); }
    }
    if (m === 'sandbox') {
      await page.evaluate(() => window.__APP__.startSandbox());
      await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 600000, 'sandbox');
    } else if (m === 'maplab') {
      await page.locator('[data-layer="menu"]').getByText('Map Lab', { exact: true }).first().click();
      await waitFor(page, () => window.__MAPLAB__?.ml.world.value && window.__MAPLAB__.ml.preview.value, null, 60000, 'map lab picker');
      await page.evaluate((t) => window.__MAPLAB__.choose(t), 'ohio');
      await waitFor(page, () => window.__MAPLAB__.ml.preview.value?.id === 'ohio', null, 30000, 'region preview');
      await page.getByRole('button', { name: 'Grow it' }).click();
      await waitFor(page, () => window.__APP__.mode.value === 'mapgrow' && !window.__APP__.loading.value.visible, null, 300000, 'map lab dish');
    } else if (m === 'tokyo') {
      await page.evaluate(() => window.__APP__.goToMenu('experiments'));
      await sleep(700);
      await page.locator('.bl-exp li', { hasText: 'Tokyo' }).first().getByRole('button', { name: /Set up/ }).click();
      await waitFor(page, () => window.__LEVEL__?.flow().phase === 'brief' && !window.__APP__.loading.value.visible, null, 600000, 'tokyo brief');
      await sleep(600);
      await page.locator('.bl-begin').click();
      await waitFor(page, () => window.__LEVEL__?.flow().phase === 'run', null, 30000, 'run');
    }
    await sleep(1500);
    const rows = [];
    for (const s of SPEEDS) {
      const r = await measure(page, s);
      rows.push(r);
      log(m, s, `hud ${r.hudX.toFixed(1)}x clock ${r.clockX.toFixed(1)}x fps ${r.fps.toFixed(0)} maxSpf ${r.maxSpf}`);
    }
    out.modes[m] = { rows, consoleErrors: errors.slice(0, 5) };
    if (errors.length) { ok = false; log('console errors', errors.slice(0, 3)); }
    await page.context().close();
  }
} catch (e) {
  ok = false; out.error = String(e?.stack ?? e); log('ERROR', out.error);
} finally {
  out.ok = ok;
  mkdirSync('qa/results', { recursive: true });
  writeFileSync('qa/results/speed.json', JSON.stringify(out, null, 2));
  log('wrote qa/results/speed.json', ok ? 'PASS' : 'FAIL');
  await browser.close();
  await server.close();
  process.exit(ok ? 0 : 1);
}
