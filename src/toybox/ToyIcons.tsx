// Ink drawings of the toy box objects, in the tray's style (src/ui/kit/icons.tsx): single-weight
// pen, light hatching, paper fills.
import type { JSX } from 'preact';
import type { ToyId } from './toys.ts';

const S = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
const GLASS = 'rgba(214, 228, 232, 0.55)';

function Hatch(p: { id: string; angle?: number }) {
  return (
    <pattern id={p.id} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform={`rotate(${p.angle ?? 40})`}>
      <line x1="0" y1="0" x2="0" y2="4" stroke="currentColor" stroke-width="0.7" opacity="0.45" />
    </pattern>
  );
}

function Laser() {
  return (
    <g>
      <defs><Hatch id="h-tz-la" /></defs>
      {/* pen-style pointer body with a clip and a button */}
      <path {...S} fill="#3a3f48" d="M14 36 L78 26 C82 25.5 84 30 80 31.5 L16 42 C11 43 10 37 14 36 Z" />
      <path {...S} stroke="#efe8d4" stroke-width={1} opacity={0.55} d="M22 36 L70 28.5" />
      <path {...S} fill="#c9c7c0" d="M80 26 L90 24.5 L91 29.5 L81 31.5 Z" />
      <path {...S} fill="#d8d6cf" d="M30 36 L33 31 L37 30.4 L36 35.2 Z" />
      {/* the beam and the dot on the agar, blue filter */}
      <path {...S} stroke="#3f6bff" stroke-width={1.2} stroke-dasharray="3 3" d="M91 27 L118 40" />
      <ellipse cx="121" cy="42" rx="9" ry="4" fill="#3f6bff" opacity="0.25" stroke="none" />
      <circle cx="121" cy="42" r="2.6" fill="#3f6bff" stroke="none" />
      <path {...S} stroke-width={0.9} opacity={0.5} d="M104 50 L136 50" />
    </g>
  );
}

function Coin() {
  return (
    <g>
      <defs><Hatch id="h-tz-co" /></defs>
      {/* the toxic halo in the agar */}
      <ellipse cx="70" cy="40" rx="42" ry="15" fill="rgba(63, 167, 160, 0.16)" stroke="currentColor" stroke-width="0.8" stroke-dasharray="2 3" opacity="0.8" />
      {/* coin edge and face */}
      <path {...S} fill="#a35a33" d="M44 38 L44 42 C44 50 96 50 96 42 L96 38" />
      <ellipse {...S} cx="70" cy="38" rx="26" ry="9" fill="#cf855a" />
      <ellipse {...S} stroke-width={0.9} cx="70" cy="38" rx="21" ry="7" />
      <path {...S} fill="url(#h-tz-co)" stroke="none" d="M44 40 C44 48 96 48 96 40 L96 42 C96 50 44 50 44 42 Z" />
      <path {...S} stroke-width={0.9} d="M64 35 C66 32 72 32 73 35 C74 38 71 41 67 40" />
    </g>
  );
}

function Beads() {
  const b: [number, number, number][] = [[38, 40, 8], [58, 34, 7], [74, 42, 8], [92, 36, 6.5], [106, 44, 7.5], [52, 48, 6]];
  return (
    <g>
      {b.map(([x, y, r]) => (
        <g>
          <ellipse cx={x} cy={y + r * 0.9} rx={r * 1.05} ry={r * 0.32} fill="rgba(31, 42, 68, 0.22)" stroke="none" />
          <circle {...S} cx={x} cy={y} r={r} fill={GLASS} />
          <path {...S} stroke-width={1} opacity={0.75} d={`M${x - r * 0.55} ${y - r * 0.2} C${x - r * 0.45} ${y - r * 0.6} ${x - r * 0.1} ${y - r * 0.7} ${x + r * 0.15} ${y - r * 0.65}`} />
        </g>
      ))}
    </g>
  );
}

function Sugar() {
  return (
    <g>
      <defs><Hatch id="h-tz-su" angle={-35} /></defs>
      {/* the sweet gradient spreading through the agar */}
      {[34, 26, 18].map((r, i) => <ellipse cx="70" cy="46" rx={r * 1.5} ry={r * 0.45} fill="none" stroke="currentColor" stroke-width="0.7" stroke-dasharray="1.5 3" opacity={0.35 + i * 0.15} />)}
      <path {...S} fill="#f6f3ea" d="M54 26 L74 20 L90 25 L70 31 Z" />
      <path {...S} fill="#ebe7dc" d="M54 26 L70 31 L70 50 L54 44 Z" />
      <path {...S} fill="url(#h-tz-su)" d="M70 31 L90 25 L90 43 L70 50 Z" />
      {[[60, 34], [64, 40], [58, 41], [78, 34], [84, 38]].map(([x, y]) => <circle cx={x} cy={y} r="0.9" fill="currentColor" stroke="none" opacity="0.5" />)}
    </g>
  );
}

