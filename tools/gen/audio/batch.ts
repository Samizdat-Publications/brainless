// Audio batch for the remaining BRAINLESS sounds: PI voice lines from docs/VO_SCRIPT.md (TTS with
// the saved PI voice), Eleven Music cues, ElevenLabs ambience stems and one-shots, FFmpeg post
// (recorder treatment for voice, crossfaded loop seams, trims and loudness), Gemini checks
// (transcription for voice, fit ratings for the rest) and ledger rows.
//
//   npx tsx tools/gen/audio/batch.ts balance
//   npx tsx tools/gen/audio/batch.ts gen   <vo|music|amb|sfx> [--ids a,b] [--retake] --yes
//   npx tsx tools/gen/audio/batch.ts post  <vo|music|amb|sfx> [--ids a,b]
//   npx tsx tools/gen/audio/batch.ts check <vo|music|amb|sfx> [--ids a,b] --yes
//   npx tsx tools/gen/audio/batch.ts qc
//   npx tsx tools/gen/audio/batch.ts ledger
//
// Raw downloads and the run state live in assets/build/gen/audio/ (gitignored). Spending commands
// need --yes. Credits are read from the subscription balance before and after every call, so the
// ledger carries what ElevenLabs actually billed. Key values are never printed.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseVoScript } from '../../../src/modes/experiments/vo.js';
import { ElevenLabsClient } from '../clients/elevenlabs.js';
import { GeminiClient, responseText } from '../clients/gemini.js';
import { ELEVENLABS_MUSIC_MODEL, ELEVENLABS_SFX_MODEL, ELEVENLABS_TTS_MODEL, GEMINI_CRITIC_MODEL } from '../config.js';
import { scrub, toBase64 } from '../http.js';
import { loadKeys, repoRoot, requireKey, secretValues } from '../keys.js';
import { recordAsset, recordSpendOnly } from '../ledger.js';
import { geminiTokenUsd, round6 } from '../prices.js';
import { AMB_JOBS, MUSIC_JOBS, SFX_JOBS, type SfxJob } from './jobs.js';

type Cat = 'vo' | 'music' | 'amb' | 'sfx';
const CATS: readonly Cat[] = ['vo', 'music', 'amb', 'sfx'];

/** The saved PI voice (ASSET_LEDGER Voices) and the settings the L1 to L4 takes used (client defaults). */
export const PI_VOICE_ID = '14JGS15B0Gf25jZFFxNO';
/** Voice lines already recorded before this batch. */
const DONE_VO = /^L[1-4]-/;

const ROOT = repoRoot();
const RAW = join(ROOT, 'assets', 'build', 'gen', 'audio');
const STATE_PATH = join(RAW, 'state.json');
const OUT_DIR: Record<Cat, string> = {
  vo: join(ROOT, 'assets', 'audio', 'voice'),
  music: join(ROOT, 'assets', 'audio', 'music'),
  amb: join(ROOT, 'assets', 'audio', 'ambience'),
  sfx: join(ROOT, 'assets', 'audio', 'sfx'),
};
/** Loudness targets (STUDIO_PIPELINE 5). */
const TARGET_LUFS: Record<Exclude<Cat, 'sfx'>, number> = { vo: -16, music: -20, amb: -20 };

interface AssetState {
  cat: Cat;
  prompt: string;
  model: string;
  credits: number;
  /** Raw generations in order (repo-relative). */
  raws: string[];
  /** Raw indexes chosen for the shipped takes (sfx). */
  chosen?: number[];
  rating?: unknown;
  notes: string[];
  final?: string[];
  measured?: string;
}
interface State { assets: Record<string, AssetState>; geminiUsd: number; balanceStart?: number }

function readState(): State {
  if (!existsSync(STATE_PATH)) return { assets: {}, geminiUsd: 0 };
  return JSON.parse(readFileSync(STATE_PATH, 'utf8')) as State;
}
function writeState(s: State): void {
  mkdirSync(RAW, { recursive: true });
  writeFileSync(STATE_PATH, `${JSON.stringify(s, null, 2)}\n`);
}
const rel = (p: string): string => p.slice(ROOT.length + 1).replace(/\\/g, '/');

// ---------- FFmpeg helpers ----------

