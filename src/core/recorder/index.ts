// core/recorder: turns a stream of frames into an MP4 (H.264 through WebCodecs, muxed by Mediabunny with
// the index at the front) or a GIF (gifenc in a worker, one palette per clip). Generic: it knows nothing
// about what is drawn. Frame timing is set by frame index at a fixed fps, never by capture time, so a
// clip captured unevenly still plays at a steady rate.
//
//   const rec = await createRecorder({ format: 'mp4', width: 1920, height: 1080 });
//   rec.addFrame(canvas);          // snapshots synchronously; await it for backpressure
//   const blob = await rec.finish();
import { GIFRecorder } from './gif.ts';
import { Mp4Recorder, probeMp4 } from './mp4.ts';

export { frameTimeUs, frameDurationUs, gifDelaysCs, stepSchedule, fitEven, avcLevel, avcCodecString, avcCandidates, avcBitrate } from './timing.ts';
export { probeMp4 } from './mp4.ts';

export type RecordFormat = 'mp4' | 'gif';

/** What a frame can be. VideoFrames and ImageBitmaps passed in become the recorder's (it closes them). */
export type RecorderSource = VideoFrame | ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

export interface RecorderProgress {
  /** 'encode' while frames come in, 'finish' while the file is written (GIF: palette and LZW). */
  stage: 'encode' | 'finish';
  done: number;
  total: number;
}

export interface RecorderOptions {
  format: RecordFormat;
  /** Output size in pixels. MP4 needs even sizes (use fitEven). */
  width: number;
  height: number;
  /** Output frame rate (default 30 for MP4, 15 for GIF). */
  fps?: number;
  /** MP4 only: bits per second (default avcBitrate) and seconds between key frames (default 2). */
  bitrate?: number;
  keyframeSeconds?: number;
  onProgress?: (p: RecorderProgress) => void;
}

export interface FrameRecorder {
  readonly format: RecordFormat;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Frames added so far. */
  readonly frames: number;
  /** MP4: the codec string in use (for example avc1.640028); GIF: 'gif'. */
  readonly codec: string;
  /**
   * Adds the next frame (time = frames / fps). A canvas is snapshotted before this returns, so call it in
   * the same task that drew the canvas (for WebGPU, right after the render). Await the promise to respect
   * encoder backpressure.
   */
  addFrame(src: RecorderSource): Promise<void>;
  /** Flushes and returns the file. */
  finish(): Promise<Blob>;
  /** Stops and frees everything; finish() then rejects. */
  cancel(): void;
}

export const DEFAULT_FPS: Record<RecordFormat, number> = { mp4: 30, gif: 15 };

/** Makes a recorder. Rejects for MP4 when WebCodecs has no H.264 encoder for this size (fall back to GIF). */
export async function createRecorder(o: RecorderOptions): Promise<FrameRecorder> {
  const fps = o.fps ?? DEFAULT_FPS[o.format];
  if (o.format === 'gif') return new GIFRecorder(o.width, o.height, fps, o.onProgress);
  const probe = await probeMp4(o.width, o.height, fps);
  if (!probe) throw new Error('This browser has no H.264 video encoder for this size.');
  const r = new Mp4Recorder(o.width, o.height, fps, probe.codec, o.bitrate ?? probe.bitrate, o.keyframeSeconds ?? 2, o.onProgress);
  await r.start();
  return r;
}
