// Meshy REST client: image-to-3D (with remesh options), standalone remesh, retexture,
// task polling, balance. Endpoints and request shapes ported from Noclip
// build_entity_meshy.py and seked meshy.py. Auth is a Bearer header. Download URLs
// are signed, so they are fetched without auth and never logged or stored.
import { MESHY_BASE_URL, MESHY_MODEL } from '../config.js';
import type { FetchLike, Sleep } from '../http.js';
import { realSleep, sendBytes, sendJson } from '../http.js';

export type MeshyTaskKind = 'image-to-3d' | 'remesh' | 'retexture';
export type MeshyStatus = 'PENDING' | 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED' | 'CANCELED';

export interface MeshyClientOptions {
  apiKey: string;
  fetch?: FetchLike;
  sleep?: Sleep;
  baseUrl?: string;
}

export interface ImageTo3dOptions {
  /** A public URL or a data URI (data:image/png;base64,...). */
  imageUrl: string;
  /** Overrides MESHY_MODEL from config.ts. */
  aiModel?: string;
  shouldTexture?: boolean;
  enablePbr?: boolean;
  shouldRemesh?: boolean;
  topology?: 'triangle' | 'quad';
  targetPolycount?: number;
  targetFormats?: string[];
  originAt?: 'bottom' | 'center';
  imageEnhancement?: boolean;
  removeLighting?: boolean;
  textureResolution?: '1k' | '2k' | '4k';
}

export interface RemeshOptions {
  inputTaskId: string;
  topology?: 'triangle' | 'quad';
  targetPolycount?: number;
  targetFormats?: string[];
  originAt?: 'bottom' | 'center';
}

export interface RetextureOptions {
  /** Retexture a finished Meshy task, or give modelUrl (public URL or data URI of a GLB). */
  inputTaskId?: string;
  modelUrl?: string;
  textStylePrompt?: string;
  imageStyleUrl?: string;
  enablePbr?: boolean;
  enableOriginalUv?: boolean;
}

export interface MeshyTask {
  id: string;
  status: MeshyStatus;
  progress?: number;
  model_urls?: Record<string, string>;
  texture_urls?: unknown[];
  thumbnail_url?: string;
  task_error?: { message?: string } | null;
}

export class MeshyTaskError extends Error {
  constructor(
    readonly taskId: string,
    readonly status: MeshyStatus,
    message: string,
  ) {
    super(message);
    this.name = 'MeshyTaskError';
  }
}

export class MeshyClient {
  private readonly f: FetchLike;
  private readonly sleep: Sleep;
  private readonly baseUrl: string;

  constructor(private readonly opts: MeshyClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? realSleep;
    this.baseUrl = opts.baseUrl ?? MESHY_BASE_URL;
  }

  private headers(): Record<string, string> {
    return { authorization: `Bearer ${this.opts.apiKey}`, 'content-type': 'application/json' };
  }
  private req() {
    return { service: 'meshy', secrets: [this.opts.apiKey], sleep: this.sleep } as const;
  }

  url(path: string): string {
    return `${this.baseUrl}/v1/${path}`;
  }

  /** Request body for image-to-3D (exposed for tests and dry runs). Defaults follow Noclip. */
  imageTo3dBody(o: ImageTo3dOptions): Record<string, unknown> {
    return {
      ai_model: o.aiModel ?? MESHY_MODEL,
      image_url: o.imageUrl,
      should_texture: o.shouldTexture ?? true,
      enable_pbr: o.enablePbr ?? true,
      should_remesh: o.shouldRemesh ?? true,
      topology: o.topology ?? 'triangle',
      target_polycount: o.targetPolycount ?? 40000,
      target_formats: o.targetFormats ?? ['glb'],
      origin_at: o.originAt ?? 'bottom',
      image_enhancement: o.imageEnhancement ?? true,
      remove_lighting: o.removeLighting ?? true,
      texture_resolution: o.textureResolution ?? '2k',
      moderation: false,
    };
  }

  remeshBody(o: RemeshOptions): Record<string, unknown> {
    return {
      input_task_id: o.inputTaskId,
      topology: o.topology ?? 'triangle',
      target_polycount: o.targetPolycount ?? 20000,
      target_formats: o.targetFormats ?? ['glb'],
      origin_at: o.originAt ?? 'bottom',
    };
  }

  retextureBody(o: RetextureOptions): Record<string, unknown> {
    if (!o.inputTaskId && !o.modelUrl) throw new Error('retexture needs inputTaskId or modelUrl');
    return {
      ...(o.inputTaskId ? { input_task_id: o.inputTaskId } : { model_url: o.modelUrl }),
      ...(o.textStylePrompt ? { text_style_prompt: o.textStylePrompt } : {}),
      ...(o.imageStyleUrl ? { image_style_url: o.imageStyleUrl } : {}),
      enable_pbr: o.enablePbr ?? true,
      enable_original_uv: o.enableOriginalUv ?? true,
    };
  }

  private async create(kind: MeshyTaskKind, body: Record<string, unknown>): Promise<string> {
    const r = await sendJson<{ result: string }>(this.f, this.url(kind), { method: 'POST', headers: this.headers(), body: JSON.stringify(body) }, this.req());
    return r.result;
  }

  createImageTo3d(o: ImageTo3dOptions): Promise<string> {
    return this.create('image-to-3d', this.imageTo3dBody(o));
  }
  createRemesh(o: RemeshOptions): Promise<string> {
    return this.create('remesh', this.remeshBody(o));
  }
  createRetexture(o: RetextureOptions): Promise<string> {
    return this.create('retexture', this.retextureBody(o));
  }

  getTask(kind: MeshyTaskKind, id: string): Promise<MeshyTask> {
    return sendJson<MeshyTask>(this.f, this.url(`${kind}/${id}`), { method: 'GET', headers: this.headers() }, this.req());
  }

  /** Polls until the task succeeds. Throws MeshyTaskError on FAILED or CANCELED and on timeout. */
  async poll(kind: MeshyTaskKind, id: string, o: { intervalMs?: number; timeoutMs?: number; onProgress?: (t: MeshyTask) => void } = {}): Promise<MeshyTask> {
    const interval = o.intervalMs ?? 20_000;
    const timeout = o.timeoutMs ?? 30 * 60_000;
    let waited = 0;
    for (;;) {
      const t = await this.getTask(kind, id);
      o.onProgress?.(t);
      if (t.status === 'SUCCEEDED') return t;
      if (t.status === 'FAILED' || t.status === 'CANCELED') {
        throw new MeshyTaskError(id, t.status, `Meshy task ${id} ${t.status}: ${t.task_error?.message ?? 'no detail'}`);
      }
      if (waited >= timeout) throw new MeshyTaskError(id, t.status, `Meshy task ${id} still ${t.status} after ${Math.round(timeout / 60000)} min`);
      await this.sleep(interval);
      waited += interval;
    }
  }

  async balance(): Promise<number> {
    const r = await sendJson<{ balance: number }>(this.f, this.url('balance'), { method: 'GET', headers: this.headers() }, this.req());
    return r.balance;
  }

  /** Downloads a signed result URL. No auth header is sent, and the URL is never logged. */
  download(signedUrl: string): Promise<Uint8Array> {
    return sendBytes(this.f, signedUrl, { method: 'GET' }, { service: 'meshy-download', secrets: [this.opts.apiKey], sleep: this.sleep });
  }
}
