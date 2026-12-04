import { describe, expect, it } from 'vitest';
import { assignState, decodeState, encodeState } from './codec.ts';
import { packSnapshot, peekSnapshot, unpackSnapshot } from './format.ts';
import { stateEntries, stateFromEntries } from './state.ts';
import { SnapshotScheduler } from './scheduler.ts';

const roundTrip = (v: unknown): unknown => {
  const { tree, blobs } = encodeState(v);
  return decodeState(JSON.parse(JSON.stringify(tree)), blobs);
};

describe('codec', () => {
  it('round-trips plain values, non-finite numbers and undefined', () => {
    const v = { a: 1, b: 'x', c: true, d: null, e: [1, Infinity, -Infinity, NaN], f: undefined, g: { h: [undefined, -0.5] } };
    const r = roundTrip(v) as typeof v;
    expect(r.a).toBe(1); expect(r.b).toBe('x'); expect(r.c).toBe(true); expect(r.d).toBeNull();
    expect(r.e[1]).toBe(Infinity); expect(r.e[2]).toBe(-Infinity); expect(Number.isNaN(r.e[3])).toBe(true);
    expect('f' in r && r.f === undefined).toBe(true);
    expect(r.g.h).toEqual([undefined, -0.5]);
  });

  it('round-trips typed arrays bit-exactly, as blobs', () => {
    const f32 = new Float32Array([1.5, -2.25, 3.4028234663852886e38, Number.MIN_VALUE]);
    const f64 = new Float64Array([Math.PI, -Infinity]);
    const u32 = new Uint32Array([0, 0xffffffff, 12345]);
    const i32 = new Int32Array(new ArrayBuffer(16), 4, 2); i32.set([-7, 9]); // a view with an offset
    const { tree, blobs } = encodeState({ f32, f64, u32, i32 });
    expect(blobs.length).toBe(4);
    const r = decodeState(tree, blobs) as Record<string, ArrayLike<number> & { constructor: unknown }>;
    expect(r.f32).toBeInstanceOf(Float32Array); expect([...(r.f32 as Float32Array)]).toEqual([...f32]);
    expect([...(r.f64 as Float64Array)]).toEqual([...f64]);
    expect([...(r.u32 as Uint32Array)]).toEqual([...u32]);
    expect([...(r.i32 as Int32Array)]).toEqual([-7, 9]);
  });

  it('round-trips Maps, Sets and objects with $ keys', () => {
    const m = new Map<number, unknown>([[1, { x: 2 }], [3, new Float64Array([4])]]);
    const s = new Set(['a', 'b']);
    const r = roundTrip({ m, s, odd: { $t: 'not a tag', $u: 5 } }) as { m: Map<number, unknown>; s: Set<string>; odd: Record<string, unknown> };
    expect(r.m.get(1)).toEqual({ x: 2 });
    expect([...(r.m.get(3) as Float64Array)]).toEqual([4]);
    expect([...r.s]).toEqual(['a', 'b']);
    expect(r.odd).toEqual({ $t: 'not a tag', $u: 5 });
  });

  it('refuses functions at the top level and skips them as fields', () => {
    expect(() => encodeState(() => 1)).toThrow();
    expect(roundTrip({ a: 1, f: () => 2 })).toEqual({ a: 1 });
  });

  it('assignState restores in place, keeping readonly mirrors', () => {
    const target = { mirror: new Float32Array(3), list: [1, 2], map: new Map([[1, 1]]), n: 0, untouched: 'keep' };
    const keepMirror = target.mirror; const keepList = target.list;
    assignState(target, { mirror: new Float32Array([7, 8, 9]), list: [5], map: new Map([[2, 2]]), n: 4, untouched: 'no' }, ['mirror', 'list', 'map', 'n']);
    expect(target.mirror).toBe(keepMirror); expect([...target.mirror]).toEqual([7, 8, 9]);
    expect(target.list).toBe(keepList); expect(target.list).toEqual([5]);
    expect([...target.map]).toEqual([[2, 2]]);
    expect(target.n).toBe(4); expect(target.untouched).toBe('keep');
  });
});

