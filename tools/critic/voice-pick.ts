// Voice Design picker: sends each ElevenLabs preview MP3 to Gemini Flash (audio understanding)
// with the voice description, asks for 1 to 5 scores on match, warmth, dry wit, naturalness and
// clarity plus notes, and writes qa/results/voice-pick.json with the ranking. Dry run by default;
// --yes spends (cash cap $0.30 unless --max-usd says otherwise).
//
//   npx tsx tools/critic/voice-pick.ts [--yes] [--max-usd 0.3] [--model M] [--out FILE]
//       [--description TEXT] [--text SAMPLE] [--milestone M5] preview-1.mp3 preview-2.mp3 ...
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GeminiClient, responseText } from '../gen/clients/gemini.js';
import { GEMINI_CRITIC_MODEL } from '../gen/config.js';
import { scrub, toBase64 } from '../gen/http.js';
import { loadKeys, repoRoot, requireKey, secretValues } from '../gen/keys.js';
import { recordSpendOnly } from '../gen/ledger.js';
import { geminiTokenUsd, round6 } from '../gen/prices.js';

export const PICK_KEYS = ['match', 'warmth', 'dryWit', 'naturalness', 'clarity'] as const;
export type PickKey = (typeof PICK_KEYS)[number];

/** The PI voice description from handoff/ART_AUDIO.md section 5. */
export const PI_DESCRIPTION =
  'A middle-aged research scientist, warm and dryly funny, clearly fond of the organism, speaking quietly late at night into a handheld voice recorder. Natural pacing, slight smile in the voice, mid-Atlantic accent.';

export const PICK_SYSTEM = 'You are a casting director for game voice-over. You listen carefully and score honestly; do not praise to be kind.';

export function buildPickPrompt(description: string, sampleText: string | undefined): string {
  return `Listen to this voice candidate for a video game. The character is the PI (lead scientist) of a slime mold lab, heard on late-night voice memos.

Target voice description:
"""
${description}
"""
${sampleText ? `\nThe line being read:\n"""\n${sampleText}\n"""\n` : ''}
Score each from 1 (bad) to 5 (excellent):
- match: how well the voice fits the whole description (age, accent, quiet late-night recorder delivery).
- warmth: warm, fond, kind.
- dryWit: dry humor and a slight smile in the voice, without hamming it up.
- naturalness: sounds like a real person talking, natural pacing, no robotic artifacts.
- clarity: every word is easy to understand.

Answer with strict JSON only, no prose and no code fences, in exactly this shape:
{"scores":{"match":4,"warmth":4,"dryWit":3,"naturalness":4,"clarity":5},"notes":"two or three specific sentences: apparent age and accent, delivery, any artifacts"}
Do not use em dashes or en dashes anywhere in your answer.`;
}

export interface PickResult { scores: Record<PickKey, number>; notes: string }

function stripFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  return m?.[1] ?? t;
}

/** Parses and validates one answer; throws with the reason. */
export function parsePickJson(text: string): PickResult {
  const raw = JSON.parse(stripFence(text)) as Record<string, unknown>;
  const s = raw.scores;
  if (typeof s !== 'object' || s === null) throw new Error('missing scores');
  const scores = {} as Record<PickKey, number>;
  for (const k of PICK_KEYS) {
    const v = (s as Record<string, unknown>)[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) throw new Error(`score ${k} must be an integer 1 to 5`);
    scores[k] = v;
  }
  return { scores, notes: typeof raw.notes === 'string' ? raw.notes : '' };
}

/** Total with match weighted double (the description fit matters most). */
export function pickTotal(scores: Record<PickKey, number>): number {
  return PICK_KEYS.reduce((sum, k) => sum + scores[k] * (k === 'match' ? 2 : 1), 0);
}

/** Rough audio tokens: Gemini counts about 32 tokens per second; MP3 at 128 kbps is 16 KB per second. */
export function audioTokens(bytes: number): number {
  return Math.ceil((bytes / 16000) * 32);
}

const OPTIONS = {
  yes: { type: 'boolean' },
  'max-usd': { type: 'string' },
  model: { type: 'string' },
  out: { type: 'string' },
  description: { type: 'string' },
  text: { type: 'string' },
  milestone: { type: 'string' },
} as const;

