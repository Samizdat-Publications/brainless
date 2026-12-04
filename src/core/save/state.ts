// CPU state as snapshot entries: encodeState's JSON tree under "<prefix>.json" and its blobs under
// "<prefix>.0", "<prefix>.1", ... so CPU mirrors ride in the same container as the GPU buffers.
import { strFromU8, strToU8 } from 'fflate';
import { decodeState, encodeState } from './codec.ts';

export function stateEntries(prefix: string, value: unknown): Record<string, Uint8Array> {
  const { tree, blobs } = encodeState(value);
  const out: Record<string, Uint8Array> = { [`${prefix}.json`]: strToU8(JSON.stringify({ tree, n: blobs.length })) };
  blobs.forEach((b, i) => { out[`${prefix}.${i}`] = b; });
  return out;
}

export function stateFromEntries(prefix: string, entries: Readonly<Record<string, Uint8Array>>): unknown {
  const head = entries[`${prefix}.json`];
  if (!head) throw new Error(`snapshot has no ${prefix} state`);
  const { tree, n } = JSON.parse(strFromU8(head)) as { tree: unknown; n: number };
  const blobs = Array.from({ length: n }, (_, i) => {
    const b = entries[`${prefix}.${i}`];
    if (!b) throw new Error(`snapshot ${prefix} state is missing blob ${i}`);
    return b;
  });
  return decodeState(tree, blobs);
}
