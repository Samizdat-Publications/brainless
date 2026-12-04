// One level run (PLAN M4 tasks 2 and 9): setup actions, the run with its scripted events and the
// guidance card, the level's success detector running live on the network the player sees, and the
// final judgement that feeds the medal rules and the results plate.
//
// Detectors are the registered ones (src/sim/physarum/detectors), fed the same readbacks the harness
// feeds them: D1 the density field max-pooled by 4, D2, D3 and physarum.highways the visible thickness
// at the scenario's readback size. Live numbers between readbacks come from the consolidation worker's
// detector-style measurement of every consolidation (the same grid the solver reads). Scenario levels
// step in harness order through look.runSteps (look.externalStepping), so the result does not depend
// on the clock speed the player picks.
import { hud, type Guidance, type ToolId } from '../../app/state.ts';
import { getCanvas, selectTool, setOverlay, setPulseHook, setSpeed, setToolHook, showToast } from '../../app/shell.ts';
import { screenToDish } from '../../app/tools.ts';
import { sfx } from '../../app/sfx.ts';
import { MazeFoodFx } from '../../render/level.ts';
import type { PulseSchedule } from '../../app/state.ts';
import type { Look } from '../../app/tools.ts';
import type { LiveNetwork } from '../../render/look.ts';
import { simRateFor, type SpeedId } from '../../app/speed.ts';
import type { LevelDef } from '../../data/levels/index.ts';
import { LAB_KINDS, labPulseCount, type LabKind } from '../../data/levels/lab-params.ts';
import { MetaRecorder } from '../../sim/physarum/meta-recorder.ts';
import { judgeLab, labPanels, labStatus } from './labs.ts';
import type { HighwayMap } from '../../data/maps/index.ts';
import { MAZE } from '../../data/maze.ts';
import { ColonyState } from '../../sim/physarum/colonies/tracker.ts';
import type { ConsolidateReply } from '../../sim/physarum/consolidate-client.ts';
import { detectD1, measureD1 } from '../../sim/physarum/detectors/d1.ts';
import { PROBE_D2_DEAD_ENDS, d2Options, detectD2, measureD2 } from '../../sim/physarum/detectors/d2.ts';
import { d3Options, detectD3, measureD3 } from '../../sim/physarum/detectors/d3.ts';
import { detectHighways, highwaysOptions, measureHighways } from '../../sim/physarum/detectors/highways.ts';
import type { Graph } from '../../analysis/graph.ts';
import { extractNetwork } from '../../analysis/extract.ts';
import { mazeTube, routeLabel, type MazeRouteInfo } from './maze-score.ts';
import { awardMedal, type Refs, type RunMetrics } from './medals.ts';
import type { RunRecord } from './plates.ts';

export type Kind = 'first-contact' | 'maze' | 'tokyo' | 'highways' | LabKind;
export const isLab = (k: Kind): k is LabKind => (LAB_KINDS as readonly string[]).includes(k);

/** A lab level stop: the clock holds at `step` until the player uses `tool` (the scenario then does the setup). */
interface Hold { step: number; tool: ToolId; released: boolean }

export interface RunEnv {
  kind: Kind;
  level: LevelDef;
  look: Look;
  map: HighwayMap | null;
  /** Called once with the finished record. */
  onDone: (rec: RunRecord) => void;
}

const hours = (look: Look, steps: number): number => (steps * (look.sim.params[0]?.secondsPerStep ?? 2)) / 3600;
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
/** Level 1: sim steps the network matures after D1 passes, before it is judged (1.5 sim hours at 2 s a step). */
const SETTLE_STEPS = 2700;
/** Most steps one harness-order chunk takes (a slow consolidation drops the backlog rather than queueing it). */
const PUMP_MAX = 400;
const fmt2 = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : '...');
/** Level 2: a food block snaps to an exit when the tweezers are this close to its centre (dish units, about 8 mm). */
const SNAP = 0.09;
/** Level 3: strokes of player light per run (docs/AGENCY.md). */
export const LIGHT_STROKES = 3;

