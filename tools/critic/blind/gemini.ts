// Blind video critic (Gemini). For each tour video of a round (qa/video/<round>/<tour>.mp4, made by
// npm run qa:film) it uploads the MP4 and that tour's stills through the Files API, asks the model to
// score rubric v1 as strict JSON (one retry on a bad answer), deletes the uploads, and writes
// qa/critic/<round>/gemini.json and summary.md. The critic is told only what a store page would show.
//
//   npm run critic:blind -- --round r00 --max-usd 3 [--tours menu,level] [--model M] [--dry-run]
//   npm run critic:blind -- --round r00 --claude-file <answer.json>   (records the Claude critic's answer)
//
// --max-usd is enforced before every call from the token estimate (worst case: the whole output cap).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GeminiClient, responseText } from '../../gen/clients/gemini.js';
import type { GeminiResponse } from '../../gen/clients/gemini.js';
import { GEMINI_BLIND_MODEL } from '../../gen/config.js';
import type { FetchLike, Sleep } from '../../gen/http.js';
import { scrub } from '../../gen/http.js';
import { loadKeys, repoRoot, requireKey, secretValues } from '../../gen/keys.js';
import type { Keys } from '../../gen/keys.js';
import { recordSpendOnly } from '../../gen/ledger.js';
import { round6 } from '../../gen/prices.js';
import { BLIND_MAX_OUTPUT_TOKENS, BLIND_THINKING_BUDGET, estimateCallUsd, estimateInputTokens, guardCall, usageUsd } from './cost.js';
import { GeminiFilesClient } from './files.js';
import type { GeminiFile } from './files.js';
import { formatSummary } from './report.js';
import type { CriticRound, TourScore } from './report.js';
import { RUBRIC_VERSION, blindInstructions, tourBlurb } from './rubric.js';
import { BlindParseError, meanScores, parseBlindJson } from './validate.js';

export interface BlindDeps {
  root?: string;
  fetch?: FetchLike;
  sleep?: Sleep;
  log?: (line: string) => void;
  now?: () => Date;
  keys?: Keys;
  /** Video length in seconds (default: ffprobe). */
  probe?: (path: string) => number;
  commit?: string;
}

const TOUR_ORDER = ['menu', 'level', 'sandbox', 'maplab', 'blob'];

const mmss = (s: number): string => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.round(s % 60)).padStart(2, '0')}`;

export function tourPrompt(tour: string, durationS: number, stills: readonly string[]): string {
  return `${blindInstructions(true)}

This footage: tour "${tour}", ${mmss(durationS)} long: ${tourBlurb(tour)}. It is a real-time screen recording of the game at 1920x1080 with the game's own sound, unedited. ${stills.length ? `After the video come ${stills.length} full-resolution screenshots from the same session, each introduced by its file name: ${stills.join(', ')}.` : ''} Use "${tour} mm:ss" or a still's file name for "where".`;
}

export function blindBody(prompt: string, video: GeminiFile, stills: ReadonlyArray<{ name: string; file: GeminiFile }>, withThinking = true): Record<string, unknown> {
  const parts: unknown[] = [{ text: prompt }, { fileData: { mimeType: video.mimeType || 'video/mp4', fileUri: video.uri } }];
  for (const s of stills) parts.push({ text: `Still: ${s.name}` }, { fileData: { mimeType: s.file.mimeType || 'image/png', fileUri: s.file.uri } });
  return {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      maxOutputTokens: BLIND_MAX_OUTPUT_TOKENS,
      temperature: 0.4,
      ...(withThinking ? { thinkingConfig: { thinkingBudget: BLIND_THINKING_BUDGET } } : {}),
    },
  };
}

function ffprobeSeconds(path: string): number {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path], { encoding: 'utf8' });
  const s = Number(out.trim());
  if (!(s > 0)) throw new Error(`ffprobe could not read the length of ${path}`);
  return s;
}

function gitCommit(root: string): string {
  try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

export function listTours(videoDir: string, only?: readonly string[]): string[] {
  if (!existsSync(videoDir)) throw new Error(`no videos for this round: ${videoDir} (run npm run qa:film first)`);
  const have = readdirSync(videoDir).filter((f) => f.endsWith('.mp4')).map((f) => f.slice(0, -4));
  const tours = (only ?? have).filter((t) => have.includes(t));
  const missing = (only ?? []).filter((t) => !have.includes(t));
  if (missing.length) throw new Error(`no video for tour(s): ${missing.join(', ')}`);
  return tours.sort((a, b) => (TOUR_ORDER.indexOf(a) + 99) % 99 - (TOUR_ORDER.indexOf(b) + 99) % 99 || a.localeCompare(b));
}

export function stillsFor(stillsDir: string, tour: string): string[] {
  if (!existsSync(stillsDir)) return [];
  return readdirSync(stillsDir).filter((f) => f.startsWith(`${tour}-`) && f.endsWith('.png')).sort();
}

const HELP = `BRAINLESS blind video critic (Gemini). Spends cash unless --dry-run.

  --round R          round id, for example r00 (required)
  --max-usd N        cash cap for this run (default 3), checked before every call
  --tours a,b        only these tours (default: every MP4 in qa/video/<round>)
  --model M          Gemini model (default ${GEMINI_BLIND_MODEL}, from tools/gen/config.ts)
  --dry-run          estimate only, no key read, no network
  --claude-file F    validate the Claude critic's answer file and record it as qa/critic/<round>/claude.json`;

const OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  round: { type: 'string' },
  'max-usd': { type: 'string' },
  tours: { type: 'string' },
  model: { type: 'string' },
  'dry-run': { type: 'boolean' },
  'claude-file': { type: 'string' },
} as const;

function readRound(path: string): CriticRound | null {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as CriticRound) : null;
}

/** Validates the Claude critic's answer ({"<tour>": <answer>, ...}) and writes claude.json plus summary.md. */
export function recordClaude(root: string, round: string, file: string, now: Date, commit: string): CriticRound {
  const raw = JSON.parse(readFileSync(resolve(root, file), 'utf8')) as Record<string, unknown>;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new BlindParseError('Claude answer must be an object keyed by tour');
  const tours: TourScore[] = Object.entries(raw).map(([tour, ans]) => {
    try { return { tour, result: parseBlindJson(JSON.stringify(ans), { canHear: false }) }; } catch (e) {
      throw new BlindParseError(`${tour}: ${e instanceof Error ? e.message : String(e)}`);
    }
  });
  if (!tours.length) throw new BlindParseError('Claude answer has no tours');
  const r: CriticRound = { critic: 'claude', round, date: now.toISOString().slice(0, 10), commit, rubric: RUBRIC_VERSION, model: 'claude (subagent, contact sheets)', tours, mean: meanScores(tours.map((t) => t.result)), totalUsd: 0, skipped: [] };
  const dir = resolve(root, 'qa/critic', round);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'claude.json'), `${JSON.stringify(r, null, 2)}\n`);
  writeFileSync(join(dir, 'summary.md'), formatSummary(round, readRound(join(dir, 'gemini.json')), r));
  return r;
}

