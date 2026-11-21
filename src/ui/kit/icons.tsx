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

/** Food tablets: a small glass dish of five color-coded tablets (TABLET_RATIOS colors, blue sugary to red protein-rich). */
function Tablets() {
  const cols = ['#2f6fd0', '#1f9e9a', '#6f5fd0', '#b04fae', '#d04a72'];
  return (
    <g>
      <defs><Hatch id="h-tb" /></defs>
      {/* shallow weighing dish */}
      <ellipse {...S} fill={GLASS} cx="70" cy="40" rx="56" ry="15" />
      <path {...S} d="M14 40 L16 46 C26 56 114 56 124 46 L126 40" />
      <path {...S} fill="url(#h-tb)" stroke="none" d="M16 46 C26 56 114 56 124 46 L124 43 C110 52 30 52 16 43 Z" />
      {cols.map((c, i) => {
        const x = 32 + i * 19; const y = 37 + (i % 2) * 5;
        return (
          <g>
            <ellipse {...S} fill={c} fill-opacity={0.85} cx={x} cy={y} rx="8" ry="4.6" />
            <path {...S} stroke="#f3eedf" stroke-width={0.9} opacity={0.7} d={`M${x - 4} ${y - 1.6} Q${x} ${y - 3} ${x + 4} ${y - 1.6}`} />
          </g>
        );
      })}
    </g>
  );
}

/** Bitter bridge: a raised hatched agar strip joining two agar wells. */
function Bridge() {
  return (
    <g>
      <defs>
        <pattern id="h-br" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)">
          <line x1="0" y1="0" x2="0" y2="4" stroke="currentColor" stroke-width="0.8" opacity="0.55" />
        </pattern>
        <Hatch id="h-br2" />
      </defs>
      {/* two agar wells */}
      <ellipse {...S} fill="#e6ebe6" cx="28" cy="34" rx="22" ry="11" />
      <path {...S} d="M6 34 L6 40 C10 49 46 49 50 40 L50 34" />
      <ellipse {...S} fill="#e6ebe6" cx="112" cy="34" rx="22" ry="11" />
      <path {...S} d="M90 34 L90 40 C94 49 130 49 134 40 L134 34" />
      {/* the strip, laced with quinine */}
      <path {...S} fill="#eadfb8" d="M46 29 L94 29 L94 36 L46 36 Z" />
      <path {...S} fill="url(#h-br)" stroke="none" d="M46 29 L94 29 L94 36 L46 36 Z" />
      <path {...S} fill="url(#h-br2)" d="M46 36 L94 36 L94 39 L46 39 Z" />
      {/* a hesitant fan at the near end, food on the far side */}
      <path {...S} fill="#f6e27a" stroke-width={1.1} d="M18 32 C24 27 34 28 40 31 C44 29 47 30 48 32 C46 35 40 37 34 36 C27 38 19 37 18 32 Z" />
      <path {...S} fill="#d8c9a3" d="M106 31 C110 28 118 29 119 33 C119 37 111 38 107 36 C104 35 104 32 106 31 Z" />
    </g>
  );
}

/** Fuse: two plasmodia meeting on a glass slide, a single new vein between them. */
function Fuse() {
  return (
    <g>
      <defs><Hatch id="h-fu" /></defs>
      <path {...S} fill={GLASS} d="M8 22 L132 22 L132 46 L8 46 Z" />
      <path {...S} fill="url(#h-fu)" stroke="none" d="M8 42 L132 42 L132 46 L8 46 Z" />
      <path {...S} fill="#f6e27a" d="M20 34 C20 26 34 24 46 28 C54 26 60 30 62 34 C60 38 54 42 46 40 C34 44 20 42 20 34 Z" />
      <path {...S} fill="#e8a317" fill-opacity={0.75} d="M78 34 C80 30 86 26 94 28 C106 24 120 26 120 34 C120 42 106 44 94 40 C86 42 80 38 78 34 Z" />
      {/* the joining vein */}
      <path {...S} stroke-width={2.4} stroke="#e8a317" d="M60 34 C66 32 72 36 80 34" />
      <path {...S} stroke-width={0.9} opacity={0.6} d="M30 33 C38 31 46 35 56 33 M88 33 C96 31 104 35 114 33" />
      {/* arrows: they come together */}
      <path {...S} stroke-width={1} d="M58 16 L66 16 M63 13 L66 16 L63 19 M82 16 L74 16 M77 13 L74 16 L77 19" />
    </g>
  );
}

