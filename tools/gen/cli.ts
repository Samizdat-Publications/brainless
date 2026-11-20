// Asset generation CLI. Dry run is the default everywhere: without --yes it prints what it
// would call and the estimated cost, reads no key and makes no network call.
//
//   npm run gen -- <tool> <command> [flags]
//   npm run gen -- gemini image --id bg-lab-01 --prompt "..." --milestone M2
//   npm run gen -- gemini image --id bg-lab-01 --prompt "..." --milestone M2 --yes
//
// Spend rules: Gemini is cash and is capped per milestone (config.ts) or by --max-usd.
// Meshy and ElevenLabs are prepaid credits, tracked as credits. Every real call writes a
// row to assets/ledger.json and mirrors it into ASSET_LEDGER.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { evaluateGate } from './budget.js';
import { GEMINI_IMAGE_MODEL, MESHY_MODEL, ELEVENLABS_MUSIC_MODEL, ELEVENLABS_SFX_MODEL, ELEVENLABS_TTS_MODEL, ELEVENLABS_VOICE_DESIGN_MODEL } from './config.js';
import { ElevenLabsClient } from './clients/elevenlabs.js';
import { GeminiClient } from './clients/gemini.js';
import { MeshyClient } from './clients/meshy.js';
import { SketchfabClient } from './clients/sketchfab.js';
import type { FetchLike, Sleep } from './http.js';
import { scrub } from './http.js';
import type { Keys } from './keys.js';
import { loadKeys, repoRoot, requireKey, secretValues } from './keys.js';
import type { LedgerEntry, VoiceRow } from './ledger.js';
import { readLedger, recordAsset, recordVoice } from './ledger.js';
import type { Cost } from './prices.js';
import {
  FREE_COST,
  elMusicCost,
  elSfxCost,
  elTtsCost,
  elVoiceDesignCost,
  formatCost,
  geminiImageCost,
  meshyImageTo3dCost,
  meshyRemeshCost,
  meshyRetextureCost,
} from './prices.js';

export interface CliDeps {
  root?: string;
  fetch?: FetchLike;
  sleep?: Sleep;
  log?: (line: string) => void;
  now?: () => Date;
  /** Tests inject keys so no .env is read. */
  keys?: Keys;
}

class UsageError extends Error {}

const HELP = `BRAINLESS asset generation (dry run by default; --yes spends)

Usage: npm run gen -- <tool> <command> [flags]

  gemini image         --id ID --prompt TEXT [--aspect 16:9] [--size 1K] [--ref FILE]... [--model M]
  meshy image-to-3d    --id ID --image FILE [--polycount 40000] [--no-texture]
  meshy remesh         --id ID --task TASK_ID [--polycount 20000]
  meshy retexture      --id ID (--task TASK_ID | --model-url URL) --style TEXT
  meshy balance
  sketchfab info       --uid UID
  sketchfab download   --id ID --uid UID
  elevenlabs voice-design --id ID --description TEXT [--text SAMPLE]
  elevenlabs voice-save   --name NAME --description TEXT --preview GENERATED_ID --role ROLE
  elevenlabs tts       --id ID --voice VOICE_ID --text TEXT
  elevenlabs sfx       --id ID --prompt TEXT [--seconds N] [--loop]
  elevenlabs music     --id ID --prompt TEXT --length-s N
  elevenlabs balance

Common flags:
  --yes            actually call the API (default is a dry run)
  --max-usd N      cash cap for this call (overrides the milestone ceiling)
  --milestone Mx   milestone label for the ledger and its cash ceiling (M2 40, M4 30, M5 15, M8 25)
  --out PATH       output file (default assets/build/gen/<id>.<ext>)
  --notes TEXT     note for the ledger row
  --help           this text

Keys come from this repo's .env (GEMINI_API_KEY, MESHY_API_KEY, ELEVENLABS_API_KEY,
SKETCHFAB_TOKEN) or the environment. Values are never printed.`;

const OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  yes: { type: 'boolean' },
  'max-usd': { type: 'string' },
  milestone: { type: 'string' },
  id: { type: 'string' },
  prompt: { type: 'string' },
  out: { type: 'string' },
  notes: { type: 'string' },
  model: { type: 'string' },
  aspect: { type: 'string' },
  size: { type: 'string' },
  ref: { type: 'string', multiple: true },
  image: { type: 'string' },
  task: { type: 'string' },
  'model-url': { type: 'string' },
  polycount: { type: 'string' },
  style: { type: 'string' },
  'no-texture': { type: 'boolean' },
  uid: { type: 'string' },
  voice: { type: 'string' },
  text: { type: 'string' },
  description: { type: 'string' },
  name: { type: 'string' },
  preview: { type: 'string' },
  role: { type: 'string' },
  seconds: { type: 'string' },
  loop: { type: 'boolean' },
  'length-s': { type: 'string' },
} as const;

type Flags = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>['values'];

interface OutFile {
  path: string;
  bytes: Uint8Array;
}

interface Outcome {
  files: OutFile[];
  /** Ledger row fields beyond cost. Omit for free reads that make no asset. */
  asset?: { id: string; tool: string; model: string; prompt: string; seed?: string | number; notes: string };
  voice?: VoiceRow;
  lines?: string[];
}

interface Ctx {
  root: string;
  fetch: FetchLike | undefined;
  sleep: Sleep | undefined;
  log: (line: string) => void;
  now: () => Date;
}

interface Plan {
  /** Plain description of the calls, shown on every run. */
  describe: string[];
  cost: Cost;
  /** Runs only with --yes. */
  execute(keys: Keys, ctx: Ctx): Promise<Outcome>;
}

