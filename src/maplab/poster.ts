// Map Lab poster export (M6 task 5): a print-quality scientific plate of one region's network.
// DESIGN: "a high-res (4K or larger) PNG of the network on a clean background with the region name,
// network score and date, in a scientific-plate layout." TECH: "Posters render offscreen at 4K or
// larger with a print layout template."
//
// This module is the template: planPoster() lays out every element in poster pixels and runs the
// bounding-box overlap check from the results plate (src/ui/results/layout.ts); posterSvg() turns
// the plan into a standalone SVG string (ink on notebook paper, single weight, no drop shadows, as
// ART_BIBLE section 8 and the SF8 plate). Rasterizing the SVG to PNG needs a browser canvas (or an
// OffscreenCanvas in the game), so that step lives with the Map Lab UI, not here.
//
// Default size 4096 x 5120 (portrait 4:5, prints at 13.6 x 17 in at 300 dpi); 'landscape' gives
// 5120 x 4096. Fonts are referenced by family name (Literata, IBM Plex Mono, both self-hosted in
// the game); the rasterizer must wait for document.fonts before drawing.

import type { Graph } from '../analysis/graph';
import { assertNoOverlaps, findOverlaps, textSize, wrapText, type Box, type FontKind } from '../ui/results/layout';

export type Vec2 = [number, number];

export const POSTER_COLORS = {
  paper: '#F3EEDF',
  ink: '#1F2A44',
  thin: '#F6E27A',
  thick: '#E8A317',
  oat: '#C9B48A',
  accent: '#3FA7A0',
  water: '#9FB6D8',
} as const;

export interface PosterData {
  /** Region name, the poster title ("Ohio"). */
  region: string;
  /** Optional subtitle ("Physarum polycephalum, 26 sim hours, 31 cities"). */
  subtitle?: string;
  /** The mold network in dish units; edge thickness 0..1 sets the stroke. */
  network: Graph;
  /** Cities as oats (dish units, radius in dish units). */
  oats: { x: number; y: number; r: number; name?: string }[];
  /** Real network overlay (dish units), drawn as a thin dashed ink line when given. */
  real?: Graph | null;
  /** Lit ground (water, outside the land) as polygons in dish units, drawn as a pale wash. */
  water?: Vec2[][];
  /** Scores shown in the stat row. */
  scores: { label: string; value: string }[];
  /** UTC date key or any date string printed on the plate. */
  date: string;
  /** Ground km per dish unit, for the scale bar. */
  kmPerUnit: number;
  /** Source and citation lines (data licences, the paper). */
  credits: string[];
  /** Plate number in the corner ("Plate 12"), optional. */
  plate?: number;
}

export interface PosterOptions {
  orientation: 'portrait' | 'landscape';
  /** Long side in px (default 5120). */
  longSide: number;
  /** Show city names next to the biggest oats (default 8 labels). */
  cityLabels: number;
}

export interface PosterText { id: string; text: string; x: number; y: number; size: number; font: FontKind; anchor: 'start' | 'middle' | 'end'; color: string }

export interface PosterPlan {
  width: number;
  height: number;
  /** Map frame in px (square). */
  map: { x: number; y: number; size: number };
  texts: PosterText[];
  scaleBar: { x: number; y: number; w: number; km: number };
  boxes: Box[];
}

const FAMILY: Record<FontKind, string> = { mono: "'IBM Plex Mono', monospace", serif: "'Literata', serif", serifBold: "'Literata', serif" };

