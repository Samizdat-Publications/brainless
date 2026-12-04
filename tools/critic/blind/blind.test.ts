import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bodyOf, headerOf, jsonResponse, makeFetch, noNetwork, noSleep } from '../../gen/testing.js';
import { estimateCallUsd, estimateInputTokens, guardCall, usageUsd } from './cost.js';
import { runBlind } from './gemini.js';
import { formatSummary } from './report.js';
import { BLIND_KEYS, answerShape, blindInstructions } from './rubric.js';
import { BlindParseError, meanScores, parseBlindJson, rankIssues } from './validate.js';

const good = (over: Record<string, unknown> = {}) => ({
  scores: { visual: 7, clarity: 5, polish: 6, motion: 4, ui: 8, first: 6, audio: 3, buy: 5 },
  overall: 58,
  summary: 'Pretty organism, confusing tools.',
  issues: [{ id: 'menu-stutter', severity: 'major', where: 'menu 00:12', what: 'The page turn hitches.', fix: 'Ease the turn.' }],
  ...over,
});

describe('blind rubric', () => {
  it('has the eight fixed keys in order', () => {
    expect(BLIND_KEYS).toEqual(['visual', 'clarity', 'polish', 'motion', 'ui', 'first', 'audio', 'buy']);
  });
  it('the example answer shape itself validates, with audio null for a critic that cannot hear', () => {
    expect(parseBlindJson(answerShape(true), { canHear: true }).scores.audio).toBe(6);
    expect(parseBlindJson(answerShape(false), { canHear: false }).scores.audio).toBeNull();
  });
  it('instructions carry the framing and never an en or em dash', () => {
    const t = blindInstructions(true) + blindInstructions(false);
    expect(t).toContain('You are a player and a store-page reviewer seeing this game for the first time.');
    expect(t.includes(String.fromCharCode(0x2013)) || t.includes(String.fromCharCode(0x2014))).toBe(false);
  });
});

describe('parseBlindJson', () => {
  it('accepts a valid answer, also inside a code fence', () => {
    const r = parseBlindJson(`\`\`\`json\n${JSON.stringify(good())}\n\`\`\``, { canHear: true });
    expect(r.overall).toBe(58);
    expect(r.issues[0]!.severity).toBe('major');
  });
  it('allows audio null for a critic that hears (silent footage)', () => {
    const g = good();
    expect(parseBlindJson(JSON.stringify({ ...g, scores: { ...g.scores, audio: null } }), { canHear: true }).scores.audio).toBeNull();
  });
  it('forces audio null for a critic that cannot hear', () => {
    expect(() => parseBlindJson(JSON.stringify(good()), { canHear: false })).toThrow(/audio/);
  });
  it.each([
    ['not json', 'nope', /not valid JSON/],
    ['array', '[]', /not a JSON object/],
    ['no scores', JSON.stringify({ overall: 5, issues: [] }), /scores/],
    ['score 0', JSON.stringify(good({ scores: { ...good().scores, visual: 0 } })), /visual/],
    ['score 11', JSON.stringify(good({ scores: { ...good().scores, buy: 11 } })), /buy/],
    ['fraction', JSON.stringify(good({ scores: { ...good().scores, ui: 6.5 } })), /ui/],
    ['extra key', JSON.stringify(good({ scores: { ...good().scores, fun: 5 } })), /unexpected/],
    ['overall 101', JSON.stringify(good({ overall: 101 })), /overall/],
    ['overall missing', JSON.stringify({ ...good(), overall: undefined }), /overall/],
    ['bad severity', JSON.stringify(good({ issues: [{ id: 'a', severity: 'huge', where: 'x', what: 'y', fix: 'z' }] })), /severity/],
    ['empty fix', JSON.stringify(good({ issues: [{ id: 'a', severity: 'minor', where: 'x', what: 'y', fix: ' ' }] })), /fix/],
    ['issues not array', JSON.stringify(good({ issues: 'none' })), /issues/],
  ])('rejects %s', (_n, text, re) => {
    expect(() => parseBlindJson(text, { canHear: true })).toThrow(BlindParseError);
    expect(() => parseBlindJson(text, { canHear: true })).toThrow(re);
  });
});

describe('means and issue ranking', () => {
  it('averages each key, audio over the non-null ones only', () => {
    const a = parseBlindJson(JSON.stringify(good()), { canHear: true });
    const b = parseBlindJson(JSON.stringify(good({ overall: 70, scores: { ...good().scores, visual: 8, audio: null } })), { canHear: true });
    const m = meanScores([a, b]);
    expect(m.scores.visual).toBe(7.5);
    expect(m.scores.audio).toBe(3);
    expect(m.overall).toBe(64);
  });
  it('ranks blockers first and merges the same id across tours', () => {
    const r = rankIssues([
      { tour: 'menu', issues: [{ id: 'x', severity: 'minor', where: 'menu 00:01', what: 'w', fix: 'f' }] },
      { tour: 'level', issues: [{ id: 'y', severity: 'blocker', where: 'level 00:02', what: 'w', fix: 'f' }, { id: 'x', severity: 'major', where: 'level 00:03', what: 'w', fix: 'f' }] },
    ]);
    expect(r.map((i) => i.id)).toEqual(['y', 'x']);
    expect(r[1]!.severity).toBe('major');
    expect(r[1]!.tours).toEqual(['menu', 'level']);
  });
});

