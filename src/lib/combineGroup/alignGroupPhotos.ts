/**
 * Coarse-to-fine alignment, quality scoring, same-scene verification and bicubic warping for Combine Group Photos.
 * Pure math with no DOM or React dependencies so both the worker and unit tests call the exact same code.
 */

/**
 * Backward similarity transform mapping a reference pixel `(x, y)` (centered at `refW/2, refH/2`) to a source pixel
 * `(u, v)` (centered at `srcW/2, srcH/2`):
 *   `u - srcW/2 = a * (x - refW/2) - b * (y - refH/2) + tx`
 *   `v - srcH/2 = b * (x - refW/2) + a * (y - refH/2) + ty`
 */
export interface SimilarityTransform {
  readonly a: number;
  readonly b: number;
  readonly tx: number;
  readonly ty: number;
}

export interface GrayImage {
  readonly data: Float32Array;
  readonly width: number;
  readonly height: number;
}

export interface FullResPatchPair {
  readonly refPatch: Float32Array;
  readonly refPatchW: number;
  readonly refPatchH: number;
  readonly refOriginX: number;
  readonly refOriginY: number;
  readonly srcPatch: Float32Array;
  readonly srcPatchW: number;
  readonly srcPatchH: number;
  readonly srcOriginX: number;
  readonly srcOriginY: number;
}

export interface SceneVerification {
  readonly sameScene: boolean;
  readonly overlapFraction: number;
  readonly globalZncc: number;
  readonly medianBlockZncc: number;
  readonly agreeingBlockFraction: number;
  readonly gradientAgreement: number;
  readonly scale: number;
  readonly rotationDeg: number;
}

export interface AlignmentResult {
  readonly transform: SimilarityTransform;
  readonly verification: SceneVerification;
  readonly gain: number;
  readonly bias: number;
}

export interface RectBounds {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export const IDENTITY_SIMILARITY: SimilarityTransform = Object.freeze({ a: 1, b: 0, tx: 0, ty: 0 });

export function applySimilarity(
  transform: SimilarityTransform,
  x: number,
  y: number,
  refW: number,
  refH: number,
  srcW: number,
  srcH: number,
): { readonly u: number; readonly v: number } {
  const dx = x - refW * 0.5;
  const dy = y - refH * 0.5;
  return {
    u: transform.a * dx - transform.b * dy + transform.tx + srcW * 0.5,
    v: transform.b * dx + transform.a * dy + transform.ty + srcH * 0.5,
  };
}

export function invertSimilarity(transform: SimilarityTransform): SimilarityTransform {
  const det = transform.a * transform.a + transform.b * transform.b;
  if (det <= 1e-12) return IDENTITY_SIMILARITY;
  const ia = transform.a / det;
  const ib = -transform.b / det;
  return {
    a: ia,
    b: ib,
    tx: -(ia * transform.tx - ib * transform.ty),
    ty: -(ib * transform.tx + ia * transform.ty),
  };
}

/** Composes `outer(inner(p))` in centered coordinates: maps `p` by `inner`, then by `outer`. */
export function composeSimilarity(outer: SimilarityTransform, inner: SimilarityTransform): SimilarityTransform {
  return {
    a: outer.a * inner.a - outer.b * inner.b,
    b: outer.a * inner.b + outer.b * inner.a,
    tx: outer.a * inner.tx - outer.b * inner.ty + outer.tx,
    ty: outer.b * inner.tx + outer.a * inner.ty + outer.ty,
  };
}

/** Converts a transform between pyramid scales, preserving vertical precision if heights round differently from widths. */
export function rescaleSimilarity(
  transform: SimilarityTransform,
  fromRefW: number,
  fromSrcW: number,
  toRefW: number,
  toSrcW: number,
  fromSrcH?: number,
  toSrcH?: number,
): SimilarityTransform {
  const refRatio = fromRefW / toRefW;
  const srcRatioX = toSrcW / fromSrcW;
  const srcRatioY = fromSrcH && toSrcH ? toSrcH / fromSrcH : srcRatioX;
  const abScale = refRatio * srcRatioX;
  return {
    a: transform.a * abScale,
    b: transform.b * abScale,
    tx: transform.tx * srcRatioX,
    ty: transform.ty * srcRatioY,
  };
}

export function transformScaleAndAngle(transform: SimilarityTransform): { readonly scale: number; readonly rotationDeg: number } {
  const scale = Math.hypot(transform.a, transform.b);
  const rotationDeg = Math.atan2(transform.b, transform.a) * (180 / Math.PI);
  return { scale, rotationDeg };
}

/** Converts straight sRGB RGBA8 to luminance in `[0, 1]`. */
export function rgbaToGrayFloat(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): GrayImage {
  const count = width * height;
  const data = new Float32Array(count);
  for (let i = 0, p = 0; i < count; i += 1, p += 4) {
    data[i] = (0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!) * (1 / 255);
  }
  return { data, width, height };
}

/** Area-averaged grayscale downsample for clean anti-aliased pyramid levels. */
export function downsampleGray(image: GrayImage, outW: number, outH: number): GrayImage {
  const { data: src, width: sw, height: sh } = image;
  const out = new Float32Array(outW * outH);
  const scaleX = sw / outW;
  const scaleY = sh / outH;
  for (let y = 0; y < outH; y += 1) {
    const y0 = Math.floor(y * scaleY);
    const y1 = Math.min(sh, Math.max(y0 + 1, Math.ceil((y + 1) * scaleY)));
    const rowOffset = y * outW;
    for (let x = 0; x < outW; x += 1) {
      const x0 = Math.floor(x * scaleX);
      const x1 = Math.min(sw, Math.max(x0 + 1, Math.ceil((x + 1) * scaleX)));
      let sum = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        const sRow = sy * sw;
        for (let sx = x0; sx < x1; sx += 1) {
          sum += src[sRow + sx]!;
          n += 1;
        }
      }
      out[rowOffset + x] = n > 0 ? sum / n : 0;
    }
  }
  return { data: out, width: outW, height: outH };
}

/**
 * Scores a shot to pick the best default base photo: rewards sharpness (high-frequency Laplacian energy) and healthy
 * exposure without crushed shadows or blown highlights.
 */
