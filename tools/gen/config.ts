// Model names and spend ceilings live here, never at call sites. Change a model by
// editing this file (or passing --model); every client reads it from here.

/** Gemini image model ("Nano Banana"). Checked against Stewart's key before first paid use. */
export const GEMINI_IMAGE_MODEL = 'gemini-nano-banana-2.1';
/** Gemini Flash model used by the screenshot critic. */
export const GEMINI_CRITIC_MODEL = 'gemini-3.8-flash';
/** Gemini model for the blind video critic (tools/critic/blind): the newest model on the key, verified 2026-12-03. */
export const GEMINI_BLIND_MODEL = 'gemini-4-neon';
export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';

export const MESHY_BASE_URL = 'https://api.meshy.ai/openapi';
export const MESHY_MODEL = 'meshy-7.1';

export const SKETCHFAB_BASE_URL = 'https://api.sketchfab.com/v3';
/** Only these Sketchfab licenses may be downloaded (same rule as Noclip). */
export const SKETCHFAB_ALLOWED_LICENSES: readonly string[] = ['cc0', 'by'];

export const ELEVENLABS_BASE_URL = 'https://api.elevenlabs.io';
export const ELEVENLABS_SFX_MODEL = 'eleven_text_to_sound_v2';
export const ELEVENLABS_TTS_MODEL = 'eleven_v4';
export const ELEVENLABS_MUSIC_MODEL = 'music_v2_5';
export const ELEVENLABS_VOICE_DESIGN_MODEL = 'eleven_ttv_v3';
export const ELEVENLABS_OUTPUT_FORMAT = 'mp3_44100_128';

/** Per-milestone cash ceilings in USD (STUDIO_PIPELINE section 3, PLAN milestones). */
export const MILESTONE_CEILINGS_USD: Readonly<Record<string, number>> = {
  M2: 40,
  M4: 30,
  M5: 15,
  M8: 25,
};

/** Cash cap for a batch that names neither a milestone nor --max-usd. */
export const DEFAULT_MAX_USD = 5;