const str = (v: string | undefined, name: string): string => {
  if (v === undefined || v === '') throw new UsageError(`missing --${name}`);
  return v;
};
const num = (v: string | undefined, name: string, fallback?: number): number => {
  if (v === undefined) {
    if (fallback === undefined) throw new UsageError(`missing --${name}`);
    return fallback;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new UsageError(`--${name} must be a positive number`);
  return n;
};

const rel = (root: string, p: string): string => relative(root, p).split(sep).join('/');
const defaultOut = (root: string, flags: Flags, id: string, ext: string): string => resolve(root, flags.out ?? `assets/build/gen/${id}.${ext}`);
const mimeOf = (file: string): string => (/\.jpe?g$/i.test(file) ? 'image/jpeg' : 'image/png');

function geminiOpts(ctx: Ctx, key: string) {
  return { apiKey: key, ...(ctx.fetch ? { fetch: ctx.fetch } : {}), ...(ctx.sleep ? { sleep: ctx.sleep } : {}) };
}

// ---- planners ----------------------------------------------------------------

function planGeminiImage(flags: Flags, root: string): Plan {
  const id = str(flags.id, 'id');
  const prompt = str(flags.prompt, 'prompt');
  const model = flags.model ?? GEMINI_IMAGE_MODEL;
  const size = flags.size ?? '1K';
  const aspect = flags.aspect ?? '16:9';
  const refs = flags.ref ?? [];
  const out = defaultOut(root, flags, id, 'png');
  const cost = geminiImageCost(model, size, 1);
  const probe = new GeminiClient({ apiKey: 'dry-run' });
  return {
    describe: [`POST ${probe.endpoint(model)} (image ${size}, aspect ${aspect}, ${refs.length} reference image(s))`, `output: ${rel(root, out)}`],
    cost,
    async execute(keys, ctx) {
      const client = new GeminiClient(geminiOpts(ctx, requireKey(keys, 'GEMINI_API_KEY')));
      const references = refs.map((r) => ({ mimeType: mimeOf(r), data: new Uint8Array(readFileSync(resolve(root, r))) }));
      const res = await client.generateImage({ prompt, model, aspectRatio: aspect, imageSize: size, references });
      return {
        files: [{ path: out, bytes: res.images[0] as Uint8Array }],
        asset: { id, tool: 'Gemini', model, prompt, notes: flags.notes ?? `${size} ${aspect}` },
      };
    },
  };
}

async function imageDataUri(root: string, file: string): Promise<string> {
  const data = readFileSync(resolve(root, file));
  return `data:${mimeOf(file)};base64,${data.toString('base64')}`;
}

function meshyClient(ctx: Ctx, key: string): MeshyClient {
  return new MeshyClient({ apiKey: key, ...(ctx.fetch ? { fetch: ctx.fetch } : {}), ...(ctx.sleep ? { sleep: ctx.sleep } : {}) });
}

function planMeshy(command: string, flags: Flags, root: string): Plan {
  const probe = new MeshyClient({ apiKey: 'dry-run' });
  if (command === 'balance') {
    return {
      describe: [`GET ${probe.url('balance')}`],
      cost: FREE_COST,
      async execute(keys, ctx) {
        const b = await meshyClient(ctx, requireKey(keys, 'MESHY_API_KEY')).balance();
        return { files: [], lines: [`Meshy balance: ${b} credits`] };
      },
    };
  }
  const id = str(flags.id, 'id');
  const out = defaultOut(root, flags, id, 'glb');
  const notes = flags.notes;
  if (command === 'image-to-3d') {
    const image = str(flags.image, 'image');
    const texture = flags['no-texture'] !== true;
    const polycount = num(flags.polycount, 'polycount', 40000);
    const model = flags.model ?? MESHY_MODEL;
    return {
      describe: [`POST ${probe.url('image-to-3d')} (${model}, ${polycount} polys, ${texture ? 'textured' : 'untextured'}, image ${image})`, `then poll GET ${probe.url('image-to-3d/<task>')} and download the glb`, `output: ${rel(root, out)}`],
      cost: meshyImageTo3dCost(texture),
      async execute(keys, ctx) {
        const c = meshyClient(ctx, requireKey(keys, 'MESHY_API_KEY'));
        const taskId = await c.createImageTo3d({ imageUrl: await imageDataUri(root, image), aiModel: model, shouldTexture: texture, targetPolycount: polycount });
        ctx.log(`meshy task ${taskId} created`);
        const t = await c.poll('image-to-3d', taskId, { onProgress: (x) => ctx.log(`  ${x.status} ${x.progress ?? 0}%`) });
        const url = t.model_urls?.glb;
        if (!url) throw new Error(`Meshy task ${taskId} succeeded but returned no glb`);
        return { files: [{ path: out, bytes: await c.download(url) }], asset: { id, tool: 'Meshy', model, prompt: `image-to-3D from ${image}`, notes: notes ?? `task ${taskId}, ${polycount} polys` } };
      },
    };
  }
  if (command === 'remesh') {
    const task = str(flags.task, 'task');
    const polycount = num(flags.polycount, 'polycount', 20000);
    return {
      describe: [`POST ${probe.url('remesh')} (task ${task}, ${polycount} polys)`, `output: ${rel(root, out)}`],
      cost: meshyRemeshCost(),
      async execute(keys, ctx) {
        const c = meshyClient(ctx, requireKey(keys, 'MESHY_API_KEY'));
        const taskId = await c.createRemesh({ inputTaskId: task, targetPolycount: polycount });
        const t = await c.poll('remesh', taskId, { onProgress: (x) => ctx.log(`  ${x.status} ${x.progress ?? 0}%`) });
        const url = t.model_urls?.glb;
        if (!url) throw new Error(`Meshy remesh ${taskId} returned no glb`);
        return { files: [{ path: out, bytes: await c.download(url) }], asset: { id, tool: 'Meshy', model: 'remesh', prompt: `remesh of task ${task}`, notes: notes ?? `task ${taskId}, ${polycount} polys` } };
      },
    };
  }
  if (command === 'retexture') {
    const style = str(flags.style, 'style');
    if (!flags.task && !flags['model-url']) throw new UsageError('retexture needs --task or --model-url');
    return {
      describe: [`POST ${probe.url('retexture')} (${flags.task ? `task ${flags.task}` : 'model url'}, style prompt of ${style.length} characters)`, `output: ${rel(root, out)}`],
      cost: meshyRetextureCost(),
      async execute(keys, ctx) {
        const c = meshyClient(ctx, requireKey(keys, 'MESHY_API_KEY'));
        const taskId = await c.createRetexture({ ...(flags.task ? { inputTaskId: flags.task } : {}), ...(flags['model-url'] ? { modelUrl: flags['model-url'] } : {}), textStylePrompt: style });
        const t = await c.poll('retexture', taskId, { onProgress: (x) => ctx.log(`  ${x.status} ${x.progress ?? 0}%`) });
        const url = t.model_urls?.glb;
        if (!url) throw new Error(`Meshy retexture ${taskId} returned no glb`);
        return { files: [{ path: out, bytes: await c.download(url) }], asset: { id, tool: 'Meshy', model: 'retexture', prompt: style, notes: notes ?? `task ${taskId}` } };
      },
    };
  }
  throw new UsageError(`unknown meshy command "${command}"`);
}

function planSketchfab(command: string, flags: Flags, root: string): Plan {
  const probe = new SketchfabClient({ token: 'dry-run' });
  const uid = str(flags.uid, 'uid');
  const client = (ctx: Ctx, token: string) => new SketchfabClient({ token, ...(ctx.fetch ? { fetch: ctx.fetch } : {}), ...(ctx.sleep ? { sleep: ctx.sleep } : {}) });
  if (command === 'info') {
    return {
      describe: [`GET ${probe.modelUrl(uid)}`],
      cost: FREE_COST,
      async execute(keys, ctx) {
        const i = await client(ctx, requireKey(keys, 'SKETCHFAB_TOKEN')).info(uid);
        return { files: [], lines: [`${i.name} by ${i.author ?? 'unknown'}: license ${i.license ?? 'unknown'}, ${i.faceCount ?? '?'} faces, downloadable ${i.downloadable}`, i.viewerUrl] };
      },
    };
  }
  if (command === 'download') {
    const id = str(flags.id, 'id');
    const out = defaultOut(root, flags, id, 'glb');
    return {
      describe: [`GET ${probe.modelUrl(uid)} (license check: only cc0 and by pass)`, `GET ${probe.downloadEndpoint(uid)} then fetch the archive`, `output: ${rel(root, out)}`],
      cost: FREE_COST,
      async execute(keys, ctx) {
        const c = client(ctx, requireKey(keys, 'SKETCHFAB_TOKEN'));
        const d = await c.downloadInfo(uid);
        const bytes = await c.fetchArchive(d.url);
        const path = d.format === 'glb' ? out : out.replace(/\.glb$/i, `.${d.format}.zip`);
        return { files: [{ path, bytes }], asset: { id, tool: 'Sketchfab', model: d.format, prompt: `${d.info.viewerUrl} (${d.info.license}, by ${d.info.author ?? 'unknown'})`, notes: flags.notes ?? `${d.info.name}, ${d.info.faceCount ?? '?'} faces` } };
      },
    };
  }
  throw new UsageError(`unknown sketchfab command "${command}"`);
}

function elClient(ctx: Ctx, key: string): ElevenLabsClient {
  return new ElevenLabsClient({ apiKey: key, ...(ctx.fetch ? { fetch: ctx.fetch } : {}), ...(ctx.sleep ? { sleep: ctx.sleep } : {}) });
}

function planElevenLabs(command: string, flags: Flags, root: string): Plan {
  const probe = new ElevenLabsClient({ apiKey: 'dry-run' });
  switch (command) {
    case 'balance':
      return {
        describe: [`GET ${probe.url('/v1/user/subscription')}`],
        cost: FREE_COST,
        async execute(keys, ctx) {
          const b = await elClient(ctx, requireKey(keys, 'ELEVENLABS_API_KEY')).balance();
          return { files: [], lines: [`ElevenLabs ${b.tier}: ${b.used} used of ${b.limit}, ${b.left} credits left`] };
        },
      };
    case 'voice-design': {
      const id = str(flags.id, 'id');
      const description = str(flags.description, 'description');
      return {
        describe: [`POST ${probe.url('/v1/text-to-voice/design')} (${ELEVENLABS_VOICE_DESIGN_MODEL}, designed from text, never cloned)`, `outputs: ${rel(root, resolve(root, `assets/build/gen/${id}-preview-N.mp3`))}`],
        cost: elVoiceDesignCost(),
        async execute(keys, ctx) {
          const previews = await elClient(ctx, requireKey(keys, 'ELEVENLABS_API_KEY')).designVoice({ description, ...(flags.text ? { text: flags.text } : {}) });
          return {
            files: previews.map((p, i) => ({ path: resolve(root, `assets/build/gen/${id}-preview-${i + 1}.mp3`), bytes: p.audio })),
            asset: { id, tool: 'ElevenLabs', model: ELEVENLABS_VOICE_DESIGN_MODEL, prompt: description, notes: flags.notes ?? `previews: ${previews.map((p) => p.generatedVoiceId).join(', ')}` },
            lines: previews.map((p, i) => `preview ${i + 1}: ${p.generatedVoiceId}`),
          };
        },
      };
    }
    case 'voice-save': {
      const name = str(flags.name, 'name');
      const description = str(flags.description, 'description');
      const preview = str(flags.preview, 'preview');
      const role = str(flags.role, 'role');
      return {
        describe: [`POST ${probe.url('/v1/text-to-voice')} (keep preview ${preview} as voice "${name}")`],
        cost: FREE_COST,
        async execute(keys, ctx) {
          const voiceId = await elClient(ctx, requireKey(keys, 'ELEVENLABS_API_KEY')).saveVoice({ name, description, generatedVoiceId: preview });
          return { files: [], lines: [`saved voice ${name}: ${voiceId}`], voice: { role, tool: 'ElevenLabs Voice Design', voiceId, chosenFrom: `preview ${preview}`, date: ctx.now().toISOString().slice(0, 10) } };
        },
      };
    }
    case 'tts': {
      const id = str(flags.id, 'id');
      const voice = str(flags.voice, 'voice');
      const text = str(flags.text, 'text');
      const out = defaultOut(root, flags, id, 'mp3');
      const model = flags.model ?? ELEVENLABS_TTS_MODEL;
      return {
        describe: [`POST ${probe.url(`/v1/text-to-speech/${voice}`)} (${model}, ${text.length} characters)`, `output: ${rel(root, out)}`],
        cost: elTtsCost(text),
        async execute(keys, ctx) {
          const bytes = await elClient(ctx, requireKey(keys, 'ELEVENLABS_API_KEY')).tts({ voiceId: voice, text, modelId: model });
          return { files: [{ path: out, bytes }], asset: { id, tool: 'ElevenLabs', model, prompt: text, notes: flags.notes ?? `voice ${voice}` } };
        },
      };
    }
    case 'sfx': {
      const id = str(flags.id, 'id');
      const prompt = str(flags.prompt, 'prompt');
      const seconds = flags.seconds === undefined ? undefined : num(flags.seconds, 'seconds');
      const out = defaultOut(root, flags, id, 'mp3');
      const model = flags.model ?? ELEVENLABS_SFX_MODEL;
      return {
        describe: [`POST ${probe.url('/v1/sound-generation')} (${model}, ${seconds ?? 'auto'} s, loop ${flags.loop === true})`, `output: ${rel(root, out)}`],
        cost: elSfxCost(seconds),
        async execute(keys, ctx) {
          const r = await elClient(ctx, requireKey(keys, 'ELEVENLABS_API_KEY')).sfx({ text: prompt, ...(seconds !== undefined ? { durationSeconds: seconds } : {}), loop: flags.loop === true, modelId: model });
          return { files: [{ path: out, bytes: r.audio }], asset: { id, tool: 'ElevenLabs', model, prompt, notes: flags.notes ?? `loop ${r.loopApplied}` } };
        },
      };
    }
    case 'music': {
      const id = str(flags.id, 'id');
      const prompt = str(flags.prompt, 'prompt');
      const lengthMs = Math.round(num(flags['length-s'], 'length-s') * 1000);
      const out = defaultOut(root, flags, id, 'mp3');
      const model = flags.model ?? ELEVENLABS_MUSIC_MODEL;
      return {
        describe: [`POST ${probe.url('/v1/music')} (${model}, ${lengthMs / 1000} s, instrumental)`, `output: ${rel(root, out)}`],
        cost: elMusicCost(lengthMs),
        async execute(keys, ctx) {
          const bytes = await elClient(ctx, requireKey(keys, 'ELEVENLABS_API_KEY')).music({ prompt, lengthMs, modelId: model });
          return { files: [{ path: out, bytes }], asset: { id, tool: 'ElevenLabs', model, prompt, notes: flags.notes ?? `${lengthMs / 1000} s` } };
        },
      };
    }
    default:
      throw new UsageError(`unknown elevenlabs command "${command}"`);
  }
}

function buildPlan(tool: string, command: string, flags: Flags, root: string): Plan {
  switch (tool) {
    case 'gemini':
      if (command !== 'image') throw new UsageError(`unknown gemini command "${command}"`);
      return planGeminiImage(flags, root);
    case 'meshy':
      return planMeshy(command, flags, root);
    case 'sketchfab':
      return planSketchfab(command, flags, root);
    case 'elevenlabs':
      return planElevenLabs(command, flags, root);
    default:
      throw new UsageError(`unknown tool "${tool}"`);
  }
}

// ---- main --------------------------------------------------------------------

/** Runs the CLI and returns the exit code. 0 ok or dry run, 1 error, 2 stopped by the cash cap. */
export async function runCli(argv: string[], deps: CliDeps = {}): Promise<number> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const root = deps.root ?? repoRoot();
  const now = deps.now ?? (() => new Date());
  let secrets: string[] = [];
  try {
    const { values: flags, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
    if (flags.help || positionals.length === 0) {
      log(HELP);
      return 0;
    }
    const [tool, command] = positionals;
    if (!tool || !command) throw new UsageError('give a tool and a command (see --help)');
    const plan = buildPlan(tool, command, flags, root);
    const yes = flags.yes === true;
    const maxUsd = flags['max-usd'] === undefined ? undefined : num(flags['max-usd'], 'max-usd');
    const decision = evaluateGate({ ledger: readLedger(root), cost: plan.cost, milestone: flags.milestone, maxUsd, yes });

    log(yes ? 'SPEND RUN (--yes)' : 'DRY RUN: no key read, no network call');
    for (const l of plan.describe) log(`  ${l}`);
    log(`  estimated cost: ${formatCost(plan.cost)} [${plan.cost.basis}]`);
    log(`  gate: ${decision.reason}`);
    if (!yes) return 0;
    if (!decision.allowed) return 2;

    const keys = deps.keys ?? loadKeys(root);
    secrets = secretValues(keys);
    const ctx: Ctx = { root, fetch: deps.fetch, sleep: deps.sleep, log, now };
    const outcome = await plan.execute(keys, ctx);
    for (const f of outcome.files) {
      mkdirSync(dirname(f.path), { recursive: true });
      writeFileSync(f.path, f.bytes);
      log(`  wrote ${rel(root, f.path)} (${f.bytes.length} bytes)`);
    }
    for (const l of outcome.lines ?? []) log(`  ${l}`);
    if (outcome.asset) {
      const entry: LedgerEntry = {
        ...outcome.asset,
        date: now().toISOString().slice(0, 10),
        usd: plan.cost.usd,
        ...(plan.cost.credits ? { credits: plan.cost.credits } : {}),
        output: outcome.files.map((f) => rel(root, f.path)).join(', '),
        status: 'draft',
        ...(flags.milestone ? { milestone: flags.milestone } : {}),
      };
      recordAsset(root, entry);
      log('  ledger row written (assets/ledger.json and ASSET_LEDGER.md)');
    }
    if (outcome.voice) {
      recordVoice(root, outcome.voice);
      log('  voice row written (ASSET_LEDGER.md)');
    }
    return 0;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`error: ${scrub(msg, secrets)}`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  void runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

