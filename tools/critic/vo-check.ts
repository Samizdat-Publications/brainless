// Voice-memo script critic: sends docs/VO_SCRIPT.md plus the verified facts it should match to
// Gemini Flash with a rubric (scientific accuracy against the cited papers, charm, speakability,
// length) and writes qa/results/vo-check.json. Dry run by default; --yes spends.
//
//   npx tsx tools/critic/vo-check.ts [--yes] [--max-usd 0.5] [--model M] [--out FILE] [--script FILE] [--milestone M5]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GeminiClient, responseText } from '../gen/clients/gemini.js';
import { GEMINI_CRITIC_MODEL } from '../gen/config.js';
import { scrub } from '../gen/http.js';
import { loadKeys, repoRoot, requireKey, secretValues } from '../gen/keys.js';
import { recordSpendOnly } from '../gen/ledger.js';
import { geminiTokenUsd, round6 } from '../gen/prices.js';

export const VO_KEYS = ['accuracy', 'charm', 'speakability', 'length'] as const;
export type VoKey = (typeof VO_KEYS)[number];

/** Facts the script must agree with (from docs/SCIENCE_NOTES.md and the papers it cites). */
export const VO_FACTS = `Verified facts (from the papers, via the project's science notes):
- Physarum polycephalum plasmodium: a single cell with many nuclei, no brain. When starved and dry it forms a dormant sclerotium; water revives it. Shuttle streaming period about 2 minutes; peak flow about 1 mm/s; tubes adapt in 10 to 20 minutes; tubes carrying more flow thicken, others decay (Nakagaki and Guy 2008, Soft Matter 4:57).
- Nakagaki, Yamada and Toth 2000, Nature 407:470: maze cut from plastic film on agar; pieces of plasmodium filled it and fused; two agar food blocks at start and end. After about 4 h dead ends shrank; about 4 h later (about 8 h total) one thick tube on the shortest route. Four routes (corridors alpha1 41 mm, alpha2 33 mm, then beta1 44 mm, beta2 45 mm; totals 77, 78, 85, 86 mm). The shorter alpha2 was always used whenever a path formed (17 of 19 trials); 2 of 19 trials formed no connecting tube; beta1 and beta2 chosen about equally.
- Tero et al. 2010, Science 327:439 (authors include Atsushi Tero and Toshiyuki Nakagaki): 36 oat flakes at towns around Tokyo, panel 17 cm wide, plasmodium started on Tokyo; sea and lakes illuminated (light repels the mold) to keep it on land; final network at about 26 h after it first covered much of the land. Rail: cost TL_MST about 1.8, transport MD_MST 0.85, 4% of single-link failures disconnect (fault tolerance 0.96). Mold (n = 21): TL 1.75 +/- 0.30, MD 0.85 +/- 0.04, illuminated molds disconnect on 14 +/- 4% of failures. Model: tube conductivity grows with flux, decays otherwise.
- Adamatzky et al. 2013 (Int J Parallel, Emergent and Distributed Systems 28:230; Andrew Adamatzky, University of the West of England, Bristol, with 14 co-authors): 14 regions (Africa, Australia, Belgium, Brazil, Canada, China, Germany, Iberia, Italy, Malaysia, Mexico, Netherlands, UK, USA). Agar cut to each region's shape in 120 or 220 mm square dishes; oat flakes at the most populated urban areas (UK 10, Italy 11, USA 20, Germany 21, Iberia 23); plasmodium inoculated in the capital; dark, 22 to 25 C. Mold networks matched motorways at least partly; best matches Belgium, Canada and China. Comparisons used graph measures (cycles, cohesion, shortest paths, diameter, Harary and Randic indices), not Tero's three measures.
- Reid, Latty, Dussutour and Beekman 2012, PNAS 109:17490 (Chris Reid, University of Sydney group): U-shaped acetate trap (base 5.2 cm, arms 3.5 cm) between plasmodium and food; 24 molds per condition, up to 120 h. The mold avoids extracellular slime it has already deposited, acting as an externalized spatial memory. Plain agar: 23 of 24 (96%) reached the goal; agar pre-coated with slime: 8 of 24 (33%); successful molds were faster on plain agar.
- Dussutour, Latty, Beekman and Simpson 2010, PNAS 107:4607 (Audrey Dussutour, Stephen Simpson): 35 foods varying protein:carbohydrate and concentration (40, 80, 160 g/L); growth best at about 2 protein : 1 carbohydrate; given two imbalanced foods the plasmodium spread over both to reach a balanced intake near 2:1; an 11-food choice test, biomass on foods between 1:1 and 2:1; none survived above 60 g/L glucose.
- Boisseau, Vogel and Dussutour 2016, Proc R Soc B 283:20160446 (Toulouse, CNRS): agar bridge (13 mm long, 15 mm wide) laced with quinine 4 mM or caffeine 1 mM between plasmodium and food; crossings daily days 1 to 5, test day 6, 2 rest days, test day 9; hesitation declined exponentially with exposures (habituation); partial recovery after 2 days of rest. Vogel and Dussutour 2016, Proc R Soc B 283:20162382: molds habituated to salt fused with naive ones; transfer after about 3 h of fusion (not at 1 h), when a vein formed at the fusion point; one habituated mold sufficed in groups of 3 or 4.
- Saigusa, Tero, Nakagaki and Kuramoto 2008, PRL 100:018101 (Tetsu Saigusa, Toshiyuki Nakagaki): plasmodium migrating along a narrow agar lane; three periodic pulses of cooler, drier conditions slowed it; after the pulses stopped it slowed spontaneously at the time the next pulse would have come; the response faded, and a single later pulse brought it back (one-shot recall). Intervals about 30 to 90 min (approximate). Model: many internal oscillators of different periods.
- Latty and Beekman 2011, Proc R Soc B 278:539 (Tanya Latty, Madeleine Beekman): choice of three 28 mm oatmeal agar discs; easy 10/6/2% oatmeal, hard 10/8/6%; light stress about 6600 lux versus 43 lux, and 24 h starvation as a second stress. On hard choices light-stressed molds tended to decide faster (interaction p = 0.07); on easy choices light slowed them. Fast decisions were associated with choosing the worst option. Light did not significantly change accuracy; starved molds chose the best disc more often. Best disc chosen 79% (easy), 54% (hard).
- The game itself: in level 4 the dish is cut by light (outside the country is lit), players see a similarity score plus Tero's three measures. Level 3 medals compare with rail values 1.8, 0.85, 0.96. Level 5 runs fresh and slime-coated traps side by side; level 6 uses food tablets of five ratios (1:3 to 3:1); level 7 trains on a bitter bridge, then the player cuts and fuses molds; level 8 uses an environment controller to send pulses; level 9 runs the hard choice with and without a lamp.`;

