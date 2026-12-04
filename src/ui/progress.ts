// Drawn loading progress (M8 S1), kept pure for tests.

/** One frame of the drawn progress (pure, for tests): ease toward the target, creep a little past it. */
export function stepShown(shown: number, target: number, dt: number): number {
  const t = Math.max(0, Math.min(1, target));
  if (t < shown - 0.3) return t; // a new load started
  if (t >= 1) return 1;
  let s = shown < t ? shown + (t - shown) * (1 - Math.exp(-dt * 5)) : shown;
  const cap = Math.min(0.995, t + 0.03);
  if (s < cap) s = Math.min(cap, s + dt * 0.006);
  return Math.max(shown, s);
}
