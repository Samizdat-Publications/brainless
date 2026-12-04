// `npm run qa:recorder`: records time-lapses through the real UI and validates the files (PLAN M7 task 5).
//   main menu > Sandbox > Time-lapse > MP4, 10 s, 12 h > Record > save the download; then GIF the same way.
//   Validation: ffprobe (codec h264, yuv420p, 30 fps, frame count, duration), the moov box ahead of mdat
//   (fast start), a full decode with no errors (ffmpeg -v error), the GIF's frame count and duration,
//   three frames per file extracted as JPGs and checked not blank and not identical (the dish grows),
//   and Windows playback through Media Foundation (tools/qa/winplay.ps1: open, thumbnails, full re-render).
//   Headed Chrome by default (BRAINLESS_HEADED=0 runs headless). Options: --w 1920 --h 1080 --out qa/shots/m7
//   --seconds 10 --hours 12 --skip-gif, --maplab (also grows Ohio in Map Lab to hour 21.5 and records 6 h
//   through the day-one judgement, checking the score is still taken at exactly hour 26).
// Writes qa/results/recorder.json and copies two frames to docs/evidence/m7. Exit 1 on any failure.
import { createServer } from 'vite';
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

process.env.BRAINLESS_HEADED ??= '1';
const { launchChrome, openPage, assertAdapter } = await import('./browser.mjs');

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const W = Number(arg('--w', 1920)); const H = Number(arg('--h', 1080));
const OUT = arg('--out', 'qa/shots/m7');
const SECONDS = Number(arg('--seconds', 10)); const HOURS = Number(arg('--hours', 12));
const EVIDENCE = 'docs/evidence/m7';
mkdirSync(OUT, { recursive: true }); mkdirSync(EVIDENCE, { recursive: true }); mkdirSync('qa/results', { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[recorder ${new Date().toISOString().slice(11, 19)}]`, ...a);
async function waitFor(page, pred, a, timeout, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(pred, a);
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}`);
    await sleep(300);
  }
}

const out = { date: new Date().toISOString(), size: [W, H], seconds: SECONDS, hours: HOURS, files: {}, checks: [], ok: false };
const check = (name, pass, info = {}) => { out.checks.push({ name, pass: !!pass, ...info }); log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(info)); };

// ---------- file checks ----------
function ffprobe(file, extra = []) {
  const j = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', ...extra, '-show_entries',
    'stream=codec_name,profile,level,pix_fmt,width,height,r_frame_rate,avg_frame_rate,nb_frames,nb_read_frames,duration:format=duration,format_name',
    '-of', 'json', file], { encoding: 'utf8' });
  const p = JSON.parse(j);
  return { ...p.streams[0], format: p.format };
}
/** Top-level MP4 boxes in file order. */
function boxes(file) {
  const b = readFileSync(file); const list = [];
  for (let o = 0; o + 8 <= b.length;) {
    let size = b.readUInt32BE(o); const type = b.toString('latin1', o + 4, o + 8);
    if (size === 1) size = Number(b.readBigUInt64BE(o + 8)); else if (size === 0) size = b.length - o;
    list.push(type); if (size < 8) break; o += size;
  }
  return list;
}
function decodeErrors(file) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { encoding: 'utf8' });
  return (r.stderr || '').trim();
}
/** One frame at t seconds as a JPG and as 320-wide grey bytes. */
function frameAt(file, t, jpg) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', '-q:v', '3', jpg]);
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=320:-2,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
  let s = 0; let s2 = 0;
  for (const v of raw) { s += v; s2 += v * v; }
  const mean = s / raw.length;
  return { raw, mean, std: Math.sqrt(Math.max(0, s2 / raw.length - mean * mean)) };
}
function meanAbsDiff(a, b) { let d = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) d += Math.abs(a[i] - b[i]); return d / n; }

