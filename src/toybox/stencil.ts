// Stencils (DESIGN 6b, D-018, PLAN M6 task 7): lay a printed stencil, a typed word or an uploaded photo
// under the dish. Its brightness becomes light (the mold keeps off the bright parts) or food (oats
// scattered over the bright parts, so it traces them: type your name and watch it follow the letters).
// Rasters are w x w over the dish square (dish units 0..1), kept inside the agar circle. Pure apart from
// the 2D canvas used to draw text and decode images.

export const STENCIL_W = 512;
/** Agar circle the stencil is kept inside (dish units; the dish circle is radius 0.47). */
const R_IN = 0.44;

/** Grey levels (0..1) of a canvas drawn over the dish square. */
function greyOf(c: HTMLCanvasElement | OffscreenCanvas, w: number): Float32Array {
  const g = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  const d = g.getImageData(0, 0, w, w).data;
  const out = new Float32Array(w * w);
  for (let i = 0; i < w * w; i++) out[i] = (0.2126 * d[i * 4]! + 0.7152 * d[i * 4 + 1]! + 0.0722 * d[i * 4 + 2]!) / 255 * (d[i * 4 + 3]! / 255);
  return out;
}

function canvas(w: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = w; c.height = w; return c;
}

/** A word in heavy serif capitals, white on black, as wide as fits the agar. */
export async function stencilFromText(text: string, w = STENCIL_W): Promise<Float32Array> {
  await document.fonts.load('800 100px Literata').catch(() => null);
  const c = canvas(w); const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, w, w);
  const word = text.trim().slice(0, 14).toUpperCase() || 'HELLO';
  let size = w * 0.3;
  g.font = `800 ${size}px Literata`;
  const maxW = w * R_IN * 1.7;
  const tw = g.measureText(word).width;
  if (tw > maxW) { size *= maxW / tw; g.font = `800 ${size}px Literata`; }
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(word, w / 2, w / 2);
  return greyOf(c, w);
}

/** An image file fitted (contain) inside the agar circle's square. */
export async function stencilFromFile(file: Blob, w = STENCIL_W): Promise<Float32Array> {
  const bmp = await createImageBitmap(file);
  const c = canvas(w); const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, w, w);
  const box = w * R_IN * 2 * 0.72; // the square inscribed in the agar, a little inset
  const k = Math.min(box / bmp.width, box / bmp.height);
  g.drawImage(bmp, (w - bmp.width * k) / 2, (w - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
  bmp.close();
  return greyOf(c, w);
}

const inAgar = (x: number, y: number) => Math.hypot(x - 0.5, y - 0.5) <= R_IN;

/** Lit cells: bright (or dark, inverted) parts inside the agar. */
export function stencilLight(grey: Float32Array, w: number, invert = false, cut = 0.5): Uint8Array {
  const lit = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const v = grey[y * w + x]!;
    if ((invert ? v < cut : v > cut) && inAgar((x + 0.5) / w, (y + 0.5) / w)) lit[y * w + x] = 1;
  }
  return lit;
}

/** Oat positions on a hex grid over the bright parts (dish units), at most `max`. */
export function stencilFood(grey: Float32Array, w: number, invert = false, spacing = 0.022, max = 110, cut = 0.5): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  const row = spacing * Math.sqrt(3) / 2;
  for (let j = 0, y = 0.5 - R_IN; y <= 0.5 + R_IN; j++, y += row) {
    for (let x = 0.5 - R_IN + (j % 2 ? spacing / 2 : 0); x <= 0.5 + R_IN; x += spacing) {
      if (!inAgar(x, y)) continue;
      const v = grey[Math.min(w - 1, Math.floor(y * w)) * w + Math.min(w - 1, Math.floor(x * w))]!;
      if (invert ? v < cut : v > cut) pts.push({ x, y });
    }
  }
  if (pts.length <= max) return pts;
  const step = pts.length / max; // thin evenly
  return Array.from({ length: max }, (_, i) => pts[Math.floor(i * step)]!);
}
