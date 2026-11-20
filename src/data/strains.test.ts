import { describe, expect, it } from 'vitest';
import { defaultParams } from '../sim/physarum/params.ts';
import { DEFAULT_STRAIN, STRAINS, strainById, strainParams, tintRgb, validateStrains, type Strain } from './strains.ts';

const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

describe('strains', () => {
  it('has five valid strains, the default first', () => {
    expect(STRAINS).toHaveLength(5);
    expect(STRAINS[0]!.id).toBe(DEFAULT_STRAIN);
    expect(STRAINS[0]!.unlock).toBeNull();
    expect(validateStrains(STRAINS)).toEqual([]);
    expect(DASHES.test(JSON.stringify(STRAINS))).toBe(false);
  });

  it('every other strain is earned by a gold medal on a different level', () => {
    const earned = STRAINS.filter((s) => s.unlock);
    expect(earned).toHaveLength(4);
    expect(new Set(earned.map((s) => s.unlock!.level)).size).toBe(4);
  });

  it('applies genomes over the defaults', () => {
    const d = defaultParams();
    expect(strainParams('default')).toEqual(d);
    const w = strainParams('wanderer');
    expect(w.SA).toBe(0.8);
    expect(w.RA).toBe(d.RA);
    expect(strainParams('shade').wLight).toBeGreaterThan(d.wLight);
    expect(() => strainParams('nope')).toThrow(/unknown strain/);
  });

  it('tints run from yellow to orange (red channel high, blue low, never red)', () => {
    for (const s of STRAINS) {
      const [r, g, b] = tintRgb(s);
      expect(r, s.id).toBeGreaterThan(0.85);
      expect(g, s.id).toBeGreaterThan(0.55);
      expect(b, s.id).toBeLessThan(0.6);
    }
  });

  it('the validator catches unknown parameters, out-of-range values and bad tints', () => {
    const bad: Strain[] = [
      ...STRAINS,
      { id: 'x', name: 'X', tint: 'orange', unlock: { level: 'level12', tier: 'gold' }, genome: { SA: 99, flavour: 1 } as unknown as Strain['genome'], fieldNote: 'short' },
      { ...strainById('wanderer')! },
    ];
    const errs = validateStrains(bad);
    expect(errs.some((e) => e.includes('unknown parameter flavour'))).toBe(true);
    expect(errs.some((e) => e.includes('SA = 99'))).toBe(true);
    expect(errs.some((e) => e.includes('tint'))).toBe(true);
    expect(errs.some((e) => e.includes('bad unlock'))).toBe(true);
    expect(errs.some((e) => e.includes('duplicate'))).toBe(true);
    expect(errs.some((e) => e.includes('field note'))).toBe(true);
  });
});
