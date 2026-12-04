// qa:catchup (PLAN M7 tasks 3 and 4): The Blob's offline catch-up and the "while you were away" time-lapse,
// in the real app (Chrome on the NVIDIA adapter, High tier, 2560 x 1440).
//
//   node tools/qa/catchup.mjs              7 sim days away (--runs N timing runs, default 3), S12 shots, then
//                                          30 real days away: dormant, revived by water
//   node tools/qa/catchup.mjs --export     also writes the time-lapse as MP4 through the recorder
//   node tools/qa/catchup.mjs --low        on the Intel iGPU (graceful scaling check, no gate)
//
// Each timing run imports the same Blob (named, fed, grown 4 sim hours), leaves the mode, moves the stored
// last-seen time back 28 real hours (7 sim days at 1 real hour = 6 sim hours), reopens The Blob with a real
// click and times the catch-up. Other builders may share the GPU, so the best and the median are reported.
import { createServer } from 'vite';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, launchChromeLowPower, openPage, assertAdapter } from './browser.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const LOW = args.includes('--low');
/** --awake: a well-fed Blob that stays awake the whole week away (the 60 s gate for a dish that never sleeps). */
const AWAKE = args.includes('--awake');
const RUNS = Number(arg('--runs', LOW ? 1 : 3));
const W = 2560; const H = 1440;
const SHOTS = resolve('qa/shots/m7'); const EVIDENCE = resolve('docs/evidence/m7');
mkdirSync(SHOTS, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true });
const DAY_MS = 24 * 3600_000;
/** Where S12 holds the time-lapse: early, while the Blob is still foraging (dormant stretches play fast). */
const HOLD_U = Number(arg('--hold', 0.14));
const failures = [];
const log = (...a) => console.log(...a);
const check = (ok, what) => { log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) failures.push(what); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, path, opts = {}) {
  for (let i = 0; i < 2; i++) {
    try { await page.screenshot({ path, timeout: 90000, ...opts }); return; } catch (e) { log(`screenshot ${path} retry: ${e.message.split('\n')[0]}`); }
  }
}
async function toMenu(page) {
  await page.waitForFunction(() => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, { timeout: 600000 });
}
async function useTool(page, key, p, drag = null) {
  await page.keyboard.press(key);
  const s = await page.evaluate(([x, y]) => window.__APP__.hudApi.dishToScreen(x, y), [p.x, p.y]);
  if (!s) return false;
  if (drag) {
    const e = await page.evaluate(([x, y]) => window.__APP__.hudApi.dishToScreen(x, y), [drag.x, drag.y]);
    await page.mouse.move(s.x, s.y); await page.mouse.down(); await page.mouse.move(e.x, e.y, { steps: 8 }); await page.mouse.up();
  } else await page.mouse.click(s.x, s.y);
  await page.keyboard.press('Escape');
  return true;
}
const clampDish = (p) => { const dx = p.x - 0.5, dy = p.y - 0.5; const r = Math.hypot(dx, dy); const k = r > 0.36 ? 0.36 / r : 1; return { x: 0.5 + dx * k, y: 0.5 + dy * k }; };

