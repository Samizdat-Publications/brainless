// UI and tool feedback entry point. Every click, hover and tool use calls sfx(); the audio core
// (src/audio) plays the recorded one-shot when it exists, else a quiet procedural tick, on the sfx bus.
// This module also follows the app mode with the score: the menu theme or a lab loop on the music
// bus, and the layered night-lab ambience (ART_AUDIO 5) on the ambience bus.
import { effect } from '@preact/signals';
import { audioContext, installAudio, onAudioState, playOneShot, preload, setAmbience, setMusic, stinger, uiSound, type UiSfx } from '../audio/index.ts';
import { mode, type Mode } from './state.ts';

export type Sfx = UiSfx;

installAudio();

export function sfx(kind: Sfx): void {
  uiSound(kind);
}

/** A recorded one-shot by manifest id (tool and event sounds); the procedural cue until it is decoded. */
export function shot(id: string, fallback: Sfx): void {
  if (!playOneShot(id)) sfx(fallback);
}

/** Results stinger for a reaction, with the stamp and medal chime when a medal was earned. */
export function resultsCue(reaction: 'matched' | 'beat' | 'missed', medal: boolean): void {
  stinger(`stinger-${reaction}`);
  if (medal) {
    playOneShot('stamp');
    setTimeout(() => { playOneShot('medal-chime'); }, 450);
  }
}

// ---------- score: music and ambience follow the mode ----------

type Scene = 'menu' | 'lab' | null;
const sceneOf = (m: Mode): Scene => (m === 'boot' ? null : m === 'menu' ? 'menu' : 'lab');
/** Ambience stems and their trims in dB: room tone always, rain under it, rare events further down. */
const MENU_AMB = ['room-tone', 'rain'] as const;
const LAB_AMB = ['room-tone', 'rain', 'incubator', 'distant-building'] as const;
const LAB_AMB_DB = [0, -5, -9, -11] as const;
const WARM = [
  'stinger-matched', 'stinger-beat', 'stinger-missed', 'stinger-discovery', 'medal-chime', 'stamp', 'discovery-chime',
  'ui-hover', 'ui-click', 'toggle', 'slider-tick', 'card-open', 'card-close', 'page-turn',
  'tweezers-oat', 'pipette-drip', 'salt-sprinkle', 'scalpel-slice', 'lightbox-click',
];

let playing: Scene | 'none' = 'none';
let labTurn = 0;

function applyScene(): void {
  if (!audioContext()) return; // locked or suspended: try again when the context runs
  const s = sceneOf(mode.peek());
  if (s === playing) return;
  playing = s;
  if (s === null) { void setMusic(null); void setAmbience([]); return; }
  if (s === 'menu') {
    void setMusic('menu-theme', 3);
    void setAmbience(MENU_AMB, 3, [0, -5]);
  } else {
    void setMusic(labTurn++ % 2 === 0 ? 'lab-loop-a' : 'lab-loop-b', 3);
    void setAmbience(LAB_AMB, 3, LAB_AMB_DB);
  }
  preload(WARM);
}

if (typeof window !== 'undefined') {
  effect(() => { void mode.value; applyScene(); });
  onAudioState((running) => { if (running) applyScene(); });
}
