/**
 * Canny edge detector.
 *
 * Canny, "A Computational Approach to Edge Detection" (IEEE PAMI 1986) — the
 * textbook optimal edge detector. Unlike a raw Sobel magnitude (the existing Edge
 * Detect op) or a difference-of-Gaussians (XDoG), Canny produces crisp, connected,
 * single-pixel-wide contours via four stages:
 *
 *   1. Gaussian smoothing of the luminance (noise suppression),
 *   2. Sobel gradients → magnitude + orientation,
 *   3. non-maximum suppression along the gradient direction (thins edges to 1 px),
 *   4. double-threshold hysteresis (strong edges seed; weak edges survive only if
 *      connected to a strong one) — rejecting noise while preserving faint but real
 *      contours.
 *
 * Output is white edges on black. Pure, deterministic, no GPU. Alpha preserved.
 *
 * Alpha-0 pixels are hidden: their RGB bytes (an erased area's old texture, a
 * cut-out's leftover background) never reach the result. Before the blur each
 * alpha-0 pixel gets a luma filled in from the opaque pixels around it, so a
 * silhouette draws no outline and old texture draws no edges; alpha-0 pixels are
 * then left out of the threshold percentile and of hysteresis (they render black).
 * Partially transparent pixels (alpha 1..254) are treated as visible.
 */

import { REC709, type RgbaImage } from './rgbaImage';

export interface CannyOptions {
  /** Gaussian smoothing sigma. Clamped >= 0.3. Default 1.2. */
  sigma?: number;
  /** Percentile (0..1) of non-zero post-NMS magnitudes used as the high threshold. Default 0.7. */
  highPercentile?: number;
  /** Low threshold as a fraction of the high threshold. Default 0.4. */
  lowRatio?: number;
}

function gaussianKernel(sigma: number): Float64Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float64Array(radius * 2 + 1);
  const inv = 1 / (2 * sigma * sigma);
  let sum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const w = Math.exp(-(i * i) * inv);
    k[i + radius] = w;
    sum += w;
  }
  for (let i = 0; i < k.length; i += 1) k[i] /= sum;
  return k;
}

function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const kernel = gaussianKernel(sigma);
  const r = (kernel.length - 1) / 2;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let t = -r; t <= r; t += 1) {
        let sx = x + t;
        if (sx < 0) sx = 0;
        else if (sx >= w) sx = w - 1;
        acc += src[row + sx] * kernel[t + r];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let acc = 0;
      for (let t = -r; t <= r; t += 1) {
        let sy = y + t;
        if (sy < 0) sy = 0;
        else if (sy >= h) sy = h - 1;
        acc += tmp[sy * w + x] * kernel[t + r];
      }
      out[y * w + x] = acc;
    }
  }
  return out;
}

/**
 * Give every alpha-0 pixel a luma that depends only on visible pixels: fill ring
 * by ring outward from the visible pixels, each hidden pixel taking the mean of
 * its already-filled 8-neighbours from earlier rings. Luma is continuous across
 * the boundary, so the fill itself adds no edge. With no visible pixel the whole
 * plane is 0. Mutates `lum` in place.
 */
function fillHiddenLuma(lum: Float32Array, hidden: Uint8Array, w: number, h: number): void {
  const n = w * h;
  // pending[p]: 0 = visible or already filled, 1 = still hidden, 2 = queued for the next ring.
  const pending = new Uint8Array(hidden);
  let frontier: number[] = [];
  for (let p = 0; p < n; p += 1) {
    if (!pending[p]) continue;
    lum[p] = 0;
    if (hasFilledNeighbour(pending, p, w, h)) frontier.push(p);
  }
  while (frontier.length > 0) {
    // Compute the whole ring from the previous state first, then commit it, so
    // the result does not depend on scan order.
    const values = new Float32Array(frontier.length);
    for (let k = 0; k < frontier.length; k += 1) {
      const p = frontier[k];
      const x = p % w;
      const y = (p - x) / w;
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (!pending[q]) {
            sum += lum[q];
            count += 1;
          }
        }
      }
      values[k] = sum / count;
    }
    for (let k = 0; k < frontier.length; k += 1) {
      lum[frontier[k]] = values[k];
      pending[frontier[k]] = 0;
    }
    const next: number[] = [];
    for (const p of frontier) {
      const x = p % w;
      const y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (pending[q] === 1) {
            pending[q] = 2; // queued for the next ring
            next.push(q);
          }
        }
      }
    }
    for (const q of next) pending[q] = 1;
    frontier = next;
  }
}

function hasFilledNeighbour(pending: Uint8Array, p: number, w: number, h: number): boolean {
  const x = p % w;
  const y = (p - x) / w;
  for (let dy = -1; dy <= 1; dy += 1) {
    const ny = y + dy;
    if (ny < 0 || ny >= h) continue;
    for (let dx = -1; dx <= 1; dx += 1) {
      const nx = x + dx;
      if (nx < 0 || nx >= w) continue;
      if (!pending[ny * w + nx]) return true;
    }
  }
  return false;
}

/**
 * Detect edges with the Canny algorithm. Returns a new image (white edges on
 * black); the input is not mutated and alpha is preserved. Alpha-0 pixels are
 * hidden: their RGB never affects the result and they render black (see the
 * module comment). A layer with no alpha-0 pixel takes the plain path unchanged.
 */