export class LevelRun {
  readonly kind: Kind;
  readonly level: LevelDef;
  readonly look: Look;
  readonly map: HighwayMap | null;
  private readonly onDone: (rec: RunRecord) => void;
  readonly params: Record<string, unknown>;
  readonly startStep: number;
  readonly budget: number;
  phase: 'setup' | 'run' | 'judging' | 'done' = 'setup';
  /** Real seconds since the run started. */
  private clock = 0;
  private readClock = 0;
  private reading = false;
  private disposers: (() => void)[] = [];
  // Level 1.
  watered = false;
  private usesAtBegin = 0;
  oatsReached = 0;
  passStep: number | null = null;
  private passLive: LiveNetwork | null = null;
  // Level 2.
  foodStep: number;
  waitingFood = false;
  blocksPlaced = new Set<string>();
  private speedBeforeFood: SpeedId = '10x';
  private deadEnds: { t: number; v: number }[] = [];
  private mazePassStep: number | null = null;
  mazeLive: { ratio: number; retracted: number; connected: boolean; route: MazeRouteInfo | null } | null = null;
  // Levels 3 and 4.
  /** Level 3: strokes of light the player has painted. */
  lightUsed = 0;
  live: { tl: number; md: number; ft: number; reached: number; water: number; f1?: number } | null = null;
  // Levels 5 to 9 (lab levels).
  private readonly recorder: MetaRecorder | null = null;
  private readonly chunk: number = 0;
  readonly holds: Hold[] = [];
  waitingHold: Hold | null = null;
  private speedBeforeHold: SpeedId = '10x';
  /** Level 8: the schedule the player started (sim minutes), once started. */
  pulses: { intervalMin: number; durationMin: number; count: number } | null = null;

  constructor(env: RunEnv) {
    this.kind = env.kind; this.level = env.level; this.look = env.look; this.map = env.map; this.onDone = env.onDone;
    const run = env.look.run;
    this.params = { ...(run?.params ?? {}) };
    if (this.kind === 'highways') {
      const det = env.level.success.detectors[0]?.params ?? {};
      Object.assign(this.params, det);
    }
    this.startStep = env.look.sim.stepIndex;
    const overrides = env.level.setup.kind === 'scenario' ? env.level.setup.overrides ?? {} : {};
    this.budget = isLab(this.kind) ? num(this.params.labTicks, 6000) : num(overrides.ticks, 6000);
    this.foodStep = this.kind === 'maze' ? 2000 : 0;
    // Scenario levels step in harness order (look.runSteps), driven from frame() at the clock's rate.
    env.look.externalStepping = this.kind !== 'first-contact';
    if (env.look.consolidation) {
      const cb = (r: ConsolidateReply) => this.onConsolidation(r);
      env.look.consolidationListeners.add(cb);
      this.disposers.push(() => env.look.consolidationListeners.delete(cb));
    }
    if (this.kind === 'maze') {
      this.foodFx = new MazeFoodFx(env.look.world.scene);
      for (const b of MAZE.foodBlocks) this.foodFx.hide(b.id);
      this.foodFx.ghosts(false, this.blocksPlaced);
      setToolHook((tool, p) => this.mazeTool(tool, p));
      this.disposers.push(() => setToolHook(null));
      // The drop zone under the tweezers brightens (the block snaps to it within SNAP of its centre).
      const move = (e: PointerEvent) => {
        const c = getCanvas();
        const p = c && e.target === c ? screenToDish(env.look, c, e.clientX, e.clientY) : null;
        this.hoverBlock = p && hud.tool.value === 'tweezers' ? this.nearestOpenBlock(p)?.id ?? null : null;
      };
      window.addEventListener('pointermove', move);
      this.disposers.push(() => window.removeEventListener('pointermove', move));
    }
    if (this.kind === 'tokyo') {
      // Player agency (docs/AGENCY.md): a budget of light. Tero et al. lit the sea and lakes, and used light for
      // mountains in other runs; here the player may add LIGHT_STROKES strokes of their own to steer the network.
      setToolHook((tool) => {
        if (tool !== 'projector') return false;
        if (this.lightUsed >= LIGHT_STROKES) { showToast(`The light budget is spent: ${LIGHT_STROKES} strokes a run.`); selectTool(null); return true; }
        this.lightUsed++;
        // The stroke that spends the budget still paints (the drag holds the tool); the projector goes back on the tray.
        if (this.lightUsed >= LIGHT_STROKES) window.setTimeout(() => { if (hud.tool.value === 'projector') selectTool(null); }, 0);
        return false;
      });
      this.disposers.push(() => setToolHook(null));
    }
    if (isLab(this.kind) && run) {
      this.recorder = new MetaRecorder(run);
      this.chunk = Math.max(1, Math.round(num(this.params.labUpdateEvery, 4)));
      if (this.kind === 'diet') this.holds.push({ step: 0, tool: 'tablets', released: false });
      if (this.kind === 'ignore') {
        this.holds.push({ step: 0, tool: 'bridge', released: false });
        // Day 3 starts the fused lane as a trained piece and a naive piece (the resetLane with two inocula).
        const evs = Array.isArray(this.params.events) ? (this.params.events as Record<string, unknown>[]) : [];
        const ev = evs.find((e) => e.action === 'resetLane' && Array.isArray(e.inoculum) && e.inoculum.length > 1);
        if (ev && typeof ev.tick === 'number') this.holds.push({ step: ev.tick, tool: 'fuse', released: false });
      }
      if (this.kind === 'anticipate') {
        this.holds.push({ step: 0, tool: 'env', released: false });
        setPulseHook((s) => this.labPulses(s));
        this.disposers.push(() => setPulseHook(null));
      }
      setToolHook((tool) => this.labTool(tool));
      this.disposers.push(() => setToolHook(null));
    }
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers = [];
    this.look.externalStepping = false;
    // The dish is being left: keep its own frame loop from resuming colony updates or consolidations whose
    // GPU readbacks would still be pending when the next dish destroys this one.
    this.look.paused = true;
    if (this.phase !== 'done') this.phase = 'done';
  }

