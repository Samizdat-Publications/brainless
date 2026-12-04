// Public surface of the audio core.
export { installAudio, uiSound, playOneShot, preload, hasSound, setAmbience, setMusic, stinger, holdDuck, audioContext, onAudioState } from './engine.ts';
export { volumes, setVolume, DEFAULT_VOLUMES, type BusId, type Volumes } from './volumes.ts';
export { createVoPlayer, type VoPlayer, type VoState } from './vo.ts';
export { useVoMemo } from './useVo.ts';
export type { UiSfx } from './procedural.ts';
