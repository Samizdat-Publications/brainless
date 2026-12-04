// Tagged state codec: turns a tree of plain values (objects, arrays, numbers including Infinity and NaN,
// strings, booleans, null, undefined, Maps, Sets, typed arrays, ArrayBuffers) into a JSON-safe tree plus
// a list of binary blobs, and back. Typed arrays leave the JSON as blob references, so a caller can store
// big CPU mirrors next to GPU buffers in one snapshot without base64.
//
//   const { tree, blobs } = encodeState(value);   // tree is JSON.stringify-safe
//   const value2 = decodeState(tree, blobs);       // deep copy of value
//
// Class instances are encoded as their own enumerable fields (prototype lost); restore them in place
// with assignState().

type TypedArray = Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array;
type TypedCtor = new (buf: ArrayBuffer) => TypedArray;

const TYPED: Record<string, TypedCtor> = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
};

function typedName(v: unknown): string | null {
  if (!ArrayBuffer.isView(v) || v instanceof DataView) return null;
  const n = (v as TypedArray).constructor.name;
  return n in TYPED ? n : null;
}

export interface EncodedState { tree: unknown; blobs: Uint8Array[] }

/** Encodes a value tree (see the file header for what is supported). Throws on functions, symbols and bigints. */
export function encodeState(value: unknown): EncodedState {
  const blobs: Uint8Array[] = [];
  const enc = (v: unknown): unknown => {
    if (v === null) return null;
    if (v === undefined) return { $u: 1 };
    const t = typeof v;
    if (t === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
    if (t === 'string' || t === 'boolean') return v;
    if (t !== 'object') throw new Error(`encodeState: cannot encode a ${t}`);
    const name = typedName(v);
    if (name) {
      const a = v as TypedArray;
      blobs.push(new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength) as ArrayBuffer));
      return { $t: name, b: blobs.length - 1 };
    }
    if (v instanceof ArrayBuffer) { blobs.push(new Uint8Array(v.slice(0))); return { $t: 'ArrayBuffer', b: blobs.length - 1 }; }
    if (Array.isArray(v)) return v.map(enc);
    if (v instanceof Map) return { $map: [...v.entries()].map(([k, x]) => [enc(k), enc(x)]) };
    if (v instanceof Set) return { $set: [...v.values()].map(enc) };
    if (v instanceof Date) return { $d: v.getTime() };
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === 'function') continue;
      out[k] = enc(x);
    }
    // An object whose own keys start with $ would read back as a tag: wrap it.
    return Object.keys(out).some((k) => k.startsWith('$')) ? { $o: out } : out;
  };
  return { tree: enc(value), blobs };
}

/** Decodes what encodeState produced. */
export function decodeState(tree: unknown, blobs: readonly Uint8Array[]): unknown {
  const blob = (i: unknown): Uint8Array => {
    const b = typeof i === 'number' ? blobs[i] : undefined;
    if (!b) throw new Error(`decodeState: missing blob ${String(i)}`);
    return b;
  };
  const dec = (v: unknown): unknown => {
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(dec);
    const o = v as Record<string, unknown>;
    if ('$u' in o) return undefined;
    if ('$n' in o) return Number(o.$n);
    if ('$t' in o) {
      const b = blob(o.b);
      const copy = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
      if (o.$t === 'ArrayBuffer') return copy;
      const C = TYPED[o.$t as string];
      if (!C) throw new Error(`decodeState: unknown typed array ${String(o.$t)}`);
      return new C(copy);
    }
    if ('$map' in o) return new Map((o.$map as [unknown, unknown][]).map(([k, x]) => [dec(k), dec(x)]));
    if ('$set' in o) return new Set((o.$set as unknown[]).map(dec));
    if ('$d' in o) return new Date(o.$d as number);
    const src = '$o' in o ? (o.$o as Record<string, unknown>) : o;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(src)) out[k] = dec(x);
    return out;
  };
  return dec(tree);
}

/**
 * Restores saved fields into an existing object in place: typed arrays are copied into the existing ones
 * when the length matches (readonly mirrors keep their identity), arrays and Maps are refilled, Sets
 * refilled, everything else assigned. Only the listed keys are touched.
 */
export function assignState(target: object, data: Readonly<Record<string, unknown>>, keys: readonly string[]): void {
  const t = target as Record<string, unknown>;
  for (const k of keys) {
    if (!(k in data)) continue;
    const v = data[k];
    const cur = t[k];
    if (typedName(cur) && typedName(v) && (cur as TypedArray).length === (v as TypedArray).length && (cur as TypedArray).constructor === (v as TypedArray).constructor) {
      (cur as unknown as { set(a: ArrayLike<number>): void }).set(v as TypedArray);
    } else if (Array.isArray(cur) && Array.isArray(v)) {
      cur.length = 0; cur.push(...(v as unknown[]));
    } else if (cur instanceof Map && v instanceof Map) {
      cur.clear(); for (const [a, b] of v) cur.set(a, b);
    } else if (cur instanceof Set && v instanceof Set) {
      cur.clear(); for (const a of v) cur.add(a);
    } else {
      t[k] = v;
    }
  }
}
