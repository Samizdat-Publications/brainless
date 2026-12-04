// Organism health probe (M8 T1): steps a look preset in harness order and logs, every --every sim
// hours, living agents, the biggest colony's budget and state, colonies, and food eaten. Optional
// shots at given sim hours. No keeper rules (the Blob's drying and floor live in the app; use
// qa:blob --long and qa:catchup for those).
//   node tools/qa/health.mjs "preset=growth&seed=3" --hours 24 --every 1 [--shots 2,12,24] [--out qa/shots/m8/organism/health] [--tag before]
//   --feed x,y;x,y   oats (dish units) added at hour 0 (the Blob test: a handful of oats)
import { mkdirSync, writeFileSync } from 'node:fs';
import { withLook, settlePipelines } from './look.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const query = args[0] && !args[0].startsWith('--') ? args[0] : 'preset=growth&seed=3';
const hours = Number(arg('--hours', 24));
const every = Number(arg('--every', 1));
const shots = (arg('--shots', '') || '').split(',').filter(Boolean).map(Number);
const out = arg('--out', 'qa/shots/m8/organism/health');
const tag = arg('--tag', 'run');
const feed = (arg('--feed', '') || '').split(';').filter(Boolean).map((s) => s.split(',').map(Number));
const zoom = Number(arg('--zoom', 1));
mkdirSync(out, { recursive: true });

const rows = [];
for (let attempt = 0; ; attempt++) {
  try { await probe(); break; } catch (e) { if (attempt >= 3 || !/dynamically imported module/.test(String(e))) throw e; console.log('retrying after a Vite optimize reload'); rows.length = 0; }
}
writeFileSync(`${out}/${tag}.json`, JSON.stringify({ query, rows }, null, 2));

async function probe() {
await withLook(`${query}&pause=1`, async (page, errors) => {
  const spsec = await page.evaluate(() => window.__LOOK__.sim.params[0].secondsPerStep);
  if (feed.length) {
    await page.evaluate((list) => { const L = window.__LOOK__; for (const [x, y] of list) L.sim.addFood(x, y, 0.012, 60, 30); L.syncFood?.(); }, feed);
  }
  const food0 = await page.evaluate(() => window.__LOOK__.sim.food.reduce((a, f) => a + f.P0 + f.C0, 0));
  const stepsPerEvery = Math.round((every * 3600) / spsec);
  const t0 = Date.now();
  const sample = async () => page.evaluate(() => {
    const s = window.__LOOK__.sim;
    const cols = [...s.tracker.colonies].sort((a, b) => b.alive - a.alive);
    const m = cols[0];
    return {
      h: s.simSeconds / 3600, alive: s.aliveTotal, cols: cols.length,
      budget: m ? Math.round(m.massBudget) : 0, state: m ? m.state : -1, starveH: m ? m.starveSeconds / 3600 : 0,
      food: s.food.reduce((a, f) => a + f.P + f.C, 0), oatsLeft: s.food.filter((f) => f.P + f.C > 1e-3).length,
    };
  });
  const log = (r) => console.log(`h ${r.h.toFixed(1).padStart(5)}  alive ${String(r.alive).padStart(7)}  budget ${String(r.budget).padStart(7)}  state ${r.state}  starve ${r.starveH.toFixed(1)}h  cols ${r.cols}  eaten ${(food0 - r.food).toFixed(1)}  oatsLeft ${r.oatsLeft}`);
  let r = await sample(); rows.push(r); log(r);
  if (shots.includes(0)) await snap(page, 0);
  for (let h = every; h <= hours + 1e-9; h += every) {
    await page.evaluate((n) => window.__LOOK__.runSteps(n), stepsPerEvery);
    r = await sample(); rows.push(r); log(r);
    if (shots.some((s) => Math.abs(s - h) < every / 2)) await snap(page, Math.round(h));
  }
  console.log(`wall ${(Date.now() - t0) / 1000}s  food0 ${food0}  errors ${errors.length ? errors.slice(0, 2).join(' | ') : 0}`);
}, { width: Number(process.env.W ?? 1600), height: Number(process.env.H ?? 1000) });
}

async function snap(page, h) {
  await page.evaluate((z) => { const L = window.__LOOK__; L.setZoom(z, 0, 0, true); }, zoom);
  await page.evaluate(() => window.__LOOK__.frames(20));
  await settlePipelines(page);
  const p = `${out}/${tag}-h${String(h).padStart(2, '0')}.png`;
  await page.locator('#c').screenshot({ path: p });
  console.log('shot', p);
}
