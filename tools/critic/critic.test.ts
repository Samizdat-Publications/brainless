import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GeminiClient } from '../gen/clients/gemini.js';
import { bodyOf, headerOf, jsonResponse, makeFetch, noNetwork, noSleep } from '../gen/testing.js';
import { formatIssueBlock, lowItems, runCritic } from './cli.js';
import { CriticParseError, critiqueShot, parseCriticJson } from './gemini.js';
import { RUBRIC_KEYS, buildRubricPrompt } from './rubric.js';

const GOOD = { scores: { a: 5, b: 4, c: 5, d: 3, e: 4, f: 2, g: 5, h: 4 }, issues: ['HUD text is clipped at the right edge', 'flat lighting'] };
const geminiReply = (text: string, usage = { promptTokenCount: 2500, candidatesTokenCount: 120 }) =>
  jsonResponse({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: usage });

describe('rubric', () => {
  it('has the eight items a to h', () => {
    expect(RUBRIC_KEYS).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    const p = buildRubricPrompt('shot.png');
    for (const k of RUBRIC_KEYS) expect(p).toContain(`(${k})`);
    expect(p).toContain('store page');
  });
});

describe('parsing the critic answer', () => {
  it('accepts a good answer', () => {
    expect(parseCriticJson(JSON.stringify(GOOD))).toEqual(GOOD);
  });
  it('accepts an answer wrapped in a json fence', () => {
    expect(parseCriticJson('```json\n' + JSON.stringify(GOOD) + '\n```').scores.h).toBe(4);
  });
  it.each([
    ['not json', 'The screenshot looks fine.'],
    ['an array', '[1,2,3]'],
    ['no scores', JSON.stringify({ issues: [] })],
    ['a missing item', JSON.stringify({ scores: { a: 5, b: 5, c: 5, d: 5, e: 5, f: 5, g: 5 }, issues: [] })],
    ['a score of 0', JSON.stringify({ scores: { ...GOOD.scores, a: 0 }, issues: [] })],
    ['a score of 6', JSON.stringify({ scores: { ...GOOD.scores, a: 6 }, issues: [] })],
    ['a fractional score', JSON.stringify({ scores: { ...GOOD.scores, a: 3.5 }, issues: [] })],
    ['a string score', JSON.stringify({ scores: { ...GOOD.scores, a: '4' }, issues: [] })],
    ['an extra score key', JSON.stringify({ scores: { ...GOOD.scores, z: 3 }, issues: [] })],
    ['issues not an array', JSON.stringify({ scores: GOOD.scores, issues: 'bad' })],
    ['issues with a non-string', JSON.stringify({ scores: GOOD.scores, issues: [1] })],
  ])('rejects %s', (_name, text) => {
    expect(() => parseCriticJson(text)).toThrow(CriticParseError);
  });
});

describe('critiqueShot', () => {
  const png = new Uint8Array([137, 80, 78, 71]);
  it('sends the PNG and rubric, key in a header only, and returns scores with usage', async () => {
    const { f, calls } = makeFetch(() => geminiReply(JSON.stringify(GOOD)));
    const client = new GeminiClient({ apiKey: 'critic-key-xyz', fetch: f, sleep: noSleep });
    const out = await critiqueShot(client, png, 'm2-lab.png', 'gemini-test-flash');
    expect(out.result).toEqual(GOOD);
    expect(out.attempts).toBe(1);
    expect(out.usage).toMatchObject({ inputTokens: 2500, outputTokens: 120 });
    expect(out.usage.usd).toBeGreaterThan(0);
    const call = calls[0]!;
    expect(call.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test-flash:generateContent');
    expect(headerOf(call, 'x-goog-api-key')).toBe('critic-key-xyz');
    expect(call.url).not.toContain('critic-key-xyz');
    expect(String(call.init.body)).not.toContain('critic-key-xyz');
    const body = bodyOf(call) as { contents: Array<{ parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> }>; generationConfig: { responseMimeType: string } };
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.contents[0]!.parts[0]!.text).toContain('m2-lab.png');
    expect(body.contents[0]!.parts[1]!.inlineData).toEqual({ mimeType: 'image/png', data: Buffer.from(png).toString('base64') });
  });
  it('retries once on a malformed answer and sums usage', async () => {
    const { f, calls } = makeFetch((_c, i) => geminiReply(i === 0 ? 'looks great!' : JSON.stringify(GOOD)));
    const out = await critiqueShot(new GeminiClient({ apiKey: 'k', fetch: f }), png, 's.png');
    expect(out.attempts).toBe(2);
    expect(calls).toHaveLength(2);
    expect(out.usage.inputTokens).toBe(5000);
  });
  it('fails after two malformed answers', async () => {
    const { f, calls } = makeFetch(() => geminiReply('nope'));
    await expect(critiqueShot(new GeminiClient({ apiKey: 'k', fetch: f }), png, 's.png')).rejects.toThrow(/after 2 attempts/);
    expect(calls).toHaveLength(2);
  });
});

