// The dish floor: agar plus the living gel, in ONE material (no transparency sorting, and the
// light-box backlight passes through agar and gel in the same shader). TECH 5.1.
//
// Inputs (gel texture from render/gelfield.ts, full mips): R coverage, G optical height,
// B front-ness, A slime residue.
//
// Look recipe (ART_BIBLE "The gel"):
// - Height = optical height plus a thin "fan sheet" in the front zone, pulsed by the shuttle
//   streaming wave; normals from bicubic central differences at the pixel's own mip level.
// - Beer-Lambert: blue is absorbed fastest, then green, so thin gel reads pale lemon and lets
//   the agar show through, thick tubes read deep yellow-orange and opaque.
// - Wet gloss: low roughness plus a clearcoat on gel, roughness raised by normal variance
//   (fwidth) so thin tubes do not sparkle.
// - Light box: backlight times agar transmission times gel transmittance, as emission
//   (stained glass), eased by uLightBox.
// - Slime residue: a faint glossy tan film where the mold has been and left.
// - Level mask (M3, render/level.ts; black when no level is loaded): R = light falling on the
//   agar (a warm-white pool with feathered edges and a faint halo, scaled by uLightPool), G = a flat
//   plastic film lying on the agar (milky, glossy). Swap the texture with uniforms.levelMask.value.
import * as THREE from 'three/webgpu';
import {
  texture, textureBicubicLevel, uniform, positionWorld, vec2, vec3, vec4, float, exp, mix, smoothstep, clamp,
  max, min, dot, dFdx, dFdy, sin, length, log2, fwidth, int, floor, fract, normalize, transformNormalToView, mx_noise_float, mx_worley_noise_vec2, sqrt, pow, cameraPosition,
} from 'three/tsl';

export type UF = THREE.UniformNode<'float', number>;
export type UV2 = THREE.UniformNode<'vec2', THREE.Vector2>;
type V2 = THREE.Node<'vec2'>;

export const AGAR_TOP = 0.042; // world units (1 unit = field width, about 96 mm)
export const DISH_R = 0.47;

/** Linear-space colors from the ART_BIBLE palette. */
const lin = (hex: number) => new THREE.Color(hex).convertSRGBToLinear();

export interface FloorUniforms {
  lightBox: UF;
  height: UF;
  absorb: UF;
  oscPhase: UF;
  oscCenter: UV2;
  oscAmp: UF;
  /** Render-side front film and lace (0 = off: since M2 the sim's fan front makes its own lace). */
  sheet: UF;
  /** Analytic lamp glint on wet gel (Blinn-Phong on top of the PBR lobe). */
  glint: UF;
  lampPos: THREE.UniformNode<'vec3', THREE.Vector3>;
  backlight: UF;
  time: UF;
  /** 1 = plain bilinear at level 0 (the flicker metric's ceiling); 0 = the real filtering. */
  aaOff: UF;
  /** Specular anti-aliasing strength (normal variance to roughness). */
  specAA: UF;
  /** Mip bias in levels: prefilters the gel a little more than the pixel footprint (anti-shimmer). */
  lodBias: UF;
  /** Normal stencil width in footprints (wider = smoother relief, less shimmer). */
  nStencil: UF;
  /** Level mask texture node (R light, G plastic film); set `.value` to a level's mask. */
  levelMask: THREE.TextureNode;
  /** Strength of the light pool from the mask's R channel (0 = off). */
  lightPool: UF;
  /** Dye tracer texture (half-res, R = dye amount; sim dye.ts) and its absorption strength. */
  dyeTex: THREE.TextureNode;
  dyeStrength: UF;
}