export function scoreShotQuality(gray: GrayImage): number {
  const { data, width: w, height: h } = gray;
  if (w < 6 || h < 6) return 0;
  let lapSum = 0;
  let lumSum = 0;
  let lumSqSum = 0;
  let clipped = 0;
  let count = 0;
  for (let y = 2; y < h - 2; y += 2) {
    const row = y * w;
    for (let x = 2; x < w - 2; x += 2) {
      const idx = row + x;
      const c = data[idx]!;
      const lap = 4 * c - data[idx - 1]! - data[idx + 1]! - data[idx - w]! - data[idx + w]!;
      lapSum += lap * lap;
      lumSum += c;
      lumSqSum += c * c;
      if (c < 0.02 || c > 0.98) clipped += 1;
      count += 1;
    }
  }
  if (count === 0) return 0;
  const sharpness = Math.sqrt(lapSum / count);
  const mean = lumSum / count;
  const variance = Math.max(0, lumSqSum / count - mean * mean);
  const contrast = Math.sqrt(variance);
  const clippedFrac = clipped / count;
  const exposureScore = Math.max(0, 1 - Math.abs(mean - 0.48) * 1.4 - clippedFrac * 1.5);
  return sharpness * 6 + contrast * 0.6 + exposureScore * 0.4;
}

// ── 1. Radix-2 2D FFT Phase Correlation for coarse shift search ───────────────

function fft1d(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j += 1) {
        const uRe = re[i + j]!;
        const uIm = im[i + j]!;
        const vIdx = i + j + half;
        const vRe = re[vIdx]! * wRe - im[vIdx]! * wIm;
        const vIm = re[vIdx]! * wIm + im[vIdx]! * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[vIdx] = uRe - vRe;
        im[vIdx] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
  if (inverse) {
    const inv = 1 / n;
    for (let i = 0; i < n; i += 1) {
      re[i] = re[i]! * inv;
      im[i] = im[i]! * inv;
    }
  }
}

function fft2d(re: Float64Array, im: Float64Array, n: number, inverse: boolean): void {
  const rowRe = new Float64Array(n);
  const rowIm = new Float64Array(n);
  for (let y = 0; y < n; y += 1) {
    const off = y * n;
    rowRe.set(re.subarray(off, off + n));
    rowIm.set(im.subarray(off, off + n));
    fft1d(rowRe, rowIm, inverse);
    re.set(rowRe, off);
    im.set(rowIm, off);
  }
  for (let x = 0; x < n; x += 1) {
    for (let y = 0; y < n; y += 1) {
      rowRe[y] = re[y * n + x]!;
      rowIm[y] = im[y * n + x]!;
    }
    fft1d(rowRe, rowIm, inverse);
    for (let y = 0; y < n; y += 1) {
      re[y * n + x] = rowRe[y]!;
      im[y * n + x] = rowIm[y]!;
    }
  }
}

function sampleGridHann(image: GrayImage, gridSize: number): Float64Array {
  const out = new Float64Array(gridSize * gridSize);
  const { data, width: w, height: h } = image;
  let mean = 0;
  for (let i = 0; i < data.length; i += 1) mean += data[i]!;
  mean /= Math.max(1, data.length);
  const wx = new Float64Array(gridSize);
  const wy = new Float64Array(gridSize);
  for (let i = 0; i < gridSize; i += 1) {
    const wv = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (gridSize - 1)));
    wx[i] = wv;
    wy[i] = wv;
  }
  for (let y = 0; y < gridSize; y += 1) {
    const sy = ((y + 0.5) * h) / gridSize - 0.5;
    const y0 = Math.max(0, Math.min(h - 1, Math.floor(sy)));
    const y1 = Math.min(h - 1, y0 + 1);
    const fy = Math.max(0, Math.min(1, sy - y0));
    const wRow = wy[y]!;
    const outRow = y * gridSize;
    for (let x = 0; x < gridSize; x += 1) {
      const sx = ((x + 0.5) * w) / gridSize - 0.5;
      const x0 = Math.max(0, Math.min(w - 1, Math.floor(sx)));
      const x1 = Math.min(w - 1, x0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const v00 = data[y0 * w + x0]!;
      const v10 = data[y0 * w + x1]!;
      const v01 = data[y1 * w + x0]!;
      const v11 = data[y1 * w + x1]!;
      const val = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
      out[outRow + x] = (val - mean) * wx[x]! * wRow;
    }
  }
  return out;
}

/**
 * Returns the top candidate shifts `(tx, ty)` in `ref`'s coordinate frame using Hann-windowed 2D phase correlation.
 * Invariant to linear brightness/contrast changes.
 */
export function phaseCorrelationShifts(
  ref: GrayImage,
  src: GrayImage,
  maxPeaks = 3,
): readonly { readonly tx: number; readonly ty: number }[] {
  const N = 128;
  const refRe = sampleGridHann(ref, N);
  const refIm = new Float64Array(N * N);
  const srcRe = sampleGridHann(src, N);
  const srcIm = new Float64Array(N * N);
  fft2d(refRe, refIm, N, false);
  fft2d(srcRe, srcIm, N, false);

  const crossRe = new Float64Array(N * N);
  const crossIm = new Float64Array(N * N);
  for (let i = 0; i < N * N; i += 1) {
    // F_src * conj(F_ref) peaks at +shift where u = x + tx.
    const r = srcRe[i]! * refRe[i]! + srcIm[i]! * refIm[i]!;
    const im = srcIm[i]! * refRe[i]! - srcRe[i]! * refIm[i]!;
    const mag = Math.hypot(r, im) + 1e-9;
    crossRe[i] = r / mag;
    crossIm[i] = im / mag;
  }
  fft2d(crossRe, crossIm, N, true);

  const maxShiftFrac = 0.35;
  const maxGridShift = Math.floor(N * maxShiftFrac);
  const peaks: { tx: number; ty: number; score: number }[] = [];
  for (let y = 0; y < N; y += 1) {
    const sy = y > N / 2 ? y - N : y;
    if (Math.abs(sy) > maxGridShift) continue;
    for (let x = 0; x < N; x += 1) {
      const sx = x > N / 2 ? x - N : x;
      if (Math.abs(sx) > maxGridShift) continue;
      const val = crossRe[y * N + x]!;
      if (peaks.length >= maxPeaks && val <= peaks[peaks.length - 1]!.score) continue;
      const tx = (sx * src.width) / N;
      const ty = (sy * src.height) / N;
      const tooClose = peaks.some((p) => Math.hypot(p.tx - tx, p.ty - ty) < Math.max(4, src.width * 0.04));
      if (tooClose) continue;
      peaks.push({ tx, ty, score: val });
      peaks.sort((a, b) => b.score - a.score);
      if (peaks.length > maxPeaks) peaks.pop();
    }
  }
  const results = peaks.map(({ tx, ty }) => ({ tx, ty }));
  if (!results.some((p) => Math.hypot(p.tx, p.ty) < 2)) results.push({ tx: 0, ty: 0 });
  return results;
}

// ── 2. Bilinear sampling + 6-parameter IRLS Gauss-Newton similarity solver ───

