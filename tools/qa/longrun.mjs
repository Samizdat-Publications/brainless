// Long-run survival probe for live dishes (Map Lab now, The Blob in M7): grows a Map Lab region in the
// real app at a fixed speed and logs sim hour, living agents and colony count until --hours.
//   node tools/qa/longrun.mjs [--region ohio] [--hours 45] [--speed 1000x] [--noscore] [--shot path.png]
// --noscore drops the Map Lab map from the score loop (the dish then stops stepping: Map Lab drives it).
import { createServer } from 'vite';
import { launchChrome, openPage, assertAdapter } from './browser.mjs';
const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const region = arg('--region', 'ohio'); const hours = Number(arg('--hours', 45)); const speed = arg('--speed', '1000x');
const server = await createServer({ server: { port: 5213, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
try {
  const { page, errors } = await openPage(browser, `${base}/?w=1920&h=1080`, { width: 1920, height: 1080 });
  await assertAdapter(page);
  await page.waitForFunction(() => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, { timeout: 600000 });
  await page.evaluate(async (r) => { const M = window.__MAPLAB__; await M.openMapLab(); await M.choose(r); await M.grow(); }, region);
  if (args.includes('--noscore')) await page.evaluate(() => { window.__MAPLAB__.ml.map.value = null; });
  await page.evaluate((s) => { window.__APP__.hud.speed.value = s; }, speed);
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000));
    const s = await page.evaluate(() => { const l = window.__APP__.getLook(); return { h: l.sim.simSeconds / 3600, alive: l.sim.aliveTotal, colonies: l.sim.tracker.colonies.length, food: l.sim.food.reduce((a, f) => a + f.P + f.C, 0) }; });
    console.log(`hour ${s.h.toFixed(1)}  alive ${s.alive}  colonies ${s.colonies}  food left ${s.food.toFixed(0)}`);
    if (s.h >= hours) break;
  }
  const shot = arg('--shot', null);
  if (shot) { await page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; }); await new Promise((r) => setTimeout(r, 1500)); await page.screenshot({ path: shot }); }
  if (errors.length) console.log('console errors:', errors.slice(0, 3).join(' | '));
} finally { await browser.close(); await server.close(); }