function checkFrames(file, tag) {
  const ts = [1.0, SECONDS / 2, SECONDS - 0.6];
  const fr = ts.map((t, i) => ({ t, jpg: `${OUT}/${tag}-frame${i + 1}.jpg`, ...frameAt(file, t, `${OUT}/${tag}-frame${i + 1}.jpg`) }));
  const stats = fr.map((f) => ({ t: f.t, jpg: f.jpg, mean: +f.mean.toFixed(1), std: +f.std.toFixed(1) }));
  const d12 = meanAbsDiff(fr[0].raw, fr[1].raw); const d23 = meanAbsDiff(fr[1].raw, fr[2].raw); const d13 = meanAbsDiff(fr[0].raw, fr[2].raw);
  check(`${tag}: frames not blank`, fr.every((f) => f.std > 4 && f.mean > 8), { stats });
  check(`${tag}: frames differ (the dish grows)`, d12 > 0.5 && d23 > 0.5 && d13 > 1, { d12: +d12.toFixed(2), d23: +d23.toFixed(2), d13: +d13.toFixed(2) });
  return fr;
}

function validateMp4(file) {
  const p = ffprobe(file, ['-count_frames']);
  const want = Math.round(SECONDS * 30);
  out.files.mp4 = { path: file, bytes: statSync(file).size, ffprobe: p };
  check('mp4: codec h264', p.codec_name === 'h264', { codec: p.codec_name, profile: p.profile, level: p.level });
  check('mp4: pix_fmt yuv420p', p.pix_fmt === 'yuv420p', { pix_fmt: p.pix_fmt });
  check('mp4: even size', p.width % 2 === 0 && p.height % 2 === 0, { width: p.width, height: p.height });
  check('mp4: 30 fps', p.r_frame_rate === '30/1' && p.avg_frame_rate === '30/1', { r: p.r_frame_rate, avg: p.avg_frame_rate });
  check('mp4: frame count', Number(p.nb_frames) === want && Number(p.nb_read_frames) === want, { nb_frames: p.nb_frames, nb_read_frames: p.nb_read_frames, want });
  check('mp4: duration', Math.abs(Number(p.format.duration) - SECONDS) < 0.05 && Math.abs(Number(p.duration) - SECONDS) < 0.05, { stream: p.duration, format: p.format.duration });
  const bx = boxes(file);
  check('mp4: moov before mdat (fast start)', bx.indexOf('moov') >= 0 && bx.indexOf('moov') < bx.indexOf('mdat'), { boxes: bx });
  const err = decodeErrors(file);
  check('mp4: full decode without errors', err === '', { stderr: err.slice(0, 400) });
  return checkFrames(file, 'mp4');
}

function validateGif(file) {
  const p = ffprobe(file, ['-count_frames']);
  const want = Math.round(SECONDS * 15);
  out.files.gif = { path: file, bytes: statSync(file).size, ffprobe: p };
  check('gif: format', p.codec_name === 'gif', { codec: p.codec_name, width: p.width, height: p.height });
  check('gif: frame count', Number(p.nb_read_frames) === want, { nb_read_frames: p.nb_read_frames, want });
  check('gif: duration', Math.abs(Number(p.format.duration) - SECONDS) < 0.11, { duration: p.format.duration });
  check('gif: about 640 px wide', p.width <= 640 && p.width >= 600, { width: p.width });
  const err = decodeErrors(file);
  check('gif: full decode without errors', err === '', { stderr: err.slice(0, 400) });
  return checkFrames(file, 'gif');
}

function windowsPlayback(file) {
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('tools/qa/winplay.ps1'), '-Path', resolve(file), '-OutDir', resolve(OUT, 'win')], { encoding: 'utf8', timeout: 300000 });
  const line = (r.stdout || '').trim().split(/\r?\n/).filter((l) => l.startsWith('{')).pop();
  let j; try { j = JSON.parse(line); } catch { j = { ok: false, error: r.stderr || r.stdout }; }
  out.windows = j;
  check('windows: Media Foundation opens, decodes thumbnails and re-renders every frame', j.ok && Math.abs(j.mfDurationS - SECONDS) < 0.1,
    { shellDurationS: j.shellDurationS, size: [j.shellWidth, j.shellHeight], mfDurationS: j.mfDurationS, rerender: j.rerender?.result, error: j.error });
}