  /** Level 1 setup before the brief closes: grow the inoculum a moment, then dry it into a sclerotium. */
  async prepare(): Promise<void> {
    if (this.kind !== 'first-contact') return;
    const sim = this.look.sim;
    await this.look.runSteps(200);
    const p = sim.params[0]!;
    for (const c of sim.tracker.colonies) {
      c.state = ColonyState.SCLEROTIUM;
      c.dryness = 1;
      c.massBudget = Math.max(1, c.alive * p.scleroMassFraction);
    }
    await sim.update({ labelEverySteps: this.look.run?.labelEverySteps ?? 100 });
  }

  /** The brief is closed: the run (and its setup actions) begins. */
  begin(): void {
    this.phase = 'run';
    if (this.kind === 'first-contact') {
      setSpeed('pause');
      this.usesAtBegin = hud.toolUses.value;
      selectTool('pipette');
    } else {
      setSpeed('10x');
    }
    if (this.kind === 'tokyo' || this.kind === 'highways' || this.kind === 'haste') setOverlay('light', true);
  }

  // ---------- per frame ----------
  frame(dt: number): void {
    this.foodFx?.update(dt, this.waitingFood ? this.hoverBlock : null);
    if (this.phase !== 'run') return;
    this.clock += dt;
    const look = this.look; const sim = look.sim;
    const steps = sim.stepIndex - this.startStep;
    if (this.kind === 'first-contact') {
      if (!this.watered && hud.toolUses.value > this.usesAtBegin && hud.tool.value === 'pipette') {
        this.watered = true;
        setSpeed('10x');
      }
      this.readClock += dt;
      if (this.watered && !this.reading && this.readClock >= 0.4) { this.readClock = 0; void this.readD1(); }
      // After the pass the network keeps maturing for a sim hour and a half (tubes thicken, idle ones fade), then it is judged.
      if (this.passStep !== null && sim.stepIndex - this.passStep >= Math.min(SETTLE_STEPS, this.budget - (this.passStep - this.startStep))) { void this.finish(); return; }
    }
    if (this.kind === 'maze' && !this.waitingFood && this.blocksPlaced.size < MAZE.foodBlocks.length && sim.stepIndex >= this.foodStep) {
      // The maze is full: hold the clock before the layoutFood event until both blocks are placed.
      this.waitingFood = true;
      this.speedBeforeFood = hud.speed.value === 'pause' ? '10x' : hud.speed.value;
      look.paused = true;
      setSpeed('pause');
      selectTool('tweezers');
      this.foodFx?.ghosts(true, this.blocksPlaced);
    }
    if (isLab(this.kind) && !this.waitingHold) {
      const h = this.holds.find((x) => !x.released && x.step <= sim.stepIndex);
      if (h) {
        // The clock holds until the player uses the tool the setup needs.
        this.waitingHold = h;
        this.speedBeforeHold = hud.speed.value === 'pause' ? '10x' : hud.speed.value;
        look.paused = true;
        setSpeed('pause');
        selectTool(h.tool);
      }
    }
    if (this.look.externalStepping) this.pump(dt);
    if (steps >= this.budget && this.phase === 'run' && !this.pumping) void this.finish();
  }

