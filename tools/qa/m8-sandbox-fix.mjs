// M8 release blockers in the Sandbox: Bench light box, projector light, eaten oats, top speed.
//   node tools/qa/m8-sandbox-fix.mjs --tag before|after [--only speed,lightbox,light,oat]
// Writes qa/shots/m8/fix-<tag>-*.png (gitignored) and qa/shots/m8/fix-<tag>.json.
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, openPage } from './browser.mjs';

const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const arg = (k, d) => (has(k) ? args[args.indexOf(k) + 1] : d);
const TAG = arg('--tag', 'dev');
const ONLY = arg('--only', '');
const want = (k) => !ONLY || ONLY.split(',').includes(k);
const W = Number(arg('--w', 1600)); const H = Number(arg('--h', 900));
const OUT = 'qa/shots/m8';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[fix ${new Date().toISOString().slice(11, 19)}]`, ...a);

async function waitFor(page, pred, a, timeout, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(pred, a);
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}`);
    await sleep(200);
  }
}
const scr = (page, x, y) => page.evaluate(([x, y]) => window.__APP__.hudApi.dishToScreen(x, y), [x, y]);
async function shot(page, name) { const p = `${OUT}/fix-${TAG}-${name}.png`; await page.screenshot({ path: p }); log('shot', p); return p; }
async function dragDish(page, pts) {
  const s = await scr(page, pts[0][0], pts[0][1]);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  for (const [x, y] of pts.slice(1)) { const p = await scr(page, x, y); await page.mouse.move(p.x, p.y, { steps: 10 }); await sleep(30); }
  await page.mouse.up();
}
const speed = (page, s) => page.evaluate((v) => window.__APP__.hudApi.setSpeed(v), s);
const tool = (page, t) => page.evaluate((v) => window.__APP__.hudApi.selectTool(v), t);
const zoom = (page, z, x = 0.5, y = 0.5) => page.evaluate(([z, x, y]) => window.__APP__.getLook().setZoom(z, x - 0.5, y - 0.5, true), [z, x, y]);
const view = (page, v) => page.evaluate((v) => window.__APP__.hudApi.setView(v), v);
const lightBox = (page, on) => page.evaluate((on) => { if (window.__APP__.hud.lightBox.value !== on) window.__APP__.hudApi.toggleLightBox(); }, on);
const hours = (page) => page.evaluate(() => window.__APP__.getLook().sim.simSeconds / 3600);
async function runHours(page, h) {
  const sps = await page.evaluate(() => window.__APP__.getLook().sim.params[0].secondsPerStep);
  let n = Math.round((h * 3600) / sps);
  while (n > 0) { const k = Math.min(n, 1500); await page.evaluate((k) => window.__APP__.getLook().runSteps(k), k); n -= k; }
  await page.evaluate(() => window.__APP__.getLook().frames(20));
}

