// Token estimate and cash guard for the blind video critic. All figures are approximate: Gemini bills
// what it bills, and the ledger records the usage the API reports.
import { geminiTokenUsd, round6 } from '../../gen/prices.js';

/** Video at the default media resolution: about 258 tokens per sampled frame (1 fps) plus 32 per second of audio. */
export const VIDEO_TOKENS_PER_SECOND = 300;
/** One still image (the screenshot critic's figure for a 2560x1440 PNG, deliberately on the high side). */
export const STILL_TOKENS = 2100;
/** Output cap per call, thinking included; the estimate assumes the whole cap is used. */
export const BLIND_MAX_OUTPUT_TOKENS = 12000;
export const BLIND_THINKING_BUDGET = 4096;

export function estimateInputTokens(videoSeconds: number, stills: number, promptChars: number): number {
  return Math.ceil(videoSeconds * VIDEO_TOKENS_PER_SECOND + stills * STILL_TOKENS + promptChars / 4);
}

/** Worst case for one attempt: the estimated input plus the full output cap. */
export function estimateCallUsd(model: string, inputTokens: number, maxOutputTokens: number = BLIND_MAX_OUTPUT_TOKENS): number {
  return geminiTokenUsd(model, inputTokens, maxOutputTokens);
}

export interface GuardDecision {
  ok: boolean;
  /** Spent so far plus this call's worst case. */
  projected: number;
  reason: string;
}

/** May the next call run? It may only when what is spent plus its worst case stays inside the cap. */
export function guardCall(spentUsd: number, callUsd: number, capUsd: number): GuardDecision {
  if (!(capUsd > 0)) return { ok: false, projected: spentUsd + callUsd, reason: '--max-usd must be a positive number' };
  const projected = round6(spentUsd + callUsd);
  if (projected > capUsd + 1e-9) {
    return { ok: false, projected, reason: `$${spentUsd.toFixed(4)} spent plus up to $${callUsd.toFixed(4)} for the next call would pass the $${capUsd} cap` };
  }
  return { ok: true, projected, reason: 'inside the cap' };
}

/** Billed output: candidates plus thinking tokens. */
export function usageUsd(model: string, usage: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } | undefined): { input: number; output: number; usd: number } {
  const input = usage?.promptTokenCount ?? 0;
  const output = (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
  return { input, output, usd: geminiTokenUsd(model, input, output) };
}
