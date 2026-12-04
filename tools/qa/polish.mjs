// qa:polish (M8 track T4): proves the shell polish items in real Chrome.
//   npm run qa:polish                     every check
//   npm run qa:polish -- --only=nogpu,keys
// Checks:
//   nogpu     the styled "WebGPU not available" page renders (forced with ?nogpu=1)
//   loading   loading timeline on a cold and a warm shader cache (persistent profile): the progress never
//             stalls more than 1 s (warm run is the gate; the cold run is reported), screenshots mid-load
//   ease      menu to an experiment: the camera eases from the desk into the dish in 150 to 900 ms, and
//             cuts straight there with reduce motion
//   settings  quality, resolution, frame cap, colorblind, volume set through the UI persist across a reload
//   keys      rebinding through the settings page persists and drives the tool tray
//   audio     the wired one-shots play (petri lid on a new dish), organism sonification runs, menu memo once
//   resume    tab-away and refocus: frames stop while hidden and resume cleanly, no speed spike, no errors
//   scale     menu, settings and HUD at 1920x1080 and 3840x2160: text scales 2x, nothing clipped or tiny
//   back      every mode has a visible way back to the notebook, and Esc returns to the menu
// Shots go to qa/shots/m8/ (gitignored); the summary is qa/shots/m8/polish.json.
/* global getComputedStyle, innerWidth, innerHeight, localStorage, sessionStorage, PerformanceObserver */
import { createServer } from 'vite';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchChrome, launchChromePersistent, openPage } from './browser.mjs';

