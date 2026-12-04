// One physarum run built from scenario params: the sim, its layout, inoculum, food, painters, timed
// events and the consolidator. The harness scenario kind (scenario.ts) and the look build
// (render/look.ts, presets maze and tokyo) both build their dish through this class, so a look preset
// that points at qa/scenarios/<name>.json runs the same setup the detectors judge.
//
// params: see the header of scenario.ts (fieldSize, capacity, secondsPerStep, strain, overrides,
// inoculum, food, paint, humidity, labelThreshold, labelEverySteps, events, layout, consolidate,
// readbackDiv, readbackPool). Readback, probes and detector bookkeeping stay in scenario.ts.

import type { FieldPainter } from '../../core/fields/ops.ts';
import { PhysarumSim, BITTER_VALUE, type Inoculum, type BitterKind, type LaneInoculum, type PulseSchedule } from './sim.ts';
import { defaultParams, withOverrides, PARAM_DEFS, type ParamDef, type Params } from './params.ts';
import type { SetHEntry } from './detectors/meta.ts';
import { loadLayout, mazeCorridorInoculum, type Layout } from './layouts.ts';
import { Consolidator, type ConsolidateOptions } from './consolidate.ts';

export const PHYSARUM_KIND = 'physarum';
export const DOWNSAMPLE = 4;

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function num(o: Readonly<Record<string, unknown>>, key: string, def?: number): number {
  const v = o[key];
  if (v === undefined && def !== undefined) return def;
  if (!isNum(v)) throw new Error(`${PHYSARUM_KIND}: ${key} must be a number`);
  return v;
}

export function numArray(v: unknown, len: number, what: string): number[] {
  if (!Array.isArray(v) || v.length !== len || !v.every(isNum)) throw new Error(`${PHYSARUM_KIND}: ${what} must be ${len} numbers`);
  return v as number[];
}

export interface ScenarioEvent {
  tick: number;
  action: 'cut' | 'paint' | 'addFood' | 'water' | 'setHumidity' | 'setH' | 'layoutFood' | 'resetLane' | 'bitterBridge' | 'pulses' | 'fuse';
  raw: Record<string, unknown>;
}

const ACTIONS = new Set(['cut', 'paint', 'addFood', 'water', 'setHumidity', 'setH', 'layoutFood', 'resetLane', 'bitterBridge', 'pulses', 'fuse']);

function parseEvents(v: unknown): ScenarioEvent[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`${PHYSARUM_KIND}: events must be an array`);
  const out = v.map((e: unknown, i): ScenarioEvent => {
    if (!isObj(e) || !(Number.isSafeInteger(e.tick) && (e.tick as number) >= 0) || typeof e.action !== 'string' || !ACTIONS.has(e.action)) {
      throw new Error(`${PHYSARUM_KIND}: events[${i}] needs an integer tick >= 0 and an action in ${[...ACTIONS].join(', ')}`);
    }
    return { tick: e.tick as number, action: e.action as ScenarioEvent['action'], raw: e };
  });
  return out.sort((a, b) => a.tick - b.tick);
}

/** resetLane inocula: { x, y, radius, agents, h? } with h a number or "carry" (dish units of the lane). */
function parseLaneInocula(v: unknown): LaneInoculum[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error(`${PHYSARUM_KIND}: resetLane.inoculum must be a non-empty list`);
  return v.map((o: unknown): LaneInoculum => {
    if (!isObj(o)) throw new Error(`${PHYSARUM_KIND}: resetLane.inoculum entries must be objects`);
    const h = o.h === undefined || o.h === 'carry' ? 'carry' : num(o, 'h');
    return { x: num(o, 'x'), y: num(o, 'y'), radius: num(o, 'radius'), agents: Math.round(num(o, 'agents')), h };
  });
}

