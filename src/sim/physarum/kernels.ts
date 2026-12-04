// Physarum WGSL kernels. Fields live in two arenas (f32 `F`, u32 `U`) indexed
// by channel offsets from the Layout uniform; see docs/M1_DESIGN.md.
import { AGENT_WGSL_LIB } from '../../core/agents/agents.ts';
import { LANES_WGSL } from '../../core/lanes/lanes.ts';
import { PARAMS_WGSL } from './params.ts';

export const FX = 256; // fixed-point scale of trail deposits
export const S_STEP = 0;
export const S_ALIVE = 16; // two banks of 64 slots, alternating by step parity
export const S_FOOD = 160; // cumulative bites per food object (256)
/** Cumulative agent-steps on repellent agar (repel >= habContactMin) per colony slot (64): habituation exposure. */
export const S_REPEL_SLOT = 416;
/** Per lane (128): 1 + the first step an agent of the lane stood on repellent agar (atomicMin; NO_STEP = never). */
export const S_LANE_CONTACT = 480;
/** Per food (256): 1 + the first step an agent stood on the food (atomicMin; NO_STEP = never). */
export const S_FOOD_FIRST = 608;
/** Per lane (128): cumulative displacement in cells times MOVE_FX (measureSpeed on). */
export const S_LANE_MOVE = 864;
/** Per lane (128): cumulative agent-steps (measureSpeed on). */
export const S_LANE_STEPS = 992;
/** Per colony slot (64): cumulative light under the slot's agents, LIGHT_FX per unit light per agent-step (stochastic rounding). */
export const S_LIGHT_SLOT = 1120;
export const S_WORDS = 1184;
/** Fixed-point scale of the light dose counters (small, so a fully lit 2M-agent dish does not wrap u32 between updates). */
export const LIGHT_FX = 4;
/** Value of an atomicMin step word that has seen nothing yet. */
export const NO_STEP = 0xffffffff;
/** Fixed-point scale of the per-lane displacement counters. */
export const MOVE_FX = 16;
/** Colony table buffer: per-slot anticipatory slowdown (64 f32) after the per-food preferences. */
export const ANTIC_WORDS = 64;
export const MAX_FOOD = 256;
export const TABLE_STRIDE = 16;
/** Word offset of last step's occupancy copy inside the colony table buffer. */
export const OCC_OFFSET_WORDS = 64 * TABLE_STRIDE;
/**
 * Barrier values from WALL_FILM up count as walls for agents. Values below 0.5 do not block diffusion
 * (core diffuser threshold), so a barrier painted between WALL_FILM and 0.5 is a film lying on the agar:
 * the mold cannot cross it but chemicals diffuse under it (Reid et al. 2012's acetate U-trap).
 */
export const WALL_FILM = 0.25;

export const LAYOUT_WGSL = /* wgsl */ `
struct Layout {
  N: u32, side: u32, capacity: u32, maxBirths: u32,
  tile: f32, dishFrac: f32, depositFx: f32, seed: u32,
  oTrail: u32, oDensity: u32, oChemo: u32, oRepel: u32,
  oLight: u32, oSlime: u32, oGuide: u32, oBarrier: u32,
  oHumid: u32, oTemp: u32, oColonized: u32, nowStep: u32,
  oDep: u32, oCount: u32, oColonyGrid: u32, oFoodGrid: u32,
  stamp: f32, thickScale: f32, trailScale: f32, trailToDensity: f32,
  oFlux: u32, oAccA: u32, oAccB: u32, oSolver: u32,
  solverStamp: f32, oSolverKeep: u32, oFoodBal: u32, solverFirst: f32,
};
const S_STEP = ${S_STEP}u;
const S_ALIVE = ${S_ALIVE}u;
const S_FOOD = ${S_FOOD}u;
const S_REPEL_SLOT = ${S_REPEL_SLOT}u;
const S_LANE_CONTACT = ${S_LANE_CONTACT}u;
const S_FOOD_FIRST = ${S_FOOD_FIRST}u;
const S_LANE_MOVE = ${S_LANE_MOVE}u;
const S_LANE_STEPS = ${S_LANE_STEPS}u;
const S_LIGHT_SLOT = ${S_LIGHT_SLOT}u;
const LIGHT_FX = ${LIGHT_FX}.0;
const MOVE_FX = ${MOVE_FX}.0;
const FX = ${FX}.0;
${PARAMS_WGSL}
// Consolidation eases in over solverRamp steps from the first solve (L.solverFirst), so tubes the solver
// finds weak retract over hours instead of in one jump (O7). 0 = full strength at once.
fn solverRamp(ramp: f32, step: f32) -> f32 {
  if (ramp <= 0.0 || L.solverFirst <= 0.0) { return 1.0; }
  return clamp((step - L.solverFirst) / ramp, 0.0, 1.0);
}
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
`;