describe('cost guard', () => {
  it('estimates video by the second plus stills', () => {
    expect(estimateInputTokens(100, 3, 400)).toBe(30000 + 6300 + 100);
  });
  it('prices gemini-4-neon at about $2.50 in and $15 out per 1M tokens', () => {
    expect(estimateCallUsd('gemini-4-neon', 1_000_000, 0)).toBeCloseTo(2.5, 6);
    expect(estimateCallUsd('gemini-4-neon', 0, 1_000_000)).toBeCloseTo(15, 6);
    expect(usageUsd('gemini-4-neon', { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 100 }).usd).toBeCloseTo(0.0025 + 0.003, 6);
  });
  it('allows a call inside the cap and stops one that could pass it', () => {
    expect(guardCall(1, 0.5, 3).ok).toBe(true);
    expect(guardCall(2.8, 0.25, 3).ok).toBe(false);
    expect(guardCall(0, 3, 3).ok).toBe(true);
    expect(guardCall(0, 0.1, 0).ok).toBe(false);
  });
});

function roundDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'blind-'));
  mkdirSync(join(root, 'qa/video/r99/stills'), { recursive: true });
  writeFileSync(join(root, 'qa/video/r99/menu.mp4'), 'fake video');
  writeFileSync(join(root, 'qa/video/r99/stills/menu-01-title.png'), 'fake png');
  return root;
}

describe('runBlind', () => {
  it('dry run makes no network call', async () => {
    const root = roundDir();
    const lines: string[] = [];
    const code = await runBlind(['--round', 'r99', '--dry-run'], { root, fetch: noNetwork().f, probe: () => 120, log: (l) => lines.push(l), commit: 'abc' });
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('DRY RUN');
  });
  it('stops before any call when the first tour could pass the cap', async () => {
    const root = roundDir();
    const code = await runBlind(['--round', 'r99', '--max-usd', '0.01'], { root, fetch: noNetwork().f, probe: () => 120, log: () => {}, commit: 'abc', keys: { GEMINI_API_KEY: 'k-123456' } });
    expect(code).toBe(2);
  });
  it('uploads, scores with one retry on bad JSON, deletes the uploads and writes the round files', async () => {
    const root = roundDir();
    let gen = 0;
    const { f, calls } = makeFetch((c) => {
      if (c.url.endsWith('/upload/v1beta/files')) return new Response('{}', { status: 200, headers: { 'x-goog-upload-url': `https://upload.example/${calls.length}` } });
      if (c.url.startsWith('https://upload.example/')) return jsonResponse({ file: { name: `files/f${calls.length}`, uri: `https://files/f${calls.length}`, mimeType: 'video/mp4', state: 'ACTIVE' } });
      if (c.url.includes(':generateContent')) {
        gen++;
        const text = gen === 1 ? 'not json' : JSON.stringify(good());
        return jsonResponse({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 40000, candidatesTokenCount: 800, thoughtsTokenCount: 200 } });
      }
      if (c.init.method === 'DELETE') return new Response('{}', { status: 200 });
      throw new Error(`unexpected ${c.url}`);
    });
    const code = await runBlind(['--round', 'r99', '--max-usd', '3'], { root, fetch: f, sleep: noSleep, probe: () => 120, log: () => {}, commit: 'abc', keys: { GEMINI_API_KEY: 'k-123456' } });
    expect(code).toBe(0);
    expect(gen).toBe(2);
    const deletes = calls.filter((c) => c.init.method === 'DELETE');
    expect(deletes).toHaveLength(2);
    for (const c of calls) expect(c.url).not.toContain('k-123456');
    expect(headerOf(calls[0]!, 'x-goog-api-key')).toBe('k-123456');
    const genCall = calls.find((c) => c.url.includes(':generateContent'))!;
    expect(JSON.stringify(bodyOf(genCall))).toContain('application/json');
    const out = JSON.parse(readFileSync(join(root, 'qa/critic/r99/gemini.json'), 'utf8'));
    expect(out.tours[0].attempts).toBe(2);
    expect(out.mean.overall).toBe(58);
    expect(out.totalUsd).toBeCloseTo(2 * (0.1 + 0.015), 6);
    expect(existsSync(join(root, 'qa/critic/r99/summary.md'))).toBe(true);
    expect(readFileSync(join(root, 'assets/ledger.json'), 'utf8')).toContain('Gemini blind critic');
  });
});

describe('summary', () => {
  it('marks a missing critic as pending', () => {
    expect(formatSummary('r00', null, null)).toContain('pending');
  });
});
