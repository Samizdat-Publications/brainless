// `npm run qa:maplab`: plays Map Lab through the real screens (PLAN M6) and captures its sign-off media.
//   main menu > Map Lab > checks the daily challenge card > picks Ohio > Grow it > top speed until the
//   day-one judgement (26 sim hours) > on to hour 48 > real roads and town names on > S11 screenshot > Poster (print
//   progress, then its preview, then Save poster: PNG download, M8) > STL relief (download, then the manifold check) > Other region > a custom window from a
//   click on the world map.
//   Options: --region <token> (default ohio), --shot-hours 48, --w 2560 --h 1440, --out qa/shots/m6
// Writes qa/results/maplab.json. Exit 1 on any failure or console error.
import { createServer } from 'vite';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tsImport } from 'tsx/esm/api';
import { launchChrome, openPage, assertAdapter } from './browser.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const REGION = arg('--region', 'ohio');
const W = Number(arg('--w', 2560)); const H = Number(arg('--h', 1440));
const OUT = arg('--out', 'qa/shots/m6');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[maplab ${new Date().toISOString().slice(11, 19)}]`, ...a);
async function waitFor(page, pred, a, timeout, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(pred, a);
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}`);
    await sleep(300);
  }
}
const { checkStl } = await tsImport('../../src/maplab/stl.ts', import.meta.url);

