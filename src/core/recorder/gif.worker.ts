// GIF encoder worker (gifenc). Frames arrive as ImageBitmaps at the output size; each is reduced to
// RGB565, counted into the clip's color histogram and stored deflated (CompressionStream) so a 30 s clip
// stays small in memory. On finish: one palette for the whole clip, then LZW-encode every frame with the
// exact centisecond delays of gifDelaysCs. After the first frame only changed pixels are stored (the rest
// are transparent over the previous frame). The main thread cancels by terminating the worker.
import { GIFEncoder, quantize } from 'gifenc';
import { ColorHistogram, buildLut565, deltaFrame, indexFrame, rgbaTo565 } from './gifcore.ts';
import { gifDelaysCs } from './timing.ts';
import type { GifWorkerReply, GifWorkerRequest } from './gif-protocol.ts';

const post = (m: GifWorkerReply, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);

let width = 0; let height = 0; let fps = 15;
let ctx: OffscreenCanvasRenderingContext2D | null = null;
let hist = new ColorHistogram();
const frames: (Blob | Uint16Array)[] = [];
let chain: Promise<void> = Promise.resolve();
const canDeflate = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

async function pack(f: Uint16Array): Promise<Blob | Uint16Array> {
  if (!canDeflate) return f;
  return new Response(new Blob([f as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))).blob();
}
async function unpack(f: Blob | Uint16Array): Promise<Uint16Array> {
  if (f instanceof Uint16Array) return f;
  return new Uint16Array(await new Response(f.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}

async function addFrame(index: number, bitmap: ImageBitmap): Promise<void> {
  if (!ctx) throw new Error('gif worker: frame before init');
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const f = rgbaTo565(ctx.getImageData(0, 0, width, height).data);
  hist.add(f);
  frames[index] = await pack(f);
  post({ type: 'stored', index });
}

async function finish(): Promise<void> {
  const n = frames.length;
  if (!n) throw new Error('gif worker: no frames');
  // 255 colors plus one reserved transparent index for frame differencing (deltaFrame).
  const palette = quantize(hist.samples(), 255, { format: 'rgb565' });
  const lut = buildLut565(palette);
  const TRANSPARENT = 255;
  const full = palette.slice();
  while (full.length < 256) full.push([0, 0, 0]);
  const delays = gifDelaysCs(n, fps);
  const enc = GIFEncoder({ initialCapacity: width * height * 4 });
  let cur = new Uint8Array(width * height); let prev = new Uint8Array(width * height);
  const delta = new Uint8Array(width * height);
  for (let i = 0; i < n; i++) {
    const f = frames[i];
    if (!f) throw new Error(`gif worker: frame ${i} missing`);
    indexFrame(await unpack(f), lut, cur);
    if (i === 0) enc.writeFrame(cur, width, height, { palette: full, delay: delays[i]! * 10, repeat: 0 });
    else {
      deltaFrame(cur, prev, TRANSPARENT, delta);
      enc.writeFrame(delta, width, height, { delay: delays[i]! * 10, transparent: true, transparentIndex: TRANSPARENT, dispose: 1 });
    }
    [prev, cur] = [cur, prev];
    frames[i] = new Uint16Array(0);
    if (i % 8 === 0 || i === n - 1) post({ type: 'progress', done: i + 1, total: n });
  }
  enc.finish();
  const bytes = enc.bytes();
  post({ type: 'done', bytes, colors: palette.length }, [bytes.buffer]);
}

self.onmessage = (e: MessageEvent<GifWorkerRequest>) => {
  const m = e.data;
  if (m.type === 'init') {
    width = m.width; height = m.height; fps = m.fps;
    ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    hist = new ColorHistogram();
    frames.length = 0;
    return;
  }
  const job = m.type === 'frame' ? () => addFrame(m.index, m.bitmap) : () => finish();
  chain = chain.then(job).catch((err: unknown) => post({ type: 'error', message: err instanceof Error ? err.message : String(err) }));
};
