// The Tokyo notebook map shared by the pen page and the results plate: the dish circle, the sea and
// lakes as a pencil hatch (the light mask's polygons), and the 36 towns. SVG units are dish units
// times 1000, so the map lines up with the dish (north up, Tokyo Bay below the hub).
import type { ComponentChildren } from 'preact';
import type { Graph } from '../../analysis/graph.ts';
import { TOKYO } from '../../data/tokyo.ts';
import type { Edge } from './score.ts';

export const S = 1000;
/** Frame around the towns (dish units): x 0.23 to 0.80, y 0.19 to 0.81 plus room for labels. */
export const VIEW = { x: 175, y: 150, w: 690, h: 700 } as const;
export const VIEWBOX = `${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`;
export const DISH = { cx: 500, cy: 500, r: 470 } as const;
export const HUB = TOKYO.nodes.findIndex((n) => n.id === TOKYO.hub);

/** Short town names for the map ("Sawara (Katori)" becomes "Sawara"). */
export const TOWN_NAMES = TOKYO.nodes.map((n) => n.name.replace(/\s*\(.*\)\s*$/, ''));
/** Town positions in SVG units. */
export const TP = TOKYO.nodes.map((n) => [n.x * S, n.y * S] as const);

/** Label placement chosen by hand so names clear their neighbours and the frame (default right). */
const PLACE: Record<string, 'l' | 'a' | 'b'> = {
  hitachi: 'l', maebashi: 'a', takasaki: 'b', kiryu: 'a', kumagaya: 'l', ageo: 'l', hachioji: 'l', sagamihara: 'l',
  yokohama: 'l', hiratsuka: 'l', fujisawa: 'a', kamakura: 'b', odawara: 'l', ito: 'l', kisarazu: 'l', ichihara: 'l',
  tateyama: 'l', asahi: 'l', choshi: 'a',
};
/** Label anchor and text-anchor for town i at (x, y) in SVG units. */
export function labelAt(i: number, x: number, y: number, gap = 11): { x: number; y: number; anchor: 'start' | 'end' | 'middle' } {
  const p = PLACE[TOKYO.nodes[i]!.id];
  if (p === 'l') return { x: x - gap, y: y + 4, anchor: 'end' };
  if (p === 'a') return { x, y: y - gap - 2, anchor: 'middle' };
  if (p === 'b') return { x, y: y + gap + 10, anchor: 'middle' };
  return { x: x + gap, y: y + 4, anchor: 'start' };
}

const WATER = TOKYO.mask.polygons.map((poly) => `M${poly.map(([x, y]) => `${(x * S).toFixed(1)} ${(y * S).toFixed(1)}`).join('L')}Z`).join('');

/** Paper, hatch defs, dish rim and water: the base every map draws on. */
export function MapBase(p: { id: string; children?: ComponentChildren }) {
  return (
    <>
      <defs>
        <clipPath id={`${p.id}-dish`}><circle cx={DISH.cx} cy={DISH.cy} r={DISH.r} /></clipPath>
        <pattern id={`${p.id}-hatch`} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <line x1="0" y1="0" x2="0" y2="7" class="bl-bm-hatch" />
        </pattern>
      </defs>
      <g clip-path={`url(#${p.id}-dish)`}>
        <path d={WATER} class="bl-bm-water" fill={`url(#${p.id}-hatch)`} />
      </g>
      <circle cx={DISH.cx} cy={DISH.cy} r={DISH.r} class="bl-bm-rim" />
      {p.children}
    </>
  );
}

/** A finished network for the results plate: the player's straight track or the mold's tube paths. */
export function MapFigure(p: { id: string; edges?: readonly Edge[]; graph?: Graph; kind: 'you' | 'mold'; title: string; caption: string }) {
  const lines: string[] = [];
  if (p.edges) for (const [a, b] of p.edges) lines.push(`M${TP[a]![0]} ${TP[a]![1]}L${TP[b]![0]} ${TP[b]![1]}`);
  if (p.graph) {
    for (const e of p.graph.edges) {
      const pts = e.path && e.path.length >= 2 ? e.path : [[p.graph.nodes[e.a]!.x, p.graph.nodes[e.a]!.y], [p.graph.nodes[e.b]!.x, p.graph.nodes[e.b]!.y]];
      lines.push(`M${pts.map(([x, y]) => `${(x! * S).toFixed(1)} ${(y! * S).toFixed(1)}`).join('L')}`);
    }
  }
  return (
    <figure class={`bl-bm-fig is-${p.kind}`}>
      <svg viewBox={VIEWBOX} class="bl-bm-figsvg" role="img" aria-label={p.title}>
        <MapBase id={p.id}>
          <path d={lines.join('')} class={`bl-bm-net is-${p.kind}`} />
          {TP.map(([x, y], i) => <circle cx={x} cy={y} r={i === HUB ? 9 : 5.5} class="bl-bm-fig-town" />)}
        </MapBase>
      </svg>
      <figcaption><span class="bl-bm-figtitle">{p.title}</span><span class="bl-bm-figcap">{p.caption}</span></figcaption>
    </figure>
  );
}
