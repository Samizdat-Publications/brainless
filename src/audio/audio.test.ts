import { describe, expect, it } from 'vitest';
import { DUCK, clampTime, dbToGain, duckGainAt, gainToDb, jitter, meterLevel, pickVariant, sliderToGain, timeConstant } from './math.ts';
import { MANIFEST, chooseUrl, idsOf, normalizeKey, resolveManifest, stemPath, type ManifestEntry } from './manifest.ts';
import { DEFAULT_VOLUMES, sanitizeVolumes } from './volumes.ts';

/** Deterministic rng from a list of values. */
const seq = (...v: number[]) => { let i = 0; return () => v[i++ % v.length]!; };

describe('dB and gain', () => {
  it('converts both ways', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(dbToGain(1.5)).toBeCloseTo(1.189, 3);
    expect(dbToGain(-200)).toBe(0);
    expect(gainToDb(1)).toBe(0);
    expect(gainToDb(0.5)).toBeCloseTo(-6.02, 2);
    expect(gainToDb(0)).toBe(-Infinity);
    for (const db of [-30, -10, -1.5, 0, 1.5, 6]) expect(gainToDb(dbToGain(db))).toBeCloseTo(db, 9);
  });
  it('slider taper is monotonic, 0 at 0 and 1 at 1, clamped', () => {
    expect(sliderToGain(0)).toBe(0);
    expect(sliderToGain(1)).toBe(1);
    expect(sliderToGain(0.5)).toBeCloseTo(0.25);
    expect(sliderToGain(-1)).toBe(0);
    expect(sliderToGain(3)).toBe(1);
    expect(sliderToGain(Number.NaN)).toBe(0);
    let prev = -1;
    for (let v = 0; v <= 1; v += 0.05) { const g = sliderToGain(v); expect(g).toBeGreaterThanOrEqual(prev); prev = g; }
  });
});

describe('variant picking', () => {
  it('stays in range and never repeats the previous take when there is a choice', () => {
    const rng = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
    for (const n of [2, 3, 4, 5]) {
      let prev: number | null = null;
      const seen = new Set<number>();
      for (let i = 0; i < 400; i++) {
        const k = pickVariant(n, prev, rng);
        expect(k).toBeGreaterThanOrEqual(0);
        expect(k).toBeLessThan(n);
        if (prev !== null) expect(k).not.toBe(prev);
        seen.add(k);
        prev = k;
      }
      expect(seen.size).toBe(n);
    }
  });
  it('handles one take, edge rng values and a stale previous', () => {
    expect(pickVariant(1, 0, seq(0.9))).toBe(0);
    expect(pickVariant(0, null, seq(0.5))).toBe(0);
    expect(pickVariant(4, null, seq(0.999999))).toBe(3);
    expect(pickVariant(4, 3, seq(0.999999))).toBe(2);
    expect(pickVariant(4, 0, seq(0))).toBe(1);
    expect(pickVariant(3, 9, seq(0.5))).toBe(1);
  });
  it('jitter stays within plus or minus 3 percent pitch and 1.5 dB gain', () => {
    for (const r of [0, 0.25, 0.5, 0.75, 0.999999]) {
      const j = jitter(seq(r, r));
      expect(Math.abs(j.rate - 1)).toBeLessThanOrEqual(0.03 + 1e-12);
      expect(Math.abs(j.gainDb)).toBeLessThanOrEqual(1.5 + 1e-12);
      expect(j.gain).toBeCloseTo(dbToGain(j.gainDb), 12);
    }
    expect(jitter(seq(0, 0)).rate).toBeCloseTo(0.97);
    expect(jitter(seq(0.5, 0.5)).gainDb).toBeCloseTo(0);
  });
});

describe('ducking envelope', () => {
  const low = dbToGain(DUCK.depthDb);
  it('is 1 before the voice, reaches the duck depth within the attack, and recovers within the release', () => {
    expect(duckGainAt(0, 1, 5)).toBe(1);
    expect(duckGainAt(1, 1, 5)).toBe(1);
    const atAttack = duckGainAt(1 + DUCK.attack, 1, 5);
    expect((1 - atAttack) / (1 - low)).toBeGreaterThan(0.94);
    expect(duckGainAt(4.9, 1, 5)).toBeCloseTo(low, 4);
    const afterRelease = duckGainAt(5 + DUCK.release, 1, 5);
    expect((afterRelease - low) / (1 - low)).toBeGreaterThan(0.94);
    expect(duckGainAt(30, 1, 5)).toBeCloseTo(1, 6);
  });
  it('is smooth: continuous at both edges and monotonic in each phase', () => {
    const f = (t: number) => duckGainAt(t, 1, 3);
    expect(Math.abs(f(1.0001) - f(1))).toBeLessThan(0.01);
    expect(Math.abs(f(3.0001) - f(2.9999))).toBeLessThan(0.01);
    for (let t = 1; t < 2.99; t += 0.01) expect(f(t + 0.01)).toBeLessThanOrEqual(f(t) + 1e-12);
    for (let t = 3; t < 8; t += 0.01) expect(f(t + 0.01)).toBeGreaterThanOrEqual(f(t) - 1e-12);
  });
  it('a short voice releases from where it got to, without a jump', () => {
    const f = (t: number) => duckGainAt(t, 0, 0.05);
    expect(f(0.05)).toBeGreaterThan(low);
    expect(Math.abs(f(0.0501) - f(0.0499))).toBeLessThan(0.01);
  });
  it('time constant hits 95 percent in the named time', () => {
    expect(1 - Math.exp(-0.25 / timeConstant(0.25))).toBeCloseTo(0.95, 2);
    expect(timeConstant(0)).toBeGreaterThan(0);
  });
});

