import { describe, expect, it } from 'vitest';
import { median, needsBenchmark, runBenchmark, tierForMs } from './quality.ts';
import { sanitizeSettings, renderScaleOf } from './state.ts';

describe('quality benchmark', () => {
  it('maps frame cost to tiers', () => {
    expect(tierForMs(4)).toBe('ultra');
    expect(tierForMs(9)).toBe('high');
    expect(tierForMs(15)).toBe('medium');
    expect(tierForMs(40)).toBe('low');
    expect(tierForMs(Number.NaN)).toBe('high');
  });

  it('takes the median', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('runs on the first start only, unless asked', () => {
    const fresh = sanitizeSettings(null);
    expect(needsBenchmark(fresh, '')).toBe(true);
    expect(needsBenchmark({ ...fresh, qualitySource: 'user' }, '')).toBe(false);
    expect(needsBenchmark({ ...fresh, qualitySource: 'auto' }, '?bench=1')).toBe(true);
    expect(needsBenchmark(fresh, '?bench=0')).toBe(false);
  });

  it('holds the live loop, times frames and releases it', async () => {
    const dish = { holdLoop: false, scale: 0, held: [] as boolean[], async frames() { this.held.push(this.holdLoop); const t = performance.now(); while (performance.now() - t < 1) { /* 1 ms of work */ } await Promise.resolve(); }, setRenderScale(s: number) { this.scale = s; } };
    const ms = await runBenchmark(dish, 0.2);
    expect(ms).not.toBeNull();
    expect(ms!).toBeGreaterThan(0);
    expect(dish.held.every(Boolean)).toBe(true);
    expect(dish.holdLoop).toBe(false);
    expect(dish.scale).toBe(1);
  });
});

describe('settings sanitizing', () => {
  it('keeps good values, drops bad ones and treats an old stored tier as the player\'s', () => {
    const s = sanitizeSettings({ quality: 'medium', resScale: 3, frameCap: 75, colorblind: 'yes', master: 0.5 });
    expect(s.quality).toBe('medium');
    expect(s.qualitySource).toBe('user');
    expect(s.resScale).toBe(1);
    expect(s.frameCap).toBe(0);
    expect(s.colorblind).toBe(false);
    expect(s.master).toBe(0.5);
    expect(sanitizeSettings(null).qualitySource).toBe('default');
    expect(renderScaleOf({ ...s, quality: 'low', resScale: 0.5 })).toBeCloseTo(0.3);
  });
});
