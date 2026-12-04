import { describe, expect, it } from 'vitest';
import { awaySimSeconds } from './catchup.ts';

describe('catch-up mapping (TECH 6)', () => {
  it('maps one real hour away to six sim hours', () => {
    expect(awaySimSeconds(3600_000)).toBe(6 * 3600);
  });
  it('caps at seven sim days and never goes negative', () => {
    expect(awaySimSeconds(365 * 24 * 3600_000)).toBe(7 * 24 * 3600);
    expect(awaySimSeconds(-5)).toBe(0);
  });
});