export const VO_SYSTEM = 'You are a script editor and science fact-checker for a video game about slime mold experiments. You review voice-memo lines read by a warm, dryly funny lab PI. Be specific and honest; do not praise to be kind.';

export function buildVoPrompt(script: string): string {
  return `${VO_FACTS}

Rubric, each scored 1 (bad) to 5 (excellent), per line:
- accuracy: every factual claim agrees with the facts above or is clearly a joke; flag anything wrong, overstated or unverifiable.
- charm: warm, dry wit, fond of the organism, not cringe, not repetitive across lines.
- speakability: easy to read aloud in one take; no tongue twisters, no symbols or numbers that read badly, natural rhythm.
- length: briefs (ids ending -BRIEF) should run 45 to 75 seconds at about 150 words per minute; reactions about 5 to 12 seconds; Blob and menu lines under 12 seconds.

The script (Markdown; line ids in square brackets; text in parentheses is a stage direction, not spoken):
"""
${script}
"""

Answer with strict JSON only, no prose and no code fences, in exactly this shape:
{"lines":[{"id":"L1-BRIEF","scores":{"accuracy":5,"charm":5,"speakability":5,"length":5},"issues":["specific problem"],"suggestion":"optional replacement wording or empty string"}],"overall":{"scores":{"accuracy":5,"charm":5,"speakability":5,"length":5},"summary":"two or three sentences"}}

Include every line id in the script. List an issue for every score of 3 or less. Do not use em dashes or en dashes anywhere in your answer.`;
}

export interface VoLineResult { id: string; scores: Record<VoKey, number>; issues: string[]; suggestion: string }
export interface VoResult { lines: VoLineResult[]; overall: { scores: Record<VoKey, number>; summary: string } }

function stripFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  return m?.[1] ?? t;
}

function checkScores(s: unknown, where: string): Record<VoKey, number> {
  if (typeof s !== 'object' || s === null) throw new Error(`${where}: missing scores`);
  const out = {} as Record<VoKey, number>;
  for (const k of VO_KEYS) {
    const v = (s as Record<string, unknown>)[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) throw new Error(`${where}: score ${k} must be an integer 1 to 5`);
    out[k] = v;
  }
  return out;
}

/** Parses and validates the critic's answer; throws with the reason. */
export function parseVoJson(text: string, ids: readonly string[]): VoResult {
  const raw = JSON.parse(stripFence(text)) as Record<string, unknown>;
  if (!Array.isArray(raw.lines)) throw new Error('missing lines');
  const lines = raw.lines.map((l: unknown, i: number) => {
    const o = l as Record<string, unknown>;
    if (typeof o.id !== 'string') throw new Error(`lines[${i}]: missing id`);
    const issues = Array.isArray(o.issues) ? o.issues.filter((x): x is string => typeof x === 'string') : [];
    return { id: o.id, scores: checkScores(o.scores, o.id), issues, suggestion: typeof o.suggestion === 'string' ? o.suggestion : '' };
  });
  const missing = ids.filter((id) => !lines.some((l) => l.id === id));
  if (missing.length) throw new Error(`lines missing: ${missing.join(', ')}`);
  const ov = raw.overall as Record<string, unknown> | undefined;
  if (!ov) throw new Error('missing overall');
  return { lines, overall: { scores: checkScores(ov.scores, 'overall'), summary: typeof ov.summary === 'string' ? ov.summary : '' } };
}

