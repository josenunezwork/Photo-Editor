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

import { cannyRgbaWasm } from './filters2Wasm';
import { REC709, type RgbaImage } from './rgbaImage';

export interface CannyOptions {
  /** Gaussian smoothing sigma. Clamped >= 0.3. Default 1.2. */
  sigma?: number;
  /** Percentile (0..1) of non-zero post-NMS magnitudes used as the high threshold. Default 0.7. */
  highPercentile?: number;
  /** Low threshold as a fraction of the high threshold. Default 0.4. */
  lowRatio?: number;
}

const TAN_PI_8 = Math.SQRT2 - 1;
const TAN_3PI_8 = Math.SQRT2 + 1;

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

/**
 * Separable Gaussian blur using caller-owned scratch planes (`srcDst` holds input and receives
 * blurred output; `tmp` holds the horizontal pass). Evaluates both passes in left-to-right f64
 * order matching the textbook formulation while keeping the vertical pass row-major in L1 cache.
 */
function blurInPlace(
  srcDst: Float32Array,
  tmp: Float32Array,
  w: number,
  h: number,
  kernel: Float64Array,
): void {
  const kLen = kernel.length;
  const r = (kLen - 1) >> 1;
  const maxX = w - 1;
  const maxY = h - 1;
  const leftEnd = r < w ? r : w;
  const rightStart = w - r > leftEnd ? w - r : leftEnd;

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < leftEnd; x += 1) {
      let acc = 0;
      for (let t = -r; t <= r; t += 1) {
        let sx = x + t;
        if (sx < 0) sx = 0;
        else if (sx > maxX) sx = maxX;
        acc += srcDst[row + sx]! * kernel[t + r]!;
      }
      tmp[row + x] = acc;
    }
    for (let x = leftEnd; x < rightStart; x += 1) {
      let acc = 0;
      const base = row + x - r;
      for (let ti = 0; ti < kLen; ti += 1) {
        acc += srcDst[base + ti]! * kernel[ti]!;
      }
      tmp[row + x] = acc;
    }
    for (let x = rightStart; x < w; x += 1) {
      let acc = 0;
      for (let t = -r; t <= r; t += 1) {
        let sx = x + t;
        if (sx < 0) sx = 0;
        else if (sx > maxX) sx = maxX;
        acc += srcDst[row + sx]! * kernel[t + r]!;
      }
      tmp[row + x] = acc;
    }
  }

  // Row-major vertical pass: accumulate each output row sequentially across 2r+1 source rows.
  const rowAcc = new Float64Array(w);
  for (let y = 0; y < h; y += 1) {
    const k0 = kernel[0]!;
    let sy0 = y - r;
    if (sy0 < 0) sy0 = 0;
    else if (sy0 > maxY) sy0 = maxY;
    const srcRow0 = sy0 * w;
    for (let x = 0; x < w; x += 1) {
      rowAcc[x] = tmp[srcRow0 + x]! * k0;
    }
    for (let ti = 1; ti < kLen; ti += 1) {
      let sy = y + ti - r;
      if (sy < 0) sy = 0;
      else if (sy > maxY) sy = maxY;
      const kt = kernel[ti]!;
      const srcRow = sy * w;
      for (let x = 0; x < w; x += 1) {
        rowAcc[x]! += tmp[srcRow + x]! * kt;
      }
    }
    const dstRow = y * w;
    for (let x = 0; x < w; x += 1) {
      srcDst[dstRow + x] = rowAcc[x]!;
    }
  }
}

/**
 * Give every alpha-0 pixel a luma that depends only on visible pixels: fill ring
 * by ring outward from the visible pixels, each hidden pixel taking the mean of
 * its already-filled 8-neighbours from earlier rings. Luma is continuous across
 * the boundary, so the fill itself adds no edge. With no visible pixel the whole
 * plane is 0. Mutates `lum` in place.
 */