/** A bitter bridge: { x0, y0, x1, y1, halfWidth, kind? = "quinine" } in dish units of a lane. */
function parseBridge(o: Record<string, unknown>): { x0: number; y0: number; x1: number; y1: number; hw: number; kind: BitterKind } {
  const kind = (o.kind ?? 'quinine') as string;
  if (!(kind in BITTER_VALUE)) throw new Error(`${PHYSARUM_KIND}: bridge kind must be one of ${Object.keys(BITTER_VALUE).join(', ')}`);
  return { x0: num(o, 'x0'), y0: num(o, 'y0'), x1: num(o, 'x1'), y1: num(o, 'y1'), hw: num(o, 'halfWidth'), kind: kind as BitterKind };
}

function parsePulses(o: Record<string, unknown>): PulseSchedule {
  const kind = (o.kind ?? 'both') as string;
  if (kind !== 'cold' && kind !== 'dry' && kind !== 'both') throw new Error(`${PHYSARUM_KIND}: pulses.kind must be cold, dry or both`);
  const lanes = o.lanes === undefined ? undefined : (o.lanes as unknown[]).map((l) => { if (!Number.isInteger(l)) throw new Error(`${PHYSARUM_KIND}: pulses.lanes must be integers`); return l as number; });
  return {
    interval: num(o, 'interval'), duration: num(o, 'duration'), kind, count: num(o, 'count', 0), start: num(o, 'start', 0),
    ...(lanes ? { lanes } : {}),
    ...(o.coldTemperature !== undefined ? { coldTemperature: num(o, 'coldTemperature') } : {}),
    ...(o.dryHumidity !== undefined ? { dryHumidity: num(o, 'dryHumidity') } : {}),
  };
}

function lanesOf(v: unknown, what: string): number[] {
  if (v === undefined) return [0];
  if (!Array.isArray(v) || !v.every((l) => Number.isInteger(l) && (l as number) >= 0)) throw new Error(`${PHYSARUM_KIND}: ${what} must list lanes`);
  return v as number[];
}

function listOf(v: unknown, what: string): Record<string, unknown>[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every(isObj)) throw new Error(`${PHYSARUM_KIND}: ${what} must be a list of objects`);
  return v;
}

export function parsePainter(o: Record<string, unknown>): FieldPainter {
  const p = isObj(o.painter) ? o.painter : o;
  if (typeof p.channel !== 'string' || !isObj(p.shape) || !isNum(p.value) || typeof p.mode !== 'string') {
    throw new Error(`${PHYSARUM_KIND}: painter needs channel, shape, value and mode`);
  }
  return p as unknown as FieldPainter;
}

/** A named set of lanes that share a setup (laneGroups): trials of one condition run side by side. */
export interface LaneGroup { name: string; lanes: number[] }

/** Parameters a lane group may override: GPU parameters and CPU-side ones read per lane. */
const LANE_KEYS = new Set<string>((PARAM_DEFS as readonly ParamDef[]).filter((d) => d.gpu || d.perLane).map((d) => d.key));

function parseInoculum(v: unknown, required = true): Inoculum[] {
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  if (list.length === 0 && required) throw new Error(`${PHYSARUM_KIND}: inoculum is required`);
  return list.flatMap((o: unknown): Inoculum[] => {
    if (!isObj(o)) throw new Error(`${PHYSARUM_KIND}: inoculum entries must be objects`);
    if (o.layout === 'corridors') return mazeCorridorInoculum(o);
    return [{ x: num(o, 'x'), y: num(o, 'y'), radius: num(o, 'radius'), agents: Math.round(num(o, 'agents')) }];
  });
}

export class PhysarumRun {
  readonly sim: PhysarumSim;
  readonly params: Readonly<Record<string, unknown>>;
  readonly layout: Layout | null;
  readonly dishMm: number;
  readonly labelEverySteps: number;
  readonly readbackDiv: number;
  readonly readbackMax: boolean;
  /** Solver pick weight per food, in sim.food order. */
  readonly foodWeights: number[] = [];
  readonly consolidator: Consolidator | null;
  /** setH events applied so far (meta). */
  readonly setHLog: SetHEntry[] = [];
  /** Lane groups (laneGroups param), empty for ordinary one-dish runs. */
  readonly laneGroups: LaneGroup[] = [];
  private readonly gpuEvents: ScenarioEvent[];
  private readonly cpuEvents: ScenarioEvent[];

