import { afterEach, describe, expect, it } from 'vitest';
import {
  aggregateDetector, getDetector, hasDetector, listDetectors, registerDetector, runDetector, unregisterDetector,
  type DetectorInput, type DetectorSample,
} from './index';

const input = (tick: number, words: number[]): DetectorInput => ({
  tick, seed: 1, data: new Uint32Array(words).buffer, params: {},
});

afterEach(() => unregisterDetector());

describe('detector registry', () => {
  it('registers and looks up by id', () => {
    const fn = () => ({ passed: true, value: 1, detail: 'ok' });
    registerDetector('b-test', fn);
    registerDetector('a.test', fn);
    expect(getDetector('b-test')).toBe(fn);
    expect(hasDetector('a.test')).toBe(true);
    expect(hasDetector('missing')).toBe(false);
    expect(listDetectors()).toEqual(['a.test', 'b-test']);
  });

  it('rejects duplicate and malformed ids', () => {
    registerDetector('dup', () => ({ passed: true, value: 0, detail: '' }));
    expect(() => registerDetector('dup', () => ({ passed: true, value: 0, detail: '' }))).toThrow(/already/);
    expect(() => registerDetector('Bad Id', () => ({ passed: true, value: 0, detail: '' }))).toThrow(/invalid/);
    expect(() => registerDetector('', () => ({ passed: true, value: 0, detail: '' }))).toThrow(/invalid/);
  });

  it('runs a detector over raw readback bytes', () => {
    registerDetector('sum-is-tick', ({ tick, data }) => {
      const sum = new Uint32Array(data).reduce((a, b) => a + b, 0);
      return { passed: sum === tick, value: sum, detail: `sum ${sum}` };
    });
    expect(runDetector('sum-is-tick', input(6, [1, 2, 3]))).toEqual({ passed: true, value: 6, detail: 'sum 6' });
    expect(runDetector('sum-is-tick', input(7, [1, 2, 3])).passed).toBe(false);
  });

  it('turns unknown ids and throws into failed results', () => {
    expect(runDetector('nope', input(0, [])).passed).toBe(false);
    registerDetector('boom', () => { throw new Error('kaput'); });
    const r = runDetector('boom', input(0, []));
    expect(r.passed).toBe(false);
    expect(r.detail).toContain('kaput');
  });
});

describe('aggregateDetector', () => {
  const s = (tick: number, passed: boolean): DetectorSample => ({ tick, passed, value: tick, detail: `t${tick}` });
  const seq = [s(10, false), s(20, true), s(30, false)];

  it('fails when nothing was evaluated', () => {
    for (const m of ['final', 'any', 'all'] as const) {
      const v = aggregateDetector(m, []);
      expect(v.passed).toBe(false);
      expect(v.samples).toBe(0);
    }
  });

  it('final uses the last snapshot', () => {
    expect(aggregateDetector('final', seq)).toMatchObject({ passed: false, tick: 30, samples: 3 });
  });

  it('any passes on the first passing snapshot', () => {
    expect(aggregateDetector('any', seq)).toMatchObject({ passed: true, tick: 20 });
    expect(aggregateDetector('any', [s(1, false)]).passed).toBe(false);
  });

  it('all requires every snapshot to pass', () => {
    expect(aggregateDetector('all', seq)).toMatchObject({ passed: false, tick: 10 });
    expect(aggregateDetector('all', [s(1, true), s(2, true)])).toMatchObject({ passed: true, tick: 2, samples: 2 });
  });
});
