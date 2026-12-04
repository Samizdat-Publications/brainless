// The toy box (DESIGN 6b, DECISIONS D-018, PLAN M5 task 10): pure data and timelines, no GPU, no DOM.
// Every toy is a field painter (or several) plus a small behavior over sim time; this file holds the
// sizes, strengths, the light action-spectrum weights and the melt / dissolve curves, so the
// controller (controller.ts) and the tests share one source. Sizes are real objects at dish scale:
// the dish is 1 unit across, about 96 mm (render/floor.ts), so 1 mm is about 0.0104 dish units.
// Science notes and sources: docs/TOYBOX_NOTES.md.

export type ToyId = 'laser' | 'coin' | 'beads' | 'sugar' | 'ice' | 'bricks' | 'pickup';
export type FilterId = 'none' | 'blue' | 'green' | 'red';
export type TiltDir = 'left' | 'right' | 'up' | 'down';

export const MM = 1 / 96;

/**
 * Photoavoidance weight per filter (APPROXIMATE, docs/TOYBOX_NOTES.md): blue strongest (the
 * avoidance action spectrum peaks in the blue, about 450 to 490 nm), green weak, red close to
 * nothing (red near 650 nm even draws a weak positive response, Hato et al. 1976; not modeled).
 * White (no filter) carries the blue part plus a little more. Multiplies the light painted.
 */
export const ACTION_SPECTRUM: Record<FilterId, number> = { none: 0.75, blue: 1, green: 0.3, red: 0.05 };
/** Display colors of the laser dot per filter. */
export const FILTER_COLOR: Record<FilterId, number> = { none: 0xfff3e0, blue: 0x3f6bff, green: 0x35ff6a, red: 0xff3326 };

export interface ToyInfo { name: string; verb: string; caption: string }

/** Drawer names, the hint verb, and the one-line notebook caption: what the mold senses. */
export const TOY_INFO: Record<ToyId, ToyInfo> = {
  laser: { name: 'Laser', verb: 'drag the dot across the agar', caption: 'Light is a warning to it, blue most of all: the front flinches and flows away from the bright spot.' },
  coin: { name: 'Copper coin', verb: 'click to lay a coin', caption: 'Copper leaches into the wet agar and is toxic; it senses the halo and keeps its distance.' },
  beads: { name: 'Glass beads', verb: 'click or drag to scatter beads', caption: 'Glass tells it nothing. Each bead is just an obstacle, and it flows around it.' },
  sugar: { name: 'Sugar cube', verb: 'click to set a cube down', caption: 'As the cube dissolves a sweet gradient spreads through the agar, and it climbs toward the source.' },
  ice: { name: 'Ice cube', verb: 'click to set a cube down', caption: 'Cold slows its streaming. The meltwater leaves a wet patch it likes once the agar warms again.' },
  bricks: { name: 'Toy bricks', verb: 'drag to lay a brick along the line', caption: 'Plastic walls it cannot cross. It feels its way along them until it finds a way round.' },
  pickup: { name: 'Pick up', verb: 'click a toy to take it off the dish', caption: 'Take a toy away and the field it made fades, or stays behind for a while as residue.' },
};
export const TILT_CAPTION = 'Water runs downhill. It follows the wet low side and avoids the drying high side.';

export const PLACE_TOYS: readonly Exclude<ToyId, 'pickup'>[] = ['laser', 'coin', 'beads', 'sugar', 'ice', 'bricks'];

// ---------- sizes (dish units) ----------
/** Laser dot radius on the agar (about 2.3 mm, a pointer a hand's width above the dish). */
export const LASER_R = 0.012;
/** Light painted at the dot before the action-spectrum weight (the projector paints 1). */
export const LASER_LIGHT = 1;
/** Sim seconds a passed-over spot takes to fade out (the agar holds no light: only the mold's flinch outlasts it). */
export const LASER_FADE_S = 360;
/** Fade stages (each removes an equal share; the light channel does not decay on its own). */
export const LASER_FADE_STAGES = 4;
/** Path spacing between painted laser segments. */
export const LASER_SPACING = 0.01;

/** Coin: a 16 mm copper coin. Halo: repellent out to HALO x the coin radius, feathered. */
export const COIN_R = 8 * MM;
export const COIN_HALO = 1.5;
export const COIN_REPEL = 0.9;
/** Sim seconds between repellent top-ups (the repel channel decays; the coin keeps leaching). */
export const COIN_TOPUP_S = 60;

/** Glass bead: 4 mm across. */
export const BEAD_R = 2 * MM;
/** Contact footprint of the bead painted as wall (a sphere touches the agar near its middle third and the mold cannot squeeze under). */
export const BEAD_WALL = 0.85;

/**
 * Sugar cube: a small 7 mm cube (a full-size 16 mm cube dwarfed the oats on a 9 cm dish, critic r00).
 * Dissolves over SUGAR_S sim seconds; its syrup halo then fades over SUGAR_FADE_S as the sugar soaks away.
 */
export const SUGAR_HALF = 3.5 * MM;
export const SUGAR_S = 2 * 3600;
export const SUGAR_FADE_S = 3600;
/** Attractant added per sim step at full rate (an oat flake emits chemoEmit = 4 per food cell per update). */
export const SUGAR_EMIT = 6;

/** Ice cube: a 10 mm cube. Melts over ICE_MELT_S, the cold then fades over ICE_FADE_S. */
export const ICE_HALF = 5 * MM;
export const ICE_MELT_S = 3600;
export const ICE_FADE_S = 3600;
/** Peak temperature drop (field baseline 0.5) and peak humidity rise. */
export const ICE_COLD = 0.35;
export const ICE_WET = 0.2;
/** The wet patch keeps this fraction of its peak (the water soaks in, it does not leave). */
export const ICE_WET_KEEP = 0.4;
/** Temperature sensitivity switched on when the first ice cube lands on a dish whose strain has none. */
export const ICE_TEMP_SPEED = 1.5;