  constructor(device: GPUDevice, p: Readonly<Record<string, unknown>>, seed: number) {
    this.params = p;
    this.layout = loadLayout(p.layout);
    const size = num(p, 'fieldSize', 1024);
    const capacity = num(p, 'capacity', 1_000_000);
    this.dishMm = num(p, 'dishMm', this.layout?.dishMm ?? 90);
    this.labelEverySteps = num(p, 'labelEverySteps', 100);
    const strain = p.strain ?? 'default';
    if (strain !== 'default') throw new Error(`${PHYSARUM_KIND}: unknown strain "${String(strain)}" (only "default" in M1)`);
    const { params, unknown } = withOverrides(defaultParams(), isObj(p.overrides) ? p.overrides : undefined);
    if (unknown.length) throw new Error(`${PHYSARUM_KIND}: unknown or non-numeric overrides: ${unknown.join(', ')}`);
    if (p.secondsPerStep !== undefined) params.secondsPerStep = num(p, 'secondsPerStep');

    const lanes = num(p, 'lanes', 1);
    if (!Number.isInteger(lanes) || lanes < 1 || lanes > 11) throw new Error(`${PHYSARUM_KIND}: lanes (per side) must be an integer 1 to 11`);
    this.sim = new PhysarumSim(device, {
      size, capacity, seed, params, humidity: num(p, 'humidity', 0.8), lanes,
      ...(p.labelThreshold !== undefined ? { labelThreshold: num(p, 'labelThreshold') } : {}),
    });
    const groups = this.parseLaneGroups(p, lanes * lanes);
    const template = isObj(p.laneTemplate) ? p.laneTemplate : {};
    if (p.laneTemplate !== undefined && !isObj(p.laneTemplate)) throw new Error(`${PHYSARUM_KIND}: laneTemplate must be an object`);
    const inocula = parseInoculum(p.inoculum, groups.length === 0);
    for (const g of groups) {
      const tIno = parseInoculum(g.raw.inoculum ?? template.inoculum);
      for (const lane of g.lanes) for (const ino of tIno) inocula.push({ ...ino, lane });
    }
    this.sim.seedInoculum(inocula);
    for (const g of groups) {
      this.laneGroups.push({ name: g.name, lanes: g.lanes });
      const food = [...listOf(template.food, 'laneTemplate.food'), ...listOf(g.raw.food, `laneGroups.${g.name}.food`)];
      const paint = [...listOf(template.paint, 'laneTemplate.paint'), ...listOf(g.raw.paint, `laneGroups.${g.name}.paint`)];
      const bridges = [...listOf(template.bridges, 'laneTemplate.bridges'), ...listOf(g.raw.bridges, `laneGroups.${g.name}.bridges`)].map(parseBridge);
      for (const lane of g.lanes) {
        if (Object.keys(g.overrides).length > 0) this.sim.setLaneParams(lane, g.overrides);
        for (const f of food) this.addFood(num(f, 'x'), num(f, 'y'), num(f, 'radius'), num(f, 'P'), num(f, 'C'), num(f, 'weight', 1), lane, num(f, 'quality', 1));
        for (const pt of paint) this.sim.paintLane(lane, parsePainter(pt));
        for (const b of bridges) this.sim.addBitterBridge(b.x0, b.y0, b.x1, b.y1, b.hw, b.kind, lane);
      }
    }
    // laneFood: [{ lanes: [...], food: [...] }], extra food per lane in dish units (setups that vary across a group).
    for (const [i, lf] of listOf(p.laneFood, 'laneFood').entries()) {
      if (!Array.isArray(lf.lanes) || !lf.lanes.every((l) => Number.isInteger(l) && (l as number) >= 0 && (l as number) < lanes * lanes)) {
        throw new Error(`${PHYSARUM_KIND}: laneFood[${i}].lanes must list lanes 0 to ${lanes * lanes - 1}`);
      }
      for (const lane of lf.lanes as number[]) {
        for (const f of listOf(lf.food, `laneFood[${i}].food`)) this.addFood(num(f, 'x'), num(f, 'y'), num(f, 'radius'), num(f, 'P'), num(f, 'C'), num(f, 'weight', 1), lane, num(f, 'quality', 1));
      }
    }
    if (this.layout) {
      for (const pt of this.layout.painters) this.sim.paint(pt);
      for (const f of this.layout.food) this.addFood(f.x, f.y, f.radius, f.P, f.C, f.weight);
    }
    if (p.food !== undefined) {
      if (!Array.isArray(p.food)) throw new Error(`${PHYSARUM_KIND}: food must be an array`);
      for (const f of p.food) {
        if (!isObj(f)) throw new Error(`${PHYSARUM_KIND}: food entries must be objects`);
        this.addFood(num(f, 'x'), num(f, 'y'), num(f, 'radius'), num(f, 'P'), num(f, 'C'), num(f, 'weight', 1), 0, num(f, 'quality', 1));
      }
    }
    if (p.paint !== undefined) {
      if (!Array.isArray(p.paint)) throw new Error(`${PHYSARUM_KIND}: paint must be an array`);
      for (const pt of p.paint) {
        if (!isObj(pt)) throw new Error(`${PHYSARUM_KIND}: paint entries must be objects`);
        this.sim.paint(parsePainter(pt));
      }
    }
    const events = parseEvents(p.events);
    for (const e of events) this.validateEvent(e);
    this.gpuEvents = events.filter((e) => e.action !== 'setH');
    this.cpuEvents = events.filter((e) => e.action === 'setH');
    this.readbackDiv = num(p, 'readbackDiv', DOWNSAMPLE);
    this.readbackMax = p.readbackPool !== 'mean';
    if (p.consolidate !== undefined) {
      if (!isObj(p.consolidate)) throw new Error(`${PHYSARUM_KIND}: consolidate must be an object`);
      this.consolidator = new Consolidator(this.consolidateOptions(), seed);
    } else {
      this.consolidator = null;
    }
  }

