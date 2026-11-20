import { describe, expect, it } from 'vitest';
import { SimClock } from './clock';

function runFrames(clock: SimClock, frameMs: number, frames: number): number {
  let total = 0;
  for (let i = 0; i < frames; i++) total += clock.advance(frameMs);
  return total;
}

describe('SimClock', () => {
  it('rejects bad options', () => {
    expect(() => new SimClock({ dt: 0 })).toThrow();
    expect(() => new SimClock({ dt: 1, speed: -1 })).toThrow();
    expect(() => new SimClock({ dt: 1, maxStepsPerFrame: 0 })).toThrow();
  });

  it('runs whole fixed steps from real time at speed 1', () => {
    const c = new SimClock({ dt: 1 / 60, maxStepsPerFrame: 100 });
    expect(runFrames(c, 1000 / 60, 60)).toBe(60);
    expect(c.simTime).toBeCloseTo(1, 9);
  });

  it('is refresh-rate independent', () => {
    const rates = [30, 60, 120, 144, 240];
    for (const hz of rates) {
      const c = new SimClock({ dt: 1 / 60, speed: 2, maxStepsPerFrame: 100 });
      const steps = runFrames(c, 1000 / hz, hz * 5);
      // 5 real seconds at speed 2 is 10 sim seconds = 600 steps (allow one step of rounding).
      expect(Math.abs(steps - 600)).toBeLessThanOrEqual(1);
    }
  });

  it('accumulates fractional frames into steps', () => {
    const c = new SimClock({ dt: 0.1 });
    expect(c.advance(40)).toBe(0);
    expect(c.advance(40)).toBe(0);
    expect(c.advance(40)).toBe(1);
    expect(c.steps).toBe(1);
  });

  it('applies the speed multiplier and pauses at 0', () => {
    const c = new SimClock({ dt: 0.01, speed: 0, maxStepsPerFrame: 1000 });
    expect(runFrames(c, 100, 10)).toBe(0);
    c.setSpeed(3);
    expect(runFrames(c, 100, 10)).toBe(300);
  });

  it('caps steps per frame, drops the backlog and reports achieved speed honestly', () => {
    const c = new SimClock({ dt: 1 / 60, speed: 10, maxStepsPerFrame: 4 });
    const steps = runFrames(c, 1000 / 60, 120);
    expect(steps).toBe(480);
    // 4 steps of 1/60 per 1/60 real second is 4x, not the requested 10x.
    expect(c.achievedSpeed).toBeCloseTo(4, 6);
    expect(c.droppedSimSeconds).toBeGreaterThan(0);
    // No catch-up spiral: lowering the speed takes effect immediately.
    c.setSpeed(1);
    expect(c.advance(1000 / 60)).toBe(1);
  });

  it('clamps huge frame deltas (tab away)', () => {
    const c = new SimClock({ dt: 0.01, maxStepsPerFrame: 1000, maxFrameMs: 250 });
    expect(c.advance(10_000)).toBe(25);
  });

  it('tracks achieved speed over a sliding window', () => {
    const c = new SimClock({ dt: 1 / 60, speed: 1, maxStepsPerFrame: 100, speedWindowMs: 500 });
    runFrames(c, 1000 / 60, 60);
    expect(c.achievedSpeed).toBeCloseTo(1, 1);
    c.setSpeed(0);
    runFrames(c, 1000 / 60, 60);
    expect(c.achievedSpeed).toBeCloseTo(0, 9);
  });

  it('setStepBudget changes the cap and reset clears state', () => {
    const c = new SimClock({ dt: 0.001, maxStepsPerFrame: 2 });
    expect(c.advance(100)).toBe(2);
    c.setStepBudget(50);
    expect(c.advance(100)).toBe(50);
    c.reset();
    expect(c.steps).toBe(0);
    expect(c.achievedSpeed).toBe(0);
    expect(c.maxStepsPerFrame).toBe(50);
  });
});
