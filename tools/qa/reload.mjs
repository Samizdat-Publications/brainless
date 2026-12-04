// `npm run qa:reload`: reload after heavy use, several times, and the loading screen must reach the
// menu every time (docs/POLISH_BACKLOG.md S10: after a 60 s MP4 time-lapse, page.reload() sat on the
// loading screen in stage "compile" at 96% for over 10 minutes).
//
// Each cycle: menu > Sandbox at the top speed for --busy seconds (or a time-lapse recording with
// --record), then page.reload() while the GPU is still busy; the menu must come back inside --limit
// seconds. Also records the first load (cold or warm shader cache, see --profile) and every reload's
// time, the loading timeline (stage, frac) and the longest stretch the drawn bar did not move.
// Options: --dev (Vite dev server instead of the production build) --cycles 5 --busy 45 --limit 90 --record (MP4 time-lapse instead of plain top speed)
//   --finish (let the recording end and download first) --hide N (no animation frames for the first N s
//   of every load, a hidden page) --fresh (throwaway profile like qa:recorder)
//   --watchdog MS (forces the compile watchdog after MS ms: every load must take the sync fallback, once)
//   --profile <dir> (persistent Chrome profile; a fresh dir gives a cold shader cache on the first load)
// Writes qa/results/reload.json (--out name for another file). Exit 1 on any failure.
import { build, createServer, preview } from 'vite';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