describe('container', () => {
  const MAGIC = 'TESTSAV1';
  const big = new Float32Array(100_000).map((_, i) => (i % 97 === 0 ? i * 0.5 : 0));

  it('packs and unpacks entries and meta exactly', async () => {
    const snap = { meta: { name: 'Gerald', simSeconds: 12345.5, version: 3 }, entries: { field: new Uint8Array(big.buffer.slice(0)), tiny: new Uint8Array([1, 2, 3]) } };
    const bytes = await packSnapshot(snap, { magic: MAGIC, sync: true });
    expect(bytes.byteLength).toBeLessThan(big.byteLength / 4); // mostly empty agar compresses
    const head = peekSnapshot(bytes, MAGIC);
    expect(head.meta).toEqual(snap.meta);
    expect(head.entries.map((e) => e.name)).toEqual(['field', 'tiny']);
    expect(head.entries[1]!.codec).toBe('raw');
    const back = await unpackSnapshot(bytes, { magic: MAGIC, sync: true });
    expect(back.meta).toEqual(snap.meta);
    expect(new Float32Array(back.entries.field!.buffer)).toEqual(big);
    expect([...back.entries.tiny!]).toEqual([1, 2, 3]);
  });

  it('rejects a foreign or truncated file', async () => {
    const bytes = await packSnapshot({ meta: {}, entries: { a: new Uint8Array(1000).fill(3) } }, { magic: MAGIC, sync: true });
    expect(() => peekSnapshot(bytes, 'OTHERSAV')).toThrow(/not a OTHERSAV file/);
    await expect(unpackSnapshot(bytes.subarray(0, bytes.byteLength - 5), { magic: MAGIC, sync: true })).rejects.toThrow();
    expect(() => peekSnapshot(new Uint8Array(4), MAGIC)).toThrow();
  });

  it('carries CPU state next to GPU bytes', async () => {
    const cpu = { stepIndex: 4200, mirror: new Float32Array([0.3, 0.9]), clocks: new Map([[5, 1.25]]), lastPaint: -Infinity };
    const entries = { ...stateEntries('cpu', cpu), 'gpu.agents': new Uint8Array(512).fill(9) };
    const bytes = await packSnapshot({ meta: { v: 1 }, entries }, { magic: MAGIC, sync: true });
    const back = await unpackSnapshot(bytes, { magic: MAGIC, sync: true });
    const s = stateFromEntries('cpu', back.entries) as typeof cpu;
    expect(s.stepIndex).toBe(4200);
    expect([...s.mirror]).toEqual([...cpu.mirror]);
    expect(s.clocks.get(5)).toBe(1.25);
    expect(s.lastPaint).toBe(-Infinity);
    expect(back.entries['gpu.agents']!.every((b) => b === 9)).toBe(true);
  });
});

describe('scheduler', () => {
  it('saves on the interval and on hide, never overlapping', async () => {
    let tick: (() => void) | null = null;
    const listeners: Record<string, () => void> = {};
    const doc = { visibilityState: 'visible' as DocumentVisibilityState, addEventListener: (t: string, f: () => void) => { listeners[t] = f; }, removeEventListener: () => {} };
    const win = { setInterval: (f: () => void) => { tick = f; return 1; }, clearInterval: () => {}, addEventListener: (t: string, f: () => void) => { listeners[t] = f; }, removeEventListener: () => {} };
    const reasons: string[] = []; let inFlight = 0; let maxInFlight = 0;
    const s = new SnapshotScheduler({
      intervalMs: 1000,
      save: async (r) => { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); reasons.push(r); await new Promise((x) => setTimeout(x, 5)); inFlight--; },
      doc: doc as unknown as Document, win: win as unknown as Window,
    });
    s.start();
    tick!();
    doc.visibilityState = 'hidden';
    listeners.visibilitychange!();
    await s.trigger('manual');
    expect(maxInFlight).toBe(1);
    expect(reasons[0]).toBe('interval');
    expect(reasons).toContain('manual');
    expect(s.count).toBeGreaterThanOrEqual(2);
    s.stop();
  });
});
