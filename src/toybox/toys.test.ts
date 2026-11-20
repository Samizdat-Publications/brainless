import { describe, expect, it } from 'vitest';
import {
  ACTION_SPECTRUM, BRICK_LEN, BRICK_W, ICE_COLD, ICE_FADE_S, ICE_MELT_S, ICE_WET, ICE_WET_KEEP, LASER_FADE_S, LASER_FADE_STAGES,
  SUGAR_S, TILT_BANDS, brickPolygon, hitDistance, iceState, laserStagesDone, sugarState, tiltBands,
} from './toys.ts';

describe('toy box', () => {
  it('weights blue light most and red least', () => {
    expect(ACTION_SPECTRUM.blue).toBeGreaterThan(ACTION_SPECTRUM.none);
    expect(ACTION_SPECTRUM.none).toBeGreaterThan(ACTION_SPECTRUM.green);
    expect(ACTION_SPECTRUM.green).toBeGreaterThan(ACTION_SPECTRUM.red);
  });

  it('fades a laser segment in equal stages and ends at zero', () => {
    expect(laserStagesDone(0)).toBe(0);
    expect(laserStagesDone(LASER_FADE_S / 2)).toBe(LASER_FADE_STAGES / 2);
    expect(laserStagesDone(LASER_FADE_S * 3)).toBe(LASER_FADE_STAGES);
  });

  it('dissolves the sugar cube: shrinks, slows, stops', () => {
    const a = sugarState(0); const b = sugarState(SUGAR_S / 2); const c = sugarState(SUGAR_S);
    expect(a.scale).toBe(1);
    expect(b.scale).toBeLessThan(1);
    expect(b.rate).toBeLessThan(a.rate);
    expect(c.rate).toBe(0);
    expect(c.haloR).toBeGreaterThan(a.haloR);
  });

  it('melts the ice cube into a spreading cold, wet patch; the cold fades, some wet stays', () => {
    const melt = iceState(ICE_MELT_S);
    expect(melt.scale).toBe(0);
    expect(melt.cold).toBeCloseTo(ICE_COLD);
    expect(melt.wet).toBeCloseTo(ICE_WET);
    const end = iceState(ICE_MELT_S + ICE_FADE_S);
    expect(end.cold).toBe(0);
    expect(end.wet).toBeCloseTo(ICE_WET * ICE_WET_KEEP);
    expect(end.done).toBe(true);
    expect(end.r).toBeGreaterThan(melt.r);
  });

  it('tilts water toward the low side, symmetric about the middle', () => {
    const b = tiltBands('right', 1);
    expect(b).toHaveLength(TILT_BANDS);
    expect(b[0]!.value).toBeLessThan(0);
    expect(b[TILT_BANDS - 1]!.value).toBeGreaterThan(0);
    expect(b.reduce((s, x) => s + x.value, 0)).toBeCloseTo(0);
    expect(b[TILT_BANDS - 1]!.capsule[0]).toBeGreaterThan(0.9); // the wet band is on the right
    expect(tiltBands('right', 0)).toHaveLength(0);
  });

  it('lays a brick along its angle and picks it up by its footprint', () => {
    const p = brickPolygon(0.5, 0.5, Math.PI / 2);
    const ys = p.map((q) => q[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(BRICK_LEN);
    expect(hitDistance('bricks', { x: 0.5, y: 0.5, a: Math.PI / 2 }, { x: 0.5, y: 0.5 + BRICK_LEN * 0.45 })).toBeLessThan(0);
    expect(hitDistance('bricks', { x: 0.5, y: 0.5, a: Math.PI / 2 }, { x: 0.5 + BRICK_W, y: 0.5 })).toBeGreaterThan(0);
  });
});