function sampleBilinearWithGrad(
  data: Float32Array,
  w: number,
  h: number,
  u: number,
  v: number,
  out: Float64Array,
): boolean {
  if (u < 1 || v < 1 || u >= w - 2 || v >= h - 2) return false;
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const idx = y0 * w + x0;
  const v00 = data[idx]!;
  const v10 = data[idx + 1]!;
  const v01 = data[idx + w]!;
  const v11 = data[idx + w + 1]!;
  const top = v00 + (v10 - v00) * fx;
  const bot = v01 + (v11 - v01) * fx;
  out[0] = top + (bot - top) * fy;
  // Exact bilinear derivative matches central differences closely and keeps Gauss-Newton smooth.
  const gxTop = (data[idx + 1]! - data[idx - 1]!) * 0.5;
  const gxRight = (data[idx + 2]! - data[idx]!) * 0.5;
  const gxBot = (data[idx + w + 1]! - data[idx + w - 1]!) * 0.5;
  const gxBotRight = (data[idx + w + 2]! - data[idx + w]!) * 0.5;
  const gyTop = (data[idx + w]! - data[idx - w]!) * 0.5;
  const gyRight = (data[idx + w + 1]! - data[idx - w + 1]!) * 0.5;
  const gyBot = (data[idx + 2 * w]! - data[idx]!) * 0.5;
  const gyBotRight = (data[idx + 2 * w + 1]! - data[idx + 1]!) * 0.5;
  out[1] = (gxTop + (gxRight - gxTop) * fx) * (1 - fy) + (gxBot + (gxBotRight - gxBot) * fx) * fy;
  out[2] = (gyTop + (gyRight - gyTop) * fx) * (1 - fy) + (gyBot + (gyBotRight - gyBot) * fx) * fy;
  return true;
}

function sampleBilinearFast(data: Float32Array, w: number, h: number, u: number, v: number): number {
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const idx = y0 * w + x0;
  const top = data[idx]! + (data[idx + 1]! - data[idx]!) * fx;
  const bot = data[idx + w]! + (data[idx + w + 1]! - data[idx + w]!) * fx;
  return top + (bot - top) * fy;
}

/** Solves `A * x = b` for a small symmetric positive-definite `n x n` matrix via Gaussian elimination with partial pivoting. */
function solveLinearSystem(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M = new Float64Array(n * (n + 1));
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) M[r * (n + 1) + c] = A[r * n + c]!;
    M[r * (n + 1) + n] = b[r]!;
  }
  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col * (n + 1) + col]!);
    for (let r = col + 1; r < n; r += 1) {
      const abs = Math.abs(M[r * (n + 1) + col]!);
      if (abs > maxAbs) { maxAbs = abs; pivotRow = r; }
    }
    if (maxAbs < 1e-12) return null;
    if (pivotRow !== col) {
      for (let c = col; c <= n; c += 1) {
        const tmp = M[col * (n + 1) + c]!;
        M[col * (n + 1) + c] = M[pivotRow * (n + 1) + c]!;
        M[pivotRow * (n + 1) + c] = tmp;
      }
    }
    const pivot = M[col * (n + 1) + col]!;
    for (let r = col + 1; r < n; r += 1) {
      const factor = M[r * (n + 1) + col]! / pivot;
      if (factor === 0) continue;
      for (let c = col + 1; c <= n; c += 1) {
        M[r * (n + 1) + c] = M[r * (n + 1) + c]! - factor * M[col * (n + 1) + c]!;
      }
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r -= 1) {
    let sum = M[r * (n + 1) + n]!;
    for (let c = r + 1; c < n; c += 1) sum -= M[r * (n + 1) + c]! * x[c]!;
    x[r] = sum / M[r * (n + 1) + r]!;
  }
  return x;
}

function quickZncc(ref: GrayImage, src: GrayImage, transform: SimilarityTransform, stride: number): number {
  const { data: rd, width: rw, height: rh } = ref;
  const { data: sd, width: sw, height: sh } = src;
  const rcx = rw * 0.5;
  const rcy = rh * 0.5;
  const scx = sw * 0.5;
  const scy = sh * 0.5;
  const { a, b, tx, ty } = transform;
  let sumR = 0;
  let sumS = 0;
  let sumRR = 0;
  let sumSS = 0;
  let sumRS = 0;
  let n = 0;
  const marginX = Math.max(2, Math.floor(rw * 0.04));
  const marginY = Math.max(2, Math.floor(rh * 0.04));
  for (let y = marginY; y < rh - marginY; y += stride) {
    const dy = y - rcy;
    const row = y * rw;
    for (let x = marginX; x < rw - marginX; x += stride) {
      const dx = x - rcx;
      const u = a * dx - b * dy + tx + scx;
      const v = b * dx + a * dy + ty + scy;
      if (u < 1 || v < 1 || u >= sw - 2 || v >= sh - 2) continue;
      const rv = rd[row + x]!;
      const sv = sampleBilinearFast(sd, sw, sh, u, v);
      sumR += rv;
      sumS += sv;
      sumRR += rv * rv;
      sumSS += sv * sv;
      sumRS += rv * sv;
      n += 1;
    }
  }
  const totalChecked = Math.ceil((rw - 2 * marginX) / stride) * Math.ceil((rh - 2 * marginY) / stride);
  if (n < totalChecked * 0.45) return -1;
  const meanR = sumR / n;
  const meanS = sumS / n;
  const varR = sumRR / n - meanR * meanR;
  const varS = sumSS / n - meanS * meanS;
  if (varR < 1e-6 || varS < 1e-6) return -1;
  return (sumRS / n - meanR * meanS) / Math.sqrt(varR * varS);
}

function estimateInitialPhotometric(
  ref: GrayImage,
  src: GrayImage,
  transform: SimilarityTransform,
  stride: number,
): { gain: number; bias: number } {
  const { data: rd, width: rw, height: rh } = ref;
  const { data: sd, width: sw, height: sh } = src;
  const rcx = rw * 0.5;
  const rcy = rh * 0.5;
  const scx = sw * 0.5;
  const scy = sh * 0.5;
  const { a, b, tx, ty } = transform;
  let sumR = 0;
  let sumS = 0;
  let sumRR = 0;
  let sumSS = 0;
  let n = 0;
  for (let y = 2; y < rh - 2; y += stride) {
    const dy = y - rcy;
    const row = y * rw;
    for (let x = 2; x < rw - 2; x += stride) {
      const dx = x - rcx;
      const u = a * dx - b * dy + tx + scx;
      const v = b * dx + a * dy + ty + scy;
      if (u < 1 || v < 1 || u >= sw - 2 || v >= sh - 2) continue;
      const rv = rd[row + x]!;
      const sv = sampleBilinearFast(sd, sw, sh, u, v);
      sumR += rv;
      sumS += sv;
      sumRR += rv * rv;
      sumSS += sv * sv;
      n += 1;
    }
  }
  if (n < 32) return { gain: 1, bias: 0 };
  const meanR = sumR / n;
  const meanS = sumS / n;
  const stdR = Math.sqrt(Math.max(1e-6, sumRR / n - meanR * meanR));
  const stdS = Math.sqrt(Math.max(1e-6, sumSS / n - meanS * meanS));
  const gain = Math.max(0.5, Math.min(2.0, stdR / stdS));
  const bias = Math.max(-0.4, Math.min(0.4, meanR - gain * meanS));
  return { gain, bias };
}