/** Runs the critic and returns the exit code: 0 ok, 1 error, 2 stopped by the cap before any call. */
export async function runBlind(argv: string[], deps: BlindDeps = {}): Promise<number> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const root = deps.root ?? repoRoot();
  const now = deps.now ?? (() => new Date());
  let secrets: string[] = [];
  const uploaded: string[] = [];
  let files: GeminiFilesClient | null = null;
  try {
    const { values: flags } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: false });
    if (flags.help || !flags.round) { log(HELP); return flags.help ? 0 : 1; }
    const round = flags.round;
    if (!/^[\w.-]+$/.test(round)) throw new Error('--round must be a plain name like r00');
    const commit = deps.commit ?? gitCommit(root);
    if (flags['claude-file']) {
      const r = recordClaude(root, round, flags['claude-file'], now(), commit);
      log(`recorded the Claude critic for ${round}: overall mean ${r.mean.overall} over ${r.tours.length} tour(s)`);
      return 0;
    }
    const cap = flags['max-usd'] === undefined ? 3 : Number(flags['max-usd']);
    if (!(cap > 0)) throw new Error('--max-usd must be a positive number');
    const model = flags.model ?? GEMINI_BLIND_MODEL;
    const videoDir = resolve(root, 'qa/video', round);
    const tours = listTours(videoDir, flags.tours?.split(',').map((t) => t.trim()).filter(Boolean));
    if (!tours.length) throw new Error(`no tour videos in qa/video/${round}`);
    const probe = deps.probe ?? ffprobeSeconds;
    const plan = tours.map((tour) => {
      const video = join(videoDir, `${tour}.mp4`);
      const stills = stillsFor(join(videoDir, 'stills'), tour);
      const durationS = probe(video);
      const prompt = tourPrompt(tour, durationS, stills);
      const callUsd = estimateCallUsd(model, estimateInputTokens(durationS, stills.length, prompt.length));
      return { tour, video, stills, durationS, prompt, callUsd };
    });
    const estimate = round6(plan.reduce((s, p) => s + p.callUsd, 0));
    log(`${flags['dry-run'] ? 'DRY RUN' : 'SPEND RUN'}: ${model}, round ${round}, ${plan.length} tour(s), cap $${cap}`);
    for (const p of plan) log(`  ${p.tour}: ${mmss(p.durationS)}, ${p.stills.length} still(s), worst case $${p.callUsd.toFixed(4)} per attempt`);
    log(`  worst case without retries $${estimate.toFixed(4)}`);
    const first = guardCall(0, plan[0]!.callUsd, cap);
    if (!first.ok) { log(`  gate: stops: ${first.reason}`); return 2; }
    if (flags['dry-run']) return 0;

    const keys = deps.keys ?? loadKeys(root);
    const apiKey = requireKey(keys, 'GEMINI_API_KEY');
    secrets = secretValues(keys);
    const opt = { apiKey, ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}) };
    const client = new GeminiClient(opt);
    files = new GeminiFilesClient(opt);
    let spent = 0;
    let thinking = true;
    const scored: TourScore[] = [];
    const skipped: Array<{ tour: string; reason: string }> = [];
    for (const p of plan) {
      const g = guardCall(spent, p.callUsd, cap);
      if (!g.ok) { skipped.push({ tour: p.tour, reason: g.reason }); log(`  ${p.tour}: skipped: ${g.reason}`); continue; }
      log(`  ${p.tour}: uploading ${basename(p.video)} and ${p.stills.length} still(s)`);
      const video = await files.upload(new Uint8Array(readFileSync(p.video)), 'video/mp4', `brainless-${round}-${p.tour}`);
      uploaded.push(video.name);
      const stillFiles: Array<{ name: string; file: GeminiFile }> = [];
      for (const s of p.stills) {
        const f = await files.upload(new Uint8Array(readFileSync(join(videoDir, 'stills', s))), 'image/png', `brainless-${round}-${s}`);
        uploaded.push(f.name);
        stillFiles.push({ name: s, file: f });
      }
      const active = await files.waitActive(video);
      for (const s of stillFiles) s.file = await files.waitActive(s.file);
      let attempts = 0;
      let input = 0;
      let output = 0;
      let usd = 0;
      let result = null;
      let lastErr = '';
      while (attempts < 2 && !result) {
        if (attempts > 0) {
          const g2 = guardCall(spent, p.callUsd, cap);
          if (!g2.ok) { lastErr += `; retry skipped: ${g2.reason}`; break; }
        }
        attempts++;
        let res: GeminiResponse;
        try {
          res = await client.generateContent(model, blindBody(p.prompt, active, stillFiles, thinking));
        } catch (e) {
          // Some models refuse a thinking budget; drop it once and go on without.
          const msg = e instanceof Error ? e.message : String(e);
          if (thinking && /thinking/i.test(msg)) { thinking = false; attempts--; log('  the model refused thinkingConfig; going on without it'); continue; }
          throw e;
        }
        const u = usageUsd(model, res.usageMetadata);
        input += u.input; output += u.output; usd = round6(usd + u.usd); spent = round6(spent + u.usd);
        try {
          result = parseBlindJson(responseText(res), { canHear: true });
        } catch (e) {
          if (!(e instanceof BlindParseError)) throw e;
          lastErr = e.message;
          log(`  ${p.tour}: bad answer (${e.message})${attempts < 2 ? ', retrying once' : ''}`);
        }
      }
      for (const n of [video.name, ...stillFiles.map((s) => s.file.name)]) {
        await files.remove(n).catch(() => log(`  could not delete ${n} (it expires on its own in 48 hours)`));
        uploaded.splice(uploaded.indexOf(n), 1);
      }
      if (!result) { skipped.push({ tour: p.tour, reason: `no valid answer: ${lastErr}` }); continue; }
      scored.push({ tour: p.tour, result, video: `qa/video/${round}/${p.tour}.mp4`, durationS: Math.round(p.durationS * 10) / 10, stills: p.stills, usage: { input, output, usd }, attempts });
      log(`  ${p.tour}: overall ${result.overall}, ${Object.entries(result.scores).map(([k, v]) => `${k} ${v ?? 'n/a'}`).join(', ')}; ${result.issues.length} issue(s), $${usd.toFixed(4)}`);
    }
    if (!scored.length) throw new Error(`no tour was scored (${skipped.map((s) => `${s.tour}: ${s.reason}`).join('; ')})`);
    const date = now().toISOString().slice(0, 10);
    const r: CriticRound = { critic: 'gemini', round, date, commit, rubric: RUBRIC_VERSION, model, tours: scored, mean: meanScores(scored.map((t) => t.result)), totalUsd: spent, skipped };
    const outDir = resolve(root, 'qa/critic', round);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'gemini.json'), `${JSON.stringify(r, null, 2)}\n`);
    writeFileSync(join(outDir, 'summary.md'), formatSummary(round, r, readRound(join(outDir, 'claude.json'))));
    recordSpendOnly(root, {
      id: `critic-blind-${round}-${now().toISOString().replace(/[:.]/g, '-')}`,
      date,
      tool: 'Gemini blind critic',
      model,
      prompt: `blind video critic, round ${round}, rubric ${RUBRIC_VERSION}`,
      usd: spent,
      output: `qa/critic/${round}/gemini.json`,
      status: 'draft',
      notes: `${scored.length} tour(s): ${scored.map((t) => t.tour).join(', ')}`,
    });
    log(`  wrote qa/critic/${round}/gemini.json and summary.md; overall mean ${r.mean.overall}; spent about $${spent.toFixed(4)}`);
    return 0;
  } catch (e) {
    console.error(`error: ${scrub(e instanceof Error ? e.message : String(e), secrets)}`);
    return 1;
  } finally {
    if (files) for (const n of uploaded) await files.remove(n).catch(() => undefined);
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  void runBlind(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