/** Line ids and spoken word counts (stage directions in parentheses removed). */
export function scriptLines(md: string): { id: string; words: number; seconds: number }[] {
  const out: { id: string; words: number; seconds: number }[] = [];
  const parts = md.split(/^### \[([A-Z0-9-]+)\][^\n]*$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const body = (parts[i + 1] ?? '').split(/^#{2,3} /m)[0]!.replace(/\([^)]*\)/g, ' ').replace(/^---$/gm, '');
    const words = body.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
    out.push({ id: parts[i]!, words, seconds: Math.round((words / 150) * 60) });
  }
  return out;
}

const OPTIONS = {
  yes: { type: 'boolean' },
  'max-usd': { type: 'string' },
  model: { type: 'string' },
  out: { type: 'string' },
  script: { type: 'string' },
  milestone: { type: 'string' },
} as const;

export async function runVoCheck(argv: string[], root = repoRoot()): Promise<number> {
  let secrets: string[] = [];
  try {
    const { values: flags } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: false });
    const model = flags.model ?? GEMINI_CRITIC_MODEL;
    const cap = flags['max-usd'] === undefined ? 0.5 : Number(flags['max-usd']);
    if (!(cap > 0)) throw new Error('--max-usd must be a positive number');
    const scriptPath = resolve(root, flags.script ?? 'docs/VO_SCRIPT.md');
    const script = readFileSync(scriptPath, 'utf8');
    const lines = scriptLines(script);
    const prompt = buildVoPrompt(script);
    const inTok = Math.ceil((VO_SYSTEM.length + prompt.length) / 4);
    const maxOut = 12000;
    const worst = round6(geminiTokenUsd(model, inTok, maxOut) * 2);
    console.log(flags.yes ? 'SPEND RUN (--yes)' : 'DRY RUN: no key read, no network call');
    console.log(`  model ${model}, ${lines.length} lines, about ${inTok} input tokens; worst case $${worst.toFixed(4)} (two attempts), cap $${cap}`);
    for (const l of lines) console.log(`  ${l.id.padEnd(14)} ${String(l.words).padStart(4)} words, about ${l.seconds} s`);
    if (worst > cap) { console.log('  gate: stops: worst case is above the cap'); return 2; }
    if (!flags.yes) { console.log('  gate: inside the cap; pass --yes to spend'); return 0; }
    const keys = loadKeys(root);
    secrets = secretValues(keys);
    const client = new GeminiClient({ apiKey: requireKey(keys, 'GEMINI_API_KEY') });
    const body = {
      systemInstruction: { parts: [{ text: VO_SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', maxOutputTokens: maxOut, thinkingConfig: { thinkingBudget: 2048 } },
    };
    let usd = 0;
    let result: VoResult | null = null;
    let lastErr = '';
    for (let attempt = 1; attempt <= 2 && !result; attempt++) {
      const res = await client.generateContent(model, body);
      usd = round6(usd + geminiTokenUsd(model, res.usageMetadata?.promptTokenCount ?? inTok, res.usageMetadata?.candidatesTokenCount ?? maxOut));
      try { result = parseVoJson(responseText(res), lines.map((l) => l.id)); } catch (e) { lastErr = String(e); }
    }
    if (!result) throw new Error(`critic answer did not parse after 2 attempts: ${lastErr}`);
    const date = new Date().toISOString();
    const outPath = resolve(root, flags.out ?? 'qa/results/vo-check.json');
    mkdirSync(dirname(outPath), { recursive: true });
    const low = result.lines.filter((l) => VO_KEYS.some((k) => l.scores[k] <= 3));
    writeFileSync(outPath, `${JSON.stringify({ date, model, script: 'docs/VO_SCRIPT.md', usd, wordCounts: lines, flagged: low.map((l) => l.id), ...result }, null, 2)}\n`);
    console.log(`  overall: ${VO_KEYS.map((k) => `${k} ${result.overall.scores[k]}`).join(', ')}`);
    console.log(`  ${result.overall.summary}`);
    for (const l of result.lines) console.log(`  ${l.id.padEnd(14)} ${VO_KEYS.map((k) => `${k[0]}${l.scores[k]}`).join(' ')}${l.issues.length ? `  ${l.issues.join(' | ')}` : ''}`);
    console.log(`  wrote ${outPath}; spent about $${usd.toFixed(4)}`);
    recordSpendOnly(root, {
      id: `vo-check-${date.replace(/[:.]/g, '-')}`, date: date.slice(0, 10), tool: 'Gemini critic', model,
      prompt: 'VO script check over docs/VO_SCRIPT.md', usd, output: 'qa/results/vo-check.json', status: 'draft',
      notes: `${lines.length} lines`, milestone: flags.milestone ?? 'M5',
    });
    return 0;
  } catch (e) {
    console.error(`error: ${scrub(e instanceof Error ? e.message : String(e), secrets)}`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) void runVoCheck(process.argv.slice(2)).then((c) => { process.exitCode = c; });
