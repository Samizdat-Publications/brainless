// `npm run qa:film -- --round r00 --tours menu,level,sandbox,maplab`
// Records named gameplay tours through the REAL UI for the blind critic loop (docs/CRITIC_LOG.md).
//   - Headed installed Chrome at 1920x1080 CSS px (device scale 1), vsync on, a production build served
//     by vite preview (pass --dev to use the dev server instead).
//   - Video: CDP Page.startScreencast (jpeg q90, every frame acked), each frame written with its swap
//     timestamp, assembled by ffmpeg into H.264 yuv420p CFR 30 fps where every frame lasts until the
//     next one arrived, so stutter in the game is stutter in the video.
//   - Audio: the page's opt-in film tap (?film=1, src/audio/engine.ts) records the master bus with a
//     MediaRecorder from the moment the audio context first runs (the first click); the tool pulls it
//     out as base64 and muxes it at its true offset from the first video frame.
//   - Stills: 2560x1440 PNGs (Page.captureScreenshot at scale 4/3) at about three moments per tour.
//   - Contact sheets for the Claude critic: one frame per 4 s, 3x3 tiles with a timestamp each.
// Outputs: qa/video/<round>/<tour>.mp4, qa/video/<round>/stills/*.png, qa/video/<round>/film.json,
// qa/critic/<round>/claude/<tour>-sheet-NN.jpg. Options: --keep-frames, --sheets-only, --dev, --clean (2560x1440, no UI).
// Tours are plain async functions in TOURS below; a new one (blob) is one more entry.
process.env.BRAINLESS_HEADED ??= '1';
process.env.BRAINLESS_VSYNC ??= '1';
import { build, createServer } from 'vite';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Buffer } from 'node:buffer';
import { launchChrome, openPage, assertAdapter } from './browser.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const ROUND = arg('--round', null);
if (!ROUND || !/^[\w.-]+$/.test(ROUND)) { console.error('usage: npm run qa:film -- --round r00 [--tours menu,level,sandbox,maplab] [--dev] [--keep-frames] [--sheets-only]'); process.exit(1); }
// --clean: a chrome-free film for the showcase (samizdat-site docs/SHOWCASE-MEDIA.md): the page is 2560x1440 and
// every element but the WebGL canvas is drawn fully transparent (still there and clickable, so the tours run as usual).
const CLEAN = process.argv.includes('--clean');
const W = CLEAN ? 2560 : 1920; const H = CLEAN ? 1440 : 1080;
const STILL_SCALE = 2560 / W;
const CLEAN_CSS = 'body *:not(#c):not(:has(#c)) { opacity: 0 !important; } * { cursor: none !important; }';
const FPS = 30;
const VIDEO_DIR = resolve('qa/video', ROUND);
const STILLS_DIR = join(VIDEO_DIR, 'stills');
const SHEETS_DIR = resolve('qa/critic', ROUND, 'claude');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[film ${new Date().toISOString().slice(11, 19)}]`, ...a);

// ---------------------------------------------------------------- recorder

class Recorder {
  constructor(page, tour) {
    this.page = page; this.tour = tour;
    this.dir = join(VIDEO_DIR, `.frames-${tour}`);
    this.frames = []; this.writes = []; this.stills = []; this.on = false;
  }

  /** Starts the screencast; `arm` false when the page has not loaded the game yet (cold start). */
  async start(arm = true) {
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on('Page.screencastFrame', (e) => this.onFrame(e));
    this.on = true;
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
    this.startedAt = Date.now() / 1000;
    if (arm) await this.armAudio();
  }

  /** Starts the page's audio tap (again after a navigation). Recording begins when the context runs. */
  async armAudio() {
    await this.page.waitForFunction(() => !!window.__FILM__, null, { timeout: 120000 }).catch(() => {});
    await this.page.evaluate(() => window.__FILM__?.start()).catch(() => {});
  }

  onFrame(e) {
    this.cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
    if (!this.on) return;
    const ts = e.metadata?.timestamp ?? Date.now() / 1000;
    const buf = Buffer.from(e.data, 'base64');
    // A still (Page.captureScreenshot with a scale) briefly resizes the compositor, and a frame emitted
    // meanwhile has another size; ffmpeg would show it as the page shrunk into one corner. Drop those.
    const size = jpegSize(buf);
    if (size) { this.frameW ??= size[0]; if (size[0] !== this.frameW) { this.dropped = (this.dropped ?? 0) + 1; return; } }
    const file = `f${String(this.frames.length).padStart(6, '0')}.jpg`;
    this.frames.push({ file, ts });
    this.writes.push(writeFile(join(this.dir, file), buf));
  }

  /** Mouse position of the last still, so a still's moment can be found in the video. */
  async still(name) {
    const r = await this.cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: STILL_SCALE } });
    // The raw capture is scaled by the display's own DPI too; it is resized to 2560x1440 after the tour
    // (resizing now would block the frame acks and put a hitch in the film).
    const raw = join(this.dir, `still-${name}.png`);
    await writeFile(raw, Buffer.from(r.data, 'base64'));
    this.stills.push({ name: `${this.tour}-${name}.png`, raw, at: Date.now() / 1000 });
    log('still', name);
  }

  async stop() {
    this.endedAt = Date.now() / 1000;
    await this.cdp.send('Page.stopScreencast').catch(() => {});
    this.on = false;
    await Promise.all(this.writes);
    const audio = await this.page.evaluate(() => window.__FILM__?.stop() ?? null).catch(() => null);
    return audio;
  }
}

/** Width and height from a JPEG's start-of-frame marker, or null. */
function jpegSize(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

/** Frame pacing from the screencast timestamps (what the video will show). */
function pacing(frames, end) {
  if (frames.length < 2) return { frames: frames.length };
  const d = [];
  for (let i = 1; i < frames.length; i++) d.push(frames[i].ts - frames[i - 1].ts);
  d.push(Math.max(0, end - frames.at(-1).ts));
  const sorted = [...d].sort((a, b) => a - b);
  const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    frames: frames.length,
    seconds: +(end - frames[0].ts).toFixed(2),
    meanFps: +(frames.length / (end - frames[0].ts)).toFixed(1),
    p50ms: +(q(0.5) * 1000).toFixed(1), p95ms: +(q(0.95) * 1000).toFixed(1), maxMs: +(sorted.at(-1) * 1000).toFixed(1),
    gapsOver100ms: d.filter((x) => x > 0.1).length,
    gapsOver250ms: d.filter((x) => x > 0.25).length,
  };
}

function ff(argv) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...argv], { stdio: ['ignore', 'inherit', 'inherit'] });
}

/** Decoded length of a media file in seconds (MediaRecorder WebM has no duration header). */
function decodedSeconds(path) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-progress', 'pipe:1', '-i', path, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = [...(r.stdout ?? '').matchAll(/out_time_us=(\d+)/g)].at(-1);
  return m ? Number(m[1]) / 1e6 : null;
}

/** Frames plus audio into <tour>.mp4. Returns facts for film.json. */
function assemble(rec, audio) {
  const { frames, dir } = rec;
  if (frames.length < 2) throw new Error(`${rec.tour}: only ${frames.length} frame(s) recorded`);
  frames.sort((a, b) => a.ts - b.ts);
  const t0 = frames[0].ts;
  const end = Math.max(rec.endedAt, frames.at(-1).ts + 1 / FPS);
  const lines = ['ffconcat version 1.0'];
  for (let i = 0; i < frames.length; i++) {
    const next = i + 1 < frames.length ? frames[i + 1].ts : end;
    lines.push(`file '${frames[i].file}'`, `duration ${Math.max(0.0005, next - frames[i].ts).toFixed(6)}`);
  }
  lines.push(`file '${frames.at(-1).file}'`);
  writeFileSync(join(dir, 'list.ffconcat'), `${lines.join('\n')}\n`);
  const silent = join(dir, 'video.mp4');
  ff(['-f', 'concat', '-safe', '0', '-i', join(dir, 'list.ffconcat'), '-vf', `fps=${FPS},scale=${W}:${H}:flags=lanczos:in_range=pc:out_range=tv,format=yuv420p`, '-fps_mode', 'cfr', '-r', String(FPS), '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-movflags', '+faststart', '-an', silent]);
  const out = join(VIDEO_DIR, `${rec.tour}.mp4`);
  let audioInfo = { recorded: false };
  const webm = join(dir, 'audio.webm');
  if (audio?.base64) writeFileSync(webm, Buffer.from(audio.base64, 'base64'));
  const audioS = audio?.base64 ? decodedSeconds(webm) : null;
  // The recording's last sample is at stoppedAt, so its first is stoppedAt minus its length; calledAt
  // (MediaRecorder.start) is the cross-check.
  const audioStart = audioS && audio.stoppedAt ? audio.stoppedAt / 1000 - audioS : audio?.calledAt ? audio.calledAt / 1000 : null;
  if (audioStart !== null) {
    const offset = audioStart - t0;
    const af = offset >= 0 ? `adelay=${Math.round(offset * 1000)}:all=1,apad` : `atrim=start=${(-offset).toFixed(3)},asetpts=PTS-STARTPTS,apad`;
    ff(['-i', silent, '-i', webm, '-filter_complex', `[1:a]${af}[a]`, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-shortest', '-movflags', '+faststart', out]);
    audioInfo = { recorded: true, offsetS: +offset.toFixed(3), seconds: audioS === null ? null : +audioS.toFixed(2), anchorCheckS: audio.calledAt ? +(audioStart - audio.calledAt / 1000).toFixed(3) : null, bytes: Math.round(audio.base64.length * 0.75) };
    if (Math.abs(audioInfo.anchorCheckS ?? 0) > 0.5) log(`${rec.tour}: audio anchors disagree by ${audioInfo.anchorCheckS} s (end-anchored used)`);
  } else {
    // No audio was recorded (the context never ran): a silent track keeps every MP4 the same shape.
    ff(['-i', silent, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', out]);
  }
  mkdirSync(STILLS_DIR, { recursive: true });
  for (const s of rec.stills) ff(['-i', s.raw, '-vf', 'scale=2560:1440:flags=lanczos', join(STILLS_DIR, s.name)]);
  return { video: `qa/video/${ROUND}/${rec.tour}.mp4`, pacing: pacing(frames, end), audio: audioInfo, stills: rec.stills.map((s) => ({ name: s.name, atS: +(s.at - t0).toFixed(2) })) };
}

/** One frame per 4 s, 3x3 per sheet, a timestamp on each tile, about 1920 px wide. */
function contactSheets(tour) {
  const mp4 = join(VIDEO_DIR, `${tour}.mp4`);
  if (!existsSync(mp4)) return [];
  mkdirSync(SHEETS_DIR, { recursive: true });
  for (const f of readdirSync(SHEETS_DIR)) if (f.startsWith(`${tour}-sheet-`)) rmSync(join(SHEETS_DIR, f));
  const font = "C\\:/Windows/Fonts/consola.ttf";
  const label = `drawtext=fontfile='${font}':text='${tour} %{eif\\:trunc(t/60)\\:d\\:2}\\:%{eif\\:mod(t\\,60)\\:d\\:2}':x=12:y=10:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=6`;
  ff(['-i', mp4, '-vf', `fps=1/4,scale=640:360:flags=lanczos,${label},tile=3x3:padding=0`, '-q:v', '3', join(SHEETS_DIR, `${tour}-sheet-%02d.jpg`)]);
  return readdirSync(SHEETS_DIR).filter((f) => f.startsWith(`${tour}-sheet-`)).sort();
}

// ---------------------------------------------------------------- a first-time player's hands

class Hand {
  constructor(page) { this.page = page; this.x = W / 2; this.y = H / 2; }

  /** Eased glide at roughly human speed. */
  async glide(x, y, ms) {
    const d = Math.hypot(x - this.x, y - this.y);
    const dur = ms ?? Math.min(900, 220 + d * 0.7);
    const n = Math.max(2, Math.round(dur / 16));
    const sx = this.x; const sy = this.y;
    const bow = (Math.random() - 0.5) * Math.min(60, d * 0.12);
    for (let i = 1; i <= n; i++) {
      const t = i / n; const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const px = sx + (x - sx) * e - (y - sy) / (d || 1) * bow * Math.sin(Math.PI * t);
      const py = sy + (y - sy) * e + (x - sx) / (d || 1) * bow * Math.sin(Math.PI * t);
      await this.page.mouse.move(px, py);
      await sleep(16);
    }
    this.x = x; this.y = y;
  }

  async center(loc) {
    await loc.scrollIntoViewIfNeeded().catch(() => {});
    const b = await loc.boundingBox();
    if (!b) throw new Error(`not on screen: ${loc}`);
    return { x: b.x + b.width * (0.4 + Math.random() * 0.2), y: b.y + b.height * (0.4 + Math.random() * 0.2) };
  }

  async hover(loc, dwell = 700) { const c = await this.center(loc); await this.glide(c.x, c.y); await sleep(dwell); }

  async click(loc, dwell = 250) {
    const c = await this.center(loc);
    await this.glide(c.x, c.y);
    await sleep(dwell);
    await this.page.mouse.down(); await sleep(70); await this.page.mouse.up();
  }

  async clickAt(x, y, dwell = 200) { await this.glide(x, y); await sleep(dwell); await this.page.mouse.down(); await sleep(70); await this.page.mouse.up(); }

  async drag(points, stepMs = 22) {
    await this.glide(points[0].x, points[0].y);
    await this.page.mouse.down();
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]; const b = points[i];
      const n = Math.max(2, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 8));
      for (let k = 1; k <= n; k++) { await this.page.mouse.move(a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n); await sleep(stepMs); }
    }
    await this.page.mouse.up();
    const last = points.at(-1); this.x = last.x; this.y = last.y;
  }

  /** Idle drift, like a player reading. */
  async wander(ms, r = 120) {
    const t0 = Date.now();
    const cx = this.x; const cy = this.y;
    while (Date.now() - t0 < ms) {
      await this.glide(Math.min(W - 10, Math.max(10, cx + (Math.random() - 0.5) * 2 * r)), Math.min(H - 10, Math.max(10, cy + (Math.random() - 0.5) * r)), 700 + Math.random() * 600);
      await sleep(300 + Math.random() * 700);
    }
  }
}

async function waitFor(page, pred, a, timeout, what) {
  const t0 = Date.now();
  for (;;) {
    const v = await page.evaluate(pred, a);
    if (v) return v;
    const err = await page.evaluate(() => window.__APP__?.loading?.value?.error ?? null).catch(() => null);
    if (err) throw new Error(`app error while waiting for ${what}: ${err}`);
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${what}`);
    await sleep(200);
  }
}
// A cold start ends on the "Enter the lab" button (1.0.1: the click that lets the browser play sound);
// a first-time player clicks it, so the tour does too.
const atMenu = async (page) => {
  const gate = page.locator('.bl-ld-enter button');
  await waitFor(page, () => (window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible) || !!document.querySelector('.bl-ld-enter button'), null, 600000, 'main menu or the entry button');
  if (await gate.count()) { await sleep(1200); await gate.click(); }
  await waitFor(page, () => window.__APP__?.mode?.value === 'menu' && !window.__APP__.loading.value.visible, null, 600000, 'main menu');
};
const entry = (page, title) => page.locator('[data-layer="menu"] .bl-entry', { hasText: title }).first();
// The clock offers only the speeds a dish reaches (M8 T5): the top chip reads "Max" (or "Max 14x"),
// so a 100x or 1000x ask falls back to it when that chip is not offered.
const speedChip = (page, label) => page.locator('.bl-clock .bl-chip', { hasText: new RegExp(/^(100|1000)x$/.test(label) ? `^\\s*(${label}|Max.*)\\s*$` : `^\\s*${label}\\s*$`) }).first();
const viewChip = (page, label) => page.locator('.bl-views .bl-chip', { hasText: label }).first();
const dish = (page, x, y) => page.evaluate(([a, b]) => window.__APP__.hudApi.dishToScreen(a, b), [x, y]);
const onDish = async (page, pts) => { const out = []; for (const [x, y] of pts) { const p = await dish(page, x, y); if (p) out.push(p); } return out; };

