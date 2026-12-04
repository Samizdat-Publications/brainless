// Automated playthrough of the Experiments campaign, levels 1 to 9 (PLAN M4 task 9, M5).
//   npm run qa:play                       all nine levels, one browser session, through the menus
//   npm run qa:play -- --only maze,tokyo  some of them (first-contact, maze, tokyo, highways, memory,
//                                         diet, ignore, anticipate, haste)
//   npm run qa:play -- --country italy    the Highways country to pick (default uk)
//   npm run qa:play -- --shots DIR        save the brief and results screens as PNGs
//   npm run qa:play -- --port 5241        the Vite server's port (default 5209)
//   npm run qa:play -- --choice memory=wall,haste=bright   pick a brief decision (docs/AGENCY.md) instead of the paper's
//   npm run qa:play -- --early-food       the maze: put the food in at hour 2.5 instead of waiting for the hold
// For each level it does what a player does: opens the notebook, picks the experiment, reads the
// brief (picks a country for Highways), begins, performs the setup (waters the sclerotium with the
// pipette, places the maze's two food blocks with the tweezers; levels 5 to 9: at each setup stop
// clicks the dish with the tool in hand, or starts the environment controller's pulses on its card),
// sets the clock to its top speed,
// waits for the results plate, and asserts a medal was awarded and the console stayed clean.
// Writes qa/results/playthrough.json. Exit code 1 on any failure.
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, openPage, assertAdapter } from './browser.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const ALL = ['first-contact', 'maze', 'tokyo', 'highways', 'memory', 'diet', 'ignore', 'anticipate', 'haste'];
const LABS = new Set(['memory', 'diet', 'ignore', 'anticipate', 'haste']);
const only = arg('--only', null)?.split(',') ?? ALL;
const country = arg('--country', 'uk');
const shotsDir = arg('--shots', null);
const choices = Object.fromEntries((arg('--choice', '') || '').split(',').filter(Boolean).map((kv) => kv.split('=')));
const earlyFood = args.includes('--early-food');
const W = Number(arg('--w', 1920)); const H = Number(arg('--h', 1080));
const TITLES = {
  'first-contact': 'First Contact', maze: 'The Maze', tokyo: 'Tokyo', highways: 'Highways',
  memory: 'Memory Without a Brain', diet: 'The Balanced Diet', ignore: 'Learning to Ignore', anticipate: 'It Saw That Coming', haste: 'Haste Makes Waste',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[play ${new Date().toISOString().slice(11, 19)}]`, ...a);

async function waitFor(page, pred, arg, timeout, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(pred, arg);
    if (v) return v;
    const err = await page.evaluate(() => window.__APP__?.loading?.value?.error ?? null);
    if (err) throw new Error(`app error while waiting for ${what}: ${err}`);
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}`);
    await sleep(250);
  }
}

const flow = (page) => page.evaluate(() => window.__LEVEL__?.flow() ?? null);

async function shot(page, name) {
  if (!shotsDir) return;
  mkdirSync(shotsDir, { recursive: true });
  await page.screenshot({ path: `${shotsDir}/${name}.png` });
  log('shot', `${shotsDir}/${name}.png`);
}

async function dragAcross(page, c, r = 40) {
  await page.mouse.move(c.x - r, c.y - r / 2);
  await page.mouse.down();
  for (let i = 0; i <= 12; i++) await page.mouse.move(c.x - r + (2 * r * i) / 12, c.y - r / 2 + (r * (i % 4)) / 4, { steps: 2 });
  await page.mouse.up();
}