process.env.BRAINLESS_HEADED ??= '1';
const { launchChrome, launchChromePersistent, assertAdapter } = await import('./browser.mjs');

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const CYCLES = Number(arg('--cycles', 5));
const BUSY = Number(arg('--busy', 45));
const LIMIT = Number(arg('--limit', 90)) * 1000;
const RECORD = args.includes('--record');
const FINISH = args.includes('--finish');
const HIDE = Number(arg('--hide', 0));
const WATCHDOG = Number(arg('--watchdog', 0));
const PROFILE = resolve(arg('--profile', join(tmpdir(), 'brainless-qa-reload-profile')));
const W = 1920; const H = 1080;
mkdirSync('qa/results', { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[reload ${new Date().toISOString().slice(11, 19)}]`, ...a);
const out = { date: new Date().toISOString(), cycles: CYCLES, busyS: BUSY, record: RECORD, loads: [], checks: [], netTimeouts: 0, ok: false };
const check = (name, pass, info = {}) => { out.checks.push({ name, pass: !!pass, ...info }); log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(info)); };

// Counts animation frames. With --hide N, no animation frame is delivered for the first N seconds of
// every load (callbacks queue and run after), which is what a hidden page gets: another tab in front, a
// minimized window, or a window covered by another app (qa:recorder's Windows playback check). Playwright
// keeps its pages visible, so the probe stands in for the browser here.
const PROBE = (hideMs) => {
  const w = window;
  w.__RAF__ = 0;
  const raf = w.requestAnimationFrame.bind(w);
  const queued = new Map(); let next = -1;
  const until = performance.now() + hideMs;
  if (hideMs > 0) {
    const flush = () => { if (performance.now() < until) { setTimeout(flush, 50); return; } for (const [, cb] of queued) raf((t) => { w.__RAF__++; cb(t); }); queued.clear(); };
    setTimeout(flush, 50);
    const cancel = w.cancelAnimationFrame.bind(w);
    w.cancelAnimationFrame = (id) => { if (id < 0) queued.delete(id); else cancel(id); };
  }
  w.requestAnimationFrame = (cb) => {
    if (performance.now() < until) { const id = next--; queued.set(id, cb); return id; }
    return raf((t) => { w.__RAF__++; cb(t); });
  };
};

async function menuReady(page, t0, label) {
  let last = '';
  for (;;) {
    const s = await page.evaluate(() => {
      const a = window.__APP__; const l = a?.loading?.value;
      return { menu: a?.mode?.value === 'menu' && l && !l.visible, stage: l?.stage, frac: l?.frac, raf: window.__RAF__, shown: document.querySelector('.bl-ld-bar')?.getAttribute('data-shown'), pipes: window.__PIPES__ ? { c: window.__PIPES__.created(), p: window.__PIPES__.pending(), old: Math.round(window.__PIPES__.oldestPendingMs()), mode: window.__PIPES__.mode(), what: window.__PIPES__.pendingLabels?.() } : null, log: a?.loadLog?.slice(-1)[0] };
    }).catch((e) => ({ err: String(e).slice(0, 120) }));
    if (s.menu) return Date.now() - t0;
    const line = JSON.stringify({ stage: s.stage, frac: s.frac, raf: s.raf, shown: s.shown, pipes: s.pipes, err: s.err });
    if (line !== last && (Date.now() - t0) > 5000) { log(label, `${((Date.now() - t0) / 1000).toFixed(1)}s`, line); last = line; }
    if (Date.now() - t0 > LIMIT) return -1;
    await sleep(250);
  }
}

/** Longest gap (ms) in the loading timeline between frac changes, from window.__APP__.loadLog. */
async function timeline(page) {
  return page.evaluate(() => {
    const L = (window.__APP__?.loadLog ?? []).filter((e) => e[3]);
    let worst = 0; let at = '';
    for (let i = 1; i < L.length; i++) { const d = L[i][0] - L[i - 1][0]; if (d > worst) { worst = d; at = `${L[i - 1][1]} ${L[i - 1][2]}`; } }
    const stages = {};
    for (let i = 1; i < L.length; i++) stages[L[i - 1][1]] = (stages[L[i - 1][1]] ?? 0) + L[i][0] - L[i - 1][0];
    return { longestGapMs: worst, gapAt: at, stagesMs: stages, compileLog: window.__COMPILE_LOG__ ?? null };
  });
}

async function busy(page) {
  await page.locator('[data-layer="menu"]').getByText('Sandbox', { exact: true }).first().click();
  for (const t0 = Date.now(); !(await page.evaluate(() => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible));) {
    if (Date.now() - t0 > 120000) throw new Error('sandbox did not open');
    await sleep(250);
  }
  if (RECORD) {
    // The same recorder the Time-lapse card runs: 60 s of MP4 over 12 sim hours.
    await page.evaluate(() => { void window.__TIMELAPSE__.recordTimelapse({ simHours: 12, seconds: 60, format: 'mp4' }); });
  } else {
    await page.evaluate(() => window.__APP__.hudApi.setSpeed('1000x'));
  }
  await sleep(BUSY * 1000);
  if (RECORD && FINISH) {
    // --finish: let the recording end and its download fire (the qa:recorder sequence) before reloading.
    for (const t0 = Date.now(); Date.now() - t0 < 600000;) {
      const ph = await page.evaluate(() => window.__TIMELAPSE__.timelapse.value.phase);
      if (ph === 'done' || ph === 'error' || ph === 'idle') break;
      await sleep(500);
    }
  }
  const st = await page.evaluate(() => ({ h: window.__APP__.getLook().sim.simSeconds / 3600, tl: window.__TIMELAPSE__?.timelapse.value.phase }));
  log('busy done', JSON.stringify(st));
}

// The production build by default (what a player loads; the dev server's hundreds of module requests
// sometimes time out on a reload under load, which is the dev server, not the game). --dev uses Vite dev.
let server;
if (args.includes('--dev')) {
  server = await createServer({ server: { port: 5300 + Math.floor(Math.random() * 600), strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
  await server.listen();
} else {
  await build({ logLevel: 'error' });
  // A fresh port per run: on this PC a port a previous run used sometimes stops accepting (connection timed out).
  server = await preview({ preview: { port: 5300 + Math.floor(Math.random() * 600), strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
}
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
if (args.includes('--cold')) rmSync(PROFILE, { recursive: true, force: true });
// --fresh: a throwaway profile like qa:recorder (cold shader cache on the first load, warm after).
const fresh = args.includes('--fresh') ? await launchChrome() : null;
const ctx = fresh ? await fresh.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, acceptDownloads: true }) : await launchChromePersistent(PROFILE, { width: W, height: H });
const errors = [];
let watchdogLines = 0;
try {
  const page = ctx.pages()[0] ?? await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  // On this PC, connections to the local test server sometimes time out while other GPU jobs run
  // (seen on fresh ports too, and from Node's own fetch); that is the machine, not the game, so those are
  // counted and reported apart from the page's own errors.
  page.on('requestfailed', (r) => { const e = r.failure()?.errorText ?? ''; if (/ERR_CONNECTION_TIMED_OUT/.test(e)) { out.netTimeouts++; return; } errors.push(`requestfailed: ${r.url().slice(0, 160)} ${e}`); });
  page.on('console', (m) => { const t = m.text(); if (/compile watchdog|pipeline/i.test(t)) { log('console', m.type(), t.slice(0, 300)); if (/compile watchdog/.test(t)) watchdogLines++; } if (m.type() === 'error' && !/\[vite\]|WebSocket|ERR_CONNECTION_TIMED_OUT/.test(t)) errors.push(t.slice(0, 300)); });
  await page.addInitScript(PROBE, HIDE * 1000);
  page.setDefaultTimeout(60000);
  let t0 = Date.now();
  await page.goto(`${base}/?w=${W}&h=${H}${WATCHDOG ? `&cwd=${WATCHDOG}` : ''}`, { waitUntil: 'load' });
  await assertAdapter(page);
  // A fresh checkout's first dev-server load can fail on Vite's dependency optimizer (504 Outdated
  // Optimize Dep); that is the dev server, not the game, so reload once and time from there.
  for (let tries = 0; tries < 3; tries++) {
    const t1 = Date.now();
    while (Date.now() - t1 < 20000 && !(await page.evaluate(() => !!window.__APP__))) await sleep(250);
    if (await page.evaluate(() => !!window.__APP__)) break;
    log('dev server not ready, reloading');
    errors.length = 0; t0 = Date.now();
    await page.reload({ waitUntil: 'load' });
  }
  let ms = await menuReady(page, t0, 'first');
  out.loads.push({ kind: 'first', ms, ...(await timeline(page)) });
  check('first load reaches the menu', ms > 0, { ms });
  if (WATCHDOG && ms > 0) check('first load: watchdog took the sync path and logged once', watchdogLines === 1, { watchdogLines });
  watchdogLines = 0;
  for (let i = 0; i < CYCLES && ms > 0; i++) {
    await busy(page);
    t0 = Date.now();
    for (let tries = 0; ; tries++) {
      try { await page.reload({ waitUntil: 'load' }); break; } catch (e) {
        if (tries >= 2 || !/ERR_CONNECTION_TIMED_OUT/.test(String(e))) throw e;
        out.netTimeouts++; log('local server connection timed out, reloading again'); t0 = Date.now();
      }
    }
    ms = await menuReady(page, t0, `reload ${i + 1}`);
    const tl = ms > 0 ? await timeline(page) : await timeline(page).catch(() => ({}));
    out.loads.push({ kind: `reload ${i + 1}`, ms, ...tl });
    if (WATCHDOG && ms > 0) {
      const mode = await page.evaluate(() => window.__PIPES__?.mode());
      check(`reload ${i + 1}: watchdog took the sync path and logged once`, mode === 'sync' && watchdogLines === 1, { mode, watchdogLines });
    }
    watchdogLines = 0;
    check(`reload ${i + 1} after heavy use reaches the menu`, ms > 0, { ms, longestGapMs: tl.longestGapMs, gapAt: tl.gapAt });
  }
  check('no page errors', errors.length === 0, { errors: errors.slice(0, 5), localConnectionTimeouts: out.netTimeouts });
} catch (e) {
  check('run', false, { error: String(e?.stack ?? e).slice(0, 500) });
} finally {
  out.ok = out.checks.length > 0 && out.checks.every((c) => c.pass);
  writeFileSync(`qa/results/${arg('--out', 'reload')}.json`, JSON.stringify(out, null, 2));
  await ctx.close().catch(() => {});
  await fresh?.close().catch(() => {});
  await (server.close?.() ?? server.httpServer?.close());
}
log(out.ok ? 'ALL PASS' : 'FAILED', JSON.stringify(out.loads.map((l) => [l.kind, l.ms])));
process.exit(out.ok ? 0 : 1);