// ---------------------------------------------------------------- tours

const TOURS = {
  /** Cold load: loading screen, main menu, hovering, Settings, Credits, the Experiments list and one brief. */
  async menu({ page, rec, hand, url }) {
    await rec.start(false);
    await page.goto(url, { waitUntil: 'commit' });
    await rec.armAudio();
    await atMenu(page);
    await sleep(2500);
    await rec.still('01-title');
    await hand.wander(3000, 200);
    for (const t of ['Experiments', 'Sandbox', 'Map Lab', 'The Blob', 'Beat the Mold']) await hand.hover(entry(page, t), 900);
    await hand.click(entry(page, 'Settings'));
    await sleep(1800);
    for (const el of await page.locator('.bl-set-row, .bl-set-sound input').all()) await hand.hover(el, 500).catch(() => {});
    await rec.still('02-settings');
    await sleep(1500);
    await hand.click(page.locator('.bl-back').first());
    await sleep(1400);
    await hand.click(entry(page, 'Credits'));
    await sleep(2000);
    const credits = page.locator('.bl-credits').first();
    await hand.hover(credits, 400);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 220); await sleep(700); }
    await sleep(1500);
    await hand.click(page.locator('.bl-back').first());
    await sleep(1400);
    await hand.click(entry(page, 'Experiments'));
    await sleep(1800);
    for (const row of (await page.locator('.bl-exp li').all()).slice(0, 6)) await hand.hover(row, 600).catch(() => {});
    await rec.still('03-experiments');
    const maze = page.locator('.bl-exp li', { hasText: 'The Maze' }).first();
    await hand.click(maze.getByRole('button', { name: /Set up/ }));
    await waitFor(page, () => window.__LEVEL__?.flow().phase === 'brief' && !window.__APP__.loading.value.visible, null, 600000, 'maze brief');
    await sleep(1500);
    await hand.wander(7000, 260);
    await hand.hover(page.locator('.bl-begin'), 1500);
    await sleep(1500);
  },

  /** Level 2 (The Maze) start to finish: brief, run with speed changes and view switches, food blocks, results plate. */
  async level({ page, rec, hand }) {
    await rec.start();
    await sleep(1200);
    await hand.click(entry(page, 'Experiments'));
    await sleep(1600);
    const maze = page.locator('.bl-exp li', { hasText: 'The Maze' }).first();
    await hand.hover(maze, 900);
    await hand.click(maze.getByRole('button', { name: /Set up/ }));
    await waitFor(page, () => window.__LEVEL__?.flow().phase === 'brief' && !window.__APP__.loading.value.visible, null, 600000, 'maze brief');
    await sleep(1200);
    await hand.wander(6000, 240);
    await rec.still('01-brief');
    await hand.click(page.locator('.bl-begin'));
    await waitFor(page, () => window.__LEVEL__?.flow().phase === 'run', null, 30000, 'run');
    await sleep(2000);
    await hand.hover(page.locator('.bl-tray').first(), 1200);
    await hand.click(speedChip(page, '10x'));
    await sleep(6000);
    await hand.click(speedChip(page, '100x'));
    await sleep(8000);
    await hand.click(viewChip(page, 'Bench'));
    await sleep(7000);
    await hand.click(viewChip(page, 'Macro'));
    await sleep(5000);
    await rec.still('02-run');
    await hand.click(speedChip(page, '1000x'));
    await waitFor(page, () => window.__LEVEL__.flow().waitingFood || window.__LEVEL__.flow().phase === 'results', null, 600000, 'maze food stage');
    await sleep(2500);
    if (await page.evaluate(() => window.__LEVEL__.flow().waitingFood)) {
      const exits = await page.evaluate(() => window.__LEVEL__.exits().map((e) => window.__LEVEL__.screenOf(e.x, e.y)));
      for (const e of exits) { await hand.clickAt(e.x, e.y, 500); await sleep(900); }
      await waitFor(page, () => !window.__LEVEL__.flow().waitingFood, null, 15000, 'food blocks placed');
      await hand.click(speedChip(page, '100x'));
      await sleep(8000);
      await hand.click(viewChip(page, 'Light box'));
      await sleep(5000);
      await hand.click(viewChip(page, 'Light box'));
      await sleep(2000);
      await hand.click(speedChip(page, '1000x'));
    }
    await waitFor(page, () => window.__LEVEL__.flow().phase === 'results', null, 900000, 'results');
    await sleep(3500);
    await rec.still('03-results');
    await hand.hover(page.locator('.bl-plate').first(), 1500).catch(() => {});
    await hand.wander(6000, 220);
  },

  /** Level 3 (Tokyo, Tero 2010): brief, the network grown at speed over the station map, the real rail overlay, results plate. */
  async tokyo({ page, rec, hand }) {
    await rec.start();
    await sleep(1200);
    await hand.click(entry(page, 'Experiments'));
    await sleep(1600);
    const row = page.locator('.bl-exp li', { hasText: 'Tokyo' }).first();
    await hand.hover(row, 900);
    await hand.click(row.getByRole('button', { name: /Set up/ }));
    await waitFor(page, () => window.__LEVEL__?.flow().phase === 'brief' && !window.__APP__.loading.value.visible, null, 600000, 'tokyo brief');
    await sleep(1200);
    await hand.wander(4000, 240);
    await rec.still('01-brief');
    await hand.click(page.locator('.bl-begin'));
    await waitFor(page, () => window.__LEVEL__?.flow().phase === 'run', null, 30000, 'run');
    await sleep(2500);
    await hand.click(speedChip(page, '100x'));
    await sleep(14000);
    await rec.still('02-run');
    const rail = page.locator('.bl-pills .bl-chip', { hasText: 'Real rail' }).first();
    if (await rail.count()) { await hand.click(rail); await sleep(5000); await hand.click(rail); await sleep(1500); }
    await hand.click(speedChip(page, '1000x'));
    await waitFor(page, () => window.__LEVEL__.flow().phase === 'results', null, 900000, 'results');
    await sleep(3500);
    await rec.still('03-results');
    await hand.hover(page.locator('.bl-plate').first(), 1500).catch(() => {});
    await hand.wander(6000, 220);
  },

  /** Sandbox: oats, light, salt, toys, dye, every view, growth at speed. */
  async sandbox({ page, rec, hand }) {
    await rec.start();
    await sleep(1200);
    await hand.click(entry(page, 'Sandbox'));
    await waitFor(page, () => window.__APP__.mode.value === 'sandbox' && !window.__APP__.loading.value.visible, null, 600000, 'sandbox');
    await sleep(2500);
    await rec.still('01-start');
    const tool = (name) => page.locator('.bl-tool', { hasText: name }).first();
    for (const t of ['Tweezers', 'Pipette', 'Projector', 'Salt']) await hand.hover(tool(t), 700);
    await hand.click(tool('Tweezers'));
    for (const p of await onDish(page, [[0.72, 0.5], [0.3, 0.32], [0.35, 0.72], [0.62, 0.78], [0.6, 0.24]])) { await hand.clickAt(p.x, p.y, 300); await sleep(500); }
    await hand.click(speedChip(page, '100x'));
    await sleep(3000);
    await hand.click(tool('Projector'));
    await hand.drag(await onDish(page, [[0.2, 0.55], [0.24, 0.6], [0.28, 0.66], [0.3, 0.74]]));
    await sleep(1500);
    await hand.click(tool('Salt'));
    for (const p of await onDish(page, [[0.55, 0.62], [0.42, 0.3]])) { await hand.clickAt(p.x, p.y, 300); await sleep(600); }
    await page.keyboard.press('Escape');
    await sleep(4000);
    const openToys = async () => { if (!(await page.locator('.bl-toy').count())) { await hand.click(page.locator('.bl-toy-lid')); await sleep(1000); } };
    await openToys();
    const toy = (name) => page.locator('.bl-toy', { hasText: name }).first();
    for (const t of ['Laser', 'Copper coin', 'Glass beads', 'Sugar cube']) await hand.hover(toy(t), 600);
    await hand.click(toy('Sugar cube'));
    for (const p of await onDish(page, [[0.78, 0.3]])) await hand.clickAt(p.x, p.y, 300);
    await sleep(1000);
    await openToys();
    await hand.click(toy('Glass beads'));
    await hand.drag(await onDish(page, [[0.66, 0.4], [0.7, 0.42], [0.72, 0.46]]));
    await sleep(1000);
    await openToys();
    await hand.click(toy('Laser'));
    await hand.drag(await onDish(page, [[0.4, 0.62], [0.45, 0.6], [0.5, 0.58], [0.48, 0.52]]), 40);
    await sleep(800);
    await page.keyboard.press('Escape');
    if (await page.locator('.bl-toy').count()) await hand.click(page.locator('.bl-toy-lid'));
    await sleep(1500);
    await hand.click(speedChip(page, '1000x'));
    await sleep(10000);
    await rec.still('02-grown');
    await hand.click(speedChip(page, '100x'));
    await hand.click(tool('Food dye'));
    await sleep(1200);
    const sim = await page.evaluate(() => { const l = window.__APP__.getLook(); const c = l?.sim.tracker.colonies[0]; const lw = l ? l.sim.size / 8 : 1; return c ? [(c.cx + 0.5) / lw, (c.cy + 0.5) / lw] : [0.5, 0.5]; });
    for (const p of await onDish(page, [sim, [sim[0] + 0.04, sim[1]]])) { await hand.clickAt(p.x, p.y, 400); await sleep(1500); }
    await sleep(5000);
    await page.keyboard.press('Escape');
    await hand.click(viewChip(page, 'Bench'));
    await sleep(6000);
    await hand.click(viewChip(page, 'Light box'));
    await sleep(6000);
    await rec.still('03-lightbox');
    await hand.click(viewChip(page, 'Light box'));
    await sleep(1500);
    await hand.click(viewChip(page, 'Macro'));
    await hand.click(speedChip(page, '1000x'));
    await hand.wander(12000, 260);
  },

  /** Map Lab: picker, a region, grow, the judgement, overlays, the poster export. */
  async maplab({ page, rec, hand }) {
    await rec.start();
    await sleep(1200);
    await hand.click(entry(page, 'Map Lab'));
    await waitFor(page, () => window.__MAPLAB__?.ml.world.value && window.__MAPLAB__.ml.preview.value, null, 120000, 'world map');
    await sleep(2000);
    await hand.hover(page.locator('.bl-ml-world'), 1500);
    await hand.click(page.locator('.bl-ml-daily'));
    await sleep(2500);
    for (const it of (await page.locator('.bl-ml-item').all()).slice(0, 5)) await hand.hover(it, 500).catch(() => {});
    await hand.click(page.locator('.bl-ml-item', { hasText: 'Ohio' }).first());
    await waitFor(page, () => window.__MAPLAB__.ml.preview.value?.id === 'ohio', null, 30000, 'Ohio preview');
    await sleep(2500);
    await rec.still('01-picker');
    await hand.click(page.getByRole('button', { name: 'Grow it' }));
    await waitFor(page, () => window.__APP__.mode.value === 'mapgrow' && !window.__APP__.loading.value.visible, null, 300000, 'dish');
    await sleep(3000);
    await hand.click(speedChip(page, '100x'));
    await sleep(5000);
    await hand.click(speedChip(page, '1000x'));
    // Up to about 50 s of growth: the day-one judgement when it comes in time (a player would not wait longer).
    await waitFor(page, () => window.__MAPLAB__.ml.final.value, null, 50000, 'day-one judgement').catch(() => log('maplab: no judgement within 50 s, going on'));
    await sleep(2500);
    await rec.still('02-judged');
    // Overlays the dish may already show stay on: a player turns on what is off, and looks.
    for (const chip of [page.locator('.bl-ml-actions .bl-chip', { hasText: 'Real roads' }).first(), page.locator('.bl-pills .bl-chip', { hasText: 'City labels' }).first()]) {
      if ((await chip.getAttribute('aria-pressed')) === 'true') await hand.hover(chip, 1500);
      else await hand.click(chip);
      await sleep(3000);
    }
    await hand.click(page.locator('.bl-clock .bl-pause').first());
    await sleep(2000);
    await rec.still('03-overlays');
    // The poster renders, then opens a preview with Save (M8 T3); the player looks at it and saves.
    await hand.click(page.getByRole('button', { name: 'Poster' }));
    const save = page.getByRole('button', { name: 'Save poster' });
    await save.waitFor({ timeout: 180000 });
    await sleep(3500);
    await rec.still('04-poster');
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), hand.click(save)]);
    await download.saveAs(join(VIDEO_DIR, 'maplab-poster.png')).catch(() => {});
    await sleep(2500);
    await hand.wander(4000, 220);
  },

  /** The Blob: a first visit, like a new player: name it, feed it, watch it grow at speed. */
  async blob({ page, rec, hand }) {
    const tool = (name) => page.locator('.bl-tool', { hasText: name }).first();
    await rec.start();
    await sleep(1200);
    await hand.click(entry(page, 'The Blob'));
    await sleep(6000);
    const input = page.locator('input[placeholder="Write a name"]');
    // A first visit opens the name card once the dish has loaded; wait for it like a player would.
    if (await input.waitFor({ timeout: 90000 }).then(() => true, () => false)) {
      await rec.still('01-name');
      await hand.click(input);
      await page.keyboard.type('Gerald', { delay: 140 });
      await sleep(600);
      await hand.click(page.getByRole('button', { name: 'Name it' }));
      await sleep(5000);
    }
    await rec.still('02-dish');
    await hand.click(tool('Tweezers'));
    for (const p of await onDish(page, [[0.66, 0.42], [0.38, 0.35], [0.4, 0.66], [0.64, 0.7]])) { await hand.clickAt(p.x, p.y, 300); await sleep(700); }
    await hand.click(speedChip(page, '100x'));
    await hand.wander(25000, 240);
    await rec.still('03-grown');
    await hand.click(viewChip(page, 'Light box'));
    await hand.wander(8000, 200);
    await hand.click(viewChip(page, 'Light box'));
    await hand.wander(6000, 200);
    return {};
  },
};