// ---------- the real UI ----------
async function recordVia(page, format, slug = 'sandbox', hours = HOURS) {
  if (await page.getByRole('button', { name: 'Time-lapse', exact: true }).count()) await page.getByRole('button', { name: 'Time-lapse', exact: true }).click();
  const card = page.locator('.bl-tl-card');
  await card.waitFor();
  const fmt = card.getByRole('button', { name: format.toUpperCase(), exact: true });
  if (await fmt.isDisabled()) throw new Error(`${format} is disabled in the time-lapse card (no WebCodecs H.264?)`);
  await fmt.click();
  await card.getByRole('button', { name: `${SECONDS} s`, exact: true }).click();
  await card.getByRole('button', { name: `${hours} h`, exact: true }).click();
  const h0 = await page.evaluate(() => window.__APP__.getLook().sim.simSeconds / 3600);
  const t0 = Date.now();
  let progressShot = false;
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 900000 }),
    (async () => {
      await card.getByRole('button', { name: 'Record time-lapse', exact: true }).click();
      // A shot of the progress card mid-recording.
      // Logs the recorder state every 15 s, so a slow or stuck run leaves a trace.
      const ticker = globalThis.setInterval(() => { void page.evaluate(() => { const v = window.__TIMELAPSE__.timelapse.value; const l = window.__APP__.getLook(); return { ...v, url: undefined, step: l.sim.stepIndex, inflight: l.stepsInFlight() }; }).then((v) => log('state', JSON.stringify(v))).catch(() => {}); }, 15000);
      let seen;
      try {
        seen = await waitFor(page, () => { const v = window.__TIMELAPSE__.timelapse.value; return v.phase === 'error' ? v : v.phase === 'capture' && v.frac > 0.3 ? v : null; }, null, 600000, 'recording progress');
      } finally { globalThis.clearInterval(ticker); }
      if (seen.phase === 'error') throw new Error(`time-lapse error: ${seen.message}`);
      if (!progressShot) { progressShot = true; await page.screenshot({ path: `${OUT}/timelapse-progress-${slug}-${format}.png` }); }
    })(),
  ]);
  const path = `${OUT}/${await dl.suggestedFilename()}`;
  await dl.saveAs(path);
  const h1 = await page.evaluate(() => window.__APP__.getLook().sim.simSeconds / 3600);
  const st = await page.evaluate(() => window.__TIMELAPSE__.timelapse.value);
  check(`${slug} ${format}: download from the UI`, st.phase === 'done' && path.endsWith(`brainless-${slug}-timelapse.${format}`), { path, realSeconds: Math.round((Date.now() - t0) / 1000), simHours: +(h1 - h0).toFixed(2), state: st.phase });
  check(`${slug} ${format}: covered the chosen sim hours`, Math.abs(st.endHour - st.startHour - hours) < 0.02, { from: +st.startHour.toFixed(3), to: +st.endHour.toFixed(3) });
  await page.screenshot({ path: `${OUT}/timelapse-done-${slug}-${format}.png` });
  return path;
}

