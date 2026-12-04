// Price estimates. Every figure is approximate and says where it came from; real
// spend is whatever the vendor bills. Gemini is cash (USD). Meshy and ElevenLabs are
// prepaid credits and are tracked as credits, never converted to cash.
import { ELEVENLABS_MUSIC_MODEL } from './config.js';

export type CreditUnit = 'Meshy cr' | 'EL cr';

export interface Cost {
  /** Cash in USD (0 for prepaid credits and free calls). */
  usd: number;
  credits?: { unit: CreditUnit; amount: number };
  /** Where the number came from. */
  basis: string;
  /** True when the figure is a guess beyond the documented range. */
  approximate: boolean;
}

export const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Gemini per-image USD by model and size tier (standard tier). From Disclosure Day, checked 2026-11-06. */
const GEMINI_IMAGE_USD: Record<string, Record<string, number>> = {
  'gemini-nano-banana-2.1': { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 },
  'gemini-3-pro-image': { '1K': 0.134, '2K': 0.134, '4K': 0.24 },
};

export function geminiImageCost(model: string, imageSize: string, count = 1): Cost {
  const tier = imageSize.toUpperCase();
  const known = GEMINI_IMAGE_USD[model]?.[tier];
  const unit = known ?? 0.24;
  return {
    usd: round6(unit * count),
    basis: `${model} at ${tier} x ${count}${known === undefined ? ' (not in price table, assumed $0.24 each)' : ''}`,
    approximate: known === undefined,
  };
}

/** Gemini text and vision token prices, USD per 1M tokens (input, output). Estimates. */
// gemini-4-neon: approximate ($2.50 in, $15 out per 1M tokens), assumed at Pro rates on 2026-12-03, not checked
// against a published price sheet. Listed first so its row wins.
const GEMINI_TOKEN_USD_PER_M: Array<{ match: string; input: number; output: number }> = [
  { match: 'gemini-4-neon', input: 2.5, output: 15.0 },
  { match: 'flash', input: 1.0, output: 4.0 },
  { match: 'hydrogen', input: 1.5, output: 7.5 },
  { match: 'pro', input: 2.5, output: 15.0 },
];

export function geminiTokenUsd(model: string, inputTokens: number, outputTokens: number): number {
  const row = GEMINI_TOKEN_USD_PER_M.find((r) => model.includes(r.match)) ?? { input: 2.5, output: 15.0 };
  return round6((inputTokens * row.input + outputTokens * row.output) / 1e6);
}

/** Rough input tokens for one 2560x1440 PNG: 8 tiles of 768 px at 258 tokens each. */
export const CRITIC_IMAGE_TOKENS = 2100;
export const CRITIC_MAX_OUTPUT_TOKENS = 1600;

export function criticCallUsd(model: string, promptTokens: number): number {
  return geminiTokenUsd(model, promptTokens + CRITIC_IMAGE_TOKENS, CRITIC_MAX_OUTPUT_TOKENS);
}

/** Meshy credits (approximate, from the Noclip run that spent 30 per textured image-to-3D). */
export const MESHY_CREDITS = { meshOnly: 20, texture: 10, remesh: 5, retexture: 10 } as const;

export function meshyImageTo3dCost(shouldTexture: boolean): Cost {
  const amount = MESHY_CREDITS.meshOnly + (shouldTexture ? MESHY_CREDITS.texture : 0);
  return { usd: 0, credits: { unit: 'Meshy cr', amount }, basis: `image-to-3D, ${shouldTexture ? 'textured' : 'untextured'} (approximate)`, approximate: true };
}
export function meshyRemeshCost(): Cost {
  return { usd: 0, credits: { unit: 'Meshy cr', amount: MESHY_CREDITS.remesh }, basis: 'remesh (approximate)', approximate: true };
}
export function meshyRetextureCost(): Cost {
  return { usd: 0, credits: { unit: 'Meshy cr', amount: MESHY_CREDITS.retexture }, basis: 'retexture (approximate)', approximate: true };
}

/** ElevenLabs credits. SFX: 40 per second at a set duration (documented). TTS: about 1 per character. */
export const EL_SFX_CREDITS_PER_SECOND = 40;
export const EL_TTS_CREDITS_PER_CHAR = 1;
/** Music credits are not published; this is a placeholder, so music is always flagged approximate. */
export const EL_MUSIC_CREDITS_PER_SECOND = 17;

export function elSfxCost(durationSeconds: number | undefined, count = 1): Cost {
  const secs = durationSeconds ?? 5;
  const amount = Math.round(EL_SFX_CREDITS_PER_SECOND * secs * count);
  return {
    usd: 0,
    credits: { unit: 'EL cr', amount },
    basis: `sound effect ${durationSeconds === undefined ? '(auto duration, assumed 5 s)' : `${secs} s`} x ${count}`,
    approximate: durationSeconds === undefined,
  };
}
export function elTtsCost(text: string): Cost {
  return { usd: 0, credits: { unit: 'EL cr', amount: Math.round(text.length * EL_TTS_CREDITS_PER_CHAR) }, basis: `TTS, ${text.length} characters`, approximate: true };
}
export function elMusicCost(lengthMs: number): Cost {
  const amount = Math.round((lengthMs / 1000) * EL_MUSIC_CREDITS_PER_SECOND);
  return { usd: 0, credits: { unit: 'EL cr', amount }, basis: `${ELEVENLABS_MUSIC_MODEL} for ${lengthMs / 1000} s (credits not published, placeholder rate)`, approximate: true };
}
export function elVoiceDesignCost(): Cost {
  return { usd: 0, credits: { unit: 'EL cr', amount: 0 }, basis: 'voice design previews (assumed free, read the balance after)', approximate: true };
}
export const FREE_COST: Cost = { usd: 0, basis: 'free call', approximate: false };

export function formatCost(c: Cost): string {
  const parts: string[] = [];
  if (c.usd > 0) parts.push(`$${c.usd.toFixed(c.usd < 0.1 ? 4 : 2)}`);
  if (c.credits) parts.push(`${c.credits.amount} ${c.credits.unit}`);
  if (parts.length === 0) parts.push('$0');
  return parts.join(' + ') + (c.approximate ? ' (approx)' : '');
}
