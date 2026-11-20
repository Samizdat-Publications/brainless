import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MissingKeyError, loadKeys, parseEnv, requireKey, secretValues } from './keys.js';

describe('env parsing', () => {
  it('parses pairs, quotes, comments and export', () => {
    expect(parseEnv('# c\nA=1\nexport B="two"\nC=\'3\'\n\nbad line\nD=x=y')).toEqual({ A: '1', B: 'two', C: '3', D: 'x=y' });
  });
});

describe('key loading', () => {
  it('reads this repo .env and lets the environment win', () => {
    const root = mkdtempSync(join(tmpdir(), 'brainless-keys-'));
    writeFileSync(join(root, '.env'), 'GEMINI_API_KEY=from-file\nMESHY_API_KEY=meshy-file\nOTHER=ignored\n');
    const keys = loadKeys(root, { GEMINI_API_KEY: 'from-env' });
    expect(keys.GEMINI_API_KEY).toBe('from-env');
    expect(keys.MESHY_API_KEY).toBe('meshy-file');
    expect(keys).not.toHaveProperty('OTHER');
  });
  it('works with no .env', () => {
    expect(loadKeys(mkdtempSync(join(tmpdir(), 'brainless-keys-')), {})).toEqual({});
  });
  it('names the missing variable and never a value', () => {
    expect(() => requireKey({ GEMINI_API_KEY: 'secret-value-123' }, 'MESHY_API_KEY')).toThrow(MissingKeyError);
    try {
      requireKey({ GEMINI_API_KEY: 'secret-value-123' }, 'MESHY_API_KEY');
    } catch (e) {
      expect((e as Error).message).toContain('MESHY_API_KEY');
      expect((e as Error).message).not.toContain('secret-value-123');
    }
  });
  it('lists secret values for scrubbing', () => {
    expect(secretValues({ GEMINI_API_KEY: 'abcdef' })).toEqual(['abcdef']);
  });
});
