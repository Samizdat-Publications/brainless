// H.264 MP4 through WebCodecs VideoEncoder, muxed by Mediabunny. Choices for Windows' built-in players
// (Media Foundation): High, Main or Constrained Baseline profile at the lowest level that fits, 4:2:0
// (the encoder converts RGB canvas frames to I420, which ffprobe reports as yuv420p), even sizes, a
// constant 30 fps time base, key frames every 2 s, and the moov index ahead of the media data
// ("fast start", in memory) so a player can start before reading the whole file. Frames are converted
// to BT.709 limited-range I420 here (color.ts), so the stream is plain yuv420p, not full range.
import { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny';
import type { FrameRecorder, RecorderProgress, RecorderSource } from './index.ts';
import { avcBitrate, avcCandidates, frameDurationUs, frameTimeUs } from './timing.ts';
import { BT709_LIMITED, rgbaToI420 } from './color.ts';

export interface Mp4Probe { codec: string; bitrate: number }

/** The first H.264 configuration this browser can encode at this size, or null (no WebCodecs or no H.264). */
export async function probeMp4(width: number, height: number, fps = 30): Promise<Mp4Probe | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  const bitrate = avcBitrate(width, height, fps);
  for (const codec of avcCandidates(width, height, fps)) {
    try {
      const s = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate, framerate: fps, avc: { format: 'avc' } });
      if (s.supported) return { codec, bitrate };
    } catch { /* try the next profile */ }
  }
  return null;
}

export class Mp4Recorder implements FrameRecorder {
  readonly format = 'mp4' as const;
  frames = 0;
  private readonly target = new BufferTarget();
  private readonly output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: this.target });
  private readonly source = new EncodedVideoPacketSource('avc');
  private readonly encoder: VideoEncoder;
  private mux: Promise<void> = Promise.resolve();
  private error: Error | null = null;
  private closed = false;
  private readonly gop: number;
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private waiters: (() => void)[] = [];
  private scratch: OffscreenCanvas | null = null;
  private rgba: Uint8Array | null = null;
  private i420: Uint8Array | null = null;
  /** Convert to BT.709 limited range ourselves (false after a browser without RGBA readback). */
  private limited = true;

  constructor(readonly width: number, readonly height: number, readonly fps: number, readonly codec: string, private readonly bitrate: number,
    keyframeSeconds: number, private readonly onProgress?: (p: RecorderProgress) => void) {
    this.gop = Math.max(1, Math.round(keyframeSeconds * fps));
    this.output.addVideoTrack(this.source, { frameRate: fps });
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const packet = EncodedPacket.fromEncodedChunk(chunk);
        this.mux = this.mux.then(() => this.source.add(packet, meta)).catch((e: unknown) => { this.error ??= toError(e); });
      },
      error: (e) => { this.error ??= toError(e); },
    });
  }

  async start(): Promise<void> {
    this.encoder.configure({
      codec: this.codec, width: this.width, height: this.height, bitrate: this.bitrate, framerate: this.fps,
      bitrateMode: 'variable', latencyMode: 'quality', avc: { format: 'avc' },
    });
    await this.output.start();
  }

  addFrame(src: RecorderSource): Promise<void> {
    if (this.error) return Promise.reject(this.error);
    if (this.closed) return Promise.reject(new Error('recorder closed'));
    const i = this.frames++;
    const init = { timestamp: frameTimeUs(i, this.fps), duration: frameDurationUs(i, this.fps) };
    // Snapshot now (same task as the draw: a GPU-side copy, no readback), then convert and encode later.
    const snap = new VideoFrame(this.sized(src), init);
    if (src instanceof VideoFrame || (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap)) src.close();
    this.pending++;
    this.queue = this.queue.then(() => this.encodeOne(snap, i)).catch((e: unknown) => { this.error ??= toError(e); }).finally(() => { this.pending--; snap.close(); this.wake(); });
    this.onProgress?.({ stage: 'encode', done: this.frames, total: 0 });
    return this.drain();
  }

  /** Sources at another size go through a scratch canvas (synchronously, so the snapshot stays in this task). */
  private sized(src: RecorderSource): CanvasImageSource {
    const sw = src instanceof VideoFrame ? src.displayWidth : src.width;
    const sh = src instanceof VideoFrame ? src.displayHeight : src.height;
    if (sw === this.width && sh === this.height) return src as CanvasImageSource;
    this.scratch ??= new OffscreenCanvas(this.width, this.height);
    const g = this.scratch.getContext('2d')!;
    g.drawImage(src as CanvasImageSource, 0, 0, this.width, this.height);
    return this.scratch;
  }

  /** Reads the snapshot back (async), converts it to BT.709 limited-range I420 and encodes it. */
  private async encodeOne(snap: VideoFrame, i: number): Promise<void> {
    if (this.closed || this.error) return;
    let frame = snap;
    let own = false;
    if (this.limited) {
      try {
        const w = this.width; const h = this.height;
        this.rgba ??= new Uint8Array(w * h * 4);
        await snap.copyTo(this.rgba, { format: 'RGBA', colorSpace: 'srgb' });
        this.i420 = rgbaToI420(this.rgba, w, h, this.i420 ?? undefined);
        frame = new VideoFrame(this.i420, { format: 'I420', codedWidth: w, codedHeight: h, timestamp: snap.timestamp, duration: snap.duration ?? undefined, colorSpace: BT709_LIMITED });
        own = true;
      } catch {
        // No RGBA readback in this browser: encode the RGB frame as it is (full range, still 4:2:0).
        this.limited = false;
      }
    }
    if (this.closed || this.error) { if (own) frame.close(); return; }
    try { this.encoder.encode(frame, { keyFrame: i % this.gop === 0 }); } finally { if (own) frame.close(); }
  }

  private wake(): void { const w = this.waiters; this.waiters = []; for (const r of w) r(); }

  /** Waits while too much is in flight (keeps memory flat; never blocks the frame that called). */
  private async drain(): Promise<void> {
    while (!this.error && !this.closed && (this.pending > 3 || this.encoder.encodeQueueSize > 4)) {
      await new Promise<void>((r) => {
        this.waiters.push(r);
        this.encoder.addEventListener('dequeue', () => r(), { once: true });
      });
    }
    if (this.error) throw this.error;
  }

  async finish(): Promise<Blob> {
    if (this.closed) throw new Error('recorder closed');
    await this.queue;
    if (this.error) throw this.error;
    await this.encoder.flush();
    await this.mux;
    if (this.error) throw this.error;
    this.onProgress?.({ stage: 'finish', done: 0, total: 1 });
    await this.output.finalize();
    this.closed = true;
    this.encoder.close();
    this.onProgress?.({ stage: 'finish', done: 1, total: 1 });
    const buf = this.target.buffer;
    if (!buf) throw new Error('no MP4 data');
    return new Blob([buf], { type: 'video/mp4' });
  }

  cancel(): void {
    if (this.closed) return;
    this.closed = true;
    try { this.encoder.close(); } catch { /* already closed */ }
    void this.output.cancel().catch(() => {});
  }
}

function toError(e: unknown): Error { return e instanceof Error ? e : new Error(String(e)); }
