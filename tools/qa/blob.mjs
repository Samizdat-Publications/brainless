// qa:blob (PLAN M7 part 1): The Blob's persistence and a live long run, in the real app.
//
//   node tools/qa/blob.mjs            persistence: kill-and-reload, then .blob export, wipe and import
//   node tools/qa/blob.mjs --long     long run: the Blob stays alive and eating for --hours sim hours (72)
//   node tools/qa/blob.mjs --all      both
//
// Persistence uses a real Chrome with a persistent user data dir (brainless-qa-blob-profile in the OS temp folder), started by
// this script (profile in the OS temp folder) with a DevTools port so it can be killed outright (taskkill /F, no clean close) and started
// again on the same profile. Assertions: name, sim time within one snapshot interval of the moment of the
// kill, agent count, downsampled thickness correlation >= 0.95, and the dish keeps growing after the
// restore; then the exported .blob restores the same into wiped storage. Shots go to qa/shots/m7.
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const doLong = args.includes('--long') || args.includes('--all');
const doPersist = !args.includes('--long') || args.includes('--all');
const HOURS = Number(arg('--hours', 72));
const SHOTS = resolve('qa/shots/m7');
const EVIDENCE = resolve('docs/evidence/m7');
// Outside the repo so Vite's watcher never touches Chrome's locked profile files.
const PROFILE = join(tmpdir(), 'brainless-qa-blob-profile');
mkdirSync(SHOTS, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true });

const CHROME = [
  process.env.BRAINLESS_CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
].find((p) => p && existsSync(p));
if (!CHROME) throw new Error('Chrome not found (set BRAINLESS_CHROME)');

