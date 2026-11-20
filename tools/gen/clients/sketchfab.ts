// Sketchfab Data API v3: model info (with license), search, download URL. Ported from
// Noclip sketchfab_fetch.py. Only licenses in SKETCHFAB_ALLOWED_LICENSES may be
// downloaded. Auth is "Token <token>". Download links are signed and short-lived: they
// are used at once and never stored.
import { SKETCHFAB_ALLOWED_LICENSES, SKETCHFAB_BASE_URL } from '../config.js';
import type { FetchLike, Sleep } from '../http.js';
import { sendBytes, sendJson } from '../http.js';

export interface SketchfabClientOptions {
  token: string;
  fetch?: FetchLike;
  sleep?: Sleep;
  baseUrl?: string;
}

export interface SketchfabModelInfo {
  uid: string;
  name: string;
  /** License slug such as cc0 or by, or null when not reported. */
  license: string | null;
  licenseLabel: string | null;
  author: string | null;
  viewerUrl: string;
  faceCount: number | null;
  /** Size in bytes of the glb archive, when offered. */
  glbSize: number | null;
  downloadable: boolean;
}

interface RawModel {
  uid: string;
  name?: string;
  viewerUrl?: string;
  faceCount?: number;
  isDownloadable?: boolean;
  license?: { slug?: string; label?: string } | string | null;
  user?: { displayName?: string; username?: string };
  archives?: { glb?: { size?: number } };
}

interface RawDownload {
  glb?: { url: string; size?: number };
  gltf?: { url: string; size?: number };
}

export class LicenseNotAllowedError extends Error {
  constructor(
    readonly uid: string,
    readonly license: string | null,
  ) {
    super(`Sketchfab ${uid}: license ${license ?? 'unknown'} is not allowed (only ${SKETCHFAB_ALLOWED_LICENSES.join(', ')})`);
    this.name = 'LicenseNotAllowedError';
  }
}

export function isAllowedLicense(slug: string | null | undefined): boolean {
  return slug != null && SKETCHFAB_ALLOWED_LICENSES.includes(slug);
}

export function parseModelInfo(m: RawModel): SketchfabModelInfo {
  const lic = m.license;
  return {
    uid: m.uid,
    name: m.name ?? '',
    license: typeof lic === 'string' ? lic : (lic?.slug ?? null),
    licenseLabel: typeof lic === 'string' ? null : (lic?.label ?? null),
    author: m.user?.displayName ?? m.user?.username ?? null,
    viewerUrl: m.viewerUrl ?? `https://sketchfab.com/3d-models/${m.uid}`,
    faceCount: m.faceCount ?? null,
    glbSize: m.archives?.glb?.size ?? null,
    downloadable: m.isDownloadable === true,
  };
}

export class SketchfabClient {
  private readonly f: FetchLike;
  private readonly baseUrl: string;

  constructor(private readonly opts: SketchfabClientOptions) {
    this.f = opts.fetch ?? fetch;
    this.baseUrl = opts.baseUrl ?? SKETCHFAB_BASE_URL;
  }

  private headers(): Record<string, string> {
    return { authorization: `Token ${this.opts.token}` };
  }
  private req() {
    return { service: 'sketchfab', secrets: [this.opts.token], ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}) };
  }

  modelUrl(uid: string): string {
    return `${this.baseUrl}/models/${uid}`;
  }
  downloadEndpoint(uid: string): string {
    return `${this.baseUrl}/models/${uid}/download`;
  }

  async info(uid: string): Promise<SketchfabModelInfo> {
    const m = await sendJson<RawModel>(this.f, this.modelUrl(uid), { method: 'GET', headers: this.headers() }, this.req());
    return parseModelInfo(m);
  }

  /** Searches downloadable models under one allowed license. */
  async search(q: string, o: { license?: string; maxFaces?: number; count?: number } = {}): Promise<SketchfabModelInfo[]> {
    const license = o.license ?? 'cc0';
    if (!isAllowedLicense(license)) throw new LicenseNotAllowedError('search', license);
    const params = new URLSearchParams({
      type: 'models',
      q,
      downloadable: 'true',
      license,
      sort_by: '-likeCount',
      count: String(o.count ?? 24),
      ...(o.maxFaces ? { max_face_count: String(o.maxFaces) } : {}),
    });
    const r = await sendJson<{ results?: RawModel[] }>(this.f, `${this.baseUrl}/search?${params.toString()}`, { method: 'GET', headers: this.headers() }, this.req());
    return (r.results ?? []).map((m) => {
      const info = parseModelInfo(m);
      return info.license === null ? { ...info, license } : info;
    });
  }

  /** Checks the license, then returns the short-lived archive URL (glb preferred, else gltf). */
  async downloadInfo(uid: string): Promise<{ info: SketchfabModelInfo; format: 'glb' | 'gltf'; url: string; size: number | null }> {
    const info = await this.info(uid);
    if (!isAllowedLicense(info.license)) throw new LicenseNotAllowedError(uid, info.license);
    const d = await sendJson<RawDownload>(this.f, this.downloadEndpoint(uid), { method: 'GET', headers: this.headers() }, this.req());
    const pick = d.glb ?? d.gltf;
    if (!pick) throw new Error(`Sketchfab ${uid}: no glb or gltf archive offered`);
    return { info, format: d.glb ? 'glb' : 'gltf', url: pick.url, size: pick.size ?? null };
  }

  /** Fetches the archive. The signed URL is not sent the Token header. */
  fetchArchive(signedUrl: string): Promise<Uint8Array> {
    return sendBytes(this.f, signedUrl, { method: 'GET' }, { service: 'sketchfab-download', secrets: [this.opts.token], ...(this.opts.sleep ? { sleep: this.opts.sleep } : {}) });
  }
}