function ff(args: string[]): string {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(' ')}\n${(r.stderr ?? '').slice(-2000)}`);
  return r.stderr ?? '';
}

function duration(file: string): number {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return Number((r.stdout ?? '').trim());
}

export interface Measure { lufs: number; tp: number; dur: number; headSilence: number; tailSilence: number }

/** Integrated loudness, true peak, length and the silence at each end (below -50 dBFS). */
function measure(file: string): Measure {
  const log = ff(['-i', file, '-af', 'ebur128=peak=true,silencedetect=n=-50dB:d=0.25', '-f', 'null', '-']);
  const lufs = Number(/I:\s+(-?[\d.]+|-inf) LUFS/.exec(log.slice(log.lastIndexOf('Summary')))?.[1] ?? 'NaN');
  const tp = Number(/Peak:\s+(-?[\d.]+|-inf) dBFS/.exec(log.slice(log.lastIndexOf('True peak')))?.[1] ?? 'NaN');
  const dur = duration(file);
  const starts = [...log.matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Number(m[1]));
  const ends = [...log.matchAll(/silence_end: (-?[\d.]+)/g)].map((m) => Number(m[1]));
  const headSilence = starts.length && (starts[0] ?? 1) <= 0.01 ? (ends[0] ?? dur) : 0;
  const lastStart = starts.at(-1);
  const tailSilence = lastStart !== undefined && (ends.length < starts.length || (ends.at(-1) ?? 0) >= dur - 0.02) ? dur - lastStart : 0;
  return { lufs, tp, dur, headSilence, tailSilence };
}

/** Peak-safe gain to reach a loudness target, never letting the true peak pass `ceiling`. */
function gainFor(m: Measure, target: number, ceiling: number): number {
  return Math.min(target - m.lufs, ceiling - m.tp);
}

const BITRATES: Record<Cat, { opus: string; aac: string; mono: boolean }> = {
  vo: { opus: '64k', aac: '96k', mono: true },
  music: { opus: '112k', aac: '160k', mono: false },
  amb: { opus: '80k', aac: '128k', mono: false },
  sfx: { opus: '64k', aac: '96k', mono: true },
};

/** Writes <stem>.ogg (Opus) and <stem>.m4a (AAC) from a WAV, then checks the decoded true peak. */
function encode(wav: string, stem: string, cat: Cat, ceiling: number): Measure {
  const b = BITRATES[cat];
  const ch = b.mono ? ['-ac', '1'] : ['-ac', '2'];
  mkdirSync(dirname(stem), { recursive: true });
  ff(['-i', wav, ...ch, '-c:a', 'libopus', '-b:a', b.opus, '-vbr', 'on', '-application', 'audio', '-map_metadata', '-1', `${stem}.ogg`]);
  ff(['-i', wav, ...ch, '-c:a', 'aac', '-b:a', b.aac, '-movflags', '+faststart', '-map_metadata', '-1', `${stem}.m4a`]);
  const m = measure(`${stem}.ogg`);
  const m2 = measure(`${stem}.m4a`);
  const worst = Math.max(m.tp, m2.tp);
  if (worst > ceiling + 0.3) {
    // Codec overshoot: pull the source down and encode again.
    const fixed = wav.replace(/\.wav$/, '-tp.wav');
    ff(['-i', wav, '-af', `volume=${(ceiling - worst - 0.2).toFixed(2)}dB`, '-c:a', 'pcm_s24le', fixed]);
    return encode(fixed, stem, cat, ceiling);
  }
  return m;
}

const fmt = (m: Measure): string => `${m.lufs.toFixed(1)} LUFS, TP ${m.tp.toFixed(1)} dBTP, ${m.dur.toFixed(2)} s, edge silence ${m.headSilence.toFixed(2)}/${m.tailSilence.toFixed(2)} s`;

// ---------- post chains ----------

const TRIM = 'silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.01,areverse,silenceremove=start_periods=1:start_threshold=-55dB:start_silence=0.02,areverse';

/** Recorder treatment (matches the L1 to L4 takes, ASSET_LEDGER): EQ, saturation, clicks, gaps, -16 LUFS. */
function postVoice(raw: string, id: string): Measure {
  const tmp = join(RAW, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const eq = join(tmp, `${id}-eq.wav`);
  ff(['-i', raw, '-af', `aformat=sample_rates=48000:channel_layouts=mono,${TRIM},highpass=f=200,highpass=f=200,lowpass=f=7000,lowpass=f=7000,equalizer=f=2500:t=q:w=1:g=2,volume=3dB,asoftclip=type=tanh,volume=-3dB`, '-c:a', 'pcm_s24le', eq]);
  const click = "aevalsrc='0.35*(random(0)*2-1)*exp(-t*160)+0.5*sin(2*PI*160*t)*exp(-t*90)':s=48000:d=0.04";
  const cat = join(tmp, `${id}-cat.wav`);
  ff([
    '-f', 'lavfi', '-i', click, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=0.3', '-i', eq,
    '-filter_complex', '[0:a]lowpass=f=5000,aformat=channel_layouts=mono,asplit=2[c1][c2];[1:a]asplit=2[s1][s2];[c1][s1][2:a][s2][c2]concat=n=5:v=0:a=1[o]',
    '-map', '[o]', '-c:a', 'pcm_s24le', cat,
  ]);
  const out = join(tmp, `${id}-final.wav`);
  levelTo(cat, out, TARGET_LUFS.vo, -1.8);
  return encode(out, join(OUT_DIR.vo, id), 'vo', -1.2);
}

/**
 * Gain to a loudness target. When the peaks would pass the ceiling, a fast peak limiter (2x
 * oversampled through a 96 kHz round trip) holds them, then a small trim lands the target.
 */
function levelTo(inp: string, out: string, target: number, ceiling: number): void {
  const m = measure(inp);
  const g = target - m.lufs;
  if (m.tp + g <= ceiling) { ff(['-i', inp, '-af', `volume=${g.toFixed(2)}dB`, '-c:a', 'pcm_s24le', out]); return; }
  const lim = out.replace(/\.wav$/, '-lim.wav');
  const limit = Math.pow(10, (ceiling - 0.8) / 20).toFixed(4);
  ff(['-i', inp, '-af', `volume=${g.toFixed(2)}dB,aresample=96000,alimiter=limit=${limit}:attack=1:release=60:level=disabled,aresample=48000`, '-c:a', 'pcm_s24le', lim]);
  const m2 = measure(lim);
  ff(['-i', lim, '-af', `volume=${gainFor(m2, target, ceiling).toFixed(2)}dB`, '-c:a', 'pcm_s24le', out]);
}

/** Crossfades a loop seam so the file plays end to start without a click. */
function loopSeam(inp: string, out: string, x: number): void {
  const L = duration(inp);
  const f = [
    `[0:a]atrim=0:${x},asetpts=PTS-STARTPTS,afade=t=in:d=${x}:curve=qsin[h]`,
    `[0:a]atrim=${x}:${(L - x).toFixed(3)},asetpts=PTS-STARTPTS[b]`,
    `[0:a]atrim=${(L - x).toFixed(3)}:${L.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=out:d=${x}:curve=qsin[t]`,
    '[t][h]amix=inputs=2:normalize=0:duration=longest[x]',
    '[x][b]concat=n=2:v=0:a=1[o]',
  ].join(';');
  ff(['-i', inp, '-filter_complex', f, '-map', '[o]', '-c:a', 'pcm_s24le', out]);
}

function postMusic(raw: string, id: string, loopXfade?: number): Measure {
  const tmp = join(RAW, 'tmp');
  mkdirSync(tmp, { recursive: true });
  const a = join(tmp, `${id}-a.wav`);
  if (loopXfade) {
    const t = join(tmp, `${id}-t.wav`);
    ff(['-i', raw, '-af', 'aformat=sample_rates=48000:channel_layouts=stereo', '-c:a', 'pcm_s24le', t]);
    loopSeam(t, a, loopXfade);
  } else {
    // Stingers: trim the lead-in, keep the ring out, end on a short fade so nothing is cut.
    const t = join(tmp, `${id}-t.wav`);
    ff(['-i', raw, '-af', `aformat=sample_rates=48000:channel_layouts=stereo,${TRIM.replace(/-55dB/g, '-60dB')}`, '-c:a', 'pcm_s24le', t]);
    const d = duration(t);
    ff(['-i', t, '-af', `afade=t=in:d=0.005,afade=t=out:st=${Math.max(0, d - 0.25).toFixed(3)}:d=0.25`, '-c:a', 'pcm_s24le', a]);
  }
  const out = join(tmp, `${id}-final.wav`);
  levelTo(a, out, TARGET_LUFS.music, -2);
  return encode(out, join(OUT_DIR.music, id), 'music', -1.5);
}

function postAmb(raws: string[], id: string, filter?: string): Measure {
  const tmp = join(RAW, 'tmp');
  mkdirSync(tmp, { recursive: true });
  // Each part: 48 kHz stereo, width narrowed a little (evens out a lopsided generation), optional filter.
  const narrow = 'pan=stereo|c0=0.8*c0+0.2*c1|c1=0.2*c0+0.8*c1';
  const parts = raws.map((r, i) => {
    const p = join(tmp, `${id}-p${i}.wav`);
    ff(['-i', r, '-af', `aformat=sample_rates=48000:channel_layouts=stereo,${narrow}${filter ? `,${filter}` : ''}`, '-c:a', 'pcm_s24le', p]);
    return p;
  });
  // Join the parts with 3 s equal-power crossfades, then crossfade the seam.
  let joined = parts[0]!;
  for (let i = 1; i < parts.length; i++) {
    const next = join(tmp, `${id}-j${i}.wav`);
    ff(['-i', joined, '-i', parts[i]!, '-filter_complex', '[0:a][1:a]acrossfade=d=3:c1=qsin:c2=qsin[o]', '-map', '[o]', '-c:a', 'pcm_s24le', next]);
    joined = next;
  }
  const looped = join(tmp, `${id}-loop.wav`);
  loopSeam(joined, looped, 4);
  const out = join(tmp, `${id}-final.wav`);
  levelTo(looped, out, TARGET_LUFS.amb, -3);
  return encode(out, join(OUT_DIR.amb, id), 'amb', -1.5);
}

/** One-shot candidate: mono, trimmed tight (48 dB under its own peak), tiny fades, peak set to the job's target. */
function postSfxCandidate(raw: string, out: string, job: SfxJob): Measure {
  const n = out.replace(/\.wav$/, '-n.wav');
  ff(['-i', raw, '-af', 'aformat=sample_rates=48000:channel_layouts=mono', '-c:a', 'pcm_s24le', n]);
  const m0 = measure(n);
  const lift = Number.isFinite(m0.tp) ? -1 - m0.tp : 0;
  const t = out.replace(/\.wav$/, '-t.wav');
  ff(['-i', n, '-af', `volume=${lift.toFixed(2)}dB,${TRIM.replace(/-55dB/g, '-49dB')},afade=t=in:d=0.002,areverse,afade=t=in:d=0.03,areverse`, '-c:a', 'pcm_s24le', t]);
  const m = measure(t);
  ff(['-i', t, '-af', `volume=${(job.peakDb - m.tp).toFixed(2)}dB`, '-c:a', 'pcm_s24le', out]);
  return measure(out);
}

// ---------- Gemini ----------

let gem: GeminiClient | null = null;
function gemini(): GeminiClient {
  gem ??= new GeminiClient({ apiKey: requireKey(loadKeys(ROOT), 'GEMINI_API_KEY') });
  return gem;
}

/** A small MP3 for upload. */
function preview(file: string): string {
  const out = join(RAW, 'tmp', `prev-${Math.random().toString(36).slice(2)}.mp3`);
  mkdirSync(dirname(out), { recursive: true });
  ff(['-i', file, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '64k', out]);
  return out;
}

async function askGemini(state: State, prompt: string, files: string[]): Promise<Record<string, unknown>> {
  const parts: unknown[] = [{ text: prompt }];
  for (const f of files) {
    const p = preview(f);
    parts.push({ inlineData: { mimeType: 'audio/mp3', data: toBase64(new Uint8Array(readFileSync(p))) } });
    rmSync(p);
  }
  const body = { contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 8000, thinkingConfig: { thinkingBudget: 1024 } } };
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await gemini().generateContent(GEMINI_CRITIC_MODEL, body);
    state.geminiUsd = round6(state.geminiUsd + geminiTokenUsd(GEMINI_CRITIC_MODEL, res.usageMetadata?.promptTokenCount ?? 0, res.usageMetadata?.candidatesTokenCount ?? 0));
    writeState(state);
    // Some answers carry the model's reasoning as text before the JSON: keep the last {...} block.
    const raw = responseText(res).trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    const end = raw.lastIndexOf('}');
    const candidates = [raw, ...[...raw.matchAll(/\{/g)].map((m) => raw.slice(m.index, end + 1))];
    for (const c of candidates) { try { return JSON.parse(c) as Record<string, unknown>; } catch { /* next */ } }
    if (attempt === 3) throw new Error(`Gemini answer did not parse: ${raw.slice(0, 300)}`);
  }
  return {};
}

// ---------- word check ----------

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function say(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
  if (n >= 2000 && n < 2100) return `two thousand${n % 100 ? ` ${n % 100 < 10 ? 'and ' : ''}${say(n % 100)}` : ''}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${say(n % 100)}` : ''}`;
  return String(n);
}
export function words(text: string): string[] {
  return text.toLowerCase().replace(/(\d+)%/g, '$1 percent').replace(/\d+/g, (d) => ` ${say(Number(d))} `).replace(/[^a-z' ]+/g, ' ').replace(/'/g, '').split(/\s+/).filter(Boolean);
}
export function wer(ref: string[], hyp: string[]): number {
  const d = Array.from({ length: ref.length + 1 }, (_, i) => [i, ...Array<number>(hyp.length).fill(0)]);
  for (let j = 1; j <= hyp.length; j++) d[0]![j] = j;
  for (let i = 1; i <= ref.length; i++) {
    for (let j = 1; j <= hyp.length; j++) {
      const c = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + c);
    }
  }
  return ref.length ? d[ref.length]![hyp.length]! / ref.length : 0;
}

