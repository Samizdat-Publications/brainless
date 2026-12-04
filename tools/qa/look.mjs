// Drives the look build (index.html) in real Chrome and runs a list of actions.
//   node tools/qa/look.mjs "<query>" '<actions json>'
// Actions: {"run":N} sim steps | {"frames":N,"dt":s} | {"view":"macro"|"bench","snap":true}
//          {"lb":true|false,"snap":true} | {"zoom":z,"px":x,"py":y,"snap":true} | {"pause":true|false}
//          {"grain":false} | {"shot":"path.png"} | {"perf":N} | {"spf":N}
//          {"overlay":{"rail":true,"mold":false}} | {"analyze":true} (live network extraction and score)
//          {"fruit":N} (dev: N fruiting bodies at random network nodes; grow in over the next frames)
//          {"fruitClear":true} | {"micro":{"phase":rad}} (M7 microscope on the thickest tube) | {"microPhase":rad} | {"microExit":{}}
// Also exported as runLook() for qa:shots.
import { createServer } from 'vite';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { launchChrome, openPage } from './browser.mjs';

export async function withLook(query, fn, opts = {}) {
  const server = await createServer({ server: { port: Number(process.env.BRAINLESS_QA_PORT ?? 5206), strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
  await server.listen();
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const b = await launchChrome();
  try {
    const w = opts.width ?? 2560; const h = opts.height ?? 1440;
    const { page, errors } = await openPage(b, `${base}/?look=1&w=${w}&h=${h}&live=0&${query}`, { width: w, height: h });
    const t0 = Date.now();
    let reloads = 0;
    for (;;) {
      const st = await page.evaluate(() => ({ ready: window.__LOOK__?.ready ?? false, error: window.__LOOK__?.error }));
      if (st.ready) break;
      // A cold Vite server re-optimizes its deps on the first load and fails that import: load again.
      if (st.error && /dynamically imported module/.test(st.error) && reloads < 3) { reloads++; errors.length = 0; await new Promise((r) => setTimeout(r, 3000)); await page.reload({ waitUntil: 'load', timeout: 120000 }).catch(() => page.goto(page.url(), { waitUntil: 'load', timeout: 120000 })); continue; }
      if (st.error) throw new Error(st.error);
      if (Date.now() - t0 > 600000 || (errors.length > 0 && Date.now() - t0 > 30000)) throw new Error(`timeout or page error: ${errors.slice(0, 3).join(' | ')}`);
      await new Promise((r) => setTimeout(r, 200));
    }
    return await fn(page, errors);
  } finally {
    await b.close();
    await server.close();
  }
}

/**
 * Render pipelines compile asynchronously (src/render/async-pipelines.ts) and an object whose pipeline is
 * not ready is skipped, so a shot right after a sim run could miss the agar floor. Draw frames until no
 * pipeline is pending (at most 30 s), then a few more.
 */
export async function settlePipelines(page) {
  await page.evaluate(async () => {
    const L = window.__LOOK__; const t0 = performance.now(); let calm = 0; const was = L.paused; L.paused = true;
    while (performance.now() - t0 < 30000 && calm < 4) {
      await L.frames(1);
      await new Promise((r) => setTimeout(r, 30));
      calm = (L.pipelines?.pending() ?? 0) === 0 ? calm + 1 : 0;
    }
    L.paused = was;
  });
}

export async function runActions(page, actions, log = console.log) {
  const out = {};
  for (const a of actions) {
    if (a.run) await page.evaluate((n) => window.__LOOK__.runSteps(n), a.run);
    if (a.spf !== undefined) await page.evaluate((n) => { window.__LOOK__.spf = n; }, a.spf);
    if (a.pause !== undefined) await page.evaluate((v) => { window.__LOOK__.paused = v; }, a.pause);
    if (a.grain !== undefined) await page.evaluate((v) => window.__LOOK__.setGrain(v), a.grain);
    if (a.view) await page.evaluate(([v, s]) => window.__LOOK__.setView(v, s), [a.view, !!a.snap]);
    if (a.lb !== undefined) await page.evaluate(([v, s]) => window.__LOOK__.setLightBox(v, s), [a.lb, !!a.snap]);
    if (a.zoom !== undefined) await page.evaluate(([z, x, y, s]) => window.__LOOK__.setZoom(z, x, y, s), [a.zoom, a.px ?? 0, a.py ?? 0, !!a.snap]);
    if (a.overlay) await page.evaluate((o) => { for (const [k, v] of Object.entries(o)) window.__LOOK__.setOverlay(k, v); }, a.overlay);
    if (a.analyze) {
      out.live = await page.evaluate(async () => {
        const l = await window.__LOOK__.analyzeNow();
        return l ? { step: l.step, ms: l.ms, grid: l.grid, nodes: l.graph.nodes.length, edges: l.graph.edges.length, score: l.score } : null;
      });
      log('live', JSON.stringify(out.live));
    }
    if (a.fruit) { const n = await page.evaluate((k) => window.__LOOK__.devFruit(k), a.fruit); log('fruit', n); }
    if (a.fruitClear) await page.evaluate(() => window.__LOOK__.fruiting.clear());
    if (a.micro) {
      // M7 microscope: {"micro":{"x":..,"y":..,"prefer":um,"phase":rad,"instant":true}}; without x, y the tube nearest `prefer` um wide.
      out.micro = await page.evaluate(async (o) => {
        const m = window.__LOOK__.microscope;
        const p = o.x !== undefined ? { x: o.x, y: o.y } : await m.findTube(o.prefer);
        if (!p) return { ok: false };
        if (o.phase !== undefined) m.debugPhase = o.phase;
        const ok = await m.enter(p.x, p.y, { instant: o.instant !== false });
        return { ok, p, tube: m.tube };
      }, a.micro);
      log('micro', JSON.stringify(out.micro));
    }
    if (a.microPhase !== undefined) await page.evaluate((v) => { window.__LOOK__.microscope.debugPhase = v; }, a.microPhase);
    if (a.microExit) await page.evaluate((o) => window.__LOOK__.microscope.exit(o), a.microExit);
    if (a.frames) await page.evaluate(([n, dt]) => window.__LOOK__.frames(n, dt), [a.frames, a.dt ?? 1 / 60]);
    // Async pipelines: the flicker pass draws views (reference scale, post off) whose pipelines compile on first
    // use and are skipped until ready, so one warm-up pass first, then settle, then measure.
    if (a.flicker) { await page.evaluate((o) => window.__LOOK__.flicker({ ...o, frames: 2 }), a.flicker); await settlePipelines(page); out.flicker = await page.evaluate((o) => window.__LOOK__.flicker(o), a.flicker); log('flicker', JSON.stringify(out.flicker)); }
    if (a.perf) { out.perf = await page.evaluate((n) => window.__LOOK__.perf(n), a.perf); log('perf', JSON.stringify(out.perf)); }
    if (a.shot) {
      mkdirSync(dirname(a.shot), { recursive: true });
      await settlePipelines(page);
      await page.locator('#c').screenshot({ path: a.shot });
      log('shot', a.shot);
    }
  }
  out.info = await page.evaluate(() => ({ step: window.__LOOK__.sim.stepIndex, alive: window.__LOOK__.sim.aliveTotal, errors: window.__LOOK__.errors() }));
  return out;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  const query = process.argv[2] ?? '';
  const actArg = process.argv[3]?.startsWith('@') ? readFileSync(process.argv[3].slice(1), 'utf8') : process.argv[3];
  const actions = JSON.parse(actArg ??'[{"frames":30},{"shot":"qa/shots/dev/look.png"}]');
  const res = await withLook(query, async (page, errors) => {
    const r = await runActions(page, actions);
    r.consoleErrors = errors.slice(0, 10);
    return r;
  }, { width: Number(process.env.W ?? 2560), height: Number(process.env.H ?? 1440) });
  console.log(JSON.stringify(res.info), res.consoleErrors?.length ? `console: ${res.consoleErrors.join(' | ')}` : '');
  writeFileSync('qa/shots/dev/last.json', JSON.stringify(res, null, 2));
}
