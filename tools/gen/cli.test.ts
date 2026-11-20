import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from './cli.js';
import { readLedger } from './ledger.js';
import { bytesResponse, jsonResponse, makeFetch, noNetwork, noSleep } from './testing.js';

const LEDGER_MD = `## Voices
| Role | Tool | Voice ID | Chosen from | Date |
|---|---|---|---|---|

## Assets
| ID | Tool | Model | Prompt, or source URL and license | Seed | Cost | Output path | Status | Notes |
|---|---|---|---|---|---|---|---|---|
`;

let root: string;
let lines: string[];
const log = (l: string) => void lines.push(l);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'brainless-cli-'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'ASSET_LEDGER.md'), LEDGER_MD);
  writeFileSync(join(root, 'ref.png'), new Uint8Array([1, 2, 3]));
  lines = [];
});
afterEach(() => vi.restoreAllMocks());

const DRY_RUNS: string[][] = [
  ['gemini', 'image', '--id', 'a', '--prompt', 'p', '--milestone', 'M2'],
  ['meshy', 'image-to-3d', '--id', 'm', '--image', 'ref.png'],
  ['meshy', 'remesh', '--id', 'm', '--task', 't1'],
  ['meshy', 'retexture', '--id', 'm', '--task', 't1', '--style', 'wet'],
  ['meshy', 'balance'],
  ['sketchfab', 'info', '--uid', 'u1'],
  ['sketchfab', 'download', '--id', 's', '--uid', 'u1'],
  ['elevenlabs', 'voice-design', '--id', 'v', '--description', 'calm PA'],
  ['elevenlabs', 'voice-save', '--name', 'PA', '--description', 'd', '--preview', 'gv1', '--role', 'PA'],
  ['elevenlabs', 'tts', '--id', 't', '--voice', 'v1', '--text', 'hello'],
  ['elevenlabs', 'sfx', '--id', 's', '--prompt', 'hum', '--seconds', '4', '--loop'],
  ['elevenlabs', 'music', '--id', 'mu', '--prompt', 'ambient', '--length-s', '60'],
  ['elevenlabs', 'balance'],
];

describe('dry run is the default', () => {
  it.each(DRY_RUNS)('%s %s makes no call, reads no key and writes nothing', async (...argv) => {
    const net = noNetwork();
    const code = await runCli(argv, { root, fetch: net.f, log, keys: undefined });
    expect(code).toBe(0);
    expect(net.calls).toHaveLength(0);
    expect(lines[0]).toContain('DRY RUN');
    expect(lines.join('\n')).toContain('estimated cost');
    expect(existsSync(join(root, 'assets', 'ledger.json'))).toBe(false);
    expect(existsSync(join(root, 'assets', 'build'))).toBe(false);
  });

  it('prints help', async () => {
    expect(await runCli(['--help'], { root, log })).toBe(0);
    expect(lines.join('\n')).toContain('dry run by default');
  });

  it('shows the estimated Gemini cost and the milestone cap', async () => {
    await runCli(['gemini', 'image', '--id', 'a', '--prompt', 'p', '--milestone', 'M2', '--size', '2K'], { root, log });
    const text = lines.join('\n');
    expect(text).toContain('$0.0504');
    expect(text).toContain('$40 cap');
  });

  it('reports usage errors with exit code 1', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await runCli(['gemini', 'image', '--id', 'a'], { root, log })).toBe(1);
    expect(await runCli(['nope', 'x'], { root, log })).toBe(1);
  });
});

describe('--yes with fakes', () => {
  it('generates a Gemini image, writes the file and both ledger rows', async () => {
    const { f, calls } = makeFetch(() => jsonResponse({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: Buffer.from([9, 8, 7]).toString('base64') } }] } }] }));
    const code = await runCli(['gemini', 'image', '--id', 'bg-01', '--prompt', 'lab bench', '--milestone', 'M2', '--yes'], {
      root, fetch: f, sleep: noSleep, log, keys: { GEMINI_API_KEY: 'fake-gemini-key' }, now: () => new Date('2026-11-19T12:00:00Z'),
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect([...readFileSync(join(root, 'assets/build/gen/bg-01.png'))]).toEqual([9, 8, 7]);
    const ledger = readLedger(root);
    expect(ledger.entries[0]).toMatchObject({ id: 'bg-01', tool: 'Gemini', milestone: 'M2', status: 'draft', date: '2026-11-19' });
    expect(readFileSync(join(root, 'ASSET_LEDGER.md'), 'utf8')).toContain('| bg-01 | Gemini |');
    expect(lines.join('\n')).not.toContain('fake-gemini-key');
  });

  it('stops at the cap with exit code 2 and makes no call', async () => {
    const net = noNetwork();
    const code = await runCli(['gemini', 'image', '--id', 'a', '--prompt', 'p', '--max-usd', '0.01', '--yes'], { root, fetch: net.f, log, keys: { GEMINI_API_KEY: 'k' } });
    expect(code).toBe(2);
    expect(net.calls).toHaveLength(0);
  });

  it('names the missing key without a network call', async () => {
    const net = noNetwork();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const code = await runCli(['gemini', 'image', '--id', 'a', '--prompt', 'p', '--yes'], { root, fetch: net.f, log, keys: {} });
    expect(code).toBe(1);
    expect(String(err.mock.calls[0]?.[0])).toContain('GEMINI_API_KEY');
    expect(net.calls).toHaveLength(0);
  });

  it('records ElevenLabs SFX credits, not cash', async () => {
    const { f } = makeFetch(() => bytesResponse(new Uint8Array([1, 2])));
    const code = await runCli(['elevenlabs', 'sfx', '--id', 'hum', '--prompt', 'hum', '--seconds', '3', '--yes'], { root, fetch: f, log, keys: { ELEVENLABS_API_KEY: 'k-el-12345' } });
    expect(code).toBe(0);
    const e = readLedger(root).entries[0]!;
    expect(e.usd).toBe(0);
    expect(e.credits).toEqual({ unit: 'EL cr', amount: 120 });
    expect(readFileSync(join(root, 'ASSET_LEDGER.md'), 'utf8')).toContain('120 EL cr');
  });
});
