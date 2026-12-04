// Snapshot container: one self-describing byte array for IndexedDB records and exported files.
//
//   magic (8 ASCII bytes, caller's choice, e.g. "MYGAME01")
//   u32 container version (CONTAINER_VERSION), u32 header length (little endian)
//   header: UTF-8 JSON { meta, entries: [{ name, bytes, stored, codec }] }
//   entry payloads, in header order (deflate-compressed or raw)
//
// A Snapshot is { meta, entries }: meta is any JSON value the game wants (its own format version, names,
// clocks); entries are named raw byte arrays (GPU buffer copies, encodeState blobs). Compression runs
// through fflate, in a worker when the platform has one (async), so a 60 MB dish does not freeze a frame.
import { deflate, deflateSync, inflate, inflateSync, strFromU8, strToU8 } from 'fflate';

export const CONTAINER_VERSION = 1;

export interface Snapshot {
  meta: Record<string, unknown>;
  entries: Record<string, Uint8Array>;
}

export interface PackOptions {
  /** Exactly 8 ASCII characters that open the file (the game's file signature). */
  magic: string;
  /** Deflate level 0 to 9 (default 1: fast; fields with empty agar compress well even at 1). */
  level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  /** Compress on the calling thread (tests, tiny snapshots). Default false: fflate's worker path. */
  sync?: boolean;
}

interface EntryHeader { name: string; bytes: number; stored: number; codec: 'deflate' | 'raw' }

function checkMagic(magic: string): Uint8Array {
  if (magic.length !== 8 || !/^[\x20-\x7e]{8}$/.test(magic)) throw new Error('snapshot magic must be 8 printable ASCII characters');
  return strToU8(magic);
}

/** Deflates bytes (fflate; async in a worker unless `sync`). */
export function compressBytes(data: Uint8Array, level: PackOptions['level'] = 1, sync = false): Promise<Uint8Array> {
  if (sync || typeof Worker === 'undefined') return Promise.resolve(deflateSync(data, { level }));
  return new Promise((res, rej) => deflate(data, { level }, (err, out) => (err ? rej(err) : res(out))));
}

/** Inflates bytes produced by compressBytes. `size` (the raw length) lets fflate allocate once. */
export function decompressBytes(data: Uint8Array, size?: number, sync = false): Promise<Uint8Array> {
  const opts = size !== undefined ? { size } : {};
  if (sync || typeof Worker === 'undefined') return Promise.resolve(inflateSync(data, size !== undefined ? { out: new Uint8Array(size) } : undefined));
  return new Promise((res, rej) => inflate(data, opts, (err, out) => (err ? rej(err) : res(out))));
}

/** Packs a snapshot into one byte array. Entries under 256 bytes are stored raw. */
export async function packSnapshot(snap: Snapshot, opts: PackOptions): Promise<Uint8Array> {
  const magic = checkMagic(opts.magic);
  const names = Object.keys(snap.entries);
  const payloads = await Promise.all(names.map(async (name) => {
    const raw = snap.entries[name]!;
    if (raw.byteLength < 256) return { codec: 'raw' as const, data: raw };
    return { codec: 'deflate' as const, data: await compressBytes(raw, opts.level ?? 1, opts.sync) };
  }));
  const entries: EntryHeader[] = names.map((name, i) => ({ name, bytes: snap.entries[name]!.byteLength, stored: payloads[i]!.data.byteLength, codec: payloads[i]!.codec }));
  const header = strToU8(JSON.stringify({ meta: snap.meta, entries }));
  const total = 16 + header.byteLength + payloads.reduce((s, p) => s + p.data.byteLength, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  out.set(magic, 0);
  dv.setUint32(8, CONTAINER_VERSION, true);
  dv.setUint32(12, header.byteLength, true);
  out.set(header, 16);
  let o = 16 + header.byteLength;
  for (const p of payloads) { out.set(p.data, o); o += p.data.byteLength; }
  return out;
}

/** Reads only the header (meta and entry table) without inflating anything. Throws on a foreign file. */
export function peekSnapshot(bytes: Uint8Array, magic: string): { meta: Record<string, unknown>; entries: EntryHeader[]; version: number } {
  const want = checkMagic(magic);
  if (bytes.byteLength < 16) throw new Error('not a snapshot: too short');
  for (let i = 0; i < 8; i++) if (bytes[i] !== want[i]) throw new Error(`not a ${magic} file`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint32(8, true);
  if (version > CONTAINER_VERSION) throw new Error(`snapshot container version ${version} is newer than this build (${CONTAINER_VERSION})`);
  const hl = dv.getUint32(12, true);
  if (16 + hl > bytes.byteLength) throw new Error('snapshot header is truncated');
  const head = JSON.parse(strFromU8(bytes.subarray(16, 16 + hl))) as { meta: Record<string, unknown>; entries: EntryHeader[] };
  return { meta: head.meta, entries: head.entries, version };
}

/** Unpacks a snapshot (inverse of packSnapshot). */
export async function unpackSnapshot(bytes: Uint8Array, opts: { magic: string; sync?: boolean }): Promise<Snapshot> {
  const head = peekSnapshot(bytes, opts.magic);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 16 + dv.getUint32(12, true);
  const jobs: Promise<[string, Uint8Array]>[] = [];
  for (const e of head.entries) {
    if (o + e.stored > bytes.byteLength) throw new Error(`snapshot entry ${e.name} is truncated`);
    const part = bytes.subarray(o, o + e.stored);
    o += e.stored;
    jobs.push((async (): Promise<[string, Uint8Array]> => {
      const raw = e.codec === 'raw' ? part.slice() : await decompressBytes(part, e.bytes, opts.sync);
      if (raw.byteLength !== e.bytes) throw new Error(`snapshot entry ${e.name}: ${raw.byteLength} bytes, expected ${e.bytes}`);
      return [e.name, raw];
    })());
  }
  return { meta: head.meta, entries: Object.fromEntries(await Promise.all(jobs)) };
}