/** A 1x1 black mask: no light, no plastic. */
function blankMask(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = THREE.NoColorSpace;
  // Filtered like the level masks that replace it (render/level.ts): a nearest-filtered texture compiles
  // to a different shader (textureLoad, no sampler), so swapping in a level mask recompiled the floor.
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

export function makeFloor(gelTex: THREE.Texture, fieldSize: number, dyeTex?: THREE.Texture): { mesh: THREE.Mesh; uniforms: FloorUniforms; material: THREE.MeshPhysicalNodeMaterial } {
  const U: FloorUniforms = {
    lightBox: uniform(0),
    height: uniform(0.003),
    absorb: uniform(2.6),
    oscPhase: uniform(0),
    oscCenter: uniform(new THREE.Vector2(0.5, 0.5)),
    oscAmp: uniform(0.05),
    sheet: uniform(0.0),
    glint: uniform(1.0),
    lampPos: uniform(new THREE.Vector3(-0.9, 1.35, -0.55)),
    backlight: uniform(1.1),
    time: uniform(0),
    aaOff: uniform(0),
    specAA: uniform(0.0),
    nStencil: uniform(1.0),
    lodBias: uniform(0.0),
    levelMask: texture(blankMask()),
    lightPool: uniform(0),
    dyeTex: texture(dyeTex ?? blankMask()),
    dyeStrength: uniform(2.2),
  };
  // Uniforms, not constants: a constant baked the field size into the WGSL, so each dish size (2048 on
  // the menu, smaller on the levels and the Blob) was a different shader and paid a fresh 7 to 8 s
  // compile on every mode entry. As uniforms every dish shares one floor pipeline.
  const N = uniform(fieldSize);
  const texel = uniform(1 / fieldSize);

  // Albedos are pre-saturated so that after AgX the displayed gel matches the bible (#F6E27A thin, #E8A317 thick).
  const thin = vec3(...lin(0xf6dc4a).toArray());
  const thick = vec3(...lin(0xf0b424).toArray());
  // Clear agar on a dark light box reads dark teal-gray (the surface below shows through), so the gel pops (style frame SF2).
  const agarCol = vec3(...lin(0x6d858d).toArray());
  const agarLit = vec3(...lin(0xe9f1f2).toArray());
  const slimeTint = vec3(...lin(0xd9cfa0).toArray());

  const mat = new THREE.MeshPhysicalNodeMaterial();
  mat.metalness = 0;

  // Field uv from world position (field u = x + 0.5, v = z + 0.5).
  const fuv = vec2(positionWorld.x.add(0.5), positionWorld.z.add(0.5));
  // The pixel's footprint in texels picks the mip; normals and coverage use the same level.
  const fp = max(fwidth(fuv.x), fwidth(fuv.y)).mul(N);
  const lod = max(float(0), log2(max(fp, float(1e-4))).add(U.lodBias)).mul(float(1).sub(U.aaOff));

  // aaOff (flicker-metric ceiling): plain bilinear at level 0 instead of mip-matched bicubic.
  const sampleAt = (p: V2) => mix(textureBicubicLevel(texture(gelTex, p), lod), texture(gelTex, p).level(float(0)), U.aaOff);

  // The advancing front (M1 follow-up: one broad fan, not radial pseudopods). Like the real
  // plasmodium, the leading margin is a solid sheet that perforates behind into a lace of
  // holes, the holes growing with age until only veins are left:
  // - extent: front-ness averaged over about 22 texels joins neighbouring pseudopods into one
  //   fan; its margin is scalloped by low-frequency noise;
  // - holes: agar windows around Worley feature points whose radius grows as the cells age
  //   (fine front-ness falls), static in dish space so nothing boils, faded to their mean
  //   coverage when a mesh cell gets smaller than a few pixels.
  const frontLayers = (p: V2) => {
    const fA = texture(gelTex, p).level(max(lod, float(4.5))).b;
    const fN = texture(gelTex, p).level(max(lod, float(1.5))).b;
    const lobes = mx_noise_float(vec3(p.mul(30.0), 0.0)).mul(0.35).add(mx_noise_float(vec3(p.mul(95.0), 2.0)).mul(0.15));
    const extent = smoothstep(0.1, 0.3, fA.mul(float(1).add(lobes))).mul(U.sheet);
    const jit = mx_noise_float(vec3(p.mul(60.0), 4.0)).mul(0.08);
    const w = mx_worley_noise_vec2(p.mul(170.0).add(jit));
    const age = float(1).sub(smoothstep(0.15, 0.8, fN));
    const holeR = mix(float(-0.05), float(0.5), age).add(lobes.mul(0.15));
    const fwE = max(fwidth(w.x), float(1e-4));
    // Edges at least about 3 pixels wide: the film's relief makes highlights there, and a sharper
    // edge shimmers under camera motion (flicker metric).
    const ew = fwE.mul(1.6).add(0.07);
    const holeRaw = float(1).sub(smoothstep(holeR.sub(ew), holeR.add(ew), w.x));
    const meshFade = smoothstep(float(4.0), float(1.5), fp);
    const hole = mix(age.mul(0.45), holeRaw, meshFade);
    const film = extent.mul(float(1).sub(hole));
    const rim = extent.mul(float(1).sub(age));
    return { extent, film, rim };
  };

  const heightAt = (p: V2) => {
    const s = sampleAt(p);
    const f = frontLayers(p);
    // Shuttle streaming: a traveling wave modulates tube height by about 5%.
    const d = length(p.sub(U.oscCenter));
    const pulse = float(1).add(sin(U.oscPhase.sub(d.mul(60.0))).mul(U.oscAmp));
    const film = f.film.mul(0.1).add(f.rim.mul(0.05));
    // Thick gel is never a flat plateau: a gentle low-frequency swell gives the lamp something to
    // glint on (static in dish space, so it never boils).
    const swell = mx_noise_float(vec3(p.mul(26.0), 7.0)).mul(0.5).add(0.5).mul(smoothstep(0.45, 0.95, s.g)).mul(0.22);
    return max(s.g.mul(pulse).add(swell), film).mul(U.height);
  };

  const shade = () => {
    const s = sampleAt(fuv);
    const cov = s.r;
    const slime = s.a;
    const mask = U.levelMask.sample(fuv);
    // Light: filtered by hand (smooth bilinear over the mask's texels), so a 512 mask seen at Macro zoom
    // has a soft edge instead of a staircase of texels.
    const mSize = vec2(U.levelMask.size(int(0)) as unknown as THREE.Node<'ivec2'>);
    const mp = fuv.mul(mSize).sub(0.5);
    const m0 = floor(mp);
    const mfr = fract(mp);
    const mw = mfr.mul(mfr).mul(float(3).sub(mfr.mul(2)));
    const tap = (ox: number, oy: number) => U.levelMask.sample(m0.add(vec2(ox, oy)).add(0.5).div(mSize)).r;
    const lit = mix(mix(tap(0, 0), tap(1, 0), mw.x), mix(tap(0, 1), tap(1, 1), mw.x), mw.y).mul(U.lightPool);
    const plastic = mask.g;
    const f = frontLayers(fuv);

    // Normal from central differences at a footprint-matched offset.
    const e = max(texel, fp.mul(texel)).mul(U.nStencil);
    const hx0 = heightAt(fuv.sub(vec2(e, 0)));
    const hx1 = heightAt(fuv.add(vec2(e, 0)));
    const hz0 = heightAt(fuv.sub(vec2(0, e)));
    const hz1 = heightAt(fuv.add(vec2(0, e)));
    const dx = hx1.sub(hx0).div(e.mul(2));
    const dz = hz1.sub(hz0).div(e.mul(2));
    // Agar micro-relief: very low amplitude, so the lamp highlight on bare agar is not a mirror.
    const an = mx_noise_float(vec3(fuv.mul(140.0), 1.7)).mul(0.012);
    const an2 = mx_noise_float(vec3(fuv.mul(140.0), 5.3)).mul(0.012);
    const nW = normalize(vec3(dx.negate().add(an), 1.0, dz.negate().add(an2)));

    // Optical depth: tube height plus the thin sheet, scaled by absorption.
    const tubeH = s.g.mul(cov);
    const film = f.film.mul(0.1).add(f.rim.mul(0.06));
    const od = max(tubeH, film).mul(U.absorb);
    const sigma = vec3(0.02, 0.14, 1.3);
    const T = exp(sigma.mul(od).negate());
    const gelAmt = clamp(max(cov, f.film), 0.0, 1.0);
    // Physarum is strongly pigmented: even a thin film reads clearly yellow.
    const opacity = float(1).sub(exp(od.mul(-8.0)));
    // Sclerotium crust (S7, ART_BIBLE #A0522D, matte and cracked): the colony's dryness rides in B as a
    // negative value. The crust darkens toward rust-brown and splits along static cracks (Worley edges in
    // dish space, so nothing boils); a drying colony shades over gradually, a reviving one back.
    const dry = clamp(s.b.negate(), 0.0, 1.0);
    const crackW = mx_worley_noise_vec2(fuv.mul(420.0));
    const crack = float(1).sub(smoothstep(0.02, 0.09, crackW.y.sub(crackW.x))).mul(dry);
    const crust = mix(vec3(...lin(0x8c5a33).toArray()), vec3(...lin(0x45291a).toArray()), crack.mul(0.8));
    const body = mix(mix(thin, thick, smoothstep(0.15, 0.85, s.g)), crust, smoothstep(0.1, 0.9, dry));

    // Albedo: agar seen through the gel (tinted by T), blended toward the gel body by opacity.
    const agar = mix(agarCol, agarCol.mul(vec3(0.97, 0.985, 1.0)), mx_noise_float(vec3(fuv.mul(9.0), 3.1)).mul(0.5).add(0.5));
    const agarSlimed = mix(agar, agar.mul(slimeTint), clamp(slime.mul(0.6), 0.0, 0.6));
    const through = agarSlimed.mul(T);
    // Dye tracer: blue food colouring (absorbs red and green) by Beer-Lambert along the gel's optical
    // depth, so dyed thick tubes read darker than thin ones. The yellow pigment passes almost no blue, so a
    // pure transmission filter would only darken it to olive: the ink also scatters, so the dyed body
    // blends toward the ink's own colour by the same optical depth. Exactly unchanged where there is no dye.
    const dyeC = clamp(U.dyeTex.sample(fuv).r, 0.0, 4.0);
    const sigmaDye = vec3(1.9, 1.25, 0.12);
    const dyeOd = dyeC.mul(od.add(0.25)).mul(U.dyeStrength);
    const Tdye = exp(sigmaDye.mul(dyeOd).negate());
    // Seen from above, food colouring reads by its concentration more than by the tube's depth: even a
    // dilute smear in a thin tube is plainly blue (critic r00: "no visible ink"). dyeVis saturates by
    // about a tenth of a fresh drop, so the ink stays readable as it spreads along the network.
    const dyeVis = float(1).sub(exp(dyeC.mul(-6.0)));
    const inkAmt = max(float(1).sub(exp(dyeOd.mul(-1.6))), dyeVis.mul(0.9));
    const ink = vec3(...lin(0x1f4fe0).toArray()).mul(exp(od.mul(-0.35)));
    const albedoGel = mix(mix(through, body, opacity).mul(mix(vec3(1.0), Tdye, 0.5)), ink, inkAmt.mul(gelAmt));
    // A faint blue lift so the ink holds its hue under the warm lamp and the tone map (not on the light box).
    const inkGlow = vec3(...lin(0x2f6cff).toArray()).mul(dyeVis.mul(gelAmt).mul(0.16)).mul(float(1).sub(U.lightBox));
    // Flat plastic film: milky, a little lighter than the agar it covers.
    const albedo = mix(albedoGel, agarCol.mul(vec3(1.22, 1.25, 1.25)), plastic.mul(0.55));

    // Roughness: wet gel is glossy; bare agar a little less; raised by normal variance.
    // Specular anti-aliasing (Tokuyoshi and Kaplanyan), OFF by default (specAA 0): measured in
    // M2, per-quad derivatives of the normal flicker themselves and tripled pan shimmer.
    const dnx = dFdx(nW); const dny = dFdy(nW);
    const kVar = min(dot(dnx, dnx).add(dot(dny, dny)).mul(U.specAA), float(0.25));
    const filt = (r: THREE.Node<'float'>) => sqrt(sqrt(r.mul(r).mul(r).mul(r).add(kVar)));
    // The desk lamp is a shaded bulb, not a point: around its mirror point (the upper left of the dish
    // in Macro) the gel's highlight spreads into a broad, dim sheen instead of a white starburst through
    // bloom (O9). mirrorZone is 1 where the flat agar would mirror the lamp into the camera.
    const Hflat = normalize(normalize(U.lampPos.sub(positionWorld)).add(normalize(cameraPosition.sub(positionWorld))));
    const mirrorZone = smoothstep(0.992, 0.9992, Hflat.y);
    const baseR = max(max(mix(mix(float(0.42), float(0.16), gelAmt), float(0.22), plastic), mirrorZone.mul(0.2)), dry.mul(gelAmt).mul(0.62));
    const rough = clamp(filt(baseR), 0.08, 0.95);
    const ccRough = clamp(filt(max(float(0.1), mirrorZone.mul(0.18))), 0.04, 0.95);

    // Light box: backlight through agar, then through the gel. Thick tubes go deep orange.
    // Backlit path length is longer (light crosses the whole gel), so absorption is stronger.
    // Seen from the Bench (the dish a few hundred pixels across), each pixel averages several texels: the
    // mip level's coverage and height fall toward bare agar and the backlit network washed out to an empty
    // white plate (M8 release fix). Backlit gel is a filter, so a pixel that is a third covered still dims
    // and tints by a third of a tube: the coverage and optical depth are lifted by the mip level so the
    // pixel's filtering matches the tubes under it. At Macro zoom (level 0 to 1) nothing changes.
    const lbLift = float(1).add(clamp(lod.sub(0.5), 0.0, 3.0).mul(0.9));
    const gelLB = clamp(gelAmt.mul(lbLift), 0.0, 1.0);
    const odLB = od.mul(lbLift);
    const Tb = exp(sigma.mul(odLB).mul(7.0).negate());
    // Stained glass (O4): every bit of gel filters the light lemon at least (a thin film must read when
    // backlit, not vanish into the white), tube walls bend light away and draw as dark amber outlines
    // (slope of the gel surface), and the LED panel is brightest under the centre of the dish, falling
    // off toward the rim, so the plate has depth instead of a flat grey.
    const slope = length(vec2(dx, dz));
    const wall = smoothstep(0.12, 0.8, slope).mul(gelLB);
    const lemon = mix(vec3(1.0), vec3(1.0, 0.86, 0.42), clamp(gelLB.mul(1.4), 0.0, 1.0));
    const plateR = length(vec2(positionWorld.x, positionWorld.z));
    const plate = float(1).sub(smoothstep(0.04, 0.47, plateR).mul(0.58));
    const backGel = Tb.mul(Tdye).mul(Tdye).mul(Tdye).mul(lemon).mul(float(1).sub(wall.mul(0.45)));
    const back = agarLit.mul(mix(vec3(1.0), backGel, gelLB)).mul(plate).mul(U.backlight).mul(U.lightBox);
    // A soft inner glow in thick gel even under the lamp (subsurface stand-in).
    const glow = body.mul(opacity).mul(gelAmt).mul(0.09).mul(float(1).sub(U.lightBox)).mul(float(1).sub(inkAmt))
      // Backlit, the tube cores glow amber (light scattered inside the gel), so the network reads as lit glass.
      .add(vec3(...lin(0xe79a1c).toArray()).mul(float(1).sub(exp(odLB.mul(-8.0)))).mul(gelLB).mul(float(1).sub(wall)).mul(0.22).mul(U.lightBox).mul(U.backlight));

    // Wet glint: the lamp reflected in the gel's skin. Exponent drops where the normal varies
    // within the pixel footprint so thin ridges do not sparkle.
    const Lw = normalize(U.lampPos.sub(positionWorld));
    const Vw = normalize(cameraPosition.sub(positionWorld));
    const Hw = normalize(Lw.add(Vw));
    const expo = mix(float(70), float(20), clamp(fp.sub(1.0), 0.0, 1.0));
    const lampLin = vec3(...lin(0xffd8a0).toArray());
    const nh = max(dot(nW, Hw), float(0));
    // Capped: where the gel lies on the lamp's mirror point (upper left of the dish in Macro) the uncapped
    // lobe summed to a white starburst through bloom (O9); capped it stays a wet ridge highlight.
    const glintTerm = lampLin.mul(min(pow(nh, expo).mul(1.6), float(0.5))).mul(gelAmt).mul(U.glint).mul(float(1).sub(mirrorZone.mul(0.8))).mul(float(1).sub(dry.mul(0.85)));
    // Wet agar: a broad, faint sheen of the lamp so the bare surface reads as glossy, not void.
    const sheen = lampLin.mul(pow(nh, float(40))).mul(float(1).sub(gelAmt)).mul(0.06).mul(float(1).sub(U.lightBox)).mul(float(1).sub(mirrorZone.mul(0.6)));
    // Light pool: light falling on clear agar lights the agar and the surface below it. Warm
    // white, strongest in the core; dimmed under the light box (the backlight swamps it).
    // A projector throws a crisp-edged pool of cool white light (critic r00: the soft warm ramp read as a
    // beige smudge): a sharp core, a little spill outside it, and a faint brighter rim at the edge.
    // M8 release fix: the crisp additive pool read as an opaque grey sausage painted over the gel. Light
    // falling on the agar lights what is there: the pool is the surface's own albedo times the projector's
    // light (lit agar goes pale teal-white, lit gel bright lemon, so the tubes stay visible inside it), with
    // a soft falloff over the whole feather and a faint glow in the gel's depth, as a real lit patch reads.
    const poolCol = vec3(...lin(0xfff6e6).toArray());
    const soft = smoothstep(0.0, 1.0, lit);
    const coreL = soft.mul(soft);
    const lightOn = albedoGel.mul(poolCol).mul(coreL.mul(2.4).add(soft.mul(0.5)));
    const halo = poolCol.mul(soft.mul(0.035));
    const pool = lightOn.add(halo).mul(float(1).sub(U.lightBox.mul(0.75)));
    // Plastic catches a broad lamp sheen of its own.
    const filmSheen = lampLin.mul(pow(nh, float(24))).mul(plastic).mul(0.1).mul(float(1).sub(U.lightBox));
    return { mirrorZone, dry, albedo, nW, rough, ccRough, gelAmt: max(gelAmt, plastic.mul(0.8)), slime, emissive: back.add(glow).add(glintTerm).add(sheen).add(pool).add(filmSheen).add(inkGlow) };
  };

  const r = shade();
  mat.colorNode = vec4(r.albedo.mul(float(1).sub(U.lightBox.mul(0.85))), 1.0);
  mat.normalNode = transformNormalToView(r.nW);
  mat.roughnessNode = r.rough;
  mat.clearcoatNode = clamp(r.gelAmt.mul(float(1).sub(r.dry.mul(0.9))).add(r.slime.mul(0.35).mul(float(1).sub(r.mirrorZone))), 0.0, 1.0).mul(float(1).sub(r.mirrorZone.mul(0.8)));
  mat.clearcoatRoughnessNode = r.ccRough;
  mat.emissiveNode = r.emissive;
  mat.specularIntensityNode = float(1).sub(r.mirrorZone.mul(0.85));

  const geo = new THREE.CircleGeometry(DISH_R, 256);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = AGAR_TOP;
  // No shadow-map lookups on the agar: the shadow filter shimmered under camera motion (flicker
  // metric, M2). Food and props carry soft contact-shadow decals instead.
  mesh.receiveShadow = false;
  return { mesh, uniforms: U, material: mat };
}
