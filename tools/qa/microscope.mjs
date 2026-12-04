// M7 microscope in the real game (app shell): Sandbox, arm with key 3, an off-tube click (toast), the
// objective reticle over a tube, the dive in, the view itself, Esc back out. Page screenshots (DOM UI included).
//   node tools/qa/microscope.mjs [outDir]      default qa/shots/m7/app
import { mkdirSync, writeFileSync } from 'node:fs';
import { withApp, goState, waitFor } from './app.mjs';

/** Page screenshot with a long timeout (the GPU may be shared with other work). */
async function shot(page, path) { await page.screenshot({ path, timeout: 180000 }); console.log('shot', path); }

const OUT = process.argv[2] ?? 'qa/shots/m7/app';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = { steps: [] };

await withApp('', async (page, errors) => {
  await goState(page, 'sandbox');
  // Hold the dish still while the tube is found and aimed at (screenshots can be slow on a shared GPU).
  await page.evaluate(() => window.__APP__.hudApi.setSpeed('pause'));
  await shot(page, `${OUT}/00-sandbox.png`);
  const target = await page.evaluate(async () => {
    const l = window.__APP__.getLook();
    const p = await l.microscope.findTube();
    return p ? { ...p, screen: window.__APP__.hudApi.dishToScreen(p.x, p.y) } : null;
  });
  log.target = target;
  if (!target?.screen) throw new Error('no tube found');
  console.log('target', JSON.stringify(target));
  await page.keyboard.press('3');
  await sleep(400);
  console.log('armed');
  log.steps.push({ armed: await page.evaluate(() => window.__APP__.hudApi.state.micro.value) });
  // Off-tube click: a corner of the dish far from the culture, or off the dish.
  await page.mouse.click(40, 700);
  await sleep(300);
  log.steps.push({ offTubeToast: await page.evaluate(() => window.__APP__.hudApi.state.toast.value) });
  await page.mouse.move(target.screen.x, target.screen.y);
  await sleep(1200);
  await page.mouse.move(target.screen.x + 1, target.screen.y);
  await sleep(200);
  log.steps.push({ reticleOnTube: await page.evaluate(() => document.querySelector('.bl-scope')?.classList.contains('is-tube') ?? false) });
  await shot(page, `${OUT}/01-armed.png`);
  await page.mouse.click(target.screen.x, target.screen.y);
  await sleep(220);
  await shot(page, `${OUT}/02-diving.png`);
  await sleep(380);
  await shot(page, `${OUT}/03-iris.png`);
  await waitFor(page, () => window.__APP__.hudApi.state.micro.value === 'on', 120000);
  await page.evaluate(() => window.__APP__.hudApi.setSpeed('10x'));
  await sleep(1500);
  await shot(page, `${OUT}/04-on.png`);
  log.steps.push({ on: await page.evaluate(() => { const m = window.__APP__.getLook().microscope; return { state: m.state, tube: m.tube, velocity: m.velocity }; }) });
  await page.keyboard.press('Escape');
  await sleep(250);
  await shot(page, `${OUT}/05-leaving.png`);
  await waitFor(page, () => window.__APP__.hudApi.state.micro.value === 'off', 120000);
  await sleep(900);
  await shot(page, `${OUT}/06-back.png`);
  log.steps.push({ back: await page.evaluate(() => ({ micro: window.__APP__.hudApi.state.micro.value, mode: window.__APP__.mode.value, view: window.__APP__.hudApi.state.view.value })) });
  log.consoleErrors = errors.filter((e) => !e.includes('404'));
}, { width: Number(process.env.W ?? 1920), height: Number(process.env.H ?? 1080) });

writeFileSync(`${OUT}/run.json`, JSON.stringify(log, null, 2));
console.log(JSON.stringify(log, null, 2));
