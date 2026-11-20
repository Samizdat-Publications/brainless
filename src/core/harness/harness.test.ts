import { describe, expect, it } from 'vitest';
import { parseHarnessParams } from './params';
import { isScenarioConfig, loadScenarioConfig, parseScenarioConfig } from './scenario';
import { nextChunkTicks, runMaxSpeed, runPaced, type RunnerHooks } from './runner';

describe('parseHarnessParams', () => {
  it('returns null without ?harness=', () => {
    expect(parseHarnessParams('')).toBeNull();
    expect(parseHarnessParams('?seed=3')).toBeNull();
  });

  it('parses defaults and values', () => {
    expect(parseHarnessParams('?harness=dummy')).toEqual({ scenario: 'dummy', seed: 1, ticks: undefined, speed: 'max' });
    expect(parseHarnessParams('?harness=tokyo-1&seed=42&ticks=900&speed=max')).toEqual({ scenario: 'tokyo-1', seed: 42, ticks: 900, speed: 'max' });
    expect(parseHarnessParams('?harness=x&speed=4')?.speed).toBe(4);
  });

  it('rejects bad values', () => {
    expect(() => parseHarnessParams('?harness=../etc')).toThrow();
    expect(() => parseHarnessParams('?harness=Dummy')).toThrow();
    expect(() => parseHarnessParams('?harness=d&seed=-1')).toThrow();
    expect(() => parseHarnessParams('?harness=d&ticks=0')).toThrow();
    expect(() => parseHarnessParams('?harness=d&ticks=1.5')).toThrow();
    expect(() => parseHarnessParams('?harness=d&speed=fast')).toThrow();
  });
});

describe('scenario config', () => {
  const good = { name: 'dummy', kind: 'k', ticks: 10, seeds: [1, 2], readbackEveryTicks: 5, detectors: ['a', { id: 'b', mode: 'all' }] };

  it('accepts a valid scenario and normalizes detectors', () => {
    const { config, problems } = parseScenarioConfig(good);
    expect(problems).toEqual([]);
    expect(config?.detectors).toEqual([{ id: 'a', mode: 'final' }, { id: 'b', mode: 'all' }]);
    expect(config?.params).toEqual({});
    expect(isScenarioConfig(good)).toBe(true);
  });

  it('reports every problem', () => {
    const { config, problems } = parseScenarioConfig({ name: 'Bad Name', ticks: 0, seeds: [], readbackEveryTicks: 1.5, detectors: [{ id: 'x', mode: 'sometimes' }] });
    expect(config).toBeNull();
    expect(problems.length).toBeGreaterThanOrEqual(5);
    expect(isScenarioConfig(null)).toBe(false);
    expect(isScenarioConfig([])).toBe(false);
  });

  it('loads through an injected fetch and checks the name', async () => {
    const ok = (body: unknown) => async () => ({ ok: true, status: 200, json: async () => body });
    await expect(loadScenarioConfig('dummy', ok(good))).resolves.toMatchObject({ name: 'dummy', ticks: 10 });
    await expect(loadScenarioConfig('other', ok(good))).rejects.toThrow(/declares name/);
    await expect(loadScenarioConfig('dummy', async () => ({ ok: false, status: 404, json: async () => ({}) }))).rejects.toThrow(/404/);
    await expect(loadScenarioConfig('dummy', ok({ name: 'dummy' }))).rejects.toThrow(/invalid/);
  });
});

/** Fake GPU: each tick costs `msPerTick` of fake time, charged when the runner waits. */
function fakeHooks(msPerTick: number) {
  let t = 0;
  let pending = 0;
  let ticks = 0;
  const steps: number[] = [];
  const stops: number[] = [];
  const hooks: RunnerHooks = {
    step: (n) => { steps.push(n); pending += n; ticks += n; },
    waitIdle: async () => { t += pending * msPerTick; pending = 0; },
    onReadbackDue: (tick) => { stops.push(tick); if (tick !== ticks) throw new Error('readback before GPU caught up'); },
    now: () => t,
  };
  return { hooks, steps, stops, advance: (ms: number) => { t += ms; } };
}

describe('nextChunkTicks', () => {
  it('grows at most 2x and shrinks on overrun', () => {
    expect(nextChunkTicks(10, 1, 25, 50, 1e6)).toBe(20);
    expect(nextChunkTicks(10, 25, 25, 50, 1e6)).toBe(10);
    expect(nextChunkTicks(100, 200, 25, 50, 1e6)).toBe(12);
    expect(nextChunkTicks(1, 500, 25, 50, 1e6)).toBe(1);
    expect(nextChunkTicks(4000, 0, 25, 50, 5000)).toBe(5000);
  });
});

describe('runMaxSpeed', () => {
  it('stops on every readback multiple and the final tick', async () => {
    const f = fakeHooks(0.01);
    const r = await runMaxSpeed(f.hooks, { totalTicks: 250, readbackEvery: 60 });
    expect(r.ticks).toBe(250);
    expect(f.stops).toEqual([60, 120, 180, 240, 250]);
    expect(f.steps.reduce((a, b) => a + b, 0)).toBe(250);
  });

  it('keeps chunks under the watchdog budget for expensive ticks', async () => {
    const f = fakeHooks(3); // 3 ms per tick: about 8 ticks per 25 ms chunk
    const r = await runMaxSpeed(f.hooks, { totalTicks: 2000, readbackEvery: 1000, targetChunkMs: 25, maxChunkMs: 50 });
    expect(r.ticks).toBe(2000);
    expect(r.maxChunkMs).toBeLessThanOrEqual(50);
    expect(Math.max(...f.steps)).toBeLessThanOrEqual(16);
  });

  it('grows chunks for cheap ticks', async () => {
    const f = fakeHooks(0.001);
    const r = await runMaxSpeed(f.hooks, { totalTicks: 100_000, readbackEvery: 100_000 });
    expect(r.peakChunkTicks).toBeGreaterThan(1000);
    expect(r.chunks).toBeLessThan(100);
  });
});

describe('runPaced', () => {
  it('advances by the sim clock and still stops on readback ticks', async () => {
    const f = fakeHooks(0);
    let frameT = 0;
    const nextFrame = async () => { frameT += 1000 / 60; return frameT; };
    const r = await runPaced(f.hooks, nextFrame, { totalTicks: 100, readbackEvery: 25, dt: 1 / 60, speed: 2, maxStepsPerFrame: 16 });
    expect(r.ticks).toBe(100);
    expect(f.stops).toEqual([25, 50, 75, 100]);
    // Speed 2 at dt 1/60 means 2 ticks per 60 Hz frame.
    expect(Math.max(...f.steps)).toBe(2);
  });
});
