import { describe, expect, it } from 'vitest';
import { grainRate, rustleChance, swellLevel, STREAM_PERIOD_S, type OrganismState } from './organism.ts';

const base: OrganismState = { density: 0.3, growth: 0, rate: 10, simSeconds: 0, closeness: 1 };

describe('organism sonification mapping', () => {
  it('is silent with no gel or a paused clock', () => {
    expect(grainRate({ ...base, density: 0 })).toBe(0);
    expect(grainRate({ ...base, rate: 0 })).toBe(0);
    expect(swellLevel({ ...base, density: 0 })).toBe(0);
    expect(rustleChance({ ...base, rate: 0, growth: -0.1 })).toBe(0);
  });

  it('crackles denser with more gel, a faster clock and a closer view, within a cap', () => {
    expect(grainRate({ ...base, density: 0.8 })).toBeGreaterThan(grainRate({ ...base, density: 0.1 }));
    expect(grainRate({ ...base, rate: 1000 })).toBeGreaterThan(grainRate({ ...base, rate: 1 }));
    expect(grainRate({ ...base, closeness: 0.35 })).toBeLessThan(grainRate(base));
    expect(grainRate({ ...base, density: 1, rate: 1e6, closeness: 1.3 })).toBeLessThanOrEqual(28);
  });

  it('swells with the streaming period and lifts while growing', () => {
    const peak = swellLevel({ ...base, simSeconds: STREAM_PERIOD_S / 4 });
    const trough = swellLevel({ ...base, simSeconds: (3 * STREAM_PERIOD_S) / 4 });
    expect(peak).toBeGreaterThan(trough);
    expect(swellLevel({ ...base, growth: 0.05 })).toBeGreaterThan(swellLevel(base));
    expect(peak).toBeLessThanOrEqual(1.2);
  });

  it('rustles only while the mass retracts', () => {
    expect(rustleChance({ ...base, growth: 0.01 })).toBe(0);
    expect(rustleChance({ ...base, growth: -0.001 })).toBe(0);
    expect(rustleChance({ ...base, growth: -0.01 })).toBeGreaterThan(0);
    expect(rustleChance({ ...base, growth: -1 })).toBeLessThanOrEqual(0.9);
  });
});
