// The audio core (M4 task 8, STUDIO_PIPELINE 5): one AudioContext, five buses plus the organism
// sub-bus, ducking of music and ambience under voice, a sample manager over the manifest, one-shot
// playback with variant and jitter, looping beds with crossfades, and tab-hide suspend.
//
//   music    -> musicDuck -> master -> destination
//   ambience -> ambDuck   -> master
//   sfx, voice, organism  -> master
//
// The context is created and resumed only inside a user gesture (no autoplay warnings), and every
// failure path is silent: before unlock, or with a missing file, a call simply does nothing.
import { effect } from '@preact/signals';
import { DUCK, pickVariant, jitter, sliderToGain, timeConstant, dbToGain, type Rng } from './math.ts';
import { chooseUrl, resolveManifest, type ResolvedEntry } from './manifest.ts';
import { playProcedural, type UiSfx } from './procedural.ts';
import { BUS_IDS, volumes, type BusId } from './volumes.ts';

// Only files that exist are in this map (Vite resolves the glob at build time), so a missing file
// is known to be missing without a request.
const FILES = import.meta.glob<string>('../../assets/audio/**/*.{ogg,opus,m4a}', { query: '?url', import: 'default', eager: true });
const ENTRIES = resolveManifest(FILES);

interface Engine {
  ctx: AudioContext;
  bus: Record<BusId, GainNode>;
  duck: { music: GainNode; ambience: GainNode };
}

let engine: Engine | null = null;
let installed = false;
let duckHolds = 0;
const listeners = new Set<(running: boolean) => void>();

function canPlay(mime: string): boolean {
  try { return typeof Audio !== 'undefined' && new Audio().canPlayType(mime) !== ''; } catch { return false; }
}

function build(): Engine | null {
  try {
    const Ctor = window.AudioContext as typeof AudioContext | undefined;
    if (!Ctor) return null;
    const ctx = new Ctor({ latencyHint: 'interactive' });
    const gain = () => ctx.createGain();
    const bus = Object.fromEntries(BUS_IDS.map((b) => [b, gain()])) as Record<BusId, GainNode>;
    const duck = { music: gain(), ambience: gain() };
    bus.master.connect(ctx.destination);
    bus.music.connect(duck.music).connect(bus.master);
    bus.ambience.connect(duck.ambience).connect(bus.master);
    bus.sfx.connect(bus.master);
    bus.voice.connect(bus.master);
    bus.organism.connect(bus.master);
    const v = volumes.peek();
    for (const b of BUS_IDS) bus[b].gain.value = sliderToGain(v[b]);
    filmAttach(ctx, bus.master);
    return { ctx, bus, duck };
  } catch {
    return null;
  }
}

function notify(): void {
  const running = engine?.ctx.state === 'running';
  if (running) filmMaybeStart();
  for (const f of listeners) f(running);
}

// ---------- film tap (QA only, ?film=1) ----------
// tools/qa/film.mjs records gameplay tours. With film=1 in the URL the master bus also feeds a
// MediaStreamAudioDestinationNode and a MediaRecorder; the tool calls window.__FILM__.start() when
// the screencast starts and pulls the recording out with stop(). Without film=1 none of this exists.

interface FilmTap { dest: MediaStreamAudioDestinationNode | null; rec: MediaRecorder | null; chunks: Blob[]; startedAt: number | null; calledAt: number | null; stoppedAt: number | null; want: boolean; mime: string }
/**
 * The recording plus wall-clock times (ms since the epoch): calledAt when MediaRecorder.start() was
 * called, startedAt when its start event fired (late in Chrome), stoppedAt when stop() was called. The
 * recording's last sample is at stoppedAt, so the film tool anchors it there.
 */
export interface FilmAudio { base64: string | null; mime: string; startedAt: number | null; calledAt: number | null; stoppedAt: number | null }
declare global { interface Window { __FILM__?: { start(): void; stop(): Promise<FilmAudio>; state(): { want: boolean; recording: boolean; startedAt: number | null; calledAt: number | null } } } }

const FILM_ON = typeof location !== 'undefined' && new URLSearchParams(location.search).get('film') === '1';
const film: FilmTap = { dest: null, rec: null, chunks: [], startedAt: null, calledAt: null, stoppedAt: null, want: false, mime: 'audio/webm;codecs=opus' };