function Ice() {
  return (
    <g>
      <defs><Hatch id="h-tz-ic" angle={-35} /></defs>
      {/* meltwater on the agar */}
      <path {...S} fill="rgba(140, 180, 200, 0.28)" stroke-width={1} d="M32 48 C40 41 58 44 70 43 C86 42 104 41 110 47 C114 52 92 54 70 54 C46 54 26 54 32 48 Z" />
      <path {...S} fill={GLASS} d="M52 24 L72 18 L88 23 L68 29 Z" />
      <path {...S} fill={GLASS} d="M52 24 L68 29 L68 48 L52 42 Z" />
      <path {...S} fill="url(#h-tz-ic)" d="M68 29 L88 23 L88 41 L68 48 Z" />
      <path {...S} stroke-width={0.9} opacity={0.7} d="M56 28 L58 38 M73 33 L80 30" />
      <path {...S} stroke-width={0.9} d="M96 30 L100 26 M100 34 L106 33" opacity={0.6} />
    </g>
  );
}

function Bricks() {
  const brick = (x: number, y: number, fill: string) => (
    <g>
      <path {...S} fill={fill} d={`M${x} ${y} L${x + 44} ${y - 8} L${x + 56} ${y - 4} L${x + 12} ${y + 4} Z`} />
      <path {...S} fill={fill} d={`M${x} ${y} L${x + 12} ${y + 4} L${x + 12} ${y + 15} L${x} ${y + 11} Z`} />
      <path {...S} fill="url(#h-tz-br)" d={`M${x + 12} ${y + 4} L${x + 56} ${y - 4} L${x + 56} ${y + 7} L${x + 12} ${y + 15} Z`} />
      {[0, 1, 2, 3].map((i) => <ellipse {...S} stroke-width={1.1} cx={x + 11 + i * 11} cy={y - 2 - i * 2} rx="3.4" ry="1.6" fill={fill} />)}
    </g>
  );
  return (
    <g>
      <defs><Hatch id="h-tz-br" /></defs>
      {brick(22, 40, '#d64b45')}
      {brick(66, 36, '#f2c94c')}
    </g>
  );
}

function Pickup() {
  return (
    <g>
      {/* an open hand lifting a coin */}
      <path {...S} fill="#efe6d2" d="M40 50 C34 40 36 28 44 22 L60 14 C64 12 67 17 63 20 L56 25 L74 15 C78 13 81 18 77 21 L64 30 L84 20 C88 18 91 23 87 26 L70 36 L86 30 C90 29 92 34 88 36 L66 48 C58 54 46 56 40 50 Z" />
      <path {...S} stroke-width={1} opacity={0.6} d="M48 36 C52 34 56 36 58 40" />
      <ellipse {...S} cx="104" cy="44" rx="13" ry="4.5" fill="#cf855a" />
      <path {...S} stroke-dasharray="2 3" stroke-width={1} d="M100 34 L94 26 M108 34 L112 26" />
    </g>
  );
}

const DRAW: Record<ToyId, () => JSX.Element> = { laser: Laser, coin: Coin, beads: Beads, sugar: Sugar, ice: Ice, bricks: Bricks, pickup: Pickup };

export function ToyDrawing(p: { toy: ToyId }) {
  const D = DRAW[p.toy];
  return <svg class="bl-toy-art" viewBox="0 0 140 64" aria-hidden="true" style={{ color: '#1f2a44' }}><rect width="140" height="64" fill="none" /><D /></svg>;
}

/** Tilt dial: the dish in side view, tipped toward the low side, water pooled there. */
export function TiltDrawing(p: { dir: 'left' | 'right' | 'up' | 'down'; strength: number }) {
  const sign = p.dir === 'left' || p.dir === 'up' ? -1 : 1;
  const ang = sign * p.strength * 6;
  return (
    <svg class="bl-toy-tilt-art" viewBox="0 0 80 32" aria-hidden="true" style={{ color: '#1f2a44' }}>
      <g transform={`rotate(${ang} 40 20)`}>
        <path {...S} fill={GLASS} d="M8 14 L8 22 C8 25 72 25 72 22 L72 14" />
        <path {...S} fill="#c9d6c0" d="M10 18 L70 18 L70 21 C70 23 10 23 10 21 Z" />
        {p.strength > 0 && <path stroke="none" fill="rgba(63, 120, 160, 0.45)" d={sign > 0 ? 'M50 17.5 L70 15 L70 21 C64 22 54 22 50 21 Z' : 'M30 17.5 L10 15 L10 21 C16 22 26 22 30 21 Z'} />}
      </g>
      <path {...S} stroke-width={1} d="M4 29 L76 29" opacity={0.6} />
      <path {...S} fill="currentColor" d="M37 29 L40 25 L43 29 Z" />
    </svg>
  );
}
