// core/save: persistence for long-lived GPU simulations (CORE_API.md, "save").
export { encodeState, decodeState, assignState, type EncodedState } from './codec.ts';
export { packSnapshot, unpackSnapshot, peekSnapshot, compressBytes, decompressBytes, CONTAINER_VERSION, type Snapshot, type PackOptions } from './format.ts';
export { captureGpu, restoreGpu, watchDeviceLoss, type BufferSpec, type TextureSpec, type CaptureOptions } from './gpu.ts';
export { SaveStore, SAVE_SCHEMA_VERSION, type SaveRecord } from './store.ts';
export { SnapshotScheduler, type SnapshotReason, type SchedulerOptions } from './scheduler.ts';
export { downloadBytes, readFileBytes, pickFile } from './file.ts';
export { stateEntries, stateFromEntries } from './state.ts';
