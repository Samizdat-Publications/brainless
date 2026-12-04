// Round files for the blind critic loop: qa/critic/<round>/gemini.json, claude.json and summary.md.
import { BLIND_KEYS, RUBRIC_VERSION } from './rubric.js';
import type { BlindMeans, BlindResult } from './validate.js';
import { rankIssues } from './validate.js';

export interface TourScore {
  tour: string;
  result: BlindResult;
  /** Gemini only. */
  video?: string;
  durationS?: number;
  stills?: string[];
  usage?: { input: number; output: number; usd: number };
  attempts?: number;
}

export interface CriticRound {
  critic: 'gemini' | 'claude';
  round: string;
  date: string;
  commit: string;
  rubric: string;
  model: string;
  tours: TourScore[];
  mean: BlindMeans;
  totalUsd: number;
  skipped: Array<{ tour: string; reason: string }>;
}

const fmt = (v: number | null): string => (v === null ? 'n/a' : Number.isInteger(v) ? String(v) : v.toFixed(2));

function scoreTable(r: CriticRound): string[] {
  const head = `| Tour | ${BLIND_KEYS.join(' | ')} | overall |`;
  const sep = `|${' --- |'.repeat(BLIND_KEYS.length + 2)}`;
  const rows = r.tours.map((t) => `| ${t.tour} | ${BLIND_KEYS.map((k) => fmt(t.result.scores[k])).join(' | ')} | ${t.result.overall} |`);
  const mean = `| **mean** | ${BLIND_KEYS.map((k) => `**${fmt(r.mean.scores[k])}**`).join(' | ')} | **${fmt(r.mean.overall)}** |`;
  return [head, sep, ...rows, mean];
}

function criticSection(title: string, r: CriticRound | null): string[] {
  if (!r) return [`## ${title}`, '', 'pending', ''];
  const ranked = rankIssues(r.tours.map((t) => ({ tour: t.tour, issues: t.result.issues })));
  const lines = [
    `## ${title}`,
    '',
    `Model ${r.model}, ${r.tours.length} tour(s), ${r.critic === 'gemini' ? `about $${r.totalUsd.toFixed(2)}` : 'no cash cost'}.${r.skipped.length ? ` Skipped: ${r.skipped.map((s) => `${s.tour} (${s.reason})`).join('; ')}.` : ''}`,
    '',
    ...scoreTable(r),
    '',
    '### Issues, most severe first',
    '',
    ...ranked.map((i) => `- **${i.severity}** \`${i.id}\` (${i.where}${i.count > 1 ? `, seen in ${i.count} places: ${i.tours.join(', ')}` : ''}): ${i.what} Fix: ${i.fix}`),
    '',
    '### What it said',
    '',
    ...r.tours.map((t) => `- **${t.tour}**: ${t.result.summary || '(no summary)'}`),
    '',
  ];
  return lines;
}

/** summary.md for one round: both critics side by side, the missing one marked pending. */
export function formatSummary(round: string, gemini: CriticRound | null, claude: CriticRound | null): string {
  const any = gemini ?? claude;
  return [
    `# Blind critic round ${round}`,
    '',
    `Rubric ${RUBRIC_VERSION}, scores 1 to 10, overall 0 to 100. Commit ${any?.commit ?? 'unknown'}, ${any?.date ?? ''}.`,
    'The critics see only footage of the game (Gemini: the tour videos with sound and stills; Claude: contact sheets and stills, no sound).',
    '',
    ...criticSection('Gemini (video and sound)', gemini),
    ...criticSection('Claude (contact sheets, no sound)', claude),
  ].join('\n');
}

/** The top N fixes for the CRITIC_LOG rounds table. */
export function topFixes(r: CriticRound, n = 3): string[] {
  return rankIssues(r.tours.map((t) => ({ tour: t.tour, issues: t.result.issues }))).slice(0, n).map((i) => i.fix);
}