/** Environment controller: a small bench controller with a dial, a thermometer and a pulse trace. */
function EnvController() {
  return (
    <g>
      <defs><Hatch id="h-ev" /></defs>
      <path {...S} fill="#d9d4c4" d="M10 14 L104 14 L108 18 L108 52 L10 52 Z" />
      <path {...S} fill="url(#h-ev)" d="M10 46 L108 46 L108 52 L10 52 Z" />
      {/* dial */}
      <circle {...S} fill="#f3eedf" cx="30" cy="31" r="10" />
      <path {...S} d="M30 31 L36 25" />
      {[0, 1, 2, 3, 4, 5, 6].map((i) => { const a = (-210 + i * 40) * Math.PI / 180; return <path {...S} stroke-width={0.8} d={`M${30 + Math.cos(a) * 8} ${31 + Math.sin(a) * 8} L${30 + Math.cos(a) * 10} ${31 + Math.sin(a) * 10}`} />; })}
      {/* screen with a periodic pulse trace */}
      <path {...S} fill="#3a3f48" d="M48 21 L98 21 L98 40 L48 40 Z" />
      <path {...S} stroke="#9fd8cf" stroke-width={1.2} d="M51 26 L58 26 L58 34 L62 34 L62 26 L72 26 L72 34 L76 34 L76 26 L86 26 L86 34 L90 34 L90 26 L95 26" />
      {/* thermometer clipped to the side */}
      <path {...S} fill="#f4f1e8" d="M118 10 C118 7 124 7 124 10 L124 44 C128 46 128 54 121 54 C114 54 114 46 118 44 Z" />
      <path {...S} fill="#2f6fd0" stroke="none" d="M120 32 L122 32 L122 46 C125 47 125 52 121 52 C117 52 117 47 120 46 Z" />
      {[16, 22, 28, 34, 40].map((y) => <path {...S} stroke-width={0.8} d={`M124 ${y} L127 ${y}`} />)}
    </g>
  );
}

/** Strain selector: a rack of slant culture tubes, gel tints from lemon to deep orange. */
function StrainRack() {
  const tints = ['#f6e27a', '#fbea8c', '#edb52e', '#f3c93f', '#e39a1a'];
  return (
    <g>
      <defs><Hatch id="h-st" /></defs>
      <path {...S} fill="#c6c3bb" d="M8 40 L132 40 L132 48 L8 48 Z" />
      <path {...S} fill="url(#h-st)" d="M8 48 L132 48 L130 54 L10 54 Z" />
      {tints.map((c, i) => {
        const x = 22 + i * 24;
        return (
          <g>
            <path {...S} fill={GLASS} d={`M${x - 6} 8 L${x + 6} 8 L${x + 6} 46 C${x + 6} 52 ${x - 6} 52 ${x - 6} 46 Z`} />
            <path {...S} stroke="none" fill={c} d={`M${x - 5} 30 L${x + 5} 22 L${x + 5} 46 C${x + 5} 50 ${x - 5} 50 ${x - 5} 46 Z`} />
            <path {...S} fill="#3a3f48" d={`M${x - 7} 5 L${x + 7} 5 L${x + 7} 10 L${x - 7} 10 Z`} />
          </g>
        );
      })}
    </g>
  );
}

/** Food colouring: a small dropper bottle of blue ink and its glass dropper, a drop at the tip. */
function Dropper() {
  return (
    <g>
      <defs><Hatch id="h-dy" /></defs>
      {/* the bottle: blue ink behind glass, black cap */}
      <path {...S} fill={GLASS} d="M14 30 L40 30 L44 36 L44 56 C44 58 42 60 40 60 L14 60 C12 60 10 58 10 56 L10 36 Z" />
      <path {...S} stroke="none" fill="#2a4fa8" d="M12 42 L42 42 L42 56 C42 57.5 41 58 40 58 L14 58 C13 58 12 57.5 12 56 Z" />
      <path {...S} fill="url(#h-dy)" stroke="none" d="M12 42 L42 42 L42 56 L12 56 Z" opacity={0.4} />
      <path {...S} fill="#3a3f48" d="M18 22 L36 22 L36 30 L18 30 Z" />
      <path {...S} fill="#f4f1e8" d="M15 46 L39 46 L39 53 L15 53 Z" />
      {/* the dropper: rubber bulb and a glass pipe with ink in its tip */}
      <path {...S} fill="#3a3f48" d="M58 10 C54 4 64 0 68 5 L72 11 L64 16 Z" />
      <path {...S} fill={GLASS} d="M64 16 L72 11 L118 40 L122 44 L117 43 Z" />
      <path {...S} stroke="none" fill="#2a4fa8" d="M100 31 L116 41 L120 43.5 L115 42.5 L98 33 Z" />
      {/* the drop */}
      <path {...S} fill="#2a4fa8" d="M126 48 C123 52 124 56 127 56 C130 56 130 52 126 48 Z" />
    </g>
  );
}

const DRAW: Record<ToolId, () => JSX.Element> = {
  tweezers: Tweezers, pipette: Pipette, projector: Projector, salt: Salt, scalpel: Scalpel,
  tablets: Tablets, bridge: Bridge, fuse: Fuse, env: EnvController, strain: StrainRack, dye: Dropper,
};

export function ToolDrawing(p: { tool: ToolId }) {
  const D = DRAW[p.tool];
  return <svg class="bl-tool-art" viewBox="0 0 140 64" aria-hidden="true" style={{ color: '#1f2a44' }}><rect width="140" height="64" fill="none" /><D /></svg>;
}