  /** The consolidator options of this run (scenario options plus readback and food weights). */
  consolidateOptions(): ConsolidateOptions {
    const c = (isObj(this.params.consolidate) ? this.params.consolidate : {}) as ConsolidateOptions;
    return { ...c, readbackDiv: this.readbackDiv, readbackMax: this.readbackMax, foodWeights: this.foodWeights };
  }

  /**
   * laneGroups: [{ name, lanes: [lane, ...], overrides?, inoculum?, food?, paint? }]. Each listed lane gets the
   * laneTemplate's inoculum, food and paint plus the group's own (all in dish units of the lane, 0..1 across its
   * tile) and the group's overrides (GPU parameters and the perLane CPU ones: other CPU-side dynamics are shared by every lane).
   */
  private parseLaneGroups(p: Readonly<Record<string, unknown>>, laneTotal: number): { name: string; lanes: number[]; overrides: Partial<Params>; raw: Record<string, unknown> }[] {
    if (p.laneGroups === undefined) return [];
    if (!Array.isArray(p.laneGroups)) throw new Error(`${PHYSARUM_KIND}: laneGroups must be an array`);
    const used = new Set<number>();
    return p.laneGroups.map((g: unknown, i) => {
      if (!isObj(g) || typeof g.name !== 'string' || !Array.isArray(g.lanes)) throw new Error(`${PHYSARUM_KIND}: laneGroups[${i}] needs a name and a lanes list`);
      const lanes = g.lanes.map((l: unknown) => {
        if (!Number.isInteger(l) || (l as number) < 0 || (l as number) >= laneTotal || used.has(l as number)) {
          throw new Error(`${PHYSARUM_KIND}: laneGroups[${i}] lane ${String(l)} is out of range or used twice`);
        }
        used.add(l as number);
        return l as number;
      });
      const ov = isObj(g.overrides) ? g.overrides : {};
      const { params: full, unknown } = withOverrides(defaultParams(), ov);
      const bad = [...unknown, ...Object.keys(ov).filter((k) => !LANE_KEYS.has(k) && !unknown.includes(k))];
      if (bad.length) throw new Error(`${PHYSARUM_KIND}: laneGroups[${i}] overrides must be known per-lane parameters (GPU or perLane): ${bad.join(', ')}`);
      const overrides = Object.fromEntries(Object.keys(ov).map((k) => [k, full[k as keyof Params]])) as Partial<Params>;
      return { name: g.name, lanes, overrides, raw: g };
    });
  }

