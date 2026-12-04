// Shot S7 (handoff/QA.md): a sclerotium in Macro. The Blob dish grows for --grow sim hours, its oats are
// taken away and the agar dried (humidity 0.2), so the D9 state machine starves it, dries it and turns it
// into a sclerotium; then Macro zooms onto it.
//   node tools/qa/s7.mjs [--out qa/shots/m8/organism/S7-sclerotium.png] [--grow 6]
import { withLook, settlePipelines } from './look.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const out = arg('--out', 'qa/shots/m8/organism/S7-sclerotium.png');
const grow = Number(arg('--grow', 6));

await withLook('preset=blob&seed=1&pause=1', async (page) => {
  await page.evaluate((h) => window.__LOOK__.runSteps(h * 1800), grow);
  await page.evaluate(() => {
    const L = window.__LOOK__; const s = L.sim;
    for (const f of s.food) { f.P = 0; f.C = 0; }
    s.foodDirty = true;
    s.paint({ channel: 'humidity', shape: { circle: [0.5, 0.5, 0.5] }, value: 0.2, mode: 'set' });
  });
  let st = null;
  for (let i = 0; i < 30; i++) {
    await page.evaluate(() => window.__LOOK__.runSteps(900));
    st = await page.evaluate(() => { const c = [...window.__LOOK__.sim.tracker.colonies].sort((a, b) => b.alive - a.alive)[0]; const lw = window.__LOOK__.sim.size / 8; return c ? { state: c.state, alive: c.alive, x: c.cx / lw, y: c.cy / lw, h: window.__LOOK__.sim.simSeconds / 3600 } : null; });
    console.log('h', st?.h?.toFixed(1), 'state', st?.state, 'alive', st?.alive, 'total', await page.evaluate(() => window.__LOOK__.sim.aliveTotal));
    if (st && st.state === 2) break;
  }
  console.log('colony', JSON.stringify(st));
  await page.evaluate(([x, y]) => window.__LOOK__.setZoom(3.2, x - 0.5, y - 0.5, true), [st?.x ?? 0.5, st?.y ?? 0.5]);
  await page.evaluate(() => window.__LOOK__.frames(30));
  await settlePipelines(page);
  await page.locator('#c').screenshot({ path: out });
  console.log('shot', out);
}, { width: 2560, height: 1440 });
