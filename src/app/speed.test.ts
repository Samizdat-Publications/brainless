import { describe, expect, it } from 'vitest';
import { AchievedMeter, SIM_SECONDS_PER_X, adaptStepCap, clockParts, formatX, simRateFor } from './speed.ts';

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
    expect(adaptStepCap(100, 20)).toBe(80);
    expect(adaptStepCap(100, 60)).toBe(110);
    expect(adaptStepCap(4, 10)).toBe(4);
  });
});
