// Main-thread side of the GIF recorder: snapshots each frame as an ImageBitmap at the output size and
// transfers it to the worker (gif.worker.ts), which does all the color work and the LZW encoding.
import GifWorker from './gif.worker.ts?worker';
import type { FrameRecorder, RecorderProgress, RecorderSource } from './index.ts';
import type { GifWorkerReply, GifWorkerRequest } from './gif-protocol.ts';

export class GIFRecorder implements FrameRecorder {
  readonly format = 'gif' as const;
  readonly codec = 'gif';
  frames = 0;
  private stored = 0;
  private readonly worker = new GifWorker();
  private error: Error | null = null;
  private closed = false;
  private waiters: (() => void)[] = [];
  private finishing: { resolve: (b: Blob) => void; reject: (e: Error) => void } | null = null;

  constructor(readonly width: number, readonly height: number, readonly fps: number, private readonly onProgress?: (p: RecorderProgress) => void) {
    this.worker.onmessage = (e: MessageEvent<GifWorkerReply>) => this.onReply(e.data);
    this.worker.onerror = (e) => this.fail(new Error(e.message || 'GIF worker failed'));
    this.send({ type: 'init', width, height, fps });
  }

  private send(m: GifWorkerRequest, t: Transferable[] = []): void { this.worker.postMessage(m, t); }

  private onReply(m: GifWorkerReply): void {
    if (m.type === 'stored') { this.stored++; this.wake(); }
    else if (m.type === 'progress') this.onProgress?.({ stage: 'finish', done: m.done, total: m.total });
    else if (m.type === 'done') {
      const f = this.finishing; this.finishing = null; this.close();
      f?.resolve(new Blob([m.bytes as BlobPart], { type: 'image/gif' }));
    } else this.fail(new Error(m.message));
  }

  private wake(): void { const w = this.waiters; this.waiters = []; for (const r of w) r(); }
  private fail(e: Error): void {
    this.error ??= e;
    const f = this.finishing; this.finishing = null;
    this.close();
    f?.reject(e);
    this.wake();
  }
  private close(): void { if (!this.closed) { this.closed = true; this.worker.terminate(); } }

  addFrame(src: RecorderSource): Promise<void> {
    if (this.error) return Promise.reject(this.error);
    if (this.closed) return Promise.reject(new Error('recorder closed'));
    const index = this.frames++;
    const opts: ImageBitmapOptions = { resizeWidth: this.width, resizeHeight: this.height, resizeQuality: 'high' };
    // createImageBitmap copies a canvas's pixels when called, so the snapshot belongs to this task.
    const bitmap = typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap && src.width === this.width && src.height === this.height
      ? Promise.resolve(src)
      : createImageBitmap(src, opts).finally(() => { if (src instanceof VideoFrame || src instanceof ImageBitmap) src.close(); });
    return bitmap.then(async (b) => {
      if (this.closed) { b.close(); throw this.error ?? new Error('recorder closed'); }
      this.send({ type: 'frame', index, bitmap: b }, [b]);
      this.onProgress?.({ stage: 'encode', done: this.frames, total: 0 });
      // Keep at most 6 frames in flight to the worker.
      while (!this.error && !this.closed && this.frames - this.stored > 6) await new Promise<void>((r) => this.waiters.push(r));
      if (this.error) throw this.error;
    });
  }

  finish(): Promise<Blob> {
    if (this.error) return Promise.reject(this.error);
    if (this.closed) return Promise.reject(new Error('recorder closed'));
    return new Promise<Blob>((resolve, reject) => {
      this.finishing = { resolve, reject };
      this.send({ type: 'finish' });
    });
  }

  cancel(): void {
    this.fail(new Error('cancelled'));
  }
}
