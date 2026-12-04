// Microscope controller (PLAN M7 task 6): picks the tube under a click, eases the camera dive and the
// eyepiece iris in and out, keeps the streaming in step with the sim's oscillator, and writes the
// reticle imprint (scale bar and the "STREAMING >> 640 um/s . 40x PHASE" readout) the view composites.
//
// Enter: measure the tube (gel field readback around the click: width, axis, centre), choose the phase
// objective that makes it fill the eyepiece, then dive: the macro camera zooms onto the tube while the
// post iris closes (DIVE_S), the picture cuts to the microscope with its own iris opening and a focus
// pull (OPEN_S). Exit runs it backwards and hands the camera back where it was. Reduce motion: a short
// fade through dark instead of the dive and the iris.
import * as THREE from 'three/webgpu';
import { MicroscopeView } from './microscope.ts';
import type { World, CameraPose } from './world.ts';
import type { PhysarumSim } from '../sim/physarum/sim.ts';
import { DISH_R } from './floor.ts';
import { PhaseFollower, TUBE_MIN_COVERAGE, chooseObjective, easeInOut, measureTube, peakSpeedUm, sampleGrid, scaleBarUm, streamFactor, type TubeSample } from './microscope-math.ts';

export type MicroState = 'off' | 'enter' | 'on' | 'exit';

/** The clicked tube in physical units. */
export interface MicroTube {
  /** Centre in dish units. */
  x: number;
  y: number;
  widthUm: number;
  /** Tube axis angle in the dish (radians). */
  axis: number;
  objective: { mag: number; fovUm: number; ring: string };
  barUm: number;
  /** Peak centreline speed (um/s) and whether it came from the dye tracer's solver flow. */
  peakUm: number;
  fromFlow: boolean;
  /** +1 or -1: which way the net flow runs along the screen axis. */
  sign: number;
  thick: number;
}

export interface MicroContext {
  world: World;
  sim: PhysarumSim;
  device: GPUDevice;
  gelTexture: GPUTexture;
  /** Physical dish diameter (mm); the dish spans 2 DISH_R of the field. */
  dishMm: number;
  isPaused(): boolean;
  /** Gel coverage at about 512 squared (hover test). */
  readGel(): Promise<{ grid: Float32Array; w: number }>;
  /** The dye tracer's last flow field (half-res, fastest tube = 1), when dye is present. */
  dyeField(): { vx: Float32Array; vy: Float32Array; size: number } | null;
}

const DIVE_S = 0.45;
const OPEN_S = 0.4;
const CLOSE_S = 0.3;
const PULL_S = 0.45;
const FADE_S = 0.14;
const WIN = 96;

