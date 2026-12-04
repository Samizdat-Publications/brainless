// Mode router (PLAN M4 task 1). Every layer stays mounted and fades with CSS, so switching modes
// never hard-cuts; only the layer for the current mode takes input.
import { mode, loading } from './state.ts';
import { isRunMode } from './shell.ts';
import { MainMenu } from '../ui/menu/MainMenu.tsx';
import { Hud, ResultsLayer } from '../ui/hud/Hud.tsx';
import { Loading } from '../ui/Loading.tsx';
import { cx } from '../ui/kit/kit.tsx';
import { BeatLayer } from '../modes/beat/BeatLayer.tsx';
import { MapLabPicker, MapLabPanel } from '../modes/maplab/MapLabLayer.tsx';
import { BlobLayer } from '../modes/blob/BlobLayer.tsx';

export function App() {
  const m = mode.value;
  const run = isRunMode(m);
  return (
    <>
      <div class={cx('bl-layer', (m === 'menu' || m === 'maplab') && 'is-on')}><div class="bl-dim" /></div>
      <div class={cx('bl-layer', m === 'menu' && 'is-on')} data-layer="menu"><MainMenu /></div>
      <div class={cx('bl-layer', run && 'is-on')} data-layer="hud"><Hud /></div>
      <div class={cx('bl-layer', m === 'beat' && 'is-on')} data-layer="beat"><BeatLayer /></div>
      <div class={cx('bl-layer', m === 'maplab' && 'is-on')} data-layer="maplab"><MapLabPicker /></div>
      <div class={cx('bl-layer', m === 'mapgrow' && 'is-on')} data-layer="mapgrow"><MapLabPanel /></div>
      <div class={cx('bl-layer', m === 'blob' && 'is-on')} data-layer="blob"><BlobLayer /></div>
      <div class={cx('bl-layer', run && 'is-on')} data-layer="results"><ResultsLayer /></div>
      <div class={cx('bl-layer', loading.value.visible && 'is-on')} data-layer="loading"><Loading /></div>
    </>
  );
}