  private pumping = false;
  private stepDebt = 0;
  /** Steps the sim in harness order at the clock's rate, never past the budget or a pending setup stop. */
  private pump(dt: number): void {
    const sim = this.look.sim;
    const sps = sim.params[0]?.secondsPerStep ?? 2;
    const speed = hud.speed.value;
    if (speed === 'pause' || this.waitingFood || this.waitingHold) { this.stepDebt = 0; return; }
    this.stepDebt = Math.min(Math.max(PUMP_MAX, this.chunk), this.stepDebt + (simRateFor(speed) * dt) / sps);
    if (this.pumping) return;
    let n = Math.floor(this.stepDebt);
    const left = this.startStep + this.budget - sim.stepIndex;
    n = Math.min(n, left);
    if (this.kind === 'maze' && this.blocksPlaced.size < MAZE.foodBlocks.length && sim.stepIndex < this.foodStep) n = Math.min(n, this.foodStep - sim.stepIndex);
    const hold = this.holds.find((x) => !x.released && x.step > sim.stepIndex);
    if (hold) n = Math.min(n, hold.step - sim.stepIndex);
    if (this.chunk > 1 && n < left && (!hold || n < hold.step - sim.stepIndex)) {
      // Lab levels step whole update intervals (labUpdateEvery, about the harness's GPU chunk).
      const toNext = this.chunk - (sim.stepIndex % this.chunk);
      if (n < toNext) return;
      n = toNext + Math.floor((n - toNext) / this.chunk) * this.chunk;
    }
    if (n <= 0) return;
    this.stepDebt -= n;
    this.pumping = true;
    const rec = this.recorder;
    const opts = rec ? { keepHistory: true, chunk: this.chunk, onUpdate: () => rec.push() } : { keepHistory: true };
    void this.look.runSteps(n, opts).catch((e: unknown) => console.warn('level stepping failed', e)).finally(() => { this.pumping = false; });
  }

  // ---------- level 1: D1 on the density readback ----------
  private async readD1(): Promise<void> {
    this.reading = true;
    try {
      const sim = this.look.sim;
      const step = sim.stepIndex;
      const grid = await sim.readChannelMax('density', sim.size / 4);
      const nodes = (this.params.foodNodes as [number, number][] | undefined) ?? [];
      const m = measureD1(grid, nodes, { threshold: num(this.params.d1Threshold, 0.1), snapRadius: num(this.params.d1SnapRadius, 0.02) });
      this.oatsReached = m.snapped.filter(Boolean).length === 0 ? 0 : m.connected;
      if (this.passStep === null && detectD1({ tick: step, seed: 1, data: grid.buffer as ArrayBuffer, params: this.params }).passed) {
        this.passStep = step;
        this.oatsReached = nodes.length;
        // The network the moment all five joined: the plate falls back to it if the end-of-run extraction finds no tubes.
        void this.look.analyzeNow().then((l) => { this.passLive = l; }).catch(() => {});
      }
    } catch (e) {
      console.warn('D1 readback failed', e);
    } finally {
      this.reading = false;
    }
  }

  // ---------- level 2: food blocks ----------
  private foodFx: MazeFoodFx | null = null;
  private hoverBlock: string | null = null;