function fillHiddenLuma(
  lum: Float32Array,
  hidden: Uint8Array,
  hiddenCount: number,
  w: number,
  h: number,
): void {
  const n = w * h;
  // pending[p]: 0 = visible or already filled, 1 = still hidden, 2 = queued for the next ring.
  const pending = new Uint8Array(hidden);
  let frontier = new Int32Array(hiddenCount);
  let next = new Int32Array(hiddenCount);
  const values = new Float32Array(hiddenCount);
  let frontierLen = 0;

  for (let p = 0; p < n; p += 1) {
    if (!pending[p]) continue;
    lum[p] = 0;
    if (hasFilledNeighbour(pending, p, w, h)) frontier[frontierLen++] = p;
  }

  while (frontierLen > 0) {
    // Compute the whole ring from the previous state first, then commit it, so
    // the result does not depend on scan order.
    for (let k = 0; k < frontierLen; k += 1) {
      const p = frontier[k]!;
      const x = p % w;
      const y = (p - x) / w;
      let sum = 0;
      let count = 0;
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y + 1 < h ? y + 1 : h - 1;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < w ? x + 1 : w - 1;
      for (let ny = y0; ny <= y1; ny += 1) {
        const row = ny * w;
        for (let nx = x0; nx <= x1; nx += 1) {
          const q = row + nx;
          if (!pending[q]) {
            sum += lum[q]!;
            count += 1;
          }
        }
      }
      values[k] = sum / count;
    }
    for (let k = 0; k < frontierLen; k += 1) {
      const p = frontier[k]!;
      lum[p] = values[k]!;
      pending[p] = 0;
    }
    let nextLen = 0;
    for (let k = 0; k < frontierLen; k += 1) {
      const p = frontier[k]!;
      const x = p % w;
      const y = (p - x) / w;
      const y0 = y > 0 ? y - 1 : 0;
      const y1 = y + 1 < h ? y + 1 : h - 1;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x + 1 < w ? x + 1 : w - 1;
      for (let ny = y0; ny <= y1; ny += 1) {
        const row = ny * w;
        for (let nx = x0; nx <= x1; nx += 1) {
          const q = row + nx;
          if (pending[q] === 1) {
            pending[q] = 2; // queued for the next ring
            next[nextLen++] = q;
          }
        }
      }
    }
    for (let k = 0; k < nextLen; k += 1) pending[next[k]!] = 1;
    const swap = frontier;
    frontier = next;
    next = swap;
    frontierLen = nextLen;
  }
}

