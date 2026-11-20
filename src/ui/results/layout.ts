// Label layout and the bounding-box overlap check for the results plates (PLAN M4 task 5). Pure, no
// DOM: text boxes come from an estimated advance width per font, so the same layout runs in the
// unit tests, in the game and later in a poster rasterizer.
//
// layoutLabels() places each label at the first candidate position (around its anchor) whose box
// stays inside the frame and clear of every obstacle and every label placed before it. If no
// candidate is clear it nudges the label outward in small steps; as a last resort it keeps the
// least-overlapping spot and reports it. findOverlaps() lists every pair of boxes that intersect,
// and assertNoOverlaps() throws on any, so a plate that would print overlapping text fails loudly.

export interface Box { id: string; x: number; y: number; w: number; h: number }

/** Average advance per character as a fraction of the font size (Literata and IBM Plex Mono). */
const ADVANCE = { mono: 0.6, serif: 0.53, serifBold: 0.58 } as const;
export type FontKind = keyof typeof ADVANCE;

/** Estimated text box (width, height) for one line. Slightly generous so real glyphs fit inside. */
export function textSize(text: string, size: number, font: FontKind = 'mono'): { w: number; h: number } {
  return { w: Math.ceil(text.length * size * ADVANCE[font] + size * 0.2), h: Math.ceil(size * 1.25) };
}

/** Greedy word wrap to a width, using the same estimate. */
export function wrapText(text: string, size: number, maxW: number, font: FontKind = 'serif'): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textSize(next, size, font).w > maxW) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

export const intersects = (a: Box, b: Box, pad = 0): boolean =>
  a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

const area = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Every intersecting pair (ids), with an optional clearance pad. */
export function findOverlaps(boxes: readonly Box[], pad = 0): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (intersects(boxes[i]!, boxes[j]!, pad)) out.push([boxes[i]!.id, boxes[j]!.id]);
  return out;
}

export function assertNoOverlaps(boxes: readonly Box[], pad = 0): void {
  const o = findOverlaps(boxes, pad);
  if (o.length) throw new Error(`results plate: ${o.length} overlapping text boxes: ${o.slice(0, 6).map(([a, b]) => `${a} / ${b}`).join(', ')}`);
}

export interface LabelSpec {
  id: string;
  /** Anchor point (the marker the label names). */
  ax: number;
  ay: number;
  w: number;
  h: number;
  /** Candidate offsets of the box's top-left from the anchor, tried in order. Default: above, below, right, left. */
  candidates?: readonly [number, number][];
}

export interface Placed extends Box { /** True when no clear spot existed (the box may overlap). */ forced: boolean }

export function defaultCandidates(w: number, h: number, gap = 6): [number, number][] {
  return [[-w / 2, -h - gap], [-w / 2, gap], [gap, -h / 2], [-w - gap, -h / 2], [gap, -h - gap], [-w - gap, -h - gap], [gap, gap], [-w - gap, gap]];
}

/**
 * Places labels one by one (input order is priority order). `frame` keeps them inside; `obstacles`
 * are fixed boxes (other text, figure frames they must not cross).
 */
export function layoutLabels(labels: readonly LabelSpec[], obstacles: readonly Box[], frame: Box): Placed[] {
  const placed: Placed[] = [];
  const inside = (b: Box) => b.x >= frame.x && b.y >= frame.y && b.x + b.w <= frame.x + frame.w && b.y + b.h <= frame.y + frame.h;
  for (const l of labels) {
    const cands = l.candidates ?? defaultCandidates(l.w, l.h);
    const others = [...obstacles, ...placed];
    let best: Placed | null = null; let bestCost = Infinity;
    const tryAt = (dx: number, dy: number): boolean => {
      const b: Placed = { id: l.id, x: l.ax + dx, y: l.ay + dy, w: l.w, h: l.h, forced: false };
      const out = inside(b) ? 0 : 1e6;
      const cost = out + others.reduce((s, o) => s + area(b, o), 0);
      if (cost === 0) { placed.push(b); return true; }
      if (cost < bestCost) { bestCost = cost; best = b; }
      return false;
    };
    let done = cands.some(([dx, dy]) => tryAt(dx, dy));
    // Nudge outward along each candidate direction.
    for (let k = 1; !done && k <= 8; k++) {
      done = cands.some(([dx, dy]) => {
        const nx = dx + Math.sign(dx + l.w / 2 || 1) * k * l.h * 0.6;
        const ny = dy + Math.sign(dy + l.h / 2 || -1) * k * l.h * 0.6;
        return tryAt(nx, ny);
      });
    }
    if (!done && best) placed.push({ ...(best as Placed), forced: true });
  }
  return placed;
}