export function canny(img: RgbaImage, options: CannyOptions = {}): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 3 || height < 3) return out;

  const sigma = Math.max(0.3, options.sigma ?? 1.2);
  const highP = Math.min(0.999, Math.max(0.01, options.highPercentile ?? 0.7));
  const lowRatio = Math.min(0.99, Math.max(0.01, options.lowRatio ?? 0.4));
  const n = width * height;

  // Luminance → blur.
  const lum = new Float32Array(n);
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    lum[p] = data[i] * REC709[0] + data[i + 1] * REC709[1] + data[i + 2] * REC709[2];
  }
  let hidden = null as Uint8Array | null;
  for (let p = 0; p < n; p += 1) {
    if (data[p * 4 + 3] === 0) {
      hidden ??= new Uint8Array(n);
      hidden[p] = 1;
    }
  }
  if (hidden) fillHiddenLuma(lum, hidden, width, height);
  const sm = blur(lum, width, height, sigma);

  // Sobel gradients → magnitude + quantised direction sector.
  const mag = new Float32Array(n);
  const sector = new Uint8Array(n);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      const a = sm[p - width - 1];
      const b = sm[p - width];
      const c = sm[p - width + 1];
      const d = sm[p - 1];
      const f = sm[p + 1];
      const g = sm[p + width - 1];
      const hh = sm[p + width];
      const ii = sm[p + width + 1];
      const gx = c + 2 * f + ii - (a + 2 * d + g);
      const gy = g + 2 * hh + ii - (a + 2 * b + c);
      mag[p] = Math.sqrt(gx * gx + gy * gy);
      // Quantise orientation into one of 4 sectors.
      let ang = Math.atan2(gy, gx);
      if (ang < 0) ang += Math.PI;
      if (ang < Math.PI / 8 || ang >= (7 * Math.PI) / 8) sector[p] = 0; // E-W
      else if (ang < (3 * Math.PI) / 8) sector[p] = 1; // NE-SW
      else if (ang < (5 * Math.PI) / 8) sector[p] = 2; // N-S
      else sector[p] = 3; // NW-SE
    }
  }

  // Non-maximum suppression.
  const nms = new Float32Array(n);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x;
      const m = mag[p];
      if (m <= 0) continue;
      let m1;
      let m2;
      switch (sector[p]) {
        case 0:
          m1 = mag[p - 1];
          m2 = mag[p + 1];
          break;
        case 1:
          m1 = mag[p - width + 1];
          m2 = mag[p + width - 1];
          break;
        case 2:
          m1 = mag[p - width];
          m2 = mag[p + width];
          break;
        default:
          m1 = mag[p - width - 1];
          m2 = mag[p + width + 1];
          break;
      }
      if (m >= m1 && m >= m2) nms[p] = m;
    }
  }
  // Hidden pixels take no part in the thresholds or in hysteresis.
  if (hidden) {
    for (let p = 0; p < n; p += 1) if (hidden[p]) nms[p] = 0;
  }

  // Thresholds from the distribution of non-zero post-NMS magnitudes.
  let maxMag = 0;
  let nonZero = 0;
  for (let p = 0; p < n; p += 1) {
    if (nms[p] > 0) {
      nonZero += 1;
      if (nms[p] > maxMag) maxMag = nms[p];
    }
  }
  if (nonZero === 0 || maxMag <= 0) {
    paintBlack(out, n);
    return out;
  }
  const bins = 1024;
  const hist = new Int32Array(bins);
  const scale = (bins - 1) / maxMag;
  for (let p = 0; p < n; p += 1) {
    if (nms[p] > 0) {
      let bin = (nms[p] * scale) | 0;
      if (bin >= bins) bin = bins - 1;
      hist[bin] += 1;
    }
  }
  const target = highP * nonZero;
  let cum = 0;
  let highBin = bins - 1;
  for (let b = 0; b < bins; b += 1) {
    cum += hist[b];
    if (cum >= target) {
      highBin = b;
      break;
    }
  }
  let high = highBin / scale;
  // Floor the high threshold strictly above 0: a 0 threshold would make the
  // `m >= high` test (line below) match every pixel — including the vast majority
  // with magnitude 0 — labelling the whole layer an edge (all-white output) and
  // pushing n indices onto the stack. highBin resolves to 0 whenever >= highP of
  // the non-zero magnitudes land in histogram bin 0 (a few very strong edges over a
  // sea of faint ones). maxMag > 0 is guaranteed above, so maxMag/bins > 0.
  if (high <= 0) high = maxMag / bins;
  const low = high * lowRatio;

  // Hysteresis: strong pixels seed, connected weak pixels survive.
  const STRONG = 2;
  const WEAK = 1;
  const label = new Uint8Array(n);
  // Sized to n (the absolute upper bound: each pixel is pushed at most once) so the
  // stack can never overflow regardless of how the thresholds resolve.
  const stack = new Int32Array(n);
  let sp = 0;
  for (let p = 0; p < n; p += 1) {
    const m = nms[p];
    if (m >= high) {
      label[p] = STRONG;
      stack[sp++] = p;
    } else if (m >= low) {
      label[p] = WEAK;
    }
  }
  while (sp > 0) {
    const p = stack[--sp];
    const x = p % width;
    const y = (p - x) / width;
    for (let dy = -1; dy <= 1; dy += 1) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        const q = ny * width + nx;
        if (label[q] === WEAK) {
          label[q] = STRONG;
          stack[sp++] = q;
        }
      }
    }
  }

  // Render: strong → white edge, everything else black. Alpha preserved.
  for (let p = 0; p < n; p += 1) {
    const v = label[p] === STRONG ? 255 : 0;
    const i = p * 4;
    out.data[i] = v;
    out.data[i + 1] = v;
    out.data[i + 2] = v;
  }
  return out;
}

function paintBlack(out: RgbaImage, n: number): void {
  for (let p = 0; p < n; p += 1) {
    const i = p * 4;
    out.data[i] = 0;
    out.data[i + 1] = 0;
    out.data[i + 2] = 0;
  }
}