function filmAttach(ctx: AudioContext, master: GainNode): void {
  if (!FILM_ON) return;
  film.dest = ctx.createMediaStreamDestination();
  master.connect(film.dest);
}

function filmMaybeStart(): void {
  if (!FILM_ON || !film.want || film.rec || !film.dest || engine?.ctx.state !== 'running') return;
  const rec = new MediaRecorder(film.dest.stream, { mimeType: film.mime, audioBitsPerSecond: 160000 });
  rec.ondataavailable = (e) => { if (e.data.size > 0) film.chunks.push(e.data); };
  rec.onstart = () => { film.startedAt = performance.timeOrigin + performance.now(); };
  film.rec = rec;
  film.calledAt = performance.timeOrigin + performance.now();
  rec.start(1000);
}

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => rej(new Error('film: could not read the audio recording'));
    r.readAsDataURL(b);
  });
}

if (FILM_ON && typeof window !== 'undefined') {
  window.__FILM__ = {
    start(): void { film.want = true; filmMaybeStart(); },
    async stop(): Promise<FilmAudio> {
      film.want = false;
      const rec = film.rec;
      if (!rec) return { base64: null, mime: film.mime, startedAt: null, calledAt: null, stoppedAt: null };
      if (rec.state !== 'inactive') await new Promise<void>((r) => { rec.onstop = () => r(); film.stoppedAt = performance.timeOrigin + performance.now(); rec.stop(); });
      film.rec = null;
      const blob = new Blob(film.chunks, { type: film.mime });
      film.chunks = [];
      return { base64: blob.size ? await blobToBase64(blob) : null, mime: film.mime, startedAt: film.startedAt, calledAt: film.calledAt, stoppedAt: film.stoppedAt };
    },
    state: () => ({ want: film.want, recording: !!film.rec, startedAt: film.startedAt, calledAt: film.calledAt }),
  };
}

function unlock(): void {
  if (document.visibilityState === 'hidden') return;
  const fresh = !engine;
  engine ??= build();
  if (!engine) return;
  if (engine.ctx.state !== 'running') void engine.ctx.resume().then(notify, () => { /* not allowed yet */ });
  // A context the browser lets start running straight away (autoplay allowed) never resumes, so
  // tell the listeners now or the score and the voice players would wait for a state change.
  else { if (fresh) notify(); filmMaybeStart(); }
  if (duckHolds > 0) applyDuck();
}

/**
 * Installs the gesture unlock, the tab-hide suspend and the volume wiring. Safe to call more than
 * once; does nothing outside a browser.
 */
export function installAudio(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const opts = { capture: true, passive: true } as const;
  for (const ev of ['pointerdown', 'keydown', 'touchend'] as const) window.addEventListener(ev, unlock, opts);
  document.addEventListener('visibilitychange', () => {
    if (!engine) return;
    if (document.visibilityState === 'hidden') void engine.ctx.suspend().then(notify, () => undefined);
    else void engine.ctx.resume().then(notify, () => undefined);
  });
  effect(() => {
    const v = volumes.value;
    if (!engine) return;
    const t = engine.ctx.currentTime;
    for (const b of BUS_IDS) engine.bus[b].gain.setTargetAtTime(sliderToGain(v[b]), t, 0.03);
  });
}

/** The live context when audio is unlocked and running, else null. */
export function audioContext(): AudioContext | null {
  return engine && engine.ctx.state === 'running' ? engine.ctx : null;
}

export function busNode(b: BusId): GainNode | null {
  return engine?.bus[b] ?? null;
}

/** Called with true when the context starts running (after unlock or tab show), false when it stops. */
export function onAudioState(f: (running: boolean) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

// ---------- ducking ----------

function applyDuck(): void {
  if (!engine) return;
  const t = engine.ctx.currentTime;
  const on = duckHolds > 0;
  const target = on ? dbToGain(DUCK.depthDb) : 1;
  const tau = timeConstant(on ? DUCK.attack : DUCK.release);
  for (const g of [engine.duck.music, engine.duck.ambience]) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.setTargetAtTime(target, t, tau);
  }
}

/** Ducks music and ambience while a voice plays. Returns the release function. */
export function holdDuck(): () => void {
  duckHolds++;
  applyDuck();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    duckHolds = Math.max(0, duckHolds - 1);
    applyDuck();
  };
}

// ---------- sample manager ----------

const buffers = new Map<string, Promise<AudioBuffer | null>>();

