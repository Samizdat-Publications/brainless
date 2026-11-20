// UI and tool feedback entry point. Every click, hover and tool use calls sfx(); the audio core
// (src/audio) plays the recorded one-shot when it exists, else a quiet procedural tick, on the sfx bus.
import { installAudio, uiSound, type UiSfx } from '../audio/index.ts';

export type Sfx = UiSfx;

installAudio();

export function sfx(kind: Sfx): void {
  uiSound(kind);
}
