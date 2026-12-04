// The notebook map shared by the pen page and the results plate: the dish circle, the ground the mold
// avoids as a pencil hatch (Tokyo's sea and lakes; a Map Lab region's lit cells), a region's outline crisp
// and its coasts faint, and the towns. Drawn from a BeatMap (context.ts), so Tokyo and any Map Lab region
// share one renderer.
import type { ComponentChildren } from 'preact';
import type { Graph } from '../../analysis/graph.ts';
import { VIEWBOX, graphPathD, type BeatMap } from './context.ts';
import type { Edge } from './score.ts';

export { VIEWBOX };

/** Label anchor and text-anchor for town i at (x, y) in SVG units. */
export function labelAt(bm: BeatMap, i: number, x: number, y: number, gap = 11): { x: number; y: number; anchor: 'start' | 'end' | 'middle' } {
  const p = bm.labels[i] ?? 'r';
  if (p === 'l') return { x: x - gap, y: y + 4, anchor: 'end' };
  if (p === 'a') return { x, y: y - gap - 2, anchor: 'middle' };
  if (p === 'b') return { x, y: y + gap + 10, anchor: 'middle' };
  return { x: x + gap, y: y + 4, anchor: 'start' };
}

/** Paper, hatch defs, dish rim, the avoided ground and the region's geography: the base every map draws on. */
export function MapBase(p: { id: string; bm: BeatMap; children?: ComponentChildren }) {
  const { dish } = p.bm;
  return (
    <>
      <defs>
        <clipPath id={`${p.id}-dish`}><circle cx={dish.cx} cy={dish.cy} r={dish.r} /></clipPath>
        <pattern id={`${p.id}-hatch`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <line x1="0" y1="0" x2="0" y2="7" class="bl-bm-hatch" />
        </pattern>
      </defs>
      <g clip-path={`url(#${p.id}-dish)`}>
        <path d={p.bm.water} class="bl-bm-water" fill={`url(#${p.id}-hatch)`} />
        {p.bm.shores && <path d={p.bm.shores} class="bl-bm-shore" />}
        {p.bm.outline && <path d={p.bm.outline} class="bl-bm-outline" />}
      </g>
      <circle cx={dish.cx} cy={dish.cy} r={dish.r} class="bl-bm-rim" />
      {p.children}
    </>
  );
}

/** A finished network for the results plate: the player's straight track or the mold's tube paths. */
export function MapFigure(p: { id: string; bm: BeatMap; edges?: readonly Edge[]; graph?: Graph; kind: 'you' | 'mold'; title: string; caption: string }) {
  const tp = p.bm.tp;
  const lines: string[] = [];
  if (p.edges) for (const [a, b] of p.edges) lines.push(`M${tp[a]![0]} ${tp[a]![1]}L${tp[b]![0]} ${tp[b]![1]}`);
  if (p.graph) lines.push(graphPathD(p.bm, p.graph));
  return (
    <figure class={`bl-bm-fig is-${p.kind}`}>
      <svg viewBox={VIEWBOX} class="bl-bm-figsvg" role="img" aria-label={p.title}>
        <MapBase id={p.id} bm={p.bm}>
          <path d={lines.join('')} class={`bl-bm-net is-${p.kind}`} />
          {tp.map(([x, y], i) => <circle cx={x} cy={y} r={i === p.bm.hub ? 9 : 5.5} class="bl-bm-fig-town" />)}
        </MapBase>
      </svg>
      <figcaption><span class="bl-bm-figtitle">{p.title}</span><span class="bl-bm-figcap">{p.caption}</span></figcaption>
    </figure>
  );
}