function hasFilledNeighbour(pending: Uint8Array, p: number, w: number, h: number): boolean {
  const x = p % w;
  const y = (p - x) / w;
  const y0 = y > 0 ? y - 1 : 0;
  const y1 = y + 1 < h ? y + 1 : h - 1;
  const x0 = x > 0 ? x - 1 : 0;
  const x1 = x + 1 < w ? x + 1 : w - 1;
  for (let ny = y0; ny <= y1; ny += 1) {
    const row = ny * w;
    for (let nx = x0; nx <= x1; nx += 1) {
      if (!pending[row + nx]) return true;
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
  if (width < 3 || height < 3) {
    return { width, height, data: new Uint8ClampedArray(data) };
  }

  const sigma = Math.max(0.3, options.sigma ?? 1.2);
  const highP = Math.min(0.999, Math.max(0.01, options.highPercentile ?? 0.7));
  const lowRatio = Math.min(0.99, Math.max(0.01, options.lowRatio ?? 0.4));
  const kernel = gaussianKernel(sigma);

  const wasmOut = cannyRgbaWasm(data, width, height, kernel, highP, lowRatio);
  if (wasmOut) {
    return { width, height, data: wasmOut };
  }

  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  const n = width * height;

  // Two shared f32 planes and one shared u8 plane keep live scratch to ~9 B/px:
  //   planeA: lum -> sm -> nms
  //   planeB: blur tmp -> magSq -> hysteresis Int32Array stack (aliased buffer)
  //   bytePlane: Sobel sector -> hysteresis label
  const planeA = new Float32Array(n);
  const rW = REC709[0];
  const gW = REC709[1];
  const bW = REC709[2];
  let hidden = null as Uint8Array | null;
  let hiddenCount = 0;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    planeA[p] = data[i]! * rW + data[i + 1]! * gW + data[i + 2]! * bW;
    if (data[i + 3] === 0) {
      hidden ??= new Uint8Array(n);
      hidden[p] = 1;
      hiddenCount += 1;
    }
  }
  if (hidden) fillHiddenLuma(planeA, hidden, hiddenCount, width, height);

  const planeB = new Float32Array(n);
  blurInPlace(planeA, planeB, width, height, kernel);

  // Sobel gradients → squared magnitude (defer sqrt to surviving NMS maxima) + algebraic 4-sector.
  // Zero the 1-px border of planeB (which previously held blur tmp) so NMS reads 0 on edges.
  planeB.fill(0, 0, width);
  planeB.fill(0, (height - 1) * width, n);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    planeB[row] = 0;
    planeB[row + width - 1] = 0;
  }

  const bytePlane = new Uint8Array(n);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    const prev = row - width;
    const next = row + width;
    for (let x = 1; x < width - 1; x += 1) {
      const a = planeA[prev + x - 1]!;
      const b = planeA[prev + x]!;
      const c = planeA[prev + x + 1]!;
      const d = planeA[row + x - 1]!;
      const f = planeA[row + x + 1]!;
      const g = planeA[next + x - 1]!;
      const hh = planeA[next + x]!;
      const ii = planeA[next + x + 1]!;
      const gx = c + 2 * f + ii - (a + 2 * d + g);
      const gy = g + 2 * hh + ii - (a + 2 * b + c);
      const p = row + x;
      planeB[p] = gx * gx + gy * gy;
      const agx = gx < 0 ? -gx : gx;
      const agy = gy < 0 ? -gy : gy;
      if (agy < TAN_PI_8 * agx) bytePlane[p] = 0; // E-W
      else if (agy >= TAN_3PI_8 * agx) bytePlane[p] = 2; // N-S
      else bytePlane[p] = (gx > 0) === (gy > 0) ? 1 : 3; // NE-SW : NW-SE
    }
  }

  // Non-maximum suppression: compare magSq directly (monotonic with sqrt), call sqrt only on maxima.
  // Writes into planeA (reusing sm) and tracks maxMag / nonZero in the same sweep.
  let maxMag = 0;
  let nonZero = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const p = row + x;
      if (hidden && hidden[p]) {
        planeA[p] = 0;
        continue;
      }
      const m = planeB[p]!;
      if (m <= 0) {
        planeA[p] = 0;
        continue;
      }
      let m1: number;
      let m2: number;
      switch (bytePlane[p]) {
        case 0:
          m1 = planeB[p - 1]!;
          m2 = planeB[p + 1]!;
          break;
        case 1:
          m1 = planeB[p - width + 1]!;
          m2 = planeB[p + width - 1]!;
          break;
        case 2:
          m1 = planeB[p - width]!;
          m2 = planeB[p + width]!;
          break;
        default:
          m1 = planeB[p - width - 1]!;
          m2 = planeB[p + width + 1]!;
          break;
      }
      if (m >= m1 && m >= m2) {
        planeA[p] = Math.sqrt(m);
        const r32 = planeA[p]!;
        nonZero += 1;
        if (r32 > maxMag) maxMag = r32;
      } else {
        planeA[p] = 0;
      }
    }
  }

  if (nonZero === 0 || maxMag <= 0) {
    paintBlack(out, n);
    return out;
  }

  const bins = 1024;
  const hist = new Int32Array(bins);
  const scale = (bins - 1) / maxMag;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const v = planeA[row + x]!;
      if (v > 0) {
        let bin = (v * scale) | 0;
        if (bin >= bins) bin = bins - 1;
        hist[bin]! += 1;
      }
    }
  }
  const target = highP * nonZero;
  let cum = 0;
  let highBin = bins - 1;
  for (let b = 0; b < bins; b += 1) {
    cum += hist[b]!;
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
  // Reuse bytePlane for label and planeB's backing ArrayBuffer for the DFS stack.
  const STRONG = 2;
  const WEAK = 1;
  bytePlane.fill(0);
  const stack = new Int32Array(planeB.buffer);
  let sp = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const p = row + x;
      const m = planeA[p]!;
      if (m >= high) {
        bytePlane[p] = STRONG;
        stack[sp++] = p;
      } else if (m >= low) {
        bytePlane[p] = WEAK;
      }
    }
  }
  // Border pixels are never labelled WEAK or STRONG (low > 0 and borders are excluded above),
  // so every popped pixel is strictly interior (1 <= x <= width - 2, 1 <= y <= height - 2)
  // and all 8 neighbours are in-bounds without division or clamping.
  while (sp > 0) {
    const p = stack[--sp]!;
    let q = p - width - 1;
    if (bytePlane[q] === WEAK) { bytePlane[q] = STRONG; stack[sp++] = q; }
    q = p - width;
    if (bytePlane[q] === WEAK) { bytePlane[q] = STRONG; stack[sp++] = q; }
    q = p - width + 1;
    if (bytePlane[q] === WEAK) { bytePlane[q] = STRONG; stack[sp++] = q; }
    q = p - 1;
    if (bytePlane[q] === WEAK) { bytePlane[q] = STRONG; stack[sp++] = q; }
    q = p + 1;
    if (bytePlane[q] === WEAK) { bytePlane[q] = STRONG; stack[sp++] = q; }
    q = p + width - 1;
    if (bytePlane[q] === WEAK) { bytePlane[q] = STRONG; stack[sp++] = q; }
    q = p + width;
    if (bytePlane[q] === WEAK) { bytePlane[q] = STRONG; stack[sp++] = q; }
    q = p + width + 1;
    if (bytePlane[q] === WEAK) { bytePlane[q] = STRONG; stack[sp++] = q; }
  }

  // Render: strong → white edge, everything else black. Alpha preserved.
  const outData = out.data;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    const v = bytePlane[p] === STRONG ? 255 : 0;
    outData[i] = v;
    outData[i + 1] = v;
    outData[i + 2] = v;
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
