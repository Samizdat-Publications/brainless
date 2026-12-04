// "WebGPU not available" (M8 S4, STUDIO_PIPELINE 6.5): a notebook page over the dimmed bench with a
// short plain explanation, the browsers that run the game, and the trailer slot. Until the trailer
// exists the slot shows our poster plate; when assets/art/trailer.mp4 lands it plays there instead.
// Force it with ?nogpu=1.
import './loading.css';
import { Label, PaperCard, Stamp, Tape } from './kit/kit.tsx';

const POSTER = new URL('../../assets/art/poster-1280.jpg', import.meta.url).href;
const TRAILER = Object.values(import.meta.glob<string>('../../assets/art/trailer.mp4', { query: '?url', import: 'default', eager: true }))[0] ?? null;

export function NoGpu() {
  return (
    <div class="bl-ld" style={{ '--p': '0.55' }} data-page="nogpu">
      <div class="bl-ld-plate" />
      <div class="bl-ld-glow" />
      <div class="bl-nogpu">
        <PaperCard index class="bl-nogpu-card">
          <Tape x="44%" y="-0.7rem" angle={-3} />
          <div class="bl-ld-kicker"><Label>Lab notebook: a note on the door</Label><Stamp ink angle={-7}>Needs WebGPU</Stamp></div>
          <h1>BRAINLESS</h1>
          <h2>This browser cannot grow the slime mold.</h2>
          <p>BRAINLESS simulates millions of tiny pieces of a living cell on your graphics card, using a web feature called WebGPU. This browser, or this device, does not offer it, so the dish cannot be set up here.</p>
          <ul class="bl-nogpu-list">
            <li><b>Chrome or Edge</b><span>version 113 or newer, on Windows, macOS or ChromeOS</span></li>
            <li><b>Chrome on Android</b><span>version 121 or newer, on most recent phones</span></li>
            <li><b>Safari</b><span>version 26 or newer, on macOS, iPhone and iPad</span></li>
            <li><b>Firefox</b><span>version 141 or newer, on Windows</span></li>
          </ul>
          <p>If you are already on one of these, the graphics driver may be blocked or out of date: updating it, or turning on hardware acceleration in the browser settings, usually fixes it.</p>
          <p class="bl-nogpu-foot">A desktop or laptop with a dedicated graphics card gives the best dish.</p>
        </PaperCard>
        <div class="bl-nogpu-media">
          <div class="bl-nogpu-frame" data-slot="trailer">
            {TRAILER
              ? <video src={TRAILER} poster={POSTER} controls muted playsInline preload="metadata" />
              : <img src={POSTER} alt="A yellow slime mold network spread across agar in a petri dish, from the game." />}
          </div>
          <div class="bl-nogpu-cap">{TRAILER ? 'The trailer, captured in the game.' : 'A frame from the game: the culture after a night on the bench.'}</div>
        </div>
      </div>
    </div>
  );
}
