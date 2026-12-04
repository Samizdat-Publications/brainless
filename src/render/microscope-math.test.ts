import { describe, expect, it } from 'vitest';
import { MAX_CYCLE_S, PhaseFollower, chooseObjective, measureTube, peakSpeedUm, scaleBarUm, streamFactor } from './microscope-math.ts';

/** A straight tube of the given width (cells) at angle `a` through the centre of an n by n window, soft edged. */
function tubeGrid(n: number, width: number, a: number, offset = 0): Float32Array {
  const g = new Float32Array(n * n);
  const nx = -Math.sin(a); const ny = Math.cos(a);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const d = Math.abs((i + 0.5 - n / 2) * nx + (j + 0.5 - n / 2) * ny - offset);
    g[j * n + i] = Math.min(1, Math.max(0, (width / 2 - d) / 1.5 + 0.5));
  }
  return g;
}

describe('measureTube', () => {
  it('finds width and axis of a straight tube', () => {
    for (const a of [0, 0.4, 1.2, 2.5]) {
      const t = measureTube(tubeGrid(64, 8, a), 64, 32, 32)!;
      expect(t).not.toBeNull();
      expect(t.widthCells).toBeGreaterThan(7.4);
      expect(t.widthCells).toBeLessThan(8.8);
      const d = Math.abs(((t.axis - a) % Math.PI + Math.PI * 1.5) % Math.PI - Math.PI / 2);
      expect(d).toBeLessThan(0.12);
    }
  });
  it('snaps a click near the edge onto the tube centre', () => {
    const t = measureTube(tubeGrid(64, 6, 0, 0), 64, 32, 34.5)!;
    expect(Math.abs(t.cy - 32)).toBeLessThan(0.6);
  });
  it('returns null on bare agar', () => {
    expect(measureTube(tubeGrid(64, 6, 0, 20), 64, 32, 32)).toBeNull();
  });
});

describe('objective and scale', () => {
  it('fills the field with the tube', () => {
    expect(chooseObjective(270).mag).toBe(40);
    expect(chooseObjective(540).mag).toBe(20);
    expect(chooseObjective(160).mag).toBe(63);
    expect(scaleBarUm(450)).toBe(100);
    expect(scaleBarUm(900)).toBe(200);
  });
  it('streams about 1 mm/s in big tubes and slower in thin ones', () => {
    expect(peakSpeedUm(800)).toBeGreaterThan(900);
    expect(peakSpeedUm(100)).toBeLessThan(400);
    expect(peakSpeedUm(300, 0.5)).toBeCloseTo(500, 0);
  });
  it('reverses once per half cycle', () => {
    expect(streamFactor(0)).toBeCloseTo(1, 6);
    expect(streamFactor(Math.PI)).toBeLessThan(-0.7);
    expect(Math.sign(streamFactor(1.4))).toBe(1);
    expect(Math.sign(streamFactor(1.8))).toBe(-1);
  });
});

describe('PhaseFollower', () => {
  it('locks to the sim phase at 1x and caps the display rate at high speed', () => {
    const f = new PhaseFollower();
    f.reset(0);
    let simPhase = 0;
    for (let i = 0; i < 600; i++) { simPhase = (simPhase + (2 * Math.PI) / 120 / 60) % (2 * Math.PI); f.update(1 / 60, simPhase, 120, 1); }
    expect(f.locked).toBe(true);
    expect(Math.abs(f.phi - simPhase)).toBeLessThan(0.05);
    const g = new PhaseFollower();
    g.reset(0); g.rate = 100;
    let total = 0; let prev = 0;
    for (let i = 0; i < 60; i++) { g.update(1 / 60, 0, 120, 100); total += ((g.phi - prev + 2 * Math.PI) % (2 * Math.PI)); prev = g.phi; }
    expect(g.locked).toBe(false);
    expect(total).toBeCloseTo((2 * Math.PI) / MAX_CYCLE_S, 2);
  });
});
