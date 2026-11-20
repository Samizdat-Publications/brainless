// Gemini Flash screenshot critic: sends one PNG plus the rubric, asks for strict JSON,
// parses and validates it. The transport is tools/gen's Gemini client (injectable fetch).
import { GEMINI_CRITIC_MODEL } from '../gen/config.js';
import { GeminiClient, responseText } from '../gen/clients/gemini.js';
import { toBase64 } from '../gen/http.js';
import { geminiTokenUsd } from '../gen/prices.js';
import type { RubricKey } from './rubric.js';
import { CRITIC_SYSTEM, RUBRIC_KEYS, buildRubricPrompt } from './rubric.js';

export interface CriticResult {
  scores: Record<RubricKey, number>;
  issues: string[];
}

export class CriticParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CriticParseError';
  }
}

/** Removes a ```json fence if the model added one despite the instructions. */
function stripFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  return m?.[1] ?? t;
}

/** Parses and validates the critic's answer. Throws CriticParseError with the reason. */
export function parseCriticJson(text: string): CriticResult {
  let raw: unknown;
  try {
    raw = JSON.parse(stripFence(text));
  } catch {
    throw new CriticParseError('critic answer is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new CriticParseError('critic answer is not a JSON object');
  const obj = raw as Record<string, unknown>;
  const s = obj.scores;
  if (typeof s !== 'object' || s === null || Array.isArray(s)) throw new CriticParseError('missing "scores" object');
  const scores = {} as Record<RubricKey, number>;
  for (const k of RUBRIC_KEYS) {
    const v = (s as Record<string, unknown>)[k];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 5) {
      throw new CriticParseError(`score "${k}" must be an integer from 1 to 5`);
    }
    scores[k] = v;
  }
  const extra = Object.keys(s).filter((k) => !(RUBRIC_KEYS as readonly string[]).includes(k));
  if (extra.length > 0) throw new CriticParseError(`unexpected score keys: ${extra.join(', ')}`);
  const issues = obj.issues;
  if (!Array.isArray(issues) || !issues.every((i) => typeof i === 'string')) throw new CriticParseError('"issues" must be an array of strings');
  return { scores, issues: issues as string[] };
}

export interface CritiqueUsage {
  inputTokens: number;
  outputTokens: number;
  usd: number;
}

export interface CritiqueOutcome {
  result: CriticResult;
  usage: CritiqueUsage;
  /** How many calls it took (2 when the first answer did not parse). */
  attempts: number;
}

/** The JSON body for one critique call (exposed for tests). */
export function critiqueBody(png: Uint8Array, shotName: string): Record<string, unknown> {
  return {
    systemInstruction: { parts: [{ text: CRITIC_SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: buildRubricPrompt(shotName) }, { inlineData: { mimeType: 'image/png', data: toBase64(png) } }] }],
    generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 4096, thinkingConfig: { thinkingBudget: 512 } },
  };
}

/** One shot, with a single retry when the answer does not parse. Usage covers both attempts. */
export async function critiqueShot(client: GeminiClient, png: Uint8Array, shotName: string, model: string = GEMINI_CRITIC_MODEL): Promise<CritiqueOutcome> {
  let inputTokens = 0;
  let outputTokens = 0;
  let lastError: CriticParseError | undefined;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await client.generateContent(model, critiqueBody(png, shotName));
    inputTokens += res.usageMetadata?.promptTokenCount ?? 0;
    outputTokens += res.usageMetadata?.candidatesTokenCount ?? 0;
    try {
      const result = parseCriticJson(responseText(res));
      return { result, usage: { inputTokens, outputTokens, usd: geminiTokenUsd(model, inputTokens, outputTokens) }, attempts: attempt };
    } catch (e) {
      if (!(e instanceof CriticParseError)) throw e;
      lastError = e;
    }
  }
  throw new CriticParseError(`${shotName}: ${lastError?.message ?? 'unparseable'} (after 2 attempts)`);
}
