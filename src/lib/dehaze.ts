/**
 * Single-image dehazing via the Dark Channel Prior.
 *
 * He, Sun & Tang, "Single Image Haze Removal Using Dark Channel Prior"
 * (CVPR 2009, best paper). The insight: in haze-free outdoor patches, at least
 * one RGB channel has some very dark pixels, so the per-patch minimum over
 * channels (the "dark channel") is near zero. Haze lifts that floor, and how much
 * it lifts encodes the transmission (how much scene light survived). Estimating
 * the atmospheric light and inverting the haze model
 *     I = J·t + A·(1 − t)
 * recovers the clear scene radiance J.
 *
 * Steps: dark channel (separable min-filter) → atmospheric light A (brightest
 * dark-channel pixels) → transmission t = 1 − ω·darkChannel(I/A), box-smoothed to
 * soften patch blockiness → recover J = (I − A)/max(t, t0) + A. Pure, deterministic.
 */

export interface DehazeImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface DehazeOptions {
  /** Min-filter / dark-channel patch radius. Default 7. */
  patchRadius?: number;
  /** Haze retention (keeps a little haze for realism). 0..1, default 0.95. */
  omega?: number;
  /** Transmission floor so the recovery never divides by ~0. Default 0.1. */
  t0?: number;
  /** Box-blur radius used to soften the transmission map. Default 12; 0 disables. */
  smoothRadius?: number;
}

/**
 * Separable min-filter (grayscale erosion) over a (2r+1)² window, replicate
 * borders. Two O(W·H·(2r+1)) passes.
 */
export function minFilterSeparable(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const tmp = new Float32Array(width * height);
  // Horizontal.
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let m = Infinity;
      const x0 = x - radius < 0 ? 0 : x - radius;
      const x1 = x + radius > width - 1 ? width - 1 : x + radius;
      for (let xi = x0; xi <= x1; xi += 1) {
        const v = src[row + xi];
        if (v < m) m = v;
      }
      tmp[row + x] = m;
    }
  }
  // Vertical.
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = y - radius < 0 ? 0 : y - radius;
    const y1 = y + radius > height - 1 ? height - 1 : y + radius;
    for (let x = 0; x < width; x += 1) {
      let m = Infinity;
      for (let yi = y0; yi <= y1; yi += 1) {
        const v = tmp[yi * width + x];
        if (v < m) m = v;
      }
      out[y * width + x] = m;
    }
  }
  return out;
}

/** Separable box blur of a scalar field, replicate borders. */
export function boxBlurSeparable(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0) return src.slice();
  const tmp = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let n = 0;
      const x0 = x - radius < 0 ? 0 : x - radius;
      const x1 = x + radius > width - 1 ? width - 1 : x + radius;
      for (let xi = x0; xi <= x1; xi += 1) {
        sum += src[row + xi];
        n += 1;
      }
      tmp[row + x] = sum / n;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = y - radius < 0 ? 0 : y - radius;
    const y1 = y + radius > height - 1 ? height - 1 : y + radius;
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      let n = 0;
      for (let yi = y0; yi <= y1; yi += 1) {
        sum += tmp[yi * width + x];
        n += 1;
      }
      out[y * width + x] = sum / n;
    }
  }
  return out;
}

/** Per-pixel min over RGB channels (0..255). */
function channelMin(data: Uint8ClampedArray, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    out[i] = Math.min(r, g, b);
  }
  return out;
}

/**
 * Estimate the atmospheric light A from the brightest ~0.1% of dark-channel
 * pixels, picking, among those, the original pixel with the greatest intensity.
 */
export function estimateAtmosphere(
  data: Uint8ClampedArray,
  dark: Float32Array,
  width: number,
  height: number,
): [number, number, number] {
  const count = width * height;
  const pick = Math.max(1, Math.floor(count * 0.001));

  // Find the dark-channel value that admits the top `pick` pixels, via a 256-bin
  // histogram (O(N), no full sort).
  const hist = new Int32Array(256);
  for (let i = 0; i < count; i += 1) {
    let v = Math.round(dark[i]);
    if (v < 0) v = 0;
    else if (v > 255) v = 255;
    hist[v] += 1;
  }
  let threshold = 255;
  let accum = 0;
  for (let v = 255; v >= 0; v -= 1) {
    accum += hist[v];
    if (accum >= pick) {
      threshold = v;
      break;
    }
  }

  // Among pixels at/above the threshold, take the one with the greatest intensity.
  let best = -1;
  let bestR = 0;
  let bestG = 0;
  let bestB = 0;
  for (let i = 0; i < count; i += 1) {
    if (dark[i] < threshold) continue;
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const intensity = r + g + b;
    if (intensity > best) {
      best = intensity;
      bestR = r;
      bestG = g;
      bestB = b;
    }
  }
  // Guard against a pure-black estimate (would make recovery a no-op/blow-up).
  return [Math.max(1, bestR), Math.max(1, bestG), Math.max(1, bestB)];
}

/**
 * Dehaze an RGBA image. Returns a new image; the input is not mutated.
 */
export function dehaze(img: DehazeImage, options: DehazeOptions = {}): DehazeImage {
  const { width, height, data } = img;
  const out: DehazeImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const radius = Math.max(1, Math.floor(options.patchRadius ?? 7));
  const omega = Math.min(1, Math.max(0, options.omega ?? 0.95));
  const t0 = Math.min(0.9, Math.max(0.01, options.t0 ?? 0.1));
  const smoothRadius = Math.max(0, Math.floor(options.smoothRadius ?? 12));

  // Dark channel of the image, and the atmospheric light.
  const dark = minFilterSeparable(channelMin(data, width, height), width, height, radius);
  const [ar, ag, ab] = estimateAtmosphere(data, dark, width, height);

  // Dark channel of the normalized image I/A → transmission t = 1 − ω·dc.
  const normMin = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const r = data[i * 4] / ar;
    const g = data[i * 4 + 1] / ag;
    const b = data[i * 4 + 2] / ab;
    normMin[i] = Math.min(r, g, b);
  }
  const normDark = minFilterSeparable(normMin, width, height, radius);
  let t: Float32Array = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    t[i] = 1 - omega * normDark[i];
  }
  if (smoothRadius > 0) {
    t = boxBlurSeparable(t, width, height, smoothRadius);
  }

  // Recover scene radiance J = (I − A)/max(t, t0) + A.
  for (let i = 0; i < width * height; i += 1) {
    const tt = t[i] < t0 ? t0 : t[i];
    out.data[i * 4] = (data[i * 4] - ar) / tt + ar;
    out.data[i * 4 + 1] = (data[i * 4 + 1] - ag) / tt + ag;
    out.data[i * 4 + 2] = (data[i * 4 + 2] - ab) / tt + ab;
    // alpha (out.data[i*4+3]) already copied from source.
  }

  return out;
}