describe('VO helpers', () => {
  it('clamps scrub time', () => {
    expect(clampTime(-3, 10)).toBe(0);
    expect(clampTime(4, 10)).toBe(4);
    expect(clampTime(40, 10)).toBe(10);
    expect(clampTime(Number.NaN, 10)).toBe(0);
    expect(clampTime(4, 0)).toBe(0);
  });
  it('meter reads silence as 0 and a loud signal near 1', () => {
    expect(meterLevel(new Float32Array(256))).toBe(0);
    expect(meterLevel([])).toBe(0);
    const loud = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i / 3) * 0.9);
    expect(meterLevel(loud)).toBeGreaterThan(0.9);
    const quiet = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i / 3) * 0.02);
    expect(meterLevel(quiet)).toBeLessThan(meterLevel(loud));
  });
});

describe('manifest fallback', () => {
  it('every entry is missing when no audio files exist yet', () => {
    const r = resolveManifest({});
    expect(r.size).toBe(MANIFEST.length);
    for (const e of r.values()) { expect(e.missing).toBe(true); expect(e.takes).toEqual([]); }
  });
  it('ids are unique, one-shots have 3 to 5 takes, and every VO line is listed', () => {
    const ids = MANIFEST.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of MANIFEST.filter((x) => x.category === 'sfx')) { expect(e.variants).toBeGreaterThanOrEqual(3); expect(e.variants).toBeLessThanOrEqual(5); }
    const voice = idsOf('voice');
    for (const l of [1, 2, 3, 4]) for (const k of ['BRIEF', 'MATCHED', 'BEAT', 'MISSED']) expect(voice).toContain(`L${l}-${k}`);
  });
  it('finds present takes by path, skips absent ones, and keeps format alternatives', () => {
    const entries: ManifestEntry[] = [
      { id: 'drip', category: 'sfx', variants: 4, note: '' },
      { id: 'room', category: 'ambience', variants: 1, loop: true, note: '' },
      { id: 'L1-BRIEF', category: 'voice', variants: 1, note: '' },
    ];
    expect(stemPath(entries[0]!, 0)).toBe('assets/audio/sfx/drip-1');
    expect(stemPath(entries[1]!, 0)).toBe('assets/audio/ambience/room');
    const r = resolveManifest({
      '../../assets/audio/sfx/drip-1.ogg': '/a/drip-1.ogg',
      '../../assets/audio/sfx/drip-1.m4a': '/a/drip-1.m4a',
      '../../assets/audio/sfx/drip-3.m4a': '/a/drip-3.m4a',
      '/assets/audio/voice/L1-BRIEF.opus': '/a/L1.opus',
      '../../assets/audio/sfx/other-1.ogg': '/a/other.ogg',
    }, entries);
    expect(r.get('drip')!.missing).toBe(false);
    expect(r.get('drip')!.takes).toEqual([{ urls: { ogg: '/a/drip-1.ogg', m4a: '/a/drip-1.m4a' } }, { urls: { m4a: '/a/drip-3.m4a' } }]);
    expect(r.get('room')!.missing).toBe(true);
    expect(r.get('L1-BRIEF')!.takes[0]!.urls.opus).toBe('/a/L1.opus');
    expect(normalizeKey('C:/x/assets/audio/music/a.ogg')).toBe('assets/audio/music/a.ogg');
  });
  it('prefers Opus, falls back to AAC, and gives up quietly when neither plays', () => {
    const both = { urls: { ogg: 'a.ogg', m4a: 'a.m4a' } };
    const all = () => true;
    const aacOnly = (m: string) => m.startsWith('audio/mp4');
    expect(chooseUrl(both, all)).toBe('a.ogg');
    expect(chooseUrl(both, aacOnly)).toBe('a.m4a');
    expect(chooseUrl({ urls: { ogg: 'a.ogg' } }, aacOnly)).toBeNull();
    expect(chooseUrl({ urls: { opus: 'a.opus' } }, all)).toBe('a.opus');
    expect(chooseUrl({ urls: {} }, all)).toBeNull();
  });
});

describe('volumes', () => {
  it('sanitizes stored values over the defaults', () => {
    expect(sanitizeVolumes(null)).toEqual(DEFAULT_VOLUMES);
    expect(sanitizeVolumes('junk')).toEqual(DEFAULT_VOLUMES);
    const v = sanitizeVolumes({ master: 0.5, music: 7, voice: -1, sfx: 'loud', organism: Number.NaN });
    expect(v.master).toBe(0.5);
    expect(v.music).toBe(1);
    expect(v.voice).toBe(0);
    expect(v.sfx).toBe(DEFAULT_VOLUMES.sfx);
    expect(v.organism).toBe(DEFAULT_VOLUMES.organism);
    expect(v.ambience).toBe(DEFAULT_VOLUMES.ambience);
  });
});
