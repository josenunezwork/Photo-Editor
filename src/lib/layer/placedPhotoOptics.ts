import type { RectBox, RgbPixels } from './placedPhotoLight';

export interface OpticsMatchResult {
  /** Gaussian blur stdDev in destination pixels (>0 only when source is sharper than destination; never sharpens). */
  readonly blurDestPx: number;
  /** Equivalent Gaussian blur stdDev in layer source pixels (ready for `gaussian-blur` stdDevX/stdDevY). */
  readonly blurSourcePx: number;
  /** Film grain intensity (0..1) calibrated to `filmGrainFragmentShader`, or 0 when no grain is needed. */
  readonly grainIntensity: number;
  /** Film grain cell size in layer source pixels (0.5..5.0), scaled so it matches destination grain size. */
  readonly grainSizeSourcePx: number;
  /** Whether added grain should be monochrome. */
  readonly grainMonochrome: boolean;
  /** Measured intrinsic blur radii (dest px) and noise levels (0..1 sRGB), useful for tests and reports. */
  readonly measured: {
    readonly sourceBlurPx: number;
    readonly destinationBlurPx: number;
    readonly sourceNoise: number;
    readonly destinationNoise: number;
  };
}

export interface OpticsMatchInput {
  readonly destination: RgbPixels;
  /** Destination rect where the placed visible object sits, in `destination` pixel coordinates. */
  readonly placeRect: RectBox;
  /** Source photo sample (straight sRGB RGBA). */
  readonly source: RgbPixels;
  /** Source mask in `source` coordinates (0..255). */
  readonly sourceMask: Uint8Array;
  /** Mask bounding box in `source` sample coordinates. */
  readonly sourceMaskBounds: RectBox;
  /**
   * Layer placement scale: destination document pixels per 1 full-res layer source pixel (`layer.size.w / layer.sourceSize.w`).
   * Used to convert destination-space blur & grain cell sizes into layer source pixel parameters.
   */
  readonly layerScale: number;
}

const MAX_PATCH = 220;
const SIGMA_FINE = 0.85;
const SIGMA_COARSE = 2.1;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

function buildGaussianKernel1D(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i += 1) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i += 1) kernel[i]! /= sum;
  return kernel;
}

function blurPlane(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const kernel = buildGaussianKernel1D(sigma);
  const radius = (kernel.length - 1) >> 1;
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sx = clamp(x + k, 0, width - 1);
        acc += src[row + sx]! * kernel[k + radius]!;
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let acc = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const sy = clamp(y + k, 0, height - 1);
        acc += tmp[sy * width + x]! * kernel[k + radius]!;
      }
      out[row + x] = acc;
    }
  }
  return out;
}

interface PatchPlanes {
  readonly width: number;
  readonly height: number;
  readonly luma: Float32Array;
  readonly rMinusG: Float32Array;
  readonly bMinusG: Float32Array;
  readonly valid: Uint8Array;
}

/**
 * Extracts a 1:1 native-scale crop (`<= MAX_PATCH`) from `image` centered around `(centerX, centerY)`
 * with ZERO downsampling box-averaging, preserving pixel-scale grain and optical sharpness faithfully.
 */