export const AGENT_PASS_WGSL = /* wgsl */ `
${LAYOUT_WGSL}
${LANES_WGSL}
@group(0) @binding(0) var<uniform> L: Layout;
@group(0) @binding(1) var<storage, read> prm: array<f32>;
@group(0) @binding(2) var<storage, read_write> pos: array<vec2f>;
@group(0) @binding(3) var<storage, read_write> heading: array<f32>;
@group(0) @binding(4) var<storage, read_write> state: array<u32>;
@group(0) @binding(5) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> freeList: array<u32>;
@group(0) @binding(7) var<storage, read_write> births: array<vec4f>;
@group(0) @binding(8) var<storage, read_write> F: array<f32>;
@group(0) @binding(9) var<storage, read_write> U: array<atomic<u32>>;
@group(0) @binding(10) var<storage, read_write> S: array<atomic<u32>>;
@group(0) @binding(11) var<storage, read> colony: array<f32>;
${AGENT_WGSL_LIB}

var<workgroup> wAlive: array<atomic<u32>, 64>;
var<private> rngState: u32;

fn rnd() -> f32 { rngState = pcg(rngState); return f32(rngState) / 4294967295.0; }
fn cell(p: vec2f, div: u32) -> u32 {
  let w = L.N / div;
  let x = clamp(u32(max(p.x, 0.0)) / div, 0u, w - 1u);
  let y = clamp(u32(max(p.y, 0.0)) / div, 0u, w - 1u);
  return y * w + x;
}
fn P(lane: u32, k: u32) -> f32 { return prm[lane * PARAM_COUNT + k]; }
fn dir(a: f32) -> vec2f { return vec2f(cos(a), sin(a)); }

fn sense(lane: u32, q: vec2f, h: f32, wT: f32, wG: f32) -> f32 {
  let trail = F[L.oTrail + cell(q, 1u)];
  // Chemo is sensed logarithmically (Weber-like): long-range gradients still steer, but
  // close to an oat it no longer swamps the trail, so agents do not all pile onto food.
  let chemo = F[L.oChemo + cell(q, 4u)];
  let repel = F[L.oRepel + cell(q, 2u)];
  let light = F[L.oLight + cell(q, 2u)];
  let slime = F[L.oSlime + cell(q, 2u)];
  let guide = F[L.oGuide + cell(q, 2u)];
  let wall = F[L.oBarrier + cell(q, 1u)];
  let dens = F[L.oDensity + cell(q, 1u)];
  let occ = min(1.0, dens);
  // External memory (Reid et al. 2012): residue on agar the mold has left reads as explored. Saturating, so
  // a thick mat (or agar pre-coated with slime) reads the same everywhere and carries no information.
  let mem = P(lane, P_wSlime) * P(lane, P_slimeMemory) * (1.0 - exp(-slime / max(P(lane, P_slimeK), 1e-3)));
  var s = wT * trail + P(lane, P_wChemo) * log(1.0 + chemo / P(lane, P_chemoK)) - P(lane, P_wRepel) * repel * h
        - P(lane, P_wLight) * light - mem * (1.0 - P(lane, P_slimeOcc) * occ) + wG * guide
        - P(lane, P_wCrowd) * max(0.0, dens - P(lane, P_crowdTarget));
  // Nutrient balancing (Dussutour et al. 2010): a food disk under the sensor adds wBalance times the food's
  // preference b (-1..1, CPU side from the colony's intake; 0 when balancing is off).
  let fq = atomicLoad(&U[L.oFoodGrid + cell(q, 8u)]);
  if (fq > 0u && fq <= ${MAX_FOOD}u) { s = s + P(lane, P_wBalance) * colony[L.oFoodBal + fq - 1u]; }
  if (wall >= ${WALL_FILM}) { s = -1e9; }
  return s;
}

fn insideDish(lane: u32, q: vec2f) -> bool {
  let c = laneCenter(lane, L.side, L.tile);
  return length(q - c) < L.tile * L.dishFrac && F[L.oBarrier + cell(q, 1u)] < ${WALL_FILM};
}

// Returns the colony slot + 1 of a live agent after its step, or 0 if dead / empty.
fn agentStep(i: u32, step: u32) -> u32 {
  if (i >= L.capacity) { return 0u; }
  let st = state[i];
  if ((st & 1u) == 0u) { return 0u; }
  rngState = pcg(i ^ pcg(step * 1664525u + L.seed));
  var p = pos[i];
  var a = heading[i];
  let lane = laneOf(p, L.side, L.tile);
  let slot = atomicLoad(&U[L.oColonyGrid + cell(p, 8u)]) & 63u;
  let cb = slot * ${TABLE_STRIDE}u;
  // Unlabeled cells (slot 0) count toward the largest colony, whose slot the CPU stores in row 0, field 14.
  var eff = slot;
  if (slot == 0u) { eff = u32(colony[14u] + 0.5) & 63u; }
  let budget = colony[cb + 0u];
  let h = select(colony[cb + 2u], 1.0, colony[cb + 2u] <= 0.0);
  let phase = colony[cb + 3u];
  let pace = vec2f(colony[cb + 5u], colony[cb + 6u]) * 8.0;
  let cstate = u32(colony[cb + 7u] + 0.5);
  let bank = (step + 1u) & 1u; // previous step's bank
  let alivePrev = f32(atomicLoad(&S[S_ALIVE + bank * 64u + eff]));

  let here = cell(p, 1u);
  // Repellent under the agent times the colony's habituation h: the mold hesitates on a bitter bridge (repelSlow,
  // repelDiv), less so as it habituates.
  let repHere = F[L.oRepel + cell(p, 2u)];
  let aver = repHere * h;
  if (cstate == 2u || cstate == 4u) {
    // Sclerotium, or sporulating (the network has turned into fruiting bodies): frozen in place, still counted and visible.
    atomicAdd(&U[L.oCount + here], 1u);
    return eff + 1u;
  }

  // Sense and turn (Jones 2010 rules plus jitter).
  let SA = P(lane, P_SA);
  let RA = P(lane, P_RA);
  // Front-ness: 1 on freshly colonized agar, 0 once a cell is older than frontAge steps.
  // The front senses at a shorter offset (finer mesh) and is where division happens.
  let col0 = F[L.oColonized + here];
  // On repellent agar the mold's clock runs slow (habituation-scaled time dilation, repelSlow): an agent there acts
  // on one step in dil = 1 + repelSlow * repel * h (a stochastic clock) and holds its place on the others, still
  // counted, depositing and exposed. Its path, growth and death are the plain ones in slowed time, and its fresh
  // margin stays front dil times longer, so the front crosses a bitter bridge as on plain agar, dil times slower.
  let dil = 1.0 + P(lane, P_repelSlow) * aver;
  if (dil > 1.0 && rnd() * dil >= 1.0) {
    atomicAdd(&U[L.oCount + here], 1u);
    atomicAdd(&U[L.oDep + here], u32(P(lane, P_deposit) * FX));
    if (P(lane, P_measureSpeed) > 0.5) { atomicAdd(&S[S_LANE_STEPS + (lane & 127u)], 1u); }
    if (repHere >= max(P(lane, P_habContactMin), 1e-6)) {
      atomicAdd(&S[S_REPEL_SLOT + eff], 1u);
      atomicMin(&S[S_LANE_CONTACT + (lane & 127u)], step + 1u);
    }
    // A held agent is still lit: same light-dose accumulation as the acting path (separate hash, own stream untouched).
    let lightHeld = F[L.oLight + cell(p, 2u)];
    if (lightHeld > 1e-4) {
      let u = f32(pcg((i * 2654435761u) ^ (step + 0x9e3779b9u))) / 4294967295.0;
      let q = u32(lightHeld * LIGHT_FX + u);
      if (q > 0u) { atomicAdd(&S[S_LIGHT_SLOT + eff], q); }
    }
    return eff + 1u;
  }
  let age = select(0.0, f32(step + 1u) - col0, col0 > 0.0) / dil;
  let front = 1.0 - clamp(age / max(P(lane, P_frontAge), 1.0), 0.0, 1.0);
  let SO = P(lane, P_SO) * mix(1.0, P(lane, P_frontSO), front);
  let wT = P(lane, P_wTrail) * mix(1.0, P(lane, P_frontTrail), front);
  // Vein guidance steers only behind the front: the margin keeps exploring as a sheet.
  let wG = P(lane, P_wGuide) * (1.0 - front);
  // young: 1 on freshly colonized agar, 0 after veinAge steps (the window in which the mesh thins to veins).
  let young = 1.0 - clamp(age / max(P(lane, P_veinAge), 1.0), 0.0, 1.0);
  // Light stress (speed vs accuracy, Latty and Beekman 2011): under light each sensor samples at a jittered angle
  // (up to lightSenseNoise * light * SA either way), so stressed agents read gradients less reliably. Position noise,
  // so a strong signal is as hard to read as a weak one.
  let lightHere = F[L.oLight + cell(p, 2u)];
  let sn = P(lane, P_lightSenseNoise) * lightHere * SA;
  var jl = 0.0; var jc = 0.0; var jr = 0.0;
  if (sn > 0.0) {
    jl = sn * (rnd() - 0.5) * 2.0;
    jc = sn * (rnd() - 0.5) * 2.0;
    jr = sn * (rnd() - 0.5) * 2.0;
  }
  let fl = sense(lane, p + SO * dir(a + SA + jl), h, wT, wG);
  let fc = sense(lane, p + SO * dir(a + jc), h, wT, wG);
  let fr = sense(lane, p + SO * dir(a - SA + jr), h, wT, wG);
  if (fc > fl && fc > fr) {
  } else if (fc < fl && fc < fr) {
    a = a + select(-RA, RA, rnd() < 0.5);
  } else if (fl > fr) {
    a = a + RA;
  } else if (fr > fl) {
    a = a - RA;
  }
  a = a + (rnd() - 0.5) * 2.0 * (P(lane, P_turnNoise) + P(lane, P_frontNoise) * front + P(lane, P_lightNoise) * lightHere);
  // Front pressure (fan-shaped front): on front cells the heading turns, by at most frontPush rad per
  // step, down the local density gradient toward empty agar. The gradient comes from an 8-point ring of
  // radius frontPushR and is scaled by its asymmetry (0 inside a uniform sheet, about 0.6 at a straight
  // margin, near 1 at a tip), so the margin spreads outward and sideways as one continuous sheet (a
  // stable, porous-medium-like front) instead of running out along its own trail as fingers. An agent
  // whose own density is below frontPushDens has run ahead of the sheet onto empty agar and is not
  // pushed further. Behind the front the plain Jones rules (and crowding death) turn the sheet into a mesh.
  let push = P(lane, P_frontPush) * front * clamp(F[L.oDensity + here] / max(P(lane, P_frontPushDens), 1e-3), 0.0, 1.0);
  if (cstate == 0u && push > 0.0) {
    let R = P(lane, P_frontPushR);
    var g = vec2f(0.0);
    var tot = 0.0;
    for (var k = 0u; k < 8u; k++) {
      let dk = dir(f32(k) * 0.78539816);
      let dv = F[L.oDensity + cell(p + R * dk, 1u)];
      g = g + dv * dk;
      tot = tot + dv;
    }
    let gl = length(g);
    if (gl > 1e-4) {
      let lim = push * gl / (tot + 1e-3);
      var dd = atan2(-g.y, -g.x) - a;
      dd = dd - 6.2831853 * round(dd / 6.2831853);
      a = a + clamp(dd, -lim, lim);
    }
  }

  // Speed: oscillator wave, temperature, drying.
  let localPhase = phase - 6.2831853 * length(p - pace) / max(P(lane, P_oscWavelength), 1.0);
  let temp = F[L.oTemp + cell(p, 16u)];
  let hum = F[L.oHumid + cell(p, 16u)];
  var spd = P(lane, P_SS) * (1.0 + P(lane, P_oscAmp) * sin(localPhase)) * max(0.1, 1.0 + P(lane, P_temperatureSpeed) * (temp - 0.5));
  // Dry pulse (D7) and the colony's anticipatory slowdown (CPU, per slot after the food preferences; 0 = none).
  spd = spd * max(0.1, 1.0 - P(lane, P_drySpeed) * max(0.0, P(lane, P_humidityRef) - hum));
  spd = spd * (1.0 - clamp(colony[L.oFoodBal + ${MAX_FOOD}u + eff], 0.0, 0.95));
  // Light stress: the mold hurries under light.
  spd = spd * (1.0 + P(lane, P_lightSpeed) * lightHere);
  // The margin advances by growth more than by running: front agents move slower, so mass piles
  // up into a dense leading sheet instead of streaming out as thin runners.
  spd = spd * mix(1.0, P(lane, P_frontSpeed), front);
  if (cstate == 1u) {
    spd = spd * 0.3;
    if (rnd() < 0.3) { let d = pace - p; a = atan2(d.y, d.x); }
  }

  var np = p + spd * dir(a);
  var moved = true;
  if (!insideDish(lane, np)) {
    a = rnd() * 6.2831853;
    np = p;
    moved = false;
  }
  // Soft exclusion (Jones 2010): a move into another cell succeeds only while that
  // cell holds fewer than cellCap agents this step; otherwise stay and pick a new heading.
  var c = cell(np, 1u);
  // Vein strength at the destination: trunks accept more agents per cell.
  let G = F[L.oGuide + cell(np, 2u)];
  let cap = P(lane, P_cellCap) + floor(P(lane, P_guideCap) * G + 0.5);
  if (moved && c != here && cap > 0.0) {
    let old = atomicAdd(&U[L.oCount + c], 1u);
    let prevOcc = bitcast<u32>(colony[${OCC_OFFSET_WORDS}u + c]);
    if (f32(max(old, prevOcc)) >= cap) {
      atomicSub(&U[L.oCount + c], 1u);
      np = p; c = here; moved = false;
      a = rnd() * 6.2831853;
      atomicAdd(&U[L.oCount + c], 1u);
    }
  } else {
    atomicAdd(&U[L.oCount + c], 1u);
  }
  if (moved) { atomicAdd(&U[L.oDep + c], u32(P(lane, P_deposit) * FX)); }
  else { atomicAdd(&U[L.oDep + c], u32(P(lane, P_deposit) * P(lane, P_stuckDeposit) * FX)); }
  if (F[L.oColonized + c] == 0.0) { F[L.oColonized + c] = f32(step + 1u); }
  if (P(lane, P_measureSpeed) > 0.5) {
    atomicAdd(&S[S_LANE_MOVE + (lane & 127u)], u32(length(np - p) * MOVE_FX + 0.5));
    atomicAdd(&S[S_LANE_STEPS + (lane & 127u)], 1u);
  }
  // Light dose per colony slot (sporulation, choice commitment): stochastic rounding from a separate hash, so the
  // agent's own random stream is untouched.
  if (lightHere > 1e-4) {
    let u = f32(pcg((i * 2654435761u) ^ (step + 0x9e3779b9u))) / 4294967295.0;
    let q = u32(lightHere * LIGHT_FX + u);
    if (q > 0u) { atomicAdd(&S[S_LIGHT_SLOT + eff], q); }
  }
  // Habituation exposure and first contact with repellent agar.
  let repNew = F[L.oRepel + cell(np, 2u)];
  if (repNew >= max(P(lane, P_habContactMin), 1e-6)) {
    atomicAdd(&S[S_REPEL_SLOT + eff], 1u);
    atomicMin(&S[S_LANE_CONTACT + (lane & 127u)], step + 1u);
  }

  // Food bites (cumulative per food object) and the first bite.
  let fid = atomicLoad(&U[L.oFoodGrid + cell(np, 8u)]);
  if (fid > 0u && fid <= ${MAX_FOOD}u) { atomicAdd(&S[S_FOOD + fid - 1u], 1u); atomicMin(&S[S_FOOD_FIRST + fid - 1u], step + 1u); }

  // Growth and death, staggered across agents.
  let ge = max(1u, u32(P(lane, P_growthEvery)));
  if (((i + step) % ge) == 0u) {
    let dens = F[L.oDensity + c];
    let light = F[L.oLight + cell(np, 2u)];
    var pdie = P(lane, P_lightDeath) * light;
    if (dens < P(lane, P_deathMinDensity)) { pdie = pdie + 0.5; }
    // Crowding death (Jones 2010 shrinkage) perforates packed sheet into a mesh; a lobe on food stays thick.
    // The limit is higher on the front (dense sheet) and on veins (1 + guideDensity * G).
    let gLim = 1.0 + P(lane, P_guideDensity) * G;
    let dmax = mix(P(lane, P_deathMaxDensity), P(lane, P_frontDeathMaxDensity), front) * gLim;
    // While drying (cstate 1) the plasmodium contracts and thickens into a sclerotium: the crowding of that
    // contraction thins it only down to its budget, which drying sets to the sclerotium's share of the
    // mass (scleroMassFraction, sim.ts stepStateMachine), never to nothing (at the full rate a big colony
    // fell from 33,000 agents to none in half a sim hour of drying, M8 T1).
    let crowdKill = select(0.5, select(0.0, 0.5, alivePrev > budget), cstate == 1u);
    if (dens > dmax && fid == 0u) { pdie = pdie + crowdKill; }
    // Nutrient balancing: biomass leaves a food whose preference is negative (it unbalances the diet).
    if (fid > 0u && fid <= ${MAX_FOOD}u) { pdie = pdie + P(lane, P_balKill) * max(0.0, -colony[L.oFoodBal + fid - 1u]); }
    // Young agar behind the front with little guidance (G under 0.25) thins out: space opens between veins.
    pdie = pdie + P(lane, P_guideKill) * (1.0 - front) * young * max(0.0, 1.0 - 4.0 * G) * f32(fid == 0u);
    // Consolidation (guideSource 2): agents on tubes the solver found weak die back. The verdict channel
    // solverKeep holds each solver tube's value flat across its width (no falloff, so the flanks of a
    // live tube are not thinned), a small floor on visible tissue the solver network does not cover, and
    // 0 where the last consolidation saw nothing. Only on agar colonized before its readback
    // (solverStamp), behind the front, off food.
    if (u32(P(lane, P_guideSource) + 0.5) == 2u && L.solverStamp > 0.0) {
      let colC = F[L.oColonized + c];
      let sv = F[L.oSolverKeep + cell(np, 2u)];
      if (sv > 0.0 && colC > 0.0 && colC < L.solverStamp && fid == 0u) {
        let lo = max(P(lane, P_solverLo), 1e-4);
        pdie = pdie + P(lane, P_solverKill) * (1.0 - front) * clamp(1.0 - sv / lo, 0.0, 1.0) * solverRamp(P(lane, P_solverRamp), f32(step));
      }
    }
    let fed = exp(-colony[cb + 8u] / max(1.0, P(lane, P_exploreHours) * 3600.0));
    if (alivePrev > budget && alivePrev > 0.0) {
      // Starvation deaths favor weakly connected agents: the mean density on a ring of radius
      // surroundR is low on thin tubes and lower still at dead ends, high at junctions and on food.
      let R = P(lane, P_surroundR);
      var sur = 0.0;
      for (var k = 0u; k < 8u; k++) {
        let q = np + R * dir(f32(k) * 0.78539816 + a);
        sur = sur + F[L.oDensity + cell(q, 1u)];
      }
      sur = sur * 0.125;
      let excess = (alivePrev - budget) / alivePrev;
      pdie = pdie + P(lane, P_starveRate) * excess * f32(ge) * clamp(P(lane, P_densityRef) / max(sur, 0.01), 0.25, 4.0)
           * (1.0 - P(lane, P_frontSpare) * front * fed) * (1.0 - P(lane, P_guideSpare) * smoothstep(0.0, 0.5, G));
    }
    if (rnd() < pdie) {
      state[i] = st & ~1u;
      agentKill(i);
      return 0u;
    }
    let room = clamp((budget - alivePrev) / max(budget, 1.0) * 4.0, 0.0, 1.0);
    // At or over budget the front still divides at the turnover rate; the excess then dies
    // behind it (thin, old parts first): mass moves from the back to the front.
    // Veins keep a division floor (guideDiv * G) so trunks refill as they carry mass.
    let pdiv = P(lane, P_divProb) * max(max(room * mix(P(lane, P_divBehind), 1.0, front), P(lane, P_turnover) * fed * front), P(lane, P_guideDiv) * G)
             / (1.0 + P(lane, P_repelDiv) * aver);
    let divLimit = mix(P(lane, P_divMaxDensity), P(lane, P_frontDivMaxDensity), front) * gLim;
    if ((cstate == 0u || cstate == 3u) && dens < divLimit && rnd() < pdiv) {
      let ja = a + (rnd() - 0.5) * 1.2;
      let bp = np + P(lane, P_divDist) * dir(a + (rnd() - 0.5) * 3.1415927);
      if (insideDish(lane, bp)) { agentRequestBirth(bp.x, bp.y, ja, st & ~1u, L.maxBirths); }
    }
  }
  pos[i] = np;
  heading[i] = a;
  return eff + 1u;
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) li: u32) {
  if (li < 64u) { atomicStore(&wAlive[li], 0u); }
  workgroupBarrier();
  let step = atomicLoad(&S[S_STEP]);
  let r = agentStep(gid.x, step);
  if (r > 0u) { atomicAdd(&wAlive[r - 1u], 1u); }
  workgroupBarrier();
  if (li < 64u) {
    let v = atomicLoad(&wAlive[li]);
    if (v > 0u) { atomicAdd(&S[S_ALIVE + (step & 1u) * 64u + li], v); }
  }
}
`;

