// The audio job list for the remaining BRAINLESS sounds (ART_AUDIO 5, src/audio/manifest.ts):
// music cues for Eleven Music, ambience stems and one-shots for ElevenLabs sound generation, and
// UI one-shots so every control can play a recorded sound instead of the procedural tick.
// Voice lines come from docs/VO_SCRIPT.md and are not listed here.

export interface MusicJob {
  id: string;
  prompt: string;
  /** Requested length in seconds. */
  seconds: number;
  /** Seamless loop: the seam is crossfaded by this many seconds after generation. */
  loopXfade?: number;
}

export interface AmbJob {
  id: string;
  prompt: string;
  /** Number of 30 s generations joined with crossfades into one long bed. */
  parts: number;
  /** Ask the sound model for a loopable clip. */
  loop: boolean;
  /** Extra FFmpeg filter applied before joining (for example a low-pass to tame hiss). */
  filter?: string;
}

export interface SfxJob {
  id: string;
  prompt: string;
  seconds: number;
  /** Takes shipped in the game (the manifest variant count). */
  variants: number;
  /** Target true peak in dBTP after trimming (always at or under -1). */
  peakDb: number;
}

const MUSIC_TAIL = 'Instrumental only, no vocals, no drums, no percussion loops.';
const LOOP_TAIL = 'Steady level from the first second to the last, no intro build, no ending, no fade out, seamless and loopable.';

export const MUSIC_JOBS: readonly MusicJob[] = [
  {
    id: 'menu-theme',
    prompt: `Sparse, warm ambient: felt piano, soft analog pads, gentle marimba motifs, curious and wondrous, 72 bpm, loopable. A quiet university lab late at night. ${MUSIC_TAIL} ${LOOP_TAIL}`,
    seconds: 100,
    loopXfade: 4,
  },
  {
    id: 'lab-loop-a',
    prompt: `Lower-intensity variation of a sparse warm ambient theme for long concentration: soft analog pads and distant, widely spaced felt piano notes, calm and unobtrusive, 72 bpm. ${MUSIC_TAIL} ${LOOP_TAIL}`,
    seconds: 120,
    loopXfade: 4,
  },
  {
    id: 'lab-loop-b',
    prompt: `Lower-intensity variation of a sparse warm ambient theme for long concentration: gentle marimba and soft glassy mallet motifs over a low warm analog pad, curious and calm, very sparse, 72 bpm. ${MUSIC_TAIL} ${LOOP_TAIL}`,
    seconds: 120,
    loopXfade: 4,
  },
  {
    id: 'stinger-matched',
    prompt: `Short warm musical sting, about 5 seconds: felt piano and marimba resolve onto a gentle major chord, satisfied and kind, then a natural ring out. ${MUSIC_TAIL}`,
    seconds: 6,
  },
  {
    id: 'stinger-beat',
    // Shipped take. A retake with "a quick rising acoustic marimba arpeggio, then felt piano lands on a
    // bright major chord" rated lower (strings and synth bells), see the ledger.
    prompt: `Short bright musical sting, about 6 seconds: a rising marimba arpeggio lands on a shimmering major chord with soft analog pads and felt piano, triumphant but tender, then a natural ring out. ${MUSIC_TAIL}`,
    seconds: 7,
  },
  {
    id: 'stinger-missed',
    // Shipped take. A retake ("two soft felt piano notes and a gentle marimba answer") rated lower.
    prompt: `Short wry musical sting, about 5 seconds: felt piano plays a gentle unresolved suspended chord that softly falls a step, encouraging and a little amused, not sad, then a natural ring out. ${MUSIC_TAIL}`,
    seconds: 6,
  },
  {
    id: 'stinger-discovery',
    prompt: `Very short discovery sting, 3 seconds: a warm bright celesta and marimba flourish over a soft pad swell, a small moment of wonder, then a natural ring out. ${MUSIC_TAIL}`,
    seconds: 4,
  },
  {
    id: 'blob-welcome',
    prompt: `Tender welcome back motif, 6 seconds: felt piano with a soft music box and a warm analog pad, affectionate and gentle, like greeting a pet, then a natural ring out. ${MUSIC_TAIL}`,
    seconds: 7,
  },
];

