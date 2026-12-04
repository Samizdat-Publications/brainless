// Physarum parameter table: one definition drives the GPU packing (per lane),
// the WGSL index constants, the debug panel and scenario overrides.
// `gpu: true` parameters are read by kernels; the rest are CPU-side dynamics.
// Angles in radians, distances in field cells, times in simulated seconds or
// hours as named.

export interface ParamDef {
  key: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  group: 'movement' | 'sensing' | 'trail' | 'chemo' | 'slime' | 'growth' | 'guide' | 'mass' | 'oscillator' | 'sclerotium' | 'env' | 'diet' | 'learning' | 'stress' | 'dye';
  gpu: boolean;
  /** CPU-side parameter read per lane (food logic), so lane groups may override it like a GPU parameter. */
  perLane?: boolean;
  note: string;
}

export const PARAM_DEFS = [
  // movement
  { key: 'SA', value: 0.6, min: 0.05, max: 1.6, group: 'movement', gpu: true, note: 'sensor angle (rad)' },
  { key: 'RA', value: 0.6, min: 0.05, max: 1.6, group: 'movement', gpu: true, note: 'rotation angle (rad)' },
  { key: 'SO', value: 12, min: 1, max: 40, step: 0.5, group: 'movement', gpu: true, note: 'sensor offset (cells)' },
  { key: 'SS', value: 1, min: 0.1, max: 3, group: 'movement', gpu: true, note: 'step size (cells per step)' },
  { key: 'cellCap', value: 1, min: 0, max: 16, step: 1, group: 'movement', gpu: true, note: 'soft exclusion: agents a cell accepts per step before moves into it fail (0 = off)' },
  { key: 'stuckDeposit', value: 0, min: 0, max: 1, step: 0.05, group: 'trail', gpu: true, note: 'deposit fraction for agents whose move failed (Jones: 0)' },
  { key: 'turnNoise', value: 0.05, min: 0, max: 1, group: 'movement', gpu: true, note: 'random heading jitter (rad)' },
  // sensing weights
  { key: 'wTrail', value: 1, min: 0, max: 10, group: 'sensing', gpu: true, note: 'weight of own trail' },
  { key: 'wChemo', value: 3, min: 0, max: 50, group: 'sensing', gpu: true, note: 'weight of food attractant' },
  { key: 'wRepel', value: 6, min: 0, max: 50, group: 'sensing', gpu: true, note: 'weight of repellent (times colony h)' },
  { key: 'wLight', value: 8, min: 0, max: 50, group: 'sensing', gpu: true, note: 'weight of light (aversion)' },
  { key: 'wCrowd', value: 0, min: 0, max: 200, group: 'sensing', gpu: true, note: 'aversion to density above crowdTarget (soft exclusion that spreads the front)' },
  { key: 'crowdTarget', value: 1, min: 0, max: 50, step: 0.1, group: 'sensing', gpu: true, note: 'density (agents per cell) above which crowding repels' },
  { key: 'wGuide', value: 60, min: 0, max: 200, group: 'sensing', gpu: true, note: 'weight of the guidance channel (vein strength), applied behind the front only (times 1 - front-ness)' },
  // trail
  { key: 'deposit', value: 5, min: 0.1, max: 50, group: 'trail', gpu: true, note: 'trail deposited per agent step' },
  { key: 'trailDecay', value: 0.1, min: 0, max: 0.5, step: 0.005, group: 'trail', gpu: false, note: 'trail fraction lost per step' },
  { key: 'trailDiffuse', value: 1, min: 0, max: 1, group: 'trail', gpu: false, note: 'trail 3x3 diffusion rate' },
  // chemo
  { key: 'chemoK', value: 1, min: 0.01, max: 100, group: 'chemo', gpu: true, note: 'chemo sensing scale: sensed value is wChemo * ln(1 + chemo / chemoK)' },
  { key: 'chemoEmit', value: 4, min: 0, max: 50, group: 'chemo', gpu: true, note: 'attractant emitted per food cell per chemo update' },
  { key: 'chemoDecay', value: 0.02, min: 0, max: 0.3, step: 0.001, group: 'chemo', gpu: false, note: 'attractant decay per chemo update' },
  { key: 'chemoDiffuse', value: 1, min: 0, max: 1, group: 'chemo', gpu: false, note: 'attractant diffusion rate (quarter resolution)' },
  { key: 'chemoEvery', value: 2, min: 1, max: 16, step: 1, group: 'chemo', gpu: false, note: 'steps between chemo updates' },
  { key: 'repelDecay', value: 0.002, min: 0, max: 0.1, step: 0.0005, group: 'chemo', gpu: true, note: 'repellent decay per step' },
  // slime: external memory (Reid et al. 2012, PNAS). Every occupied half-res cell gains slimeRate per step and
  // keeps it after the mold retracts (very slow decay), so the slime channel marks "where it has been". With
  // slimeMemory on, agents weigh it negatively when sensing: wSlime * (1 - exp(-slime / slimeK)) *
  // (1 - slimeOcc * occupancy). Being a relative term in the Jones comparison, it steers only where fresh agar is
  // on offer; where slime is the only route it cancels out, and agar pre-coated with saturated slime (Reid's
  // coated condition) reads the same everywhere, so the mold behaves as if it had no memory.
  { key: 'slimeMemory', value: 0, min: 0, max: 1, step: 1, group: 'slime', gpu: true, note: 'external memory toggle (Reid et al. 2012), per level: 1 = agents avoid agar carrying their own slime residue, 0 = residue is laid (and rendered) but ignored. Off by default: with it on the Tokyo network runs long (D3 TL 2.08 to 2.32 against the 2.05 band)' },
  { key: 'wSlime', value: 3, min: 0, max: 20, group: 'sensing', gpu: true, note: 'aversion to slime residue on unoccupied agar (times slimeMemory and the saturating slime curve)' },
  { key: 'slimeOcc', value: 0, min: 0, max: 1, step: 0.05, group: 'slime', gpu: true, note: 'how much occupancy hides the residue: the penalty is times 1 - slimeOcc * occupancy (1 = only agar the mold has left reads as explored, 0 = its own slimed ground too)' },
  { key: 'slimeK', value: 0.5, min: 0.01, max: 4, step: 0.01, group: 'slime', gpu: true, note: 'slime sensing saturation: sensed residue is 1 - exp(-slime / slimeK) (a mat thicker than a few slimeK reads as fully explored)' },
  { key: 'slimeRate', value: 0.002, min: 0, max: 0.05, step: 0.0005, group: 'slime', gpu: true, note: 'slime residue added per occupied step (half-res cell)' },
  { key: 'slimeDecay', value: 0.000002, min: 0, max: 0.001, step: 0.000001, group: 'slime', gpu: true, note: 'slime residue decay per step (2e-6: half-life about 190 sim hours at 2 s per step, so residue outlasts any run)' },
  // nutrient balancing (Dussutour et al. 2010, PNAS): see sim.ts foodBalance(). Each food gets a signed preference
  // b = clamp(nbGain * (target - x) * (r - x), -1, 1), where x is the protein fraction of the eating colony's
  // cumulative intake (with nbPrior units of intake at the target ratio as a prior) and r the food's protein
  // fraction: positive when eating it moves intake toward the target. The food's chemo emission is multiplied by
  // exp(nbEmit * b) and agents sensing a point on the food add wBalance * b.
  { key: 'nutrientBalance', perLane: true, value: 1, min: 0, max: 1, step: 1, group: 'diet', gpu: false, note: 'nutrient balancing toggle (Dussutour et al. 2010): 1 = food attractiveness follows the colony intake P:C, 0 = every food alike' },
  { key: 'targetPC', perLane: true, value: 2, min: 0.1, max: 10, step: 0.1, group: 'diet', gpu: false, note: 'target protein to carbohydrate intake ratio (Dussutour et al. 2010: 2 to 1)' },
  { key: 'nbGain', perLane: true, value: 60, min: 0, max: 400, step: 1, group: 'diet', gpu: false, note: 'preference gain: b = clamp(nbGain * (target - x) * (r - x), -1, 1) with protein fractions x (intake) and r (food)' },
  { key: 'nbPrior', perLane: true, value: 0.5, min: 0, max: 100, step: 0.1, group: 'diet', gpu: false, note: 'nutrient units of intake at the target ratio assumed before eating (keeps the first bites from swinging the preference)' },
  { key: 'nbEmit', perLane: true, value: 1, min: 0, max: 4, step: 0.05, group: 'diet', gpu: false, note: 'food chemo emission times exp(nbEmit * b)' },
  { key: 'balKill', value: 0.05, min: 0, max: 0.5, step: 0.005, group: 'diet', gpu: true, note: 'death chance per growth check of an agent on a food disk with preference b < 0, times -b: the mold pulls biomass off foods that unbalance its diet (births elsewhere replace it, so mass moves rather than shrinks)' },
  { key: 'wBalance', value: 10, min: 0, max: 50, step: 0.5, group: 'diet', gpu: true, note: 'sensing weight of a food disk under the sensor, times its preference b (agents gather on foods that balance the diet and leave the others)' },
  // Nutrient hunger (sim.ts updateHunger): a lane whose intake ratio is off target and that is not eating any food
  // that would correct it grows hungry for that nutrient; corrective foods then read b + nbHunger * hunger (emission
  // times exp(nbEmit * b) and the sensing bonus grow with it), so the mold re-grows a tube it lost. Eating a
  // corrective food lets the hunger fade.
  { key: 'nbHunger', perLane: true, value: 2, min: 0, max: 6, step: 0.1, group: 'diet', gpu: false, note: 'nutrient hunger gain: corrective foods (eating them moves intake toward the target) read b + nbHunger * hunger, hunger 0..1 (0 = off)' },
  { key: 'hungerHours', perLane: true, value: 0.5, min: 0.01, max: 24, step: 0.01, group: 'diet', gpu: false, note: 'sim hours of eating no corrective food, at full deficit, for hunger to grow from 0 to 1' },
  { key: 'hungerFade', perLane: true, value: 0.25, min: 0.01, max: 24, step: 0.01, group: 'diet', gpu: false, note: 'hunger time constant (sim hours) of decay while the lane eats a corrective food or sits at the target' },
  { key: 'hungerDev', perLane: true, value: 0.02, min: 0.001, max: 0.3, step: 0.001, group: 'diet', gpu: false, note: 'deficit (target minus intake protein fraction, absolute) at which hunger grows at full rate (2:1 is 0.667; 2.3:1 is 0.697)' },
  // Habituation (Boisseau, Vogel and Dussutour 2016): colony state h (1 naive, down to habMin) scales repellent
  // aversion (wRepel * repel * h when sensing) and the slowdown on repellent agar (repelSlow, repelDiv). Exposure
  // is the share of the colony's agent-steps spent on repellent; h falls while exposed and recovers slowly
  // without exposure (sim.ts updateHabituation). Fusion biases the merged h toward the habituated parent (fuseBias).
  { key: 'habRate', value: 0.4, min: 0, max: 20, step: 0.05, group: 'learning', gpu: false, note: 'habituation per sim hour at full exposure: dh = -habRate * exposure * (h - habMin) * dt' },
  { key: 'habMin', value: 0.1, min: 0, max: 1, step: 0.01, group: 'learning', gpu: false, note: 'floor of h (a fully habituated colony still reads this much of the repellent)' },
  { key: 'habRecover', value: 0.005, min: 0, max: 1, step: 0.001, group: 'learning', gpu: false, note: 'recovery per sim hour without exposure: dh = habRecover * (1 - h) * dt (Boisseau: aversion partly back after 2 days of rest)' },
  { key: 'habContactRef', value: 0.0002, min: 0.00001, max: 1, step: 0.00001, group: 'learning', gpu: false, note: 'share of the colony agent-steps on repellent agar that counts as full exposure (exposure = min(1, share / habContactRef); 0.0002 is about 4 agents of 20000, so any contact counts)' },
  { key: 'habContactMin', value: 0.1, min: 0, max: 10, step: 0.01, group: 'learning', gpu: true, note: 'repellent value from which an agent counts as touching it (exposure, first-contact timing)' },
  { key: 'repelSlow', value: 2, min: 0, max: 50, step: 0.1, group: 'sensing', gpu: true, note: 'time dilation on repellent agar: an agent there acts on one step in dil = 1 + repelSlow * repel * h (a stochastic clock) and holds its place on the others (still counted, depositing and exposed), and the front-ness clock runs dil times slower, so the front crosses a bitter bridge as on plain agar, dil times slower (the mold hesitates; habituation shortens it)' },
  { key: 'repelDiv', value: 0, min: 0, max: 50, step: 0.1, group: 'sensing', gpu: true, note: 'extra division slowdown on repellent agar: division chance on an acting step divided by 1 + repelDiv * repel * h (0 = division dilated like the rest)' },
  { key: 'fuseBias', value: 0.9, min: 0, max: 1, step: 0.01, group: 'learning', gpu: false, note: 'fusion: merged h = mix(mass-weighted h, lowest parent h, fuseBias) (Vogel and Dussutour 2016: a fused naive mold behaves like the habituated one)' },
  // growth
  { key: 'growthEvery', value: 4, min: 1, max: 32, step: 1, group: 'growth', gpu: true, note: 'steps between growth and death checks per agent' },
  { key: 'growthRadius', value: 3, min: 1, max: 8, step: 1, group: 'growth', gpu: false, note: 'density box filter radius (cells)' },
  { key: 'divProb', value: 0.2, min: 0, max: 0.5, step: 0.005, group: 'growth', gpu: true, note: 'division chance per check when there is room and budget' },
  { key: 'divMaxDensity', value: 0.25, min: 0.05, max: 50, group: 'growth', gpu: true, note: 'divide only where local density is below this (agents per cell), behind the front; raised on veins by guideDensity' },
  { key: 'frontDivMaxDensity', value: 0.5, min: 0.05, max: 50, group: 'growth', gpu: true, note: 'divMaxDensity on fresh front cells (blended by front-ness), so the margin stays a dense sheet' },
  { key: 'divBehind', value: 0.1, min: 0, max: 1, step: 0.01, group: 'growth', gpu: true, note: 'division chance multiplier behind the front (1 = everywhere alike)' },
  { key: 'divDist', value: 2, min: 0.5, max: 20, step: 0.5, group: 'growth', gpu: true, note: 'newborn placed this far from the parent, in its forward half (cells)' },
  { key: 'frontAge', value: 300, min: 1, max: 5000, step: 1, group: 'growth', gpu: true, note: 'steps a cell counts as front after first colonized' },
  { key: 'frontSO', value: 0.5, min: 0.1, max: 2, step: 0.05, group: 'growth', gpu: true, note: 'sensor offset multiplier at the front (finer mesh at the leading edge)' },
  { key: 'turnover', value: 0.15, min: 0, max: 1, step: 0.01, group: 'growth', gpu: true, note: 'front division multiplier kept when the colony is at budget (migration: births at the front, deaths behind)' },
  { key: 'exploreHours', value: 0.5, min: 0.01, max: 24, step: 0.01, group: 'growth', gpu: true, note: 'turnover fades with this time constant once the colony stops eating (then it retracts instead of migrating)' },
  { key: 'frontTrail', value: 0.5, min: 0, max: 1, step: 0.05, group: 'growth', gpu: true, note: 'trail weight multiplier at the front (below 1 the margin spreads sideways into a fan instead of running out along its own trail)' },
  { key: 'frontNoise', value: 0, min: 0, max: 1, step: 0.01, group: 'growth', gpu: true, note: 'extra heading jitter at the front (rad), widens the fan' },
  { key: 'frontPush', value: 1, min: 0, max: 1.6, step: 0.01, group: 'growth', gpu: true, note: 'front pressure: max heading turn per step (rad) down the density gradient toward empty agar, so the margin advances as one broad sheet' },
  { key: 'frontPushR', value: 6, min: 1, max: 40, step: 0.5, group: 'growth', gpu: true, note: 'radius of the 8-point density ring that gives the front pressure direction (cells)' },
  { key: 'frontPushDens', value: 0.05, min: 0, max: 2, step: 0.05, group: 'growth', gpu: true, note: 'front pressure fades out where the local density is below this (agents that ran ahead of the sheet are not pushed further)' },
  { key: 'frontSpeed', value: 0.5, min: 0.05, max: 2, step: 0.05, group: 'growth', gpu: true, note: 'speed multiplier at the front (below 1 the margin advances by growth and stays dense)' },
  { key: 'frontSpare', value: 0.5, min: 0, max: 1, step: 0.05, group: 'growth', gpu: true, note: 'how much starvation deaths spare the front (1 = never at the front)' },
  { key: 'deathMinDensity', value: 0.01, min: 0, max: 2, step: 0.005, group: 'growth', gpu: true, note: 'isolated agents below this density die' },
  { key: 'deathMaxDensity', value: 0.4, min: 0.1, max: 50, step: 0.05, group: 'growth', gpu: true, note: 'crowding death above this local density (agents per cell) behind the front: perforates packed sheet into a mesh; not on food; raised on veins by guideDensity' },
  { key: 'frontDeathMaxDensity', value: 0.8, min: 0.1, max: 50, step: 0.05, group: 'growth', gpu: true, note: 'deathMaxDensity on fresh front cells (blended by front-ness)' },
  { key: 'densityRef', value: 0.3, min: 0.5, max: 100, group: 'growth', gpu: true, note: 'starvation deaths favor agents whose surround density is below this (agents per cell)' },
  { key: 'surroundR', value: 10, min: 1, max: 40, step: 0.5, group: 'growth', gpu: true, note: 'radius of the 8-point ring that measures how well connected an agent is (cells)' },
  { key: 'lightDeath', value: 0.05, min: 0, max: 1, step: 0.005, group: 'growth', gpu: true, note: 'death chance per check per unit light' },
  // Light stress (TECH 2.3 speed vs accuracy, Latty and Beekman 2011): under light an agent moves faster, turns more
  // at random and reads its sensors less reliably. Each term scales with the light under the agent (0..1).
  { key: 'lightSpeed', value: 0, min: 0, max: 4, step: 0.05, group: 'stress', gpu: true, note: 'light stress: speed times 1 + lightSpeed * light (the mold hurries out of the light; 0 = off)' },
  { key: 'lightNoise', value: 0, min: 0, max: 2, step: 0.01, group: 'stress', gpu: true, note: 'light stress: extra random heading jitter (rad) per unit light' },
  { key: 'lightSenseNoise', value: 0, min: 0, max: 4, step: 0.05, group: 'stress', gpu: true, note: 'light stress: sensing noise, each sensor samples at an angle jittered by up to lightSenseNoise * light * SA either way' },
  // Choices between food patches (level 9, D8): with choiceMode on, each food accumulates evidence (its lead in share
  // of the lane's agent-steps over the best rival food, times sim hours); the lane commits to the first food whose
  // evidence reaches commitEvidence, a threshold light lowers (lightCommit: a shorter commitment time under stress).
  // The committed food then reads +commitPull and the others -commitPull (the food preference path of nutrient
  // balancing), so the mold settles on its choice. Food quality scales emission.
  { key: 'choiceMode', perLane: true, value: 0, min: 0, max: 1, step: 1, group: 'stress', gpu: false, note: 'food choice tracking (level 9): 1 = the lane commits to one food (choices in meta) and settles on it, 0 = off' },
  { key: 'commitEvidence', perLane: true, value: 0.1, min: 0.0001, max: 1, step: 0.0005, group: 'stress', gpu: false, note: 'evidence (share-hours of intake-rate lead over the best rival food; intake = bites times quality) that commits the lane to a food, without light' },
  { key: 'lightCommit', perLane: true, value: 60, min: 0, max: 200, step: 0.1, group: 'stress', gpu: false, note: 'light stress shortens commitment: threshold commitEvidence / (1 + lightCommit * mean light under the lane agents)' },
  { key: 'choiceNoise', perLane: true, value: 0.35, min: 0, max: 4, step: 0.01, group: 'stress', gpu: false, note: 'perception noise of patch assessment: evidence gains choiceNoise * (1 + lightSenseNoise * light) * presence share * sqrt(hours) * gauss per update (drift-diffusion), so a short deliberation is a noisy one' },
  { key: 'commitPull', perLane: true, value: 0.5, min: 0, max: 1, step: 0.05, group: 'stress', gpu: false, note: 'after commitment the chosen food reads preference +commitPull and the lane other foods -commitPull (emission, sensing, balKill)' },
  { key: 'qualityGain', perLane: true, value: 3, min: 0, max: 8, step: 0.05, group: 'stress', gpu: false, note: 'choiceMode: before commitment each food the lane has touched reads preference qualityGain * (quality - mean quality of the lane foods) (the mold tastes patch quality on contact)' },
  // Sporulation (DESIGN 7, D10): a colony starved for sporeStarveHours that then spends sporeLightHours under light
  // (mean light under its agents at least sporeLight) turns into fruiting bodies: state SPORULATING (frozen) and
  // fruiting-body positions at the junctions of its network (sim.sporulations, meta, render/fruiting.ts).
  { key: 'sporulation', value: 1, min: 0, max: 1, step: 1, group: 'sclerotium', gpu: false, note: 'sporulation toggle: 1 = long starvation plus light turns a colony into fruiting bodies' },
  { key: 'sporeStarveHours', value: 6, min: 0.1, max: 96, step: 0.1, group: 'sclerotium', gpu: false, note: 'sim hours without food before light can trigger sporulation' },
  { key: 'sporeLightHours', value: 2, min: 0.05, max: 48, step: 0.05, group: 'sclerotium', gpu: false, note: 'sim hours of light exposure (while starved) that trigger sporulation; the clock decays at the same rate in the dark' },
  { key: 'sporeLight', value: 0.15, min: 0.01, max: 1, step: 0.01, group: 'sclerotium', gpu: false, note: 'mean light under the colony agents that counts as lit' },
  { key: 'sporeMinAgents', value: 300, min: 0, max: 100000, step: 10, group: 'sclerotium', gpu: false, note: 'colonies smaller than this do not sporulate' },
  { key: 'sporeMaxBodies', value: 40, min: 1, max: 256, step: 1, group: 'sclerotium', gpu: false, note: 'most fruiting bodies one colony forms (network junctions first, then other nodes)' },
  // vein guidance (docs/M1_DESIGN.md Changes, vein guide): the guidance channel holds vein strength G (0..1).
  // guideSource picks who writes it; M3 adds the Tero solver as another source (or blends it in).
  { key: 'guideSource', value: 1, min: 0, max: 2, step: 1, group: 'guide', gpu: true, note: 'who writes the guidance channel: 0 = nobody (painted or left empty), 1 = flow accumulation over the arrival-time tree, 2 = flow accumulation blended with the consolidation solver (solverWeight)' },
  { key: 'guideRef', value: 4, min: 0.1, max: 10000, group: 'guide', gpu: true, note: 'flow (upstream occupied half-res cells) that maps to G = 1 / guideSpan; G = log2(1 + flow / guideRef) / guideSpan' },
  { key: 'guideSpan', value: 8, min: 0.5, max: 30, step: 0.5, group: 'guide', gpu: true, note: 'octaves of flow between a twig and a full trunk (G = 1)' },
  { key: 'guideEase', value: 0.1, min: 0, max: 1, step: 0.01, group: 'guide', gpu: true, note: 'per-step blend of G toward its new value (smooths the vein field in time)' },
  { key: 'guidePref', value: 8, min: 0, max: 100, step: 0.5, group: 'guide', gpu: true, note: 'flow prefers parents that already carry flow: parent weight times 1 + guidePref * G (merges twigs into trunks; 0 if veins pop)' },
  { key: 'guideHubSteps', value: 8, min: 0, max: 1000, step: 1, group: 'guide', gpu: true, note: 'cells colonized before this step with no older neighbour are the hub (the inoculum, the roots of the flow tree); later cells without an older neighbour carry no flow' },
  { key: 'guideHub', value: 0.5, min: 0, max: 1, step: 0.05, group: 'guide', gpu: true, note: 'vein strength the hub reads at least (0.5: spared from thinning and starvation, below the trunk thickness floor)' },
  { key: 'veinAge', value: 900, min: 1, max: 20000, step: 1, group: 'guide', gpu: true, note: 'steps after colonization during which unguided agar thins out (guideKill fades with age over this window)' },
  { key: 'guideKill', value: 0.08, min: 0, max: 1, step: 0.005, group: 'guide', gpu: true, note: 'extra death chance per check behind the front on young agar with little guidance (G under 0.25), off food: clears space between veins' },
  { key: 'guideCap', value: 2, min: 0, max: 8, step: 0.5, group: 'guide', gpu: true, note: 'extra agents a cell accepts per unit G (soft exclusion cap is cellCap + round(guideCap * G)): trunks carry more' },
  { key: 'guideDensity', value: 1.5, min: 0, max: 10, step: 0.1, group: 'guide', gpu: true, note: 'crowding-death and division density limits are multiplied by 1 + guideDensity * G' },
  { key: 'guideSpare', value: 0.9, min: 0, max: 1, step: 0.05, group: 'guide', gpu: true, note: 'starvation deaths are reduced by guideSpare * smoothstep(0, 0.5, G): veins survive retraction' },
  { key: 'guideDiv', value: 0.3, min: 0, max: 5, step: 0.05, group: 'guide', gpu: true, note: 'division floor on veins: division chance is at least divProb * guideDiv * G' },
  { key: 'guideThick', value: 3, min: 0, max: 10, step: 0.1, group: 'guide', gpu: true, note: 'export: thickness times 1 + guideThick * G (trunks render thick, twigs thin)' },
  { key: 'thickGain', value: 0.35, min: 0.05, max: 4, step: 0.05, group: 'guide', gpu: true, note: 'export: overall thickness gain applied with guideThick' },
  { key: 'veinFloor', value: 1.2, min: 0, max: 4, step: 0.05, group: 'guide', gpu: true, note: 'export: thickness floor on trunks (tube width grows with flow), times smoothstep(veinFloorLo, 1, G)' },
  { key: 'veinFloorLo', value: 0.6, min: 0, max: 0.99, step: 0.01, group: 'guide', gpu: true, note: 'export: vein strength where the trunk thickness floor starts' },
  { key: 'veinFloorGate', value: 0.05, min: 0.001, max: 1, step: 0.005, group: 'guide', gpu: true, note: 'export: the trunk floor needs this much occupancy (density or trail) at the cell, so retracted veins do not linger' },
  // consolidation (TECH 2.4, M3): the Tero solver's conductivity, rasterized into the half-res solver channel by
  // the Consolidator, blends into G (guideSource 2) and thins agents on weak tubes.
  { key: 'solverWeight', value: 0.7, min: 0, max: 1, step: 0.05, group: 'guide', gpu: true, note: 'guideSource 2: G target = mix(flow G, solver conductivity, solverWeight)' },
  { key: 'solverKill', value: 0.04, min: 0, max: 1, step: 0.005, group: 'guide', gpu: true, note: 'extra death chance per check behind the front, off food, on agar the last consolidation saw where solver conductivity is below solverLo (scaled by how far below)' },
  { key: 'solverLo', value: 0.15, min: 0.001, max: 1, step: 0.01, group: 'guide', gpu: true, note: 'solver conductivity (0..1 of the strongest tube) under which solverKill applies' },
  { key: 'solverRamp', value: 0, min: 0, max: 20000, step: 50, group: 'guide', gpu: true, note: 'steps over which solverWeight and solverKill ease in from the first consolidation (0 = at once): weak tubes retract over hours, not in one jump' },
  // mass budget
  { key: 'eatRate', value: 5e-05, min: 0, max: 0.05, step: 0.0005, group: 'mass', gpu: false, note: 'nutrient units taken per agent step on food' },
  { key: 'massPerNutrient', value: 200, min: 10, max: 20000, group: 'mass', gpu: false, note: 'agents of budget per nutrient unit' },
  { key: 'metabolicPerHour', value: 0.5, min: 0, max: 0.5, step: 0.005, group: 'mass', gpu: false, note: 'budget fraction burned per sim hour' },
  { key: 'seedReserve', value: 3, min: 1, max: 20, step: 0.1, group: 'mass', gpu: false, note: 'initial budget as a multiple of the inoculum (reserves it grows on before finding food)' },
  { key: 'minColonyAgents', value: 150, min: 0, max: 5000, step: 10, group: 'mass', gpu: false, note: 'labeled components with fewer agents than this are not colonies (their agents join the largest colony)' },
  { key: 'starveRate', value: 0.05, min: 0, max: 1, step: 0.005, group: 'mass', gpu: true, note: 'death chance scale when over budget' },
  // oscillator
  { key: 'oscPeriod', value: 120, min: 30, max: 300, group: 'oscillator', gpu: false, note: 'shuttle streaming period (sim s)' },
  { key: 'oscWavelength', value: 300, min: 20, max: 4000, group: 'oscillator', gpu: true, note: 'traveling wave length (cells)' },
  { key: 'oscAmp', value: 0.15, min: 0, max: 0.8, step: 0.01, group: 'oscillator', gpu: true, note: 'speed modulation amplitude' },
  // sclerotium
  { key: 'starveHours', value: 6, min: 0.1, max: 72, group: 'sclerotium', gpu: false, note: 'hours without food before drying can start' },
  { key: 'dryHumidity', value: 0.35, min: 0, max: 1, step: 0.01, group: 'sclerotium', gpu: false, note: 'humidity below which it dries' },
  { key: 'dryingHours', value: 2, min: 0.1, max: 24, group: 'sclerotium', gpu: false, note: 'hours from drying to sclerotium' },
  { key: 'scleroMassFraction', value: 0.3, min: 0.05, max: 1, step: 0.01, group: 'sclerotium', gpu: false, note: 'budget kept as a sclerotium' },
  { key: 'wetHumidity', value: 0.6, min: 0, max: 1, step: 0.01, group: 'sclerotium', gpu: false, note: 'humidity that revives a sclerotium' },
  { key: 'reviveHours', value: 1, min: 0.05, max: 12, group: 'sclerotium', gpu: false, note: 'hours from water to active' },
  { key: 'reviveBudget', value: 1.6, min: 1, max: 5, step: 0.05, group: 'sclerotium', gpu: false, note: 'budget multiplier granted on revival (stored reserves)' },
  // environment
  { key: 'secondsPerStep', value: 2, min: 0.1, max: 60, group: 'env', gpu: false, note: 'simulated seconds per step' },
  { key: 'temperatureSpeed', value: 0, min: 0, max: 2, step: 0.05, group: 'env', gpu: true, note: 'speed change per unit temperature away from 0.5' },
  { key: 'drySpeed', value: 0, min: 0, max: 4, step: 0.05, group: 'env', gpu: true, note: 'speed times max(0.1, 1 - drySpeed * max(0, humidityRef - humidity)) (a dry pulse slows locomotion; 0 = off)' },
  { key: 'humidityRef', value: 0.8, min: 0, max: 1, step: 0.01, group: 'env', gpu: true, note: 'humidity below which drySpeed slows locomotion, and the comfortable humidity anticipation measures stress against' },
  { key: 'measureSpeed', value: 0, min: 0, max: 1, step: 1, group: 'env', gpu: true, note: 'harness: 1 = agents add their displacement and agent-steps to per-lane counters (locomotion speed for D7); costs a global atomic per agent step' },
  // Anticipation (Saigusa et al. 2008): each colony keeps a bank of oscillators of periods anticMinMin to anticMaxMin
  // (sim minutes, log spaced). A stress onset (cold or dry, read under the colony) resets every phase; the oscillators
  // whose period matched the interval since the previous onset are reinforced (memory M), the rest fade; each onset
  // re-expresses the memory as amplitude A, which then decays over anticDecayCycles of its own period. The colony
  // slows by anticAmp * max_k A_k * exp(anticSharp * (cos(phase_k) - 1)), i.e. at the expected pulse times.
  { key: 'anticipation', value: 1, min: 0, max: 1, step: 1, group: 'oscillator', gpu: false, note: 'anticipation toggle (Saigusa et al. 2008): 1 = colonies entrain to periodic cold or dry pulses and slow at the expected times' },
  { key: 'anticAmp', value: 0.6, min: 0, max: 1, step: 0.01, group: 'oscillator', gpu: false, note: 'anticipatory slowdown at full amplitude (speed times 1 - anticAmp * A)' },
  { key: 'anticGain', value: 0.6, min: 0, max: 1, step: 0.01, group: 'oscillator', gpu: false, note: 'memory update per onset: M moves this far toward the match (cos of the phase error, one cycle per interval only)' },
  { key: 'anticDecayCycles', value: 1.5, min: 0.1, max: 20, step: 0.1, group: 'oscillator', gpu: false, note: 'expressed amplitude decays with a time constant of this many of its own periods (slowdowns fade after 1 to 3 cycles)' },
  { key: 'anticMemoryHours', value: 48, min: 0.1, max: 1000, step: 0.1, group: 'oscillator', gpu: false, note: 'memory M time constant (sim hours): a single later pulse re-expresses what is left (one-shot recall)' },
  { key: 'anticSharp', value: 4, min: 0.5, max: 50, step: 0.5, group: 'oscillator', gpu: false, note: 'sharpness of the slowdown around phase 0 (von Mises kappa; 4 gives about a sixth of a cycle at half depth)' },
  { key: 'anticMinMin', value: 10, min: 1, max: 600, step: 1, group: 'oscillator', gpu: false, note: 'shortest oscillator period in the bank (sim minutes)' },
  { key: 'anticMaxMin', value: 180, min: 2, max: 2000, step: 1, group: 'oscillator', gpu: false, note: 'longest oscillator period in the bank (sim minutes)' },
  { key: 'anticStress', value: 0.2, min: 0.01, max: 1, step: 0.01, group: 'oscillator', gpu: false, note: 'stress = max((0.5 - temperature), (humidityRef - humidity)) / anticStress, clamped 0..1; an onset is a rise through 0.5' },
  // Dye tracer (M5 task 9, D-018; dye.ts): Taylor dispersion by shuttle streaming (Alim et al. 2013). Inert until a drop.
  // All values are game choices tuned to read on screen; approximate (SCIENCE_NOTES, dye tracer).
  { key: 'dyeSpeed', value: 0.8, min: 0, max: 1.2, step: 0.05, group: 'dye', gpu: false, note: 'peak shuttle speed in the fastest tube (half-res cells per step; 0 = diffusion only; the scheme caps it at 1.2)' },
  { key: 'dyeNet', value: 0.3, min: 0, max: 1, step: 0.05, group: 'dye', gpu: false, note: 'net drift toward the sinks as a fraction of the oscillation amplitude (u = dyeSpeed x (dyeNet + cos(2 pi t / oscPeriod)))' },
  { key: 'dyeDiff', value: 0.04, min: 0, max: 0.15, step: 0.01, group: 'dye', gpu: false, note: 'isotropic dye diffusion per step (face exchange coefficient, half-res cells)' },
  { key: 'dyeDecay', value: 0.0006, min: 0, max: 0.05, step: 0.0001, group: 'dye', gpu: false, note: 'photobleaching: fraction of the dye lost per step (0.0006 is a half-life of about 38 sim min at 2 s per step)' },
] as const satisfies readonly ParamDef[];

