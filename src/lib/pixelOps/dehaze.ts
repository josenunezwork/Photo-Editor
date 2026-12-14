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

import type { RgbaImage } from './rgbaImage';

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
 * borders. Two O(W·H) monotonic-deque passes independent of `radius`.
 */
export function minFilterSeparable(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0 || width < 1 || height < 1) return src.slice();

  const tmp = new Float32Array(width * height);
  const qIdx = new Int32Array(Math.max(width, height));

  // Horizontal pass via monotonic increasing deque.
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let head = 0;
    let tail = 0;
    const seedEnd = r - 1 < width - 1 ? r - 1 : width - 1;
    for (let k = 0; k <= seedEnd; k += 1) {
      const v = src[row + k];
      while (tail > head && src[row + qIdx[tail - 1]] >= v) tail -= 1;
      qIdx[tail++] = k;
    }
    for (let x = 0; x < width; x += 1) {
      const addIdx = x + r;
      if (addIdx < width) {
        const v = src[row + addIdx];
        while (tail > head && src[row + qIdx[tail - 1]] >= v) tail -= 1;
        qIdx[tail++] = addIdx;
      }
      const minIdx = x - r;
      while (head < tail && qIdx[head] < minIdx) head += 1;
      tmp[row + x] = src[row + qIdx[head]];
    }
  }

  // Vertical pass tiled in 64-column strips so row-strided reads stay in L1/L2 cache.
  const out = new Float32Array(width * height);
  const colBuf = new Float32Array(height);
  const TILE = 64;
  for (let xBase = 0; xBase < width; xBase += TILE) {
    const xEnd = xBase + TILE < width ? xBase + TILE : width;
    for (let x = xBase; x < xEnd; x += 1) {
      for (let y = 0; y < height; y += 1) colBuf[y] = tmp[y * width + x];
      let head = 0;
      let tail = 0;
      const seedEnd = r - 1 < height - 1 ? r - 1 : height - 1;
      for (let k = 0; k <= seedEnd; k += 1) {
        const v = colBuf[k];
        while (tail > head && colBuf[qIdx[tail - 1]] >= v) tail -= 1;
        qIdx[tail++] = k;
      }
      for (let y = 0; y < height; y += 1) {
        const addIdx = y + r;
        if (addIdx < height) {
          const v = colBuf[addIdx];
          while (tail > head && colBuf[qIdx[tail - 1]] >= v) tail -= 1;
          qIdx[tail++] = addIdx;
        }
        const minIdx = y - r;
        while (head < tail && qIdx[head] < minIdx) head += 1;
        out[y * width + x] = colBuf[qIdx[head]];
      }
    }
  }
  return out;
}

/** Separable O(W·H) box blur of a scalar field with truncated border windows. */
export function boxBlurSeparable(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  const r = Math.floor(radius);
  if (r <= 0 || width < 1 || height < 1) return src.slice();

  const tmp = new Float32Array(width * height);
  const prefix = new Float64Array(Math.max(width, height) + 1);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    prefix[0] = 0;
    for (let x = 0; x < width; x += 1) {
      prefix[x + 1] = prefix[x] + src[row + x];
    }
    for (let x = 0; x < width; x += 1) {
      const x0 = x - r < 0 ? 0 : x - r;
      const x1 = x + r > width - 1 ? width - 1 : x + r;
      tmp[row + x] = (prefix[x1 + 1] - prefix[x0]) / (x1 - x0 + 1);
    }
  }

  const out = new Float32Array(width * height);
  const colSums = new Float64Array(width);
  // Seed initial vertical window y = 0 covering [0 .. min(height - 1, r)].
  const initY1 = r > height - 1 ? height - 1 : r;
  for (let y = 0; y <= initY1; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      colSums[x] += tmp[row + x];
    }
  }
  const initInv = 1 / (initY1 + 1);
  for (let x = 0; x < width; x += 1) {
    out[x] = colSums[x] * initInv;
  }

  for (let y = 1; y < height; y += 1) {
    const prevY0 = y - 1 - r < 0 ? 0 : y - 1 - r;
    const prevY1 = y - 1 + r > height - 1 ? height - 1 : y - 1 + r;
    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r > height - 1 ? height - 1 : y + r;
    if (y0 > prevY0) {
      const subRow = prevY0 * width;
      for (let x = 0; x < width; x += 1) colSums[x] -= tmp[subRow + x];
    }
    if (y1 > prevY1) {
      const addRow = y1 * width;
      for (let x = 0; x < width; x += 1) colSums[x] += tmp[addRow + x];
    }
    const inv = 1 / (y1 - y0 + 1);
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      out[dstRow + x] = colSums[x] * inv;
    }
  }
  return out;
}

