// Gemini Files API: resumable upload, poll until ACTIVE, delete. The key goes in the x-goog-api-key
// header, never in a URL. Injectable fetch and sleep so tests never touch the network.
import { GEMINI_BASE_URL } from '../../gen/config.js';
import type { FetchLike, Sleep } from '../../gen/http.js';
import { realSleep, send, sendJson } from '../../gen/http.js';

export interface GeminiFile {
  name: string;
  uri: string;
  mimeType: string;
  state?: 'STATE_UNSPECIFIED' | 'PROCESSING' | 'ACTIVE' | 'FAILED';
  error?: { message?: string };
}

export interface FilesClientOptions {
  apiKey: string;
  fetch?: FetchLike;
  sleep?: Sleep;
  baseUrl?: string;
}

export class GeminiFilesClient {
  private readonly f: FetchLike;
  private readonly sleep: Sleep;
  private readonly base: string;

  constructor(private readonly opts: FilesClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.sleep = opts.sleep ?? realSleep;
    this.base = opts.baseUrl ?? GEMINI_BASE_URL;
  }

  private req() {
    return { service: 'gemini files', secrets: [this.opts.apiKey], sleep: this.sleep };
  }

  /** Resumable upload in one chunk (start, then upload plus finalize). */
  async upload(bytes: Uint8Array, mimeType: string, displayName: string): Promise<GeminiFile> {
    const start = await send(this.f, `${this.base}/upload/v1beta/files`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': this.opts.apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
    }, this.req());
    const uploadUrl = start.headers.get('x-goog-upload-url');
    if (!uploadUrl) throw new Error('gemini files: no upload URL in the start response');
    const done = await sendJson<{ file?: GeminiFile }>(this.f, uploadUrl, {
      method: 'POST',
      headers: {
        'x-goog-api-key': this.opts.apiKey,
        'Content-Length': String(bytes.byteLength),
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: bytes,
    }, this.req());
    if (!done.file?.name || !done.file.uri) throw new Error('gemini files: upload finished without a file record');
    return done.file;
  }

  async get(name: string): Promise<GeminiFile> {
    return sendJson<GeminiFile>(this.f, `${this.base}/v1beta/${name}`, { method: 'GET', headers: { 'x-goog-api-key': this.opts.apiKey } }, this.req());
  }

  /** Polls until the file is ACTIVE (videos are processed after upload). Throws on FAILED or timeout. */
  async waitActive(file: GeminiFile, timeoutMs = 600000, everyMs = 4000): Promise<GeminiFile> {
    let cur = file;
    const t0 = Date.now();
    for (;;) {
      if (cur.state === 'ACTIVE' || cur.state === undefined) return cur;
      if (cur.state === 'FAILED') throw new Error(`gemini files: processing failed for ${cur.name}: ${cur.error?.message ?? 'no reason given'}`);
      if (Date.now() - t0 > timeoutMs) throw new Error(`gemini files: ${cur.name} still ${cur.state} after ${Math.round(timeoutMs / 1000)} s`);
      await this.sleep(everyMs);
      cur = await this.get(cur.name);
    }
  }

  async remove(name: string): Promise<void> {
    await send(this.f, `${this.base}/v1beta/${name}`, { method: 'DELETE', headers: { 'x-goog-api-key': this.opts.apiKey } }, this.req());
  }
}
