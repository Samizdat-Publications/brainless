// M8 polish track T5: before and after shots of the Sandbox toys and tools in the real UI.
//   node tools/qa/m8-sandbox.mjs --tag before|after [--only dye,salt,...]
// Real pointer events through the tray and the toy box. Writes qa/shots/m8/<tag>-*.png (gitignored).
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, openPage } from './browser.mjs';

const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const arg = (k, d) => (has(k) ? args[args.indexOf(k) + 1] : d);
const TAG = arg('--tag', 'dev');
const ONLY = arg('--only', '');
const want = (k) => !ONLY || ONLY.split(',').includes(k);
const W = Number(arg('--w', 1920)); const H = Number(arg('--h', 1080));
const OUT = 'qa/shots/m8';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[m8 ${new Date().toISOString().slice(11, 19)}]`, ...a);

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
async function shot(page, name) { const p = `${OUT}/${TAG}-${name}.png`; await page.screenshot({ path: p }); log('shot', p); return p; }
async function clickDish(page, x, y) { const s = await scr(page, x, y); await page.mouse.click(s.x, s.y); await sleep(120); }
async function dragDish(page, pts) {
  const s = await scr(page, pts[0][0], pts[0][1]);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  for (const [x, y] of pts.slice(1)) { const p = await scr(page, x, y); await page.mouse.move(p.x, p.y, { steps: 8 }); await sleep(30); }
  await page.mouse.up();
}
const speed = (page, s) => page.evaluate((v) => window.__APP__.hudApi.setSpeed(v), s);
const tool = (page, t) => page.evaluate((v) => window.__APP__.hudApi.selectTool(v), t);
const zoom = (page, z, x = 0.5, y = 0.5) => page.evaluate(([z, x, y]) => window.__APP__.getLook().setZoom(z, x - 0.5, y - 0.5, true), [z, x, y]);

const server = await createServer({ server: { port: 5241, strictPort: false, host: '127.0.0.1', hmr: false, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
const out = { tag: TAG, shots: [] };
let errs = [];
try {
  const { page, errors } = await openPage(browser, `${base}/?w=${W}&h=${H}`, { width: W, height: H });
  errs = errors;
  await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'menu');
  await page.evaluate(() => window.__APP__.startSandbox());
  await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 600000, 'sandbox');
  await sleep(2500);
  if (want('start')) out.shots.push(await shot(page, 'start'));
  await speed(page, 'pause');
  await page.evaluate((n) => window.__APP__.getLook().runSteps(n), 5000);
  await page.evaluate(() => window.__APP__.getLook().frames(30));
  if (want('start')) out.shots.push(await shot(page, 'grown'));
  if (want('status')) {
    await speed(page, '100x'); await sleep(12000); await speed(page, 'pause'); await sleep(600);
    out.shots.push(await shot(page, 'status'));
    out.status = await page.evaluate(() => window.__APP__.hud.autoGuidance.value?.line ?? null);
  }

  if (want('dye')) {
    const p = await page.evaluate(async () => {
      const l = window.__APP__.getLook();
      const live = await l.analyzeNow();
      let best = null; let bs = -1;
      for (const e of live?.graph.edges ?? []) {
        const path = e.path ?? [[live.graph.nodes[e.a].x, live.graph.nodes[e.a].y], [live.graph.nodes[e.b].x, live.graph.nodes[e.b].y]];
        const s = (e.thickness ?? 0) * Math.min(e.length, 0.15);
        if (s > bs) { bs = s; const m = path[Math.floor(path.length / 2)]; best = { x: m[0], y: m[1] }; }
      }
      return best;
    });
    log('dye at', p);
    await tool(page, 'dye');
    await clickDish(page, p.x, p.y);
    await tool(page, null);
    await speed(page, '10x');
    await sleep(1200); out.shots.push(await shot(page, 'dye-1'));
    await sleep(2500); out.shots.push(await shot(page, 'dye-2'));
    await speed(page, 'pause');
    await zoom(page, 2.4, p.x, p.y); await sleep(500);
    out.shots.push(await shot(page, 'dye-zoom'));
    await speed(page, '10x'); await sleep(3000); await speed(page, 'pause'); await sleep(300);
    out.shots.push(await shot(page, 'dye-zoom2'));
    await page.evaluate(() => window.__APP__.getLook().sim.dye?.clear());
    await zoom(page, 1);
  }

  if (want('salt')) {
    await tool(page, 'salt');
    for (const [x, y] of [[0.3, 0.3], [0.33, 0.32], [0.7, 0.62]]) await clickDish(page, x, y);
    await tool(page, null);
    await speed(page, '10x'); await sleep(1500); await speed(page, 'pause'); await sleep(300);
    out.shots.push(await shot(page, 'salt'));
    await zoom(page, 3, 0.31, 0.31); await sleep(500);
    out.shots.push(await shot(page, 'salt-zoom'));
    await zoom(page, 1);
  }

  if (want('light')) {
    await tool(page, 'projector');
    await dragDish(page, [[0.62, 0.28], [0.7, 0.3], [0.76, 0.36]]);
    await tool(page, null);
    await sleep(500);
    out.shots.push(await shot(page, 'light'));
  }

  if (want('sugar')) {
    await page.locator('.bl-toy-lid').click().catch(() => {});
    await sleep(200);
    if (!(await page.evaluate(() => window.__TOYBOX__?.state.open.value))) await page.locator('.bl-toy-lid').click();
    await page.locator('.bl-toy', { hasText: 'Sugar cube' }).first().click();
    await clickDish(page, 0.36, 0.66);
    await page.keyboard.press('Escape');
    await sleep(500);
    out.shots.push(await shot(page, 'sugar-1'));
    await zoom(page, 2.6, 0.36, 0.66); await sleep(500);
    out.shots.push(await shot(page, 'sugar-zoom'));
    await zoom(page, 1);
    await speed(page, '100x'); await sleep(4500); await speed(page, 'pause'); await sleep(300);
    await zoom(page, 2.6, 0.36, 0.66); await sleep(500);
    out.shots.push(await shot(page, 'sugar-2'));
    await zoom(page, 1);
  }

  if (want('oats')) {
    await tool(page, 'tweezers');
    for (const [x, y] of [[0.5, 0.86], [0.52, 0.87], [0.25, 0.5], [0.26, 0.51]]) await clickDish(page, x, y);
    await tool(page, null);
    await sleep(400);
    out.shots.push(await shot(page, 'oats'));
    await zoom(page, 2.6, 0.26, 0.5); await sleep(500);
    out.shots.push(await shot(page, 'oats-zoom'));
    await zoom(page, 1);
    await page.evaluate(() => window.__APP__.hudApi.setView('bench')); await sleep(2500);
    out.shots.push(await shot(page, 'oats-bench'));
    await page.evaluate(() => window.__APP__.hudApi.setView('macro')); await sleep(2000);
  }

  if (want('ui')) {
    await page.evaluate(() => window.__APP__.hudApi.toggleLightBox()); await sleep(1800);
    out.shots.push(await shot(page, 'lightbox'));
    await page.evaluate(() => window.__APP__.hudApi.toggleLightBox()); await sleep(1200);
    await tool(page, 'dye'); await sleep(300);
    const b = await page.locator('.bl-tool', { hasText: 'Food dye' }).first().boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await sleep(900);
    out.shots.push(await shot(page, 'tooltips'));
    await tool(page, null);
    const s = await page.locator('.bl-stress-open').first().boundingBox().catch(() => null);
    if (s) { await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2); await sleep(900); out.shots.push(await shot(page, 'stress-tip')); }
    await page.mouse.move(10, 500);
  }

  if (want('speed')) {
    await speed(page, '1000x'); await sleep(4000);
    out.shots.push(await shot(page, 'speed'));
    out.achieved = await page.evaluate(() => window.__APP__.hud.achievedX.value);
  }
} catch (e) {
  out.error = String(e?.stack ?? e); log('ERROR', out.error);
} finally {
  out.consoleErrors = errs.slice(0, 10);
  writeFileSync(`${OUT}/${TAG}.json`, JSON.stringify(out, null, 2));
  log('errors', errs.length, out.error ? 'FAIL' : 'done');
  await browser.close();
  await server.close();
  process.exit(out.error ? 1 : 0);
}
