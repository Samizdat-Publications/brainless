// Toy box controller (DESIGN 6b, D-018, PLAN M5 task 10): places toys on the live Sandbox dish,
// paints their fields into the sim and runs their small behaviors on sim time (a paused dish
// freezes melting and fading). Registers its own pointer and key handlers (capture phase, only
// while a toy is in hand or for right-click pick-up in Sandbox) and a per-frame hook; it touches
// the app shell only through its public hooks.
//
// Field bookkeeping: the light, barrier and temperature channels do not decay, so every toy that
// must go away again paints with mode 'add' and later paints the exact negative (the paint kernel
// is linear in 'add'), which leaves projector light, maze walls and the dish rim untouched.
// The repel and chemo channels decay on their own, so the coin and the sugar re-emit over time
// and simply stop when picked up (copper and sugar residue then fade with the channel).
import { effect } from '@preact/signals';
import { getCanvas, getLook, isRunMode, onDishFrame, tagDish } from '../app/shell.ts';
import { hud, mode } from '../app/state.ts';
import { screenToDish, type DishPoint, type Look } from '../app/tools.ts';
import type { FieldPainter } from '../core/fields/ops.ts';
import { DISH_R } from '../render/floor.ts';
import { ToyLayer, type ToyMesh } from '../render/toybox.ts';
import { toySound } from './sound.ts';
import { toybox } from './state.ts';
import {
  ACTION_SPECTRUM, BEAD_R, BEAD_WALL, BRICK_COLORS, BRICK_H, BRICK_LEN, BRICK_W, COIN_HALO, COIN_R, COIN_REPEL, COIN_TOPUP_S,
  FILTER_COLOR, ICE_HALF, ICE_TEMP_SPEED, LASER_FADE_S, LASER_FADE_STAGES, LASER_LIGHT, LASER_R, LASER_SPACING, SUGAR_EMIT, SUGAR_HALF,
  brickPolygon, hitDistance, iceState, laserStagesDone, sugarState, tiltBands, tiltVector, type FilterId, type ToyId,
} from './toys.ts';

type Shape = FieldPainter['shape'];
interface Contribution { channel: string; shape: Shape; value: number; feather?: number }

interface Toy {
  id: number;
  kind: 'coin' | 'beads' | 'sugar' | 'ice' | 'bricks';
  x: number; y: number; a?: number;
  /** Sim seconds at placement. */
  t0: number;
  mesh: ToyMesh & { set?(...v: number[]): void };
  /** Static 'add' contributions removed on pick-up (walls). */
  walls: Contribution[];
  /** Ice: the live cold and wet contributions (replaced as it melts). */
  live?: Contribution[];
  /** Coin: sim seconds of the last repellent top-up. */
  lastTop?: number;
  /** Sugar: real time (ms) its dish label was last renewed (it stays up while the cube dissolves). */
  lastTag?: number;
  done?: boolean;
}

interface Segment { a: DishPoint; b: DishPoint; value: number; t0: number | null; applied: number; mesh: ToyMesh & { set(k: number): void } }

interface DishState {
  look: Look;
  layer: ToyLayer;
  toys: Toy[];
  segs: Segment[];
  tiltBands: Contribution[];
  lastSim: number;
  nextId: number;
  brickColor: number;
  tempSpeedSet: boolean;
}

let dish: DishState | null = null;
let laserAt: DishPoint | null = null;
let installed = false;

const now = (l: Look) => l.sim.simSeconds;

function paint(l: Look, c: Contribution, sign = 1): void {
  const p: FieldPainter = { channel: c.channel, shape: c.shape, value: c.value * sign, mode: 'add' };
  if (c.feather) p.feather = c.feather;
  l.sim.paintLane(0, p);
}

/** The state for the live dish; a new dish (new look) starts empty (the old scene is gone with it). */
function ensureDish(): DishState | null {
  const l = getLook();
  if (!l) return null;
  if (dish && dish.look === l) return dish;
  const layer = new ToyLayer();
  l.world.scene.add(layer.group);
  dish = { look: l, layer, toys: [], segs: [], tiltBands: [], lastSim: now(l), nextId: 1, brickColor: 0, tempSpeedSet: false };
  laserAt = null;
  toybox.count.value = 0;
  toybox.tilt.value = { ...toybox.tilt.value, strength: 0 };
  return dish;
}

function changed(): void { toybox.count.value = dish?.toys.length ?? 0; toybox.uses.value++; hud.toolUses.value++; }