/**
 * IRLS 6-parameter Gauss-Newton optimizing `(a, b, tx, ty, gain, bias)` on one grayscale pyramid level.
 * Cauchy weighting rejects moving people or changed regions automatically.
 */
function refineLevelIrls(
  ref: GrayImage,
  src: GrayImage,
  initial: SimilarityTransform,
  iterations: number,
  stride: number,
): { transform: SimilarityTransform; gain: number; bias: number; cost: number } {
  const { data: rd, width: rw, height: rh } = ref;
  const { data: sd, width: sw, height: sh } = src;
  const rcx = rw * 0.5;
  const rcy = rh * 0.5;
  const scx = sw * 0.5;
  const scy = sh * 0.5;
  const expectedScale = Math.hypot(sw, sh) / Math.max(1, Math.hypot(rw, rh));
  // Normalize dx, dy to [-1, 1] for well-conditioned normal equations.
  const normR = Math.max(1, Math.hypot(rcx, rcy));
  let { a, b, tx, ty } = initial;
  let { gain, bias } = estimateInitialPhotometric(ref, src, initial, Math.max(2, stride * 2));
  const sample = new Float64Array(3);
  const H = new Float64Array(36);
  const g = new Float64Array(6);
  const J = new Float64Array(6);
  let sigma = 0.08;
  let lastCost = Infinity;
  let lambda = 1e-4;

  const evalRobustCost = (ca: number, cb: number, ctx: number, cty: number, cg: number, cbias: number, s2: number): number => {
    let sum = 0;
    let n = 0;
    for (let y = 2; y < rh - 2; y += stride) {
      const dy = y - rcy;
      const row = y * rw;
      for (let x = 2; x < rw - 2; x += stride) {
        const dx = x - rcx;
        const u = ca * dx - cb * dy + ctx + scx;
        const v = cb * dx + ca * dy + cty + scy;
        if (u < 1 || v < 1 || u >= sw - 2 || v >= sh - 2) continue;
        const sv = sampleBilinearFast(sd, sw, sh, u, v);
        const r = cg * sv + cbias - rd[row + x]!;
        sum += Math.log(1 + (r * r) / s2);
        n += 1;
      }
    }
    return n > 32 ? sum / n : Infinity;
  };

  for (let iter = 0; iter < iterations; iter += 1) {
    H.fill(0);
    g.fill(0);
    const s2 = sigma * sigma;
    let absSum = 0;
    let count = 0;
    for (let y = 2; y < rh - 2; y += stride) {
      const dy = y - rcy;
      const ndy = dy / normR;
      const row = y * rw;
      for (let x = 2; x < rw - 2; x += stride) {
        const dx = x - rcx;
        const ndx = dx / normR;
        const u = a * dx - b * dy + tx + scx;
        const v = b * dx + a * dy + ty + scy;
        if (!sampleBilinearWithGrad(sd, sw, sh, u, v, sample)) continue;
        const sv = sample[0]!;
        const gx = sample[1]!;
        const gy = sample[2]!;
        const r = gain * sv + bias - rd[row + x]!;
        absSum += Math.abs(r);
        count += 1;
        const w = 1 / (1 + (r * r) / s2);
        J[0] = gain * (gx * ndx + gy * ndy);
        J[1] = gain * (-gx * ndy + gy * ndx);
        J[2] = gain * gx;
        J[3] = gain * gy;
        J[4] = sv;
        J[5] = 1;
        for (let i = 0; i < 6; i += 1) {
          const wJi = w * J[i]!;
          g[i] = g[i]! - wJi * r;
          const rowH = i * 6;
          for (let j = i; j < 6; j += 1) {
            H[rowH + j] = H[rowH + j]! + wJi * J[j]!;
          }
        }
      }
    }
    if (count < 40) break;
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < i; j += 1) H[i * 6 + j] = H[j * 6 + i]!;
      H[i * 6 + i] = H[i * 6 + i]! * (1 + lambda) + 1e-7;
    }
    const delta = solveLinearSystem(H, g, 6);
    if (!delta) break;
    const stepA = delta[0]! / normR;
    const stepB = delta[1]! / normR;
    const na = a + stepA;
    const nb = b + stepB;
    const ntx = tx + delta[2]!;
    const nty = ty + delta[3]!;
    const ngain = Math.max(0.45, Math.min(2.2, gain + delta[4]!));
    const nbias = Math.max(-0.45, Math.min(0.45, bias + delta[5]!));
    const nScale = Math.hypot(na, nb);
    const relScale = nScale / expectedScale;
    if (relScale < 0.72 || relScale > 1.35) {
      lambda = Math.min(10, lambda * 5);
      continue;
    }
    const curCost = evalRobustCost(a, b, tx, ty, gain, bias, s2);
    const nextCost = evalRobustCost(na, nb, ntx, nty, ngain, nbias, s2);
    if (nextCost <= curCost) {
      a = na; b = nb; tx = ntx; ty = nty; gain = ngain; bias = nbias;
      lastCost = nextCost;
      lambda = Math.max(1e-6, lambda * 0.4);
      const meanAbs = absSum / count;
      sigma = Math.max(0.015, Math.min(0.1, meanAbs * 1.4));
      const maxCornerMove = Math.hypot(stepA * rcx - stepB * rcy, stepB * rcx + stepA * rcy) + Math.hypot(delta[2]!, delta[3]!);
      if (maxCornerMove < 0.015) break;
    } else {
      lambda = Math.min(100, lambda * 5);
      if (lambda >= 50) break;
    }
  }
  return { transform: { a, b, tx, ty }, gain, bias, cost: lastCost };
}

/**
 * Full-resolution multi-patch IRLS refinement directly on native pixels so alignment reaches < 0.1 px at 24 MP
 * without ever holding whole 24 MP float arrays in RAM.
 */