function f16(h: number): number {
  const e = (h >> 10) & 31; const m = h & 1023; const s = h & 32768 ? -1 : 1;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

export class MicroscopeController {
  state: MicroState = 'off';
  tube: MicroTube | null = null;
  view: MicroscopeView | null = null;
  /** QA: hold the displayed oscillator phase (radians); null follows the sim. */
  debugPhase: number | null = null;
  /** Hears every state change (the app shell's HUD). */
  onChange: ((s: MicroState) => void) | null = null;
  /** Centreline velocity now (um/s, signed along the screen axis). */
  velocity = 0;
  readonly follower = new PhaseFollower();
  private t = 0;
  private reduce = false;
  private saved: { zoom: number; pan: THREE.Vector2; view: World['view']; pose: CameraPose } | null = null;
  private divePose: CameraPose | null = null;
  private pick: { grid: Float32Array; w: number; at: number } | null = null;
  private lastSim = 0;
  private motion = 1;
  private imprintKey = '';
  private imprintAt = 0;
  private clock = 0;

  constructor(private readonly ctx: MicroContext) {}

  get active(): boolean { return this.state !== 'off'; }

  // ---------- picking ----------
  /** Reads the gel coverage for hover tests (call when the player arms the microscope). */
  async preparePick(): Promise<void> {
    const g = await this.ctx.readGel();
    this.pick = { ...g, at: performance.now() };
    this.ensureView();
  }
  /** True when the dish point lies on gel (uses the last preparePick readback, refreshed every 2 s). */
  isTube(x: number, y: number): boolean {
    const p = this.pick;
    if (!p) return false;
    if (performance.now() - p.at > 2000) { p.at = performance.now(); void this.preparePick().catch(() => {}); }
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (sampleGrid(p.grid, p.w, x * p.w + i * 0.7, y * p.w + j * 0.7) >= TUBE_MIN_COVERAGE) return true;
    return false;
  }

  /** Coverage (R) and optical height (G) in a WIN by WIN window of gel texels around (x, y) dish units. */
  private async readWindow(x: number, y: number): Promise<{ cov: Float32Array; h: Float32Array; x0: number; y0: number; n: number }> {
    const tex = this.ctx.gelTexture;
    const N = tex.width;
    const n = Math.min(WIN, N);
    const x0 = Math.max(0, Math.min(N - n, Math.round(x * N - n / 2)));
    const y0 = Math.max(0, Math.min(N - n, Math.round(y * N - n / 2)));
    const bpr = Math.ceil((n * 8) / 256) * 256;
    const buf = this.ctx.device.createBuffer({ size: bpr * n, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = this.ctx.device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: tex, mipLevel: 0, origin: [x0, y0, 0] }, { buffer: buf, bytesPerRow: bpr }, [n, n, 1]);
    this.ctx.device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const u16 = new Uint16Array(buf.getMappedRange());
    const cov = new Float32Array(n * n); const h = new Float32Array(n * n);
    const stride = bpr / 2;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { cov[j * n + i] = f16(u16[j * stride + i * 4]!); h[j * n + i] = f16(u16[j * stride + i * 4 + 1]!); }
    buf.unmap(); buf.destroy();
    return { cov, h, x0, y0, n };
  }

  /**
   * Physical width of a tube measured in gel texels: the render's 5x5 blur widens every tube by about two
   * texels (render/gelfield.ts), so that comes off before the texel size (dish diameter over 2 DISH_R of the field).
   */
  private widthUm(texels: number): number {
    const umPerCell = (this.ctx.dishMm * 1000) / (2 * DISH_R * this.ctx.gelTexture.width);
    return Math.min(1400, Math.max(45, (texels - 2) * umPerCell));
  }

  /** Measures the tube at a dish point (null on bare agar). */
  async measure(x: number, y: number): Promise<MicroTube | null> {
    const N = this.ctx.gelTexture.width;
    const w = await this.readWindow(x, y);
    const s: TubeSample | null = measureTube(w.cov, w.n, x * N - w.x0, y * N - w.y0, w.h, 4);
    if (!s) return null;
    const widthUm = this.widthUm(s.widthCells);
    const objective = chooseObjective(widthUm);
    const cx = (w.x0 + s.cx) / N; const cy = (w.y0 + s.cy) / N;
    // Flow from the dye tracer (the Tero solver's Poiseuille flows on the visible network), if present.
    let flowNorm: number | null = null; let sign = 1;
    const f = this.ctx.dyeField();
    if (f) {
      let best = 0; let bx = 0; let by = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
        const gx = Math.floor(cx * f.size) + i; const gy = Math.floor(cy * f.size) + j;
        if (gx < 0 || gy < 0 || gx >= f.size || gy >= f.size) continue;
        const vx = f.vx[gy * f.size + gx]!; const vy = f.vy[gy * f.size + gx]!;
        const m = Math.hypot(vx, vy);
        if (m > best) { best = m; bx = vx; by = vy; }
      }
      if (best > 0.05) { flowNorm = best; sign = bx * Math.cos(s.axis) + by * Math.sin(s.axis) >= 0 ? 1 : -1; }
    }
    return {
      x: cx, y: cy, widthUm, axis: s.axis, objective, barUm: scaleBarUm(objective.fovUm),
      peakUm: peakSpeedUm(widthUm, flowNorm), fromFlow: flowNorm !== null, sign, thick: Math.min(1, Math.max(0, s.height * 1.2)),
    };
  }

  /** QA and demos: the true tube (a measured chord, not a blob) closest to `preferUm` wide, in dish units. */
  async findTube(preferUm = 400): Promise<{ x: number; y: number } | null> {
    const { grid, w } = await this.ctx.readGel();
    const n = 25; const win = new Float32Array(n * n);
    let best = -1; let bx = 0; let by = 0;
    for (let j = 2; j < w; j += 3) for (let i = 2; i < w; i += 3) {
      const x = (i + 0.5) / w; const y = (j + 0.5) / w;
      if (Math.hypot(x - 0.5, y - 0.5) > DISH_R * 0.8 || grid[j * w + i]! < 0.8) continue;
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
        const gx = i - 12 + a; const gy = j - 12 + b;
        win[b * n + a] = gx < 0 || gy < 0 || gx >= w || gy >= w ? 0 : grid[gy * w + gx]!;
      }
      const t = measureTube(win, n, 12.5, 12.5, undefined, 1);
      // A tube: a finite chord between about 1.5 and 7 cells of this grid (wider is the inoculum or a sheet).
      if (!t || t.widthCells < 1.5 || t.widthCells > 7) continue;
      const um = this.widthUm((t.widthCells * this.ctx.gelTexture.width) / w);
      const score = t.coverage * Math.exp(-Math.abs(Math.log(um / preferUm)));
      if (score > best) { best = score; bx = (i - 12 + t.cx) / w; by = (j - 12 + t.cy) / w; }
    }
    return best > 0 ? { x: bx, y: by } : null;
  }

  private ensureView(): MicroscopeView {
    if (!this.view) {
      const size = new THREE.Vector2();
      this.ctx.world.renderer.getDrawingBufferSize(size);
      this.view = new MicroscopeView(this.ctx.world.renderer, Math.max(1, size.x), Math.max(1, size.y));
    }
    return this.view;
  }

  // ---------- enter / exit ----------
  /** Puts the tube at (x, y) under the microscope. Resolves false on bare agar. */
  async enter(x: number, y: number, opts: { reduceMotion?: boolean; instant?: boolean } = {}): Promise<boolean> {
    if (this.state !== 'off') return false;
    const tube = await this.measure(x, y);
    if (!tube) return false;
    const world = this.ctx.world;
    const v = this.ensureView();
    this.configure(tube);
    this.tube = tube;
    this.reduce = !!opts.reduceMotion;
    const pose = world.currentPose();
    this.saved = { zoom: world.zoom, pan: world.pan.clone(), view: world.view, pose };
    // Dive target: straight down onto the tube, zoomed until it spans about 60% of the frame.
    const widthDish = tube.widthUm / (this.ctx.dishMm * 1000) * (2 * DISH_R);
    const zoom = Math.min(400, Math.max(8, (0.6 * 0.813) / Math.max(1e-4, widthDish)));
    this.divePose = world.macroPoseAt(zoom, tube.x - 0.5, tube.y - 0.5);
    this.follower.reset(this.simPhase());
    this.lastSim = this.ctx.sim.simSeconds;
    this.t = 0;
    this.setState('enter');
    if (opts.instant) {
      world.poseOverride = this.divePose;
      this.finishEnter();
    } else {
      world.poseOverride = pose;
      v.U.iris.value = 0;
    }
    return true;
  }

  private finishEnter(): void {
    const v = this.view!;
    this.ctx.world.altRender = () => v.render();
    this.ctx.world.post.uniforms.iris.value = 1;
    this.ctx.world.post.uniforms.fade.value = 1;
    v.U.iris.value = 1; v.U.fade.value = 1; v.U.defocus.value = 0; v.U.imprintAlpha.value = 1;
    this.setState('on');
  }

  /** Back to the dish, easing the camera to where it was. */
  exit(opts: { instant?: boolean } = {}): void {
    if (this.state === 'off' || this.state === 'exit') return;
    if (opts.instant || !this.saved) { this.finishExit(); return; }
    if (this.state === 'enter') {
      // Still diving or opening: reverse from wherever it is.
      this.t = this.ctx.world.altRender ? CLOSE_S * Math.max(0, 1 - this.t / OPEN_S) : PULL_S * Math.max(0, 1 - this.t / DIVE_S);
    } else this.t = 0;
    this.setState('exit');
  }

  private finishExit(): void {
    const world = this.ctx.world;
    world.altRender = null;
    world.poseOverride = null;
    if (this.saved) { world.zoom = this.saved.zoom; world.pan.copy(this.saved.pan); world.setView(this.saved.view); world.snapCamera(); }
    world.post.uniforms.iris.value = 1;
    world.post.uniforms.fade.value = 1;
    this.saved = null; this.divePose = null;
    this.setState('off');
  }

  private setState(s: MicroState): void { this.state = s; this.onChange?.(s); }

  private configure(t: MicroTube): void {
    const v = this.ensureView();
    const U = v.U;
    const pxPerUm = (2 * U.Rpx.value) / t.objective.fovUm;
    U.pxPerUm.value = pxPerUm;
    U.R0.value = t.widthUm / 2;
    U.L.value = t.objective.fovUm * 1.2;
    U.D.value = 0;
    U.thick.value = t.thick;
    // A slight tilt from the tube's own angle (folded to plus or minus 13 degrees) so each tube sits naturally.
    const deg = ((t.axis * 180) / Math.PI) % 30;
    U.rot.value = ((deg - 15) * 0.9 * Math.PI) / 180;
    U.seed.value = ((t.x * 7919 + t.y * 104729) % 1) * 5000;
    // Depth of field: the circle of confusion grows 0.085 um per um of defocus (a thin crisp layer, the rest soft).
    U.cocPerUm.value = 0.085 * pxPerUm;
    U.focusZ.value = -0.04 * (t.widthUm / 2);
    this.imprintKey = '';
  }

  private simPhase(): number {
    const sim = this.ctx.sim;
    const cols = sim.tracker.colonies;
    if (!cols.length) return this.follower.phi;
    const lw = sim.size / 8;
    const t = this.tube;
    let best = cols[0]!; let bd = Infinity;
    for (const c of cols) {
      const d = t ? Math.hypot((c.cx + 0.5) / lw - t.x, (c.cy + 0.5) / lw - t.y) : 0;
      if (d < bd) { bd = d; best = c; }
    }
    return best.oscPhase;
  }
  private simPeriod(): number {
    const c = this.ctx.sim.tracker.colonies[0];
    return c && c.oscPeriod > 0 ? c.oscPeriod : (this.ctx.sim.params[0]?.oscPeriod ?? 120);
  }

  // ---------- per frame ----------
  update(dt: number): void {
    if (this.state === 'off' || !this.view || !this.tube) return;
    const world = this.ctx.world;
    const v = this.view;
    const U = v.U;
    const size = new THREE.Vector2();
    world.renderer.getDrawingBufferSize(size);
    if (size.x !== v.size.w || size.y !== v.size.h) { v.setSize(size.x, size.y); this.configure(this.tube); }
    this.t += dt;

    // Streaming: phase from the oscillator, velocity from the tube, displacement integrated in real time.
    const paused = this.ctx.isPaused();
    this.motion += ((paused ? 0 : 1) - this.motion) * Math.min(1, dt * 8);
    const simNow = this.ctx.sim.simSeconds;
    const rate = dt > 0 ? Math.max(0, simNow - this.lastSim) / dt : 0;
    this.lastSim = simNow;
    const phi = this.debugPhase ?? this.follower.update(dt, this.simPhase(), this.simPeriod(), rate);
    if (this.debugPhase !== null) this.follower.phi = this.debugPhase;
    const vel = this.tube.sign * this.tube.peakUm * streamFactor(phi) * this.motion;
    this.velocity = vel;
    U.vel.value = vel;
    U.D.value += vel * dt;
    if (Math.abs(U.D.value) > 2e5) U.D.value = 0;
    U.phase.value = phi;
    U.time.value += dt * this.motion;
    U.shutter.value = Math.max(1 / 240, Math.min(1 / 45, dt * 0.75));
    U.grainSeed.value = 0;

    // Transitions.
    const P = world.post.uniforms;
    if (this.state === 'enter') {
      if (this.reduce) {
        // Fade through dark, no camera move.
        if (!world.altRender) {
          P.fade.value = 1 - easeInOut(this.t / FADE_S);
          if (this.t >= FADE_S) { world.altRender = () => v.render(); U.fade.value = 0; U.iris.value = 1; this.t = 0; }
        } else {
          U.fade.value = easeInOut(this.t / FADE_S);
          if (this.t >= FADE_S) this.finishEnter();
        }
      } else if (!world.altRender) {
        const k = easeInOut(this.t / DIVE_S);
        world.poseOverride = world.lerpPose(this.saved!.pose, this.divePose!, k);
        P.iris.value = 1 - easeInOut((this.t - DIVE_S * 0.25) / (DIVE_S * 0.75));
        if (this.t >= DIVE_S) { world.altRender = () => v.render(); P.iris.value = 0; this.t = 0; }
      } else {
        const k = easeInOut(this.t / OPEN_S);
        U.iris.value = k;
        U.defocus.value = (1 - k) * 22;
        U.imprintAlpha.value = Math.max(0, (this.t / OPEN_S - 0.6) / 0.4);
        if (this.t >= OPEN_S) this.finishEnter();
      }
    } else if (this.state === 'exit') {
      if (this.reduce) {
        if (world.altRender) {
          U.fade.value = 1 - easeInOut(this.t / FADE_S);
          if (this.t >= FADE_S) { world.altRender = null; world.poseOverride = null; if (this.saved) { world.zoom = this.saved.zoom; world.pan.copy(this.saved.pan); world.setView(this.saved.view); world.snapCamera(); } P.fade.value = 0; this.t = 0; }
        } else {
          P.fade.value = easeInOut(this.t / FADE_S);
          if (this.t >= FADE_S) this.finishExit();
        }
      } else if (world.altRender) {
        const k = 1 - easeInOut(this.t / CLOSE_S);
        U.iris.value = k;
        U.defocus.value = (1 - k) * 22;
        U.imprintAlpha.value = k;
        if (this.t >= CLOSE_S) { world.altRender = null; world.poseOverride = this.divePose; P.iris.value = 0; this.t = 0; }
      } else {
        const k = easeInOut(this.t / PULL_S);
        world.poseOverride = world.lerpPose(this.divePose!, this.saved!.pose, k);
        P.iris.value = easeInOut(this.t / (PULL_S * 0.75));
        if (this.t >= PULL_S) this.finishExit();
      }
    }
    if (this.state === 'on' || world.altRender) this.drawImprint();
  }

  /** The reticle scale bar and the readout, redrawn at most 10 times a second when they change. */
  private drawImprint(): void {
    const v = this.view!; const t = this.tube!;
    const U = v.U;
    const H = v.size.h;
    const Rpx = U.Rpx.value;
    const speed = Math.abs(this.velocity);
    const shown = speed < 50 ? Math.round(speed) : Math.round(speed / 5) * 5;
    const arrow = this.velocity >= 0 ? '>>' : '<<';
    const key = `${shown}|${arrow}|${t.barUm}|${t.objective.mag}|${H}`;
    const now = performance.now();
    if (key === this.imprintKey || now - this.imprintAt < 100) return;
    this.imprintKey = key; this.imprintAt = now;
    const fs = Math.max(11, Math.round(H * 0.0158));
    const iw = Math.round(Rpx * 1.05); const ih = Math.round(fs * 4.4);
    const c = v.imprintCanvas;
    if (c.width !== iw || c.height !== ih) { c.width = iw; c.height = ih; }
    const g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, iw, ih);
    const ink = 'rgba(238, 228, 204, 0.92)';
    g.font = `500 ${fs}px "IBM Plex Mono", ui-monospace, monospace`;
    (g as unknown as { letterSpacing: string }).letterSpacing = `${(fs * 0.12).toFixed(1)}px`;
    g.textBaseline = 'middle';
    g.shadowColor = 'rgba(4, 6, 8, 0.85)'; g.shadowBlur = fs * 0.35;
    // Row 1: the scale bar with 10 minor ticks, its length in um to the right.
    const barPx = t.barUm * U.pxPerUm.value;
    const label = `${t.barUm} um`;
    const lw = g.measureText(label).width;
    const total = barPx + fs * 0.9 + lw;
    const bx = Math.round((iw - total) / 2) + 0.5; const by = Math.round(fs * 1.1) + 0.5;
    g.strokeStyle = ink; g.fillStyle = ink; g.lineWidth = Math.max(1, Math.round(fs / 14));
    g.beginPath();
    g.moveTo(bx, by); g.lineTo(bx + barPx, by);
    for (let i = 0; i <= 10; i++) {
      const x = Math.round(bx + (barPx * i) / 10) + 0.5;
      const len = i === 0 || i === 10 ? fs * 0.55 : i === 5 ? fs * 0.38 : fs * 0.22;
      g.moveTo(x, by - len); g.lineTo(x, by);
    }
    g.stroke();
    g.textAlign = 'left';
    g.fillText(label, bx + barPx + fs * 0.9, by - fs * 0.12);
    // Row 2: the readout; the arrow flips with the streaming direction.
    g.textAlign = 'center';
    g.fillText(`STREAMING ${arrow} ${shown} um/s  ·  ${t.objective.mag}x PHASE`, iw / 2, Math.round(fs * 3.0));
    v.imprint.needsUpdate = true;
    U.imprintSize.value.set(iw, ih);
    U.imprintMin.value.set(Math.round(U.center.value.x - iw / 2), Math.round(U.center.value.y + Rpx * 0.74));
  }

  dispose(): void {
    if (this.state !== 'off') this.finishExit();
    this.view?.dispose();
    this.view = null;
  }
}