// ---------- placing ----------
export function placeToy(kind: Toy['kind'], p: DishPoint, angle?: number): Toy | null {
  const d = ensureDish();
  if (!d) return null;
  const l = d.look; const t = now(l);
  const seed = d.nextId;
  let toy: Toy;
  if (kind === 'coin') {
    const walls: Contribution[] = [{ channel: 'barrier', shape: { circle: [p.x, p.y, COIN_R * 0.92] }, value: 1 }];
    toy = { id: d.nextId++, kind, x: p.x, y: p.y, t0: t, walls, lastTop: -1e9, mesh: d.layer.coin(p.x, p.y, COIN_R, COIN_R * COIN_HALO * 1.15, seed) };
    toySound('coin');
  } else if (kind === 'beads') {
    const walls: Contribution[] = [{ channel: 'barrier', shape: { circle: [p.x, p.y, BEAD_R * BEAD_WALL] }, value: 1 }];
    toy = { id: d.nextId++, kind, x: p.x, y: p.y, t0: t, walls, mesh: d.layer.bead(p.x, p.y, BEAD_R, seed) };
    toySound('bead');
  } else if (kind === 'sugar') {
    toy = { id: d.nextId++, kind, x: p.x, y: p.y, t0: t, walls: [], mesh: d.layer.sugar(p.x, p.y, SUGAR_HALF, seed) };
    toySound('sugar');
  } else if (kind === 'ice') {
    toy = { id: d.nextId++, kind, x: p.x, y: p.y, t0: t, walls: [], live: [], mesh: d.layer.ice(p.x, p.y, ICE_HALF, seed) };
    // Temperature only changes the mold's speed when the strain has a temperature response; the lab
    // strain has none (temperatureSpeed 0), so the first ice cube on such a dish switches one on.
    if (!d.tempSpeedSet) {
      d.tempSpeedSet = true;
      l.sim.params.forEach((q, i) => { if (q.temperatureSpeed <= 0) l.sim.setLaneParams(i, { temperatureSpeed: ICE_TEMP_SPEED }); });
    }
    toySound('ice');
  } else {
    const a = angle ?? 0;
    const color = BRICK_COLORS[d.brickColor++ % BRICK_COLORS.length]!;
    const walls: Contribution[] = [{ channel: 'barrier', shape: { polygon: brickPolygon(p.x, p.y, a) }, value: 1 }];
    toy = { id: d.nextId++, kind, x: p.x, y: p.y, a, t0: t, walls, mesh: d.layer.brick(p.x, p.y, a, BRICK_LEN, BRICK_W, BRICK_H, color) };
    toySound('brick');
  }
  for (const c of toy.walls) paint(l, c);
  d.toys.push(toy);
  if (kind === 'coin' || kind === 'sugar' || kind === 'ice') stepToy(d, toy, t, 0);
  changed();
  return toy;
}

export function removeToy(id: number): boolean {
  const d = dish; if (!d) return false;
  const i = d.toys.findIndex((t) => t.id === id);
  if (i < 0) return false;
  const toy = d.toys[i]!;
  for (const c of toy.walls) paint(d.look, c, -1);
  for (const c of toy.live ?? []) paint(d.look, c, -1);
  toy.mesh.dispose();
  d.toys.splice(i, 1);
  toySound('pickup');
  changed();
  return true;
}

/** Nearest toy under p (within a small reach), or null. */
function toyAt(p: DishPoint): Toy | null {
  let best: Toy | null = null; let bd = 0.006;
  for (const t of dish?.toys ?? []) {
    const dd = hitDistance(t.kind, t, p);
    if (dd < bd) { bd = dd; best = t; }
  }
  return best;
}

export function clearToys(): void {
  const d = ensureDish(); if (!d) return;
  for (const t of [...d.toys]) removeToy(t.id);
  for (const s of d.segs) { for (let k = s.applied; k < LASER_FADE_STAGES; k++) paint(d.look, laserContribution(s), -1 / LASER_FADE_STAGES); s.mesh.dispose(); }
  d.segs = [];
  setTilt(toybox.tilt.value.dir, 0);
}

// ---------- laser ----------
const laserContribution = (s: Segment): Contribution => ({ channel: 'light', shape: { capsule: [s.a.x, s.a.y, s.b.x, s.b.y, LASER_R] }, value: s.value, feather: LASER_R * 0.6 });

function laserSegment(a: DishPoint, b: DishPoint, filter: FilterId): void {
  const d = ensureDish(); if (!d) return;
  const s: Segment = { a, b, value: LASER_LIGHT * ACTION_SPECTRUM[filter], t0: null, applied: 0, mesh: d.layer.trailSpot(b.x, b.y, LASER_R) };
  paint(d.look, laserContribution(s));
  d.segs.push(s);
}
/** The segment under the held dot stays lit; once the dot leaves it, it starts to fade. */
function releaseHeld(): void {
  const d = dish; if (!d) return;
  for (const s of d.segs) if (s.t0 === null) s.t0 = now(d.look);
}