/**
 * Per-pixel min over RGB channels (0..255). Alpha-0 pixels get 255 so their
 * hidden RGB never lowers a patch minimum.
 */
function channelMin(data: Uint8ClampedArray, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    if (data[i * 4 + 3] === 0) {
      out[i] = 255;
      continue;
    }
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
 * Alpha-0 pixels are ignored (their RGB is invisible).
 */
export function estimateAtmosphere(
  data: Uint8ClampedArray,
  dark: Float32Array,
  width: number,
  height: number,
): [number, number, number] {
  const count = width * height;
  let visible = 0;
  for (let i = 0; i < count; i += 1) if (data[i * 4 + 3] !== 0) visible += 1;
  const pick = Math.max(1, Math.floor(visible * 0.001));

  // Find the dark-channel value that admits the top `pick` pixels, via a 256-bin
  // histogram (O(N), no full sort).
  const hist = new Int32Array(256);
  for (let i = 0; i < count; i += 1) {
    if (data[i * 4 + 3] === 0) continue;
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
    if (dark[i] < threshold || data[i * 4 + 3] === 0) continue;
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
export function dehaze(img: RgbaImage, options: DehazeOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const radius = Math.max(1, Math.floor(options.patchRadius ?? 7));
  const omega = Math.min(1, Math.max(0, options.omega ?? 0.95));
  const t0 = Math.min(0.9, Math.max(0.01, options.t0 ?? 0.1));
  const smoothRadius = Math.max(0, Math.floor(options.smoothRadius ?? 12));

  // Alpha-0 pixels are invisible: they never feed a min, the atmosphere or the
  // transmission blur, and their bytes are copied unchanged. Partial alpha is
  // treated as visible.
  let holes = 0;
  for (let i = 0; i < width * height; i += 1) if (data[i * 4 + 3] === 0) holes += 1;
  if (holes === width * height) return out;

  // Dark channel of the image, and the atmospheric light.
  const dark = minFilterSeparable(channelMin(data, width, height), width, height, radius);
  const [ar, ag, ab] = estimateAtmosphere(data, dark, width, height);

  // Dark channel of the normalized image I/A → transmission t = 1 − ω·dc.
  const normMin = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    if (data[i * 4 + 3] === 0) {
      normMin[i] = Number.POSITIVE_INFINITY;
      continue;
    }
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
  if (smoothRadius > 0 && holes === 0) {
    t = boxBlurSeparable(t, width, height, smoothRadius);
  } else if (smoothRadius > 0) {
    // Masked box blur: average t over visible pixels only, so a hole does not
    // spread its t into the opaque edge.
    const tv = new Float32Array(width * height);
    const vis = new Float32Array(width * height);
    for (let i = 0; i < width * height; i += 1) {
      if (data[i * 4 + 3] === 0) continue;
      tv[i] = t[i];
      vis[i] = 1;
    }
    const tvBlur = boxBlurSeparable(tv, width, height, smoothRadius);
    const visBlur = boxBlurSeparable(vis, width, height, smoothRadius);
    for (let i = 0; i < width * height; i += 1) {
      t[i] = visBlur[i] > 0 ? tvBlur[i] / visBlur[i] : t0;
    }
  }

  // Recover scene radiance J = (I − A)/max(t, t0) + A.
  for (let i = 0; i < width * height; i += 1) {
    if (data[i * 4 + 3] === 0) continue;
    const tt = t[i] < t0 ? t0 : t[i];
    out.data[i * 4] = (data[i * 4] - ar) / tt + ar;
    out.data[i * 4 + 1] = (data[i * 4 + 1] - ag) / tt + ag;
    out.data[i * 4 + 2] = (data[i * 4 + 2] - ab) / tt + ab;
    // alpha (out.data[i*4+3]) already copied from source.
  }

  return out;
}
