// VO player for the PI's microcassette memos: play, pause, scrub and a live level for the waveform
// UI, on the voice bus with music and ambience ducked underneath. When the line's file does not
// exist yet the player reports 'missing' and the card shows the transcript only.
import { signal, type Signal } from '@preact/signals';
import { audioContext, busNode, hasSound, holdDuck, loadSound, onAudioState } from './engine.ts';
import { clampTime, meterLevel } from './math.ts';

export type VoState = 'missing' | 'locked' | 'loading' | 'ready' | 'playing' | 'paused' | 'ended';

export interface VoPlayer {
  readonly id: string;
  readonly state: Signal<VoState>;
  /** Seconds into the line. */
  readonly position: Signal<number>;
  readonly duration: Signal<number>;
  /** 0..1 level for the microcassette meter, smoothed. */
  readonly level: Signal<number>;
  play(): void;
  pause(): void;
  toggle(): void;
  seek(seconds: number): void;
  dispose(): void;
}

let current: VoPlayer | null = null;

export function createVoPlayer(id: string): VoPlayer {
  const state = signal<VoState>(hasSound(id) ? 'locked' : 'missing');
  const position = signal(0);
  const duration = signal(0);
  const level = signal(0);
  let buf: AudioBuffer | null = null;
  let src: AudioBufferSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let block: Float32Array<ArrayBuffer> | null = null;
  let startedAt = 0;   // context time when playback (re)started
  let offset = 0;      // line position at startedAt
  let raf = 0;
  let release: (() => void) | null = null;
  let disposed = false;

  const load = (): void => {
    if (disposed || buf || state.value === 'missing' || state.value === 'loading') return;
    if (!audioContext()) { state.value = 'locked'; return; }
    state.value = 'loading';
    void loadSound(id).then((takes) => {
      if (disposed) return;
      buf = takes[0] ?? null;
      if (!buf) { state.value = 'missing'; return; }
      duration.value = buf.duration;
      state.value = 'ready';
    });
  };
  const offAudio = onAudioState((running) => { if (running) load(); else if (state.value === 'playing') pause(); });
  load();

  const tick = (): void => {
    const ctx = audioContext();
    if (!ctx || state.value !== 'playing') return;
    position.value = clampTime(offset + (ctx.currentTime - startedAt), duration.value);
    if (analyser && block) {
      analyser.getFloatTimeDomainData(block);
      const l = meterLevel(block);
      level.value = l > level.value ? l : level.value * 0.85 + l * 0.15;
    }
    raf = requestAnimationFrame(tick);
  };

  const halt = (): void => {
    cancelAnimationFrame(raf);
    if (src) { src.onended = null; try { src.stop(); } catch { /* not started */ } src.disconnect(); src = null; }
    release?.(); release = null;
    level.value = 0;
  };

  function play(): void {
    const ctx = audioContext();
    const voice = busNode('voice');
    if (!ctx || !voice || !buf) { load(); return; }
    if (state.value === 'playing') return;
    if (current && current !== player) current.pause();
    current = player;
    if (state.value === 'ended' || offset >= buf.duration - 0.05) offset = 0;
    if (!analyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      block = new Float32Array(analyser.fftSize);
      analyser.connect(voice);
    }
    src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(analyser);
    src.onended = () => {
      halt();
      offset = buf?.duration ?? 0;
      position.value = offset;
      state.value = 'ended';
    };
    startedAt = ctx.currentTime;
    src.start(0, offset);
    release = holdDuck();
    state.value = 'playing';
    raf = requestAnimationFrame(tick);
  }

  function pause(): void {
    if (state.value !== 'playing') return;
    const ctx = audioContext();
    offset = clampTime(offset + ((ctx?.currentTime ?? startedAt) - startedAt), duration.value);
    position.value = offset;
    halt();
    state.value = 'paused';
  }

  function seek(seconds: number): void {
    const was = state.value === 'playing';
    if (was) halt();
    offset = clampTime(seconds, duration.value);
    position.value = offset;
    if (was) { state.value = 'paused'; play(); } else if (state.value === 'ended') state.value = 'paused';
  }

  const player: VoPlayer = {
    id, state, position, duration, level,
    play, pause, seek,
    toggle() { if (state.value === 'playing') pause(); else play(); },
    dispose() {
      disposed = true;
      halt();
      offAudio();
      analyser?.disconnect();
      if (current === player) current = null;
    },
  };
  return player;
}