export function laserDown(p: DishPoint): void {
  laserAt = p;
  laserSegment(p, p, toybox.filter.value);
  toySound('laser');
}
let lastLaserSound = 0;
export function laserMove(p: DishPoint): void {
  if (!laserAt) return;
  if (Math.hypot(p.x - laserAt.x, p.y - laserAt.y) < LASER_SPACING) return;
  releaseHeld();
  laserSegment(laserAt, p, toybox.filter.value);
  laserAt = p;
  if (performance.now() - lastLaserSound > 140) { lastLaserSound = performance.now(); toySound('laser'); }
}
export function laserUp(): void { releaseHeld(); laserAt = null; changed(); }

// ---------- tilt ----------
export function setTilt(dir: (typeof toybox.tilt.value)['dir'], strength: number): void {
  const d = ensureDish();
  toybox.tilt.value = { dir, strength };
  if (!d) return;
  for (const c of d.tiltBands) paint(d.look, c, -1);
  d.tiltBands = tiltBands(dir, strength).map((b) => ({ channel: 'humidity', shape: { capsule: b.capsule }, value: b.value }));
  for (const c of d.tiltBands) paint(d.look, c);
  const [dx, dy] = tiltVector(dir);
  d.layer.tilt(dx, dy, strength / 2, DISH_R);
  toySound('tilt');
}

// ---------- behaviors over sim time ----------
function replaceLive(d: DishState, toy: Toy, next: Contribution[]): void {
  for (const c of toy.live ?? []) paint(d.look, c, -1);
  for (const c of next) paint(d.look, c);
  toy.live = next;
}

function stepToy(d: DishState, toy: Toy, t: number, dtSim: number): void {
  const l = d.look; const age = t - toy.t0;
  if (toy.kind === 'coin') {
    if (t - (toy.lastTop ?? -1e9) >= COIN_TOPUP_S) {
      toy.lastTop = t;
      l.sim.paintLane(0, { channel: 'repel', shape: { circle: [toy.x, toy.y, COIN_R * COIN_HALO] }, value: COIN_REPEL, mode: 'max', feather: COIN_R * 0.5 });
    }
  } else if (toy.kind === 'sugar') {
    const s = sugarState(age);
    const spStep = l.sim.params[0]?.secondsPerStep ?? 2;
    const steps = dtSim / spStep;
    if (s.rate > 0 && steps > 0) {
      l.sim.paintLane(0, { channel: 'chemo', shape: { circle: [toy.x, toy.y, SUGAR_HALF * (1 + s.dissolved)] }, value: SUGAR_EMIT * s.rate * steps, mode: 'add', feather: SUGAR_HALF });
    }
    toy.mesh.set?.(s.scale, s.haloR, s.glow);
    if (s.rate > 0 && performance.now() - (toy.lastTag ?? 0) > 2500) {
      toy.lastTag = performance.now();
      tagDish(`sugar-${toy.id}`, toy.x, toy.y, 'Sugar: a sweet gradient spreads', 3.5);
    }
  } else if (toy.kind === 'ice' && !toy.done) {
    const s = iceState(age);
    const prev = toy.live ?? [];
    const pr = prev[0]?.shape && 'circle' in prev[0].shape ? prev[0].shape.circle[2] : -1;
    const pc = prev[0]?.value ?? 0; const pw = prev[1]?.value ?? 0;
    // Repaint when the patch has spread or changed enough (about every sim minute while melting).
    if (Math.abs(s.r - pr) > 0.002 || Math.abs(-s.cold - pc) > 0.01 || Math.abs(s.wet - pw) > 0.01 || s.done) {
      replaceLive(d, toy, [
        { channel: 'temperature', shape: { circle: [toy.x, toy.y, s.r] }, value: -s.cold, feather: s.r * 0.5 },
        { channel: 'humidity', shape: { circle: [toy.x, toy.y, s.r] }, value: s.wet },
      ]);
    }
    if (s.done) toy.done = true;
    toy.mesh.set?.(s.scale, s.r * 1.05, s.wet);
  }
}

