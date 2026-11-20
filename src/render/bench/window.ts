// Night window behind the bench: a single shader plane (no geometry, no textures).
// Out-of-focus city lights (bokeh discs with a brighter rim) seen through rain-streaked glass:
// running rivulets and static droplets bend the view of the lights behind them.
// Coordinates are the plane's local units (1 unit = 96 mm); local y = 0 is the sill.
import * as THREE from 'three/webgpu';
import { Fn, positionLocal, uniform, vec2, vec3, float, floor, fract, length, smoothstep, mix, hash, step, pow, abs, max } from 'three/tsl';

type F = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;

const lin = (h: number): V3 => { const c = new THREE.Color(h); return vec3(c.r, c.g, c.b); };

/** Deterministic per-cell random in [0, 1). Cell ids are offset so they stay positive. */
function cellHash(id: V2, salt: number): F {
  return hash(id.x.add(4096).mul(127).add(id.y.add(4096).mul(7919)).add(salt * 104729));
}

/** One layer of bokeh discs on a jittered grid. */
function bokehLayer(p: V2, cell: number, prob: number, rMin: number, rMax: number, gain: number, salt: number): V3 {
  const g = p.div(cell);
  const id = floor(g);
  const f = fract(g).sub(0.5);
  const h1 = cellHash(id, salt);
  const h2 = cellHash(id, salt + 1);
  const h3 = cellHash(id, salt + 2);
  const h4 = cellHash(id, salt + 3);
  const h5 = cellHash(id, salt + 4);
  const r = mix(float(rMin), float(rMax), h4).div(cell);
  const o = vec2(h2.sub(0.5), h3.sub(0.5)).mul(float(0.5).sub(r).max(0));
  const d = length(f.sub(o));
  const disc = smoothstep(r, r.mul(0.6), d);
  const rim = smoothstep(r.mul(0.4), r.mul(0.85), d).mul(disc).mul(0.18);
  const halo = smoothstep(r.mul(2.2), r, d).mul(0.06);
  const on = step(float(1 - prob), h1);
  const warm = lin(0xffc27a); const cool = lin(0xa9c4ff); const white = lin(0xf2eee4);
  const col = mix(mix(warm, cool, step(0.62, h5)), white, step(0.9, h5));
  const bright = mix(float(0.35), float(1.0), pow(h2, 2.0)).mul(gain);
  return col.mul(disc.add(rim).add(halo)).mul(on).mul(bright);
}

export interface WindowShader { material: THREE.MeshBasicNodeMaterial; time: THREE.UniformNode<'float', number> }

export function makeWindowMaterial(): WindowShader {
  const time = uniform(0);
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = Fn(() => {
    const p = positionLocal.xy;

    // Rain: rivulets. Thin columns, each with its own speed and phase; a drip head with a tail.
    const cw = 0.035;
    const col = floor(p.x.div(cw));
    const cx = fract(p.x.div(cw)).sub(0.5);
    const c1 = hash(col.add(9000).mul(31));
    const c2 = hash(col.add(9000).mul(57).add(11));
    const c3 = hash(col.add(9000).mul(91).add(23));
    const wob = cx.add(p.y.mul(9).add(c3.mul(40)).sin().mul(0.18));
    const line = pow(max(float(0), float(1).sub(abs(wob).mul(5.0))), 2.0);
    const phase = fract(p.y.mul(mix(float(0.5), float(1.2), c2)).add(time.mul(mix(float(0.08), float(0.25), c1))).add(c3));
    const drip = smoothstep(0.0, 0.04, phase).mul(smoothstep(0.55, 0.04, phase));
    const rivulet = line.mul(drip).mul(step(0.78, c1));

    // Rain: static droplets on the glass.
    const dc = 0.03;
    const dg = p.div(dc);
    const did = floor(dg);
    const df = fract(dg).sub(0.5);
    const dh = cellHash(did, 77);
    const doff = vec2(cellHash(did, 78).sub(0.5), cellHash(did, 79).sub(0.5)).mul(0.5);
    const dr = mix(float(0.1), float(0.3), cellHash(did, 80));
    const dv = df.sub(doff);
    const drop = smoothstep(dr, dr.mul(0.6), length(dv)).mul(step(0.45, dh));

    // Refraction: water bends the view of the lights behind it.
    const bend = vec2(wob.mul(0.06), 0).mul(rivulet).add(dv.mul(dc * 1.6).mul(drop));
    const q = p.add(bend);

    // City at night beyond the glass: dark sky, a faint warm haze at the horizon, then bokeh.
    const horizon = smoothstep(1.1, 0.0, q.y);
    let c: V3 = mix(lin(0x070b10), lin(0x141d27), horizon);
    c = c.add(lin(0x2a2418).mul(smoothstep(0.7, 0.05, q.y)).mul(0.6));
    const dense = smoothstep(1.4, 0.2, q.y);
    c = c.add(bokehLayer(q, 0.26, 0.5, 0.035, 0.075, 1.3, 1).mul(dense));
    c = c.add(bokehLayer(q.add(vec2(0.13, 0.07)), 0.16, 0.22, 0.02, 0.045, 0.8, 11).mul(dense));
    c = c.add(bokehLayer(q.add(vec2(0.41, 0.19)), 0.45, 0.3, 0.07, 0.13, 0.5, 21).mul(smoothstep(1.8, 0.4, q.y)));

    // Water catches a little of the cold window light and the city glow.
    const wet = rivulet.mul(0.6).add(drop.mul(0.35));
    c = c.mul(float(1).add(wet.mul(0.5))).add(lin(0x9fb6d8).mul(wet).mul(0.025));
    return c;
  })();
  m.fog = false;
  return { material: m, time };
}
