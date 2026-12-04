// Fig. 1 of the lab plates (levels 5 to 9, POLISH_BACKLOG E12): panel a is the run's own dish, two
// trials (rows) at two moments (columns), captured from the thickness readback while the run played;
// panel b is the kind of figure the paper drew, redrawn in the plate style with the run's own series
// on it (and the paper's numbers as diamonds where it reported them). Pure: everything comes from the
// run's physarum meta and the scenario params; the runner turns the snapshots into image URLs.
import type { LabKind } from '../../data/levels/lab-params.ts';
import type { PhysarumMeta } from '../../sim/physarum/detectors/meta.ts';
import { measureD4 } from '../../sim/physarum/detectors/d4.ts';
import { measureD6 } from '../../sim/physarum/detectors/d6.ts';
import { measureD7 } from '../../sim/physarum/detectors/d7.ts';
import { firstChoices } from '../../sim/physarum/detectors/d8.ts';
import type { PlateChart, PlateChartSeries, PlateTile, Vec2 } from '../../ui/results/plate.tsx';

/** The two moments (fractions of the run) each lab level photographs its dish at. */
export const SNAP_AT: Record<LabKind, readonly [number, number]> = {
  memory: [0.1, 1],
  diet: [0.25, 1],
  ignore: [0.3, 1],
  anticipate: [0.5, 1],
  haste: [0.15, 1],
};

/** One photograph of the dish: the sim step and an image URL per lane shown (null when the readback failed). */
export interface LabSnap { step: number; hrefs: Record<number, string | null> }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
type Capsule = [number, number, number, number, number];

/** Barriers the scenario paints in every lane (lane units), drawn as walls in the tiles. */
export function laneWalls(params: Readonly<Record<string, unknown>>): Capsule[] {
  const t = params.laneTemplate;
  if (!isObj(t) || !Array.isArray(t.paint)) return [];
  const out: Capsule[] = [];
  for (const p of t.paint) {
    if (!isObj(p) || p.channel !== 'barrier' || !isObj(p.shape) || !Array.isArray(p.shape.capsule)) continue;
    const c = p.shape.capsule as number[];
    if (c.length === 5 && c.every((v) => typeof v === 'number')) out.push(c as Capsule);
  }
  return out;
}

/** True when the scenario paints light over the lane (its group's paint, or a light value the player chose). */
export function laneLit(params: Readonly<Record<string, unknown>>, lane: number): boolean {
  const gs = Array.isArray(params.laneGroups) ? params.laneGroups : [];
  return gs.some((g) => isObj(g) && Array.isArray(g.lanes) && (g.lanes as number[]).includes(lane) && Array.isArray(g.paint)
    && (g.paint as unknown[]).some((p) => isObj(p) && p.channel === 'light' && typeof p.value === 'number' && p.value > 0));
}

const hoursOf = (meta: PhysarumMeta, step: number): number => (step * (meta.secondsPerStep ?? 2)) / 3600;

/** Lane names for the tile labels and the chart legend. */
const ROW_NAMES: Record<LabKind, [string, string]> = {
  memory: ['fresh', 'coated'], diet: ['balancing', 'control'], ignore: ['trained', 'fused'], anticipate: ['pulsed', 'control'], haste: ['calm', 'lamp'],
};

/** Moment label of a snapshot: days for level 7 (a day is 6000 steps), sim hours otherwise. */
function momentLabel(kind: LabKind, meta: PhysarumMeta, step: number): string {
  if (kind === 'ignore') return `day ${Math.min(3, Math.floor(step / 6000) + 1)}`;
  return `hour ${Math.round(hoursOf(meta, step))}`;
}

