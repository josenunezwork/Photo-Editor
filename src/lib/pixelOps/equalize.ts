/**
 * Histogram equalization (global).
 *
 * The classic contrast-enhancement transform (GIMP Colors ▸ Auto ▸ Equalize,
 * Photoshop Image ▸ Adjustments ▸ Equalize). Each channel's cumulative histogram
 * (CDF) is used as the tone curve, remapping values so the output histogram is as
 * flat as possible — spreading the most-used intensities across the full range and
 * maximising global contrast. Unlike CLAHE (per-tile, contrast-limited) this is a
 * single global mapping per channel; unlike Auto Levels (a linear black/white-point
 * stretch) it is a nonlinear CDF remap. Monotonic per channel, so tonal ordering is
 * preserved. Alpha-aware (transparent pixels excluded from the histogram and left
 * untouched). Pure, deterministic, no GPU.
 */

export interface EqualizeImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * Apply global per-channel histogram equalization. Returns a new image; the input
 * is not mutated and alpha is preserved.
 */
export function equalize(img: EqualizeImage): EqualizeImage {
  const { width, height, data } = img;
  const out: EqualizeImage = { width, height, data: new Uint8ClampedArray(data) };
  const n = width * height;
  // Global per-channel equalization needs no 2-D neighbourhood, so (unlike the
  // grid/neighbourhood ops) a 1×N or N×1 layer is perfectly valid — only bail on a
  // genuinely empty image. The denom<=0 branch below handles single-value channels.
  if (n === 0) return out;

  for (let c = 0; c < 3; c += 1) {
    // Histogram over opaque pixels.
    const hist = new Int32Array(256);
    let total = 0;
    for (let p = 0; p < n; p += 1) {
      if (data[p * 4 + 3] === 0) continue;
      hist[data[p * 4 + c]] += 1;
      total += 1;
    }
    if (total === 0) continue; // fully transparent channel — nothing to map

    // CDF and its first non-zero value.
    const cdf = new Int32Array(256);
    let cum = 0;
    let cdfMin = 0;
    let foundMin = false;
    for (let v = 0; v < 256; v += 1) {
      cum += hist[v];
      cdf[v] = cum;
      if (!foundMin && cum > 0) {
        cdfMin = cum;
        foundMin = true;
      }
    }

    const denom = total - cdfMin;
    // Build the lookup table. If every opaque pixel shares one value (denom <= 0),
    // the mapping is the identity (nothing to equalize).
    const lut = new Uint8ClampedArray(256);
    if (denom <= 0) {
      for (let v = 0; v < 256; v += 1) lut[v] = v;
    } else {
      const scale = 255 / denom;
      for (let v = 0; v < 256; v += 1) {
        let mapped = Math.round((cdf[v] - cdfMin) * scale);
        if (mapped < 0) mapped = 0;
        else if (mapped > 255) mapped = 255;
        lut[v] = mapped;
      }
    }

    // Apply to opaque pixels (transparent pixels keep their original channel value).
    for (let p = 0; p < n; p += 1) {
      if (data[p * 4 + 3] === 0) continue;
      out.data[p * 4 + c] = lut[data[p * 4 + c]];
    }
  }

  return out;
}