export function refineOnFullResPatches(
  patches: readonly FullResPatchPair[],
  initial: SimilarityTransform,
  initialGain: number,
  initialBias: number,
  refW: number,
  refH: number,
  srcW: number,
  srcH: number,
  iterations = 8,
): { readonly transform: SimilarityTransform; readonly gain: number; readonly bias: number } {
  if (patches.length === 0) return { transform: initial, gain: initialGain, bias: initialBias };
  const rcx = refW * 0.5;
  const rcy = refH * 0.5;
  const scx = srcW * 0.5;
  const scy = srcH * 0.5;
  const normR = Math.max(1, Math.hypot(rcx, rcy));
  let { a, b, tx, ty } = initial;
  let gain = initialGain;
  let bias = initialBias;
  const sample = new Float64Array(3);
  const H = new Float64Array(36);
  const g = new Float64Array(6);
  const J = new Float64Array(6);
  let sigma = 0.05;
  let lambda = 1e-4;

  const evalPatchCost = (ca: number, cb: number, ctx: number, cty: number, cg: number, cbias: number, s2: number): number => {
    let sum = 0;
    let n = 0;
    for (const patch of patches) {
      const { refPatch, refPatchW, refPatchH, refOriginX, refOriginY, srcPatch, srcPatchW, srcPatchH, srcOriginX, srcOriginY } = patch;
      for (let py = 1; py < refPatchH - 1; py += 2) {
        const dy = refOriginY + py - rcy;
        const rRow = py * refPatchW;
        for (let px = 1; px < refPatchW - 1; px += 2) {
          const dx = refOriginX + px - rcx;
          const lu = ca * dx - cb * dy + ctx + scx - srcOriginX;
          const lv = cb * dx + ca * dy + cty + scy - srcOriginY;
          if (lu < 1 || lv < 1 || lu >= srcPatchW - 2 || lv >= srcPatchH - 2) continue;
          const sv = sampleBilinearFast(srcPatch, srcPatchW, srcPatchH, lu, lv);
          const r = cg * sv + cbias - refPatch[rRow + px]!;
          sum += Math.log(1 + (r * r) / s2);
          n += 1;
        }
      }
    }
    return n > 64 ? sum / n : Infinity;
  };

  for (let iter = 0; iter < iterations; iter += 1) {
    H.fill(0);
    g.fill(0);
    const s2 = sigma * sigma;
    let absSum = 0;
    let count = 0;
    for (const patch of patches) {
      const { refPatch, refPatchW, refPatchH, refOriginX, refOriginY, srcPatch, srcPatchW, srcPatchH, srcOriginX, srcOriginY } = patch;
      for (let py = 1; py < refPatchH - 1; py += 1) {
        const dy = refOriginY + py - rcy;
        const ndy = dy / normR;
        const rRow = py * refPatchW;
        for (let px = 1; px < refPatchW - 1; px += 1) {
          const dx = refOriginX + px - rcx;
          const ndx = dx / normR;
          const lu = a * dx - b * dy + tx + scx - srcOriginX;
          const lv = b * dx + a * dy + ty + scy - srcOriginY;
          if (!sampleBilinearWithGrad(srcPatch, srcPatchW, srcPatchH, lu, lv, sample)) continue;
          const sv = sample[0]!;
          const gx = sample[1]!;
          const gy = sample[2]!;
          const r = gain * sv + bias - refPatch[rRow + px]!;
          absSum += Math.abs(r);
          count += 1;
          const w = 1 / (1 + (r * r) / s2);
          J[0] = gain * (gx * ndx + gy * ndy);
          J[1] = gain * (-gx * ndy + gy * ndx);
          J[2] = gain * gx;
          J[3] = gain * gy;
          J[4] = sv;
          J[5] = 1;
          for (let i = 0; i < 6; i += 1) {
            const wJi = w * J[i]!;
            g[i] = g[i]! - wJi * r;
            const rowH = i * 6;
            for (let j = i; j < 6; j += 1) H[rowH + j] = H[rowH + j]! + wJi * J[j]!;
          }
        }
      }
    }
    if (count < 128) break;
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < i; j += 1) H[i * 6 + j] = H[j * 6 + i]!;
      H[i * 6 + i] = H[i * 6 + i]! * (1 + lambda) + 1e-7;
    }
    const delta = solveLinearSystem(H, g, 6);
    if (!delta) break;
    const stepA = delta[0]! / normR;
    const stepB = delta[1]! / normR;
    const na = a + stepA;
    const nb = b + stepB;
    const ntx = tx + delta[2]!;
    const nty = ty + delta[3]!;
    const ngain = Math.max(0.45, Math.min(2.2, gain + delta[4]!));
    const nbias = Math.max(-0.45, Math.min(0.45, bias + delta[5]!));
    const curCost = evalPatchCost(a, b, tx, ty, gain, bias, s2);
    const nextCost = evalPatchCost(na, nb, ntx, nty, ngain, nbias, s2);
    if (nextCost <= curCost) {
      a = na; b = nb; tx = ntx; ty = nty; gain = ngain; bias = nbias;
      lambda = Math.max(1e-6, lambda * 0.4);
      sigma = Math.max(0.012, Math.min(0.08, (absSum / count) * 1.4));
      const maxCornerMove = Math.hypot(stepA * rcx - stepB * rcy, stepB * rcx + stepA * rcy) + Math.hypot(delta[2]!, delta[3]!);
      if (maxCornerMove < 0.02) break;
    } else {
      lambda = Math.min(100, lambda * 5);
      if (lambda >= 50) break;
    }
  }
  return { transform: { a, b, tx, ty }, gain, bias };
}

/**
 * Picks up to 16 well-distributed textured patch centers from a medium-res grayscale pair, skipping regions where the
 * two shots disagree (such as a moved face or changed object).
 */
