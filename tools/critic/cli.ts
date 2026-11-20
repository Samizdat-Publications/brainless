// Screenshot critic CLI. Dry run by default: it lists the shots and the estimated cost and
// makes no call. --yes sends each PNG to Gemini Flash.
//
//   npm run critic -- --shots qa/shots/m2 [--max-usd 1] [--model M] [--milestone M2] [--out FILE] [--yes]
//
// Writes a results JSON (default qa/results/critic-<stamp>.json) and appends every shot
// that scores 3 or less on any item to qa/VISUAL_ISSUES.md.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GeminiClient } from '../gen/clients/gemini.js';
import { GEMINI_CRITIC_MODEL } from '../gen/config.js';
import { effectiveCapUsd } from '../gen/budget.js';
import type { FetchLike, Sleep } from '../gen/http.js';
import { scrub } from '../gen/http.js';
import { loadKeys, repoRoot, requireKey, secretValues } from '../gen/keys.js';
import type { Keys } from '../gen/keys.js';
import { readLedger, recordSpendOnly } from '../gen/ledger.js';
import { criticCallUsd, round6 } from '../gen/prices.js';
import { critiqueShot } from './gemini.js';
import type { CriticResult } from './gemini.js';
import { FLAG_THRESHOLD, RUBRIC, RUBRIC_KEYS, promptTokens } from './rubric.js';

export interface CriticDeps {
  root?: string;
  fetch?: FetchLike;
  sleep?: Sleep;
  log?: (line: string) => void;
  now?: () => Date;
  keys?: Keys;
}

export interface ShotResult extends CriticResult {
  shot: string;
  usd: number;
  flagged: boolean;
}

const HELP = `BRAINLESS screenshot critic (dry run by default; --yes spends)

Usage: npm run critic -- --shots <dir> [flags]

  --shots DIR      folder of PNG screenshots (required)
  --max-usd N      cash cap for this run (default 1; a milestone ceiling applies with --milestone)
  --milestone Mx   label for the ledger entry and its cash ceiling
  --model M        Gemini model (default from tools/gen/config.ts)
  --out FILE       results JSON (default qa/results/critic-<stamp>.json)
  --yes            actually call Gemini
  --help           this text

Rubric (a to h) is STUDIO_PIPELINE section 6.3. Anything scoring ${FLAG_THRESHOLD} or less goes to qa/VISUAL_ISSUES.md.`;

const OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  yes: { type: 'boolean' },
  shots: { type: 'string' },
  'max-usd': { type: 'string' },
  milestone: { type: 'string' },
  model: { type: 'string' },
  out: { type: 'string' },
} as const;

const rel = (root: string, p: string): string => relative(root, p).split(sep).join('/');

export function listShots(dir: string): string[] {
  if (!existsSync(dir)) throw new Error(`shots folder not found: ${dir}`);
  const files = readdirSync(dir).filter((f) => /\.png$/i.test(f)).sort();
  if (files.length === 0) throw new Error(`no PNG files in ${dir}`);
  return files;
}

/** Items scoring at or below the threshold, with their rubric text. */
export function lowItems(r: CriticResult): Array<{ key: string; score: number; text: string }> {
  return RUBRIC_KEYS.filter((k) => r.scores[k] <= FLAG_THRESHOLD).map((k) => ({ key: k, score: r.scores[k], text: RUBRIC[k] }));
}

/** Markdown block appended to VISUAL_ISSUES.md for one flagged shot. */
export function formatIssueBlock(date: string, shot: string, r: CriticResult): string {
  const lows = lowItems(r).map((i) => `(${i.key}) ${i.text}: ${i.score}`);
  const issues = r.issues.map((i) => `  - ${i}`);
  return [`### ${date} ${shot}`, `- Low scores: ${lows.join('; ')}`, ...(issues.length ? ['- Issues:', ...issues] : []), ''].join('\n');
}

export function appendVisualIssues(path: string, blocks: string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path)) {
    writeFileSync(path, '# Visual issues\n\nAppended by `npm run critic`. Anything the critic scored 3 or less on any rubric item. Claude reviews only these plus the sign-off shots.\n\n');
  }
  appendFileSync(path, `${blocks.join('\n')}\n`);
}