  addFood(x: number, y: number, radius: number, P: number, C: number, weight = 1, lane = 0, quality = 1): number {
    const id = this.sim.addFood(x, y, radius, P, C, lane, quality);
    this.foodWeights.push(weight);
    return id;
  }

  private validateEvent(e: ScenarioEvent): void {
    const r = e.raw;
    switch (e.action) {
      case 'cut': numArray(r.capsule, 5, 'cut.capsule'); break;
      case 'paint': parsePainter(r); break;
      case 'addFood': for (const k of ['x', 'y', 'radius', 'P', 'C']) num(r, k); break;
      case 'water': numArray(r.circle, 3, 'water.circle'); if (r.value !== undefined) num(r, 'value'); break;
      case 'setHumidity': num(r, 'value'); break;
      case 'setH': numArray(r.line, 4, 'setH.line'); num(r, 'hLeft'); num(r, 'hRight'); break;
      case 'layoutFood': if (!this.layout) throw new Error(`${PHYSARUM_KIND}: layoutFood needs a layout`); break;
      case 'resetLane': lanesOf(r.lanes, 'resetLane.lanes'); parseLaneInocula(r.inoculum); if (r.restHours !== undefined) num(r, 'restHours'); break;
      case 'bitterBridge': lanesOf(r.lanes, 'bitterBridge.lanes'); parseBridge(r); break;
      case 'pulses': if (r.stop !== true) parsePulses(r); break;
      case 'fuse': numArray(r.a, 2, 'fuse.a'); numArray(r.b, 2, 'fuse.b'); break;
    }
  }

  private applyGpuEvent(e: ScenarioEvent): void {
    const r = e.raw;
    const sim = this.sim;
    switch (e.action) {
      case 'cut': {
        const [x0, y0, x1, y1, rad] = numArray(r.capsule, 5, 'cut.capsule') as [number, number, number, number, number];
        sim.cut(x0, y0, x1, y1, rad);
        break;
      }
      case 'paint': sim.paint(parsePainter(r)); break;
      case 'addFood': this.addFood(num(r, 'x'), num(r, 'y'), num(r, 'radius'), num(r, 'P'), num(r, 'C'), num(r, 'weight', 1)); break;
      case 'layoutFood': for (const f of this.layout?.laterFood ?? []) this.addFood(f.x, f.y, f.radius, f.P, f.C, f.weight); break;
      case 'water': {
        const [x, y, rad] = numArray(r.circle, 3, 'water.circle') as [number, number, number];
        sim.paint({ channel: 'humidity', shape: { circle: [x, y, rad] }, value: num(r, 'value', 1), mode: 'max' });
        break;
      }
      case 'setHumidity': sim.paint({ channel: 'humidity', shape: { circle: [0.5, 0.5, 2] }, value: num(r, 'value'), mode: 'set' }); break;
      case 'setH': break;
      case 'resetLane': {
        const inocula = parseLaneInocula(r.inoculum);
        for (const lane of lanesOf(r.lanes, 'resetLane.lanes')) sim.resetLane(lane, inocula, num(r, 'restHours', 0));
        break;
      }
      case 'bitterBridge': {
        const b = parseBridge(r);
        for (const lane of lanesOf(r.lanes, 'bitterBridge.lanes')) sim.addBitterBridge(b.x0, b.y0, b.x1, b.y1, b.hw, b.kind, lane);
        break;
      }
      case 'pulses': sim.setPulseSchedule(r.stop === true ? null : parsePulses(r)); break;
      case 'fuse': {
        const [ax, ay] = numArray(r.a, 2, 'fuse.a') as [number, number];
        const [bx, by] = numArray(r.b, 2, 'fuse.b') as [number, number];
        sim.fusePlasmodia(ax, ay, bx, by, num(r, 'hours', 2));
        break;
      }
    }
  }

