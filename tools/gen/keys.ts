// Reads this repo's .env (never any other repo's). Values are never printed; errors
// name only the variable. Dry runs never call this.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KEY_NAMES = ['GEMINI_API_KEY', 'MESHY_API_KEY', 'ELEVENLABS_API_KEY', 'SKETCHFAB_TOKEN'] as const;
export type KeyName = (typeof KEY_NAMES)[number];
export type Keys = Partial<Record<KeyName, string>>;

/** Repo root: tools/gen/keys.ts is two levels below it. */
export function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
}

/** Tiny dotenv parser: KEY=value, optional quotes, # comments. Returns every pair it finds. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const name = line.slice(0, eq).replace(/^export\s+/, '').trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[name] = value;
  }
  return out;
}

/**
 * Loads the known keys. Order: process environment first, then the repo's .env.
 * Empty values count as missing.
 */
export function loadKeys(root: string = repoRoot(), env: Record<string, string | undefined> = process.env): Keys {
  const file = join(root, '.env');
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  const keys: Keys = {};
  for (const name of KEY_NAMES) {
    const v = env[name] || fromFile[name];
    if (v) keys[name] = v;
  }
  return keys;
}

export class MissingKeyError extends Error {
  constructor(readonly keyName: KeyName) {
    super(`Missing ${keyName}: add it to .env in the repo root (see .env.example). The value is never printed.`);
    this.name = 'MissingKeyError';
  }
}

export function requireKey(keys: Keys, name: KeyName): string {
  const v = keys[name];
  if (!v) throw new MissingKeyError(name);
  return v;
}

/** Every key value present, for scrubbing error text. */
export function secretValues(keys: Keys): string[] {
  return Object.values(keys).filter((v): v is string => typeof v === 'string' && v.length > 3);
}
