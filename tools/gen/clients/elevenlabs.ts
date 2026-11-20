// ElevenLabs REST client: voice design (previews, then save), TTS, sound effects (with
// the loop option), music, and the free subscription balance. Endpoints ported from
// 13fSimV2 (pilot_save.py, render_v2.py, sfx/generate.py) and woolgather gen-music.mjs.
// Auth is the xi-api-key header. Voices are always designed from text, never cloned.
import {
  ELEVENLABS_BASE_URL,
  ELEVENLABS_MUSIC_MODEL,
  ELEVENLABS_OUTPUT_FORMAT,
  ELEVENLABS_SFX_MODEL,
  ELEVENLABS_TTS_MODEL,
  ELEVENLABS_VOICE_DESIGN_MODEL,
} from '../config.js';
import type { FetchLike, Sleep } from '../http.js';
import { HttpError, sendBytes, sendJson } from '../http.js';

export interface ElevenLabsClientOptions {
  apiKey: string;
  fetch?: FetchLike;
  sleep?: Sleep;
  baseUrl?: string;
}

export interface VoiceDesignOptions {
  /** Plain-English description of the voice. */
  description: string;
  /** Sample line (100 to 1000 characters). Omit with autoText to let ElevenLabs write one. */
  text?: string;
  autoText?: boolean;
  modelId?: string;
}

export interface VoicePreview {
  generatedVoiceId: string;
  audio: Uint8Array;
  mediaType: string;
  durationSecs: number | null;
}

export interface TtsOptions {
  voiceId: string;
  text: string;
  modelId?: string;
  stability?: number;
  similarityBoost?: number;
  style?: number;
}

export interface SfxOptions {
  text: string;
  /** 0.5 to 30 seconds. Omit to let the model choose. */
  durationSeconds?: number;
  loop?: boolean;
  promptInfluence?: number;
  modelId?: string;
}

export interface MusicOptions {
  prompt: string;
  lengthMs: number;
  modelId?: string;
  instrumental?: boolean;
}

export class ElevenLabsClient {
  private readonly f: FetchLike;
  private readonly baseUrl: string;

  constructor(private readonly opts: ElevenLabsClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.baseUrl = opts.baseUrl ?? ELEVENLABS_BASE_URL;
  }

  private headers(): Record<string, string> {
    return { 'xi-api-key': this.opts.apiKey, 'content-type': 'application/json' };
  }
  private req() {
    return { service: 'elevenlabs', secrets: [this.opts.apiKey], ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}) };
  }
  private post(body: unknown): RequestInit {
    return { method: 'POST', headers: { ...this.headers(), accept: '*/*' }, body: JSON.stringify(body) };
  }

  url(path: string): string {
    return `${this.baseUrl}${path}`;
  }

  voiceDesignBody(o: VoiceDesignOptions): Record<string, unknown> {
    return {
      voice_description: o.description,
      model_id: o.modelId ?? ELEVENLABS_VOICE_DESIGN_MODEL,
      ...(o.text ? { text: o.text } : {}),
      ...(o.autoText || !o.text ? { auto_generate_text: true } : {}),
    };
  }

  async designVoice(o: VoiceDesignOptions): Promise<VoicePreview[]> {
    const r = await sendJson<{ previews?: Array<{ generated_voice_id: string; audio_base_64: string; media_type?: string; duration_secs?: number }> }>(
      this.f,
      this.url('/v1/text-to-voice/design'),
      this.post(this.voiceDesignBody(o)),
      this.req(),
    );
    return (r.previews ?? []).map((p) => ({
      generatedVoiceId: p.generated_voice_id,
      audio: new Uint8Array(Buffer.from(p.audio_base_64, 'base64')),
      mediaType: p.media_type ?? 'audio/mpeg',
      durationSecs: p.duration_secs ?? null,
    }));
  }

  /** Keeps a chosen preview as a permanent voice. Returns the voice id. */
  async saveVoice(o: { name: string; description: string; generatedVoiceId: string }): Promise<string> {
    const r = await sendJson<{ voice_id: string }>(
      this.f,
      this.url('/v1/text-to-voice'),
      this.post({ voice_name: o.name, voice_description: o.description, generated_voice_id: o.generatedVoiceId }),
      this.req(),
    );
    return r.voice_id;
  }

  ttsBody(o: TtsOptions): Record<string, unknown> {
    return {
      text: o.text,
      model_id: o.modelId ?? ELEVENLABS_TTS_MODEL,
      voice_settings: { stability: o.stability ?? 0.5, similarity_boost: o.similarityBoost ?? 0.8, style: o.style ?? 0.2, use_speaker_boost: true },
    };
  }

  tts(o: TtsOptions): Promise<Uint8Array> {
    return sendBytes(this.f, this.url(`/v1/text-to-speech/${o.voiceId}?output_format=${ELEVENLABS_OUTPUT_FORMAT}`), this.post(this.ttsBody(o)), this.req());
  }

  sfxBody(o: SfxOptions, withLoop = true): Record<string, unknown> {
    return {
      text: o.text,
      model_id: o.modelId ?? ELEVENLABS_SFX_MODEL,
      prompt_influence: o.promptInfluence ?? 0.5,
      ...(o.durationSeconds !== undefined ? { duration_seconds: o.durationSeconds } : {}),
      ...(withLoop && o.loop ? { loop: true } : {}),
    };
  }

  /** Sound effect. If the API rejects the loop option with 422 the call is retried once without it. */
  async sfx(o: SfxOptions): Promise<{ audio: Uint8Array; loopApplied: boolean }> {
    const url = this.url(`/v1/sound-generation?output_format=${ELEVENLABS_OUTPUT_FORMAT}`);
    try {
      return { audio: await sendBytes(this.f, url, this.post(this.sfxBody(o)), this.req()), loopApplied: o.loop === true };
    } catch (e) {
      if (o.loop && e instanceof HttpError && e.status === 422) {
        return { audio: await sendBytes(this.f, url, this.post(this.sfxBody(o, false)), this.req()), loopApplied: false };
      }
      throw e;
    }
  }

  musicBody(o: MusicOptions): Record<string, unknown> {
    return { prompt: o.prompt, music_length_ms: o.lengthMs, model_id: o.modelId ?? ELEVENLABS_MUSIC_MODEL, force_instrumental: o.instrumental ?? true };
  }

  music(o: MusicOptions): Promise<Uint8Array> {
    return sendBytes(this.f, this.url(`/v1/music?output_format=${ELEVENLABS_OUTPUT_FORMAT}`), this.post(this.musicBody(o)), this.req());
  }

  /** Free read: credits used and left on the plan. */
  async balance(): Promise<{ tier: string; used: number; limit: number; left: number }> {
    const r = await sendJson<{ tier: string; character_count: number; character_limit: number }>(
      this.f,
      this.url('/v1/user/subscription'),
      { method: 'GET', headers: this.headers() },
      this.req(),
    );
    return { tier: r.tier, used: r.character_count, limit: r.character_limit, left: r.character_limit - r.character_count };
  }
}
