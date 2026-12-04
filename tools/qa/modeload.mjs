// Mode entry load times on the production build (M8 release blocker: shaders recompiled per mode entry).
// Serves dist/ with vite preview (run `npm run build` first), opens a fresh Chrome profile (empty shader
// cache, like a first visit), then times the cold start to the menu and each mode entry after it:
// maze, Map Lab, The Blob, Tokyo, maze again. For each entry it reports the wall time from the call to the
// mode running with the loading card gone, and how long the "Preparing the shaders" stage took.
// Usage: node tools/qa/modeload.mjs [--out=qa/shots/m8/modeload.json] [--region=ohio]
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { preview } from 'vite';
import { launchChromePersistent } from './browser.mjs';

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`${k}=`)) ?? `=${d}`).split('=').slice(1).join('=');
const OUT = arg('--out', 'qa/shots/m8/modeload.json');
const REGION = arg('--region', 'ohio');
const server = await preview({ preview: { port: 5251, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const dir = join(tmpdir(), `brainless-modeload-${process.pid}`);
rmSync(dir, { recursive: true, force: true });
const ctx = await launchChromePersistent(dir, { width: 1920, height: 1080 });
const res = { date: new Date().toISOString(), entries: [] };
const ready = (m) => window.__APP__?.mode?.value === m && !window.__APP__.loading.value.visible;
/** Milliseconds spent in each loading stage since log entry `from` (first entry of a stage to the next different stage). */
async function stages(page, from) {
  const log = await page.evaluate((n) => window.__APP__.loadLog.slice(n), from);
  const r = {};
  for (let i = 0; i < log.length; i++) {
    const [t, st] = log[i];
    if (i > 0 && log[i - 1][1] === st) continue;
    const next = log.slice(i + 1).find((x) => x[1] !== st);
    if (next) r[st] = (r[st] ?? 0) + next[0] - t;
  }
  return r;
}
async function entry(page, name, start, m) {
  const n = await page.evaluate(() => window.__APP__.loadLog.length);
  const c0 = await page.evaluate(() => window.__APP__.getLook()?.pipelines.compiles?.().length ?? 0);
  const sameRenderer = await page.evaluate(() => { const r = window.__APP__.getLook()?.world.renderer; window.__MLR__ = r; return !!r; });
  const t0 = Date.now();
  try {
    await start();
    await page.waitForFunction(ready, m, { timeout: 600000, polling: 50 });
  } catch (e) {
    await page.screenshot({ path: OUT.replace(/\.json$/, `-${name}-FAILED.png`) });
    console.log(`${name} failed:`, String(e).slice(0, 300), JSON.stringify(await page.evaluate(() => ({ mode: window.__APP__.mode.value, loading: window.__APP__.loading.value, ml: !!window.__MAPLAB__ }))));
    res.entries.push({ name, failed: String(e).slice(0, 200) });
    return;
  }
  const ms = Date.now() - t0;
  const st = await stages(page, n);
  const pipes = await page.evaluate((c) => {
    const l = window.__APP__.getLook();
    const reused = l?.world.renderer === window.__MLR__;
    const all = l?.pipelines.compiles?.() ?? [];
    const mine = (reused ? all.slice(c) : all).slice().sort((a, b) => b[1] - a[1]);
    return { reused, created: l?.pipelines.created() ?? 0, compiled: mine.length, slowest: mine.slice(0, 3) };
  }, c0);
  const e = { name, ms, compileMs: st.compile ?? 0, stages: st, rendererReused: sameRenderer && pipes.reused, pipelinesCompiled: pipes.compiled, slowestCompiles: pipes.slowest };
  res.entries.push(e);
  console.log(JSON.stringify(e));
  await page.screenshot({ path: OUT.replace(/\.json$/, `-${name}.png`) });
}
try {
  const page = ctx.pages()[0] ?? await ctx.newPage();
  page.on('pageerror', (e) => console.log(`pageerror: ${e.message}`));
  const t0 = Date.now();
  await page.goto(`${base}/`, { waitUntil: 'commit' });
  await page.waitForFunction(ready, 'menu', { timeout: 600000, polling: 50 });
  const st = await stages(page, 0);
  res.coldStart = { ms: Date.now() - t0, compileMs: st.compile ?? 0, stages: st };
  console.log('cold start', JSON.stringify(res.coldStart));
  const menu = async () => { await page.evaluate(() => window.__APP__.goToMenu()); await page.waitForTimeout(600); };
  await entry(page, 'maze', () => page.evaluate(() => { void window.__APP__.startExperiment('maze'); }), 'experiment');
  await menu();
  await entry(page, 'maplab', async () => {
    await page.locator('[data-layer="menu"]').getByText('Map Lab', { exact: true }).first().click();
    await page.waitForFunction(() => window.__MAPLAB__?.ml.world.value && window.__MAPLAB__.ml.preview.value, null, { timeout: 60000 });
    await page.evaluate((t) => window.__MAPLAB__.choose(t), REGION);
    await page.waitForFunction((t) => window.__MAPLAB__.ml.preview.value?.id === t, REGION, { timeout: 30000 });
    await page.getByRole('button', { name: 'Grow it' }).click();
  }, 'mapgrow');
  await menu();
  await entry(page, 'blob', () => page.getByRole('button', { name: /The Blob/ }).click(), 'blob');
  await menu();
  await entry(page, 'tokyo', () => page.evaluate(() => { void window.__APP__.startExperiment('tokyo'); }), 'experiment');
  await menu();
  await entry(page, 'maze-again', () => page.evaluate(() => { void window.__APP__.startExperiment('maze'); }), 'experiment');
} finally {
  await ctx.close();
  await server.close();
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(res, null, 2));
  rmSync(dir, { recursive: true, force: true });
}