// Half resolution upkeep: slime residue from occupancy, repellent decay, and the guidance channel.
//
// guideSource (param) picks who writes guidance, the vein strength G in 0..1 that agents and the export read:
//   0: nobody (the channel keeps whatever was painted into it)
//   1: flow accumulation over the arrival-time tree (guideFromFlow below)
//   2: as 1, with the target blended toward the consolidation solver's conductivity (the half-res solver
//      channel, written by consolidate.ts) by solverWeight, once a consolidation has run (solverStamp > 0)
export const AUX_WGSL = /* wgsl */ `
${LAYOUT_WGSL}
@group(0) @binding(0) var<uniform> L: Layout;
@group(0) @binding(1) var<storage, read> prm: array<f32>;
@group(0) @binding(2) var<storage, read_write> F: array<f32>;
@group(0) @binding(3) var<storage, read_write> U: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> S: array<atomic<u32>>;
const FLOW_FX = 8.0; // fixed-point scale of the flow accumulators (accA, accB)

// Arrival time of a half-res cell: the earliest colonized step of its 2 x 2 cells (0 = never colonized).
fn arrive(x: i32, y: i32) -> f32 {
  let w = i32(L.N / 2u);
  if (x < 0 || y < 0 || x >= w || y >= w) { return 0.0; }
  let b = u32(y * 2) * L.N + u32(x * 2);
  var t = 1e30;
  let a0 = F[L.oColonized + b]; let a1 = F[L.oColonized + b + 1u];
  let a2 = F[L.oColonized + b + L.N]; let a3 = F[L.oColonized + b + L.N + 1u];
  if (a0 > 0.0) { t = min(t, a0); }
  if (a1 > 0.0) { t = min(t, a1); }
  if (a2 > 0.0) { t = min(t, a2); }
  if (a3 > 0.0) { t = min(t, a3); }
  return select(t, 0.0, t > 1e29);
}

// Flow accumulation (a drainage network on the arrival-time field). Every colonized half-res cell
// holds A = its own occupancy (0 or 1) plus the flow its children sent last step, and sends A to one
// parent: a neighbour colonized earlier, picked by a static per-cell hash with weight
// (T - Tn) / distance * (1 + guidePref * G_n), so flow runs back toward the inoculum and prefers
// parents that already carry flow (twigs merge into trunks). Flow travels one cell per step through
// accA / accB, ping-ponged on step parity. G is log2 of the flow, spread over the 3 x 3 neighbourhood
// (falloff 1, 0.7, 0.45) and eased in time.
fn guideFromFlow(x: i32, y: i32, i: u32, occ: u32) {
  let w = L.N / 2u;
  let par = atomicLoad(&S[S_STEP]) & 1u;
  let oIn = select(L.oAccA, L.oAccB, par == 1u);
  let oOut = select(L.oAccB, L.oAccA, par == 1u);
  let inflow = f32(atomicExchange(&U[oIn + i], 0u)) / FLOW_FX;
  let t0 = arrive(x, y);
  var A = 0.0;
  if (t0 > 0.0) {
    A = min(1.0, f32(occ)) + inflow;
    var ws: array<f32, 8>;
    var wsum = 0.0;
    for (var k = 0; k < 8; k++) {
      let kk = select(k, k + 1, k >= 4); // 3 x 3 index, skipping the centre
      let dx = kk % 3 - 1; let dy = kk / 3 - 1;
      let tn = arrive(x + dx, y + dy);
      var wk = 0.0;
      if (tn > 0.0 && tn < t0) {
        let gn = F[L.oGuide + u32(y + dy) * w + u32(x + dx)];
        wk = (t0 - tn) / sqrt(f32(dx * dx + dy * dy)) * (1.0 + prm[P_guidePref] * gn);
      }
      ws[k] = wk; wsum = wsum + wk;
    }
    if (wsum > 0.0) {
      let pickAt = f32(pcg(i * 2654435761u + L.seed)) / 4294967295.0 * wsum;
      var acc = 0.0; var pick = 7;
      for (var k = 0; k < 8; k++) { acc = acc + ws[k]; if (pickAt <= acc && ws[k] > 0.0) { pick = k; break; } }
      let kk = select(pick, pick + 1, pick >= 4);
      let px = x + kk % 3 - 1; let py = y + kk / 3 - 1;
      atomicAdd(&U[oOut + u32(py) * w + u32(px)], u32(min(A, 4.0e8) * FLOW_FX + 0.5));
    } else if (t0 < prm[P_guideHubSteps]) {
      // The hub: the inoculum (colonized at the start, no older neighbour) is a root. It reads at least
      // guideHub (protected from thinning and starvation), and roots that collect trunks read higher.
      A = max(A, prm[P_guideRef] * (exp2(prm[P_guideHub] * prm[P_guideSpan]) - 1.0));
    }
  }
  F[L.oFlux + i] = A;
  var m = 0.0;
  for (var dy = -1; dy <= 1; dy++) {
    for (var dx = -1; dx <= 1; dx++) {
      let nx = clamp(x + dx, 0, i32(w) - 1); let ny = clamp(y + dy, 0, i32(w) - 1);
      let fa = F[L.oFlux + u32(ny) * w + u32(nx)];
      let g = clamp(log2(1.0 + fa / prm[P_guideRef]) / prm[P_guideSpan], 0.0, 1.0);
      let fall = select(select(0.45, 0.7, dx == 0 || dy == 0), 1.0, dx == 0 && dy == 0);
      m = max(m, g * fall);
    }
  }
  // guideSource 2: blend the consolidation solver's conductivity (0..1, written by the Consolidator) into the target.
  if (u32(prm[P_guideSource] + 0.5) == 2u && L.solverStamp > 0.0) {
    m = mix(m, F[L.oSolver + i], prm[P_solverWeight] * solverRamp(prm[P_solverRamp], f32(atomicLoad(&S[S_STEP]))));
  }
  F[L.oGuide + i] = mix(F[L.oGuide + i], m, prm[P_guideEase]);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let w = L.N / 2u;
  if (gid.x >= w || gid.y >= w) { return; }
  let lane = 0u; // upkeep rates are taken from lane 0
  let i = gid.y * w + gid.x;
  let b = (gid.y * 2u) * L.N + gid.x * 2u;
  let occ = atomicLoad(&U[L.oCount + b]) + atomicLoad(&U[L.oCount + b + 1u]) + atomicLoad(&U[L.oCount + b + L.N]) + atomicLoad(&U[L.oCount + b + L.N + 1u]);
  let s = F[L.oSlime + i];
  F[L.oSlime + i] = min(4.0, (s + prm[lane * PARAM_COUNT + P_slimeRate] * min(1.0, f32(occ))) * (1.0 - prm[lane * PARAM_COUNT + P_slimeDecay]));
  F[L.oRepel + i] = F[L.oRepel + i] * (1.0 - prm[lane * PARAM_COUNT + P_repelDecay]);
  // guideSource 1: flow accumulation; 2: flow accumulation blended with the consolidation solver.
  let guideSource = u32(prm[lane * PARAM_COUNT + P_guideSource] + 0.5);
  if (guideSource == 1u || guideSource == 2u) { guideFromFlow(i32(gid.x), i32(gid.y), i, occ); }
}
`;