describe('flagging', () => {
  it('lists items scoring 3 or less', () => {
    expect(lowItems(GOOD).map((i) => i.key)).toEqual(['d', 'f']);
  });
  it('formats a VISUAL_ISSUES block', () => {
    const b = formatIssueBlock('2026-11-19', 'm2/lab.png', GOOD);
    expect(b).toContain('### 2026-11-19 m2/lab.png');
    expect(b).toContain('(f) UI text legible and aligned: 2');
    expect(b).toContain('  - HUD text is clipped at the right edge');
    expect(b).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  });
});

describe('critic cli', () => {
  let root: string;
  let lines: string[];
  const log = (l: string) => void lines.push(l);
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'brainless-critic-'));
    mkdirSync(join(root, 'qa', 'shots', 'm2'), { recursive: true });
    writeFileSync(join(root, 'qa/shots/m2/01-lab.png'), new Uint8Array([1]));
    writeFileSync(join(root, 'qa/shots/m2/02-dish.png'), new Uint8Array([2]));
    writeFileSync(join(root, 'qa/shots/m2/notes.txt'), 'ignored');
    lines = [];
  });

  it('dry run lists shots and cost, with no call and no output', async () => {
    const net = noNetwork();
    const code = await runCritic(['--shots', 'qa/shots/m2'], { root, fetch: net.f, log });
    expect(code).toBe(0);
    expect(net.calls).toHaveLength(0);
    const text = lines.join('\n');
    expect(text).toContain('DRY RUN');
    expect(text).toContain('2 shot(s)');
    expect(existsSync(join(root, 'qa', 'results'))).toBe(false);
    expect(existsSync(join(root, 'qa', 'VISUAL_ISSUES.md'))).toBe(false);
  });

  it('refuses a run whose worst case is over --max-usd', async () => {
    const net = noNetwork();
    const code = await runCritic(['--shots', 'qa/shots/m2', '--max-usd', '0.0001', '--yes'], { root, fetch: net.f, log, keys: { GEMINI_API_KEY: 'k' } });
    expect(code).toBe(2);
    expect(net.calls).toHaveLength(0);
  });

  it('with --yes writes results, flags low scores and records spend', async () => {
    const { f, calls } = makeFetch((_c, i) => geminiReply(JSON.stringify(i === 0 ? GOOD : { scores: { a: 5, b: 5, c: 5, d: 5, e: 5, f: 5, g: 5, h: 5 }, issues: [] })));
    const code = await runCritic(['--shots', 'qa/shots/m2', '--yes', '--out', 'qa/results/test.json', '--milestone', 'M2'], {
      root, fetch: f, sleep: noSleep, log, keys: { GEMINI_API_KEY: 'k-critic-1' }, now: () => new Date('2026-11-19T12:00:00Z'),
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(2);
    const results = JSON.parse(readFileSync(join(root, 'qa/results/test.json'), 'utf8')) as { results: Array<{ shot: string; flagged: boolean }> };
    expect(results.results.map((r) => [r.shot, r.flagged])).toEqual([['01-lab.png', true], ['02-dish.png', false]]);
    const issues = readFileSync(join(root, 'qa/VISUAL_ISSUES.md'), 'utf8');
    expect(issues).toContain('m2/01-lab.png');
    expect(issues).not.toContain('02-dish.png');
    const ledger = JSON.parse(readFileSync(join(root, 'assets/ledger.json'), 'utf8')) as { entries: Array<{ milestone: string; usd: number }> };
    expect(ledger.entries[0]!.milestone).toBe('M2');
    expect(ledger.entries[0]!.usd).toBeGreaterThan(0);
  });

  it('reports a missing shots folder and a missing key', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await runCritic(['--shots', 'nope'], { root, log })).toBe(1);
    expect(await runCritic(['--shots', 'qa/shots/m2', '--yes'], { root, log, keys: {} })).toBe(1);
    expect(String(err.mock.calls[1]?.[0])).toContain('GEMINI_API_KEY');
  });
});