const OUT = 'qa/shots/m8';
mkdirSync(OUT, { recursive: true });
const only = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
const want = (k) => !only.length || only.includes(k);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, ...detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${JSON.stringify(detail)}`);
}

const server = await createServer({ server: { port: 5241, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');

async function waitFor(page, pred, timeout = 300000, arg = undefined) {
  const t0 = Date.now();
  for (;;) {
    const ok = await page.evaluate(pred, arg).catch(() => false);
    if (ok) return Date.now() - t0;
    const err = await page.evaluate(() => { const e = window.__APP__?.loading?.value?.error; return e && e !== 'webgpu' ? e : null; }).catch(() => null);
    if (err) throw new Error(`app error: ${err}`);
    if (Date.now() - t0 > timeout) {
      const state = await page.evaluate(() => ({ mode: window.__APP__?.mode?.value, loading: window.__APP__?.loading?.value, log: window.__APP__?.loadLog?.slice(-6) })).catch((e) => String(e));
      await page.screenshot({ path: `${OUT}/timeout-${Date.now()}.png` }).catch(() => {});
      throw new Error(`timeout waiting for ${pred.toString().slice(0, 120)}; state ${JSON.stringify(state).slice(0, 600)}`);
    }
    await sleep(150);
  }
}
/** Reload with one retry (the dev server can time out a request while the GPU and CPU are saturated). */
async function reloadPage(page) {
  try { await page.reload({ waitUntil: 'commit', timeout: 90000 }); } catch { await sleep(3000); await page.goto(page.url(), { waitUntil: 'commit', timeout: 120000 }); }
}
const menuReady = () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible;
const modeReady = (m) => window.__APP__?.mode?.value === m && !window.__APP__.loading.value.visible;

/** rAF sampler of the loading screen: the progress as drawn, and frame gaps (a frozen page shows as a gap). */
const SAMPLER = () => {
  window.__LS__ = { samples: [], longtasks: [] };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__LS__.longtasks.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true }); } catch { /* no longtask API */ }
  const tick = () => {
    const a = window.__APP__;
    const l = a?.loading?.value;
    const boot = document.getElementById('boot');
    // The progress as drawn (the bar eases toward the real fraction), else the real fraction.
    const bar = document.querySelector('.bl-ld-bar');
    const drawn = bar ? Number(bar.getAttribute('data-shown')) : NaN;
    const frac = Number.isFinite(drawn) ? drawn : l ? l.frac : -1;
    window.__LS__.samples.push([Math.round(performance.now()), Math.round(frac * 1000) / 1000, l ? (l.visible ? 1 : 0) : (boot ? 1 : 0), l?.stage ?? 'html']);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

/**
 * Longest stretch while the loading screen is up in which the shown progress did not move (frame gaps
 * count). Samples before the app mounts (stage 'html': index.html's static backdrop while the scripts
 * download) carry no progress at all; that stretch is reported as preAppMs, not as a stall.
 */
function stallStats(samples, fromMs = 0) {
  let maxStall = 0; let at = null; let lastChange = null; let lastFrac = null; let maxGap = 0; let prevT = null; let visibleMs = 0;
  const firstApp = samples.find((s) => s[3] !== 'html');
  const preAppMs = firstApp ? firstApp[0] - samples[0][0] : null;
  for (const [t, frac, vis, stage] of samples) {
    if (t < fromMs || stage === 'html') continue;
    if (prevT !== null && vis) { maxGap = Math.max(maxGap, t - prevT); visibleMs += t - prevT; }
    prevT = t;
    if (!vis) { lastChange = null; lastFrac = null; continue; }
    if (lastFrac === null || frac !== lastFrac) { lastFrac = frac; lastChange = t; continue; }
    const d = t - lastChange;
    if (d > maxStall) { maxStall = d; at = { t: lastChange, frac, stage }; }
  }
  return { maxStallMs: maxStall, stallAt: at, maxFrameGapMs: maxGap, visibleMs, preAppMs };
}

// ---------------------------------------------------------------- nogpu
if (want('nogpu')) {
  const b = await launchChrome();
  try {
    const { page, errors } = await openPage(b, `${base}/?nogpu=1`, { width: 1920, height: 1080 });
    await waitFor(page, () => !!document.querySelector('[data-page="nogpu"]'), 60000);
    await page.waitForFunction(() => { const i = document.querySelector('[data-slot="trailer"] img'); return !i || (i.complete && i.naturalWidth > 0); }, null, { timeout: 30000 });
    await sleep(700);
    const info = await page.evaluate(() => {
      const r = document.querySelector('[data-page="nogpu"]');
      const fam = getComputedStyle(r.querySelector('h1')).fontFamily;
      return { h1: r.querySelector('h1')?.textContent, h2: r.querySelector('h2')?.textContent, browsers: r.querySelectorAll('.bl-nogpu-list li').length, slot: !!r.querySelector('[data-slot="trailer"] img, [data-slot="trailer"] video'), font: fam, canvasHidden: !document.getElementById('boot') };
    });
    await page.screenshot({ path: `${OUT}/nogpu-1080.png` });
    await page.setViewportSize({ width: 3840, height: 2160 });
    await sleep(500);
    await page.screenshot({ path: `${OUT}/nogpu-4k.png` });
    const pass = info.h1 === 'BRAINLESS' && info.browsers === 4 && info.slot && /Literata/.test(info.font) && errors.length === 0;
    record('nogpu', pass, { ...info, errors: errors.slice(0, 3) });
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- loading (cold and warm cache), ease, settings, keys, audio, resume
const needsApp = ['loading', 'ease', 'settings', 'keys', 'audio'].some(want);
if (needsApp) {
  const dir = join(tmpdir(), `brainless-polish-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  const runs = want('loading') ? ['cold', 'warm'] : ['warm'];
  for (const run of runs) {
    const ctx = await launchChromePersistent(dir, { width: 1920, height: 1080 });
    try {
      await ctx.addInitScript(SAMPLER);
      const page = ctx.pages()[0] ?? await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error' && !/\[vite\]|WebSocket|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); });
      page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url().slice(0, 160)} ${r.failure()?.errorText ?? ''}`));
      const t0 = Date.now();
      await page.goto(`${base}/`, { waitUntil: 'commit' });
      // The first thing on screen is the dressed backdrop, never a blank canvas.
      await page.waitForSelector('#boot, .bl-ld', { timeout: 20000 });
      const firstMs = Date.now() - t0;
      await page.screenshot({ path: `${OUT}/loading-${run}-first.png` });
      await waitFor(page, () => (window.__APP__?.loading?.value?.frac ?? 0) >= 0.6, 300000);
      await page.screenshot({ path: `${OUT}/loading-${run}-mid.png` });
      await waitFor(page, menuReady, 600000);
      const bootMs = Date.now() - t0;
      await sleep(1200);
      const ls = await page.evaluate(() => window.__LS__);
      const st = stallStats(ls.samples);
      if (want('loading')) {
        const gate = run === 'warm' ? st.maxStallMs <= 1000 : true;
        record(`loading-${run}`, gate, { firstPaintMs: firstMs, bootMs, ...st, longestTaskMs: Math.max(0, ...ls.longtasks.map((x) => x[1])), note: run === 'cold' ? 'first visit: an empty shader cache compiles every pipeline (reported, not gated)' : 'second visit: shader cache warm (gated at 1 s)' });
      }
      if (run === 'cold') { await ctx.close(); continue; }

      // ---------------- ease: menu to an experiment
      if (want('ease')) {
        const easeRun = async (reduce) => {
          await page.evaluate((r) => window.__APP__.updateSettings({ reduceMotion: r }), reduce);
          await page.evaluate(() => window.__APP__.goToMenu());
          await waitFor(page, menuReady);
          const before = await page.evaluate(() => window.__LS__.samples.length);
          await page.evaluate(() => { void window.__APP__.startExperiment('maze'); });
          await waitFor(page, () => window.__APP__.mode.value === 'experiment', 600000);
          // Camera track: y of the camera every frame for 1.6 s after the dish shows.
          const track = await page.evaluate(async () => {
            const out = [];
            const t0 = performance.now();
            const p0 = window.__APP__.getLook()?.pipelines.created() ?? 0;
            const lt0 = window.__LS__.longtasks.length;
            window.__EASEDIAG__ = () => ({ newPipelines: (window.__APP__.getLook()?.pipelines.created() ?? 0) - p0, longtasks: window.__LS__.longtasks.slice(lt0).map((x) => [Math.round(x[0] - t0), x[1]]) });
            while (performance.now() - t0 < 1600) {
              const c = window.__APP__.getLook()?.world.camera;
              if (c) out.push([Math.round(performance.now() - t0), c.position.y, c.position.z]);
              await new Promise((r) => requestAnimationFrame(r));
            }
            return out;
          });
          const diag = await page.evaluate(() => window.__EASEDIAG__());
          const ls2 = await page.evaluate(() => window.__LS__);
          const st2 = stallStats(ls2.samples.slice(before));
          const start = track[0]; const end = track[track.length - 1];
          const total = Math.hypot(end[1] - start[1], end[2] - start[2]);
          let settled = 0; let moved = null;
          for (const [t, y, z] of track) {
            const rem = Math.hypot(end[1] - y, end[2] - z);
            if (moved === null && Math.hypot(y - start[1], z - start[2]) > 1e-4) moved = t;
            if (rem > Math.max(1e-4, total * 0.02)) settled = t;
          }
          const sub = track.filter((_, i) => i % 6 === 0).map(([t, y, z]) => [t, Math.round(Math.hypot(end[1] - y, end[2] - z) * 1000) / 1000]);
          return { reduce, diag, track: sub, travel: Math.round(total * 1000) / 1000, moveStartMs: moved, settleMs: settled, frames: track.length, loadStallMs: st2.maxStallMs, loadFrameGapMs: st2.maxFrameGapMs };
        };
        const eased = await easeRun(false);
        await page.screenshot({ path: `${OUT}/ease-experiment.png` });
        const cut = await easeRun(true);
        await page.evaluate(() => window.__APP__.updateSettings({ reduceMotion: false }));
        const pass = eased.travel > 0.05 && eased.settleMs >= 150 && eased.settleMs <= 900 && cut.settleMs <= 60;
        record('ease', pass, { eased, cut });
      }

      // ---------------- settings persist across a reload (set through the UI)
      if (want('settings')) {
        await page.evaluate(() => window.__APP__.goToMenu('settings'));
        await waitFor(page, menuReady);
        await sleep(500);
        await page.locator('[data-tab="display"]').click();
        await page.locator('.bl-seg button', { hasText: 'Ultra' }).click();
        await page.locator('.bl-seg button', { hasText: '60' }).click();
        await page.locator('.bl-toggle', { hasText: 'Colorblind' }).click();
        const res = page.locator('.bl-slider', { hasText: 'Resolution' }).locator('input');
        await res.focus();
        for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
        await page.screenshot({ path: `${OUT}/settings-display-1080.png` });
        await page.locator('[data-tab="sound"]').click();
        const mus = page.locator('.bl-slider', { hasText: 'Music' }).locator('input');
        await mus.focus();
        for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowLeft');
        await sleep(300);
        const before = await page.evaluate(() => ({ s: window.__APP__.settings.value, vol: JSON.parse(localStorage.getItem('brainless.audio.v1') ?? '{}'), scale: window.__APP__.getLook()?.world.renderer.domElement.width, minFrameMs: window.__APP__.getLook()?.minFrameMs }));
        await reloadPage(page);
        await waitFor(page, menuReady, 600000);
        await page.evaluate(() => window.__APP__.goToMenu('settings'));
        await sleep(600);
        const after = await page.evaluate(() => ({ s: window.__APP__.settings.value, vol: JSON.parse(localStorage.getItem('brainless.audio.v1') ?? '{}'), ultraOn: document.querySelector('.bl-seg button.is-on')?.textContent, cbOn: [...document.querySelectorAll('.bl-toggle')].find((t) => /Colorblind/.test(t.textContent))?.classList.contains('is-on'), minFrameMs: window.__APP__.getLook()?.minFrameMs }));
        const s = after.s;
        const pass = s.quality === 'ultra' && s.qualitySource === 'user' && s.frameCap === 60 && s.colorblind === true && Math.abs(s.resScale - 0.8) < 0.001
          && Math.abs(after.vol.music - before.vol.music) < 1e-6 && before.vol.music < 0.6 && after.ultraOn === 'Ultra' && after.cbOn === true && Math.abs(after.minFrameMs - 1000 / 60) < 0.01;
        record('settings', pass, { before: { ...before.s, music: before.vol.music, minFrameMs: before.minFrameMs }, after: { ...s, music: after.vol.music, ultraOn: after.ultraOn, cbOn: after.cbOn, minFrameMs: after.minFrameMs } });
        // Back to defaults for the remaining checks.
        await page.evaluate(() => window.__APP__.updateSettings({ quality: 'high', qualitySource: 'default', frameCap: 0, colorblind: false, resScale: 1 }));
      }

      // ---------------- key rebinding
      if (want('keys')) {
        await page.evaluate(() => window.__APP__.goToMenu('settings'));
        await sleep(500);
        await page.locator('[data-tab="keys"]').click();
        await sleep(300);
        await page.locator('.bl-keycap[data-action="tweezers"]').click();
        await page.keyboard.press('k');
        await sleep(200);
        await page.screenshot({ path: `${OUT}/settings-keys-1080.png` });
        const bound = await page.evaluate(() => ({ tweezers: window.__APP__.keys.primary('tweezers'), q: window.__APP__.keys.actionFor('q'), cap: document.querySelector('.bl-keycap[data-action="tweezers"]')?.textContent, stored: localStorage.getItem('brainless.keys.v1') }));
        // Reserved keys are refused.
        await page.locator('.bl-keycap[data-action="pause"]').click();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Escape');
        const pauseKey = await page.evaluate(() => window.__APP__.keys.primary('pause'));
        await reloadPage(page);
        await waitFor(page, menuReady, 600000);
        await page.evaluate(() => { void window.__APP__.startSandbox(); });
        await waitFor(page, modeReady, 600000, 'sandbox');
        await sleep(400);
        await page.mouse.move(960, 540);
        await page.keyboard.press('k');
        await sleep(150);
        const toolK = await page.evaluate(() => window.__APP__.hud.tool.value);
        await page.keyboard.press('Escape');
        await page.keyboard.press('q');
        await sleep(150);
        const toolQ = await page.evaluate(() => window.__APP__.hud.tool.value);
        const after = await page.evaluate(() => ({ tweezers: window.__APP__.keys.primary('tweezers') }));
        await page.evaluate(() => window.__APP__.keys.reset());
        const pass = bound.tweezers === 'k' && bound.cap === 'K' && after.tweezers === 'k' && toolK === 'tweezers' && toolQ === null && pauseKey === 'Space';
        record('keys', pass, { bound, pauseKey, afterReload: after, toolAfterK: toolK, toolAfterQ: toolQ });
      }

      // ---------------- audio wiring (a click unlocks audio; Chrome runs with autoplay allowed)
      if (want('audio')) {
        // A fresh session: the memo plays at most once per session, so clear its mark and reload.
        await page.evaluate(() => { sessionStorage.removeItem('brainless.menuvo'); });
        await reloadPage(page);
        await waitFor(page, menuReady, 600000);
        await page.mouse.click(300, 300);
        await waitFor(page, () => window.__APP__.menuVoState().plays > 0, 20000).catch(() => {});
        const memo = await page.evaluate(() => window.__APP__.menuVoState());
        await page.evaluate(() => { void window.__APP__.startExperiment('tokyo'); });
        await waitFor(page, modeReady, 600000, 'experiment');
        await sleep(4000);
        const a = await page.evaluate(() => ({ log: window.__APP__.audioLog().map((x) => x.id), org: { ...window.__APP__.organismStats() } }));
        // Returning to the menu does not replay the memo this session.
        await page.evaluate(() => window.__APP__.goToMenu());
        await sleep(2600);
        const memo2 = await page.evaluate(() => window.__APP__.menuVoState());
        const pass = a.log.includes('petri-lid') && a.org.updates > 4 && a.org.grains > 0 && memo.done && memo.plays === 1 && memo2.plays === 1;
        record('audio', pass, { memo, memoAfterReturn: memo2, played: [...new Set(a.log)], organism: a.org });
      }

    } finally {
      await ctx.close();
    }
  }
  rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- resume (a real hidden tab)
// Tries to hide the page for real (minimizing its window through CDP). Playwright keeps pages visible, so
// when that does not take, the check reproduces what the browser does to a background tab: visibilityState
// 'hidden', a visibilitychange event, and no animation frames. The result names the method used.
if (want('resume')) {
  const b = await launchChrome({ dropArgs: ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
  try {
    const { page, errors } = await openPage(b, `${base}/?w=1280&h=720`, { width: 1280, height: 720 });
    await waitFor(page, menuReady, 600000);
    await page.evaluate(() => { void window.__APP__.startSandbox(); });
    await waitFor(page, modeReady, 600000, 'sandbox');
    await page.evaluate(() => window.__APP__.hudApi.setSpeed('100x'));
    await sleep(1500);
    await page.evaluate(() => { const l = window.__APP__.getLook(); window.__FR__ = 0; const of = l.onFrame; l.onFrame = (dt) => { window.__FR__++; of?.(dt); }; });
    const snap = () => page.evaluate(() => ({ frames: window.__FR__, sim: window.__APP__.hud.simSeconds.value, vis: document.visibilityState, t: performance.now() }));
    const s0 = await snap();
    await sleep(1000);
    const s1 = await snap();
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
    await sleep(500);
    let method = 'minimized window';
    if ((await snap()).vis !== 'hidden') {
      // Playwright keeps every page "visible", so do what the browser does for a background tab: report
      // 'hidden', fire visibilitychange and deliver no animation frames (the dish loop is held).
      method = 'emulated hidden tab (visibilitychange, no frames)';
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new window.Event('visibilitychange')); window.__APP__.getLook().holdLoop = true; });
    }
    const h0 = await snap();
    await sleep(4000);
    const h1 = await snap();
    if (method === 'minimized window') await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    else await page.evaluate(() => { window.__APP__.getLook().holdLoop = false; Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new window.Event('visibilitychange')); });
    await sleep(1200);
    const r0 = await snap();
    await sleep(1000);
    const r1 = await snap();
    const stats = await page.evaluate(() => ({ ...window.__APP__.resumeStats, achievedX: Math.round(window.__APP__.hud.achievedX.value), audio: window.__APP__.getLook() ? 'dish live' : 'no dish' }));
    await page.screenshot({ path: `${OUT}/resume-sandbox.png` });
    const fpsBefore = (s1.frames - s0.frames) / ((s1.t - s0.t) / 1000);
    const fpsAfter = (r1.frames - r0.frames) / ((r1.t - r0.t) / 1000);
    const pass = h0.vis === 'hidden' && h1.frames - h0.frames <= 1 && h1.sim - h0.sim < 1e-6 && r1.vis === 'visible' && fpsAfter > Math.max(1, 0.25 * fpsBefore) && r1.sim > r0.sim
      && stats.hidden >= 1 && stats.shown >= 1 && errors.length === 0;
    record('resume', pass, {
      method, hiddenState: h0.vis, framesWhileHidden: h1.frames - h0.frames, simWhileHidden: Math.round((h1.sim - h0.sim) * 100) / 100,
      fpsBefore: Math.round(fpsBefore), fpsAfter: Math.round(fpsAfter), simRateBefore: Math.round((s1.sim - s0.sim) / ((s1.t - s0.t) / 1000)), simRateAfter: Math.round((r1.sim - r0.sim) / ((r1.t - r0.t) / 1000)),
      stats, errors: errors.slice(0, 3),
    });
  } finally { await b.close(); }
}

// ---------------------------------------------------------------- scale (1080p and 4K)
async function textAudit(page) {
  return page.evaluate(() => {
    const vw = innerWidth; const vh = innerHeight;
    const issues = []; let minFont = 1e9; let n = 0;
    const layers = [...document.querySelectorAll('#ui .bl-layer.is-on')];
    for (const layer of layers) {
      for (const el of layer.querySelectorAll('*')) {
        const own = [...el.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim().length > 0);
        if (!own) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        // Skip anything inside a closed tooltip or a scroll box's hidden part.
        if (el.closest('.bl-tip') && getComputedStyle(el.closest('.bl-tip')).opacity === '0') continue;
        n++;
        const fs = parseFloat(cs.fontSize);
        minFont = Math.min(minFont, fs);
        const clips = (s) => s === 'hidden' || s === 'clip';
        if ((clips(cs.overflowX) || clips(cs.overflow)) && el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis') issues.push({ kind: 'clipped-x', text: el.textContent.trim().slice(0, 40), w: el.clientWidth, sw: el.scrollWidth });
        const scroller = el.closest('.bl-scroll');
        if (!scroller && (r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1)) issues.push({ kind: 'off-screen', text: el.textContent.trim().slice(0, 40), r: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] });
      }
    }
    return { textNodes: n, minFontPx: Math.round(minFont * 10) / 10, rem: parseFloat(getComputedStyle(document.documentElement).fontSize), issues: issues.slice(0, 8), issueCount: issues.length };
  });
}

if (want('scale') || want('back')) {
  const b = await launchChrome();
  try {
    const sizes = want('scale') ? [[1920, 1080], [3840, 2160]] : [[1920, 1080]];
    const audits = {};
    for (const [w, h] of sizes) {
      const { page, errors } = await openPage(b, `${base}/?w=${w}&h=${h}`, { width: w, height: h });
      await waitFor(page, menuReady, 600000);
      if (want('scale')) {
        await sleep(1500);
        const tag = w >= 3000 ? '4k' : '1080';
        audits[`menu-${tag}`] = await textAudit(page);
        await page.screenshot({ path: `${OUT}/menu-${tag}.png` });
        await page.evaluate(() => window.__APP__.goToMenu('settings'));
        await sleep(700);
        audits[`settings-${tag}`] = await textAudit(page);
        await page.screenshot({ path: `${OUT}/settings-${tag}.png` });
        await page.evaluate(() => window.__APP__.goToMenu('credits'));
        await sleep(700);
        audits[`credits-${tag}`] = await textAudit(page);
        await page.screenshot({ path: `${OUT}/credits-${tag}.png` });
        await page.evaluate(() => { void window.__APP__.startSandbox(); });
        await waitFor(page, modeReady, 600000, 'sandbox');
        await sleep(2500);
        audits[`hud-${tag}`] = await textAudit(page);
        await page.screenshot({ path: `${OUT}/hud-${tag}.png` });
        audits[`errors-${tag}`] = errors.slice(0, 3);
      }
      if (want('back') && w < 3000) {
        const modes = [];
        const backCheck = async (name, start, readyMode) => {
          await page.evaluate(() => window.__APP__.goToMenu());
          await waitFor(page, menuReady, 600000);
          await page.evaluate(start);
          await waitFor(page, modeReady, 600000, readyMode);
          await sleep(1200);
          const vis = await page.evaluate(() => {
            const btns = [...document.querySelectorAll('#ui .bl-layer.is-on button')].filter((b) => { const r = b.getBoundingClientRect(); const cs = getComputedStyle(b); return r.width > 0 && cs.visibility !== 'hidden' && Number(cs.opacity) > 0 && r.right <= innerWidth && r.bottom <= innerHeight; });
            return btns.map((b) => b.textContent.trim()).filter((t) => /notebook|contents/i.test(t));
          });
          await page.keyboard.press('Escape');
          await page.keyboard.press('Escape');
          await sleep(500);
          const m = await page.evaluate(() => window.__APP__.mode.value);
          modes.push({ name, backButtons: vis, escToMenu: m === 'menu' });
        };
        await backCheck('sandbox', () => { void window.__APP__.startSandbox(); }, 'sandbox');
        await backCheck('experiment (maze)', () => { void window.__APP__.startExperiment('maze'); }, 'experiment');
        await backCheck('map lab picker', () => { [...document.querySelectorAll('.bl-entry')].find((e) => /Map Lab/.test(e.textContent))?.click(); }, 'maplab');
        await backCheck('beat the mold', () => { [...document.querySelectorAll('.bl-entry')].find((e) => /Beat the Mold/.test(e.textContent))?.click(); }, 'beat');
        await backCheck('the blob', () => { [...document.querySelectorAll('.bl-entry')].find((e) => /The Blob/.test(e.textContent))?.click(); }, 'blob');
        await backCheck('menu: settings page', () => { window.__APP__.goToMenu('settings'); }, 'menu');
        const pass = modes.every((m) => m.backButtons.length > 0 && m.escToMenu);
        record('back', pass, { modes });
      }
      await page.context().close();
    }
    if (want('scale')) {
      const a1 = audits; const ok = [];
      for (const k of ['menu', 'settings', 'credits', 'hud']) {
        const s1 = a1[`${k}-1080`]; const s4 = a1[`${k}-4k`];
        const ratio = s4.rem / s1.rem;
        ok.push(s1.issueCount === 0 && s4.issueCount === 0 && s1.minFontPx >= 9 && Math.abs(ratio - 2) < 0.02);
      }
      record('scale', ok.every(Boolean), audits);
    }
  } finally { await b.close(); }
}

await server.close();
writeFileSync(`${OUT}/polish.json`, JSON.stringify({ at: new Date().toISOString(), results }, null, 2));
const failed = results.filter((r) => !r.pass);
console.log(`\nqa:polish ${results.length - failed.length}/${results.length} passed${failed.length ? `; failed: ${failed.map((f) => f.name).join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
