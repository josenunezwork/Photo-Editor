/**
 * CMYK Halftone (offset-print / comic-book screening).
 *
 * Reproduces process-colour halftone printing: the image is separated into Cyan,
 * Magenta, Yellow and blacK ink channels, and each channel is rendered as a grid
 * of dots whose size encodes local ink density. To avoid moiré, the four screens
 * are rotated to the classic offset-printing angles (C 15°, M 75°, Y 0°, K 45°).
 * The dots are then composited subtractively onto white "paper". The dot radius
 * grows as √(ink) so the inked *area* is linear in ink density (correct tonal
 * response). Unlike the existing single-channel Halftone node, this is the full
 * four-colour newspaper/comic look. Pure, deterministic, no GPU. Alpha preserved.
 */

import type { RgbaImage } from './rgbaImage';

export interface HalftoneOptions {
  /** Halftone cell size in px (dot spacing). Clamped >= 2. Default 6. */
  cellSize?: number;
}

// Precomputed (cos, sin) for the four standard process-colour screen angles (C 15°, M 75°, Y 0°, K 45°),
// hoisted out of the per-pixel loop to avoid 192M redundant trig calls on a 24 MP photo.
const SCREEN_C_COS = Math.cos((15 * Math.PI) / 180);
const SCREEN_C_SIN = Math.sin((15 * Math.PI) / 180);
const SCREEN_M_COS = Math.cos((75 * Math.PI) / 180);
const SCREEN_M_SIN = Math.sin((75 * Math.PI) / 180);
const SCREEN_Y_COS = Math.cos((0 * Math.PI) / 180);
const SCREEN_Y_SIN = Math.sin((0 * Math.PI) / 180);
const SCREEN_K_COS = Math.cos((45 * Math.PI) / 180);
const SCREEN_K_SIN = Math.sin((45 * Math.PI) / 180);

/**
 * Coverage (0..1) of one rotated halftone screen at pixel (x,y) for ink amount
 * `ink` (0..1). The dot radius is dmax·√ink (area ∝ ink); a 1px soft edge keeps it
 * from aliasing.
 */
function screenCoverage(
  x: number,
  y: number,
  ink: number,
  ca: number,
  sa: number,
  cell: number,
  dmax: number,
): number {
  if (ink <= 0) return 0;
  const u = x * ca + y * sa;
  const v = -x * sa + y * ca;
  const cu = (u / cell - Math.round(u / cell)) * cell;
  const cv = (v / cell - Math.round(v / cell)) * cell;
  const d = Math.sqrt(cu * cu + cv * cv);
  const radius = dmax * Math.sqrt(ink <= 1 ? ink : 1);
  let cov = radius - d + 0.5; // soft 1px edge
  if (cov <= 0) return 0;
  // Cap by the dot's own footprint so the +0.5 antialias feather can't invent a
  // visible dot for near-zero ink (faint highlights should fade out, not pop a
  // hard center dot). For full-size dots (radius >= ~0.5) this is a no-op.
  const cap = radius * 2;
  if (cov > cap) cov = cap;
  return cov >= 1 ? 1 : cov;
}

/**
 * Apply a CMYK halftone screen. Returns a new image; the input is not mutated and
 * alpha is preserved (fully-transparent pixels keep their original RGB).
 */
export function halftoneCmyk(img: RgbaImage, options: HalftoneOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const cell = Math.max(2, Math.floor(options.cellSize ?? 6));
  const dmax = (cell * Math.SQRT2) / 2; // half-diagonal: dots reach the corners at full ink

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue; // leave transparent pixels' RGB untouched

      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;

      // RGB → CMYK.
      const k = 1 - Math.max(r, g, b);
      let c = 0;
      let m = 0;
      let yk = 0;
      if (k < 1) {
        const inv = 1 / (1 - k);
        c = (1 - r - k) * inv;
        m = (1 - g - k) * inv;
        yk = (1 - b - k) * inv;
      }

      const covC = screenCoverage(x, y, c, SCREEN_C_COS, SCREEN_C_SIN, cell, dmax);
      const covM = screenCoverage(x, y, m, SCREEN_M_COS, SCREEN_M_SIN, cell, dmax);
      const covY = screenCoverage(x, y, yk, SCREEN_Y_COS, SCREEN_Y_SIN, cell, dmax);
      const covK = screenCoverage(x, y, k, SCREEN_K_COS, SCREEN_K_SIN, cell, dmax);

      // Subtractive composite onto white paper.
      let or = (1 - covC) * (1 - covK);
      let og = (1 - covM) * (1 - covK);
      let ob = (1 - covY) * (1 - covK);
      if (or < 0) or = 0;
      if (og < 0) og = 0;
      if (ob < 0) ob = 0;

      out.data[i] = Math.round(or * 255);
      out.data[i + 1] = Math.round(og * 255);
      out.data[i + 2] = Math.round(ob * 255);
      // alpha preserved.
    }
  }

  return out;
}
