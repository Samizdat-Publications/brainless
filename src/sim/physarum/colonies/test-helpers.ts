// Test-only helpers for the colony tests (not imported by game code).

/** Build a grid from rows of '#' (1) and '.' (0). */
export function grid(rows: string[]): { occ: Uint8Array; w: number; h: number } {
  const h = rows.length;
  const w = (rows[0] ?? '').length;
  const occ = new Uint8Array(w * h);
  rows.forEach((r, y) => {
    for (let x = 0; x < w; x++) occ[y * w + x] = r[x] === '#' ? 1 : 0;
  });
  return { occ, w, h };
}