// ---------------------------------------------------------------- server and main

async function startServer() {
  if (args.includes('--dev')) {
    const s = await createServer({ server: { port: 5215, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
    await s.listen();
    return { url: s.resolvedUrls.local[0].replace(/\/$/, ''), close: () => s.close(), kind: 'dev' };
  }
  const outDir = resolve('qa/video/.dist');
  log('building the production bundle into qa/video/.dist');
  await build({ logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  // The preview server runs in its own process: in this process the screencast decodes and writes about
  // 70 JPEG frames a second, and an in-process server then answered page requests too late (Chrome gave up
  // with ERR_CONNECTION_TIMED_OUT and assets were missing from the footage).
  const port = 5217;
  const child = spawn(process.execPath, [resolve('node_modules/vite/bin/vite.js'), 'preview', '--outDir', outDir, '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    const ok = await fetch(url).then((r) => r.ok, () => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  return { url, close: async () => { child.kill(); }, kind: 'production build (vite preview, own process)' };
}

const tours = (arg('--tours', 'menu,level,sandbox,maplab')).split(',').map((t) => t.trim()).filter(Boolean);
for (const t of tours) if (!TOURS[t]) { console.error(`unknown tour ${t}; known: ${Object.keys(TOURS).join(', ')}`); process.exit(1); }
mkdirSync(VIDEO_DIR, { recursive: true });

if (args.includes('--sheets-only')) {
  for (const t of tours) log(t, 'sheets:', contactSheets(t).join(', ') || 'no video');
  process.exit(0);
}

// A partial rerun (--tours sandbox) keeps the other tours' entries.
const prior = existsSync(join(VIDEO_DIR, 'film.json')) ? JSON.parse(readFileSync(join(VIDEO_DIR, 'film.json'), 'utf8')) : null;
const manifest = { round: ROUND, date: new Date().toISOString(), size: [W, H], stillSize: [2560, 1440], fps: FPS, commit: '', server: '', tours: {} };
try { manifest.commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* not a repo */ }
const server = await startServer();
manifest.server = server.kind;
let failed = false;
try {
  for (const tour of tours) {
    log(`tour ${tour}: starting`);
    const browser = await launchChrome();
    const t0 = Date.now();
    let rec = null;
    try {
      const url = `${server.url}/?film=1`;
      const cold = tour === 'menu';
      const { page, errors } = await openPage(browser, cold ? 'about:blank' : url, { width: W, height: H });
      if (CLEAN) { await page.addInitScript((css) => { const add = () => { const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); }; if (document.head) add(); else document.addEventListener('DOMContentLoaded', add); }, CLEAN_CSS); await page.addStyleTag({ content: CLEAN_CSS }).catch(() => {}); }
      page.setDefaultTimeout(60000);
      if (!cold) { await assertAdapter(page); await atMenu(page); await sleep(1500); }
      const hand = new Hand(page);
      await page.mouse.move(hand.x, hand.y);
      rec = new Recorder(page, tour);
      const r = (await TOURS[tour]({ page, rec, hand, url })) ?? {};
      if (r.skipped) { manifest.tours[tour] = { skipped: r.skipped }; log(`tour ${tour}: SKIPPED: ${r.skipped}`); continue; }
      const audio = await rec.stop();
      const info = assemble(rec, audio);
      const sheets = contactSheets(tour);
      manifest.tours[tour] = { ...info, sheets, consoleErrors: errors.slice(0, 20), realSeconds: Math.round((Date.now() - t0) / 1000) };
      log(`tour ${tour}: ${info.pacing.seconds} s, ${info.pacing.frames} frames (mean ${info.pacing.meanFps} fps, p95 ${info.pacing.p95ms} ms, ${info.pacing.gapsOver100ms} gaps over 100 ms), audio ${info.audio.recorded ? `at ${info.audio.offsetS} s` : 'none'}, ${sheets.length} sheet(s)`);
      if (errors.length) log(`tour ${tour}: console errors: ${errors.slice(0, 3).join(' | ')}`);
      if (!args.includes('--keep-frames')) rmSync(rec.dir, { recursive: true, force: true });
    } catch (e) {
      failed = true;
      log(`tour ${tour}: FAIL ${e instanceof Error ? e.message : e}`);
      manifest.tours[tour] = { error: e instanceof Error ? e.message : String(e) };
      if (rec?.on) {
        // Keep what was filmed up to the failure: it is evidence too.
        try { const audio = await rec.stop(); manifest.tours[tour].partial = assemble(rec, audio); } catch { /* nothing usable */ }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
if (prior?.tours) manifest.tours = { ...Object.fromEntries(Object.entries(prior.tours).filter(([k]) => !tours.includes(k))), ...manifest.tours };
writeFileSync(join(VIDEO_DIR, 'film.json'), `${JSON.stringify(manifest, null, 2)}\n`);
log(`wrote qa/video/${ROUND}/film.json; ${failed ? 'FAILED (see above)' : 'done'}`);
process.exit(failed ? 1 : 0);
