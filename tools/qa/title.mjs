// Title-screen culture health (M8 T1, O5): opens the game, sits on the main menu for --minutes real
// minutes and shoots the page at the start and every --every minutes, logging the culture's sim hour,
// living agents and food eaten.
//   node tools/qa/title.mjs [--minutes 15] [--every 5] [--out qa/shots/m8/organism/title]
import { withApp, shot } from './app.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const minutes = Number(arg('--minutes', 15));
const every = Number(arg('--every', 5));
const out = arg('--out', 'qa/shots/m8/organism/title');

await withApp('', async (page, errors) => {
  const read = () => page.evaluate(() => {
    const s = window.__APP__.getLook().sim;
    return { h: s.simSeconds / 3600, alive: s.aliveTotal, eaten: s.food.reduce((a, f) => a + (f.P0 + f.C0) - (f.P + f.C), 0) };
  });
  const t0 = Date.now();
  for (let m = 0; m <= minutes; m += every) {
    while ((Date.now() - t0) / 60000 < m) await new Promise((r) => setTimeout(r, 1000));
    const r = await read();
    console.log(`real ${m} min: sim hour ${r.h.toFixed(1)}, ${r.alive} agents, eaten ${r.eaten.toFixed(1)} units`);
    await shot(page, `${out}/title-${String(m).padStart(2, '0')}min.png`);
  }
  if (errors.length) console.log('console errors:', errors.slice(0, 3).join(' | '));
}, { width: 1920, height: 1080 });