/** Runs the critic and returns the exit code. 0 ok or dry run, 1 error, 2 stopped by the cap. */
export async function runCritic(argv: string[], deps: CriticDeps = {}): Promise<number> {
  const log = deps.log ?? ((l: string) => console.log(l));
  const root = deps.root ?? repoRoot();
  const now = deps.now ?? (() => new Date());
  let secrets: string[] = [];
  try {
    const { values: flags } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: false });
    if (flags.help || flags.shots === undefined) {
      log(HELP);
      return flags.help ? 0 : 1;
    }
    const dir = resolve(root, flags.shots);
    const files = listShots(dir);
    const model = flags.model ?? GEMINI_CRITIC_MODEL;
    const yes = flags.yes === true;
    const maxUsdFlag = flags['max-usd'] === undefined ? undefined : Number(flags['max-usd']);
    if (maxUsdFlag !== undefined && !(maxUsdFlag > 0)) throw new Error('--max-usd must be a positive number');
    const cap = effectiveCapUsd(flags.milestone, maxUsdFlag ?? (flags.milestone ? undefined : 1));
    const spent = flags.milestone ? readLedger(root).entries.filter((e) => e.milestone === flags.milestone).reduce((s, e) => s + e.usd, 0) : 0;
    // Worst case is two calls per shot (one retry on an unparseable answer).
    const perShot = files.map((f) => criticCallUsd(model, promptTokens(f)));
    const estimate = round6(perShot.reduce((s, x) => s + x, 0));
    const worst = round6(estimate * 2);

    log(yes ? 'SPEND RUN (--yes)' : 'DRY RUN: no key read, no network call');
    log(`  model ${model}, ${files.length} shot(s) in ${rel(root, dir)}`);
    log(`  estimated cost: $${estimate.toFixed(4)} (worst case with retries $${worst.toFixed(4)}), cap $${cap}${flags.milestone ? `, $${spent.toFixed(2)} already spent in ${flags.milestone}` : ''}`);
    if (spent + worst > cap + 1e-9) {
      log(`  gate: stops: worst case is above the $${cap} cap; raise --max-usd only with Stewart's say-so`);
      return yes ? 2 : 0;
    }
    log(yes ? '  gate: inside the cap' : '  gate: dry run, inside the cap; pass --yes to spend');
    if (!yes) return 0;

    const keys = deps.keys ?? loadKeys(root);
    secrets = secretValues(keys);
    const client = new GeminiClient({ apiKey: requireKey(keys, 'GEMINI_API_KEY'), ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(deps.sleep ? { sleep: deps.sleep } : {}) });
    const results: ShotResult[] = [];
    let total = 0;
    const date = now().toISOString().slice(0, 10);
    for (const [i, f] of files.entries()) {
      if (spent + total + (perShot[i] ?? 0) * 2 > cap + 1e-9) {
        log(`  stopping before ${f}: the next call could pass the $${cap} cap`);
        break;
      }
      const out = await critiqueShot(client, new Uint8Array(readFileSync(resolve(dir, f))), f, model);
      total = round6(total + out.usage.usd);
      const flagged = lowItems(out.result).length > 0;
      results.push({ shot: f, ...out.result, usd: out.usage.usd, flagged });
      log(`  ${f}: ${RUBRIC_KEYS.map((k) => `${k}${out.result.scores[k]}`).join(' ')}${flagged ? '  FLAGGED' : ''}`);
    }
    const stamp = now().toISOString().replace(/[:.]/g, '-');
    const outPath = resolve(root, flags.out ?? `qa/results/critic-${stamp}.json`);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify({ date, model, shotsDir: rel(root, dir), totalUsd: total, results }, null, 2)}\n`);
    log(`  wrote ${rel(root, outPath)}`);
    const flaggedBlocks = results.filter((r) => r.flagged).map((r) => formatIssueBlock(date, `${basename(dir)}/${r.shot}`, r));
    if (flaggedBlocks.length > 0) {
      appendVisualIssues(resolve(root, 'qa/VISUAL_ISSUES.md'), flaggedBlocks);
      log(`  ${flaggedBlocks.length} flagged shot(s) appended to qa/VISUAL_ISSUES.md`);
    }
    recordSpendOnly(root, {
      id: `critic-${stamp}`,
      date,
      tool: 'Gemini critic',
      model,
      prompt: `critic run over ${rel(root, dir)}`,
      usd: total,
      output: rel(root, outPath),
      status: 'draft',
      notes: `${results.length} shot(s)`,
      ...(flags.milestone ? { milestone: flags.milestone } : {}),
    });
    log(`  spent about $${total.toFixed(4)}`);
    return 0;
  } catch (e) {
    console.error(`error: ${scrub(e instanceof Error ? e.message : String(e), secrets)}`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  void runCritic(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
