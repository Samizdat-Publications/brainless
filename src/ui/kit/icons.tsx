// Ink drawings of the tray objects (single-weight pen, light hatching, paper fills). These stand in
// for small realistic renders of the Blender props (DESIGN 10, PLAN M4 task 3) until those exist.
import type { JSX } from 'preact';
import type { ToolId } from '../../app/state.ts';

const S = { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
const GLASS = 'rgba(214, 228, 232, 0.55)';

function Hatch(p: { id: string }) {
  return (
    <pattern id={p.id} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(40)">
      <line x1="0" y1="0" x2="0" y2="4" stroke="currentColor" stroke-width="0.7" opacity="0.45" />
    </pattern>
  );
}

function Tweezers() {
  return (
    <g>
      <defs><Hatch id="h-tw" /></defs>
      {/* two tapered arms joined at the back */}
      <path {...S} fill="#d8d6cf" d="M10 30 C30 28 70 24 112 17 L113 20 C72 28 32 32 10 34 Z" />
      <path {...S} fill="#c9c7c0" d="M10 34 C32 36 72 40 113 44 L112 47 C70 42 30 38 10 38 Z" />
      <path {...S} d="M10 30 Q4 34 10 38" />
      <path {...S} fill="url(#h-tw)" stroke="none" d="M40 27.5 L70 24.5 L71 27 L41 30 Z" />
      <path {...S} fill="url(#h-tw)" stroke="none" d="M41 38 L71 41 L70 43.5 L40 40.5 Z" />
      {/* the oat flake held at the tips */}
      <path {...S} fill="#d8c9a3" d="M111 25 C120 19 133 23 134 31 C135 40 124 45 115 42 C108 39 106 30 111 25 Z" />
      <path {...S} stroke-width={0.9} opacity={0.6} d="M114 29 C120 27 127 28 130 32 M113 35 C119 37 125 38 129 36" />
    </g>
  );
}

function Pipette() {
  return (
    <g>
      <defs><Hatch id="h-pp" /></defs>
      {/* rubber bulb */}
      <path {...S} fill="#3a3f48" d="M8 32 C8 22 26 21 30 26 L30 38 C26 43 8 42 8 32 Z" />
      <path {...S} stroke="#efe8d4" stroke-width={1} opacity={0.6} d="M13 27 C16 25 21 25 24 26" />
      <path {...S} fill="#3a3f48" d="M30 27 L36 28 L36 36 L30 37 Z" />
      {/* glass barrel and tapering tip */}
      <path {...S} fill={GLASS} d="M36 28 L104 29.5 L128 31.5 L132 32 L128 32.5 L104 34.5 L36 36 Z" />
      <path {...S} fill="rgba(160, 196, 214, 0.55)" stroke="none" d="M70 30.7 L104 31.3 L126 32 L104 32.7 L70 33.3 Z" />
      <path {...S} stroke-width={0.8} opacity={0.55} d="M44 30 L96 31" />
      {[52, 64, 76, 88].map((x) => <path {...S} stroke-width={0.8} d={`M${x} 34.6 L${x} 32.8`} />)}
      {/* a drop forming */}
      <path {...S} fill="rgba(160, 196, 214, 0.7)" d="M134 36 C131 40 132 44 135 44 C138 44 138 40 134 36 Z" />
    </g>
  );
}

function Projector() {
  return (
    <g>
      <defs><Hatch id="h-pj" /></defs>
      {/* light cone */}
      <path fill="rgba(255, 216, 160, 0.35)" stroke="none" d="M92 26 L136 12 L136 52 L92 38 Z" />
      <path {...S} stroke-width={0.9} stroke-dasharray="2 3" opacity={0.7} d="M92 26 L136 12 M92 38 L136 52" />
      {/* body */}
      <path {...S} fill="#d9d4c4" d="M14 20 L74 20 L80 26 L80 46 L14 46 Z" />
      <path {...S} fill="url(#h-pj)" d="M14 40 L80 40 L80 46 L14 46 Z" />
      <path {...S} d="M20 26 L48 26 M20 31 L48 31 M20 36 L48 36" opacity={0.65} />
      <path {...S} fill="#3a3f48" d="M56 25 L68 25 L68 35 L56 35 Z" />
      {/* lens barrel */}
      <path {...S} fill="#3a3f48" d="M80 27 L92 25 L92 39 L80 37 Z" />
      <ellipse {...S} fill="#c8d6dc" cx="92" cy="32" rx="2.4" ry="7" />
      <path {...S} d="M20 46 L20 51 M74 46 L74 51" />
    </g>
  );
}

function Salt() {
  return (
    <g>
      <defs><Hatch id="h-sl" /></defs>
      {/* shaker lying at an angle, cap with holes */}
      <g transform="rotate(-12 60 34)">
        <path {...S} fill={GLASS} d="M24 18 L84 18 L84 50 L24 50 Z" />
        <path {...S} fill="#f4f1e8" stroke="none" d="M26 32 L82 32 L82 48 L26 48 Z" />
        <path {...S} fill="url(#h-sl)" stroke="none" d="M26 32 L82 32 L82 48 L26 48 Z" opacity={0.35} />
        <path {...S} fill="#c6c3bb" d="M84 16 L100 18 L100 50 L84 52 Z" />
        {[24, 31, 38, 45].map((y) => <circle {...S} fill="#3a3f48" stroke="none" cx="94" cy={y} r="1.3" />)}
      </g>
      {/* spilled crystals */}
      {[[112, 44, 4], [121, 38, 3], [128, 48, 3.5], [117, 52, 2.5], [132, 40, 2]].map(([x, y, r]) => (
        <path {...S} stroke-width={1.1} fill="#fbfaf5" d={`M${x! - r!} ${y} L${x} ${y! - r!} L${x! + r!} ${y} L${x} ${y! + r!} Z`} />
      ))}
    </g>
  );
}

function Scalpel() {
  return (
    <g>
      <defs><Hatch id="h-sc" /></defs>
      {/* handle */}
      <path {...S} fill="#c9c7c0" d="M8 34 L74 30 L78 32 L78 36 L74 38 L8 38 Q4 36 8 34 Z" />
      {[18, 24, 30, 36, 42].map((x) => <path {...S} stroke-width={0.8} d={`M${x} 34.2 L${x} 37.6`} opacity={0.6} />)}
      <path {...S} fill="url(#h-sc)" stroke="none" d="M48 32 L74 30.5 L74 37.5 L48 37.5 Z" />
      {/* blade */}
      <path {...S} fill="#e9ebee" d="M78 32 L102 31 C116 30 128 26 134 22 C130 32 118 38 100 38 L78 36 Z" />
      <path {...S} stroke-width={0.8} opacity={0.6} d="M84 34 L110 33.5" />
    </g>
  );
}

const DRAW: Record<ToolId, () => JSX.Element> = { tweezers: Tweezers, pipette: Pipette, projector: Projector, salt: Salt, scalpel: Scalpel };

export function ToolDrawing(p: { tool: ToolId }) {
  const D = DRAW[p.tool];
  return <svg class="bl-tool-art" viewBox="0 0 140 64" aria-hidden="true" style={{ color: '#1f2a44' }}><rect width="140" height="64" fill="none" /><D /></svg>;
}