export type ParamKey = (typeof PARAM_DEFS)[number]['key'];
export type Params = Record<ParamKey, number>;

export const PARAM_COUNT = PARAM_DEFS.length;
export const PARAM_INDEX: Record<ParamKey, number> = Object.fromEntries(PARAM_DEFS.map((d, i) => [d.key, i])) as Record<ParamKey, number>;

export function defaultParams(): Params {
  return Object.fromEntries(PARAM_DEFS.map((d) => [d.key, d.value])) as Params;
}

/** Applies overrides (unknown keys are reported, not silently ignored). */
export function withOverrides(base: Params, overrides: Record<string, unknown> | undefined): { params: Params; unknown: string[] } {
  const params = { ...base };
  const unknown: string[] = [];
  for (const [k, v] of Object.entries(overrides ?? {})) {
    if (k in PARAM_INDEX && typeof v === 'number' && Number.isFinite(v)) params[k as ParamKey] = v;
    else unknown.push(k);
  }
  return { params, unknown };
}

/** Packs one lane's parameters for the GPU (every parameter, in table order). */
export function packParams(p: Params, out = new Float32Array(PARAM_COUNT), offset = 0): Float32Array {
  PARAM_DEFS.forEach((d, i) => { out[offset + i] = p[d.key]; });
  return out;
}

/** WGSL constants naming each parameter's index, e.g. `const P_SA = 0u;`. */
export const PARAMS_WGSL = PARAM_DEFS.map((d, i) => `const P_${d.key} = ${i}u;`).join('\n') + `\nconst PARAM_COUNT = ${PARAM_COUNT}u;\n`;