function frame(l: Look): void {
  const d = dish;
  if (!d || d.look !== l) {
    if (dish && dish.look !== l) { dish = null; laserAt = null; toybox.count.value = 0; }
    return;
  }
  const t = now(l);
  const dtSim = Math.max(0, t - d.lastSim);
  d.lastSim = t;
  for (const toy of d.toys) stepToy(d, toy, t, dtSim);
  // Laser trail: each segment loses its light in equal stages after the dot has left it.
  d.segs = d.segs.filter((s) => {
    if (s.t0 === null) { s.mesh.set(1); return true; }
    const age = t - s.t0;
    const due = laserStagesDone(age);
    while (s.applied < due) { paint(l, laserContribution(s), -1 / LASER_FADE_STAGES); s.applied++; }
    if (s.applied >= LASER_FADE_STAGES) { s.mesh.dispose(); return false; }
    s.mesh.set(1 - age / LASER_FADE_S);
    return true;
  });
  d.layer.laser(laserAt, FILTER_COLOR[toybox.filter.value], LASER_R, performance.now() / 1000);
  d.layer.setBacklight(l.world.floor.uniforms.lightBox.value);
}

// ---------- input ----------
const PLACE: ReadonlySet<ToyId> = new Set<ToyId>(['coin', 'beads', 'sugar', 'ice']);

function install(): void {
  let drag: { toy: ToyId; start: DishPoint; last: DishPoint; id: number } | null = null;
  let lastAngle = 0;
  const canvasHit = (e: PointerEvent): DishPoint | null => {
    const l = getLook(); const c = getCanvas();
    if (!l || !c || e.target !== c) return null;
    return screenToDish(l, c, e.clientX, e.clientY);
  };
  window.addEventListener('pointerdown', (e) => {
    if (mode.value !== 'sandbox' || e.target !== getCanvas()) return;
    const toy = toybox.toy.value;
    // Right-click picks a toy off the dish whatever is in hand.
    if (e.button === 2) {
      const p = canvasHit(e); const hit = p && toyAt(p);
      if (hit) { e.stopPropagation(); removeToy(hit.id); }
      return;
    }
    if (!toy || e.button !== 0) return;
    e.stopPropagation(); // no pan while a toy is in hand
    const p = canvasHit(e);
    if (!p) return;
    getCanvas()?.setPointerCapture(e.pointerId);
    drag = { toy, start: p, last: p, id: e.pointerId };
    if (toy === 'pickup') { const hit = toyAt(p); if (hit) removeToy(hit.id); drag = null; return; }
    if (toy === 'laser') laserDown(p);
    else if (PLACE.has(toy)) placeToy(toy as Toy['kind'], p);
  }, { capture: true });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const l = getLook(); const c = getCanvas(); if (!l || !c) return;
    const p = screenToDish(l, c, e.clientX, e.clientY);
    if (!p) return;
    if (drag.toy === 'laser') laserMove(p);
    else if (drag.toy === 'beads' && Math.hypot(p.x - drag.last.x, p.y - drag.last.y) >= BEAD_R * 2.6) { placeToy('beads', p); drag.last = p; }
  }, { capture: true });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.toy === 'laser') laserUp();
    else if (drag.toy === 'bricks') {
      const l = getLook(); const c = getCanvas();
      const p = (l && c && screenToDish(l, c, e.clientX, e.clientY)) || drag.start;
      const dx = p.x - drag.start.x; const dy = p.y - drag.start.y;
      const long = Math.hypot(dx, dy) > 0.015;
      if (long) lastAngle = Math.atan2(dy, dx);
      placeToy('bricks', long ? { x: (p.x + drag.start.x) / 2, y: (p.y + drag.start.y) / 2 } : drag.start, lastAngle);
    }
    drag = null;
  };
  window.addEventListener('pointerup', end, { capture: true });
  window.addEventListener('pointercancel', end, { capture: true });
  window.addEventListener('contextmenu', (e) => { if (mode.value === 'sandbox' && e.target === getCanvas()) e.preventDefault(); }, { capture: true });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && toybox.toy.value && isRunMode(mode.value)) { e.stopPropagation(); toybox.toy.value = null; }
  }, { capture: true });
  // One object in hand at a time: a tray tool puts the toy down and the other way round; leaving
  // Sandbox puts it down too.
  effect(() => { if (hud.tool.value) toybox.toy.value = null; });
  effect(() => { if (toybox.toy.value) hud.tool.value = null; });
  effect(() => { if (mode.value !== 'sandbox') { toybox.toy.value = null; if (laserAt) laserUp(); } });
  onDishFrame((l) => frame(l));
}

/** Installs the toy box once (the drawer calls this on mount). */
export function installToybox(): void {
  if (installed) return;
  installed = true;
  install();
  // QA and dev handle (tools/qa/toybox-shots.mjs).
  (window as unknown as { __TOYBOX__?: unknown }).__TOYBOX__ = {
    state: toybox, placeToy, removeToy, clearToys, setTilt, laserDown, laserMove, laserUp,
    list: () => (dish?.toys ?? []).map((t) => ({ id: t.id, kind: t.kind, x: t.x, y: t.y })),
    segments: () => dish?.segs.length ?? 0,
  };
}