const server = await createServer({ server: { port: 5233, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
let errors = []; let logs = [];
try {
  const o = await openPage(browser, `${base}/?w=${W}&h=${H}`, { width: W, height: H });
  const page = o.page; errors = o.errors; logs = o.logs;
  page.context().setDefaultTimeout(60000);
  await assertAdapter(page);
  await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'main menu');
  await page.locator('[data-layer="menu"]').getByText('Sandbox', { exact: true }).first().click();
  await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 300000, 'sandbox');
  out.mp4Supported = await page.evaluate(() => window.__TIMELAPSE__.canRecordMp4());
  log('mp4 supported:', out.mp4Supported);
  await sleep(1500);
  const ONLY = arg('--only', '');
  if (ONLY !== 'gif') {
    const mp4 = await recordVia(page, 'mp4');
    const mp4Frames = validateMp4(mp4);
    windowsPlayback(mp4);
    copyFileSync(mp4Frames[1].jpg, `${EVIDENCE}/timelapse-sandbox-mid.jpg`);
  }
  if (!args.includes('--skip-gif') && ONLY !== 'mp4') {
    // A fresh dish for the GIF: an unattended Sandbox colony starves and retracts by about hour 12.
    if (ONLY !== 'gif') {
      await page.reload({ waitUntil: 'load' });
      await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'main menu');
      await page.locator('[data-layer="menu"]').getByText('Sandbox', { exact: true }).first().click();
      await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 300000, 'sandbox');
      await sleep(1500);
    }
    const gif = await recordVia(page, 'gif');
    validateGif(gif);
  }
  if (args.includes('--maplab')) {
    // Map Lab: grow Ohio to hour 22, then record 6 h through the day-one judgement at hour 26. The
    // time-lapse must stop on the judging step, so the day-one score is taken at exactly that hour.
    const d3 = JSON.parse(readFileSync('qa/scenarios/d3-tokyo.json', 'utf8'));
    const judgeHours = (d3.ticks * d3.params.secondsPerStep) / 3600;
    await page.reload({ waitUntil: 'load' });
    await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'main menu');
    await page.locator('[data-layer="menu"]').getByText('Map Lab', { exact: true }).first().click();
    await waitFor(page, () => window.__MAPLAB__?.ml.world.value && window.__MAPLAB__.ml.preview.value, null, 60000, 'world map');
    await page.evaluate(() => window.__MAPLAB__.choose('ohio'));
    await waitFor(page, () => window.__MAPLAB__.ml.preview.value?.id === 'ohio', null, 30000, 'ohio preview');
    await page.getByRole('button', { name: 'Grow it' }).click();
    await waitFor(page, () => window.__APP__.mode.value === 'mapgrow' && !window.__APP__.loading.value.visible, null, 300000, 'Map Lab dish');
    await page.evaluate(() => { window.__APP__.hud.speed.value = '1000x'; });
    await waitFor(page, () => window.__APP__.getLook().sim.simSeconds / 3600 >= 21.5, null, 900000, 'hour 21.5');
    await page.evaluate(() => { window.__APP__.hud.speed.value = '10x'; });
    const before = await page.evaluate(() => ({ h: window.__APP__.getLook().sim.simSeconds / 3600, final: window.__MAPLAB__.ml.final.value }));
    const ml = await recordVia(page, 'mp4', 'maplab', 6);
    const fin = await page.evaluate(() => window.__MAPLAB__.ml.final.value);
    check('maplab: the time-lapse crossed the judgement and the day-one score was taken at exactly its hour', !before.final && fin && Math.abs(fin.hours - judgeHours) < 1e-6,
      { startHour: +before.h.toFixed(3), judgeHours, finalHours: fin?.hours, road: fin?.road });
    const p = ffprobe(ml, ['-count_frames']);
    out.files.maplab = { path: ml, bytes: statSync(ml).size, ffprobe: p };
    check('maplab mp4: h264 yuv420p 30 fps, 300 frames', p.codec_name === 'h264' && p.pix_fmt === 'yuv420p' && p.r_frame_rate === '30/1' && Number(p.nb_read_frames) === 300, { pix_fmt: p.pix_fmt, nb: p.nb_read_frames });
    const fr = checkFrames(ml, 'maplab');
    copyFileSync(fr[2].jpg, `${EVIDENCE}/timelapse-maplab-end.jpg`);
  }
  check('no console errors', errors.length === 0, { errors: errors.slice(0, 10) });
  out.ok = out.checks.every((c) => c.pass);
} catch (e) {
  out.error = e instanceof Error ? e.stack : String(e);
  log('ERROR', out.error);
} finally {
  out.consoleErrors = errors; if (!out.ok) out.consoleTail = logs.slice(-40);
  writeFileSync('qa/results/recorder.json', JSON.stringify(out, null, 2));
  await browser.close();
  await server.close();
}
log(out.ok ? 'ALL PASS' : 'FAILED', `(${out.checks.filter((c) => c.pass).length}/${out.checks.length} checks)`);
process.exit(out.ok ? 0 : 1);
