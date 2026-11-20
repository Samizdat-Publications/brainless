import { describe, expect, it } from 'vitest';
import { effectiveCapUsd, evaluateGate, spentUsdFor } from './budget.js';
import type { LedgerEntry, LedgerFile } from './ledger.js';
import { elSfxCost, geminiImageCost, meshyImageTo3dCost } from './prices.js';

const entry = (usd: number, milestone?: string): LedgerEntry => ({
  id: 'x',
  date: '2026-11-19',
  tool: 'Gemini',
  model: 'm',
  prompt: 'p',
  usd,
  output: 'o',
  status: 'draft',
  notes: '',
  ...(milestone ? { milestone } : {}),
});
const ledger = (...e: LedgerEntry[]): LedgerFile => ({ entries: e });
const cash = (usd: number) => ({ usd, basis: 'test', approximate: false });

describe('cap selection', () => {
  it('uses the milestone ceilings from the plan', () => {
    expect(effectiveCapUsd('M2', undefined)).toBe(40);
    expect(effectiveCapUsd('M4', undefined)).toBe(30);
    expect(effectiveCapUsd('M5', undefined)).toBe(15);
    expect(effectiveCapUsd('M8', undefined)).toBe(25);
  });
  it('lets --max-usd override, and falls back to the default', () => {
    expect(effectiveCapUsd('M2', 3)).toBe(3);
    expect(effectiveCapUsd(undefined, undefined)).toBe(5);
    expect(effectiveCapUsd('M99', undefined)).toBe(5);
  });
});

describe('spend accounting', () => {
  it('sums cash per milestone only', () => {
    const l = ledger(entry(10, 'M2'), entry(5, 'M2'), entry(7, 'M4'), entry(2));
    expect(spentUsdFor(l, 'M2')).toBe(15);
    expect(spentUsdFor(l, 'M4')).toBe(7);
    expect(spentUsdFor(l, undefined)).toBe(0);
  });
});

describe('gate', () => {
  it('is a dry run without --yes, even when inside the cap', () => {
    const d = evaluateGate({ ledger: ledger(), cost: cash(1), milestone: 'M2', yes: false });
    expect(d.allowed).toBe(false);
    expect(d.reason).toContain('dry run');
  });
  it('allows --yes inside the cap', () => {
    const d = evaluateGate({ ledger: ledger(entry(30, 'M2')), cost: cash(9.5), milestone: 'M2', yes: true });
    expect(d.allowed).toBe(true);
    expect(d.afterUsd).toBe(39.5);
  });
  it('stops at the cap and --yes does not override it', () => {
    const d = evaluateGate({ ledger: ledger(entry(39, 'M2')), cost: cash(2), milestone: 'M2', yes: true });
    expect(d.allowed).toBe(false);
    expect(d.reason).toContain('above the $40 cap');
  });
  it('allows exactly the cap', () => {
    expect(evaluateGate({ ledger: ledger(entry(38, 'M2')), cost: cash(2), milestone: 'M2', yes: true }).allowed).toBe(true);
  });
  it('honors --max-usd below the milestone ceiling', () => {
    expect(evaluateGate({ ledger: ledger(), cost: cash(1.5), milestone: 'M2', maxUsd: 1, yes: true }).allowed).toBe(false);
  });
  it('treats prepaid credits as zero cash', () => {
    const d = evaluateGate({ ledger: ledger(), cost: meshyImageTo3dCost(true), maxUsd: 0.01, yes: true });
    expect(d.allowed).toBe(true);
    expect(d.batchUsd).toBe(0);
  });
});

describe('prices', () => {
  it('prices Gemini in cash and flags unknown models', () => {
    expect(geminiImageCost('gemini-nano-banana-2.1', '1K', 2).usd).toBeCloseTo(0.0672, 6);
    const u = geminiImageCost('mystery-model', '1K');
    expect(u.approximate).toBe(true);
    expect(u.usd).toBe(0.24);
  });
  it('prices Meshy and ElevenLabs in credits', () => {
    expect(meshyImageTo3dCost(true).credits).toEqual({ unit: 'Meshy cr', amount: 30 });
    expect(meshyImageTo3dCost(false).credits?.amount).toBe(20);
    expect(elSfxCost(3).credits).toEqual({ unit: 'EL cr', amount: 120 });
    expect(elSfxCost(3).usd).toBe(0);
  });
});