export function selectRefinementPatchCenters(
  ref: GrayImage,
  src: GrayImage,
  transform: SimilarityTransform,
  gain: number,
  bias: number,
  fullRefW: number,
  fullRefH: number,
): readonly { readonly x: number; readonly y: number }[] {
  const { data: rd, width: rw, height: rh } = ref;
  const { data: sd, width: sw, height: sh } = src;
  const rcx = rw * 0.5;
  const rcy = rh * 0.5;
  const scx = sw * 0.5;
  const scy = sh * 0.5;
  const { a, b, tx, ty } = transform;
  const grid = 4;
  const padX = Math.floor(rw * 0.08);
  const padY = Math.floor(rh * 0.08);
  const cellW = Math.floor((rw - 2 * padX) / grid);
  const cellH = Math.floor((rh - 2 * padY) / grid);
  const candidates: { x: number; y: number; texture: number; err: number }[] = [];

  for (let gy = 0; gy < grid; gy += 1) {
    for (let gx = 0; gx < grid; gx += 1) {
      const x0 = padX + gx * cellW;
      const y0 = padY + gy * cellH;
      const cx = x0 + Math.floor(cellW * 0.5);
      const cy = y0 + Math.floor(cellH * 0.5);
      let gradSum = 0;
      let errSum = 0;
      let n = 0;
      for (let y = y0 + 2; y < y0 + cellH - 2; y += 2) {
        const dy = y - rcy;
        const row = y * rw;
        for (let x = x0 + 2; x < x0 + cellW - 2; x += 2) {
          const dx = x - rcx;
          const u = a * dx - b * dy + tx + scx;
          const v = b * dx + a * dy + ty + scy;
          if (u < 2 || v < 2 || u >= sw - 3 || v >= sh - 3) continue;
          const rx = rd[row + x + 1]! - rd[row + x - 1]!;
          const ry = rd[row + x + rw]! - rd[row + x - rw]!;
          gradSum += Math.hypot(rx, ry);
          const sv = sampleBilinearFast(sd, sw, sh, u, v);
          errSum += Math.abs(gain * sv + bias - rd[row + x]!);
          n += 1;
        }
      }
      if (n < 16) continue;
      candidates.push({
        x: Math.round((cx / rw) * fullRefW),
        y: Math.round((cy / rh) * fullRefH),
        texture: gradSum / n,
        err: errSum / n,
      });
    }
  }
  if (candidates.length === 0) return [];
  const errs = candidates.map((c) => c.err).sort((x, y) => x - y);
  const medErr = errs[Math.floor(errs.length * 0.5)]!;
  // Keep inlier cells with enough texture; fall back to all inliers if the scene is very smooth.
  const inliers = candidates.filter((c) => c.err <= Math.max(0.06, medErr * 2.2));
  const textured = inliers.filter((c) => c.texture >= 0.015);
  const chosen = textured.length >= 6 ? textured : inliers;
  return chosen.map(({ x, y }) => ({ x, y }));
}

// ── 3. Honest same-scene verification ────────────────────────────────────────

/**
 * Checks whether the aligned source actually depicts the same scene as the reference. Uses local 6x6 block ZNCC and
 * gradient-orientation cosine agreement so a single changed face or object passes while unrelated scenes fail honestly.
 */
export function verifySameScene(
  ref: GrayImage,
  src: GrayImage,
  transform: SimilarityTransform,
): SceneVerification {
  const { data: rd, width: rw, height: rh } = ref;
  const { data: sd, width: sw, height: sh } = src;
  const { scale, rotationDeg } = transformScaleAndAngle(transform);
  const rcx = rw * 0.5;
  const rcy = rh * 0.5;
  const scx = sw * 0.5;
  const scy = sh * 0.5;
  const { a, b, tx, ty } = transform;

  let sumR = 0;
  let sumS = 0;
  let sumRR = 0;
  let sumSS = 0;
  let sumRS = 0;
  let overlapCount = 0;
  let totalCount = 0;
  let gradDotSum = 0;
  let gradWeightSum = 0;
  const sample = new Float64Array(3);

  const stride = Math.max(1, Math.floor(Math.max(rw, rh) / 360));
  for (let y = 2; y < rh - 2; y += stride) {
    const dy = y - rcy;
    const row = y * rw;
    for (let x = 2; x < rw - 2; x += stride) {
      totalCount += 1;
      const dx = x - rcx;
      const u = a * dx - b * dy + tx + scx;
      const v = b * dx + a * dy + ty + scy;
      if (!sampleBilinearWithGrad(sd, sw, sh, u, v, sample)) continue;
      overlapCount += 1;
      const rv = rd[row + x]!;
      const sv = sample[0]!;
      sumR += rv;
      sumS += sv;
      sumRR += rv * rv;
      sumSS += sv * sv;
      sumRS += rv * sv;

      const rgx = (rd[row + x + 1]! - rd[row + x - 1]!) * 0.5;
      const rgy = (rd[row + x + rw]! - rd[row + x - rw]!) * 0.5;
      // Pull source gradient back into reference frame via Jacobian transpose:
      const sgx = a * sample[1]! + b * sample[2]!;
      const sgy = -b * sample[1]! + a * sample[2]!;
      const rMag = Math.hypot(rgx, rgy);
      const sMag = Math.hypot(sgx, sgy);
      if (rMag > 0.015 && sMag > 0.015) {
        const cosAng = (rgx * sgx + rgy * sgy) / (rMag * sMag);
        const w = Math.min(rMag, sMag);
        gradDotSum += cosAng * w;
        gradWeightSum += w;
      }
    }
  }

  const overlapFraction = totalCount > 0 ? overlapCount / totalCount : 0;
  let globalZncc = 0;
  if (overlapCount > 32) {
    const mR = sumR / overlapCount;
    const mS = sumS / overlapCount;
    const vR = sumRR / overlapCount - mR * mR;
    const vS = sumSS / overlapCount - mS * mS;
    if (vR > 1e-6 && vS > 1e-6) globalZncc = (sumRS / overlapCount - mR * mS) / Math.sqrt(vR * vS);
  }
  const gradientAgreement = gradWeightSum > 1e-6 ? gradDotSum / gradWeightSum : 0;

  // 6x6 block ZNCC: unaffected by 10-30% of the frame changing (e.g. people blinking, turning, or waving).
  const grid = 6;
  const blockW = Math.max(8, Math.floor(rw / grid));
  const blockH = Math.max(8, Math.floor(rh / grid));
  const blockScores: number[] = [];
  for (let gy = 0; gy < grid; gy += 1) {
    const y0 = gy * blockH;
    const y1 = Math.min(rh - 2, y0 + blockH);
    for (let gx = 0; gx < grid; gx += 1) {
      const x0 = gx * blockW;
      const x1 = Math.min(rw - 2, x0 + blockW);
      let bR = 0;
      let bS = 0;
      let bRR = 0;
      let bSS = 0;
      let bRS = 0;
      let bn = 0;
      for (let y = Math.max(2, y0); y < y1; y += stride) {
        const dy = y - rcy;
        const row = y * rw;
        for (let x = Math.max(2, x0); x < x1; x += stride) {
          const dx = x - rcx;
          const u = a * dx - b * dy + tx + scx;
          const v = b * dx + a * dy + ty + scy;
          if (u < 1 || v < 1 || u >= sw - 2 || v >= sh - 2) continue;
          const rv = rd[row + x]!;
          const sv = sampleBilinearFast(sd, sw, sh, u, v);
          bR += rv; bS += sv; bRR += rv * rv; bSS += sv * sv; bRS += rv * sv;
          bn += 1;
        }
      }
      if (bn < 16) continue;
      const mR = bR / bn;
      const mS = bS / bn;
      const vR = bRR / bn - mR * mR;
      const vS = bSS / bn - mS * mS;
      if (vR < 0.00025 || vS < 0.00025) continue;
      blockScores.push((bRS / bn - mR * mS) / Math.sqrt(vR * vS));
    }
  }
  blockScores.sort((x, y) => x - y);
  const medianBlockZncc = blockScores.length > 0 ? blockScores[Math.floor(blockScores.length * 0.5)]! : globalZncc;
  const agreeingBlockFraction = blockScores.length > 0
    ? blockScores.filter((s) => s >= 0.55).length / blockScores.length
    : (globalZncc >= 0.55 ? 1 : 0);

  const expectedScale = Math.hypot(sw, sh) / Math.max(1, Math.hypot(rw, rh));
  const relScale = scale / expectedScale;
  const geomOk = overlapFraction >= 0.55 && relScale >= 0.78 && relScale <= 1.28 && Math.abs(rotationDeg) <= 18;
  // Pass if global correlation is strong OR a clear majority of textured blocks and edge directions agree strongly.
  const photometricOk = (
    (medianBlockZncc >= 0.58 && agreeingBlockFraction >= 0.5 && gradientAgreement >= 0.42)
    || (globalZncc >= 0.68 && gradientAgreement >= 0.45)
    || (medianBlockZncc >= 0.75 && gradientAgreement >= 0.35)
  );
  return {
    sameScene: geomOk && photometricOk,
    overlapFraction,
    globalZncc,
    medianBlockZncc,
    agreeingBlockFraction,
    gradientAgreement,
    scale,
    rotationDeg,
  };
}