async function playLevel(page, id) {
  const t0 = Date.now();
  // Notebook > Experiments > Set up.
  await page.evaluate(() => window.__APP__.goToMenu('experiments'));
  await sleep(700);
  const row = page.locator('.bl-exp li', { hasText: TITLES[id] }).first();
  await row.getByRole('button', { name: /Set up/ }).click();
  await waitFor(page, (want) => window.__LEVEL__?.flow().phase === 'brief' && window.__LEVEL__.flow().expId === want && !window.__APP__.loading.value.visible, id, 600000, `${id} brief`);
  await sleep(600);
  if (id === 'highways') {
    // Pick the country on the brief (a different one reloads the dish and reopens the brief).
    await page.locator(`.bl-country[data-country="${country}"]`).click();
    await sleep(500);
  }
  if (id === 'highways' && (await flow(page)).levelPhase !== 'setup') {
    await waitFor(page, (c) => window.__LEVEL__?.flow().phase === 'brief' && window.__LEVEL__.flow().country === c && !window.__APP__.loading.value.visible && window.__LEVEL__.flow().levelPhase === 'setup', country, 600000, 'country reload');
    await sleep(600);
  }
  if (choices[id]) { await page.locator(`.bl-choice [data-choice="${choices[id]}"]`).click(); await sleep(200); log(id, 'brief choice', choices[id]); }
  await shot(page, `${id}-brief`);
  await page.locator('.bl-begin').click();
  await waitFor(page, () => window.__LEVEL__?.flow().phase === 'run', null, 30000, 'run');
  await sleep(500);
  const top = page.locator('.bl-chip', { hasText: '1000x' }).first();

  if (id === 'first-contact') {
    // The clock waits while the sclerotium is dry: pipette across the crust.
    const s = await page.evaluate(() => window.__LEVEL__.sclerotium());
    if (!s) throw new Error('no sclerotium on the dish');
    const c = await page.evaluate(([x, y]) => window.__LEVEL__.screenOf(x, y), [s.x, s.y]);
    await page.keyboard.press('w').catch(() => {});
    const tool = await page.evaluate(() => window.__APP__.hud.tool.value);
    if (tool !== 'pipette') await page.keyboard.press('w');
    await dragAcross(page, c, 46);
    await waitFor(page, () => window.__LEVEL__.flow().watered, null, 20000, 'watered');
    log('watered the sclerotium at', JSON.stringify(c));
    await top.click();
  } else if (id === 'maze') {
    await top.click();
    if (earlyFood) {
      // Player agency (docs/AGENCY.md): the food goes in at hour 2.5, before the hold at hour 4.
      await waitFor(page, () => (window.__LEVEL__.flow().step ?? 0) >= 1250, null, 600000, 'maze hour 2.5');
      await page.evaluate(() => { window.__APP__.hud.tool.value = 'tweezers'; });
      const ex = await page.evaluate(() => window.__LEVEL__.exits().map((e) => window.__LEVEL__.screenOf(e.x, e.y)));
      for (const e of ex) { await page.mouse.click(e.x, e.y); await sleep(150); }
      const st = await page.evaluate(() => ({ step: window.__LEVEL__.flow().step, early: window.__LEVEL__.flow().earlyFood }));
      log('early food placed', JSON.stringify(st));
      if (!st.early) throw new Error('the early food placement did not take');
      await sleep(800);
      await shot(page, 'maze-food-early');
    }
    if (!earlyFood) {
    await waitFor(page, () => window.__LEVEL__.flow().waitingFood, null, 600000, 'maze full (food stage)');
    await shot(page, 'maze-food-stage');
    const exits = await page.evaluate(() => window.__LEVEL__.exits().map((e) => window.__LEVEL__.screenOf(e.x, e.y)));
    // Tweezers over the first exit: its drop zone brightens before the click snaps the block in.
    await page.mouse.move(exits[0].x + 20, exits[0].y + 10, { steps: 4 });
    await sleep(400);
    await shot(page, 'maze-food-hover');
    for (const e of exits) { await page.mouse.click(e.x, e.y); await sleep(300); }
    await waitFor(page, () => !window.__LEVEL__.flow().waitingFood, null, 10000, 'food blocks placed');
    log('placed the food blocks at', JSON.stringify(exits));
    // The blocks once they have settled on the agar (the drop animation runs about half a second).
    await sleep(800);
    await shot(page, 'maze-food-placed');
    }
    const speed = await page.evaluate(() => window.__APP__.hud.speed.value);
    if (speed !== '1000x') await top.click();
  } else if (LABS.has(id)) {
    // Lab levels: run at top speed; at each setup stop use the tool the clock waits for.
    await top.click();
    for (;;) {
      const f = await waitFor(page, () => { const s = window.__LEVEL__.flow(); return s.phase === 'results' || s.waitingTool ? s : null; }, null, 1500000, `${id} setup stop or results`);
      if (f.phase === 'results') break;
      const tool = f.waitingTool;
      await sleep(400);
      await shot(page, `${id}-stop-${tool}`);
      if (tool === 'env') {
        await page.getByRole('button', { name: 'Start the pulses' }).click();
      } else {
        const c = await page.evaluate(() => window.__LEVEL__.screenOf(0.5, 0.5));
        if (!c) throw new Error('dish centre is off screen');
        const held = await page.evaluate(() => window.__APP__.hud.tool.value);
        if (held !== tool) throw new Error(`the stop selected ${held}, expected ${tool}`);
        await page.mouse.click(c.x, c.y);
      }
      await waitFor(page, (t) => window.__LEVEL__.flow().waitingTool !== t || window.__LEVEL__.flow().phase === 'results', tool, 15000, `${id} ${tool} stop released`);
      log(`${id}: used ${tool} at step ${f.step}`);
      await sleep(300);
      const speed = await page.evaluate(() => window.__APP__.hud.speed.value);
      if (speed !== '1000x' && (await flow(page)).phase !== 'results') await top.click();
    }
  } else {
    await top.click();
  }

  const res = await waitFor(page, () => (window.__LEVEL__?.flow().phase === 'results' ? window.__LEVEL__.flow() : null), null, 1500000, `${id} results`);
  await sleep(1200);
  await shot(page, `${id}-results`);
  const plate = await page.locator('.bl-plate').count();
  // The PI's reaction: a tape card that plays on its own when the recording exists, else the transcript.
  const deck = page.locator('.bl-res-memo .bl-deck-btn');
  const tape = (await deck.count()) ? await deck.first().getAttribute('aria-label') : 'transcript only';
  const secs = Math.round((Date.now() - t0) / 1000);
  log(`${id}: medal ${res.medal ?? 'none'}, pass ${res.pass}, ${secs} s, metrics ${JSON.stringify(res.metrics)}`);
  log(`${id}: reaction tape: ${tape}`);
  return { id, medal: res.medal, pass: res.pass, metrics: res.metrics, seconds: secs, plate: plate > 0, tape, country: id === 'highways' ? res.country : undefined };
}