/** Toy brick: a 1 x 4 brick, 31.8 x 7.8 mm footprint, 9.6 mm body plus 1.7 mm studs. */
export const BRICK_LEN = 31.8 * MM;
export const BRICK_W = 7.8 * MM;
export const BRICK_H = 9.6 * MM;
export const BRICK_COLORS: readonly number[] = [0xc8202a, 0xf2c417, 0x1f5fb8, 0x2a8a3c, 0xf3f0e6];

/** Tilt: humidity offset at the dish edge per strength step (low side wetter, high side drier). */
export const TILT_WET = 0.12;
export const TILT_BANDS = 32;

// ---------- timelines ----------
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Sugar: fraction dissolved at sim age t, and the emission rate (fraction of SUGAR_EMIT) at that age. */
export function sugarState(age: number): { dissolved: number; rate: number; haloR: number; scale: number; glow: number } {
  const d = clamp01(age / SUGAR_S);
  // A dissolving cube loses mass faster while it is big (surface), so the rate falls with what is left.
  const left = 1 - d;
  const rate = d >= 1 ? 0 : 0.35 + 0.65 * left;
  // The syrup spreads to about five cube widths while it dissolves, then fades as it soaks into the agar.
  const glow = 1 - clamp01((age - SUGAR_S) / SUGAR_FADE_S);
  return { dissolved: d, rate, haloR: SUGAR_HALF * (1.8 + 3.4 * d + 1.0 * (1 - glow)), scale: Math.cbrt(Math.max(0, left)), glow };
}

/** Ice: what the cube is doing at sim age t (cold and wet contributions, their radius, cube scale). */
export function iceState(age: number): { melted: number; cold: number; wet: number; r: number; scale: number; done: boolean } {
  const m = clamp01(age / ICE_MELT_S);
  const f = clamp01((age - ICE_MELT_S) / ICE_FADE_S);
  // Cold builds as the cube sits there, then fades after it is gone; the meltwater spreads all along.
  const cold = ICE_COLD * Math.min(1, 0.3 + m * 1.4) * (1 - f);
  const wet = ICE_WET * m * (1 - (1 - ICE_WET_KEEP) * f);
  const r = ICE_HALF * (1.4 + 1.8 * m + 1.2 * f);
  return { melted: m, cold, wet, r, scale: Math.cbrt(1 - m), done: f >= 1 };
}

/** Laser segment: light remaining (fraction) at sim age since the dot left it, in fade stages. */
export function laserStagesDone(age: number): number {
  return Math.max(0, Math.min(LASER_FADE_STAGES, Math.floor((age / LASER_FADE_S) * LASER_FADE_STAGES + 1e-9)));
}

/** Tilt: unit downhill vector in dish units (y grows down the screen in Macro view). */
export function tiltVector(dir: TiltDir): [number, number] {
  return dir === 'left' ? [-1, 0] : dir === 'right' ? [1, 0] : dir === 'up' ? [0, -1] : [0, 1];
}

/**
 * Tilt humidity bands across the dish: capsule strips perpendicular to the downhill vector, each
 * with the humidity offset for its position (linear from -wet on the high edge to +wet on the low).
 */
export function tiltBands(dir: TiltDir, strength: number): { capsule: [number, number, number, number, number]; value: number }[] {
  if (strength <= 0) return [];
  const [dx, dy] = tiltVector(dir);
  const w = 1 / TILT_BANDS;
  const out: { capsule: [number, number, number, number, number]; value: number }[] = [];
  for (let i = 0; i < TILT_BANDS; i++) {
    const s = (i + 0.5) * w - 0.5; // position along the downhill axis, -0.5..0.5
    const cx = 0.5 + dx * s; const cy = 0.5 + dy * s;
    // Strip along the perpendicular (-dy, dx), long enough to cross the dish.
    const px = -dy; const py = dx;
    out.push({ capsule: [cx - px * 0.6, cy - py * 0.6, cx + px * 0.6, cy + py * 0.6, w / 2 - 1e-4], value: TILT_WET * strength * (s * 2) });
  }
  return out;
}

/** Brick footprint polygon (dish units) centred at (x, y), long axis at angle a (radians). */
export function brickPolygon(x: number, y: number, a: number): [number, number][] {
  const c = Math.cos(a); const s = Math.sin(a);
  const hl = BRICK_LEN / 2; const hw = BRICK_W / 2;
  return ([[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]] as const).map(([u, v]) => [x + u * c - v * s, y + u * s + v * c] as [number, number]);
}

/** Distance from p to a toy's footprint for pick-up (circle toys by radius, bricks by their box). */
export function hitDistance(kind: Exclude<ToyId, 'pickup' | 'laser'>, t: { x: number; y: number; a?: number }, p: { x: number; y: number }): number {
  const dx = p.x - t.x; const dy = p.y - t.y;
  if (kind === 'bricks') {
    const a = t.a ?? 0; const c = Math.cos(a); const s = Math.sin(a);
    const u = Math.abs(dx * c + dy * s) - BRICK_LEN / 2; const v = Math.abs(-dx * s + dy * c) - BRICK_W / 2;
    return Math.max(u, v);
  }
  const r = kind === 'coin' ? COIN_R : kind === 'beads' ? BEAD_R : kind === 'sugar' ? SUGAR_HALF : ICE_HALF;
  return Math.hypot(dx, dy) - r;
}