export function entry(id: string): ResolvedEntry | undefined {
  return ENTRIES.get(id);
}

/** True when at least one take of the id exists on disk. */
export function hasSound(id: string): boolean {
  return ENTRIES.get(id)?.missing === false;
}

function loadUrl(ctx: BaseAudioContext, url: string): Promise<AudioBuffer | null> {
  let p = buffers.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((ab) => (ab ? ctx.decodeAudioData(ab) : null))
      .catch(() => null);
    buffers.set(url, p);
  }
  return p;
}

/** Decodes every take of an id. Resolves to [] when the id is missing or audio is locked. */
export async function loadSound(id: string): Promise<AudioBuffer[]> {
  const e = ENTRIES.get(id);
  if (!e || e.missing || !engine) return [];
  const ctx = engine.ctx;
  const urls = e.takes.map((t) => chooseUrl(t, canPlay)).filter((u): u is string => !!u);
  const out = await Promise.all(urls.map((u) => loadUrl(ctx, u)));
  return out.filter((b): b is AudioBuffer => !!b);
}

/** Starts loading a set of ids in the background (for a level or a menu page). */
export function preload(ids: readonly string[]): void {
  // Fill the synchronous table too, or the first playOneShot of each id would still miss (M8 fix).
  for (const id of ids) void loadSound(id).then((b) => { if (b.length) ready.set(id, b); });
}

/** Synchronous view of what is already decoded, so a one-shot never waits on the network. */
const ready = new Map<string, AudioBuffer[]>();
function readyTakes(id: string): AudioBuffer[] | null {
  const r = ready.get(id);
  if (r) return r;
  if (hasSound(id) && engine) void loadSound(id).then((b) => { if (b.length) ready.set(id, b); });
  return null;
}

// ---------- one-shots ----------

const lastTake = new Map<string, number>();

/** The last one-shots that played (id and ms), for QA (tools/qa/polish.mjs reads it through __APP__). */
const played: { id: string; t: number }[] = [];
export function audioLog(): readonly { id: string; t: number }[] { return played; }

export interface OneShotOpts { bus?: BusId; gainDb?: number; rng?: Rng }

/**
 * Plays one take of a recorded one-shot with variant picking and pitch and gain jitter. Returns
 * false (and plays nothing) when the sound is missing, not decoded yet, or audio is locked.
 */
export function playOneShot(id: string, o: OneShotOpts = {}): boolean {
  const ctx = audioContext();
  if (!ctx || !engine) return false;
  const takes = readyTakes(id);
  if (!takes?.length) return false;
  const rng = o.rng ?? Math.random;
  const i = pickVariant(takes.length, lastTake.get(id) ?? null, rng);
  lastTake.set(id, i);
  const j = jitter(rng);
  const src = ctx.createBufferSource();
  src.buffer = takes[i]!;
  src.playbackRate.value = j.rate;
  const g = ctx.createGain();
  g.gain.value = j.gain * dbToGain(o.gainDb ?? 0);
  src.connect(g).connect(engine.bus[o.bus ?? 'sfx']);
  src.onended = () => g.disconnect();
  src.start();
  played.push({ id, t: Math.round(performance.now()) });
  if (played.length > 80) played.shift();
  return true;
}

/** Recorded sample for each UI cue once it exists; otherwise the procedural tick. */
const UI_SAMPLE: Partial<Record<UiSfx, string>> = {
  tick: 'ui-hover', tap: 'ui-click', page: 'page-turn', drop: 'tweezers-oat', paint: 'pipette-drip', cut: 'scalpel-slice',
  toggle: 'toggle', slider: 'slider-tick', open: 'card-open', close: 'card-close',
};

/** UI and tool feedback: every click and tool use calls this. */
export function uiSound(kind: UiSfx): void {
  const ctx = audioContext();
  if (!ctx || !engine) return;
  if (volumes.peek().sfx <= 0.001 || volumes.peek().master <= 0.001) return;
  const sample = UI_SAMPLE[kind];
  if (sample && playOneShot(sample)) return;
  playProcedural(ctx, engine.bus.sfx, kind);
}

// ---------- looping beds ----------

/** One looping stem that hides its loop point: each pass starts at a random offset and the passes crossfade. */
class LoopLayer {
  readonly out: GainNode;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sources = new Set<AudioBufferSourceNode>();
  private stopped = false;