function extractNativeCrop(image: RgbPixels, centerX: number, centerY: number, cropW: number, cropH: number): PatchPlanes {
  const { width: srcW, height: srcH, data } = image;
  const w = Math.max(16, Math.min(MAX_PATCH, srcW, Math.round(cropW)));
  const h = Math.max(16, Math.min(MAX_PATCH, srcH, Math.round(cropH)));
  const x0 = clamp(Math.round(centerX - w * 0.5), 0, Math.max(0, srcW - w));
  const y0 = clamp(Math.round(centerY - h * 0.5), 0, Math.max(0, srcH - h));

  const luma = new Float32Array(w * h);
  const rMinusG = new Float32Array(w * h);
  const bMinusG = new Float32Array(w * h);
  const valid = new Uint8Array(w * h);

  for (let y = 0; y < h; y += 1) {
    const srcRow = (y0 + y) * srcW + x0;
    const dstRow = y * w;
    for (let x = 0; x < w; x += 1) {
      const p = (srcRow + x) * 4;
      if (data[p + 3]! < 200) continue;
      const r = data[p]! / 255;
      const g = data[p + 1]! / 255;
      const b = data[p + 2]! / 255;
      const outIdx = dstRow + x;
      luma[outIdx] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      rMinusG[outIdx] = r - g;
      bMinusG[outIdx] = b - g;
      valid[outIdx] = 1;
    }
  }
  return { width: w, height: h, luma, rMinusG, bMinusG, valid };
}

/**
 * Extracts a 1:1 placed-density crop (`<= MAX_PATCH` in destination-sample pixels) from full-resolution `source`,
 * sampling at exact `srcStep = 1 / layerScale` source pixels per destination-sample pixel so optical blur
 * and grain match what the compositor renders at placement scale.
 */
function extractPlacedSourceCrop(
  source: RgbPixels,
  srcCenterX: number,
  srcCenterY: number,
  cropW: number,
  cropH: number,
  layerScale: number,
  mask?: Uint8Array | null,
): PatchPlanes {
  const { width: srcW, height: srcH, data } = source;
  const w = Math.max(16, Math.min(MAX_PATCH, Math.round(cropW)));
  const h = Math.max(16, Math.min(MAX_PATCH, Math.round(cropH)));
  const srcStep = 1 / Math.max(0.05, layerScale);
  const spanW = w * srcStep;
  const spanH = h * srcStep;
  const originX = clamp(srcCenterX - spanW * 0.5, 0, Math.max(0, srcW - spanW));
  const originY = clamp(srcCenterY - spanH * 0.5, 0, Math.max(0, srcH - spanH));

  const luma = new Float32Array(w * h);
  const rMinusG = new Float32Array(w * h);
  const bMinusG = new Float32Array(w * h);
  const valid = new Uint8Array(w * h);

  if (srcStep <= 1.05) {
    // Near 1:1 or upscaled: bilinear sample at exact placed pixel coordinates.
    for (let y = 0; y < h; y += 1) {
      const fy = clamp(originY + (y + 0.5) * srcStep - 0.5, 0, srcH - 1.0001);
      const y0 = Math.floor(fy);
      const y1 = Math.min(srcH - 1, y0 + 1);
      const wy = fy - y0;
      const r0 = y0 * srcW;
      const r1 = y1 * srcW;
      for (let x = 0; x < w; x += 1) {
        const fx = clamp(originX + (x + 0.5) * srcStep - 0.5, 0, srcW - 1.0001);
        const x0 = Math.floor(fx);
        const x1 = Math.min(srcW - 1, x0 + 1);
        const wx = fx - x0;
        const i00 = r0 + x0;
        const i10 = r0 + x1;
        const i01 = r1 + x0;
        const i11 = r1 + x1;
        if (mask && (mask[i00]! < 240 || mask[i10]! < 240 || mask[i01]! < 240 || mask[i11]! < 240)) continue;
        if (data[i00 * 4 + 3]! < 200 || data[i10 * 4 + 3]! < 200 || data[i01 * 4 + 3]! < 200 || data[i11 * 4 + 3]! < 200) continue;
        const w00 = (1 - wx) * (1 - wy);
        const w10 = wx * (1 - wy);
        const w01 = (1 - wx) * wy;
        const w11 = wx * wy;
        const r = (data[i00 * 4]! * w00 + data[i10 * 4]! * w10 + data[i01 * 4]! * w01 + data[i11 * 4]! * w11) / 255;
        const g = (data[i00 * 4 + 1]! * w00 + data[i10 * 4 + 1]! * w10 + data[i01 * 4 + 1]! * w01 + data[i11 * 4 + 1]! * w11) / 255;
        const b = (data[i00 * 4 + 2]! * w00 + data[i10 * 4 + 2]! * w10 + data[i01 * 4 + 2]! * w01 + data[i11 * 4 + 2]! * w11) / 255;
        const outIdx = y * w + x;
        luma[outIdx] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        rMinusG[outIdx] = r - g;
        bMinusG[outIdx] = b - g;
        valid[outIdx] = 1;
      }
    }
    return { width: w, height: h, luma, rMinusG, bMinusG, valid };
  }

  // Downscaled placement: exact fractional-coverage area filter over `srcStep × srcStep` so
  // integer rounding never widens the kernel and artificially blurs the source sample.
  for (let y = 0; y < h; y += 1) {
    const fy0 = originY + y * srcStep;
    const fy1 = originY + (y + 1) * srcStep;
    const sy0 = Math.max(0, Math.floor(fy0));
    const sy1 = Math.min(srcH, Math.ceil(fy1));
    for (let x = 0; x < w; x += 1) {
      const fx0 = originX + x * srcStep;
      const fx1 = originX + (x + 1) * srcStep;
      const sx0 = Math.max(0, Math.floor(fx0));
      const sx1 = Math.min(srcW, Math.ceil(fx1));
      let sr = 0, sg = 0, sb = 0, wSum = 0;
      let allInside = true;
      for (let sy = sy0; sy < sy1; sy += 1) {
        const wy = Math.min(sy + 1, fy1) - Math.max(sy, fy0);
        if (wy <= 0) continue;
        const row = sy * srcW;
        for (let sx = sx0; sx < sx1; sx += 1) {
          const wx = Math.min(sx + 1, fx1) - Math.max(sx, fx0);
          if (wx <= 0) continue;
          const idx = row + sx;
          if (mask && mask[idx]! < 240) { allInside = false; break; }
          const p = idx * 4;
          if (data[p + 3]! < 200) { allInside = false; break; }
          const weight = wx * wy;
          sr += data[p]! * weight;
          sg += data[p + 1]! * weight;
          sb += data[p + 2]! * weight;
          wSum += weight;
        }
        if (!allInside) break;
      }
      if (wSum > 0 && allInside) {
        const inv = 1 / (wSum * 255);
        const r = sr * inv;
        const g = sg * inv;
        const b = sb * inv;
        const outIdx = y * w + x;
        luma[outIdx] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        rMinusG[outIdx] = r - g;
        bMinusG[outIdx] = b - g;
        valid[outIdx] = 1;
      }
    }
  }
  return { width: w, height: h, luma, rMinusG, bMinusG, valid };
}

