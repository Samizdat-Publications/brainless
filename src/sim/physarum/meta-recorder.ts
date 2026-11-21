// The physarum run history the detectors read (detectors/meta.ts): the colony state history, the cumulative
// intake per lane and the locomotion per lane, recorded after every colony update, and meta() that turns
// them and the sim's own logs (food, sessions, pulses, choices, sporulations) into a PhysarumMeta. The
// harness scenario (scenario.ts) and the level runner (src/modes/experiments) both record through this
// class, so a level is judged on the same meta the harness detectors see.
import type { PhysarumRun } from './run.ts';
import {
  SIGNIFICANT_FRACTION, type ColonyRow, type FoodRow, type HistoryEntry, type IntakeEntry, type MergeEntry, type PhysarumMeta,
  type SessionRow, type SpeedEntry,
} from './detectors/meta.ts';

export const HISTORY_CAP = 20000;

export class MetaRecorder {
  readonly history: HistoryEntry[] = [];
  readonly intakeHistory: IntakeEntry[] = [];
  readonly speedHistory: SpeedEntry[] = [];
  private readonly lastMove: Float64Array;
  private readonly lastSteps: Float64Array;

  constructor(readonly run: PhysarumRun) {
    this.lastMove = new Float64Array(run.sim.laneMove.length);
    this.lastSteps = new Float64Array(run.sim.laneAgentSteps.length);
  }

  private significantCount(): number {
    const cols = this.run.sim.tracker.colonies;
    const total = cols.reduce((s, c) => s + c.cells, 0);
    if (total <= 0) return 0;
    return cols.filter((c) => c.cells >= SIGNIFICANT_FRACTION * total).length;
  }

  /** Call after every sim.update(). */
  push(): void {
    const sim = this.run.sim;
    let big: { state: number; alive: number } | null = null;
    for (const c of sim.tracker.colonies) if (!big || c.alive > big.alive) big = c;
    const e: HistoryEntry = { t: sim.stepIndex, s: big ? big.state : -1, a: sim.aliveTotal, n: this.significantCount() };
    const last = this.history[this.history.length - 1];
    if (last && last.t === e.t) { this.history[this.history.length - 1] = e; return; }
    if (this.history.length >= HISTORY_CAP) return;
    this.history.push(e);
    // Intake per lane, recorded only when some lane ate since the last entry.
    const lanes = sim.laneIntake.map((l): [number, number] => [l.P, l.C]);
    const prev = this.intakeHistory[this.intakeHistory.length - 1];
    const changed = !prev || lanes.some(([P, C], i) => P !== prev.lanes[i]?.[0] || C !== prev.lanes[i]?.[1]);
    if (changed && lanes.some(([P, C]) => P + C > 0) && this.intakeHistory.length < HISTORY_CAP) this.intakeHistory.push({ t: sim.stepIndex, lanes });
    // Locomotion per lane since the last entry (only when some lane measures it).
    if (sim.params.some((q) => q.measureSpeed > 0.5) && this.speedHistory.length < HISTORY_CAP) {
      const v = Array.from(sim.laneMove, (m, i) => {
        const dm = m - (this.lastMove[i] ?? 0); const ds = (sim.laneAgentSteps[i] ?? 0) - (this.lastSteps[i] ?? 0);
        return ds > 0 ? dm / ds : 0;
      });
      if (v.some((x) => x > 0)) this.speedHistory.push({ t: sim.stepIndex, v });
      this.lastMove.set(sim.laneMove); this.lastSteps.set(sim.laneAgentSteps);
    }
  }

  /** The detectors' meta; `merges` from the caller's merge bookkeeping (scenario.ts), empty otherwise. */
  meta(merges: MergeEntry[] = []): PhysarumMeta {
    const sim = this.run.sim;
    const lw = sim.size / 8;
    const colonies: ColonyRow[] = sim.tracker.colonies.map((c) => ({
      id: c.id, slot: c.slot, cells: c.cells, alive: c.alive, massBudget: c.massBudget, h: c.h, state: c.state, cx: c.cx / lw, cy: c.cy / lw,
    }));
    const food: FoodRow[] = sim.food.map((f) => ({
      id: f.id, x: f.x / sim.size, y: f.y / sim.size, remaining: (f.P + f.C) / Math.max(1e-9, f.P0 + f.C0),
      lane: f.lane, firstBite: f.firstBite, P0: f.P0, C0: f.C0, bal: f.bal, quality: f.quality,
    }));
    const lanes = { side: sim.layout.side, groups: this.run.laneGroups, intake: sim.laneIntake.map((l) => ({ P: l.P, C: l.C })), hunger: Array.from(sim.laneHunger) };
    return {
      step: sim.stepIndex, simSeconds: sim.simSeconds, aliveTotal: sim.aliveTotal,
      colonies, food, history: this.history, merges, setH: this.run.setHLog,
      lanes, intakeHistory: this.intakeHistory,
      sessions: sim.laneSessions.map((x): SessionRow => ({ ...x, h0: [...x.h0] })),
      pulses: sim.pulseLog.map((x) => ({ ...x, lanes: [...x.lanes] })),
      speedHistory: this.speedHistory, secondsPerStep: sim.params[0]?.secondsPerStep ?? 2,
      choices: sim.choices.map((c) => ({ ...c })),
      sporulations: sim.sporulations.map((s) => ({ ...s, points: s.points.map((q) => ({ ...q })) })),
    };
  }
}