const server = await createServer({ server: { port: 5211, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
const out = { date: new Date().toISOString(), size: [W, H], region: REGION, steps: [], ok: false };
const step = (name, info = {}) => { out.steps.push({ name, ...info }); log(name, JSON.stringify(info)); };
let errors = [];
try {
  const o = await openPage(browser, `${base}/?w=${W}&h=${H}`, { width: W, height: H });
  const page = o.page; errors = o.errors;
  page.context().setDefaultTimeout(60000);
  await assertAdapter(page);
  await page.evaluate(() => { try { window.localStorage.removeItem('brainless.maplab.bests.v1'); } catch { /* ignore */ } });
  await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'main menu');
  await page.locator('[data-layer="menu"]').getByText('Map Lab', { exact: true }).first().click();
  await waitFor(page, () => window.__MAPLAB__?.ml.world.value && window.__MAPLAB__.ml.preview.value, null, 60000, 'world map and preview');
  const daily = await page.locator('.bl-ml-daily-t').innerText();
  step('picker', { daily });
  await page.locator('.bl-ml-daily').click();
  await waitFor(page, () => window.__MAPLAB__.ml.preview.value?.id?.startsWith('daily-'), null, 30000, 'daily preview');
  step('daily preview', { title: await page.evaluate(() => window.__MAPLAB__.ml.preview.value.title), towns: await page.evaluate(() => window.__MAPLAB__.ml.preview.value.nodes.length) });
  await page.screenshot({ path: `${OUT}/maplab-picker.png` });
  await page.evaluate((t) => window.__MAPLAB__.choose(t), REGION);
  await waitFor(page, (t) => window.__MAPLAB__.ml.preview.value?.id === t, REGION, 30000, 'region preview');
  await page.getByRole('button', { name: 'Grow it' }).click();
  await waitFor(page, () => window.__APP__.mode.value === 'mapgrow' && !window.__APP__.loading.value.visible, null, 300000, 'dish');
  await page.evaluate(() => { window.__APP__.hud.speed.value = '1000x'; });
  const t0 = Date.now();
  const fin = await waitFor(page, () => window.__MAPLAB__.ml.final.value, null, 900000, 'day-one judgement');
  step('judged', { realSeconds: Math.round((Date.now() - t0) / 1000), ...fin });
  // S11 shows the network grown on to hour 48 (the day-one score is already recorded).
  const SHOT_HOURS = Number(arg('--shot-hours', 48));
  const after = arg('--after-speed', '1000x');
  await page.evaluate((v) => { window.__APP__.hud.speed.value = v; }, after);
  await waitFor(page, (h) => window.__APP__.getLook().sim.simSeconds / 3600 >= h, SHOT_HOURS, 600000, `hour ${SHOT_HOURS}`);
  await sleep(1500);
  await page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; window.__APP__.hud.overlays.value = { ...window.__APP__.hud.overlays.value, rail: true, labels: true }; });
  await sleep(2500);
  await page.screenshot({ path: `${OUT}/S11-maplab-${REGION}-roads.png` });
  step('S11', { path: `${OUT}/S11-maplab-${REGION}-roads.png` });
  // M8 checks: the judged score is the headline, the panel's hour is the clock's, one road toggle.
  const panel = await page.evaluate(() => ({
    headline: document.querySelector('[data-ml-headline]')?.getAttribute('data-ml-headline'),
    big: document.querySelector('.bl-ml-big')?.textContent,
    judged: `${Math.round(window.__MAPLAB__.ml.final.value.road * 100)}%`,
    live: document.querySelector('[data-ml-live]')?.textContent ?? '',
    clock: document.querySelector('.bl-clock-hour')?.textContent ?? '',
    railPill: [...document.querySelectorAll('.bl-pills .bl-chip')].some((c) => /Motorways|Real rail/.test(c.textContent ?? '')),
    labelsShown: [...document.querySelectorAll('.bl-labels span')].filter((x) => x.style.opacity === '1').length,
    labels: document.querySelectorAll('.bl-labels span').length,
  }));
  const clockHour = /Hour\s*(\d+)/.exec(panel.clock)?.[1]; const liveHour = /hour (\d+)/.exec(panel.live)?.[1];
  panel.rows = await page.evaluate(() => [...document.querySelectorAll('[data-ml-row]')].map((r) => r.textContent));
  panel.context = await page.evaluate(() => document.querySelector('[data-ml-context]')?.textContent ?? '');
  step('panel', panel);
  if (panel.rows.length !== 2 || !/day one/.test(panel.rows[0]) || !/now/.test(panel.rows[1])) throw new Error(`metric table rows not labelled day one and now: ${JSON.stringify(panel.rows)}`);
  if (!/random networks match \d+%/.test(panel.context)) throw new Error('score context line missing');
  if (panel.headline !== 'judged' || panel.big !== panel.judged) throw new Error(`headline is not the judged score: ${panel.big} vs ${panel.judged}`);
  if (clockHour !== liveHour) throw new Error(`panel hour ${liveHour} does not match the clock ${clockHour}`);
  if (panel.railPill) throw new Error('a second road toggle is still in the Overlays card');
  await page.getByRole('button', { name: 'Poster' }).click();
  await waitFor(page, () => !!document.querySelector('[data-ml-busy] .bl-ml-prog') || !!document.querySelector('.bl-ml-poster-img'), null, 30000, 'poster progress');
  step('poster progress', { seen: await page.evaluate(() => document.querySelector('[data-ml-busy]')?.textContent ?? 'already done') });
  await waitFor(page, () => document.querySelector('.bl-ml-poster-img')?.complete, null, 120000, 'poster preview');
  await sleep(600);
  await page.screenshot({ path: `${OUT}/maplab-${REGION}-poster-preview.png` });
  const [poster] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.getByRole('button', { name: 'Save poster' }).click()]);
  const toast = await waitFor(page, () => window.__APP__.hud.toast.value, null, 10000, 'poster toast');
  if (!/downloads folder/.test(toast)) throw new Error(`poster toast does not say where it went: ${toast}`);
  const posterPath = `${OUT}/poster-${REGION}.png`;
  await poster.saveAs(posterPath);
  const png = readFileSync(posterPath);
  step('poster', { path: posterPath, width: png.readUInt32BE(16), height: png.readUInt32BE(20), bytes: png.length });
  await sleep(800);
  const [stl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.getByRole('button', { name: 'STL relief' }).click()]);
  const stlPath = `${OUT}/relief-${REGION}.stl`;
  await stl.saveAs(stlPath);
  const b = readFileSync(stlPath);
  const c = checkStl(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  step('stl', { path: stlPath, ...c });
  if (!c.ok) throw new Error('STL failed the manifold check');
  await page.getByRole('button', { name: 'Other region' }).click();
  await waitFor(page, () => window.__APP__.mode.value === 'maplab', null, 30000, 'picker again');
  const box = await page.locator('.bl-ml-world').boundingBox();
  // France: lon 2.5, lat 46.5 on the 84N to 60S equirectangular map
  await page.mouse.click(box.x + ((2.5 + 180) / 360) * box.width, box.y + ((84 - 46.5) / 144) * box.height);
  await waitFor(page, () => window.__MAPLAB__.ml.preview.value?.id?.startsWith('at-'), null, 30000, 'custom window preview');
  step('custom window', { title: await page.evaluate(() => window.__MAPLAB__.ml.preview.value.title), towns: await page.evaluate(() => window.__MAPLAB__.ml.preview.value.nodes.length) });
  await page.screenshot({ path: `${OUT}/maplab-custom.png` });
  // Stencils (toy box, Sandbox): a word as food, then a word as light.
  await page.evaluate(() => window.__APP__.startSandbox());
  await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 300000, 'sandbox');
  await sleep(800);
  if (!(await page.locator('.bl-toy-word').count())) await page.locator('.bl-toy-lid').click();
  await page.locator('.bl-toy-word').fill('SLIME');
  const food0 = await page.evaluate(() => window.__APP__.getLook().sim.food.length);
  await page.locator('.bl-toy-stencil .bl-chip', { hasText: 'Lay the word' }).click();
  await waitFor(page, (n) => window.__APP__.getLook().sim.food.length > n + 20, food0, 20000, 'stencil oats');
  await page.locator('.bl-toy-stencil .bl-chip', { hasText: 'As light' }).click();
  await page.locator('.bl-toy-word').fill('HI');
  await page.locator('.bl-toy-stencil .bl-chip', { hasText: 'Lay the word' }).click();
  await waitFor(page, () => /lit from below/.test(window.__APP__.hud.toast.value ?? ''), null, 20000, 'stencil light');
  await page.evaluate(() => { window.__APP__.hud.speed.value = '100x'; });
  await sleep(6000);
  await page.screenshot({ path: `${OUT}/stencil-sandbox.png` });
  step('stencils', { oats: (await page.evaluate(() => window.__APP__.getLook().sim.food.length)) - food0, path: `${OUT}/stencil-sandbox.png` });
  out.ok = errors.length === 0;
} catch (e) {
  step('FAIL', { error: e instanceof Error ? e.message : String(e) });
} finally {
  out.consoleErrors = errors;
  await browser.close();
  await server.close();
}
mkdirSync('qa/results', { recursive: true });
writeFileSync('qa/results/maplab.json', JSON.stringify(out, null, 2));
log(out.ok ? 'PASSED' : `FAILED${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
process.exit(out.ok ? 0 : 1);