/** The live dish: clock, agents, food, status, thickness coverage, main colony centroid. */
async function readDish(page) {
  return page.evaluate(async () => {
    const l = window.__APP__.getLook(); const B = window.__BLOB__;
    const th = await l.sim.readThickness(8, true);
    let cov = 0; for (const v of th.grid) if (v > 0.15) cov++;
    const main = [...l.sim.tracker.colonies].sort((a, b) => b.alive - a.alive)[0];
    const lw = l.sim.size / 8;
    return {
      sim: l.sim.simSeconds, alive: l.sim.aliveTotal, cap: l.sim.agents.capacity, status: B.bl.status.value, phase: B.bl.phase.value,
      food: l.sim.food.map((f) => (f.P + f.C) / (f.P0 + f.C0)), foodUnits: l.sim.food.reduce((a, f) => a + f.P + f.C, 0),
      coverage: cov / th.grid.length, colonies: l.sim.tracker.colonies.filter((c) => c.alive > 0).length,
      states: l.sim.tracker.colonies.filter((c) => c.alive > 0).map((c) => c.state),
      centroid: main ? { x: main.cx / lw, y: main.cy / lw } : { x: 0.5, y: 0.5 },
      events: B.bl.record.value?.events.map((e) => ({ kind: e.kind, t: e.simSeconds, note: e.note ?? null })) ?? [],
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

/** Leaves the mode, waits for its last snapshot, moves the stored last-seen back by ms, reopens with a click. */
async function away(page, ms) {
  const saves = await page.evaluate(() => window.__BLOB__.bl.saves.value);
  await page.evaluate(() => window.__BLOB__.leaveBlob());
  await toMenu(page);
  await page.waitForFunction((n) => window.__BLOB__.bl.saves.value > n, saves, { timeout: 60000 }).catch(() => log('no snapshot on leave (already saved)'));
  await sleep(300);
  const ls = await page.evaluate((m) => window.__BLOB__.shiftLastSeen(m), ms);
  if (ls === null) throw new Error('no stored Blob to shift');
  const t0 = Date.now();
  await page.getByRole('button', { name: /The Blob/ }).click();
  await page.waitForFunction(() => ['away', 'live'].includes(window.__BLOB__.bl.phase.value) && !window.__APP__.loading.value.visible, null, { timeout: 300000 });
  return t0;
}

async function main(base) {
  const browser = LOW ? await launchChromeLowPower() : await launchChrome();
  const { page, errors } = await openPage(browser, `${base}/?w=${W}&h=${H}`, { width: W, height: H });
  page.setDefaultTimeout(600000);
  const adapter = await assertAdapter(page, { requireNvidia: !LOW });
  try {
    await toMenu(page);
    // ---- a Blob with a little history ----
    await page.getByRole('button', { name: /The Blob/ }).click();
    await page.waitForFunction(() => window.__BLOB__?.bl.phase.value === 'naming', null, { timeout: 300000 });
    await page.locator('.bl-blob-field input').fill('Gerald');
    await page.getByRole('button', { name: /Name it/ }).click();
    await page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live', null, { timeout: 120000 });
    await page.evaluate(() => { window.__APP__.hud.speed.value = '100x'; });
    await page.waitForFunction(() => window.__APP__.getLook().sim.simSeconds >= 3600, null, { timeout: 600000, polling: 500 });
    let d = await readDish(page);
    await useTool(page, 'q', clampDish({ x: d.centroid.x + 0.07, y: d.centroid.y + 0.03 }));
    await useTool(page, 'q', clampDish({ x: d.centroid.x - 0.06, y: d.centroid.y + 0.06 }));
    await page.waitForFunction(() => window.__APP__.getLook().sim.simSeconds >= 4 * 3600, null, { timeout: 600000, polling: 500 });
    await page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; });
    await sleep(500);
    const base0 = await readDish(page);
    log(`Blob before: ${(base0.sim / 3600).toFixed(2)} h, ${base0.alive} agents, food ${base0.foodUnits.toFixed(1)} units (${base0.food.map((f) => f.toFixed(2)).join(' ')}), status ${base0.status}`);
    if (AWAKE) {
      // A well-fed Blob (M8 T1): oat heaps around it (each 20 oats' worth), enough to keep it eating, so it
      // never meets the dormancy condition (6 sim hours without a bite on dry agar) and every sim second of
      // the week away is stepped, none slept.
      const heaps = await page.evaluate(([cx, cy]) => {
        const l = window.__APP__.getLook(); const out = [];
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + 0.3; const r = 0.13 + 0.07 * (k % 2);
          let x = cx + Math.cos(a) * r; let y = cy + Math.sin(a) * r;
          const dx = x - 0.5, dy = y - 0.5, d = Math.hypot(dx, dy); if (d > 0.38) { x = 0.5 + dx * 0.38 / d; y = 0.5 + dy * 0.38 / d; }
          l.sim.addFood(x, y, 0.016, 1200, 600); out.push([x, y]);
        }
        l.syncFood?.();
        return out;
      }, [base0.centroid.x, base0.centroid.y]);
      log(`awake case: ${heaps.length} oat heaps of 1800 units each`);
    }
    // keep the bytes so every timing run starts from the same Blob
    await page.evaluate(async () => { window.__QA_SNAP__ = await window.__BLOB__.saveNow('manual'); });

    if (args.includes('--diag')) {
      // Parameter variants of the coarse dish: how many agents stay on the oats after the transfer (sum over oats).
      for (const over of JSON.parse(arg('--diag', '[{}]'))) {
        await page.evaluate(async () => { await window.__BLOB__.importBytes(window.__QA_SNAP__); window.__APP__.hud.speed.value = 'pause'; });
        await page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live' && !window.__BLOB__.bl.busy.value, null, { timeout: 300000 });
        await sleep(300);
        const r = await page.evaluate(([o]) => window.__BLOB__.catchUpProbe(0, 0, o), [over]);
        const full = r.full.reduce((a, b) => a + b, 0);
        log(`${JSON.stringify(over)}: full ${full} (/4 = ${(full / 4).toFixed(0)}), coarse0 ${r.coarse0.reduce((a, b) => a + b, 0)}, on food per 100 steps ${r.coarse.map((c) => c.on).join(' ')}, bites ${r.coarse.map((c) => c.bites).join(' ')}${r.fullRun ? `, full run on ${r.fullRun.map((c) => c.on.reduce((a, b) => a + b, 0)).join(' ')} bites ${r.fullRun.map((c) => c.bites.reduce((a, b) => a + b, 0)).join(' ')}` : ''}`);
      }
      return;
    }

    if (args.includes('--fidelity')) {
      // The same absence on the full dish (the reference) and on the coarse dishes, from the same Blob.
      const hours = Number(arg('--hours', 24));
      const out = {};
      const ks = String(arg('--ks', '1,2,4')).split(',').map(Number);
      if (args.includes('--flow')) await page.evaluate((e) => window.__BLOB__.setFlowExp(e), Number(arg('--flow', 2)));
      for (const [ri, k] of ks.entries()) {
        await page.evaluate(async () => { await window.__BLOB__.importBytes(window.__QA_SNAP__); window.__APP__.hud.speed.value = 'pause'; });
        await page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live' && !window.__BLOB__.bl.busy.value, null, { timeout: 300000 });
        await sleep(500);
        const r = await page.evaluate(([ms, kk]) => window.__BLOB__.catchUpProbe(ms, kk), [(hours / 6) * 3600_000, k]);
        if (k === 0) { log(JSON.stringify(r)); continue; }
        out[`${k}${ks.indexOf(k) === ri ? '' : `#${ri}`}`] = r;
        log(`  trace (h, agents, budget, food): ${r.trace.filter((_, i) => i % 2 === 0).map((t) => `${t[0].toFixed(1)}:${Math.round(t[1])}/${Math.round(t[2])}/${t[3].toFixed(0)}`).join(' ')}`);
        log(`k ${k}: ${(r.wallMs / 1000).toFixed(1)} s, status ${r.after}, ${r.alive} agents, eaten ${r.eaten.toFixed(1)}, coverage ${(r.coverage * 100).toFixed(2)}%, food ${r.food.map((f) => f.toFixed(2)).join(' ')}, events ${r.notes.map((n) => `${n.kind}@${n.h.toFixed(1)}h`).join(' ')}`);
      }
      for (const k of ks.filter((x) => x > 1 && out[x] && out[1])) log(`k ${k} vs full: thickness correlation ${corr(out[1].grid, out[k].grid).toFixed(3)}, eaten ${out[k].eaten.toFixed(1)} vs ${out[1].eaten.toFixed(1)}, agents ${out[k].alive} vs ${out[1].alive}`);
      writeFileSync(resolve(`qa/results/catchup-fidelity-${hours}h.json`), JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { ...v, grid: undefined }])), null, 2));
      return;
    }

    // ---- 7 sim days away, timed ----
    const walls = []; let last = null;
    for (let run = 0; run < RUNS; run++) {
      if (run > 0) {
        await page.evaluate(async () => { await window.__BLOB__.importBytes(window.__QA_SNAP__); window.__APP__.hud.speed.value = 'pause'; });
        await page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live' && !window.__BLOB__.bl.busy.value, null, { timeout: 300000 });
      }
      const t0 = await away(page, 28 * 3600_000);
      await page.waitForFunction(() => !!window.__BLOB__.bl.away.value && (window.__BLOB__.bl.timelapse.value || window.__BLOB__.bl.phase.value === 'live'), null, { timeout: 600000, polling: 100 });
      const outer = (Date.now() - t0) / 1000;
      const res = await page.evaluate(() => { const r = window.__BLOB__.bl.away.value; return { simAway: r.simAway, simulated: r.simulated, wallMs: r.wallMs, runMs: r.runMs, k: r.k, mode: r.mode, truncated: r.truncated, slept: r.slept, simStart: r.simStart, simEnd: r.simEnd, eaten: r.eaten, before: r.before, after: r.after, notes: r.notes, frames: r.keyframes?.frames.length ?? 0, kfFood: r.keyframes ? Array.from(r.keyframes.frames.at(-1).food) : null }; });
      walls.push(res.wallMs / 1000);
      const stepped = res.simulated - res.slept;
      const awakeWeek = (7 * 86400) / Math.max(1, stepped / Math.max(1, res.runMs)) / 1000;
      log(`run ${run + 1}: ${(res.simulated / 86400).toFixed(2)} sim days in ${(res.wallMs / 1000).toFixed(1)} s (stepped ${(stepped / 86400).toFixed(2)} d in ${(res.runMs / 1000).toFixed(1)} s, asleep ${(res.slept / 86400).toFixed(2)} d moved on unstepped; a week stepped at this pace ${awakeWeek.toFixed(0)} s; click to time-lapse ${outer.toFixed(1)} s), k ${res.k}, ${res.frames} keyframes, ${res.truncated ? 'TRUNCATED' : 'complete'}`);
      last = res;
      if (run < RUNS - 1) {
        await page.evaluate(() => window.__BLOB__.skipTimelapse());
        await page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live', null, { timeout: 60000 });
      }
    }
    const sorted = [...walls].sort((a, b) => a - b);
    const best = sorted[0]; const median = sorted[Math.floor(sorted.length / 2)];
    log(`7-day catch-up wall time: best ${best.toFixed(1)} s, median ${median.toFixed(1)} s over ${walls.length} runs (${walls.map((w) => w.toFixed(1)).join(', ')})`);
    if (!LOW) check(median <= 60, `7 sim days caught up in 60 s or less on High (median ${median.toFixed(1)} s, best ${best.toFixed(1)} s)`);
    check(last.simulated >= 6.95 * 86400, `simulated the whole absence (${(last.simulated / 86400).toFixed(2)} of ${(last.simAway / 86400).toFixed(2)} sim days)`);
    if (AWAKE) {
      log(`awake: status after ${last.after}, slept ${(last.slept / 86400).toFixed(2)} d, eaten ${last.eaten.toFixed(1)} units, notes ${last.notes.map((n) => `${n.kind}@${(n.simSeconds / 3600).toFixed(1)}h`).join(' ')}`);
      check(last.slept < 0.05 * 86400 && last.after !== 'dormant', `stayed awake the whole week (status ${last.after}, slept ${(last.slept / 86400).toFixed(2)} d)`);
      writeFileSync(resolve('qa/results/catchup-awake.json'), JSON.stringify({ adapter: `${adapter.vendor} ${adapter.description}`, walls, best, median, last }, null, 2));
      return;
    }

    // ---- S12: mid time-lapse ----
    // Hold where the Blob is still foraging: halfway to its first dormant note (or HOLD_U of the span).
    const dorm1 = last.notes.find((n) => n.kind === 'dormant');
    let holdU = HOLD_U;
    if (dorm1 && !args.includes('--hold')) {
      const target = base0.sim + 0.5 * (dorm1.simSeconds - base0.sim);
      let lo = 0; let hi = 1;
      for (let i = 0; i < 14; i++) {
        const mid = (lo + hi) / 2;
        const s = await page.evaluate((u) => { window.__BLOB__.holdTimelapse(u); return window.__BLOB__.bl.timelapse.value.simSeconds; }, mid);
        if (s < target) lo = mid; else hi = mid;
      }
      holdU = (lo + hi) / 2;
    }
    await page.evaluate((u) => window.__BLOB__.holdTimelapse(u), holdU);
    await sleep(1500);
    const tlView = await page.evaluate(() => window.__BLOB__.bl.timelapse.value);
    await shot(page, `${SHOTS}/S12-while-you-were-away.png`);
    await shot(page, `${EVIDENCE}/S12-while-you-were-away.jpg`, { type: 'jpeg', quality: 88 });
    log(`S12 at u ${tlView.u.toFixed(2)}, sim ${(tlView.simSeconds / 86400).toFixed(2)} d`);
    check(!!tlView && Math.abs(tlView.u - holdU) < 0.01, 'time-lapse holds mid-way for the S12 shot');
    const overlay = await page.evaluate(() => ({ day: document.querySelector('[data-tl-day]')?.textContent ?? '', name: document.querySelector('.bl-away-name')?.textContent ?? '', notes: document.querySelectorAll('.bl-away-note').length, buttons: [...document.querySelectorAll('.bl-away-actions button')].map((b) => b.textContent) }));
    check(/^Day \d+/.test(overlay.day) && overlay.name === 'Gerald', `overlay shows the name and day counter (${overlay.name}, ${overlay.day}, ${overlay.notes} notes)`);
    check(overlay.buttons.some((b) => /Skip/.test(b)) && overlay.buttons.some((b) => /Replay/.test(b)), `skip and replay buttons (${overlay.buttons.join(', ')})`);
    if (args.includes('--export')) {
      const dl = page.waitForEvent('download', { timeout: 600000 });
      const t0 = Date.now();
      const ex = await page.evaluate(() => window.__BLOB__.exportAwayVideo('mp4'));
      const file = `${SHOTS}/${ex?.name ?? 'export.mp4'}`;
      await (await dl).saveAs(file).catch((e) => log(`saveAs: ${e.message}`));
      log(`export: ${ex?.name} ${(ex?.bytes / 1048576).toFixed(2)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      check(!!ex && ex.name === 'brainless-gerald-while-you-were-away.mp4' && ex.bytes > 100000, `time-lapse exports as MP4 (${ex?.name})`);
      try { const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,nb_frames', '-of', 'csv=p=0', file]).toString().trim(); log(`ffprobe: ${out}`); check(/h264/.test(out), `ffprobe reads the MP4 (${out})`); } catch (e) { log(`ffprobe unavailable: ${e.message.split('\n')[0]}`); }
    }
    // ---- ease into the live dish ----
    await page.evaluate(() => window.__BLOB__.holdTimelapse(null));
    await page.waitForFunction(() => window.__BLOB__.bl.timelapse.value?.easing || window.__BLOB__.bl.phase.value === 'live', null, { timeout: 60000, polling: 50 });
    await page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live', null, { timeout: 60000, polling: 50 });
    await sleep(400);
    await shot(page, `${SHOTS}/S12-after-ease-live.png`);
    await shot(page, `${EVIDENCE}/S12-after-ease-live.jpg`, { type: 'jpeg', quality: 88 });
    const after = await readDish(page);
    log(`after: ${(after.sim / 3600).toFixed(1)} h, ${after.alive} agents, status ${after.status}, coverage ${(after.coverage * 100).toFixed(1)}%, food ${after.food.map((f) => f.toFixed(2)).join(' ')}, colony states ${after.states.join(',')}`);
    // (the import before each run lets the dish tick at 1x for a few sim minutes, so measure from the catch-up's own start)
    check(Math.abs(last.simEnd - last.simStart - last.simulated) < 1 && after.sim - last.simEnd >= 0 && after.sim - last.simEnd < 900, `the dish clock advanced by the simulated time (${(last.simulated / 86400).toFixed(2)} sim days, then paused through the time-lapse: ${((after.sim - last.simEnd) / 60).toFixed(0)} sim min since)`);
    const foodMatch = last.kfFood && after.food.every((f, i) => Math.abs(f - (last.kfFood[i] ?? f)) < 0.02);
    check(foodMatch, `food left matches the coarse run's last keyframe (${after.food.map((f) => f.toFixed(2)).join(' ')} vs ${last.kfFood?.map((f) => f.toFixed(2)).join(' ')})`);
    check(after.foodUnits <= base0.foodUnits + 1e-6 && last.eaten >= 0, `food only goes down (${base0.foodUnits.toFixed(1)} to ${after.foodUnits.toFixed(1)} units, eaten ${last.eaten.toFixed(1)})`);
    check(after.status === last.after && ['active', 'hungry', 'drying', 'dormant', 'reviving'].includes(after.status), `state consistent with the coarse run (${after.status}, coarse said ${last.after})`);
    check(after.alive > 500 && after.alive < after.cap, `agent count in range (${after.alive})`);
    check(after.coverage > 0.003, `a network is present (gel coverage ${(after.coverage * 100).toFixed(2)}% of the dish)`);
    const awayEvents = after.events.filter((e) => e.t > base0.sim - 1);
    log(`journal while away: ${awayEvents.map((e) => `${(e.t / 86400).toFixed(2)}d ${e.kind}${e.note ? ` (${e.note})` : ''}`).join('; ')}`);
    check(awayEvents.some((e) => e.kind === 'away') && awayEvents.every((e) => e.t <= after.sim + 1), `journal entries for the absence with sim times (${awayEvents.length})`);
    if (last.after === 'dormant') check(awayEvents.some((e) => e.kind === 'dormant'), 'went dormant, and the journal says when');

    // ---- 30 real days away: dormant, revives with water ----
    await page.evaluate(async () => { await window.__BLOB__.importBytes(window.__QA_SNAP__); window.__APP__.hud.speed.value = 'pause'; });
    await page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live' && !window.__BLOB__.bl.busy.value, null, { timeout: 300000 });
    await away(page, 30 * DAY_MS);
    await page.waitForFunction(() => !!window.__BLOB__.bl.away.value && (window.__BLOB__.bl.timelapse.value || window.__BLOB__.bl.phase.value === 'live'), null, { timeout: 600000, polling: 100 });
    const r30 = await page.evaluate(() => { const r = window.__BLOB__.bl.away.value; return { simulated: r.simulated, overCap: r.overCap, after: r.after, wallMs: r.wallMs }; });
    log(`30 days away: ${(r30.simulated / 86400).toFixed(2)} sim days simulated in ${(r30.wallMs / 1000).toFixed(1)} s, over cap ${r30.overCap}, status ${r30.after}`);
    await page.evaluate(() => window.__BLOB__.skipTimelapse());
    await page.waitForFunction(() => window.__BLOB__.bl.phase.value === 'live', null, { timeout: 60000 });
    await page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; });
    const dorm = await readDish(page);
    check(r30.overCap && dorm.status === 'dormant', `30 real days away: dormant (${dorm.status})`);
    check(dorm.events.some((e) => e.kind === 'dormant' && /dried out/.test(e.note ?? '')), 'journal: the agar dried out over the weeks away');
    await shot(page, `${SHOTS}/blob-30-days-dormant.png`);
    await shot(page, `${EVIDENCE}/blob-30-days-dormant.jpg`, { type: 'jpeg', quality: 88 });
    // water it: two strokes across the sclerotium
    const c = dorm.centroid;
    await useTool(page, 'w', clampDish({ x: c.x - 0.05, y: c.y }), clampDish({ x: c.x + 0.05, y: c.y }));
    await useTool(page, 'w', clampDish({ x: c.x, y: c.y - 0.05 }), clampDish({ x: c.x, y: c.y + 0.05 }));
    await page.evaluate(() => { window.__APP__.hud.speed.value = '100x'; });
    const t1 = dorm.sim;
    await page.waitForFunction((t) => { const B = window.__BLOB__; const s = window.__APP__.getLook().sim.simSeconds; return ['reviving', 'active', 'hungry'].includes(B.bl.status.value) || s > t + 4 * 3600; }, t1, { timeout: 600000, polling: 500 });
    await page.waitForFunction((t) => window.__APP__.getLook().sim.simSeconds > t + 1.5 * 3600, t1, { timeout: 600000, polling: 500 });
    await page.evaluate(() => { window.__APP__.hud.speed.value = 'pause'; });
    const woke = await readDish(page);
    check(['reviving', 'active', 'hungry'].includes(woke.status) && woke.events.some((e) => e.kind === 'revived' && e.t > t1), `water revives it (${woke.status}, ${woke.alive} agents)`);
    await shot(page, `${SHOTS}/blob-30-days-revived.png`);
    // audio stems streaming from the dev server can time out while the GPU is pegged: not a game error
    const real = errors.filter((e) => !/assets\/audio\/|ERR_CONNECTION_TIMED_OUT/.test(e));
    check(real.length === 0, `no console errors${real.length ? `: ${real.slice(0, 3).join(' | ')}` : ''}`);
    writeFileSync(resolve('qa/results/catchup.json'), JSON.stringify({ adapter: `${adapter.vendor} ${adapter.description}`, low: LOW, walls, best, median, last, r30, failures }, null, 2));
  } finally { await browser.close(); }
}

mkdirSync(resolve('qa/results'), { recursive: true });
const server = await createServer({ server: { port: Number(process.env.BRAINLESS_QA_PORT ?? 5251), strictPort: false, host: '127.0.0.1', hmr: false, watch: { ignored: ['**/qa/**', '**/docs/**'] } }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
try { await main(base); } finally { await server.close(); }
log(failures.length ? `\nqa:catchup FAILED (${failures.length}): ${failures.join('; ')}` : '\nqa:catchup PASSED');
for (const f of ['S12-while-you-were-away.jpg', 'S12-after-ease-live.jpg']) { try { log(`${f}: ${(statSync(`${EVIDENCE}/${f}`).size / 1024).toFixed(0)} KB`); } catch { /* not written */ } }
process.exit(failures.length ? 1 : 0);
