/**
 * Median filter (order-statistic / impulse-noise removal).
 *
 * The classic nonlinear rank filter (Tukey, 1971): each output pixel is the median
 * of its neighbourhood per channel. Because the median is an order statistic rather
 * than an average, it removes isolated outliers — salt-and-pepper / impulse noise,
 * dust, hot pixels — that the averaging denoisers (Gaussian, bilateral, NLM, TV)
 * smear instead of deleting, while still preserving step edges (the median of a
 * neighbourhood straddling an edge is one side's value, not the blurred mean).
 * Pure, deterministic, no GPU. Alpha preserved.
 */

export interface MedianImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface MedianOptions {
  /** Window radius (window is (2r+1)²). Clamped >= 1. Default 1 (3×3). */
  radius?: number;
}

/** Median of the first `len` entries of `buf` via insertion sort (len is small). */
function medianOf(buf: Int32Array, len: number): number {
  for (let i = 1; i < len; i += 1) {
    const v = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > v) {
      buf[j + 1] = buf[j];
      j -= 1;
    }
    buf[j + 1] = v;
  }
  return buf[len >> 1];
}

/**
 * Apply a median filter. Returns a new image; the input is not mutated and alpha is
 * preserved.
 */
export function medianFilter(img: MedianImage, options: MedianOptions = {}): MedianImage {
  const { width, height, data } = img;
  const out: MedianImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 2 || height < 2) return out;

  const r = Math.max(1, Math.floor(options.radius ?? 1));
  const win = (2 * r + 1) * (2 * r + 1);
  const rBuf = new Int32Array(win);
  const gBuf = new Int32Array(win);
  const bBuf = new Int32Array(win);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      // Leave fully-transparent pixels' RGB untouched (consistent with the sibling
      // ops kuwahara/nlm/crosshatch/dither — straight-alpha layers carry meaningful
      // hidden RGB under alpha 0).
      if (data[o + 3] === 0) continue;
      let k = 0;
      for (let dy = -r; dy <= r; dy += 1) {
        let sy = y + dy;
        if (sy < 0) sy = 0;
        else if (sy >= height) sy = height - 1;
        const rowBase = sy * width;
        for (let dx = -r; dx <= r; dx += 1) {
          let sx = x + dx;
          if (sx < 0) sx = 0;
          else if (sx >= width) sx = width - 1;
          const i = (rowBase + sx) * 4;
          // Skip transparent neighbours so their hidden RGB can't pollute the median
          // of opaque pixels near a transparency boundary. The (opaque) centre pixel
          // is always included, so k >= 1.
          if (data[i + 3] === 0) continue;
          rBuf[k] = data[i];
          gBuf[k] = data[i + 1];
          bBuf[k] = data[i + 2];
          k += 1;
        }
      }
      out.data[o] = medianOf(rBuf, k);
      out.data[o + 1] = medianOf(gBuf, k);
      out.data[o + 2] = medianOf(bBuf, k);
      // alpha preserved. Fully-opaque layers are byte-identical (k === win always).
    }
  }

  return out;
}