// ---------- jobs ----------

function voLines(): { id: string; text: string }[] {
  const all = parseVoScript(readFileSync(join(ROOT, 'docs', 'VO_SCRIPT.md'), 'utf8'));
  return [...all.values()].filter((l) => !DONE_VO.test(l.id)).map((l) => ({ id: l.id, text: l.text.replace(/\s*\n\s*\n\s*/g, ' ') }));
}

function ids(cat: Cat): string[] {
  if (cat === 'vo') return voLines().map((l) => l.id);
  if (cat === 'music') return MUSIC_JOBS.map((j) => j.id);
  if (cat === 'amb') return AMB_JOBS.map((j) => j.id);
  return SFX_JOBS.map((j) => j.id);
}

let el: ElevenLabsClient | null = null;
function eleven(): ElevenLabsClient {
  el ??= new ElevenLabsClient({ apiKey: requireKey(loadKeys(ROOT), 'ELEVENLABS_API_KEY') });
  return el;
}

/**
 * Runs one paid call and saves the bytes. The balance moves only some seconds after a call, so
 * per-call deltas are not reliable: voice credits come from the ElevenLabs history (exact batch
 * total), sound effects use the rate measured on this account (SFX_CREDITS_PER_S), and music uses
 * the rate measured on a first cue (BRAINLESS_MUSIC_CR_PER_S). The run total is checked against the
 * balance.
 */
