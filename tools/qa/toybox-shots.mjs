// Toy box dev shots (PLAN M5 task 10): Sandbox, every toy placed with the real mouse through the
// drawer, the dish run, then captures. Writes qa/shots/m5/toybox-*.png and qa/results/toybox.json.
//   node tools/qa/toybox-shots.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { withApp, goState, shot } from './app.mjs';

const OUT = 'qa/shots/m5';
mkdirSync(OUT, { recursive: true });
mkdirSync('qa/results', { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Dish units to page px through the live camera (world x = x - 0.5, z = y - 0.5, on the agar). */
async function toScreen(page, x, y) {
  return page.evaluate(([x, y]) => {
    const look = window.__APP__.getLook();
    const cam = look.world.camera; cam.updateMatrixWorld();
    const v = [x - 0.5, 0.042, y - 0.5, 1];
    const mul = (m, a) => [0, 1, 2, 3].map((r) => m[r] * a[0] + m[4 + r] * a[1] + m[8 + r] * a[2] + m[12 + r] * a[3]);
    const c = mul(cam.projectionMatrix.elements, mul(cam.matrixWorldInverse.elements, v));
    const r = document.querySelector('canvas').getBoundingClientRect();
    return { x: r.left + ((c[0] / c[3] + 1) / 2) * r.width, y: r.top + ((1 - c[1] / c[3]) / 2) * r.height };
  }, [x, y]);
}

async function pickToy(page, name) {
  await page.locator('.bl-toy', { hasText: name }).first().click();
  await sleep(150);
}
async function click(page, x, y) { const p = await toScreen(page, x, y); await page.mouse.click(p.x, p.y); await sleep(120); }
async function drag(page, pts, { hold = false, steps = 6 } = {}) {
  const s = await toScreen(page, pts[0][0], pts[0][1]);
  await page.mouse.move(s.x, s.y); await page.mouse.down();
  for (const [x, y] of pts.slice(1)) { const p = await toScreen(page, x, y); await page.mouse.move(p.x, p.y, { steps }); await sleep(30); }
  if (!hold) await page.mouse.up();
}

const result = { date: new Date().toISOString(), shots: [], toys: null, errors: [] };
await withApp('', async (page, errors) => {
  await goState(page, 'sandbox');
  await page.locator('.bl-chip', { hasText: 'Pause' }).first().click().catch(() => {});
  await page.evaluate(() => window.__APP__.hudApi.setSpeed('pause'));
  // Coin in the front's path, a row of beads, a sugar cube and an ice cube below, a brick wall.
  await pickToy(page, 'Copper coin'); await click(page, 0.52, 0.5);
  await pickToy(page, 'Glass beads'); await drag(page, [[0.42, 0.3], [0.44, 0.36], [0.45, 0.42]]);
  await pickToy(page, 'Sugar cube'); await click(page, 0.64, 0.66);
  await pickToy(page, 'Ice cube'); await click(page, 0.38, 0.72);
  await pickToy(page, 'Toy bricks'); await drag(page, [[0.6, 0.36], [0.6, 0.5]]);
  await drag(page, [[0.68, 0.22], [0.8, 0.28]]);
  await page.evaluate(() => window.__TOYBOX__.setTilt('right', 1));
  // The laser held on the agar (blue filter) while the shot is taken.
  await pickToy(page, 'Laser');
  await page.locator('.bl-chip', { hasText: 'Blue' }).first().click();
  await drag(page, [[0.22, 0.62], [0.26, 0.6], [0.3, 0.6], [0.33, 0.62]], { hold: true });
  await sleep(600);
  let p = `${OUT}/toybox-placed.png`; await shot(page, p); result.shots.push(p);
  // Close-up of the props.
  await page.evaluate(() => window.__LOOK__.setZoom(2.2, 0.02, 0.04, true));
  await sleep(900);
  p = `${OUT}/toybox-closeup.png`; await shot(page, p); result.shots.push(p);
  await page.mouse.up();
  await page.evaluate(() => window.__LOOK__.setZoom(1, 0, 0, true));
  // Run: the sugar dissolves, the ice melts, the laser trail fades; the mold reacts.
  await page.evaluate(() => window.__APP__.hudApi.setSpeed('10x'));
  await sleep(4000);
  result.toys = await page.evaluate(() => ({ list: window.__TOYBOX__.list(), segments: window.__TOYBOX__.segments(), simSeconds: window.__APP__.getLook().sim.simSeconds }));
  p = `${OUT}/toybox-run.png`; await shot(page, p); result.shots.push(p);
  await page.evaluate(() => window.__APP__.hudApi.setSpeed('pause'));
  await page.evaluate(() => window.__LOOK__.setZoom(2.2, 0.02, 0.04, true));
  await sleep(900);
  p = `${OUT}/toybox-run-closeup.png`; await shot(page, p); result.shots.push(p);
  // Pick-up by right-click (the coin), and the light box view of what is left.
  await page.evaluate(() => window.__LOOK__.setZoom(1, 0, 0, true));
  await sleep(500);
  const c = await toScreen(page, 0.52, 0.5);
  await page.mouse.click(c.x, c.y, { button: 'right' });
  await sleep(300);
  result.afterPickup = await page.evaluate(() => window.__TOYBOX__.list().map((t) => t.kind));
  result.errors = errors.filter((e) => !e.includes('404'));
}, { width: 2560, height: 1440 });
writeFileSync('qa/results/toybox.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify({ toys: result.toys, afterPickup: result.afterPickup, errors: result.errors.slice(0, 5) }, null, 1));