const GPU_ARGS = ['--ignore-gpu-blocklist', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--force_high_performance_gpu',
  '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  '--disable-frame-rate-limit', '--disable-gpu-vsync', '--no-first-run', '--no-default-browser-check', '--window-size=1920,1080'];

const freePort = () => new Promise((res) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const failures = [];
const check = (ok, what) => { log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failures.push(what); };

/** Starts Chrome on a profile with a DevTools port; returns { proc, browser, page, errors }. */
async function startChrome(profile, url) {
  const port = await freePort();
  const headless = process.env.BRAINLESS_HEADED === '1' ? [] : ['--headless=new'];
  const proc = spawn(CHROME, [...headless, ...GPU_ARGS, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  live.add(proc);
  let browser = null;
  for (let i = 0; i < 80 && !browser; i++) { await sleep(250); browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null); }
  if (!browser) throw new Error('could not connect to Chrome');
  const ctx = browser.contexts()[0];
  const page = ctx.pages()[0] ?? await ctx.newPage();
  await page.setViewportSize({ width: 1920, height: 1080 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/\[vite\]|WebSocket connection/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(url, { waitUntil: 'load' });
  return { proc, browser, page, errors, ctx };
}

/** Kills Chrome outright: the whole process tree, no clean close. */
function killChrome(proc) {
  live.delete(proc);
  try { execFileSync('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { stdio: 'ignore' }); } catch { proc.kill('SIGKILL'); }
}

async function toMenu(page) {
  await page.waitForFunction(() => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, { timeout: 600000 });
}

/** Opens The Blob from the notebook's contents with a real click. */
async function openBlobUi(page) {
  await page.getByRole('button', { name: /The Blob/ }).click();
  await page.waitForFunction(() => ['naming', 'live', 'error'].includes(window.__BLOB__?.bl.phase.value) && !window.__APP__.loading.value.visible, null, { timeout: 300000 });
  return page.evaluate(() => window.__BLOB__.bl.phase.value);
}

/** State of the live dish: name, clock, agents, thickness at N/8 (max pool). */
async function readDish(page) {
  return page.evaluate(async () => {
    const l = window.__APP__.getLook(); const B = window.__BLOB__;
    const th = await l.sim.readThickness(8, true);
    let sum = 0; for (const v of th.grid) sum += v;
    const main = [...l.sim.tracker.colonies].sort((a, b) => b.alive - a.alive)[0];
    const lw = l.sim.size / 8;
    return {
      name: B.bl.record.value?.name ?? null, sim: l.sim.simSeconds, step: l.sim.stepIndex, alive: l.sim.aliveTotal,
      saved: B.bl.record.value?.simSeconds ?? null, saves: B.bl.saves.value, status: B.bl.status.value,
      food: l.sim.food.reduce((a, f) => a + f.P + f.C, 0), events: B.bl.record.value?.events.length ?? 0,
      grid: Array.from(th.grid), w: th.w, sum,
      centroid: main ? { x: main.cx / lw, y: main.cy / lw } : { x: 0.5, y: 0.5 },
    };
  });
}

function corr(a, b) {
  const n = Math.min(a.length, b.length);
  let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return sab / Math.sqrt(Math.max(1e-30, saa * sbb));
}

/** Picks up a tray tool by its key and clicks the dish at dish point p (real pointer events). */
async function useTool(page, key, p, drag = null) {
  await page.keyboard.press(key);
  const s = await page.evaluate(([x, y]) => window.__APP__.hudApi.dishToScreen(x, y), [p.x, p.y]);
  if (!s) return false;
  if (drag) {
    const e = await page.evaluate(([x, y]) => window.__APP__.hudApi.dishToScreen(x, y), [drag.x, drag.y]);
    await page.mouse.move(s.x, s.y); await page.mouse.down(); await page.mouse.move(e.x, e.y, { steps: 6 }); await page.mouse.up();
  } else await page.mouse.click(s.x, s.y);
  await page.keyboard.press('Escape'); // put the tool down
  return true;
}

/** Screenshot that never fails the run (a busy GPU can stall a headless capture). */
async function shot(page, path, opts = {}) {
  for (let i = 0; i < 2; i++) {
    try { await page.screenshot({ path, timeout: 60000, ...opts }); return; } catch (e) { log(`screenshot ${path} retry: ${e.message.split('\n')[0]}`); }
  }
}

const clampDish = (p) => { const dx = p.x - 0.5, dy = p.y - 0.5; const r = Math.hypot(dx, dy); const k = r > 0.36 ? 0.36 / r : 1; return { x: 0.5 + dx * k, y: 0.5 + dy * k }; };

async function setSpeedUi(page, label) {
  await page.locator('.bl-clock .bl-chip', { hasText: new RegExp(`^${label}$`) }).first().click();
}

async function waitSimHours(page, h, timeoutMs = 900000) {
  await page.waitForFunction((t) => window.__APP__.getLook().sim.simSeconds >= t * 3600, h, { timeout: timeoutMs, polling: 1000 });
}

const live = new Set();
process.on('exit', () => { for (const p of live) killChrome(p); });

async function persistence(base) {
  rmSync(PROFILE, { recursive: true, force: true });
  const url = `${base}/?w=1920&h=1080`;
  log(`Chrome: ${CHROME}\nprofile: ${PROFILE}`);
  // ---- session 1: name, feed, grow, snapshot, kill ----
  const s1 = await startChrome(PROFILE, url);
  await toMenu(s1.page);
  check(await openBlobUi(s1.page) === 'naming', 'first visit asks for a name');
  await shot(s1.page, `${SHOTS}/blob-name-card.png`);
  await s1.page.locator('.bl-blob-field input').fill('Gerald');
  await s1.page.getByRole('button', { name: /Name it/ }).click();
  await s1.page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live' && window.__BLOB__.bl.saves.value >= 1, null, { timeout: 120000 });
  // feed two oats at the edge of the colony and water it once
  await setSpeedUi(s1.page, '100x');
  await waitSimHours(s1.page, 1);
  let d = await readDish(s1.page);
  const c = d.centroid;
  await useTool(s1.page, 'q', clampDish({ x: c.x + 0.06, y: c.y + 0.02 }));
  await useTool(s1.page, 'q', clampDish({ x: c.x - 0.05, y: c.y + 0.05 }));
  await useTool(s1.page, 'w', clampDish({ x: c.x - 0.02, y: c.y }), clampDish({ x: c.x + 0.02, y: c.y }));
  await waitSimHours(s1.page, 4);
  // wait for the next periodic snapshot, then read the dish and kill at once
  const savesBefore = await s1.page.evaluate(() => window.__BLOB__.bl.saves.value);
  const simWait0 = (await s1.page.evaluate(() => window.__APP__.getLook().sim.simSeconds));
  const intervalMs = 60000;
  const t0 = Date.now();
  await s1.page.waitForFunction((n) => window.__BLOB__.bl.saves.value > n && window.__BLOB__.getScheduler()?.lastReason === 'interval', savesBefore, { timeout: intervalMs + 60000, polling: 100 });
  log(`periodic snapshot after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const before = await readDish(s1.page);
  const rate = (before.sim - simWait0) / ((Date.now() - t0) / 1000) / 60; // achieved x while waiting
  await shot(s1.page, `${SHOTS}/blob-before-kill.png`);
  killChrome(s1.proc);
  log(`killed Chrome at sim ${(before.sim / 3600).toFixed(2)} h (saved ${(before.saved / 3600).toFixed(2)} h), ${before.alive} agents, ${before.events} journal entries, running at ${rate.toFixed(0)}x`);
  await sleep(1500);

  // ---- session 2: same profile ----
  const s2 = await startChrome(PROFILE, url);
  await toMenu(s2.page);
  check(await openBlobUi(s2.page) === 'live', 'reopening goes straight to the live Blob (no name card)');
  await s2.page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; });
  const after = await readDish(s2.page);
  const restored1 = await s2.page.evaluate(() => window.__BLOB__.bl.restored.value);
  check(Math.abs(restored1.simSeconds - before.saved) < 1, `restore puts back the snapshot's clock exactly (${(restored1.simSeconds / 3600).toFixed(3)} h, saved ${(before.saved / 3600).toFixed(3)} h)`);
  const oneInterval = (intervalMs / 1000) * rate * 60; // sim seconds one snapshot interval spans at the achieved rate
  check(after.name === 'Gerald', `name restored (${after.name})`);
  check(Math.abs(before.sim - after.sim) <= oneInterval, `sim time within one snapshot interval: ${(after.sim / 3600).toFixed(2)} h restored vs ${(before.sim / 3600).toFixed(2)} h at the kill (limit ${(oneInterval / 3600).toFixed(1)} h)`);
  check(after.events >= 4, `journal restored (${after.events} entries)`);
  check(Math.abs(after.alive - before.alive) <= Math.max(200, 0.1 * before.alive), `agent count restored: ${after.alive} vs ${before.alive}`);
  const r = corr(before.grid, after.grid);
  check(r >= 0.95, `thickness correlation ${r.toFixed(4)} (N/8 grid, ${after.w} squared)`);
  await shot(s2.page, `${SHOTS}/blob-after-reload.png`);
  await shot(s2.page, `${EVIDENCE}/blob-after-kill-and-reload.jpg`, { type: 'jpeg', quality: 85 });
  // keeps growing
  await setSpeedUi(s2.page, '100x');
  const simStart = after.sim;
  await waitSimHours(s2.page, simStart / 3600 + 1.5);
  const grown = await readDish(s2.page);
  check(grown.sim > after.sim && grown.alive > 0, `keeps running after the restore: ${(grown.sim / 3600).toFixed(2)} h, ${grown.alive} agents, status ${grown.status}`);
  check(grown.sum !== after.sum, `the dish changes after the restore (thickness sum ${after.sum.toFixed(1)} to ${grown.sum.toFixed(1)})`);
  check(s2.errors.length === 0, `no console errors after the reload${s2.errors.length ? `: ${s2.errors.slice(0, 2).join(' | ')}` : ''}`);

  // ---- export, wipe, import ----
  await s2.page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; });
  await sleep(600);
  const dl = s2.page.waitForEvent('download', { timeout: 120000 });
  await s2.page.getByRole('button', { name: /Export \.blob/ }).click();
  const download = await dl;
  const file = `${SHOTS}/gerald.blob`;
  await download.saveAs(file);
  const exported = await readDish(s2.page);
  log(`exported ${download.suggestedFilename()} (${(statSync(file).size / 1048576).toFixed(2)} MB) at sim ${(exported.sim / 3600).toFixed(2)} h`);
  check(download.suggestedFilename() === 'gerald.blob', `export file name (${download.suggestedFilename()})`);
  const cdp = await s2.ctx.newCDPSession(s2.page);
  await cdp.send('Storage.clearDataForOrigin', { origin: new URL(base).origin, storageTypes: 'indexeddb,local_storage' });
  await s2.page.reload({ waitUntil: 'load' });
  await toMenu(s2.page);
  check(await openBlobUi(s2.page) === 'naming', 'after wiping storage the Blob is gone (name card)');
  const chooser = s2.page.waitForEvent('filechooser', { timeout: 30000 });
  await s2.page.getByRole('button', { name: /Import a \.blob/ }).click();
  await (await chooser).setFiles(file);
  await s2.page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live' && !window.__BLOB__.bl.busy.value, null, { timeout: 300000 });
  await s2.page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; });
  const imported = await readDish(s2.page);
  check(imported.name === 'Gerald', `import restores the name (${imported.name})`);
  const head = readFileSync(file); const hl = head.readUInt32LE(12);
  const fileRec = JSON.parse(head.subarray(16, 16 + hl).toString('utf8')).meta.blob;
  const restored2 = await s2.page.evaluate(() => window.__BLOB__.bl.restored.value);
  check(head.subarray(0, 8).toString() === 'BRNBLOB1' && fileRec.name === 'Gerald', `the .blob file carries its record (${fileRec.name}, sim ${(fileRec.simSeconds / 3600).toFixed(3)} h)`);
  check(Math.abs(restored2.simSeconds - fileRec.simSeconds) < 1, `import restores the file's clock exactly (${(restored2.simSeconds / 3600).toFixed(3)} h)`);
  const r2 = corr(exported.grid, imported.grid);
  check(r2 >= 0.95, `import thickness correlation ${r2.toFixed(4)}`);
  const stored = await s2.page.evaluate(async () => { const r = window.indexedDB.open('brainless'); const db = await new Promise((res) => { r.onsuccess = () => res(r.result); }); const tx = db.transaction('slots'); const g = tx.objectStore('slots').get('blob'); return new Promise((res) => { g.onsuccess = () => res(g.result ? g.result.bytes.byteLength : 0); }); });
  check(stored > 0, `the imported Blob is saved to IndexedDB again (${(stored / 1048576).toFixed(2)} MB)`);
  await shot(s2.page, `${SHOTS}/blob-imported.png`);
  check(s2.errors.length === 0, `no console errors${s2.errors.length ? `: ${s2.errors.slice(0, 2).join(' | ')}` : ''}`);
  await s2.browser.close().catch(() => {});
  killChrome(s2.proc);
}

async function longRun(base) {
  const profile = `${PROFILE}-long`;
  rmSync(profile, { recursive: true, force: true });
  const s = await startChrome(profile, `${base}/?w=1920&h=1080`);
  try {
    await toMenu(s.page);
    await openBlobUi(s.page);
    await s.page.locator('.bl-blob-field input').fill('Marathon');
    await s.page.getByRole('button', { name: /Name it/ }).click();
    await s.page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live', null, { timeout: 120000 });
    // The chips stop at 100x; the long run asks for 1000x through the HUD state (the dish still steps in harness order).
    await s.page.evaluate(() => { window.__APP__.hud.speed.value = '1000x'; });
    const t0 = Date.now();
    let nextFeed = 2; let nextWater = 6; let minAlive = Infinity; let lastFood = null; const eatenByDay = [0, 0, 0, 0];
    let deadAt = null;
    for (;;) {
      await sleep(3000);
      const d = await s.page.evaluate(() => { const l = window.__APP__.getLook(); const B = window.__BLOB__; const main = [...l.sim.tracker.colonies].sort((a, b) => b.alive - a.alive)[0]; const lw = l.sim.size / 8; return { h: l.sim.simSeconds / 3600, alive: l.sim.aliveTotal, cols: l.sim.tracker.colonies.length, status: B.bl.status.value, food: l.sim.food.reduce((a, f) => a + f.P + f.C, 0), c: main ? { x: main.cx / lw, y: main.cy / lw } : { x: 0.5, y: 0.5 } }; });
      if (lastFood !== null && d.food < lastFood) eatenByDay[Math.min(3, Math.floor(d.h / 24))] += lastFood - d.food;
      lastFood = d.food;
      if (d.h > 0.5) minAlive = Math.min(minAlive, d.alive);
      if (d.alive === 0 && deadAt === null) deadAt = d.h;
      const x = d.h > 0 ? (d.h * 60) / ((Date.now() - t0) / 1000) : 0;
      log(`hour ${d.h.toFixed(1)}  alive ${d.alive}  colonies ${d.cols}  status ${d.status}  food left ${d.food.toFixed(0)}  (~${x.toFixed(0)}x)`);
      // The keeper: an oat near the Blob every 6 sim hours, water on it every 12.
      if (d.h >= nextFeed) {
        await useTool(s.page, 'q', clampDish({ x: d.c.x + 0.05, y: d.c.y + 0.03 }));
        await useTool(s.page, 'q', clampDish({ x: d.c.x - 0.04, y: d.c.y - 0.04 }));
        nextFeed += 6;
      }
      if (d.h >= nextWater) { await useTool(s.page, 'w', clampDish({ x: d.c.x - 0.03, y: d.c.y }), clampDish({ x: d.c.x + 0.03, y: d.c.y })); nextWater += 12; }
      if (d.h >= HOURS) break;
    }
    await s.page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; });
    await sleep(1500);
    await shot(s.page, `${SHOTS}/blob-longrun-day${Math.round(HOURS / 24)}.png`);
    await shot(s.page, `${EVIDENCE}/blob-longrun.jpg`, { type: 'jpeg', quality: 85 });
    const ev = await s.page.evaluate(() => window.__BLOB__.bl.record.value.events.map((e) => `${(e.simSeconds / 3600).toFixed(1)}h ${e.kind}${e.count > 1 ? ` x${e.count}` : ''}${e.note ? ` (${e.note})` : ''}`));
    log(`journal: ${ev.join('; ')}`);
    log(`eaten per sim day: ${eatenByDay.map((v) => v.toFixed(0)).join(', ')}; fewest agents ${minAlive}`);
    check(deadAt === null, `alive for ${HOURS} sim hours${deadAt !== null ? ` (died at ${deadAt.toFixed(1)} h)` : ''} (fewest agents ${minAlive})`);
    const days = Math.floor(HOURS / 24);
    check(eatenByDay.slice(0, days).every((v) => v > 0), `eating every sim day (${eatenByDay.slice(0, days).map((v) => v.toFixed(0)).join(', ')} units)`);
    check(s.errors.length === 0, `no console errors in the long run${s.errors.length ? `: ${s.errors.slice(0, 2).join(' | ')}` : ''}`);
  } finally {
    await s.browser.close().catch(() => {});
    killChrome(s.proc);
  }
}

const server = await createServer({ server: { port: Number(process.env.BRAINLESS_QA_PORT ?? 5241), strictPort: false, host: '127.0.0.1', hmr: false, watch: { ignored: ['**/qa/**'] } }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
try {
  if (doPersist) await persistence(base);
  if (doLong) await longRun(base);
} finally { await server.close(); }
log(failures.length ? `\nqa:blob FAILED (${failures.length}): ${failures.join('; ')}` : '\nqa:blob PASSED');
process.exit(failures.length ? 1 : 0);