/** Panel a: rows are the two lanes the plate shows, columns the two snapshots. */
export function labTiles(kind: LabKind, meta: PhysarumMeta, params: Readonly<Record<string, unknown>>, lanes: readonly [number, number], snaps: readonly LabSnap[], startStep = 0): PlateTile[] {
  const side = meta.lanes?.side ?? 1;
  const s = 1 / Math.max(1, side);
  const walls = laneWalls(params);
  const tiles: PlateTile[] = [];
  for (const [row, lane] of lanes.entries()) {
    const ox = (lane % side) * s; const oy = Math.floor(lane / side) * s;
    const nodes = meta.food.filter((f) => (f.lane ?? 0) === lane).map((f) => ({ x: (f.x - ox) / s, y: (f.y - oy) / s, big: (f.quality ?? 1) >= 1 && kind === 'haste' }));
    for (let col = 0; col < 2; col++) {
      const snap = snaps[col];
      tiles.push({
        href: snap?.hrefs[lane] ?? null,
        label: `${ROW_NAMES[kind][row]}, ${snap && snap.step >= 0 ? momentLabel(kind, meta, snap.step - startStep) : 'not seen'}`,
        nodes, walls, lit: laneLit(params, lane),
      });
    }
  }
  return tiles;
}

/** Round numbers for chart ticks: up to about five ticks from 0 to max. */
function niceTicks(max: number): { top: number; ticks: number[] } {
  if (!(max > 0) || !Number.isFinite(max)) return { top: 1, ticks: [0, 0.5, 1] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw) ?? 10 * mag;
  const top = Math.ceil(max / step - 1e-9) * step;
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => +(i * step).toFixed(6)) };
}

/** A cumulative share curve (a step line) of events at times `ts` out of `n`, from 0 to `end`. */
function cumulative(ts: readonly number[], n: number, end: number): Vec2[] {
  const s = [...ts].filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const pts: Vec2[] = [[0, 0]];
  let k = 0;
  for (const t of s) { pts.push([t, k / Math.max(1, n)]); k++; pts.push([t, k / Math.max(1, n)]); }
  pts.push([end, k / Math.max(1, n)]);
  return pts;
}

const mean = (xs: readonly number[]): number => { const f = xs.filter((x) => Number.isFinite(x)); return f.length ? f.reduce((a, b) => a + b, 0) / f.length : Number.NaN; };
const group = (meta: PhysarumMeta, name: string): number[] => meta.lanes?.groups.find((g) => g.name === name)?.lanes ?? [];
const str = (p: Readonly<Record<string, unknown>>, k: string, d: string): string => (typeof p[k] === 'string' ? (p[k] as string) : d);
const nb = (p: Readonly<Record<string, unknown>>, k: string, d: number): number => (typeof p[k] === 'number' ? (p[k] as number) : d);

