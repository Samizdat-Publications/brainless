// When to snapshot: every `intervalMs` of real time, when the page is hidden (visibilitychange), and on
// pagehide (best effort: the browser may not wait for async work then). Saves never overlap; a trigger
// during a save runs once more right after it. The save function does the GPU capture and the write.

export type SnapshotReason = 'interval' | 'hide' | 'pagehide' | 'manual';

export interface SchedulerOptions {
  intervalMs: number;
  save: (reason: SnapshotReason) => Promise<void>;
  /** Errors from save (default console.warn). */
  onError?: (e: unknown) => void;
  /** Event targets (defaults: document and window; tests pass fakes). */
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener' | 'setInterval' | 'clearInterval'>;
}

export class SnapshotScheduler {
  /** Saves finished so far. */
  count = 0;
  /** Real time of the last finished save (ms since the epoch), 0 before the first. */
  lastAt = 0;
  lastReason: SnapshotReason | null = null;
  private timer = 0;
  private running: Promise<void> | null = null;
  private again: SnapshotReason | null = null;
  private started = false;
  private readonly onVis = () => { if (this.opts.doc?.visibilityState === 'hidden' || (!this.opts.doc && typeof document !== 'undefined' && document.visibilityState === 'hidden')) void this.trigger('hide'); };
  private readonly onHide = () => { void this.trigger('pagehide'); };

  constructor(private readonly opts: SchedulerOptions) {}

  get busy(): boolean { return this.running !== null; }

  start(): void {
    if (this.started) return;
    this.started = true;
    const win = this.opts.win ?? window;
    const doc = this.opts.doc ?? document;
    this.timer = win.setInterval(() => { void this.trigger('interval'); }, this.opts.intervalMs) as unknown as number;
    doc.addEventListener('visibilitychange', this.onVis);
    win.addEventListener('pagehide', this.onHide);
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    const win = this.opts.win ?? window;
    const doc = this.opts.doc ?? document;
    win.clearInterval(this.timer);
    doc.removeEventListener('visibilitychange', this.onVis);
    win.removeEventListener('pagehide', this.onHide);
  }

  /** Saves now (or right after the save in flight). Resolves when that save is done. */
  trigger(reason: SnapshotReason = 'manual'): Promise<void> {
    if (this.running) { this.again = reason; return this.running.then(() => (this.running ? this.running : undefined)); }
    const run = async (r: SnapshotReason): Promise<void> => {
      try {
        await this.opts.save(r);
        this.count++; this.lastAt = Date.now(); this.lastReason = r;
      } catch (e) {
        (this.opts.onError ?? ((x: unknown) => console.warn('snapshot failed', x)))(e);
      }
    };
    this.running = (async () => {
      let r: SnapshotReason | null = reason;
      while (r) { this.again = null; await run(r); r = this.again; }
      this.running = null;
    })();
    return this.running;
  }
}
