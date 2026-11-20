// Test helpers: a recording fake fetch and tiny response builders. No network.
import type { FetchLike } from './http.js';

export interface Call {
  url: string;
  init: RequestInit;
}

export function makeFetch(responder: (call: Call, index: number) => Response | Promise<Response>): { f: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (input: Parameters<FetchLike>[0], init?: RequestInit) => {
    const call: Call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return responder(call, calls.length - 1);
  }) as FetchLike;
  return { f, calls };
}

export const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export const bytesResponse = (data: Uint8Array, status = 200): Response => new Response(Buffer.from(data), { status });

export const headerOf = (call: Call, name: string): string | null => new Headers(call.init.headers).get(name);

export const bodyOf = (call: Call): Record<string, unknown> => JSON.parse(String(call.init.body)) as Record<string, unknown>;

/** A fetch that throws if anything calls it. */
export function noNetwork(): { f: FetchLike; calls: Call[] } {
  return makeFetch(() => {
    throw new Error('network call made where none was allowed');
  });
}

export const noSleep = async (): Promise<void> => {};