/** A round number of km near the target (1, 2, 5 x 10^n). */
export function niceKm(target: number): number {
  if (!(target > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(target));
  const m = target / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}

function boxFor(t: PosterText): Box {
  const s = textSize(t.text, t.size, t.font);
  const x = t.anchor === 'start' ? t.x : t.anchor === 'middle' ? t.x - s.w / 2 : t.x - s.w;
  return { id: t.id, x, y: t.y - t.size, w: s.w, h: s.h };
}

/** Lays out the poster and checks that no text overlaps. Throws on overlap. */
export function planPoster(d: PosterData, options: Partial<PosterOptions> = {}): PosterPlan {
  const o: PosterOptions = { orientation: 'portrait', longSide: 5120, cityLabels: 8, ...options };
  const long = Math.max(3840, Math.round(o.longSide));
  const short = Math.round((long * 4) / 5);
  const width = o.orientation === 'portrait' ? short : long;
  const height = o.orientation === 'portrait' ? long : short;
  const u = short / 100; // layout unit
  const margin = 6 * u;
  const texts: PosterText[] = [];
  const ink = POSTER_COLORS.ink;

  let mapX: number; let mapY: number; let mapSize: number; let textX: number; let textW: number; let y: number;
  if (o.orientation === 'portrait') {
    // Title block on top, map below, stats and credits at the foot.
    textX = margin; textW = width - 2 * margin; y = margin + 6 * u;
    const titleSize = Math.min(6 * u, (textW / Math.max(4, d.region.length)) / 0.58);
    texts.push({ id: 'title', text: d.region, x: textX, y, size: titleSize, font: 'serifBold', anchor: 'start', color: ink });
    y += 1.4 * titleSize;
    if (d.subtitle) {
      for (const [i, line] of wrapText(d.subtitle, 2 * u, textW, 'serif').slice(0, 2).entries()) {
        texts.push({ id: `subtitle${i}`, text: line, x: textX, y, size: 2 * u, font: 'serif', anchor: 'start', color: ink });
        y += 2.8 * u;
      }
    }
    mapSize = Math.min(textW, height - y - 26 * u);
    mapX = (width - mapSize) / 2; mapY = y + 2 * u;
    y = mapY + mapSize + 5 * u;
  } else {
    // Map on the left, text column on the right (at least 40% of the width).
    mapSize = Math.min(height - 2 * margin, width * 0.6 - margin);
    mapX = margin; mapY = (height - mapSize) / 2;
    textX = mapX + mapSize + 5 * u; textW = width - textX - margin; y = margin + 6 * u;
    // Title wraps to at most 3 lines at 4.5u; it shrinks only when one word is wider than the column.
    const longestWord = Math.max(4, ...d.region.split(/\s+/).map((w) => w.length));
    const titleSize = Math.min(4.5 * u, textW / longestWord / 0.58);
    for (const [i, line] of wrapText(d.region, titleSize, textW, 'serifBold').slice(0, 3).entries()) {
      texts.push({ id: `title${i}`, text: line, x: textX, y, size: titleSize, font: 'serifBold', anchor: 'start', color: ink });
      y += 1.25 * titleSize + 0.5 * u;
    }
    y += 0.5 * u;
    if (d.subtitle) {
      for (const [i, line] of wrapText(d.subtitle, 2 * u, textW, 'serif').slice(0, 4).entries()) {
        texts.push({ id: `subtitle${i}`, text: line, x: textX, y, size: 2 * u, font: 'serif', anchor: 'start', color: ink });
        y += 2.8 * u;
      }
    }
    y += 4 * u;
  }

  // Stat row (portrait) or stat column (landscape): label above value.
  const stats = d.scores.slice(0, 6);
  if (o.orientation === 'portrait') {
    const colW = textW / Math.max(1, stats.length);
    stats.forEach((s, i) => {
      const cx = textX + colW * i;
      const vSize = Math.min(4 * u, (colW * 0.9) / Math.max(3, s.value.length) / 0.6);
      const lSize = Math.min(1.6 * u, (colW * 0.9) / Math.max(3, s.label.length) / 0.6);
      texts.push({ id: `statL${i}`, text: s.label, x: cx, y, size: lSize, font: 'mono', anchor: 'start', color: ink });
      texts.push({ id: `statV${i}`, text: s.value, x: cx, y: y + 1.3 * lSize + vSize, size: vSize, font: 'mono', anchor: 'start', color: ink });
    });
    y += 11 * u;
  } else {
    // One column up to 3 stats, two columns beyond.
    const cols = stats.length > 3 ? 2 : 1;
    const colW = textW / cols;
    const rows = Math.ceil(stats.length / cols);
    let rowH = 0;
    stats.forEach((s, i) => {
      const cx = textX + colW * (i % cols);
      const ry = y + Math.floor(i / cols) * rowH;
      const vSize = Math.min(3.5 * u, (colW * 0.9) / Math.max(3, s.value.length) / 0.6);
      const lSize = Math.min(1.6 * u, (colW * 0.9) / Math.max(3, s.label.length) / 0.6);
      if (i === 0) rowH = 1.6 * u * 1.3 + 3.5 * u * 1.25 + 4.5 * u;
      texts.push({ id: `statL${i}`, text: s.label, x: cx, y: ry, size: lSize, font: 'mono', anchor: 'start', color: ink });
      texts.push({ id: `statV${i}`, text: s.value, x: cx, y: ry + 1.3 * lSize + vSize, size: vSize, font: 'mono', anchor: 'start', color: ink });
    });
    y += rows * rowH;
  }

  // Date and plate number.
  texts.push({ id: 'date', text: d.date, x: textX, y, size: 1.6 * u, font: 'mono', anchor: 'start', color: ink });
  if (d.plate !== undefined) texts.push({ id: 'plate', text: `Plate ${d.plate}`, x: textX + textW, y, size: 1.6 * u, font: 'mono', anchor: 'end', color: ink });
  y += 3 * u;

  // Credits, wrapped, small.
  const credSize = 1.15 * u;
  let ci = 0;
  for (const c of d.credits) {
    for (const line of wrapText(c, credSize, textW, 'serif')) {
      if (y > height - margin * 0.5) break;
      texts.push({ id: `credit${ci++}`, text: line, x: textX, y, size: credSize, font: 'serif', anchor: 'start', color: ink });
      y += 1.55 * credSize;
    }
  }

  // City labels for the biggest oats (by radius), placed right of the oat, skipped on any overlap.
  const toPx = (p: Vec2): Vec2 => [mapX + p[0] * mapSize, mapY + p[1] * mapSize];
  const placed: Box[] = texts.map(boxFor);
  const mapBox: Box = { id: 'map', x: mapX, y: mapY, w: mapSize, h: mapSize };
  const labelled = d.oats.map((oat, i) => ({ oat, i })).filter((e) => e.oat.name).sort((a, b) => b.oat.r - a.oat.r).slice(0, o.cityLabels);
  const oatBoxes: Box[] = d.oats.map((oat, i) => {
    const [px, py] = toPx([oat.x, oat.y]);
    const r = oat.r * mapSize;
    return { id: `oat${i}`, x: px - r, y: py - r, w: 2 * r, h: 2 * r };
  });
  for (const { oat, i } of labelled) {
    const [px, py] = toPx([oat.x, oat.y]);
    const size = 1.5 * u;
    for (const [dx, anchor] of [[oat.r * mapSize + 0.6 * u, 'start'], [-(oat.r * mapSize + 0.6 * u), 'end']] as const) {
      const t: PosterText = { id: `city${i}`, text: oat.name!, x: px + dx, y: py + size * 0.35, size, font: 'mono', anchor, color: ink };
      const b = boxFor(t);
      const inside = b.x >= mapX && b.x + b.w <= mapX + mapSize && b.y >= mapY && b.y + b.h <= mapY + mapSize;
      const clear = !placed.some((q) => findOverlaps([q, b], 0.2 * u).length) && !oatBoxes.some((q, k) => k !== i && findOverlaps([q, b]).length);
      if (inside && clear) { texts.push(t); placed.push(b); break; }
    }
  }

  // Scale bar under the map's lower-left corner, inside the map frame.
  const targetKm = (0.2 * d.kmPerUnit);
  const km = niceKm(targetKm);
  const barW = (km / d.kmPerUnit) * mapSize;
  const scaleBar = { x: mapX + 2 * u, y: mapY + mapSize - 3 * u, w: barW, km };
  texts.push({ id: 'scale', text: `${km} km`, x: scaleBar.x, y: scaleBar.y - 0.8 * u, size: 1.4 * u, font: 'mono', anchor: 'start', color: ink });

  const boxes = texts.map(boxFor);
  // Text must not overlap other text, and non-map text must stay out of the map frame.
  assertNoOverlaps(boxes, 0.1 * u);
  const intruders = boxes.filter((b) => !b.id.startsWith('city') && b.id !== 'scale' && findOverlaps([b, mapBox]).length);
  if (intruders.length) throw new Error(`poster: text over the map: ${intruders.map((b) => b.id).join(', ')}`);
  const outside = boxes.filter((b) => b.x < 0 || b.y < 0 || b.x + b.w > width || b.y + b.h > height);
  if (outside.length) throw new Error(`poster: text off the page: ${outside.map((b) => b.id).join(', ')}`);
  return { width, height, map: { x: mapX, y: mapY, size: mapSize }, texts, scaleBar, boxes };
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = (n: number): string => (Math.round(n * 10) / 10).toString();

function graphPath(g: Graph, toPx: (p: Vec2) => Vec2): { d: string; t: number }[] {
  return g.edges.map((e) => {
    const pts: Vec2[] = e.path && e.path.length >= 2 ? e.path : [[g.nodes[e.a]!.x, g.nodes[e.a]!.y], [g.nodes[e.b]!.x, g.nodes[e.b]!.y]];
    const d = pts.map((p, i) => { const [x, y] = toPx(p); return `${i ? 'L' : 'M'}${f(x)} ${f(y)}`; }).join('');
    return { d, t: Math.max(0, Math.min(1, e.thickness ?? 0.5)) };
  });
}

/** The poster as a standalone SVG string. */
export function posterSvg(d: PosterData, options: Partial<PosterOptions> = {}): string {
  const plan = planPoster(d, options);
  const { map } = plan;
  const C = POSTER_COLORS;
  const toPx = (p: Vec2): Vec2 => [map.x + p[0] * map.size, map.y + p[1] * map.size];
  const u = Math.min(plan.width, plan.height) / 100;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${plan.width}" height="${plan.height}" viewBox="0 0 ${plan.width} ${plan.height}">`);
  parts.push(`<rect width="100%" height="100%" fill="${C.paper}"/>`);
  parts.push(`<defs><clipPath id="dish"><circle cx="${f(map.x + 0.5 * map.size)}" cy="${f(map.y + 0.5 * map.size)}" r="${f(0.47 * map.size)}"/></clipPath></defs>`);
  parts.push(`<g clip-path="url(#dish)">`);
  for (const poly of d.water ?? []) {
    if (poly.length < 3) continue;
    const pts = poly.map((p) => toPx(p).map(f).join(',')).join(' ');
    parts.push(`<polygon points="${pts}" fill="${C.water}" fill-opacity="0.18" stroke="none"/>`);
  }
  if (d.real) {
    for (const p of graphPath(d.real, toPx)) parts.push(`<path d="${p.d}" fill="none" stroke="${C.ink}" stroke-width="${f(0.18 * u)}" stroke-dasharray="${f(0.8 * u)} ${f(0.5 * u)}" stroke-linecap="round" stroke-opacity="0.7"/>`);
  }
  // Mold: thin edges in lemon under thick in amber, width by thickness.
  const edges = graphPath(d.network, toPx).sort((a, b) => a.t - b.t);
  for (const p of edges) {
    const w = (0.15 + 0.85 * p.t) * 0.9 * u;
    const col = p.t > 0.45 ? C.thick : C.thin;
    parts.push(`<path d="${p.d}" fill="none" stroke="${col}" stroke-width="${f(w)}" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  for (const o of d.oats) {
    const [x, y] = toPx([o.x, o.y]);
    parts.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(o.r * map.size)}" fill="${C.oat}" stroke="${C.ink}" stroke-width="${f(0.12 * u)}"/>`);
  }
  parts.push(`</g>`);
  parts.push(`<circle cx="${f(map.x + 0.5 * map.size)}" cy="${f(map.y + 0.5 * map.size)}" r="${f(0.47 * map.size)}" fill="none" stroke="${C.ink}" stroke-width="${f(0.2 * u)}"/>`);
  const s = plan.scaleBar;
  parts.push(`<path d="M${f(s.x)} ${f(s.y)}h${f(s.w)}M${f(s.x)} ${f(s.y - 0.5 * u)}v${f(u)}M${f(s.x + s.w)} ${f(s.y - 0.5 * u)}v${f(u)}" stroke="${C.ink}" stroke-width="${f(0.2 * u)}" fill="none"/>`);
  for (const t of plan.texts) {
    const weight = t.font === 'serifBold' ? ' font-weight="700"' : '';
    parts.push(`<text x="${f(t.x)}" y="${f(t.y)}" font-family="${FAMILY[t.font]}" font-size="${f(t.size)}"${weight} text-anchor="${t.anchor}" fill="${t.color}">${esc(t.text)}</text>`);
  }
  parts.push('</svg>');
  return parts.join('\n');
}