/** Finds the centroid of solid interior mask pixels inside `bounds` so crops land on the object body. */
function maskInteriorCenter(mask: Uint8Array, width: number, height: number, bounds: RectBox): { x: number; y: number } {
  const x0 = clamp(Math.floor(bounds.x), 0, width - 1);
  const y0 = clamp(Math.floor(bounds.y), 0, height - 1);
  const x1 = clamp(Math.ceil(bounds.x + bounds.w), x0 + 1, width);
  const y1 = clamp(Math.ceil(bounds.y + bounds.h), y0 + 1, height);
  const stride = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4096)));
  let sx = 0, sy = 0, count = 0;
  for (let y = y0; y < y1; y += stride) {
    const row = y * width;
    for (let x = x0; x < x1; x += stride) {
      if (mask[row + x]! >= 240) { sx += x; sy += y; count += 1; }
    }
  }
  if (count === 0) return { x: bounds.x + bounds.w * 0.5, y: bounds.y + bounds.h * 0.5 };
  return { x: sx / count, y: sy / count };
}

/** Finds a calm, unclipped window in `image` (for measuring source sensor/film grain without fur/weave texture). */
function findCalmUnclippedCenter(image: RgbPixels, excludeMask?: Uint8Array | null): { x: number; y: number } | null {
  const { width, height, data } = image;
  const cols = 4, rows = 4;
  const tileW = Math.floor(width / cols);
  const tileH = Math.floor(height / rows);
  if (tileW < 24 || tileH < 24) return null;
  let bestScore = Infinity;
  let best: { x: number; y: number } | null = null;
  for (let gy = 0; gy < rows; gy += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      const x0 = gx * tileW + 2;
      const y0 = gy * tileH + 2;
      const x1 = Math.min(width - 2, (gx + 1) * tileW - 2);
      const y1 = Math.min(height - 2, (gy + 1) * tileH - 2);
      const step = Math.max(2, Math.floor(Math.min(tileW, tileH) / 14));
      let grad = 0, validCount = 0, total = 0;
      for (let y = y0; y < y1; y += step) {
        const row = y * width;
        for (let x = x0; x < x1; x += step) {
          total += 1;
          const idx = row + x;
          if (excludeMask && excludeMask[idx]! >= 128) continue;
          const p = idx * 4;
          if (data[p + 3]! < 200) continue;
          const lum = (data[p]! + data[p + 1]! + data[p + 2]!) / 3;
          if (lum < 12 || lum > 244) continue;
          const pr = (idx + 1) * 4;
          const pd = (idx + width) * 4;
          const lumR = (data[pr]! + data[pr + 1]! + data[pr + 2]!) / 3;
          const lumD = (data[pd]! + data[pd + 1]! + data[pd + 2]!) / 3;
          grad += Math.abs(lum - lumR) + Math.abs(lum - lumD);
          validCount += 1;
        }
      }
      if (validCount < total * 0.45) continue;
      const meanGrad = grad / validCount;
      // Skip totally flat synthetic fills (< 0.15 gradient) so clipped/solid backgrounds don't mask real source noise.
      if (meanGrad < 0.15) continue;
      if (meanGrad < bestScore) {
        bestScore = meanGrad;
        best = { x: (x0 + x1) * 0.5, y: (y0 + y1) * 0.5 };
      }
    }
  }
  return best;
}