export const AMB_JOBS: readonly AmbJob[] = [
  { id: 'room-tone', prompt: 'quiet university laboratory at night, low HVAC hum, very subtle electrical buzz, no voices, constant steady room tone', parts: 3, loop: true, filter: 'highpass=f=55,equalizer=f=110:t=q:w=1:g=-5,lowpass=f=6500,lowpass=f=6500' },
  { id: 'rain', prompt: 'soft steady rain against a large closed window, heard from inside a quiet room, muffled, gentle and warm, balanced stereo, no thunder, no dripping gutters', parts: 3, loop: true, filter: 'lowpass=f=8000' },
  { id: 'incubator', prompt: 'a laboratory incubator in a quiet room at night: a low soft compressor hum starts, runs for a while, then clicks off into quiet, then starts again; low frequency, gentle, no hiss', parts: 3, loop: false, filter: 'lowpass=f=5000' },
  { id: 'distant-building', prompt: 'a heavy wooden door closing far away down an empty concrete hallway at night, echoing softly, then a few faint building creaks, quiet hallway room tone throughout, no fan noise', parts: 3, loop: false, filter: 'lowpass=f=3500,lowpass=f=3500' },
];

const ONE = 'Single isolated sound, close-up, quiet room, no music.';

export const SFX_JOBS: readonly SfxJob[] = [
  { id: 'tweezers-oat', prompt: `A small soft tick as a tiny dry oat flake is dropped from tweezers onto wet gel, one event, close mic. ${ONE}`, seconds: 0.8, variants: 4, peakDb: -4 },
  { id: 'pipette-drip', prompt: `A single water drop falling from a laboratory pipette onto agar gel, a small wet plip. ${ONE}`, seconds: 0.8, variants: 4, peakDb: -5 },
  { id: 'petri-lid', prompt: `Lifting a glass petri dish lid and setting it back down, a light glass clink. ${ONE}`, seconds: 1.5, variants: 4, peakDb: -4 },
  { id: 'lightbox-click', prompt: `A small plastic rocker switch clicking on a desk LED light box, one crisp click. ${ONE}`, seconds: 0.5, variants: 4, peakDb: -5 },
  { id: 'salt-sprinkle', prompt: `A small pinch of salt crystals sprinkled onto a glass surface, a fine granular patter. ${ONE}`, seconds: 1.2, variants: 4, peakDb: -6 },
  { id: 'scalpel-slice', prompt: `A short soft wet squelch of a thin blade drawn through firm jelly, gentle and slick. ${ONE}`, seconds: 0.8, variants: 4, peakDb: -5 },
  { id: 'maze-wall', prompt: `One light tick of a thin plastic strip set down on a hard bench, small and crisp. ${ONE}`, seconds: 0.5, variants: 4, peakDb: -5 },
  { id: 'page-turn', prompt: `Turning a single page of a paper lab notebook, a crisp paper flip. ${ONE}`, seconds: 1.0, variants: 4, peakDb: -5 },
  { id: 'pencil-scribble', prompt: `A quick pencil scribble on paper, graphite writing a short note. ${ONE}`, seconds: 1.2, variants: 4, peakDb: -6 },
  { id: 'stamp', prompt: `A rubber stamp pressed firmly onto paper on a wooden desk, a solid thunk. ${ONE}`, seconds: 0.7, variants: 4, peakDb: -3 },
  { id: 'shutter', prompt: `A mechanical camera shutter firing once, a crisp click and clack. ${ONE}`, seconds: 0.6, variants: 3, peakDb: -4 },
  { id: 'timelapse', prompt: `A small electronic beep and a soft motor whirr of a time-lapse camera starting. ${ONE}`, seconds: 1.0, variants: 3, peakDb: -6 },
  { id: 'medal-chime', prompt: 'A warm bright award chime, glockenspiel and a soft bell, short and pleasant, a single flourish, no other sounds.', seconds: 2.0, variants: 3, peakDb: -5 },
  { id: 'discovery-chime', prompt: 'A subtle warm discovery chime, soft celesta notes rising, gentle and short, no other sounds.', seconds: 2.0, variants: 3, peakDb: -7 },
  // UI one-shots (not in ART_AUDIO's list; added so every control has a recorded sound)
  { id: 'ui-hover', prompt: `An extremely soft, tiny tick of a pencil tip lightly touching paper. ${ONE}`, seconds: 0.5, variants: 4, peakDb: -16 },
  { id: 'ui-click', prompt: `A soft fingertip tap on a thick paper index card, a small papery click. ${ONE}`, seconds: 0.5, variants: 4, peakDb: -9 },
  { id: 'card-open', prompt: `An index card sliding out of a paper sleeve, a short soft paper slide. ${ONE}`, seconds: 0.8, variants: 3, peakDb: -9 },
  { id: 'card-close', prompt: `An index card slid back and set down on a small paper stack, a short soft paper pat. ${ONE}`, seconds: 0.8, variants: 3, peakDb: -9 },
  { id: 'toggle', prompt: `A small soft mechanical toggle switch flipped, one muted click. ${ONE}`, seconds: 0.5, variants: 4, peakDb: -10 },
  { id: 'slider-tick', prompt: `One tiny, very quiet, soft plastic click of a small dial notch. ${ONE}`, seconds: 0.5, variants: 4, peakDb: -16 },
];