  constructor(private ctx: AudioContext, private buf: AudioBuffer, dest: AudioNode, private xfade: number, private rng: Rng) {
    this.out = ctx.createGain();
    this.out.gain.value = 1;
    this.out.connect(dest);
    if (buf.duration < xfade * 3) {
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      src.connect(this.out); src.start();
      this.sources.add(src);
    } else {
      this.pass(ctx.currentTime, rng() * buf.duration * 0.5);
    }
  }

  private pass(when: number, offset: number): void {
    if (this.stopped) return;
    const { ctx, buf, xfade } = this;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    const end = when + (buf.duration - offset);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(1, when + xfade);
    g.gain.setValueAtTime(1, end - xfade);
    g.gain.linearRampToValueAtTime(0, end);
    src.connect(g).connect(this.out);
    src.start(when, offset);
    src.stop(end + 0.05);
    this.sources.add(src);
    src.onended = () => { this.sources.delete(src); g.disconnect(); };
    const next = end - xfade;
    const arm = () => {
      if (this.stopped) return;
      // A suspended context (hidden tab) does not advance; wait instead of queueing passes.
      if (ctx.state !== 'running' || next - ctx.currentTime > 1.5) { this.timer = setTimeout(arm, 500); return; }
      this.pass(Math.max(next, ctx.currentTime), this.rng() * buf.duration * 0.5);
    };
    this.timer = setTimeout(arm, Math.max(0, (next - ctx.currentTime - 1) * 1000));
  }

  stop(fade: number): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    const t = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(t);
    this.out.gain.setValueAtTime(this.out.gain.value, t);
    this.out.gain.linearRampToValueAtTime(0, t + fade);
    for (const s of this.sources) { try { s.stop(t + fade + 0.05); } catch { /* already stopped */ } }
    setTimeout(() => this.out.disconnect(), (fade + 0.2) * 1000);
  }
}

export interface Bed { stop(fade?: number): void }

/** A bed of 1 to 4 stems on one bus, fading in together; stopping fades them out. */
async function startBed(ids: readonly string[], bus: BusId, fade: number, gainsDb: readonly number[] = []): Promise<Bed | null> {
  const ctx = audioContext();
  if (!ctx || !engine) return null;
  const sets = await Promise.all(ids.map((id) => loadSound(id)));
  if (!engine || engine.ctx !== ctx) return null;
  const group = ctx.createGain();
  group.gain.setValueAtTime(0, ctx.currentTime);
  group.gain.linearRampToValueAtTime(1, ctx.currentTime + fade);
  group.connect(engine.bus[bus]);
  const layers: LoopLayer[] = [];
  sets.forEach((takes, i) => {
    const buf = takes[0];
    if (!buf) return;
    const trim = ctx.createGain();
    trim.gain.value = dbToGain(gainsDb[i] ?? 0);
    trim.connect(group);
    layers.push(new LoopLayer(ctx, buf, trim, Math.min(4, buf.duration / 4), Math.random));
  });
  if (!layers.length) { group.disconnect(); return null; }
  return {
    stop(f = fade) {
      const t = ctx.currentTime;
      group.gain.cancelScheduledValues(t);
      group.gain.setValueAtTime(group.gain.value, t);
      group.gain.linearRampToValueAtTime(0, t + f);
      for (const l of layers) l.stop(f);
      setTimeout(() => group.disconnect(), (f + 0.3) * 1000);
    },
  };
}

let ambienceBed: Bed | null = null;
let musicBed: Bed | null = null;

/**
 * Crossfades the ambience to a new set of stems (2 to 4 layered, ART_AUDIO 5). Missing stems are
 * skipped; with none present this stops the old bed and stays silent.
 */
export async function setAmbience(ids: readonly string[], fade = 3, gainsDb?: readonly number[]): Promise<void> {
  const old = ambienceBed;
  ambienceBed = null;
  old?.stop(fade);
  if (!ids.length) return;
  ambienceBed = await startBed(ids, 'ambience', fade, gainsDb);
}

/** Crossfades the music to one cue (or to silence with null). */
export async function setMusic(id: string | null, fade = 2.5): Promise<void> {
  const old = musicBed;
  musicBed = null;
  old?.stop(fade);
  if (!id) return;
  musicBed = await startBed([id], 'music', fade);
}

/** Plays a non-looping music stinger over the current music. */
export function stinger(id: string): boolean {
  return playOneShot(id, { bus: 'music' });
}
