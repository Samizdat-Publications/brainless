import { describe, expect, it } from 'vitest';
import { AchievedMeter, SIM_SECONDS_PER_X, adaptStepCap, ceilingFrom, clockParts, formatX, offeredSpeeds, simRateFor } from './speed.ts';

describe('lab clock speeds', () => {
  it('maps chips to sim seconds per real second', () => {
    expect(simRateFor('pause')).toBe(0);
    expect(simRateFor('1x')).toBe(SIM_SECONDS_PER_X);
    expect(simRateFor('1000x')).toBe(1000 * SIM_SECONDS_PER_X);
  });

  it('reads the clock as Hour and minute', () => {
    expect(clockParts(26 * 3600 + 14 * 60 + 5)).toEqual({ hour: 26, minute: 14 });
    expect(clockParts(-5)).toEqual({ hour: 0, minute: 0 });
  });

  it('measures the achieved speed from the sim clock, not the request', () => {
    const m = new AchievedMeter(1);
    for (let i = 0; i <= 60; i++) m.push(i / 60, (i / 60) * 600); // 600 sim s per real s = 10x
    expect(m.x).toBeCloseTo(10, 5);
    m.push(1.1, 0); // a new dish: clock went backwards
    expect(m.x).toBe(0);
  });

  it('formats and adapts', () => {
    expect(formatX(9.84)).toBe('9.8x');
    expect(formatX(312.4)).toBe('312x');
    expect(adaptStepCap(100, 20)).toBe(85);
    expect(adaptStepCap(100, 60)).toBe(112);
    expect(adaptStepCap(4, 10)).toBe(4);
  });

  it('only moves the step cap while the cap is what limits the clock', () => {
    // A slow frame with few steps (a busy GPU) must not collapse the cap (critic r00: 1000x ran at 6x).
    expect(adaptStepCap(100, 20, 0)).toBe(100);
    expect(adaptStepCap(100, 70, 0.2)).toBe(100);
    expect(adaptStepCap(100, 20, 0.9)).toBe(85);
    expect(adaptStepCap(500, 60, 1)).toBe(512);
  });

  it('learns a ceiling only when the clock falls short', () => {
    expect(ceilingFrom(1000, 86)).toBe(86);
    expect(ceilingFrom(10, 9.6)).toBeNull();
    expect(ceilingFrom(0, 5)).toBeNull();
  });

  it('offers only the speeds the dish reaches, then a top chip named by what it achieves', () => {
    const fresh = offeredSpeeds(null);
    expect(fresh.map((c) => c.label)).toEqual(['Pause', '1x', '10x', '100x', 'Max']);
    expect(fresh[4]!.id).toBe('1000x');
    const slow = offeredSpeeds(73);
    expect(slow.map((c) => c.id)).toEqual(['pause', '1x', '10x', '1000x']);
    expect(slow[3]!.label).toBe('Max 73x');
    const fast = offeredSpeeds(320);
    expect(fast.map((c) => c.label)).toEqual(['Pause', '1x', '10x', '100x', 'Max 320x']);
    // The Blob tops out at 100x: its top chip keeps its name while the dish reaches it.
    expect(offeredSpeeds(null, ['pause', '1x', '10x', '100x']).map((c) => c.label)).toEqual(['Pause', '1x', '10x', '100x']);
    expect(offeredSpeeds(60, ['pause', '1x', '10x', '100x']).at(-1)!.label).toBe('Max 60x');
    // A very slow (or busy) machine keeps 1x and 10x on offer.
    expect(offeredSpeeds(4.3).map((c) => c.label)).toEqual(['Pause', '1x', '10x', 'Max 4.3x']);
  });
});