/** Finds the highest-edge neighborhood near `placeRect` in `image` (used if the standing spot itself is a blank wall). */
function findEdgeRichCenter(image: RgbPixels, placeRect: RectBox): { x: number; y: number } {
  const { width, height, data } = image;
  const cols = 5, rows = 4;
  const tileW = Math.floor(width / cols);
  const tileH = Math.floor(height / rows);
  const px = placeRect.x + placeRect.w * 0.5;
  const py = placeRect.y + placeRect.h * 0.5;
  if (tileW < 24 || tileH < 24) return { x: px, y: py };

  let bestScore = -1;
  let best = { x: px, y: py };
  for (let gy = 0; gy < rows; gy += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      const x0 = gx * tileW + 2;
      const y0 = gy * tileH + 2;
      const x1 = Math.min(width - 2, (gx + 1) * tileW - 2);
      const y1 = Math.min(height - 2, (gy + 1) * tileH - 2);
      const step = Math.max(2, Math.floor(Math.min(tileW, tileH) / 14));
      let edgeSum = 0, count = 0;
      for (let y = y0; y < y1; y += step) {
        const row = y * width;
        for (let x = x0; x < x1; x += step) {
          const idx = row + x;
          const p = idx * 4;
          if (data[p + 3]! < 200) continue;
          const pr = (idx + 2) * 4;
          const pd = (idx + width * 2) * 4;
          edgeSum += Math.abs(data[p]! - data[pr]!) + Math.abs(data[p]! - data[pd]!);
          count += 1;
        }
      }
      if (count < 16) continue;
      const cx = (x0 + x1) * 0.5;
      const cy = (y0 + y1) * 0.5;
      const distNorm = Math.hypot((cx - px) / width, (cy - py) / height);
      const score = (edgeSum / count) / (1 + distNorm * 0.8);
      if (score > bestScore) {
        bestScore = score;
        best = { x: cx, y: cy };
      }
    }
  }
  return best;
}