// Quarter resolution: food objects emit attractant into chemo.
export const EMIT_WGSL = /* wgsl */ `
${LAYOUT_WGSL}
@group(0) @binding(0) var<uniform> L: Layout;
@group(0) @binding(1) var<storage, read> prm: array<f32>;
@group(0) @binding(2) var<storage, read_write> F: array<f32>;
@group(0) @binding(3) var<storage, read_write> U: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read> food: array<vec4f>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let w = L.N / 4u;
  if (gid.x >= w || gid.y >= w) { return; }
  let fw = L.N / 8u;
  let fid = atomicLoad(&U[L.oFoodGrid + (gid.y / 2u) * fw + gid.x / 2u]);
  if (fid == 0u || fid > ${MAX_FOOD}u) { return; }
  let f = food[fid - 1u];
  if (f.w <= 0.0) { return; }
  let i = gid.y * w + gid.x;
  F[L.oChemo + i] = F[L.oChemo + i] + prm[P_chemoEmit] * f.w;
}
`;

// One thread: advance the GPU step counter (after every pass of a step).
export const TICK_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> S: array<atomic<u32>>;
@compute @workgroup_size(1)
fn main() { atomicAdd(&S[${S_STEP}u], 1u); }
`;

// Scalpel: kills agents inside a capsule (x0, y0, x1, y1 in field cells, r in cells).
export const CUT_WGSL = /* wgsl */ `
${LAYOUT_WGSL}
@group(0) @binding(0) var<uniform> L: Layout;
@group(0) @binding(1) var<uniform> cut: vec4f;
@group(0) @binding(2) var<uniform> cutR: vec4f;
@group(0) @binding(3) var<storage, read_write> pos: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> state: array<u32>;
@group(0) @binding(5) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> freeList: array<u32>;
@group(0) @binding(7) var<storage, read_write> births: array<vec4f>;
${AGENT_WGSL_LIB}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= L.capacity) { return; }
  let st = state[i];
  if ((st & 1u) == 0u) { return; }
  let p = pos[i];
  let a = cut.xy; let b = cut.zw;
  let pa = p - a; let ba = b - a;
  let t = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  if (length(pa - ba * t) < cutR.x) { state[i] = st & ~1u; agentKill(i); }
}
`;

// Render-facing export: R = thickness from density (floored by trail, widened on veins), G = vein strength
// (the guidance channel), B = front-ness (time since colonized), A = slime.
export const EXPORT_WGSL = /* wgsl */ `
${LAYOUT_WGSL}
@group(0) @binding(0) var<uniform> L: Layout;
@group(0) @binding(1) var<storage, read> F: array<f32>;
@group(0) @binding(2) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var<storage, read> prm: array<f32>;
@group(0) @binding(4) var<storage, read> Uc: array<u32>;
@group(0) @binding(5) var<storage, read> colony: array<f32>;
fn guideAt(q: vec2f, hw: u32) -> f32 {
  // q in full-res cells; half-res cell centres sit at 2k + 1.
  let h = q * 0.5 - 0.5;
  let f = fract(h);
  let m = i32(hw) - 1;
  let x0 = clamp(i32(floor(h.x)), 0, m); let y0 = clamp(i32(floor(h.y)), 0, m);
  let x1 = min(x0 + 1, m); let y1 = min(y0 + 1, m);
  let g00 = F[L.oGuide + u32(y0) * hw + u32(x0)]; let g10 = F[L.oGuide + u32(y0) * hw + u32(x1)];
  let g01 = F[L.oGuide + u32(y1) * hw + u32(x0)]; let g11 = F[L.oGuide + u32(y1) * hw + u32(x1)];
  return mix(mix(g00, g10, f.x), mix(g01, g11, f.x), f.y);
}
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= L.N || gid.y >= L.N) { return; }
  let i = gid.y * L.N + gid.x;
  let hw = L.N / 2u;
  let hi = (gid.y / 2u) * hw + gid.x / 2u;
  // Vein strength G (render params from lane 0), sampled bilinearly from the half-res guidance channel.
  let G = clamp(guideAt(vec2f(gid.xy) + 0.5, hw), 0.0, 1.0);
  // Thickness from occupancy, floored by the (diffused, so continuous) trail of moving agents:
  // a sparsely occupied tube reads as a thin continuous tube instead of a row of dots.
  let occ = max(F[L.oDensity + i], F[L.oTrail + i] * L.trailToDensity);
  var d = occ * (1.0 + prm[P_guideThick] * G) * prm[P_thickGain];
  // Tube width grows with flow (trunks): a floor from G, only where the organism is present (trail or
  // density), so a vein that retracted does not linger as a ghost.
  let floorV = prm[P_veinFloor] * smoothstep(prm[P_veinFloorLo], 1.0, G) * smoothstep(0.0, prm[P_veinFloorGate], occ);
  d = max(d, floorV);
  let s = F[L.oSlime + hi];
  // Front-ness: 1 on freshly colonized agar, falling to 0 over frontWindow steps (nowStep is written per export).
  let col = F[L.oColonized + i];
  let age = f32(L.nowStep) - col;
  let front = select(0.0, 1.0 - clamp(age / max(L.stamp, 1.0), 0.0, 1.0), col > 0.0);
  // Drying (S7): the colony's dryness (drying 0 to 1, sclerotium 1, reviving 1 to 0) rides in B as a
  // negative value (a drying colony is never fresh front), so the gel shader can turn it into the crust.
  var slot = Uc[L.oColonyGrid + (gid.y / 8u) * (L.N / 8u) + gid.x / 8u] & 63u;
  if (slot == 0u) { slot = u32(colony[14u] + 0.5) & 63u; }
  let cst = u32(colony[slot * ${TABLE_STRIDE}u + 7u] + 0.5);
  let dry = select(0.0, clamp(colony[slot * ${TABLE_STRIDE}u + 9u], 0.0, 1.0), cst >= 1u && cst <= 3u);
  textureStore(outTex, vec2i(gid.xy), vec4f(1.0 - exp(-d * L.thickScale), G, front - dry * (1.0 - front), min(1.0, s)));
}
`;

// Debug false-color view of any channel (by arena offset and width) into a texture.
export const VIEW_WGSL = /* wgsl */ `
struct V { off: u32, w: u32, isU32: u32, logScale: u32, scale: f32, outW: u32, p0: u32, p1: u32 };
@group(0) @binding(0) var<uniform> Vw: V;
@group(0) @binding(1) var<storage, read> F: array<f32>;
@group(0) @binding(2) var<storage, read> U: array<u32>;
@group(0) @binding(3) var outTex: texture_storage_2d<rgba16float, write>;
fn turbo(x: f32) -> vec3f {
  let t = clamp(x, 0.0, 1.0);
  let r = 0.1357 + t * (4.5974 - t * (42.3277 - t * (130.5887 - t * (150.5666 - t * 58.1375))));
  let g = 0.0914 + t * (2.1856 + t * (4.8052 - t * (14.0195 - t * (4.2109 + t * 2.7747))));
  let b = 0.1067 + t * (12.5925 - t * (60.1097 - t * (109.0745 - t * (88.5066 - t * 26.8183))));
  return clamp(vec3f(r, g, b), vec3f(0.0), vec3f(1.0));
}
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= Vw.outW || gid.y >= Vw.outW) { return; }
  let sx = gid.x * Vw.w / Vw.outW;
  let sy = gid.y * Vw.w / Vw.outW;
  let i = Vw.off + sy * Vw.w + sx;
  var v = select(F[i], f32(U[i]), Vw.isU32 != 0u);
  v = v * Vw.scale;
  if (Vw.logScale != 0u) { v = log2(1.0 + max(v, 0.0)) / 8.0; }
  let c = select(turbo(v), vec3f(0.0), v <= 0.0);
  textureStore(outTex, vec2i(gid.xy), vec4f(c, 1.0));
}
`;

// Thickness readback: block mean or max of the export's R channel (the visible thickness) over k x k
// texels into a flat f32 buffer of outW squared, for the consolidation solver and detectors D2 and D3.
export const THICK_DOWN_WGSL = /* wgsl */ `
struct TD { k: u32, outW: u32, useMax: u32, pad: u32 };
@group(0) @binding(0) var<uniform> P: TD;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> outBuf: array<f32>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= P.outW || gid.y >= P.outW) { return; }
  var s = 0.0;
  var m = 0.0;
  for (var dy = 0u; dy < P.k; dy++) {
    for (var dx = 0u; dx < P.k; dx++) {
      let v = textureLoad(tex, vec2i(i32(gid.x * P.k + dx), i32(gid.y * P.k + dy)), 0).r;
      s = s + v;
      m = max(m, v);
    }
  }
  outBuf[gid.y * P.outW + gid.x] = select(s / f32(P.k * P.k), m, P.useMax != 0u);
}
`;
