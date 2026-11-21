// Dye tracer and live stress test check (M5 task 9).
//   npm run qa:dye                     Sandbox at 1600 x 900, sim size 1024
//   npm run qa:dye -- --perf           also GPU frame timing with dye flowing at 2560 x 1440, size 2048
// Opens the Sandbox, lets a network form, drops dye on its thickest tube and measures:
//   - the fraction of dye mass on organism cells (visible thickness above 0.02) after a fixed sim time;
//   - the dye's spread (mass-weighted RMS distance from the drop, and the farthest cell above 0.02)
//     after the same sim time with flow on, and with dyeSpeed 0 (diffusion only), same drop point.
// Then opens the Stress test panel, cuts a tube with the scalpel (real pointer events) and waits for
// the attack line. Writes qa/results/dye.json, qa/shots/m5/dye.png and qa/shots/m5/stress.png.
// Exit code 1 if the mass fraction is at most 0.95, flow does not beat diffusion, or the console has errors.
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, openPage } from './browser.mjs';

const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const arg = (k, d) => (has(k) ? args[args.indexOf(k) + 1] : d);
const W = Number(arg('--w', 1600)); const H = Number(arg('--h', 900));
const SIZE = Number(arg('--size', 1024));
const GROW = Number(arg('--grow', 7000));
const T = Number(arg('--steps', 300));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[dye ${new Date().toISOString().slice(11, 19)}]`, ...a);

async function waitFor(page, pred, a, timeout, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(pred, a);
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}`);
    await sleep(200);
  }
}

/** Steps the sim by n steps at spf per frame through the live frame loop (renders, so the organism mask stays current). */
async function stepLive(page, n, spf = 4) {
  const target = await page.evaluate(({ n, spf }) => {
    const l = window.__APP__.getLook();
    l.simRate = null; l.spf = spf; l.paused = false;
    return l.sim.stepIndex + n;
  }, { n, spf });
  await waitFor(page, (t) => window.__APP__.getLook().sim.stepIndex >= t, target, 600000, `step ${target}`);
  await page.evaluate(() => { window.__APP__.getLook().paused = true; });
  await sleep(150);
}

/** Drops dye at p with the given dyeSpeed, waits for its flow field, steps T, measures. */
async function dyeRun(page, p, dyeSpeed) {
  await page.evaluate(({ p, dyeSpeed }) => {
    const l = window.__APP__.getLook();
    l.paused = true;
    l.sim.dye?.clear();
    l.sim.params[0].dyeSpeed = dyeSpeed;
    l.dropDye(p.x, p.y, 0.008);
  }, { p, dyeSpeed });
  await waitFor(page, () => { const l = window.__APP__.getLook(); return l.dyeFlow.lastStep >= l.sim.dye.lastDrop.step && !l.dyeFlow.busy; }, null, 60000, 'dye flow');
  const flow = await page.evaluate(() => window.__APP__.getLook().dyeFlow.last);
  await stepLive(page, T);
  return page.evaluate(async ({ p }) => {
    const l = window.__APP__.getLook();
    const sim = l.sim;
    const w = 256;
    const dye = await sim.readDye(w);
    const th = await sim.readThickness(sim.size / w, true);
    let mass = 0; let on = 0; let m2 = 0; let reach = 0;
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const v = dye[y * w + x];
      if (!(v > 0)) continue;
      const r = Math.hypot((x + 0.5) / w - p.x, (y + 0.5) / w - p.y);
      mass += v; m2 += v * r * r;
      if (th.grid[y * th.w + x] > 0.02) on += v;
      if (v > 0.02) reach = Math.max(reach, r);
    }
    return { mass, onOrganism: mass > 0 ? on / mass : 0, rms: mass > 0 ? Math.sqrt(m2 / mass) : 0, reach, steps: sim.dye.stepsRun };
  }, { p }).then((m) => ({ ...m, flow }));
}

