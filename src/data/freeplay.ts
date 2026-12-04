// Free-play organism calibration (M8 T1, DECISIONS D-025). The scored levels and the detector
// scenarios keep their own per-hour rates (D-020). The dishes nobody scores and that run for many sim
// hours (the culture behind the menus, the Sandbox, The Blob) use these overrides on the D1 organism:
// - metabolicPerHour 0.06: a starving plasmodium loses about half its mass in 12 sim hours instead of
//   about 1.4 hours (D1's 0.5 was set so D1 and D9 finish their cycles inside a short harness run). With
//   0.5 the dish's whole food supply fed only about a day of a modest colony, so an unattended Sandbox
//   died by hour 12 with oats left and a fed Blob starved with oats in reach. Approximate, game choice:
//   see docs/SCIENCE_NOTES.md (free play).
// - exploreHours 4: after its last bite the margin keeps migrating (searching) for hours before it
//   settles and retracts, so a colony that has finished one oat still finds the next.
// - wLight 15, lightDeath 0.3 (M8 release fix): the D1 organism's light aversion (8, 0.05) let established
//   tubes run straight through a projector pool for hours, so painted light read as paint the mold
//   ignores. These are the Tokyo scenario's values (qa/scenarios/d3-tokyo.json), where light marks out
//   terrain the plasmodium avoids (Tero et al. 2010): fronts turn away from it and lit tubes thin out.
export const FREE_PLAY_OVERRIDES: Readonly<Record<string, number>> = {
  metabolicPerHour: 0.06,
  exploreHours: 4,
  wLight: 15,
  lightDeath: 0.3,
};