// --port: parallel builders each run their own QA server, so pick a free one (default 5209).
const server = await createServer({ server: { port: Number(arg('--port', 5209)), strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
const out = { date: new Date().toISOString(), size: [W, H], country, levels: [], consoleErrors: [], ok: false };
let failed = false;
try {
  const { page, errors, logs } = await openPage(browser, `${base}/?w=${W}&h=${H}`, { width: W, height: H });
  await assertAdapter(page);
  // A clean slate: no saved progress from earlier runs.
  await page.evaluate(() => { try { window.localStorage.removeItem('brainless.progress.v1'); } catch { /* ignore */ } });
  await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'main menu');
  for (const id of only) {
    const before = errors.length;
    const logsBefore = logs.length;
    try {
      const r = await playLevel(page, id);
      r.consoleErrors = errors.slice(before);
      r.detail = logs.filter((l) => l.includes('[level]')).slice(-1)[0] ?? null;
      r.warnings = logs.slice(logsBefore).filter((l) => l.startsWith('warning')).slice(0, 10);
      if (r.warnings.length) log(`${id} warnings: ${r.warnings.join(' | ')}`);
      r.ok = !!r.medal && r.plate && r.consoleErrors.length === 0;
      if (!r.ok) failed = true;
      out.levels.push(r);
      log(`${id}: ${r.ok ? 'PASS' : 'FAIL'}${r.consoleErrors.length ? ` console errors: ${r.consoleErrors.slice(0, 3).join(' | ')}` : ''}${r.detail ? ` (${r.detail})` : ''}`);
    } catch (e) {
      failed = true;
      out.levels.push({ id, ok: false, error: e instanceof Error ? e.message : String(e), consoleErrors: errors.slice(before) });
      log(`${id}: FAIL ${e instanceof Error ? e.message : e}`);
      await shot(page, `${id}-failure`).catch(() => {});
    }
  }
  out.consoleErrors = errors;
  const saved = await page.evaluate(() => { try { return JSON.parse(window.localStorage.getItem('brainless.progress.v1') ?? 'null'); } catch { return null; } });
  out.progress = saved;
} finally {
  await browser.close();
  await server.close();
}
out.ok = !failed;
mkdirSync('qa/results', { recursive: true });
writeFileSync('qa/results/playthrough.json', JSON.stringify(out, null, 2));
log(`playthrough ${out.ok ? 'PASSED' : 'FAILED'}: ${out.levels.map((l) => `${l.id} ${l.ok ? (l.medal ?? '?') : 'FAIL'}`).join(', ')}`);
process.exit(out.ok ? 0 : 1);
