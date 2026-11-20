// core/time/clock: fixed-step sim clock.
//
// The sim always advances in whole fixed steps of `dt` sim seconds. Each frame
// the caller reports real elapsed milliseconds; the clock converts that to sim
// time (times the speed multiplier), accumulates it, and returns how many whole
// steps to run now, capped by a per-frame step budget. Because only real
// elapsed time matters, the sim runs at the same rate on 60, 120 or 144 Hz.
//
// When the budget caps a frame, the backlog is dropped rather than carried
// forward (no catch-up spiral), and the achieved speed reported over a short
// sliding window shows the honest rate the sim is really reaching.
//
// Pure TS: no DOM, no GPU, so it is unit-tested in Node.

export interface SimClockOptions {
  /** Sim seconds per fixed step. Must be > 0. */
  dt: number;
  /** Sim seconds per real second. 0 pauses. Default 1. */
  speed?: number;
  /** Most steps one frame may run (the per-frame step budget). Default 8. */
  maxStepsPerFrame?: number;
  /** Real frame deltas above this are clamped (tab-away, breakpoints). Default 250 ms. */
  maxFrameMs?: number;
  /** Sliding window used for achieved-speed reporting. Default 1000 ms. */
  speedWindowMs?: number;
}

interface Sample {
  realMs: number;
  simSeconds: number;
}

export class SimClock {
  readonly dt: number;
  private _speed: number;
  private _maxStepsPerFrame: number;
  private readonly maxFrameMs: number;
  private readonly speedWindowMs: number;
  private accumulator = 0;
  private _steps = 0;
  private _droppedSimSeconds = 0;
  private samples: Sample[] = [];
  private windowRealMs = 0;
  private windowSimSeconds = 0;

  constructor(opts: SimClockOptions) {
    if (!(opts.dt > 0) || !Number.isFinite(opts.dt)) throw new Error(`SimClock: dt must be a positive number, got ${opts.dt}`);
    this.dt = opts.dt;
    this._speed = 1;
    this._maxStepsPerFrame = 8;
    this.maxFrameMs = opts.maxFrameMs ?? 250;
    this.speedWindowMs = opts.speedWindowMs ?? 1000;
    this.setSpeed(opts.speed ?? 1);
    this.setStepBudget(opts.maxStepsPerFrame ?? 8);
  }

  /** Requested sim seconds per real second. */
  get speed(): number { return this._speed; }

  /** Current per-frame step budget. */
  get maxStepsPerFrame(): number { return this._maxStepsPerFrame; }

  /** Total fixed steps run since construction or reset. */
  get steps(): number { return this._steps; }

  /** Sim time in seconds (steps times dt). */
  get simTime(): number { return this._steps * this.dt; }

  /** Sim seconds discarded because the step budget capped a frame. */
  get droppedSimSeconds(): number { return this._droppedSimSeconds; }

  setSpeed(speed: number): void {
    if (!(speed >= 0) || !Number.isFinite(speed)) throw new Error(`SimClock: speed must be >= 0, got ${speed}`);
    this._speed = speed;
  }

  /** Sets the per-frame step budget (for example from measured step cost). */
  setStepBudget(maxStepsPerFrame: number): void {
    if (!(maxStepsPerFrame >= 1) || !Number.isFinite(maxStepsPerFrame)) {
      throw new Error(`SimClock: maxStepsPerFrame must be >= 1, got ${maxStepsPerFrame}`);
    }
    this._maxStepsPerFrame = Math.floor(maxStepsPerFrame);
  }

  /**
   * Reports one frame's real elapsed time and returns the number of fixed
   * steps to run now. The caller must run exactly that many steps.
   */
  advance(realDeltaMs: number): number {
    const realMs = Math.min(Math.max(Number.isFinite(realDeltaMs) ? realDeltaMs : 0, 0), this.maxFrameMs);
    this.accumulator += (realMs / 1000) * this._speed;
    // A tiny epsilon keeps float drift (0.1 + 0.2 style) from losing a step.
    let steps = Math.floor(this.accumulator / this.dt + 1e-9);
    if (steps > this._maxStepsPerFrame) {
      const dropped = (steps - this._maxStepsPerFrame) * this.dt;
      this._droppedSimSeconds += dropped;
      steps = this._maxStepsPerFrame;
      this.accumulator -= dropped;
    }
    this.accumulator = Math.max(0, this.accumulator - steps * this.dt);
    this._steps += steps;
    this.pushSample(realMs, steps * this.dt);
    return steps;
  }

  /**
   * Achieved sim seconds per real second over the sliding window. Compare it
   * with `speed` to show when the step budget is holding the sim back.
   */
  get achievedSpeed(): number {
    return this.windowRealMs > 0 ? this.windowSimSeconds / (this.windowRealMs / 1000) : 0;
  }

  /** Clears steps, backlog and speed history; keeps dt, speed and budget. */
  reset(): void {
    this.accumulator = 0;
    this._steps = 0;
    this._droppedSimSeconds = 0;
    this.samples = [];
    this.windowRealMs = 0;
    this.windowSimSeconds = 0;
  }

  private pushSample(realMs: number, simSeconds: number): void {
    this.samples.push({ realMs, simSeconds });
    this.windowRealMs += realMs;
    this.windowSimSeconds += simSeconds;
    while (this.samples.length > 1 && this.windowRealMs - (this.samples[0]?.realMs ?? 0) >= this.speedWindowMs) {
      const old = this.samples.shift();
      if (!old) break;
      this.windowRealMs -= old.realMs;
      this.windowSimSeconds -= old.simSeconds;
    }
  }
}
