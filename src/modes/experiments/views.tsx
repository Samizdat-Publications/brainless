// Brief and results screens of the level flow (notebook UI kit, ART_BIBLE 8). The PI's memos are
// shown as microcassette transcripts (ANTIGRAVITY_COMPARISON item 7) until the recordings exist.
import type { ComponentChildren } from 'preact';
import { Button, Label, Pencil, Tape, cx } from '../../ui/kit/kit.tsx';
import type { LevelDef } from '../../data/levels/index.ts';
import { HIGHWAY_COUNTRIES, type HighwayCountryId, type HighwayMap } from '../../data/maps/index.ts';
import { ResultsPlate, type PlateData } from '../../ui/results/plate.tsx';
import type { Kind } from './runner.ts';
import type { MedalTier } from './medals.ts';
import { parseVoScript, spokenSeconds } from './vo.ts';
import VO_MD from '../../../docs/VO_SCRIPT.md?raw';
import card1 from '../../../assets/art/cards/level1.jpg';
import card2 from '../../../assets/art/cards/level2.jpg';
import card3 from '../../../assets/art/cards/level3.jpg';
import card4 from '../../../assets/art/cards/level4.jpg';

const CARDS: Record<string, string> = { level1: card1, level2: card2, level3: card3, level4: card4 };
const VO = parseVoScript(VO_MD);
const COUNTRY_NAME: Record<HighwayCountryId, string> = { uk: 'Great Britain', usa: 'USA', germany: 'Germany', italy: 'Italy', spain: 'Spain' };

function Cassette(p: { id: string }) {
  return (
    <svg class="bl-cassette" viewBox="0 0 120 76" aria-hidden="true">
      <rect x="2" y="2" width="116" height="72" rx="6" />
      <rect x="12" y="10" width="96" height="30" rx="3" class="bl-cas-label" />
      <text x="60" y="30" text-anchor="middle">{p.id}</text>
      <circle cx="38" cy="54" r="9" /><circle cx="82" cy="54" r="9" />
      <circle cx="38" cy="54" r="3" class="bl-cas-hub" /><circle cx="82" cy="54" r="3" class="bl-cas-hub" />
      <path d="M47 54 H73" />
    </svg>
  );
}

/** A static waveform drawn from the transcript's word lengths (no audio yet). */
function Waveform(p: { text: string }) {
  const words = p.text.split(/\s+/).slice(0, 64);
  return (
    <svg class="bl-wave" viewBox={`0 0 ${words.length * 4} 24`} preserveAspectRatio="none" aria-hidden="true">
      {words.map((w, i) => { const h = 3 + Math.min(18, w.length * 2.1); return <line x1={i * 4 + 2} x2={i * 4 + 2} y1={12 - h / 2} y2={12 + h / 2} />; })}
    </svg>
  );
}

export function Memo(p: { voId: string; title: string; tilt?: number; compact?: boolean }) {
  const line = VO.get(p.voId);
  const text = line?.text ?? '';
  return (
    <div class={cx('bl-memo bl-card bl-paper bl-index', p.compact && 'is-compact')} style={{ transform: `rotate(${p.tilt ?? 0.6}deg)` }}>
      <Tape x="40%" y="-0.7rem" angle={2} />
      <div class="bl-memo-head">
        <Cassette id={p.voId} />
        <div class="bl-memo-meta">
          <Label>{p.title}</Label>
          <div class="bl-memo-from">From the PI, by microcassette</div>
          <Waveform text={text} />
          <div class="bl-memo-len">{`${Math.floor(spokenSeconds(text) / 60)}:${String(spokenSeconds(text) % 60).padStart(2, '0')}`} <span>transcript</span></div>
        </div>
      </div>
      <div class="bl-memo-text bl-scroll">{text.split('\n\n').map((para) => <p>{para}</p>)}</div>
    </div>
  );
}

function Numbers(p: { level: LevelDef }) {
  return (
    <dl class="bl-brief-nums">
      {p.level.card.numbers.slice(0, 4).map((n) => (<><dt>{n.label}</dt><dd>{n.value}</dd></>))}
    </dl>
  );
}