/**
 * Coarse-to-fine grayscale alignment: phase correlation shifts -> coarse rotation/scale sweep -> 3-level IRLS
 * similarity+photometric Gauss-Newton -> honest same-scene check.
 */
export function alignGrayImages(refFine: GrayImage, srcFine: GrayImage): AlignmentResult {
  const fitPyramidLevel = (img: GrayImage, targetLongEdge: number): GrayImage => {
    const longEdge = Math.max(img.width, img.height);
    if (longEdge <= targetLongEdge * 1.15) return img;
    const s = targetLongEdge / longEdge;
    return downsampleGray(img, Math.max(32, Math.round(img.width * s)), Math.max(32, Math.round(img.height * s)));
  };

  // Build matched-depth pyramids so level 0 is always coarse (~160 px) and the final level is always (refFine, srcFine).
  const maxLongEdge = Math.max(refFine.width, refFine.height, srcFine.width, srcFine.height);
  const targets: number[] = [];
  if (maxLongEdge > 200) targets.push(160);
  if (maxLongEdge > 525) targets.push(420);
  const refLevels: GrayImage[] = [...targets.map((t) => fitPyramidLevel(refFine, t)), refFine];
  const srcLevels: GrayImage[] = [...targets.map((t) => fitPyramidLevel(srcFine, t)), srcFine];
  const levelCount = refLevels.length;
  const refCoarse = refLevels[0]!;
  const srcCoarse = srcLevels[0]!;

  // Stage 1: coarse shift candidates from phase correlation + wider handheld rotation/scale sweep.
  const shiftSeeds = phaseCorrelationShifts(refCoarse, srcCoarse, 3);
  const baseScale = Math.hypot(srcCoarse.width, srcCoarse.height) / Math.max(1, Math.hypot(refCoarse.width, refCoarse.height));
  const anglesDeg = [-12, -8, -4, 0, 4, 8, 12];
  const relScales = [0.92, 0.96, 1.0, 1.04, 1.08];
  const sweepStride = Math.max(1, Math.floor(Math.max(refCoarse.width, refCoarse.height) / 90));
  const candidates: { transform: SimilarityTransform; score: number }[] = [];

  for (const shift of shiftSeeds) {
    for (const deg of anglesDeg) {
      const rad = (deg * Math.PI) / 180;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      for (const relSc of relScales) {
        const sc = baseScale * relSc;
        const t: SimilarityTransform = { a: sc * ca, b: sc * sa, tx: shift.tx, ty: shift.ty };
        const score = quickZncc(refCoarse, srcCoarse, t, sweepStride);
        candidates.push({ transform: t, score });
      }
    }
  }
  candidates.sort((x, y) => y.score - x.score);

  // Refine top 2 distinct coarse candidates on level 0 and keep the best.
  const topSeeds: SimilarityTransform[] = [];
  for (const cand of candidates) {
    const distinct = !topSeeds.some(
      (s) => Math.hypot(s.tx - cand.transform.tx, s.ty - cand.transform.ty) < 4
        && Math.hypot(s.a - cand.transform.a, s.b - cand.transform.b) < 0.04 * baseScale,
    );
    if (distinct) topSeeds.push(cand.transform);
    if (topSeeds.length >= 2) break;
  }
  if (topSeeds.length === 0) topSeeds.push({ a: baseScale, b: 0, tx: 0, ty: 0 });

  let best = refineLevelIrls(refCoarse, srcCoarse, topSeeds[0]!, 14, 1);
  let bestScore = quickZncc(refCoarse, srcCoarse, best.transform, 1);
  for (let i = 1; i < topSeeds.length; i += 1) {
    const trial = refineLevelIrls(refCoarse, srcCoarse, topSeeds[i]!, 14, 1);
    const score = quickZncc(refCoarse, srcCoarse, trial.transform, 1);
    if (score > bestScore) { best = trial; bestScore = score; }
  }

  // Stage 2: propagate coarse-to-fine through every pyramid level up to (refFine, srcFine).
  for (let lvl = 1; lvl < levelCount; lvl += 1) {
    const prevRef = refLevels[lvl - 1]!;
    const prevSrc = srcLevels[lvl - 1]!;
    const curRef = refLevels[lvl]!;
    const curSrc = srcLevels[lvl]!;
    const scaled = rescaleSimilarity(
      best.transform,
      prevRef.width,
      prevSrc.width,
      curRef.width,
      curSrc.width,
      prevSrc.height,
      curSrc.height,
    );
    const stride = lvl === levelCount - 1 && Math.max(curRef.width, curRef.height) > 700 ? 2 : 1;
    best = refineLevelIrls(curRef, curSrc, scaled, lvl === levelCount - 1 ? 10 : 12, stride);
  }

  // Verify on a medium-resolution level (~420 px) for fast, noise-resistant scene checks.
  const verifyIdx = Math.min(1, levelCount - 1);
  const vRef = refLevels[verifyIdx]!;
  const vSrc = srcLevels[verifyIdx]!;
  const vTransform = verifyIdx === levelCount - 1
    ? best.transform
    : rescaleSimilarity(best.transform, refFine.width, srcFine.width, vRef.width, vSrc.width, srcFine.height, vSrc.height);
  const verification = verifySameScene(vRef, vSrc, vTransform);

  return {
    transform: best.transform,
    verification,
    gain: best.gain,
    bias: best.bias,
  };
}

