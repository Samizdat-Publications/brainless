// Blind critic rubric v1 (fixed). Shared by the Gemini video critic (tools/critic/blind/gemini.ts) and
// the Claude contact-sheet critic (tools/critic/blind/packet.mjs writes it into the critic's folder).
// Both critics see only footage of the game, never code, and score the same items every round so the
// scores can be compared across polish iterations. Do not edit the items: a new rubric is a new
// version (RUBRIC_VERSION) and starts a new column in docs/CRITIC_LOG.md.

export const RUBRIC_VERSION = 'v1';

export const BLIND_KEYS = ['visual', 'clarity', 'polish', 'motion', 'ui', 'first', 'audio', 'buy'] as const;
export type BlindKey = (typeof BLIND_KEYS)[number];

export const BLIND_RUBRIC: Readonly<Record<BlindKey, string>> = {
  visual: 'Visual appeal (art, lighting, how good the organism and the scene look)',
  clarity: 'Clarity (a newcomer can tell what is happening and what to do)',
  polish: 'Polish (no bugs, placeholders, glitches, debug text or rough edges)',
  motion: 'Feel in motion (smooth frame pacing, eased transitions, no stutter, popping or jumps)',
  ui: 'UI legibility (text readable, aligned, consistent, nothing clipped or overlapping)',
  first: 'First impression (the first 10 seconds)',
  audio: 'Audio (music, sound, voice, and their sync with the picture); null when the critic cannot hear',
  buy: 'Would you buy it (at about $15 on a store page)',
};

export const SEVERITIES = ['blocker', 'major', 'minor'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** The framing both critics get, word for word. */
export const BLIND_FRAMING = 'You are a player and a store-page reviewer seeing this game for the first time. You know nothing about how it was made.';

/** What a store page would show: the title, its one-line pitch (the game's own title-page text) and the price. Nothing else. */
export const STORE_PAGE = 'BRAINLESS. Experiments with a single cell that solves mazes, lays out railways and remembers where it has been, all without a brain. About $15.';

export const SCORE_MIN = 1;
export const SCORE_MAX = 10;

/** What each tour shows, as a critic may be told it (what a player does, never how the game works). */
export const TOUR_BLURBS: Readonly<Record<string, string>> = {
  menu: 'a first-time player starting the game from cold and looking around its menus',
  level: 'a first-time player playing one experiment from its brief to its result',
  sandbox: 'a first-time player trying the free-play bench and its tools',
  maplab: 'a first-time player trying the map mode, from picking a place to exporting a poster',
  blob: 'a first-time player starting a culture of their own',
};

export const tourBlurb = (tour: string): string => TOUR_BLURBS[tour] ?? 'a first-time player trying part of the game';

/** One example of the exact answer shape. `audio` is a number for a critic that hears, null otherwise. */
export function answerShape(canHear: boolean): string {
  const scores = BLIND_KEYS.map((k) => `"${k}":${k === 'audio' ? (canHear ? '6' : 'null') : '6'}`).join(',');
  return `{"scores":{${scores}},"overall":60,"summary":"two or three plain sentences","issues":[{"id":"short-kebab-id","severity":"major","where":"menu 01:23","what":"what is wrong, specifically","fix":"what would fix it"}]}`;
}

/** Rubric items as a numbered list for prompts and the critic README. */
export function rubricList(canHear: boolean): string {
  return BLIND_KEYS.map((k) => `- ${k}: ${BLIND_RUBRIC[k]}${k === 'audio' && !canHear ? ' (you cannot hear: answer null)' : ''}`).join('\n');
}

/** The instruction block shared by both critics (prompt text for Gemini, README text for Claude). */
export function blindInstructions(canHear: boolean): string {
  return `${BLIND_FRAMING}

The store page says: ${STORE_PAGE}

Score what you see${canHear ? ' and hear' : ''} on each item, integers from ${SCORE_MIN} (bad) to ${SCORE_MAX} (excellent):
${rubricList(canHear)}

Also give "overall", an integer from 0 to 100, and an "issues" array. Each issue is an object with:
- id: a short kebab-case id that names the problem (reuse the same id for the same problem)
- severity: "blocker" (would make you refund or quit), "major" (clearly hurts the game) or "minor"
- where: the tour name plus mm:ss in that footage (for example "sandbox 02:10"), or the still's file name
- what: what is wrong, specifically and briefly
- fix: what would fix it, in one sentence

Be strict and honest, like a reviewer who has paid for the game. Do not praise to be kind. List every problem you notice, most severe first. Do not use em dashes or en dashes.

Answer with strict JSON only, no prose and no code fences, in exactly this shape:
${answerShape(canHear)}`;
}