/** Erodes `valid` by `margin` pixels so cutout edges never contaminate interior sharpness or grain measurements. */
function erodeValid(valid: Uint8Array, width: number, height: number, margin: number): Uint8Array {
  let current = valid;
  for (let pass = 0; pass < margin; pass += 1) {
    const next = new Uint8Array(current.length);
    for (let y = 1; y < height - 1; y += 1) {
      const row = y * width;
      for (let x = 1; x < width - 1; x += 1) {
        const i = row + x;
        if (current[i] && current[i - 1] && current[i + 1] && current[i - width] && current[i + width]) {
          next[i] = 1;
        }
      }
    }
    current = next;
  }
  return current;
}

/**
 * Robust Immerkaer 3x3 high-pass noise estimator on smooth blocks so texture doesn't inflate grain.
 * Returns noise standard deviation in 0..1 sRGB units.
 */
function estimatePlaneNoise(plane: Float32Array, valid: Uint8Array, width: number, height: number): number {
  const blockSize = 8;
  const blockResponses: { grad: number; vals: number[] }[] = [];

  for (let by = 1; by < height - 1; by += blockSize) {
    const yEnd = Math.min(height - 1, by + blockSize);
    for (let bx = 1; bx < width - 1; bx += blockSize) {
      const xEnd = Math.min(width - 1, bx + blockSize);
      const vals: number[] = [];
      let gradSum = 0;
      for (let y = by; y < yEnd; y += 1) {
        const row = y * width;
        for (let x = bx; x < xEnd; x += 1) {
          const i = row + x;
          if (!valid[i] || !valid[i - 1] || !valid[i + 1] || !valid[i - width] || !valid[i + width]) continue;
          // Immerkaer 3x3 noise kernel: [1 -2 1; -2 4 -2; 1 -2 1], L2 norm = 6.
          const resp =
            plane[i - width - 1]! - 2 * plane[i - width]! + plane[i - width + 1]!
            - 2 * plane[i - 1]! + 4 * plane[i]! - 2 * plane[i + 1]!
            + plane[i + width - 1]! - 2 * plane[i + width]! + plane[i + width + 1]!;
          vals.push(Math.abs(resp) / 6);
          const gx = plane[i + 1]! - plane[i - 1]!;
          const gy = plane[i + width]! - plane[i - width]!;
          gradSum += Math.hypot(gx, gy);
        }
      }
      if (vals.length >= 16) {
        blockResponses.push({ grad: gradSum / vals.length, vals });
      }
    }
  }
  if (blockResponses.length === 0) return 0;
  // Take the smoothest 45% of blocks to measure genuine sensor/film grain without high-frequency texture.
  blockResponses.sort((a, b) => a.grad - b.grad);
  const keepCount = Math.max(1, Math.ceil(blockResponses.length * 0.45));
  const samples: number[] = [];
  for (let i = 0; i < keepCount; i += 1) {
    const vals = blockResponses[i]!.vals;
    for (let j = 0; j < vals.length; j += 1) samples.push(vals[j]!);
  }
  if (samples.length === 0) return 0;
  samples.sort((a, b) => a - b);
  const median = samples[samples.length >> 1]!;
  // For Gaussian noise, median(|N(0, sigma)|) = 0.6745 * sigma => sigma = 1.4826 * median.
  return 1.4826 * median;
}

/** Downsamples a plane by 2x to detect coarser film grain (>1 px grain clumps). */
function downsample2x(plane: Float32Array, valid: Uint8Array, width: number, height: number) {
  const w = width >> 1;
  const h = height >> 1;
  const out = new Float32Array(w * h);
  const outValid = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = y * 2;
    for (let x = 0; x < w; x += 1) {
      const sx = x * 2;
      const i00 = sy * width + sx;
      const i01 = i00 + 1;
      const i10 = i00 + width;
      const i11 = i10 + 1;
      if (valid[i00] && valid[i01] && valid[i10] && valid[i11]) {
        out[y * w + x] = 0.25 * (plane[i00]! + plane[i01]! + plane[i10]! + plane[i11]!);
        outValid[y * w + x] = 1;
      }
    }
  }
  return { width: w, height: h, plane: out, valid: outValid };
}

