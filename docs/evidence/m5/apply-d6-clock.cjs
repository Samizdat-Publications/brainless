// Applies the D6 stochastic-clock change by anchored text replacement (works on trees that moved past 706c92b).
// usage: node apply-d6-clock.cjs <repoRoot> [--dry]
// Every anchor must be found exactly once, otherwise nothing is written.
const fs = require('fs');
const path = require('path');
const root = process.argv[2];
const dry = process.argv.includes('--dry');
if (!root) { console.error('usage: node apply-d6-clock.cjs <repoRoot> [--dry]'); process.exit(2); }
const edits = {
  'src/sim/physarum/kernels.ts': [
    [`  // On repellent agar the mold's clock runs slow (habituation-scaled time dilation, repelSlow): it moves, pushes and
  // divides slower, and its fresh margin stays front for longer, so a bitter bridge delays the crossing in proportion
  // to 1 + repelSlow * repel * h instead of stranding the front.
  let dil = 1.0 + P(lane, P_repelSlow) * aver;
`, `  // On repellent agar the mold's clock runs slow (habituation-scaled time dilation, repelSlow): an agent there acts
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
    return eff + 1u;
  }
`],
    [`  let push = P(lane, P_frontPush) * front * clamp(F[L.oDensity + here] / max(P(lane, P_frontPushDens), 1e-3), 0.0, 1.0)
           / dil;`, `  let push = P(lane, P_frontPush) * front * clamp(F[L.oDensity + here] / max(P(lane, P_frontPushDens), 1e-3), 0.0, 1.0);`],
    [`  spd = spd / dil;
`, ``],
    [`    // Time dilation on repellent agar applies to dying too, so a slow probe across a bitter bridge is not culled first.
    if (rnd() * dil < pdie) {`, `    if (rnd() < pdie) {`],
    [`             / (dil + P(lane, P_repelDiv) * aver);`, `             / (1.0 + P(lane, P_repelDiv) * aver);`],
  ],
  'src/sim/physarum/params.ts': [
    [`note: 'time dilation on repellent agar: speed, front pressure and division are divided by 1 + repelSlow * repel * h and the front-ness clock runs that much slower, so a bitter bridge delays the crossing in proportion; deaths there are dilated too (the mold hesitates; habituation shortens it)' }`,
     `note: 'time dilation on repellent agar: an agent there acts on one step in dil = 1 + repelSlow * repel * h (a stochastic clock) and holds its place on the others (still counted, depositing and exposed), and the front-ness clock runs dil times slower, so the front crosses a bitter bridge as on plain agar, dil times slower (the mold hesitates; habituation shortens it)' }`],
    [`note: 'extra division slowdown on repellent agar: division chance divided by 1 + (repelSlow + repelDiv) * repel * h (0 = division dilated like the rest)' }`,
     `note: 'extra division slowdown on repellent agar: division chance on an acting step divided by 1 + repelDiv * repel * h (0 = division dilated like the rest)' }`],
  ],
  'qa/scenarios/d6-habituation.json': [
    [`Sensing aversion is off (wRepel 0): the bridge acts by slowing the mold on it (repelSlow), so the delay grades with h.`,
     `Sensing aversion is off (wRepel 0): the bridge acts by slowing the mold's clock on it (repelSlow 4: an agent on quinine acts on one step in 1 + 4 x repel x h), so the delay grades with h. The fused mold takes the trained parent's h (fuseBias 1: in Vogel and Dussutour 2016 a merged entity with a habituated share above 0.4 responded like a fully habituated one).`],
    [`      "wRepel": 0,
      "wChemo": 10
    },`, `      "wRepel": 0,
      "wChemo": 10,
      "repelSlow": 4,
      "fuseBias": 1
    },`],
  ],
};
const out = [];
for (const [rel, list] of Object.entries(edits)) {
  const file = path.join(root, rel);
  const raw = fs.readFileSync(file, 'utf8');
  const crlf = raw.includes('\r\n');
  let t = crlf ? raw.replace(/\r\n/g, '\n') : raw;
  for (const [a, b] of list) {
    const n = t.split(a).length - 1;
    if (n !== 1) { console.error(`${rel}: anchor found ${n} times (need 1): ${a.trim().slice(0, 70)}`); process.exit(1); }
    t = t.replace(a, () => b);
  }
  out.push([file, crlf ? t.replace(/\n/g, '\r\n') : t, list.length]);
}
for (const [file, text, n] of out) { if (!dry) fs.writeFileSync(file, text); console.log(`${dry ? 'would edit' : 'edited'} ${file} (${n} replacements)`); }