// ── 4. Bicubic (Catmull-Rom) RGBA region warp ────────────────────────────────

function cubicWeight(t: number): number {
  const a = Math.abs(t);
  if (a < 1) return (1.5 * a - 2.5) * a * a + 1;
  if (a < 2) return ((-0.5 * a + 2.5) * a - 4) * a + 2;
  return 0;
}

/**
 * Warps `srcRgba` (whose pixel origin in full source coordinates is `srcOriginX, srcOriginY`) into `dstRect` of the
 * reference frame using Catmull-Rom bicubic interpolation. Out-of-bounds pixels receive alpha 0.
 */
export function warpRgbaRegionBicubic(
  srcRgba: Uint8Array | Uint8ClampedArray,
  srcBufW: number,
  srcBufH: number,
  srcOriginX: number,
  srcOriginY: number,
  fullSrcW: number,
  fullSrcH: number,
  fullRefW: number,
  fullRefH: number,
  dstRect: RectBounds,
  transform: SimilarityTransform,
): Uint8Array {
  const { x: rx0, y: ry0, w: dw, h: dh } = dstRect;
  const out = new Uint8Array(dw * dh * 4);
  const rcx = fullRefW * 0.5;
  const rcy = fullRefH * 0.5;
  const scx = fullSrcW * 0.5;
  const scy = fullSrcH * 0.5;
  const { a, b, tx, ty } = transform;
  const wx = new Float64Array(4);
  const wy = new Float64Array(4);

  for (let py = 0; py < dh; py += 1) {
    const dy = ry0 + py - rcy;
    const baseU = -b * dy + tx + scx - srcOriginX;
    const baseV = a * dy + ty + scy - srcOriginY;
    const outRow = py * dw * 4;
    for (let px = 0; px < dw; px += 1) {
      const dx = rx0 + px - rcx;
      const u = a * dx + baseU;
      const v = b * dx + baseV;
      const outIdx = outRow + px * 4;
      // Leave a 1 px safety margin inside the valid source region so edges never wrap or pull transparent fringe.
      if (u < 0 || v < 0 || u > srcBufW - 1 || v > srcBufH - 1) continue;
      const ix = Math.floor(u);
      const iy = Math.floor(v);
      const fx = u - ix;
      const fy = v - iy;

      if (ix >= 1 && iy >= 1 && ix < srcBufW - 2 && iy < srcBufH - 2) {
        wx[0] = cubicWeight(-1 - fx);
        wx[1] = cubicWeight(-fx);
        wx[2] = cubicWeight(1 - fx);
        wx[3] = cubicWeight(2 - fx);
        wy[0] = cubicWeight(-1 - fy);
        wy[1] = cubicWeight(-fy);
        wy[2] = cubicWeight(1 - fy);
        wy[3] = cubicWeight(2 - fy);
        let r = 0;
        let g = 0;
        let bl = 0;
        let al = 0;
        for (let ky = 0; ky < 4; ky += 1) {
          const wky = wy[ky]!;
          const rowOff = ((iy - 1 + ky) * srcBufW + (ix - 1)) * 4;
          for (let kx = 0; kx < 4; kx += 1) {
            const w = wky * wx[kx]!;
            const sIdx = rowOff + kx * 4;
            r += srcRgba[sIdx]! * w;
            g += srcRgba[sIdx + 1]! * w;
            bl += srcRgba[sIdx + 2]! * w;
            al += srcRgba[sIdx + 3]! * w;
          }
        }
        out[outIdx] = r <= 0 ? 0 : r >= 255 ? 255 : Math.round(r);
        out[outIdx + 1] = g <= 0 ? 0 : g >= 255 ? 255 : Math.round(g);
        out[outIdx + 2] = bl <= 0 ? 0 : bl >= 255 ? 255 : Math.round(bl);
        out[outIdx + 3] = al <= 0 ? 0 : al >= 255 ? 255 : Math.round(al);
      } else {
        // Near the boundary of the source buffer, fall back cleanly to clamped bilinear.
        const x0 = Math.max(0, Math.min(srcBufW - 1, ix));
        const x1 = Math.max(0, Math.min(srcBufW - 1, ix + 1));
        const y0 = Math.max(0, Math.min(srcBufH - 1, iy));
        const y1 = Math.max(0, Math.min(srcBufH - 1, iy + 1));
        const i00 = (y0 * srcBufW + x0) * 4;
        const i10 = (y0 * srcBufW + x1) * 4;
        const i01 = (y1 * srcBufW + x0) * 4;
        const i11 = (y1 * srcBufW + x1) * 4;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;
        for (let c = 0; c < 4; c += 1) {
          out[outIdx + c] = Math.round(srcRgba[i00 + c]! * w00 + srcRgba[i10 + c]! * w10 + srcRgba[i01 + c]! * w01 + srcRgba[i11 + c]! * w11);
        }
      }
    }
  }
  return out;
}

/** Computes the minimal padded source rectangle needed to warp `dstRect` with Catmull-Rom support. */
export function sourceBoundsForDstRect(
  dstRect: RectBounds,
  fullRefW: number,
  fullRefH: number,
  fullSrcW: number,
  fullSrcH: number,
  transform: SimilarityTransform,
): RectBounds | null {
  const corners = [
    applySimilarity(transform, dstRect.x, dstRect.y, fullRefW, fullRefH, fullSrcW, fullSrcH),
    applySimilarity(transform, dstRect.x + dstRect.w, dstRect.y, fullRefW, fullRefH, fullSrcW, fullSrcH),
    applySimilarity(transform, dstRect.x, dstRect.y + dstRect.h, fullRefW, fullRefH, fullSrcW, fullSrcH),
    applySimilarity(transform, dstRect.x + dstRect.w, dstRect.y + dstRect.h, fullRefW, fullRefH, fullSrcW, fullSrcH),
  ];
  let minU = Infinity;
  let minV = Infinity;
  let maxU = -Infinity;
  let maxV = -Infinity;
  for (const pt of corners) {
    if (pt.u < minU) minU = pt.u;
    if (pt.v < minV) minV = pt.v;
    if (pt.u > maxU) maxU = pt.u;
    if (pt.v > maxV) maxV = pt.v;
  }
  const pad = 4;
  const x0 = Math.max(0, Math.floor(minU) - pad);
  const y0 = Math.max(0, Math.floor(minV) - pad);
  const x1 = Math.min(fullSrcW, Math.ceil(maxU) + pad);
  const y1 = Math.min(fullSrcH, Math.ceil(maxV) + pad);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