// fs.strict off: a worktree's node_modules may be a junction to the main checkout (fonts load from there).
const server = await createServer({ server: { port: 5219, strictPort: false, host: '127.0.0.1', hmr: false, fs: { strict: false } }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
const out = { when: new Date().toISOString(), size: SIZE, growSteps: GROW, steps: T };
let ok = true;
try {
  const { page, errors } = await openPage(browser, `${base}/?w=${W}&h=${H}&size=${SIZE}`, { width: W, height: H });
  await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'main menu');
  await page.evaluate(() => window.__APP__.startSandbox());
  await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 600000, 'sandbox');
  await page.evaluate(() => window.__APP__.hudApi.setSpeed('pause'));
  log('growing', GROW, 'steps');
  const t0 = Date.now();
  await page.evaluate((n) => window.__APP__.getLook().runSteps(n), GROW);
  await stepLive(page, 30);
  log('grown in', ((Date.now() - t0) / 1000).toFixed(1), 's');
  // Drop point: the middle of the thickest long tube of the visible network.
  const pick = await page.evaluate(async () => {
    const l = window.__APP__.getLook();
    const live = await l.analyzeNow();
    if (!live) return null;
    let best = null; let bs = -1;
    for (const e of live.graph.edges) {
      const path = e.path ?? [[live.graph.nodes[e.a].x, live.graph.nodes[e.a].y], [live.graph.nodes[e.b].x, live.graph.nodes[e.b].y]];
      const s = (e.thickness ?? 0) * Math.min(e.length, 0.15);
      if (s > bs) { bs = s; const m = path[Math.floor(path.length / 2)]; best = { x: m[0], y: m[1] }; }
    }
    return { p: best, tubes: live.graph.edges.length, ft: live.score.ft, tl: live.score.tl };
  });
  if (!pick?.p) throw new Error('no network to drop dye on');
  out.drop = pick.p; out.network = { tubes: pick.tubes, ft: pick.ft, tl: pick.tl };
  log('drop at', pick.p, 'tubes', pick.tubes);

  out.diffusionOnly = await dyeRun(page, pick.p, 0);
  log('diffusion only', out.diffusionOnly);
  out.flow = await dyeRun(page, pick.p, 0.8);
  log('flow', out.flow);
  out.massOnOrganism = out.flow.onOrganism;
  out.spreadRatio = out.diffusionOnly.rms > 0 ? out.flow.rms / out.diffusionOnly.rms : null;
  out.reachRatio = out.diffusionOnly.reach > 0 ? out.flow.reach / out.diffusionOnly.reach : null;
  if (!(out.massOnOrganism > 0.95)) { ok = false; log('FAIL: dye mass on organism', out.massOnOrganism); }
  if (!(out.flow.rms > 2 * out.diffusionOnly.rms)) { ok = false; log('FAIL: flow does not clearly beat diffusion'); }

  // Screenshot: Macro, zoomed on the drop, dye still fresh enough to read (a second drop, 150 steps in).
  await page.evaluate(({ p }) => {
    const l = window.__APP__.getLook();
    l.sim.dye.clear();
    l.dropDye(p.x, p.y, 0.008);
    l.setZoom(2.2, p.x - 0.5, p.y - 0.5, true);
  }, { p: pick.p });
  await waitFor(page, () => { const l = window.__APP__.getLook(); return l.dyeFlow.lastStep >= l.sim.dye.lastDrop.step && !l.dyeFlow.busy; }, null, 60000, 'dye flow');
  await stepLive(page, 90);
  await page.evaluate(() => window.__APP__.getLook().frames(20));
  mkdirSync('qa/shots/m5', { recursive: true });
  await page.screenshot({ path: 'qa/shots/m5/dye.png' });
  log('shot qa/shots/m5/dye.png');

  // Stress test: open the panel, sample, cut a tube with the scalpel, wait for the attack line.
  await page.evaluate(() => { const l = window.__APP__.getLook(); l.setZoom(1, 0, 0, true); window.__APP__.hud.stressOpen.value = true; l.simRate = null; l.spf = 2; l.paused = false; });
  await waitFor(page, () => (window.__STRESS__?.samples.length ?? 0) >= 2, null, 60000, 'stress samples');
  const a = await page.evaluate(({ p }) => window.__APP__.hudApi.dishToScreen(p.x - 0.02, p.y - 0.02), { p: pick.p });
  const b = await page.evaluate(({ p }) => window.__APP__.hudApi.dishToScreen(p.x + 0.02, p.y + 0.02), { p: pick.p });
  await page.evaluate(() => window.__APP__.hudApi.selectTool('scalpel'));
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 10, a.y + ((b.y - a.y) * i) / 10);
  await page.mouse.up();
  await page.evaluate(() => window.__APP__.hudApi.selectTool(null));
  await waitFor(page, () => window.__STRESS__?.attacks[0]?.low != null, null, 60000, 'attack measured');
  await page.evaluate(() => { const l = window.__APP__.getLook(); l.spf = 6; });
  await sleep(6000);
  out.stress = await page.evaluate(() => ({ lines: window.__STRESS__.lines(), samples: window.__STRESS__.samples.length, latest: window.__STRESS__.latest }));
  log('stress', out.stress.lines);
  await page.screenshot({ path: 'qa/shots/m5/stress.png' });
  log('shot qa/shots/m5/stress.png');
  if (!out.stress.lines.length || !/^Cut \d+:\d\d: FT /.test(out.stress.lines[0])) { ok = false; log('FAIL: no cut line in the stress log'); }

  if (has('--perf')) {
    // Frame timing with dye flowing, 2560 x 1440, size 2048 (a fresh page).
    const P = await openPage(browser, `${base}/?w=2560&h=1440&size=2048`, { width: 2560, height: 1440 });
    await waitFor(P.page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'menu (perf)');
    await P.page.evaluate(() => window.__APP__.startSandbox());
    await waitFor(P.page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 600000, 'sandbox (perf)');
    await P.page.evaluate(() => window.__APP__.hudApi.setSpeed('pause'));
    await P.page.evaluate((n) => window.__APP__.getLook().runSteps(n), GROW);
    const base0 = await P.page.evaluate(async () => { const l = window.__APP__.getLook(); l.spf = 4; l.paused = false; return l.perf(240); });
    await P.page.evaluate(({ p }) => window.__APP__.getLook().dropDye(p.x, p.y, 0.008), { p: pick.p });
    await sleep(1500);
    const withDye = await P.page.evaluate(async () => { const l = window.__APP__.getLook(); l.spf = 4; l.paused = false; return l.perf(240); });
    out.perf = { noDye: base0, withDye };
    log('perf', out.perf);
    errors.push(...P.errors);
  }
  out.consoleErrors = errors;
  if (errors.length) { ok = false; log('FAIL: console errors', errors.slice(0, 5)); }
} catch (e) {
  ok = false;
  out.error = String(e?.stack ?? e);
  log('ERROR', out.error);
} finally {
  out.ok = ok;
  mkdirSync('qa/results', { recursive: true });
  writeFileSync('qa/results/dye.json', JSON.stringify(out, null, 2));
  log('wrote qa/results/dye.json', ok ? 'PASS' : 'FAIL');
  await browser.close();
  await server.close();
  process.exit(ok ? 0 : 1);
}
