import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LedgerEntry } from './ledger.js';
import { cell, formatAssetRow, formatCostCell, formatVoiceRow, insertTableRow, readLedger, recordAsset, unsign } from './ledger.js';

const base: LedgerEntry = {
  id: 'img-001',
  date: '2026-11-19',
  tool: 'Gemini',
  model: 'gemini-nano-banana-2.1',
  prompt: 'a slime mold',
  seed: 7,
  usd: 0.0336,
  output: 'assets/build/gen/img-001.png',
  status: 'draft',
  notes: '1K 16:9',
};

const MD = `# BRAINLESS: Asset Ledger

## Voices
| Role | Tool | Voice ID | Chosen from | Date |
|---|---|---|---|---|

## Assets
| ID | Tool | Model | Prompt, or source URL and license | Seed | Cost | Output path | Status | Notes |
|---|---|---|---|---|---|---|---|---|
`;

describe('row formatting', () => {
  it('writes the nine columns the ledger has', () => {
    expect(formatAssetRow(base)).toBe('| img-001 | Gemini | gemini-nano-banana-2.1 | a slime mold | 7 | $0.0336 | assets/build/gen/img-001.png | draft | 1K 16:9 |');
  });
  it('formats cash, credits and free costs', () => {
    expect(formatCostCell({ usd: 1.5 })).toBe('$1.50');
    expect(formatCostCell({ usd: 0, credits: { unit: 'Meshy cr', amount: 30 } })).toBe('30 Meshy cr');
    expect(formatCostCell({ usd: 0, credits: { unit: 'EL cr', amount: 1200 } })).toBe('1200 EL cr');
    expect(formatCostCell({ usd: 0 })).toBe('$0');
  });
  it('keeps cells to one line with no pipes or dashes', () => {
    const dash = String.fromCharCode(0x2014);
    expect(cell(`a | b\nc ${dash} d`)).toBe('a / b c - d');
  });
  it('strips signed query strings from URLs', () => {
    expect(unsign('see https://x.example/a.glb?Signature=abc&Expires=1 ok')).toBe('see https://x.example/a.glb ok');
    expect(formatAssetRow({ ...base, prompt: 'https://x.example/a.glb?Signature=abc (by)' })).not.toContain('Signature');
  });
  it('formats voice rows', () => {
    expect(formatVoiceRow({ role: 'PA', tool: 'ElevenLabs Voice Design', voiceId: 'v1', chosenFrom: 'preview 2', date: '2026-11-19' })).toBe(
      '| PA | ElevenLabs Voice Design | v1 | preview 2 | 2026-11-19 |',
    );
  });
});

describe('markdown mirror', () => {
  it('inserts after the last row of the right table', () => {
    const once = insertTableRow(MD, '## Assets', formatAssetRow(base));
    const twice = insertTableRow(once, '## Assets', formatAssetRow({ ...base, id: 'img-002' }));
    const lines = twice.split('\n');
    const i1 = lines.findIndex((l) => l.startsWith('| img-001'));
    expect(lines[i1 + 1]).toMatch(/^\| img-002/);
    expect(twice).toContain('## Voices');
    expect(twice.indexOf('img-001')).toBeGreaterThan(twice.indexOf('## Assets'));
  });
  it('rejects a missing section', () => {
    expect(() => insertTableRow('# nothing', '## Assets', '| x |')).toThrow(/no "## Assets" section/);
  });
  it('recordAsset writes ledger.json and the markdown row', () => {
    const root = mkdtempSync(join(tmpdir(), 'brainless-ledger-'));
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'ASSET_LEDGER.md'), MD);
    recordAsset(root, base);
    expect(readLedger(root).entries).toHaveLength(1);
    expect(readFileSync(join(root, 'ASSET_LEDGER.md'), 'utf8')).toContain('| img-001 | Gemini |');
    recordAsset(root, { ...base, id: 'img-002' });
    expect(readLedger(root).entries.map((e) => e.id)).toEqual(['img-001', 'img-002']);
  });
});
