// Messages between the GIF recorder (gif.ts) and its worker (gif.worker.ts).
export type GifWorkerRequest =
  | { type: 'init'; width: number; height: number; fps: number }
  | { type: 'frame'; index: number; bitmap: ImageBitmap }
  | { type: 'finish' };

export type GifWorkerReply =
  | { type: 'stored'; index: number }
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; bytes: Uint8Array; colors: number }
  | { type: 'error'; message: string };