  /** Applies every GPU event due at the sim's current step (after exactly `tick` steps). Returns how many. */
  applyDueGpuEvents(): number {
    let n = 0;
    while (this.gpuEvents.length > 0 && (this.gpuEvents[0]?.tick ?? Infinity) <= this.sim.stepIndex) {
      const e = this.gpuEvents.shift();
      if (e) { this.applyGpuEvent(e); n++; }
    }
    return n;
  }

  /**
   * Moves the first pending GPU event with this action to `tick` (not before the current step), keeping the
   * schedule in order. Returns false when no such event is pending. Level 2 uses it when the player puts
   * the food blocks in before the scenario's hour (docs/AGENCY.md).
   */
  retimeEvent(action: ScenarioEvent['action'], tick: number): boolean {
    const i = this.gpuEvents.findIndex((e) => e.action === action);
    if (i < 0) return false;
    const [e] = this.gpuEvents.splice(i, 1);
    const moved = { ...e!, tick: Math.max(this.sim.stepIndex, Math.round(tick)) };
    const j = this.gpuEvents.findIndex((x) => x.tick > moved.tick);
    this.gpuEvents.splice(j < 0 ? this.gpuEvents.length : j, 0, moved);
    return true;
  }

  /** Steps until the next GPU event (Infinity when none is left). Step no further than this before applyDueGpuEvents. */
  stepsToNextEvent(): number {
    const next = this.gpuEvents[0]?.tick;
    const ev = next === undefined ? Infinity : Math.max(0, next - this.sim.stepIndex);
    // Pulses switch at the start of a step batch: apply what is due now, then stop at the next switch too.
    this.sim.syncPulses();
    const pb = this.sim.stepsToPulseBoundary();
    return Math.min(ev, pb > 0 ? pb : Infinity);
  }

  /** Applies setH events whose tick lies strictly before the current step (call after sim.update()). */
  applyDueCpuEvents(): void {
    while (this.cpuEvents.length > 0 && (this.cpuEvents[0]?.tick ?? Infinity) < this.sim.stepIndex) {
      const e = this.cpuEvents.shift();
      if (e) this.applySetH(e);
    }
  }

  private applySetH(e: ScenarioEvent): void {
    const [x0, y0, x1, y1] = numArray(e.raw.line, 4, 'setH.line') as [number, number, number, number];
    const hLeft = num(e.raw, 'hLeft');
    const hRight = num(e.raw, 'hRight');
    const lw = this.sim.size / 8; // label grid width
    const entry: SetHEntry = { t: this.sim.stepIndex, hLeft, hRight, assigned: [] };
    for (const c of this.sim.tracker.colonies) {
      const cx = c.cx / lw;
      const cy = c.cy / lw;
      const cross = (x1 - x0) * (cy - y0) - (y1 - y0) * (cx - x0);
      const side = cross > 0 ? 'left' : 'right';
      c.h = side === 'left' ? hLeft : hRight;
      entry.assigned.push({ id: c.id, h: c.h, side });
    }
    this.setHLog.push(entry);
  }

  destroy(): void {
    this.sim.destroy();
  }
}
