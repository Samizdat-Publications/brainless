// Loading screen with real progress (STUDIO_PIPELINE 6.5): fonts, GPU init, sim, scene, bench
// assets, sim warm-up. Also the styled "WebGPU not available" and start-up error pages.
import './hud/hud.css';
import { loading } from '../app/state.ts';
import { stageText } from '../app/shell.ts';
import { Label, PaperCard, Stamp, Tape } from './kit/kit.tsx';

export function Loading() {
  const l = loading.value;
  const pct = Math.round(Math.max(0, Math.min(1, l.frac)) * 100);
  return (
    <div class="bl-loading">
      <PaperCard index class="bl-load-card">
        <Tape x="42%" y="-0.7rem" angle={-2} />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: '1.75rem' }}>
          <Label>{l.error ? 'Lab notebook: problem' : 'Lab notebook'}</Label>
          {l.error && <Stamp ink angle={-6}>On hold</Stamp>}
        </div>
        <div class="bl-load-title">BRAINLESS</div>
        {l.error === 'webgpu' ? (
          <p class="bl-load-err">This browser cannot run the dish. BRAINLESS grows its slime mold on the graphics card through WebGPU, which this browser does not offer. A current Chrome or Edge on a desktop computer will run it.</p>
        ) : l.error ? (
          <p class="bl-load-err">The dish could not be set up: {l.error}. Reloading the page usually clears it; if it does not, the graphics driver may need an update.</p>
        ) : (
          <>
            <p class="bl-load-sub">{l.title}</p>
            <div class="bl-load-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div class="bl-load-fill" style={{ transform: `scaleX(${Math.max(0.02, l.frac)})` }} />
            </div>
            <div class="bl-load-stage"><span>{stageText(l.stage)}</span><span>{pct}%</span></div>
          </>
        )}
      </PaperCard>
    </div>
  );
}
