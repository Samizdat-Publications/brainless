// Shared HTTP plumbing. Every client takes an injectable fetch and sleep so tests
// run against fakes and never touch the network.

export type FetchLike = typeof fetch;
export type Sleep = (ms: number) => Promise<void>;

export const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(
    readonly service: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Replaces every secret value in text with a marker. */
export function scrub(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join('[redacted]');
  return out;
}

export interface RequestOptions {
  service: string;
  secrets?: readonly string[];
  sleep?: Sleep;
  /** How many times a 429 is retried (default 4). */
  maxRetries?: number;
}

/**
 * fetch with a polite 429 backoff and clear errors. 402 means out of credits and is not
 * retried. The error text is scrubbed and never includes the request URL or headers.
 */
export async function send(f: FetchLike, url: string, init: RequestInit, opts: RequestOptions): Promise<Response> {
  const sleep = opts.sleep ?? realSleep;
  const max = opts.maxRetries ?? 4;
  const secrets = opts.secrets ?? [];
  for (let attempt = 0; ; attempt++) {
    const res = await f(url, init);
    if (res.status === 429 && attempt < max) {
      const ra = Number(res.headers.get('retry-after'));
      const wait = Number.isFinite(ra) && ra > 0 ? Math.min(ra, 60) : Math.min(5 * 2 ** attempt, 60);
      await sleep(wait * 1000);
      continue;
    }
    if (res.ok) return res;
    const body = scrub((await res.text().catch(() => '')).slice(0, 300), secrets);
    if (res.status === 402) throw new HttpError(opts.service, 402, `${opts.service}: insufficient credits (402). ${body}`);
    throw new HttpError(opts.service, res.status, `${opts.service}: HTTP ${res.status}. ${body}`);
  }
}

export async function sendJson<T>(f: FetchLike, url: string, init: RequestInit, opts: RequestOptions): Promise<T> {
  const res = await send(f, url, init, opts);
  return (await res.json()) as T;
}

export async function sendBytes(f: FetchLike, url: string, init: RequestInit, opts: RequestOptions): Promise<Uint8Array> {
  const res = await send(f, url, init, opts);
  return new Uint8Array(await res.arrayBuffer());
}

export function toBase64(data: Uint8Array): string {
  return Buffer.from(data).toString('base64');
}