const server = await createServer({ server: { port: 5251, strictPort: false, host: '127.0.0.1', hmr: false, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
const out = { tag: TAG, shots: [] };
let errs = [];
try {
  const { page, errors } = await openPage(browser, `${base}/?w=${W}&h=${H}`, { width: W, height: H });
  errs = errors;
  for (let k = 0; ; k++) {
    try { await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 300000, 'menu'); break; } catch (e) { if (k >= 2) throw e; log('reloading'); await page.reload(); }
  }
  await page.evaluate(() => window.__APP__.startSandbox());
  await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 600000, 'sandbox');
  out.field = await page.evaluate(() => window.__APP__.getLook().sim.size);
  await sleep(2500);

  if (want('speed')) {
    out.speed = {};
    for (const s of ['10x', '100x', '1000x']) {
      await speed(page, s); await sleep(9000);
      out.speed[s] = await page.evaluate(() => ({ x: window.__APP__.hud.achievedX.value, offer: window.__APP__.hud.speedOffer?.value ?? null, spf: window.__APP__.getLook().budgetSpf, stepMs: window.__APP__.getLook().stepCostMs }));
      log('speed', s, JSON.stringify(out.speed[s]));
      out.shots.push(await shot(page, `speed-${s}`));
    }
    const t0 = Date.now(); const h0 = await hours(page);
    await speed(page, '1000x'); await sleep(20000);
    out.speed.hoursPerMinute = ((await hours(page)) - h0) / ((Date.now() - t0) / 60000);
    log('sim hours per real minute at the top chip', out.speed.hoursPerMinute.toFixed(1));
  }
  await speed(page, 'pause');
  // Grow an established network (about hour 10).
  const h = await hours(page);
  if (h < 10) await runHours(page, 10 - h);
  out.hourAtTests = await hours(page);

  if (want('lightbox')) {
    await view(page, 'bench'); await lightBox(page, true); await sleep(2500);
    out.shots.push(await shot(page, 'lightbox-bench'));
    await view(page, 'macro'); await sleep(2500);
    out.shots.push(await shot(page, 'lightbox-macro'));
    await lightBox(page, false); await sleep(1500);
    await view(page, 'bench'); await sleep(2500);
    out.shots.push(await shot(page, 'bench'));
    await view(page, 'macro'); await sleep(2500);
  }

  if (want('light')) {
    // Across the thickest tube near the middle of the network.
    const fixed = arg('--lightAt', '');
    const p = fixed ? { x: Number(fixed.split(',')[0]), y: Number(fixed.split(',')[1]) } : await page.evaluate(async () => {
      const l = window.__APP__.getLook();
      const live = await l.analyzeNow();
      let best = null; let bs = -1;
      for (const e of live?.graph.edges ?? []) {
        const path = e.path ?? [[live.graph.nodes[e.a].x, live.graph.nodes[e.a].y], [live.graph.nodes[e.b].x, live.graph.nodes[e.b].y]];
        const s = (e.thickness ?? 0) * Math.min(e.length, 0.15);
        if (s > bs) { bs = s; const m = path[Math.floor(path.length / 2)]; best = { x: m[0], y: m[1] }; }
      }
      return best ?? { x: 0.45, y: 0.5 };
    });
    out.lightAt = p;
    await tool(page, 'projector');
    await dragDish(page, [[p.x - 0.06, p.y - 0.03], [p.x, p.y], [p.x + 0.06, p.y + 0.03]]);
    await tool(page, null);
    await page.evaluate(() => window.__APP__.getLook().frames(10));
    await sleep(800);
    out.shots.push(await shot(page, 'light-h0'));
    await zoom(page, 2.6, p.x, p.y); await sleep(1500);
    out.shots.push(await shot(page, 'light-h0-zoom'));
    await zoom(page, 1); await sleep(300);
    await runHours(page, 6);
    await sleep(800);
    out.shots.push(await shot(page, 'light-h6'));
    await zoom(page, 2.6, p.x, p.y); await sleep(1500);
    out.shots.push(await shot(page, 'light-h6-zoom'));
    await zoom(page, 1); await sleep(300);
  }

  if (want('oat')) {
    await runHours(page, 4);
    const f = await page.evaluate(() => {
      const l = window.__APP__.getLook(); const s = l.sim.size;
      const fs = l.sim.food.map((f) => ({ id: f.id, x: f.x / s, y: f.y / s, rem: (f.P + f.C) / Math.max(1e-6, f.P0 + f.C0) }));
      fs.sort((a, b) => a.rem - b.rem);
      return { fs, line: window.__APP__.hud.autoGuidance.value?.line ?? null, phase: window.__APP__.hud.autoGuidance.value?.phase ?? null };
    });
    out.oats = f;
    log('oats', JSON.stringify(f));
    out.shots.push(await shot(page, 'oats'));
    const e = f.fs[0];
    await zoom(page, 4, e.x, e.y); await sleep(1500);
    out.shots.push(await shot(page, 'oat-eaten-zoom'));
    const full = f.fs[f.fs.length - 1];
    await zoom(page, 4, full.x, full.y); await sleep(1500);
    out.shots.push(await shot(page, 'oat-full-zoom'));
    await zoom(page, 1);
  }
} catch (e) {
  out.error = String(e?.stack ?? e);
  console.error(e);
} finally {
  out.errors = errs.slice(0, 20);
  writeFileSync(`${OUT}/fix-${TAG}.json`, JSON.stringify(out, null, 2));
  await browser.close();
  await server.close();
}
