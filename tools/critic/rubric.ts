// The visual critic rubric, STUDIO_PIPELINE section 6.3. Eight items, scored 1 to 5.
export const RUBRIC_KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
export type RubricKey = (typeof RUBRIC_KEYS)[number];

export const RUBRIC: Readonly<Record<RubricKey, string>> = {
  a: 'reads clearly at a glance',
  b: 'consistent with ART_BIBLE',
  c: 'no placeholder or debug art visible',
  d: 'lighting has a clear key light and depth',
  e: 'no aliasing, banding or shimmering',
  f: 'UI text legible and aligned',
  g: 'nothing overlapping or clipped',
  h: 'would this look good as a screenshot on a store page?',
};

/** Scores at or below this go to qa/VISUAL_ISSUES.md. */
export const FLAG_THRESHOLD = 3;

export const CRITIC_SYSTEM = `You are a strict visual QA critic for a polished, scientifically faithful slime mold lab game. You judge one screenshot at a time. Be specific and honest. Do not praise to be kind.`;

/** The user prompt that goes with the screenshot. The screenshot name is context only. */
export function buildRubricPrompt(shotName: string): string {
  const items = RUBRIC_KEYS.map((k) => `(${k}) ${RUBRIC[k]}`).join('\n');
  return `Screenshot file: ${shotName}

Score this screenshot from 1 (bad) to 5 (excellent) on each rubric item:
${items}

Answer with strict JSON only, no prose and no code fences, in exactly this shape:
{"scores":{"a":1,"b":1,"c":1,"d":1,"e":1,"f":1,"g":1,"h":1},"issues":["short, specific problem with where it is"]}

Scores are integers from 1 to 5. List an issue for every score of 3 or less. Use an empty issues array only if every score is 4 or 5. Do not use em dashes or en dashes.`;
}

/** Rough prompt size in tokens, for the cost estimate. */
export function promptTokens(shotName: string): number {
  return Math.ceil((CRITIC_SYSTEM.length + buildRubricPrompt(shotName).length) / 4);
}