export async function runVoicePick(argv: string[], root = repoRoot()): Promise<number> {
  let secrets: string[] = [];
  try {
    const { values: flags, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
    if (positionals.length === 0) throw new Error('give one or more preview MP3 files');
    const model = flags.model ?? GEMINI_CRITIC_MODEL;
    const cap = flags['max-usd'] === undefined ? 0.3 : Number(flags['max-usd']);
    if (!(cap > 0)) throw new Error('--max-usd must be a positive number');
    const description = flags.description ?? PI_DESCRIPTION;
    const prompt = buildPickPrompt(description, flags.text);
    const files = positionals.map((p) => resolve(root, p));
    const maxOut = 1024;
    const textTok = Math.ceil((PICK_SYSTEM.length + prompt.length) / 4);
    const worst = round6(files.reduce((sum, f) => sum + geminiTokenUsd(model, textTok + audioTokens(statSync(f).size), maxOut + 512) * 2, 0));
    console.log(flags.yes ? 'SPEND RUN (--yes)' : 'DRY RUN: no key read, no network call');
    console.log(`  model ${model}, ${files.length} previews; worst case $${worst.toFixed(4)} (two attempts each), cap $${cap}`);
    if (worst > cap) { console.log('  gate: stops: worst case is above the cap'); return 2; }
    if (!flags.yes) { console.log('  gate: inside the cap; pass --yes to spend'); return 0; }

    const keys = loadKeys(root);
    secrets = secretValues(keys);
    const client = new GeminiClient({ apiKey: requireKey(keys, 'GEMINI_API_KEY') });
    let usd = 0;
    const results: Array<{ file: string } & PickResult & { total: number }> = [];
    for (const f of files) {
      const body = {
        systemInstruction: { parts: [{ text: PICK_SYSTEM }] },
        contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: 'audio/mp3', data: toBase64(new Uint8Array(readFileSync(f))) } }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: maxOut, thinkingConfig: { thinkingBudget: 512 } },
      };
      let parsed: PickResult | null = null;
      let lastErr = '';
      for (let attempt = 1; attempt <= 2 && !parsed; attempt++) {
        const res = await client.generateContent(model, body);
        usd = round6(usd + geminiTokenUsd(model, res.usageMetadata?.promptTokenCount ?? textTok, res.usageMetadata?.candidatesTokenCount ?? maxOut));
        try { parsed = parsePickJson(responseText(res)); } catch (e) { lastErr = String(e); }
      }
      if (!parsed) throw new Error(`${basename(f)}: answer did not parse after 2 attempts: ${lastErr}`);
      const total = pickTotal(parsed.scores);
      results.push({ file: basename(f), ...parsed, total });
      console.log(`  ${basename(f)}: ${PICK_KEYS.map((k) => `${k} ${parsed.scores[k]}`).join(', ')}; total ${total}/30`);
      console.log(`    ${parsed.notes}`);
    }
    const ranked = [...results].sort((a, b) => b.total - a.total);
    const best = ranked[0]!;
    const date = new Date().toISOString();
    const outPath = resolve(root, flags.out ?? 'qa/results/voice-pick.json');
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify({ date, model, description, usd, best: best.file, ranked }, null, 2)}\n`);
    console.log(`  best: ${best.file} (${best.total}/30); wrote ${outPath}; spent about $${usd.toFixed(4)}`);
    recordSpendOnly(root, {
      id: `voice-pick-${date.replace(/[:.]/g, '-')}`, date: date.slice(0, 10), tool: 'Gemini critic', model,
      prompt: 'Voice Design preview pick (audio understanding)', usd, output: 'qa/results/voice-pick.json', status: 'draft',
      notes: `${files.length} previews, best ${best.file}`, milestone: flags.milestone ?? 'M5',
    });
    return 0;
  } catch (e) {
    console.error(`error: ${scrub(e instanceof Error ? e.message : String(e), secrets)}`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) void runVoicePick(process.argv.slice(2)).then((c) => { process.exitCode = c; });