/**
 * Estimates intrinsic optical blur radius `sigma` (in patch pixels) via multi-scale Gaussian gradient ratio.
 * On a true step edge of intrinsic blur `sigma_e`, the peak gradient ratio at scales `s1 < s2` satisfies:
 *   R = |grad(I * G_s1)| / |grad(I * G_s2)| = sqrt((sigma_e^2 + s2^2) / (sigma_e^2 + s1^2)).
 * Evaluating only at strong edges well above the measured noise floor keeps grain from inflating sharpness.
 */
function estimateIntrinsicBlurWithCount(
  luma: Float32Array,
  valid: Uint8Array,
  width: number,
  height: number,
  noise: number,
  minCoarseGrad: number,
): { readonly blur: number; readonly edges: number } {
  const g1 = blurPlane(luma, width, height, SIGMA_FINE);
  const g2 = blurPlane(luma, width, height, SIGMA_COARSE);

  // Subtract expected noise-gradient energy at each Gaussian scale so heavy film grain
  // does not make a soft vintage print look artificially sharp.
  const noiseVar1 = (noise * noise) * (0.3 / (SIGMA_FINE * SIGMA_FINE));
  const noiseVar2 = (noise * noise) * (0.3 / (SIGMA_COARSE * SIGMA_COARSE));

  const ratios: number[] = [];
  for (let y = 3; y < height - 3; y += 1) {
    const row = y * width;
    for (let x = 3; x < width - 3; x += 1) {
      const i = row + x;
      if (!valid[i]) continue;
      const gx2 = 0.5 * (g2[i + 1]! - g2[i - 1]!);
      const gy2 = 0.5 * (g2[i + width]! - g2[i - width]!);
      const mag2Sq = gx2 * gx2 + gy2 * gy2;
      const mag2 = Math.sqrt(mag2Sq);
      if (mag2 < minCoarseGrad) continue;

      const gx1 = 0.5 * (g1[i + 1]! - g1[i - 1]!);
      const gy1 = 0.5 * (g1[i + width]! - g1[i - width]!);
      const mag1Sq = gx1 * gx1 + gy1 * gy1;
      const clean1 = Math.sqrt(Math.max(0, mag1Sq - noiseVar1));
      const clean2 = Math.sqrt(Math.max(1e-10, mag2Sq - noiseVar2));
      const ratio = clean1 / clean2;
      if (ratio > 1.02 && ratio < 2.8) ratios.push(ratio);
    }
  }
  if (ratios.length < 12) return { blur: 0.7, edges: ratios.length };
  ratios.sort((a, b) => a - b);
  // Use the 65th percentile (clean sharp edges without picking random grain-boosted outliers).
  const r = ratios[clamp(Math.floor(ratios.length * 0.65), 0, ratios.length - 1)]!;
  const maxTheoretical = SIGMA_COARSE / SIGMA_FINE;
  if (r >= maxTheoretical * 0.98) return { blur: 0, edges: ratios.length };
  const r2 = r * r;
  const num = SIGMA_COARSE * SIGMA_COARSE - r2 * SIGMA_FINE * SIGMA_FINE;
  const den = Math.max(0.04, r2 - 1);
  return { blur: num > 0 ? clamp(Math.sqrt(num / den), 0, 5.0) : 0, edges: ratios.length };
}

