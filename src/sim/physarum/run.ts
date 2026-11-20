// One physarum run built from scenario params: the sim, its layout, inoculum, food, painters, timed
// events and the consolidator. The harness scenario kind (scenario.ts) and the look build
// (render/look.ts, presets maze and tokyo) both build their dish through this class, so a look preset
// that points at qa/scenarios/<name>.json runs the same setup the detectors judge.
//
// params: see the header of scenario.ts (fieldSize, capacity, secondsPerStep, strain, overrides,
// inoculum, food, paint, humidity, labelThreshold, labelEverySteps, events, layout, consolidate,
// readbackDiv, readbackPool). Readback, probes and detector bookkeeping stay in scenario.ts.

import type { FieldPainter } from '../../core/fields/ops.ts';
import { PhysarumSim, type Inoculum } from './sim.ts';
import { defaultParams, withOverrides } from './params.ts';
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
  action: 'cut' | 'paint' | 'addFood' | 'water' | 'setHumidity' | 'setH' | 'layoutFood';
  raw: Record<string, unknown>;
}

const ACTIONS = new Set(['cut', 'paint', 'addFood', 'water', 'setHumidity', 'setH', 'layoutFood']);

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

export function parsePainter(o: Record<string, unknown>): FieldPainter {
  const p = isObj(o.painter) ? o.painter : o;
  if (typeof p.channel !== 'string' || !isObj(p.shape) || !isNum(p.value) || typeof p.mode !== 'string') {
    throw new Error(`${PHYSARUM_KIND}: painter needs channel, shape, value and mode`);
  }
  return p as unknown as FieldPainter;
}

function parseInoculum(v: unknown): Inoculum[] {
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  if (list.length === 0) throw new Error(`${PHYSARUM_KIND}: inoculum is required`);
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

    this.sim = new PhysarumSim(device, {
      size, capacity, seed, params, humidity: num(p, 'humidity', 0.8),
      ...(p.labelThreshold !== undefined ? { labelThreshold: num(p, 'labelThreshold') } : {}),
    });
    this.sim.seedInoculum(parseInoculum(p.inoculum));
    if (this.layout) {
      for (const pt of this.layout.painters) this.sim.paint(pt);
      for (const f of this.layout.food) this.addFood(f.x, f.y, f.radius, f.P, f.C, f.weight);
    }
    if (p.food !== undefined) {
      if (!Array.isArray(p.food)) throw new Error(`${PHYSARUM_KIND}: food must be an array`);
      for (const f of p.food) {
        if (!isObj(f)) throw new Error(`${PHYSARUM_KIND}: food entries must be objects`);
        this.addFood(num(f, 'x'), num(f, 'y'), num(f, 'radius'), num(f, 'P'), num(f, 'C'), num(f, 'weight', 1));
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

  addFood(x: number, y: number, radius: number, P: number, C: number, weight = 1): number {
    const id = this.sim.addFood(x, y, radius, P, C);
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

  /** Steps until the next GPU event (Infinity when none is left). Step no further than this before applyDueGpuEvents. */
  stepsToNextEvent(): number {
    const next = this.gpuEvents[0]?.tick;
    return next === undefined ? Infinity : Math.max(0, next - this.sim.stepIndex);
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