export function BriefView(p: { level: LevelDef; kind: Kind; country: HighwayCountryId; map: HighwayMap | null; onCountry: (c: HighwayCountryId) => void; onBegin: () => void; onBack: () => void }) {
  const l = p.level;
  return (
    <div class="bl-brief" data-flow="brief">
      <div class="bl-brief-paper bl-card bl-paper">
        <Tape x="-1rem" y="-0.6rem" angle={-7} />
        <div class="bl-brief-top">
          <Label>{`Experiment ${l.number}`}</Label>
          <span class="bl-brief-based">{l.basedOn}</span>
        </div>
        <h2 class="bl-brief-title">{l.title}</h2>
        <div class="bl-brief-body">
          <figure class="bl-brief-fig">
            <img src={CARDS[l.id]} alt={`Ink illustration for ${l.title}`} />
            <figcaption>{l.card.title}</figcaption>
          </figure>
          <div class="bl-brief-text">
            <p>{l.card.setup}</p>
            <Numbers level={l} />
          </div>
        </div>
        <div class="bl-brief-cite">{l.card.citations.slice(0, 2).map((c) => <p>{c.text}</p>)}</div>
      </div>
      <div class="bl-brief-side">
        <Memo voId={l.vo.brief} title="Voice memo" />
        <div class="bl-brief-task bl-card bl-paper bl-index">
          <Label>Tonight's job</Label>
          <p>{l.card.inGame}</p>
          {p.kind === 'highways' && (
            <div class="bl-countries" role="radiogroup" aria-label="Country">
              {HIGHWAY_COUNTRIES.map((c) => (
                <button type="button" role="radio" aria-checked={c === p.country} data-country={c} class={cx('bl-country', c === p.country && 'is-on')} onClick={() => p.onCountry(c)}>{COUNTRY_NAME[c]}</button>
              ))}
              {p.map && <Pencil class="bl-country-note">{`${p.map.nodes.length} urban areas, start in ${p.map.nodes.find((n) => n.id === p.map!.capital)?.name ?? 'the capital'}`}</Pencil>}
            </div>
          )}
          <div class="bl-brief-actions">
            <Button onClick={p.onBegin} class="bl-begin">Begin the experiment</Button>
            <Button quiet onClick={p.onBack} hotkey="Esc">Notebook</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const TIER_NAME: Record<MedalTier, string> = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };

function Unlocks(p: { level: LevelDef; medal: MedalTier | null }): ComponentChildren {
  if (!p.medal) return <Pencil>Earn a medal to unlock the next experiment.</Pencil>;
  const names: Record<string, string> = { tweezers: 'tweezers', pipette: 'pipette', lightBox: 'light box', mazeEditor: 'maze editor', lightProjector: 'light projector', networkOverlay: 'network overlay', mapLab: 'Map Lab' };
  const u = p.level.unlocks.filter((x) => x !== 'nextLevel').map((x) => names[x] ?? x);
  return <Pencil>{`Unlocked: ${[...u, ...(p.level.unlocks.includes('nextLevel') ? ['the next experiment'] : [])].join(', ')}.`}</Pencil>;
}

export function ResultsView(p: { data: PlateData; level: LevelDef; medal: MedalTier | null; reaction: 'matched' | 'beat' | 'missed'; next: (() => void) | null; again: () => void; back: () => void }) {
  const vo = p.level.vo[p.reaction];
  return (
    <div class="bl-resview" data-flow="results" data-medal={p.medal ?? 'none'}>
      <div class="bl-plate-wrap bl-card"><ResultsPlate data={p.data} /></div>
      <div class="bl-res-side">
        <div class="bl-res-medal bl-card bl-paper bl-index">
          <Label>Result</Label>
          <div class="bl-res-tier">{p.medal ? `${TIER_NAME[p.medal]} medal` : 'No medal yet'}</div>
          <p class="bl-res-desc">{p.medal ? p.level.medals[p.medal].description : p.level.success.description}</p>
          <Unlocks level={p.level} medal={p.medal} />
          <div class="bl-res-memo">
            <div class="bl-res-memo-head"><Cassette id={vo} /><Label>The PI, on tape</Label></div>
            <p>{VO.get(vo)?.text ?? ''}</p>
          </div>
          <div class="bl-res-actions">
            {p.next && <Button onClick={p.next} class="bl-next">Next experiment</Button>}
            <Button quiet onClick={p.again}>Run it again</Button>
            <Button quiet onClick={p.back} hotkey="Esc">Notebook</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
