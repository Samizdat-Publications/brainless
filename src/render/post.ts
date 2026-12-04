// Post chain (TECH 5.3, ART_BIBLE "Post"): scene pass (half float) -> depth of field -> bloom
// -> AgX tone map and sRGB -> warm/cool split-tone LUT -> edge chromatic aberration ->
// vignette -> film grain -> blue-noise-ish dither (kills 8-bit banding in the gel gradients).
import * as THREE from 'three/webgpu';
import type { UF } from './floor.ts';
import { pass, mrt, output, velocity, texture3D, uniform, float, vec2, vec3, vec4, mix, smoothstep, length, screenUV, screenCoordinate, screenSize, renderOutput, hash, time, add, clamp, max, dot } from 'three/tsl';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js';
import { lut3D } from 'three/addons/tsl/display/Lut3DNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';

export interface PostUniforms {
  focus: UF;
  focalLength: UF;
  bokeh: UF;
  bloomStrength: UF;
  vignette: UF;
  grain: UF;
  ca: UF;
  lut: UF;
  grainSeed: UF;
  dither: UF;
  /** 1 = depth of field on; 0 = bypass (flicker metric only: three's DOF composites at half resolution). */
  dofMix: UF;
  /** 1 = temporal reprojection AA on; 0 = off (flicker-metric ceiling). */
  traaMix: UF;
  /** M7 microscope transition: iris radius (1 = fully open, 0 = shut) and a fade to dark (1 = none). */
  iris: UF;
  fade: UF;
}

/** A 32^3 grade: lifted, slightly cool shadows, warm highlights, gentle saturation boost for yellow. */
export function makeGradeLut(size = 32): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size * 4);
  const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        let R = r / (size - 1); let G = g / (size - 1); let B = b / (size - 1);
        const L = lum(R, G, B);
        // Split tone: shadows toward #1C2329 blue-gray, highlights toward lamp #FFD8A0.
        const sh = Math.max(0, 1 - L * 2.2); const hi = Math.max(0, L * 1.6 - 0.6);
        R += -0.012 * sh + 0.03 * hi; G += 0.0 * sh + 0.012 * hi; B += 0.022 * sh - 0.03 * hi;
        // Saturation: +8% overall, more on warm hues (the gel), less on cool (agar stays calm).
        const warm = Math.max(0, Math.min(1, (R - B) * 2));
        const sat = 1.06 + 0.08 * warm;
        R = L + (R - L) * sat; G = L + (G - L) * sat; B = L + (B - L) * sat;
        // Toe lift: night shadows never crush to pure black.
        const lift = 0.012;
        R = lift + R * (1 - lift); G = lift + G * (1 - lift); B = lift + B * (1 - lift);
        const i = (b * size * size + g * size + r) * 4;
        data[i] = Math.round(Math.min(1, Math.max(0, R)) * 255);
        data[i + 1] = Math.round(Math.min(1, Math.max(0, G)) * 255);
        data[i + 2] = Math.round(Math.min(1, Math.max(0, B)) * 255);
        data[i + 3] = 255;
      }
    }
  }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

export function makePost(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, useTraa = false, shared?: PostUniforms): { pipeline: THREE.RenderPipeline; uniforms: PostUniforms } {
  const U: PostUniforms = shared ?? {
    focus: uniform(1.0), focalLength: uniform(0.25), bokeh: uniform(1.0),
    bloomStrength: uniform(0.12), vignette: uniform(0.35), grain: uniform(0.025), ca: uniform(0.06), lut: uniform(1.0), grainSeed: uniform(0), dither: uniform(1.0), dofMix: uniform(1.0), traaMix: uniform(1.0), iris: uniform(1.0), fade: uniform(1.0),
  };
  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  // 4x MSAA: oat cards and glass edges are geometry; without it they stair-step under pans.
  const scenePass = pass(scene, camera, { samples: 4 });
  let color: THREE.Node<'vec4'>;
  if (useTraa) {
    // TRAA (PLAN 2.4: "only if the metric says it helps"). Measured in M2: it cut pan shimmer
    // but its jitter made the still image shimmer (0.7 L* frame to frame), so it is off by default.
    scenePass.setMRT(mrt({ output, velocity }));
    const raw = scenePass.getTextureNode('output');
    const aa = traa(raw, scenePass.getTextureNode('depth'), scenePass.getTextureNode('velocity'), camera);
    color = mix(raw, aa as unknown as THREE.Node<'vec4'>, U.traaMix);
  } else {
    color = scenePass.getTextureNode('output');
  }
  const viewZ = scenePass.getViewZNode();
  const focused = dof(color, viewZ, U.focus, U.focalLength, U.bokeh);
  const glow = bloom(color, 1.0, 0.55, 0.9);
  glow.strength = U.bloomStrength;
  const v4 = (n: unknown) => n as THREE.Node<'vec4'>; // addon nodes are typed as TempNode
  const hdr = add(mix(v4(color), v4(focused), U.dofMix), v4(glow));
  const ldr = renderOutput(hdr);
  const graded = mix(ldr, v4(lut3D(ldr, texture3D(makeGradeLut()), 32, float(1))), U.lut);
  const aberr = v4(chromaticAberration(graded, U.ca, vec2(0.5, 0.5), float(1.0)));
  const d = length(screenUV.sub(0.5).mul(vec2(1.0, 0.82)));
  const vig = mix(float(1), smoothstep(0.85, 0.25, d), U.vignette);
  // Microscope dive: a soft-edged round iris closing on the frame centre, and a fade (reduce motion).
  const irisSoft = screenSize.y.mul(0.012).add(1.0);
  const irisR = mix(irisSoft.negate(), length(screenSize).mul(0.5).add(irisSoft.mul(2)), U.iris);
  const iris = float(1).sub(smoothstep(irisR.sub(irisSoft), irisR.add(irisSoft), length(screenCoordinate.xy.sub(screenSize.mul(0.5)))));
  const base = vec3(aberr.rgb).mul(vig).mul(iris).mul(U.fade);
  // Grain on luminance, stronger in the mids; plus a 1/255 triangular dither.
  const seed = U.grainSeed.add(time.mul(0.0));
  const pix = screenCoordinate.xy.floor();
  const n1 = hash(pix.x.add(pix.y.mul(7919.0)).add(seed.mul(104729.0)));
  const n2 = hash(pix.x.mul(13.0).add(pix.y.mul(3571.0)).add(seed.mul(15485.0)).add(0.5));
  const lumv = dot(base, vec3(0.2126, 0.7152, 0.0722));
  const mid = clamp(float(1).sub(lumv.sub(0.45).abs().mul(1.6)), 0.25, 1.0);
  const g = n1.sub(0.5).mul(U.grain).mul(mid);
  const dither = n1.add(n2).sub(1.0).div(255.0).mul(U.dither);
  pipeline.outputNode = vec4(max(base.add(g).add(dither), vec3(0)), 1.0);
  return { pipeline, uniforms: U };
}
