/**
 * Floyd–Steinberg dithering — error-diffusion quantization.
 *
 * Floyd & Steinberg (1976). After mapping each pixel to the nearest palette
 * colour, the quantization error (old − chosen) is pushed to not-yet-processed
 * neighbours with the classic 7/3/5/1 (÷16) kernel:
 *
 *        X   7
 *    3   5   1     (÷16)
 *
 * so a small palette still reproduces smooth gradients as a fine stipple instead
 * of hard bands. The palette is built adaptively from the image with median-cut
 * (so this is true indexed-colour dithering, like a good GIF encoder). Pure,
 * deterministic, no GPU.
 */

import { medianCut } from '@/lib/medianCut';

export interface DitherImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface DitherOptions {
  /** Palette size (clamped 2..256). Default 16. */
  colors?: number;
}

function nearestIndex(palette: Array<[number, number, number]>, r: number, g: number, b: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < palette.length; i += 1) {
    const dr = palette[i][0] - r;
    const dg = palette[i][1] - g;
    const db = palette[i][2] - b;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/**
 * Dither an image to an adaptive palette via Floyd–Steinberg error diffusion.
 * Returns a new image; the input is not mutated. Alpha is preserved.
 */
export function floydSteinbergDither(img: DitherImage, options: DitherOptions = {}): DitherImage {
  const { width, height, data } = img;
  const out: DitherImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const palette = medianCut(img, { colors: options.colors ?? 16 }).palette;
  if (palette.length === 0) return out;

  // Float working buffers per channel so diffused error accumulates precisely.
  const n = width * height;
  const fr = new Float32Array(n);
  const fg = new Float32Array(n);
  const fb = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    fr[i] = data[i * 4];
    fg[i] = data[i * 4 + 1];
    fb[i] = data[i * 4 + 2];
  }

  const push = (idx: number, er: number, eg: number, eb: number, w: number) => {
    fr[idx] += (er * w) / 16;
    fg[idx] += (eg * w) / 16;
    fb[idx] += (eb * w) / 16;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      // Skip fully-transparent pixels: don't recolour them (keeps their original
      // RGB, matching medianCut) and don't diffuse their error into opaque
      // neighbours (which would corrupt cut-outs on a transparent background).
      if (data[i * 4 + 3] === 0) continue;
      const or = fr[i];
      const og = fg[i];
      const ob = fb[i];
      const pi = nearestIndex(palette, or, og, ob);
      const [pr, pg, pb] = palette[pi];
      out.data[i * 4] = pr;
      out.data[i * 4 + 1] = pg;
      out.data[i * 4 + 2] = pb;
      // out.data[i*4+3] alpha already copied.

      const er = or - pr;
      const eg = og - pg;
      const eb = ob - pb;
      if (x + 1 < width) push(i + 1, er, eg, eb, 7);
      if (y + 1 < height) {
        if (x > 0) push(i + width - 1, er, eg, eb, 3);
        push(i + width, er, eg, eb, 5);
        if (x + 1 < width) push(i + width + 1, er, eg, eb, 1);
      }
    }
  }

  return out;
}