  /** The unplaced block whose exit is within the snap distance of a dish point, if any. */
  private nearestOpenBlock(p: { x: number; y: number }): (typeof MAZE.foodBlocks)[number] | null {
    let best: (typeof MAZE.foodBlocks)[number] | null = null; let bd = SNAP;
    for (const b of MAZE.foodBlocks) {
      if (this.blocksPlaced.has(b.id)) continue;
      const d = Math.hypot(b.center[0] - p.x, b.center[1] - p.y);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  /** Tweezers in the maze place the food blocks at the exits (nothing else goes on this agar). */
  private mazeTool(tool: ToolId, p: { x: number; y: number }): boolean {
    if (tool !== 'tweezers') return false;
    if (!this.waitingFood) return true;
    const best = this.nearestOpenBlock(p);
    if (best) this.placeBlock(best.id);
    else showToast('Set the food block on one of the two glowing exits.');
    return true;
  }

  placeBlock(id: string): void {
    if (this.blocksPlaced.has(id)) return;
    this.blocksPlaced.add(id);
    this.foodFx?.drop(id);
    this.foodFx?.ghosts(this.waitingFood, this.blocksPlaced);
    sfx('tap');
    if (this.blocksPlaced.size >= MAZE.foodBlocks.length) {
      // Both blocks are in: the scenario's layoutFood event puts the food on the agar on the next step.
      this.waitingFood = false;
      this.foodFx?.ghosts(false, this.blocksPlaced);
      selectTool(null);
      setSpeed(this.speedBeforeFood);
    }
  }

  /** The paper's placement, if the player would rather not (the level's autoAction). */
  placeAllBlocks(): void { for (const b of MAZE.foodBlocks) this.placeBlock(b.id); }

  // ---------- lab levels: setup tools ----------
  /** The tool the waiting stop needs releases it (the scenario lays out its own setup); other tools act as usual. */
  private labTool(tool: ToolId): boolean {
    const h = this.waitingHold;
    if (!h || tool !== h.tool || tool === 'env') return false;
    this.release(h);
    return true;
  }

  private release(h: Hold): void {
    h.released = true;
    if (this.waitingHold === h) {
      this.waitingHold = null;
      if (h.tool === 'tablets') this.markTablets();
      selectTool(null);
      setSpeed(this.speedBeforeHold);
    }
  }

  /** The paper's setup, if the player would rather not (the guidance card's button). */
  releaseHold(): void {
    const h = this.waitingHold;
    if (!h) return;
    if (h.tool === 'env') { this.labPulses({ intervalMin: 60, durationMin: 10, kind: 'both', count: labPulseCount(this.level), running: true }); return; }
    this.release(h);
  }

  /** Level 6: the scenario's foods are the tablets the player set out. */
  private markTablets(): void {
    for (const f of this.look.sim.food) this.look.foodKinds.set(f.id, 'tablet');
    this.look.syncFood();
  }

  /**
   * Level 8: the environment controller's schedule goes to the trained lanes only (the control lanes are the
   * comparison), with the level's pulse count, the first pulse one interval in, at an interval of 30 to 90 min
   * (the paper's range). Taken once, while the clock waits; later changes do not reach the dish.
   */
  private labPulses(s: PulseSchedule | null): boolean {
    const h = this.waitingHold;
    if (!s || !h || h.tool !== 'env' || this.pulses) return true;
    const run = this.look.run;
    const trainedName = typeof this.params.d7Trained === 'string' ? this.params.d7Trained : 'trained';
    const lanes = run?.laneGroups.find((g) => g.name === trainedName)?.lanes ?? [];
    const intervalMin = Math.min(90, Math.max(30, s.intervalMin));
    const durationMin = Math.min(15, Math.max(5, s.durationMin));
    const count = labPulseCount(this.level);
    this.look.sim.setPulseSchedule({ interval: intervalMin * 60, duration: durationMin * 60, kind: s.kind, count, start: intervalMin * 60, lanes });
    this.pulses = { intervalMin, durationMin, count };
    this.release(h);
    return true;
  }

  // ---------- consolidations (levels 2 to 4) ----------
  private onConsolidation(r: ConsolidateReply): void {
    const m = r.measure;
    if (!m) return;
    if (m.kind === 'd2') {
      if (r.readStep >= this.foodStep) this.deadEnds.push({ t: r.readStep, v: m.deadEndMm });
      const o = d2Options(this.params);
      const peak = this.deadEnds.reduce((a, s) => Math.max(a, s.v), 0);
      const retracted = peak > 0 ? 1 - m.deadEndMm / peak : 0;
      const pathOk = m.connected && m.ratio <= o.ratio && m.alpha2 >= o.alpha2Min && m.alpha1 <= o.alpha1Max;
      const retOk = retracted >= o.retract && peak >= o.minPeakMm;
      if (pathOk && retOk && this.mazePassStep === null) this.mazePassStep = r.readStep;
      this.mazeLive = { ratio: m.ratio, retracted, connected: m.connected, route: m.connected ? mazeTube(m.graph, o.routeTolMm).route : null };
      this.lastGraph = m.graph;
    } else {
      this.live = { tl: m.score.tl, md: m.score.md, ft: m.score.ft, reached: m.reached, water: m.waterFraction, ...(m.similarity ? { f1: m.similarity.f1 } : {}) };
    }
  }

  // ---------- guidance (narrates the science as it happens) ----------
  guidance(endNow: () => void): Guidance {
    const look = this.look; const sim = look.sim;
    const steps = sim.stepIndex - this.startStep;
    const h = hours(look, steps);
    const end = { label: 'End the run and see the results', run: endNow };
    if (this.phase === 'judging' || this.phase === 'done') return { phase: 'MEASURING', line: isLab(this.kind) ? 'Reading every trial off the dish and scoring it the way the paper did.' : 'Reading the network off the dish and scoring it the way the paper did.' };
    if (isLab(this.kind)) {
      const st = labStatus(this.kind, look.sim, look.run?.laneGroups ?? [], this.params, steps);
      const w = this.waitingHold;
      if (w) return { phase: st.waitPhase ?? 'SET UP', line: st.waitLine ?? 'The clock waits for the setup.', action: { label: st.waitAction ?? 'Set it up as in the paper', run: () => this.releaseHold() } };
      if (this.kind === 'anticipate' && this.pulses) st.line = st.line.replace('{interval}', String(this.pulses.intervalMin));
      return { phase: st.phase, line: st.line, action: end };
    }
    switch (this.kind) {
      case 'first-contact': {
        const c = sim.tracker.colonies[0];
        if (!this.watered) return { phase: 'SCLEROTIUM', line: 'A dry orange crust, not dead, waiting. Pick up the pipette and drip water on it. The clock waits for you.', action: { label: 'Pick up the pipette', run: () => selectTool('pipette') } };
        if (c && c.state === ColonyState.SCLEROTIUM) return { phase: 'STILL DORMANT', line: 'The water missed the crust. Drag the pipette right across it.', action: { label: 'Pick up the pipette', run: () => selectTool('pipette') } };
        if (c && c.state === ColonyState.REVIVING) return { phase: 'REVIVING', line: 'Water reached it. The crust is softening back into a moving plasmodium.', action: end };
        if (this.passStep !== null) return { phase: 'NETWORK', line: `All five oats joined at hour ${hours(look, this.passStep - this.startStep).toFixed(1)}. Now busy tubes thicken and idle ones fade.`, action: end };
        if (this.oatsReached <= 1) return { phase: 'FORAGING', line: 'A fan-shaped front spreads over the agar. It smells food only once it is close.', action: end };
        return { phase: 'LINKING FOOD', line: `${this.oatsReached} of 5 oats joined. Behind the front the sheet is breaking up into tubes.`, action: end };
      }
      case 'maze': {
        if (this.waitingFood) return { phase: 'FOOD AT THE EXITS', line: `The maze is full. Pick up a food block with the tweezers and drop it on each glowing exit (${this.blocksPlaced.size} of 2 placed).`, action: { label: 'Place them as in the paper', run: () => this.placeAllBlocks() } };
        if (sim.stepIndex < this.foodStep) return { phase: 'FILLING THE MAZE', line: `Hour ${h.toFixed(1)}. The pieces spread down every corridor and fuse into one organism.`, action: end };
        const ml = this.mazeLive;
        const hf = hours(look, sim.stepIndex - this.foodStep);
        if (!ml) return { phase: 'FOOD IN', line: 'Both blocks are in. Tubes that carry the flow between them start to thicken.', action: end };
        const via = ml.route ? `through ${routeLabel(ml.route)}, ${ml.route.paperMm} mm in the paper (shortest ${ml.route.shortestMm})` : '';
        if (this.mazePassStep !== null) return { phase: 'ONE TUBE', line: `Hour ${hf.toFixed(1)} after the food: one tube ${via}. The dead ends are gone.`, action: end };
        return { phase: 'PRUNING', line: `Hour ${hf.toFixed(1)} after the food. Dead ends ${Math.round(ml.retracted * 100)}% emptied; the tube between the blocks ${ml.connected && ml.route ? `runs ${via}` : 'has not joined them yet'}.`, action: end };
      }
      case 'tokyo':
      case 'highways': {
        const lv = this.live;
        const n = this.kind === 'tokyo' ? 36 : this.map?.nodes.length ?? 0;
        if (!lv) return { phase: 'SPREADING', line: `Hour ${h.toFixed(1)}. The plasmodium spreads over the land from ${this.kind === 'tokyo' ? 'Tokyo' : 'the capital'} and keeps off the light.${this.kind === 'tokyo' ? ` You may lay ${LIGHT_STROKES - this.lightUsed} more strokes of light with the projector, as mountains it must go round.` : ''}`, action: end };
        const left = LIGHT_STROKES - this.lightUsed;
        const tail = this.kind === 'highways' && lv.f1 !== undefined ? `, motorway match ${fmt2(lv.f1)}` : this.kind === 'tokyo' ? `. Light strokes left: ${left} of ${LIGHT_STROKES}` : '';
        if (steps >= this.budget * 0.85) return { phase: 'CONVERGED', line: `Hour ${h.toFixed(1)}. ${lv.reached} of ${n} linked. TL ${fmt2(lv.tl)}, MD ${fmt2(lv.md)}, FT ${fmt2(lv.ft)}${tail}.`, action: end };
        return { phase: 'CONSOLIDATION', line: `Hour ${h.toFixed(1)}. Tubes with flow thicken, the rest are pruned. ${lv.reached} of ${n} linked, TL ${fmt2(lv.tl)}${tail}.`, action: end };
      }
    }
  }

  // ---------- judgement ----------
  async finish(): Promise<void> {
    if (this.phase === 'judging' || this.phase === 'done') return;
    this.phase = 'judging';
    setSpeed('pause');
    const look = this.look; const sim = look.sim;
    look.paused = true;
    while (this.pumping) await new Promise((r) => setTimeout(r, 30));
    await look.consolidation?.settle();
    const step = sim.stepIndex;
    const simHours = hours(look, step - this.startStep);
    const used = (step - this.startStep) / this.budget;
    let metrics: RunMetrics = {};
    let graph: Graph | null = null;
    const rec: Partial<RunRecord> = {};
    let refs: Refs = this.level.refs ?? {};
    try {
      if (this.kind === 'first-contact') {
        while (this.reading) await new Promise((r) => setTimeout(r, 30));
        if (this.passStep === null && this.watered) await this.readD1();
        const end = await look.analyzeNow();
        // E3/E4: if the end-of-run extraction finds no joined network but D1 passed, the plate shows (and TL
        // measures) the network as it was when all five oats joined, rather than "5 of 5 joined" over an empty panel.
        const live = end && (end.score.connected || !this.passLive?.score.connected) ? end : this.passLive;
        rec.networkAt = live === this.passLive && this.passStep !== null ? hours(look, this.passStep - this.startStep) : undefined;
        graph = live?.graph ?? null;
        const pass = this.passStep !== null;
        // TL only means something for a network that joins every oat.
        const tl = live && live.score.connected ? live.score.tl : Number.NaN;
        metrics = { pass, oatsReached: pass ? 5 : this.oatsReached, budgetFraction: pass ? (this.passStep! - this.startStep) / this.budget : used, 'net.tl': tl, 'net.connected': live?.score.connected ?? false };
        rec.oatsReached = pass ? 5 : this.oatsReached;
        if (pass) rec.joinedHour = hours(look, this.passStep! - this.startStep);
      } else if (isLab(this.kind)) {
        const meta = this.recorder!.meta();
        const j = judgeLab(this.kind, meta, this.params);
        metrics = j.metrics;
        const live = await look.analyzeNow().catch(() => null);
        rec.lab = { ...j.lab, panels: labPanels(j.lab.lanes, meta, live?.graph ?? null) };
        console.info(`[level] ${this.kind}`, j.lab.detail);
      } else {
        const run = look.run!;
        const th = await sim.readThickness(run.readbackDiv, run.readbackMax);
        const input = { tick: step, seed: 1, data: th.grid.buffer as ArrayBuffer, params: this.params };
        if (this.kind === 'maze') {
          if (step >= this.foodStep) this.deadEnds.push({ t: step, v: measureD2(th.grid, d2Options(this.params)).deadEndMm });
          const res = detectD2({ ...input, meta: { probes: { [PROBE_D2_DEAD_ENDS]: this.deadEnds } } });
          const peak = this.deadEnds.reduce((a, s) => Math.max(a, s.v), 0);
          const m = measureD2(th.grid, d2Options(this.params), peak);
          if (res.passed && this.mazePassStep === null) this.mazePassStep = step;
          const routes = !m.connected ? 0 : 1 + (this.alpha1Survives(th.grid) ? 1 : 0);
          const hoursAfterFood = res.passed && this.mazePassStep !== null ? hours(look, this.mazePassStep - this.foodStep) : Number.NaN;
          metrics = { pass: res.passed, 'maze.pathRatio': m.ratio, 'maze.deadEndRetracted': m.retracted, 'maze.hoursAfterFood': hoursAfterFood, 'maze.routes': routes };
          // The plate draws the network extracted from this same readback, and the tube D2 scored on it.
          const o = d2Options(this.params);
          const w = Math.round(Math.sqrt(th.grid.length));
          const g = extractNetwork(th.grid, w, w, MAZE.foodNodes.map(([x, y]) => ({ x, y, r: o.foodRadius })), { threshold: o.threshold, thresholdLow: o.thresholdLow, ...(o.extract ?? {}) });
          const tube = mazeTube(g, o.routeTolMm);
          rec.maze = { pathMm: m.pathMm, optimalMm: m.optimalMm, ratio: m.ratio, retracted: m.retracted, hoursAfterFood, routes, peakMm: m.peakDeadEndMm, route: tube.route, tube: tube.path };
          graph = g;
          console.info('[level] D2', res.detail);
        } else if (this.kind === 'tokyo') {
          const res = detectD3(input);
          const m = measureD3(th.grid, d3Options(this.params));
          graph = m.graph;
          metrics = { pass: res.passed, 'net.tl': m.score.tl, 'net.md': m.score.md, 'net.ft': m.score.ft, 'net.connected': m.score.connected, water: m.waterFraction, oatsReached: m.reached };
          rec.reached = m.reached; rec.water = m.waterFraction; rec.lightStrokes = this.lightUsed;
          console.info('[level] D3', res.detail);
        } else {
          const map = this.map!;
          const res = detectHighways(input);
          const m = measureHighways(th.grid, map, highwaysOptions(this.params));
          graph = m.graph;
          metrics = { pass: res.passed, 'net.tl': m.score.tl, 'net.md': m.score.md, 'net.ft': m.score.ft, 'net.connected': m.score.connected, water: m.waterFraction, oatsReached: m.reached, 'similarity.f1': m.similarity.f1 };
          rec.reached = m.reached; rec.water = m.waterFraction; rec.similarity = m.similarity.f1;
          refs = { ...refs, 'real.tl': map.roads.metrics.tl, 'real.md': map.roads.metrics.md, 'real.ft': map.roads.metrics.ft };
          console.info('[level] highways', res.detail);
        }
      }
    } catch (e) {
      console.warn('level judgement failed', e);
      metrics = { ...metrics, pass: false };
    }
    if (this.kind === 'maze' && !graph) graph = this.lastGraph;
    const medal = awardMedal(this.level, metrics, refs);
    this.phase = 'done';
    this.onDone({ levelId: this.level.id, simHours, pass: metrics.pass === true, metrics, graph, medal, ...rec });
  }

  private lastGraph: Graph | null = null;

  /** A second route through alpha1 survives when visible tube covers most of its centreline. */
  private alpha1Survives(grid: Float32Array): boolean {
    const o = d2Options(this.params);
    const w = Math.round(Math.sqrt(grid.length));
    const tol = o.routeTolMm / MAZE.mmPerUnit;
    const path = MAZE.routes.alpha1.path;
    let n = 0; let on = 0;
    for (let k = 1; k < path.length; k++) {
      const [ax, ay] = path[k - 1]!; const [bx, by] = path[k]!;
      const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.004));
      for (let j = 0; j < m; j++) {
        const x = ax + (bx - ax) * (j / m); const y = ay + (by - ay) * (j / m);
        n++;
        const r = Math.ceil(tol * w);
        let hit = false;
        for (let dy = -r; dy <= r && !hit; dy++) for (let dx = -r; dx <= r; dx++) {
          const gx = Math.floor(x * w) + dx; const gy = Math.floor(y * w) + dy;
          if (gx >= 0 && gy >= 0 && gx < w && gy < w && (grid[gy * w + gx] ?? 0) >= o.threshold) { hit = true; break; }
        }
        if (hit) on++;
      }
    }
    return n > 0 && on / n >= 0.7;
  }

  /** Keeps the latest maze graph for the plate (from the worker's measure). */
  noteGraph(g: Graph | null): void { if (g) this.lastGraph = g; }
}
