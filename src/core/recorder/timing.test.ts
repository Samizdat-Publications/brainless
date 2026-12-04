import { describe, expect, it } from 'vitest';
import { avcCandidates, avcCodecString, avcLevel, fitEven, frameDurationUs, frameTimeUs, gifDelaysCs, stepSchedule } from './timing.ts';

describe('recorder timing', () => {
  it('times frames by index at a fixed fps, durations summing exactly', () => {
    expect(frameTimeUs(0, 30)).toBe(0);
    expect(frameTimeUs(1, 30)).toBe(33333);
    expect(frameTimeUs(30, 30)).toBe(1_000_000);
    expect(frameTimeUs(300, 30)).toBe(10_000_000);
    let sum = 0;
    for (let i = 0; i < 300; i++) sum += frameDurationUs(i, 30);
    expect(sum).toBe(10_000_000);
  });

  it('gives GIF delays that keep the exact running total', () => {
    const d30 = gifDelaysCs(300, 30);
    expect(d30.slice(0, 6)).toEqual([3, 4, 3, 3, 4, 3]);
    expect(d30.reduce((a, b) => a + b, 0)).toBe(1000);
    const d15 = gifDelaysCs(150, 15);
    expect(d15.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(new Set(d15)).toEqual(new Set([7, 6]));
  });

  it('spreads sim steps evenly over the frames and lands on the total', () => {
    for (const [total, frames] of [[21600, 300], [10, 300], [12345, 150], [0, 30]] as const) {
      const s = stepSchedule(total, frames);
      expect(s.length).toBe(frames);
      expect(s[0]).toBe(0);
      expect(s.reduce((a, b) => a + b, 0)).toBe(total);
      const rest = s.slice(1);
      expect(Math.max(...rest) - Math.min(...rest)).toBeLessThanOrEqual(1);
    }
    expect(stepSchedule(500, 1)).toEqual([0]);
  });

  it('fits even sizes with the source aspect', () => {
    expect(fitEven(2560, 1440, 1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(fitEven(1441, 901, 1920, 1080)).toEqual({ width: 1440, height: 900 });
    expect(fitEven(2560, 1440, 640, 640)).toEqual({ width: 640, height: 360 });
    const f = fitEven(1003, 1003, 1920, 1080);
    expect(f.width % 2 + f.height % 2).toBe(0);
    expect(f.height).toBeLessThanOrEqual(1080);
  });

  it('picks the lowest H.264 level and builds RFC 6381 codec strings', () => {
    expect(avcLevel(1280, 720, 30)).toBe(31);
    expect(avcLevel(1920, 1080, 30)).toBe(40);
    expect(avcLevel(1920, 1080, 60)).toBe(42);
    expect(avcLevel(640, 360, 30)).toBe(30);
    expect(avcCodecString('high', 40)).toBe('avc1.640028');
    expect(avcCodecString('main', 31)).toBe('avc1.4d001f');
    expect(avcCandidates(1920, 1080, 30)).toEqual(['avc1.640028', 'avc1.4d0028', 'avc1.42e028']);
  });
});
