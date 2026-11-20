// Gemini REST client (generateContent). Used for image generation here and for the
// screenshot critic in tools/critic. The key goes in the x-goog-api-key header, never
// in the URL. The model name comes from config.ts or the caller, never from here.
import { GEMINI_BASE_URL, GEMINI_IMAGE_MODEL } from '../config.js';
import type { FetchLike, Sleep } from '../http.js';
import { sendJson, toBase64 } from '../http.js';

export type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };

export interface GeminiContent {
  role: string;
  parts: GeminiPart[];
}

export interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string; inlineData?: { mimeType?: string; data?: string } }> } }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number };
}

export interface GeminiClientOptions {
  apiKey: string;
  fetch?: FetchLike;
  sleep?: Sleep;
  baseUrl?: string;
}

export interface GeminiImageRequest {
  prompt: string;
  /** Overrides GEMINI_IMAGE_MODEL from config.ts. */
  model?: string;
  aspectRatio?: string;
  imageSize?: string;
  /** PNG or JPEG style references, sent after the prompt. */
  references?: Array<{ mimeType: string; data: Uint8Array }>;
}

export interface GeminiImageResult {
  images: Uint8Array[];
  mimeType: string;
  model: string;
}

export class GeminiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiError';
  }
}

export class GeminiClient {
  private readonly f: FetchLike;
  private readonly baseUrl: string;

  constructor(private readonly opts: GeminiClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.baseUrl = opts.baseUrl ?? GEMINI_BASE_URL;
  }

  /** The request URL for a model, exposed for dry-run output and tests. */
  endpoint(model: string): string {
    return `${this.baseUrl}/v1beta/models/${model}:generateContent`;
  }

  /** Low-level call shared by image generation and the critic. */
  async generateContent(model: string, body: Record<string, unknown>): Promise<GeminiResponse> {
    return sendJson<GeminiResponse>(
      this.f,
      this.endpoint(model),
      {
        method: 'POST',
        headers: { 'x-goog-api-key': this.opts.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      { service: 'gemini', secrets: [this.opts.apiKey], ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}) },
    );
  }

  /** Builds the JSON body for an image request (exposed for tests). */
  imageBody(req: GeminiImageRequest): Record<string, unknown> {
    const parts: GeminiPart[] = [{ text: req.prompt }];
    for (const r of req.references ?? []) parts.push({ inlineData: { mimeType: r.mimeType, data: toBase64(r.data) } });
    return {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: { aspectRatio: req.aspectRatio ?? '16:9', ...(req.imageSize ? { imageSize: req.imageSize } : {}) },
      },
    };
  }

  async generateImage(req: GeminiImageRequest): Promise<GeminiImageResult> {
    const model = req.model ?? GEMINI_IMAGE_MODEL;
    const res = await this.generateContent(model, this.imageBody(req));
    const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    const data = part?.inlineData?.data;
    if (!data) throw new GeminiError('Gemini returned no image (it may have refused the prompt)');
    return { images: [new Uint8Array(Buffer.from(data, 'base64'))], mimeType: part?.inlineData?.mimeType ?? 'image/png', model };
  }
}

/** Text of the first candidate, joined. */
export function responseText(res: GeminiResponse): string {
  const parts = res.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? '').join('');
}
