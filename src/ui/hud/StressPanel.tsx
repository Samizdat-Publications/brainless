// Sandbox stress test panel (M5 task 9, D-018): live fault tolerance, total length and tube count of
// the VISIBLE network (analysis worker, about once a second of real time, one request in flight), and a
// log of every attack made with the tools while it is open. The panel only measures; the attacks are the
// ordinary scalpel, salt and projector.
import { useEffect, useState } from 'preact/hooks';
import { hud } from '../../app/state.ts';
import { getLook, onAttack } from '../../app/shell.ts';
import { AttackLog, scoreReached } from '../../app/stress.ts';
import { Button, Label } from '../kit/kit.tsx';

/** One log per page (kept across open and close; attacks are only logged while open). */
const log = new AttackLog();

/** The sampling loop: analysis about once a second while the panel is open. Exposed for QA. */
async function sample(): Promise<void> {
  const look = getLook();
  if (!look) return;
  const t = look.sim.simSeconds;
  const live = await look.analyzeNow();
  if (!live) return;
  const sc = scoreReached(live.graph);
  if (!sc) return;
  log.add({ t, ft: sc.ft, tl: sc.tl, tubes: live.graph.edges.length });
}

export function StressPanel() {
  const [, setTick] = useState(0);
  useEffect(() => {
    let busy = false;
    let alive = true;
    const id = window.setInterval(() => {
      if (busy) return;
      busy = true;
      void sample().catch(() => {}).finally(() => { busy = false; if (alive) setTick((n) => n + 1); });
    }, 1000);
    const off = onAttack((kind, t) => { log.attack(kind, t); setTick((n) => n + 1); });
    (window as unknown as { __STRESS__?: AttackLog }).__STRESS__ = log;
    return () => { alive = false; window.clearInterval(id); off(); };
  }, []);
  const s = log.latest;
  const fmt = (v: number | undefined, d = 2) => (v !== undefined && Number.isFinite(v) ? v.toFixed(d) : '...');
  const lines = log.lines().slice(0, 6);
  return (
    <div class="bl-stress bl-card bl-paper bl-enter">
      <div class="bl-stress-head">
        <Label>Stress test</Label>
        <Button quiet onClick={() => { hud.stressOpen.value = false; }}>Close</Button>
      </div>
      <div class="bl-stress-row">
        <div class="bl-stress-stat"><span class="bl-stress-k">FT</span><span class="bl-stress-v">{fmt(s?.ft)}</span></div>
        <div class="bl-stress-stat"><span class="bl-stress-k">TL</span><span class="bl-stress-v">{fmt(s?.tl)}</span></div>
        <div class="bl-stress-stat"><span class="bl-stress-k">Tubes</span><span class="bl-stress-v">{fmt(s?.tubes, 0)}</span></div>
      </div>
      <p class="bl-toolcard-note">Fault tolerance and length of the network you can see, against the MST over the oats it has linked. Cut it, salt it or shine light on it, and watch it heal.</p>
      {lines.length > 0 && <ul class="bl-stress-log">{lines.map((l) => <li>{l}</li>)}</ul>}
    </div>
  );
}