/** Panel b: the paper's kind of figure with the run's own series. `endStep` is the run's last step (from its start). */
export function labChart(kind: LabKind, meta: PhysarumMeta, params: Readonly<Record<string, unknown>>, lanes: readonly [number, number], endStep: number): PlateChart {
  const endH = Math.max(0.5, hoursOf(meta, endStep));
  // The time axis ends where the run ended, ticked at round hours inside it.
  const nice = niceTicks(endH);
  const hx = { top: endH, ticks: nice.ticks.filter((v) => v <= endH + 1e-9) };
  const xHours = { x: [0, hx.top] as [number, number], xTicks: hx.ticks, xLabel: 'sim hours', xFmt: (nice.top < 4 ? 'x1' : 'int') as PlateChart['xFmt'] };
  const share = { y: [0, 1] as [number, number], yTicks: [0, 0.25, 0.5, 0.75, 1], yFmt: 'pct' as const };
  switch (kind) {
    case 'memory': {
      const m = meta.lanes ? measureD4(meta.lanes, meta.food, str(params, 'd4Fresh', 'fresh'), str(params, 'd4Coated', 'coated'), nb(params, 'd4Budget', Number.POSITIVE_INFINITY)) : null;
      const h = (steps: readonly number[]) => steps.map((s) => hoursOf(meta, s));
      return {
        ...xHours, ...share, yLabel: 'traps escaped (share of trials)',
        series: m ? [
          { pts: cumulative(h(m.fresh.steps), m.fresh.lanes, hx.top), yours: true, label: `your fresh agar (${m.fresh.escaped} of ${m.fresh.lanes})` },
          { pts: cumulative(h(m.coated.steps), m.coated.lanes, hx.top), yours: true, dash: true, label: `your coated agar (${m.coated.escaped} of ${m.coated.lanes})` },
        ] : [],
        refs: [{ x: hx.top, y: 0.96, label: 'paper 96%, fresh' }, { x: hx.top, y: 0.33, label: 'paper 33%, coated' }],
      };
    }
    case 'diet': {
      // Dussutour et al. drew intake in the protein and carbohydrate plane: each food is a rail from the
      // origin, the 2 to 1 target is a rail too, and a balancing mold walks between the food rails onto it.
      const hist = meta.intakeHistory ?? [];
      const trail = (lane: number): Vec2[] => hist.map((e) => [e.lanes[lane]?.[1] ?? 0, e.lanes[lane]?.[0] ?? 0] as Vec2);
      const bal = group(meta, str(params, 'd5Group', 'balanced'));
      const ctrl = (meta.lanes?.groups ?? []).filter((g) => g.name !== str(params, 'd5Group', 'balanced')).flatMap((g) => g.lanes);
      const all = [...bal, ...ctrl].flatMap(trail);
      const maxP = Math.max(1, ...all.map((p) => p[1])); const maxC = Math.max(1, ...all.map((p) => p[0]));
      const top = niceTicks(Math.max(maxP, maxC) * 1.05);
      const target = nb(params, 'd5Target', 2);
      const rails: PlateChartSeries[] = [];
      const seen = new Set<string>();
      for (const f of meta.food) {
        const P0 = f.P0 ?? 0; const C0 = f.C0 ?? 0;
        if (P0 + C0 <= 0) continue;
        const key = (P0 / (P0 + C0)).toFixed(2);
        if (seen.has(key)) continue;
        seen.add(key);
        const k = top.top / Math.max(P0, C0);
        rails.push({ pts: [[0, 0], [C0 * k, P0 * k]], yours: false, faint: true, label: rails.length ? '' : 'food rails' });
      }
      const tk = top.top / Math.max(target, 1);
      return {
        x: [0, top.top], y: [0, top.top], xTicks: top.ticks, yTicks: top.ticks, xFmt: 'int', yFmt: 'int',
        xLabel: 'carbohydrate eaten', yLabel: 'protein eaten',
        series: [
          ...rails,
          { pts: [[0, 0], [tk, tk * target]], yours: false, dash: true, label: `${target} to 1 target (paper)` },
          ...bal.map((l, i) => ({ pts: trail(l), yours: true, label: i === 0 ? 'your balancing molds' : '' })),
          ...ctrl.map((l, i) => ({ pts: trail(l), yours: true, dash: true, label: i === 0 ? 'your controls' : '' })),
        ],
      };
    }
    case 'ignore': {
      const m = measureD6(meta, params);
      const days = Math.max(1, ...m.trained.map((l) => l.delays.length));
      const perDay = (ls: typeof m.trained): Vec2[] => Array.from({ length: days }, (_, d) => [d + 1, mean(ls.map((l) => (l.delays[d] ?? NaN) / 60))] as Vec2).filter((p) => Number.isFinite(p[1]));
      const lastDay = (ls: typeof m.fused): Vec2[] => { const v = mean(ls.map((l) => (l.delays[l.delays.length - 1] ?? NaN) / 60)); return Number.isFinite(v) ? [[days, v]] : []; };
      const trained = perDay(m.trained); const fused = lastDay(m.fused); const naive = lastDay(m.naive);
      const top = niceTicks(Math.max(30, ...[...trained, ...fused, ...naive].map((p) => p[1])) * 1.1);
      return {
        x: [0.6, days + 0.4], xTicks: Array.from({ length: days }, (_, i) => i + 1), xFmt: 'int', xLabel: 'day',
        y: [0, top.top], yTicks: top.ticks, yFmt: 'int', yLabel: 'minutes before it crossed the bridge',
        series: [
          { pts: trained, yours: true, dots: true, label: 'your trained molds' },
          { pts: fused, yours: true, dots: true, dash: true, label: 'your fused pair' },
          ...(naive.length ? [{ pts: naive, yours: false, dots: true, dash: true, label: 'naive, day 3' }] : []),
        ],
      };
    }
    case 'anticipate': {
      // Saigusa et al. plotted locomotion speed through the pulses and after them: the trained mold slows at
      // the times a pulse would have come. Speed is each lane's smoothed speed over its own median.
      const o = { window: nb(params, 'd7Window', 0.2), minDip: nb(params, 'd7MinDip', 0.15), cycles: Math.round(nb(params, 'd7Cycles', 2)), smoothSteps: nb(params, 'd7SmoothSteps', 150) };
      const m = measureD7(meta, params, o);
      const sh = meta.speedHistory ?? [];
      const series = (lane: number): Vec2[] => {
        const raw = sh.map((e) => [e.t, e.v[lane] ?? NaN] as [number, number]).filter((p) => Number.isFinite(p[1]));
        const w = Math.max(1, o.smoothSteps);
        const sm: Vec2[] = [];
        let j0 = 0; let sum = 0;
        for (let i = 0; i < raw.length; i++) {
          sum += raw[i]![1];
          while (raw[j0]![0] < raw[i]![0] - w) { sum -= raw[j0]![1]; j0++; }
          sm.push([raw[i]![0], sum / (i - j0 + 1)]);
        }
        const med = [...sm.map((p) => p[1])].sort((a, b) => a - b)[Math.floor(sm.length / 2)] ?? 1;
        const step = Math.max(1, Math.floor(sm.length / 240));
        return sm.filter((_, i) => i % step === 0).map(([t, v]) => [hoursOf(meta, t), med > 0 ? v / med : 1] as Vec2);
      };
      const a = series(lanes[0]); const b = series(lanes[1]);
      const ys = [...a, ...b].map((p) => p[1]);
      const hi = Math.ceil(Math.min(2, Math.max(1.3, ...ys)) * 10) / 10; const lo = Math.floor(Math.max(0, Math.min(0.6, ...ys)) * 10) / 10;
      const yt = [lo, (lo + 1) / 2, 1, (1 + hi) / 2, hi].map((v) => +v.toFixed(2));
      return {
        ...xHours, y: [lo, hi], yTicks: yt, yFmt: 'x2', yLabel: 'speed (1.00 = its usual pace)',
        series: [{ pts: b, yours: true, dash: true, label: 'your control lane' }, { pts: a, yours: true, label: 'your pulsed lane' }],
        bands: (meta.pulses ?? []).filter((p) => p.lanes.includes(lanes[0])).map((p) => ({ x0: hoursOf(meta, p.start), x1: hoursOf(meta, p.end) })),
        vlines: m.expected.filter((e) => Number.isFinite(e)).map((e, i) => ({ x: hoursOf(meta, e), label: i === 0 ? 'pulse due' : 'due' })),
      };
    }
    case 'haste': {
      // Latty and Beekman timed each mold's decision: the share of molds committed to a disc over time.
      const first = firstChoices(meta.choices ?? []);
      const curve = (name: string): { pts: Vec2[]; n: number; d: number } => {
        const ls = group(meta, name);
        const ts = ls.map((l) => first.get(l)).filter((c) => c !== undefined).map((c) => hoursOf(meta, c!.step));
        return { pts: cumulative(ts, ls.length, hx.top), n: ls.length, d: ts.length };
      };
      const calm = curve(str(params, 'd8Calm', 'calm')); const lamp = curve(str(params, 'd8Stressed', 'stressed'));
      return {
        ...xHours, ...share, yLabel: 'molds that have chosen a disc',
        series: [
          { pts: lamp.pts, yours: true, label: `your lamp molds (${lamp.d} of ${lamp.n})` },
          { pts: calm.pts, yours: true, dash: true, label: `your calm molds (${calm.d} of ${calm.n})` },
        ],
      };
    }
  }
}