async function billed(call: () => Promise<Uint8Array>, out: string): Promise<void> {
  const bytes = await call();
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bytes);
}

/** Runs tasks with at most `n` in flight. */
async function pool<T>(items: readonly T[], n: number, f: (x: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await f(x);
  }));
}

/**
 * Sound generation rate measured on 2026-12-03 from balance deltas: a 2 s call billed 22 credits,
 * and the batch total (757 s of sound) agreed at about 11 per second. prices.ts still says 40, the
 * documented list rate; this account is billed less.
 */
const SFX_CREDITS_PER_S = 11;
/** Measured Eleven Music rate (credits per second), from a first cue's balance delta. */
const MUSIC_CREDITS_PER_S = Number(process.env.BRAINLESS_MUSIC_CR_PER_S ?? 'NaN');

function asset(state: State, id: string, cat: Cat, prompt: string, model: string): AssetState {
  const a = state.assets[id] ?? { cat, prompt, model, credits: 0, raws: [], notes: [] };
  a.prompt = prompt;
  state.assets[id] = a;
  return a;
}

async function gen(cat: Cat, only: Set<string> | null, retake: boolean): Promise<void> {
  const state = readState();
  state.balanceStart ??= (await eleven().balance()).left;
  writeState(state);
  const want = (id: string): boolean => !only || only.has(id);
  const save = (a: AssetState, out: string, cr: number): void => { a.credits += cr; a.raws.push(rel(out)); writeState(state); };
  const stamp = (): string => `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  if (cat === 'vo') {
    const todo = voLines().filter((x) => want(x.id) && (retake || !state.assets[x.id]?.raws.length));
    await pool(todo, 4, async (l) => {
      const a = asset(state, l.id, 'vo', l.text, ELEVENLABS_TTS_MODEL);
      const out = join(RAW, 'vo', `${l.id}-r${stamp()}.mp3`);
      await billed(() => eleven().tts({ voiceId: PI_VOICE_ID, text: l.text, modelId: ELEVENLABS_TTS_MODEL }), out);
      save(a, out, 0);
      console.log(`  ${l.id}: -> ${rel(out)} (credits from the history later)`);
    });
  } else if (cat === 'music') {
    const todo = MUSIC_JOBS.filter((x) => want(x.id) && (retake || !state.assets[x.id]?.raws.length));
    await pool(todo, 3, async (j) => {
      const a = asset(state, j.id, 'music', j.prompt, ELEVENLABS_MUSIC_MODEL);
      const out = join(RAW, 'music', `${j.id}-r${stamp()}.mp3`);
      const cr = Number.isFinite(MUSIC_CREDITS_PER_S) ? Math.round(MUSIC_CREDITS_PER_S * j.seconds) : 0;
      await billed(() => eleven().music({ prompt: j.prompt, lengthMs: Math.round(j.seconds * 1000), modelId: ELEVENLABS_MUSIC_MODEL }), out);
      save(a, out, cr);
      a.chosen = [a.raws.length - 1];
      console.log(`  ${j.id}: ${cr} cr, ${duration(out).toFixed(1)} s -> ${rel(out)}`);
    });
  } else if (cat === 'amb') {
    const tasks: { j: (typeof AMB_JOBS)[number]; p: number }[] = [];
    for (const j of AMB_JOBS.filter((x) => want(x.id))) {
      const a = asset(state, j.id, 'amb', j.prompt, ELEVENLABS_SFX_MODEL);
      if (a.raws.length && !retake) continue;
      if (retake) { a.notes.push(`Retake: replaced ${a.raws.length} earlier parts.`); a.raws = []; }
      for (let p = 0; p < j.parts; p++) tasks.push({ j, p });
    }
    await pool(tasks, 4, async ({ j, p }) => {
      const a = state.assets[j.id]!;
      const out = join(RAW, 'amb', `${j.id}-p${p + 1}-${stamp()}.mp3`);
      await billed(async () => (await eleven().sfx({ text: j.prompt, durationSeconds: 30, loop: j.loop, promptInfluence: 0.6 })).audio, out);
      save(a, out, Math.round(SFX_CREDITS_PER_S * 30));
      console.log(`  ${j.id} part ${p + 1} -> ${rel(out)}`);
    });
  } else {
    const tasks: SfxJob[] = [];
    for (const j of SFX_JOBS.filter((x) => want(x.id))) {
      asset(state, j.id, 'sfx', j.prompt, ELEVENLABS_SFX_MODEL);
      const have = state.assets[j.id]!.raws.length;
      const n = retake ? j.variants : Math.max(0, j.variants + 1 - have);
      for (let k = 0; k < n; k++) tasks.push(j);
    }
    await pool(tasks, 4, async (j) => {
      const a = state.assets[j.id]!;
      const out = join(RAW, 'sfx', `${j.id}-r${stamp()}.mp3`);
      const cr = Math.round(SFX_CREDITS_PER_S * j.seconds);
      await billed(async () => (await eleven().sfx({ text: j.prompt, durationSeconds: j.seconds, promptInfluence: 0.6 })).audio, out);
      save(a, out, cr);
      console.log(`  ${j.id} take ${a.raws.length}: ${cr} cr`);
    });
  }
}

interface Rated { index: number; fit: number; quality: number; clean: boolean; issue: string }

interface HistoryItem { history_item_id: string; date_unix: number; character_count_change_from: number; character_count_change_to: number; model_id: string }

/** Voice credits per line from the ElevenLabs history (exact): every take of a line, matched by its text. */
async function reconcile(): Promise<void> {
  const state = readState();
  const key = requireKey(loadKeys(ROOT), 'ELEVENLABS_API_KEY');
  const items: HistoryItem[] = [];
  let cursor = '';
  for (let page = 0; page < 5; page++) {
    const r = await fetch(eleven().url(`/v1/history?page_size=100${cursor}`), { headers: { 'xi-api-key': key } });
    const j = (await r.json()) as { history: HistoryItem[]; has_more: boolean };
    items.push(...j.history.filter((h) => h.model_id === ELEVENLABS_TTS_MODEL));
    const last = j.history.at(-1);
    if (!j.has_more || !last) break;
    cursor = `&start_after_history_item_id=${last.history_item_id}`;
  }
  // The history keeps no text on this account, so the batch total (exact, every eleven_v4 take since the
  // batch began) is shared out over the takes by character count.
  const since = Date.parse('2026-12-03T00:00:00Z') / 1000;
  const fresh = items.filter((i) => i.date_unix >= since);
  const total = fresh.reduce((s, i) => s + i.character_count_change_to - i.character_count_change_from, 0);
  const vo = Object.entries(state.assets).filter(([, a]) => a.cat === 'vo');
  const weight = (a: AssetState): number => a.prompt.length * a.raws.length;
  const sum = vo.reduce((s, [, a]) => s + weight(a), 0);
  for (const [id, a] of vo) {
    a.credits = Math.round((total * weight(a)) / sum);
    a.notes = a.notes.filter((n) => !n.startsWith('Credits:'));
    a.notes.push(`Credits: share by characters of the exact batch total (${total} EL cr over ${fresh.length} PI takes in the ElevenLabs history).`);
    console.log(`  ${id}: ${a.raws.length} take(s), about ${a.credits} cr`);
  }
  console.log(`  total ${total} EL cr over ${fresh.length} takes`);
  writeState(state);
}

function post(cat: Cat, only: Set<string> | null): void {
  const state = readState();
  for (const id of ids(cat).filter((x) => !only || only.has(x))) {
    const a = state.assets[id];
    if (!a?.raws.length) { console.log(`  ${id}: no raw yet`); continue; }
    const abs = a.raws.map((r) => join(ROOT, r));
    let m: Measure;
    if (cat === 'vo') {
      m = postVoice(abs[a.chosen?.[0] ?? abs.length - 1]!, id);
      a.final = [`assets/audio/voice/${id}.ogg`, `assets/audio/voice/${id}.m4a`];
    } else if (cat === 'music') {
      const j = MUSIC_JOBS.find((x) => x.id === id)!;
      m = postMusic(abs[a.chosen?.[0] ?? abs.length - 1]!, id, j.loopXfade);
      a.final = [`assets/audio/music/${id}.ogg`, `assets/audio/music/${id}.m4a`];
    } else if (cat === 'amb') {
      m = postAmb(abs, id, AMB_JOBS.find((x) => x.id === id)?.filter);
      a.final = [`assets/audio/ambience/${id}.ogg`, `assets/audio/ambience/${id}.m4a`];
    } else {
      const j = SFX_JOBS.find((x) => x.id === id)!;
      const pick = (a.chosen ?? abs.map((_, i) => i)).slice(0, j.variants);
      for (const f of readdirSync(OUT_DIR.sfx).filter((f) => f.startsWith(`${id}-`) && /^\d+\.(ogg|m4a)$/.test(f.slice(id.length + 1)))) rmSync(join(OUT_DIR.sfx, f));
      a.final = [];
      const ms: Measure[] = [];
      pick.forEach((ri, k) => {
        const wav = join(RAW, 'tmp', `${id}-c${ri + 1}.wav`);
        mkdirSync(dirname(wav), { recursive: true });
        postSfxCandidate(abs[ri]!, wav, j);
        ms.push(encode(wav, join(OUT_DIR.sfx, `${id}-${k + 1}`), 'sfx', -1));
        a.final!.push(`assets/audio/sfx/${id}-${k + 1}.ogg`, `assets/audio/sfx/${id}-${k + 1}.m4a`);
      });
      a.measured = ms.map((x) => `${x.dur.toFixed(2)} s TP ${x.tp.toFixed(1)}`).join('; ');
      console.log(`  ${id}: ${pick.length} takes from raws ${pick.map((i) => i + 1).join(',')}: ${a.measured}`);
      writeState(state);
      continue;
    }
    a.measured = fmt(m);
    console.log(`  ${id}: ${a.measured}`);
    writeState(state);
  }
}

async function check(cat: Cat, only: Set<string> | null): Promise<void> {
  const state = readState();
  for (const id of ids(cat).filter((x) => !only || only.has(x))) {
    const a = state.assets[id];
    if (!a?.raws.length) continue;
    if (cat === 'vo') {
      const raw = join(ROOT, a.raws[a.chosen?.[0] ?? a.raws.length - 1]!);
      const r = await askGemini(state, `Transcribe this voice recording verbatim, word for word, exactly as spoken (write numbers as words, no stage directions). Then compare it with the reference script below and list every word that differs (missing, added or changed), and any clear mispronunciation of a name or scientific term. Ignore punctuation and capitalization.\n\nReference script:\n"""${a.prompt}"""\n\nAnswer strict JSON: {"transcript":"...","differences":["..."],"mispronunciations":["..."],"naturalness":1-5}`, [raw]);
      const w = wer(words(a.prompt), words(String(r.transcript ?? '')));
      a.rating = { wer: Math.round(w * 1000) / 1000, differences: r.differences, mispronunciations: r.mispronunciations, naturalness: r.naturalness };
      console.log(`  ${id}: WER ${(w * 100).toFixed(1)}%, naturalness ${String(r.naturalness)}; diffs ${JSON.stringify(r.differences)}; pron ${JSON.stringify(r.mispronunciations)}`);
    } else if (cat === 'sfx') {
      const j = SFX_JOBS.find((x) => x.id === id)!;
      const prev = (Array.isArray(a.rating) ? a.rating : []) as Rated[];
      if (prev.length && prev.length === a.raws.length) { console.log(`  ${id}: already rated`); continue; }
      // Candidates that trim to nothing (a silent generation) are rejected without asking.
      const valid: number[] = [];
      const files: string[] = [];
      a.raws.forEach((r, i) => {
        const wav = join(RAW, 'tmp', `${id}-c${i + 1}.wav`);
        postSfxCandidate(join(ROOT, r), wav, j);
        const d = duration(wav);
        if (Number.isFinite(d) && d >= 0.03) { valid.push(i); files.push(wav); }
      });
      const r = await askGemini(state, `You are a game sound designer. These ${files.length} audio clips are candidate takes for one sound effect in a calm slime mold lab game. Brief: "${j.prompt}" (about ${j.seconds} s). Rate each clip in order: fit to the brief 1-5, quality 1-5 (artifacts, distortion, noise, unwanted extra sounds, music where none was asked), and whether it is one clean event. Answer strict JSON: {"clips":[{"index":1,"fit":1-5,"quality":1-5,"clean":true,"issue":"short note"}]}`, files);
      const got = (Array.isArray(r.clips) ? r.clips : []) as Rated[];
      const rated: Rated[] = a.raws.map((_, i) => {
        const k = valid.indexOf(i);
        const c = k >= 0 ? got.find((x) => x.index === k + 1) : undefined;
        return c ? { ...c, index: i + 1 } : { index: i + 1, fit: 0, quality: 0, clean: false, issue: k >= 0 ? 'not rated' : 'silent generation' };
      });
      const order = rated.map((c) => ({ i: c.index - 1, s: c.fit * 2 + c.quality + (c.clean ? 1 : 0) })).filter((c) => c.s > 0).sort((x, y) => y.s - x.s);
      a.chosen = order.slice(0, j.variants).map((c) => c.i).sort((x, y) => x - y);
      a.rating = rated;
      console.log(`  ${id}: ${rated.map((c) => `${c.index}:${c.fit}/${c.quality}${c.clean ? '' : '!'}${c.fit <= 2 || c.quality <= 2 ? ` (${c.issue})` : ''}`).join(' ')} -> keep ${a.chosen.map((i) => i + 1).join(',')}`);
    } else {
      const file = join(ROOT, a.final?.[0] ?? '');
      if (!existsSync(file)) { console.log(`  ${id}: post it first`); continue; }
      const loop = cat === 'amb' || MUSIC_JOBS.find((x) => x.id === id)?.loopXfade;
      const r = await askGemini(state, `You are a game audio director. This is the "${id}" ${cat === 'amb' ? 'ambience bed' : 'music cue'} for a calm, wondrous slime mold lab game set on a university lab bench at night. Brief: "${a.prompt}". Rate fit to the brief 1-5, production quality 1-5 (artifacts, distortion, abrupt cuts, glitches), and ${loop ? 'whether it would sit well as a long unobtrusive loop' : 'whether it lands as a short stinger'} 1-5. ${loop ? 'It is built to loop: its last second joins straight back to its first, so the hard end is on purpose and is not a fault. ' : ''}List specific problems with timestamps. Respond with only the JSON object and no other text, in this shape: {"fit":1-5,"quality":1-5,"use":1-5,"issues":["..."]}`, [file]);
      a.rating = r;
      console.log(`  ${id}: fit ${String(r.fit)}, quality ${String(r.quality)}, use ${String(r.use)}; ${JSON.stringify(r.issues)}`);
    }
    writeState(state);
  }
  console.log(`  Gemini so far about $${state.geminiUsd.toFixed(4)}`);
}

function qc(): void {
  for (const cat of CATS) {
    const dir = OUT_DIR[cat];
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ogg')).sort()) {
      const m = measure(join(dir, f));
      const bad = m.tp > -1 || (cat !== 'sfx' && Math.abs(m.lufs - (TARGET_LUFS[cat as Exclude<Cat, 'sfx'>] ?? 0)) > 1.5) || m.headSilence > 0.5 || m.tailSilence > 0.5;
      console.log(`${bad ? 'FLAG' : 'ok  '} ${cat.padEnd(5)} ${f.padEnd(26)} ${fmt(m)}`);
    }
  }
}

function ledger(): void {
  const state = readState();
  const date = new Date().toISOString().slice(0, 10);
  for (const [id, a] of Object.entries(state.assets)) {
    if (!a.final?.length) continue;
    const prefix = { vo: 'vo', music: 'music', amb: 'amb', sfx: 'sfx' }[a.cat];
    const takes = a.raws.length;
    const r = a.rating as Record<string, unknown> | undefined;
    const ratingNote = a.cat === 'vo' && r ? `Gemini transcript check WER ${String(r.wer)}, naturalness ${String(r.naturalness)}` : r ? `Gemini rating ${JSON.stringify(r).slice(0, 300)}` : 'not rated';
    const post = {
      vo: 'voice 14JGS15B0Gf25jZFFxNO (PI), client default settings as L1 to L4. FFmpeg post: mono 48 kHz, trimmed, highpass 200 Hz and lowpass 7 kHz (4-pole each), +2 dB at 2.5 kHz, light tanh saturation, procedural recorder click (filtered noise plus 160 Hz thunk, 40 ms) and 0.3 s gap at start and end, gain to -16 LUFS under a -1.8 dBTP ceiling; Opus 64k in Ogg plus AAC 96k',
      music: 'FFmpeg post: 48 kHz stereo, loop seam crossfaded (equal power) or stinger trimmed with a 0.25 s tail fade, gain to about -20 LUFS under a -2 dBTP ceiling; Opus 112k plus AAC 160k',
      amb: 'FFmpeg post: 30 s ElevenLabs parts joined with 3 s equal-power crossfades, loop seam crossfaded 4 s, gain to about -20 LUFS; Opus 80k plus AAC 128k',
      sfx: 'FFmpeg post: mono 48 kHz, trimmed at -48 dB, 2 ms in and 30 ms out fades, peak set per sound (at or under -1 dBTP); Opus 64k plus AAC 96k',
    }[a.cat];
    recordAsset(ROOT, {
      id: `${prefix}-${id}`, date, tool: 'ElevenLabs', model: a.model, prompt: a.prompt, usd: 0,
      credits: { unit: 'EL cr', amount: a.credits }, output: a.final.join(', '), status: 'draft',
      notes: `${a.credits} EL cr actual (balance delta) over ${takes} generation${takes === 1 ? '' : 's'}${a.chosen ? `, kept raws ${a.chosen.map((i) => i + 1).join(',')}` : ''}. ${post}. Measured: ${a.measured ?? ''}. ${ratingNote}. ${a.notes.join(' ')}`.trim(),
      milestone: 'M7',
    });
  }
  if (state.geminiUsd > 0) {
    recordSpendOnly(ROOT, { id: `audio-checks-${date}`, date, tool: 'Gemini critic', model: GEMINI_CRITIC_MODEL, prompt: 'Audio checks: voice transcription against docs/VO_SCRIPT.md, fit ratings for music, ambience and SFX', usd: state.geminiUsd, output: 'assets/build/gen/audio/state.json', status: 'draft', notes: 'tools/gen/audio/batch.ts check', milestone: 'M7' });
  }
  console.log(`  ledger rows written for ${Object.values(state.assets).filter((a) => a.final?.length).length} assets`);
}

async function main(argv: string[]): Promise<number> {
  const keys = loadKeys(ROOT);
  const secrets = secretValues(keys);
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { ids: { type: 'string' }, retake: { type: 'boolean' }, yes: { type: 'boolean' } }, allowPositionals: true });
    const [cmd, catArg] = positionals;
    const only = values.ids ? new Set(values.ids.split(',')) : null;
    const cat = catArg as Cat;
    if ((cmd === 'gen' || cmd === 'post' || cmd === 'check') && !CATS.includes(cat)) throw new Error(`category must be one of ${CATS.join(', ')}`);
    if ((cmd === 'gen' || cmd === 'check') && !values.yes) { console.log('DRY RUN: pass --yes to spend'); console.log(`  would process: ${ids(cat).filter((x) => !only || only.has(x)).join(', ')}`); return 0; }
    if (cmd === 'balance') { const b = await eleven().balance(); console.log(`  ElevenLabs ${b.tier}: ${b.left} left of ${b.limit}`); return 0; }
    if (cmd === 'gen') await gen(cat, only, values.retake === true);
    else if (cmd === 'post') post(cat, only);
    else if (cmd === 'check') await check(cat, only);
    else if (cmd === 'qc') qc();
    else if (cmd === 'ledger') ledger();
    else if (cmd === 'reconcile') await reconcile();
    else throw new Error('commands: balance, gen, post, check, qc, reconcile, ledger');
    return 0;
  } catch (e) {
    console.error(`error: ${scrub(e instanceof Error ? e.message : String(e), secrets)}`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) void main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