/**
 * Measures sharpness and film grain of the placed object (sampled from full-resolution `source` at its exact
 * placed destination pixel density) against native 1:1 crops of the destination photo where it stands.
 * - Softens slightly only when the source object is noticeably sharper than the destination (never sharpens).
 * - Adds matching film grain only when the destination has noticeably more grain than the placed object.
 */
export function matchPlacedPhotoOptics(input: OpticsMatchInput): OpticsMatchResult {
  const { destination, placeRect, source, sourceMask, sourceMaskBounds, layerScale } = input;
  const safeScale = Math.max(0.05, layerScale);

  // Sample BOTH patches at exact 1:1 `destination` pixel density (<= MAX_PATCH crop, zero extra box-averaging),
  // so high-frequency grain and edge sharpness stay directly comparable even on soft/grainy vintage prints.
  const placedW = Math.max(24, Math.min(MAX_PATCH, Math.round(sourceMaskBounds.w * safeScale)));
  const placedH = Math.max(24, Math.min(MAX_PATCH, Math.round(sourceMaskBounds.h * safeScale)));
  const srcCenter = maskInteriorCenter(sourceMask, source.width, source.height, sourceMaskBounds);
  const srcPatch = extractPlacedSourceCrop(
    source,
    srcCenter.x,
    srcCenter.y,
    placedW,
    placedH,
    safeScale,
    sourceMask,
  );

  const dstCenterX = placeRect.x + placeRect.w * 0.5;
  const dstCenterY = placeRect.y + placeRect.h * 0.5;
  const dstPatch = extractNativeCrop(
    destination,
    dstCenterX,
    dstCenterY,
    Math.min(MAX_PATCH, destination.width),
    Math.min(MAX_PATCH, destination.height),
  );

  // Erode source valid mask by 3 px so the cutout border doesn't look like an artificial sharp edge.
  const srcInnerValid = erodeValid(srcPatch.valid, srcPatch.width, srcPatch.height, 3);

  const srcInteriorNoise = estimatePlaneNoise(srcPatch.luma, srcInnerValid, srcPatch.width, srcPatch.height);
  // Textured subjects (fur, wicker, knitwear) inflate interior high-pass response even in crisp digital photos;
  // check the calmest unclipped patch of the source photo at the same placed density to separate sensor grain from fur.
  let sourceNoise = srcInteriorNoise;
  const calmSrc = findCalmUnclippedCenter(source, sourceMask);
  if (calmSrc) {
    const calmPatch = extractPlacedSourceCrop(
      source,
      calmSrc.x,
      calmSrc.y,
      Math.min(MAX_PATCH, Math.round(source.width * safeScale)),
      Math.min(MAX_PATCH, Math.round(source.height * safeScale)),
      safeScale,
    );
    const calmNoise = estimatePlaneNoise(calmPatch.luma, calmPatch.valid, calmPatch.width, calmPatch.height);
    if (calmNoise > 0 && calmNoise < sourceNoise) {
      sourceNoise = calmNoise;
    }
  }

  const dstNoise1 = estimatePlaneNoise(dstPatch.luma, dstPatch.valid, dstPatch.width, dstPatch.height);

  // Check 2x downsampled noise to detect coarse film grain (which stays strong after 2x averaging, whereas white 1px noise drops by 2x).
  const dstHalf = downsample2x(dstPatch.luma, dstPatch.valid, dstPatch.width, dstPatch.height);
  const dstNoise2 = dstHalf.width >= 16 && dstHalf.height >= 16
    ? estimatePlaneNoise(dstHalf.plane, dstHalf.valid, dstHalf.width, dstHalf.height)
    : 0;
  // Also measure destination chroma noise to decide monochrome vs color film grain.
  const dstChromaNoise = Math.max(
    estimatePlaneNoise(dstPatch.rMinusG, dstPatch.valid, dstPatch.width, dstPatch.height),
    estimatePlaneNoise(dstPatch.bMinusG, dstPatch.valid, dstPatch.width, dstPatch.height),
  );

  const sharedMinGrad = Math.max(0.035, Math.max(sourceNoise, dstNoise1) * 4.5);
  const srcBlurEst = estimateIntrinsicBlurWithCount(srcPatch.luma, srcInnerValid, srcPatch.width, srcPatch.height, sourceNoise, sharedMinGrad);
  let dstBlurEst = estimateIntrinsicBlurWithCount(dstPatch.luma, dstPatch.valid, dstPatch.width, dstPatch.height, dstNoise1, sharedMinGrad);
  // If the standing spot sits on a plain wall or open sand with very few edges, measure destination optical
  // sharpness from the nearest edge-rich 1:1 native crop in the destination photo.
  if (dstBlurEst.edges < 24) {
    const rich = findEdgeRichCenter(destination, placeRect);
    const richPatch = extractNativeCrop(
      destination,
      rich.x,
      rich.y,
      Math.min(MAX_PATCH, destination.width),
      Math.min(MAX_PATCH, destination.height),
    );
    const richNoise = estimatePlaneNoise(richPatch.luma, richPatch.valid, richPatch.width, richPatch.height);
    const richBlur = estimateIntrinsicBlurWithCount(
      richPatch.luma,
      richPatch.valid,
      richPatch.width,
      richPatch.height,
      richNoise,
      Math.max(0.035, Math.max(sourceNoise, richNoise) * 4.5),
    );
    if (richBlur.edges > dstBlurEst.edges) {
      dstBlurEst = richBlur;
    }
  }

  const sourceBlurPx = srcBlurEst.blur;
  const destinationBlurPx = dstBlurEst.blur;

  // Soften ONLY when destination is meaningfully softer than the placed source; never sharpen.
  let blurDestPx = 0;
  if (destinationBlurPx > sourceBlurPx + 0.16) {
    const rawAdd = Math.sqrt(Math.max(0, destinationBlurPx * destinationBlurPx - sourceBlurPx * sourceBlurPx));
    // Damp gently (0.75) and cap at 2.8 dest px so we never over-blur into mush.
    blurDestPx = rawAdd >= 0.2 ? clamp(rawAdd * 0.75, 0, 2.8) : 0;
  }
  const blurSourcePx = blurDestPx > 0 ? clamp(Number((blurDestPx / safeScale).toFixed(2)), 0.2, 18) : 0;

  const destinationNoise = Math.max(dstNoise1, dstNoise2 * 1.45);

  let grainIntensity = 0;
  let grainSizeDestPx = 1.1;
  if (destinationNoise > sourceNoise + 0.0038) {
    const addNoise = Math.sqrt(Math.max(0, destinationNoise * destinationNoise - sourceNoise * sourceNoise));
    // Calibrated to `filmGrainFragmentShader`: std ≈ 0.245 * uIntensity -> uIntensity ≈ 4.0 * addNoise.
    // Damped slightly (0.85) so added grain blends smoothly without looking synthetic.
    grainIntensity = addNoise >= 0.0038 ? clamp(Number((addNoise * 3.4).toFixed(3)), 0, 0.42) : 0;
    // Coarse film grain keeps a higher noise2/noise1 ratio (> 0.55); fine sensor noise drops near 0.45.
    const coarseRatio = dstNoise1 > 1e-4 ? dstNoise2 / dstNoise1 : 0.5;
    grainSizeDestPx = clamp(0.95 + Math.max(0, coarseRatio - 0.45) * 2.2, 0.9, 2.2);
  }
  const grainSizeSourcePx = clamp(Number((grainSizeDestPx / safeScale).toFixed(2)), 0.5, 5.0);
  const grainMonochrome = dstChromaNoise < dstNoise1 * 0.95;

  return {
    blurDestPx,
    blurSourcePx,
    grainIntensity,
    grainSizeSourcePx,
    grainMonochrome,
    measured: {
      sourceBlurPx,
      destinationBlurPx,
      sourceNoise,
      destinationNoise,
    },
  };
}
