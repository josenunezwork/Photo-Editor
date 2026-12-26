import { clamp01 } from '@/lib/mathUtils';
import type { LookSampleProfile, LookSampleRaster, ToneZoneCast } from './lookSampleTypes';

const ANALYSIS_MAX_DIM = 256;
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const s = i / 255;
  SRGB_TO_LINEAR[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function fLab(t: number): number {
  return t > 0.008856451679035631 ? Math.cbrt(t) : 7.787037037037037 * t + 16 / 116;
}

/** Fast deterministic sRGB [0..1] -> CIE Lab (D65) for neutral-core chroma & cast measurement. */
function srgbToLab(r: number, g: number, b: number): [number, number, number] {
  const rl = r <= 0.04045 ? r / 12.92 : ((r + 0.055) / 1.055) ** 2.4;
  const gl = g <= 0.04045 ? g / 12.92 : ((g + 0.055) / 1.055) ** 2.4;
  const bl = b <= 0.04045 ? b / 12.92 : ((b + 0.055) / 1.055) ** 2.4;
  const x = (0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047;
  const y = 0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl;
  const z = (0.0193339 * rl + 0.1191920 * gl + 0.9503041 * bl) / 1.08883;
  const fx = fLab(x);
  const fy = fLab(y);
  const fz = fLab(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Matches `rgb2hsl` in `src/engine/shaders/ops/color.ts`. */
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  const d = max - min;
  if (d <= 1e-6) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hashFnv1a32(data: Uint8Array | Uint8ClampedArray, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < data.length; i += 1) {
    hash ^= data[i]!;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

/** Deterministic box-sampled grid capped at `maxDim` on the longer edge. */
export function downsampleRasterDeterministic(source: LookSampleRaster, maxDim = ANALYSIS_MAX_DIM): LookSampleRaster {
  const { width, height, data } = source;
  const longer = Math.max(width, height);
  if (longer <= maxDim) {
    return { width, height, data: data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  }
  const scale = maxDim / longer;
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    const y0 = Math.floor((y * height) / outH);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / outH));
    for (let x = 0; x < outW; x += 1) {
      const x0 = Math.floor((x * width) / outW);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / outW));
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        const row = sy * width;
        for (let sx = x0; sx < x1; sx += 1) {
          const o = (row + sx) * 4;
          sr += data[o]!;
          sg += data[o + 1]!;
          sb += data[o + 2]!;
          sa += data[o + 3]!;
          count += 1;
        }
      }
      const dst = (y * outW + x) * 4;
      out[dst] = Math.round(sr / count);
      out[dst + 1] = Math.round(sg / count);
      out[dst + 2] = Math.round(sb / count);
      out[dst + 3] = Math.round(sa / count);
    }
  }
  return { width: outW, height: outH, data: out };
}

function quantileFromHistogram(hist: Uint32Array, total: number, q: number): number {
  if (total <= 0) return q;
  const target = q * total;
  let acc = 0;
  for (let bin = 0; bin < hist.length; bin += 1) {
    const c = hist[bin]!;
    if (acc + c >= target && c > 0) {
      const frac = (target - acc) / c;
      return clamp01((bin + frac) / (hist.length - 1));
    }
    acc += c;
  }
  return 1;
}

function quantileSorted(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const pos = clamp01(q) * (values.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(values.length - 1, lo + 1);
  return values[lo]! + (values[hi]! - values[lo]!) * (pos - lo);
}

/** Deterministic weighted median over pairs (value, weight). */
function weightedMedian(values: readonly number[], weights: readonly number[]): number {
  const n = values.length;
  if (n === 0) return 0;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => values[a]! - values[b]! || a - b);
  let total = 0;
  for (let i = 0; i < n; i += 1) total += weights[i]!;
  if (total <= 1e-12) return 0;
  const half = total * 0.5;
  let acc = 0;
  for (let k = 0; k < n; k += 1) {
    const idx = order[k]!;
    acc += weights[idx]!;
    if (acc >= half) return values[idx]!;
  }
  return values[order[n - 1]!]!;
}

interface ZoneAccumulator {
  dr: number[];
  dg: number[];
  db: number[];
  a: number[];
  b: number[];
  chroma: number[];
  toneWeight: number[];
  nearGrayCount: number;
  totalCount: number;
}

function emptyZone(): ZoneAccumulator {
  return { dr: [], dg: [], db: [], a: [], b: [], chroma: [], toneWeight: [], nearGrayCount: 0, totalCount: 0 };
}

function finalizeZoneCast(zone: ZoneAccumulator, hueConcentration: number): ToneZoneCast {
  const n = zone.totalCount;
  if (n < 16) return { dr: 0, dg: 0, db: 0, a: 0, b: 0, confidence: 0, nearGrayFraction: 0 };

  const sortedChroma = zone.chroma.slice().sort((x, y) => x - y);
  const cP10 = quantileSorted(sortedChroma, 0.1);
  const cP90 = quantileSorted(sortedChroma, 0.9);
  const nearGrayFraction = zone.nearGrayCount / n;

  // Distinguish a genuine single-hue monochrome wash (sepia, cyanotype, toned B&W) from a
  // normal scene dominated by one object color family (dense green forest, warm beach sand,
  // tungsten indoor room): in a true monochrome wash, ALL pixels in the zone collapse tightly
  // around a single (a*, b*) point with very narrow chromatic spread.
  let isUniformWash = false;
  if (hueConcentration > 0.92) {
    const aMedAll = quantileSorted(zone.a.slice().sort((x, y) => x - y), 0.5);
    const bMedAll = quantileSorted(zone.b.slice().sort((x, y) => x - y), 0.5);
    const abDists = new Array<number>(n);
    for (let i = 0; i < n; i += 1) {
      abDists[i] = Math.hypot(zone.a[i]! - aMedAll, zone.b[i]! - bMedAll);
    }
    abDists.sort((x, y) => x - y);
    const allAbSpread = quantileSorted(abDists, 0.5);
    isUniformWash = allAbSpread < 5.0 && (cP90 - cP10) < 12;
  }

  // 4th-order Butterworth low-pass on chroma: strongly favors low-chroma neutral pixels while
  // letting intentional tinted grades (where the neutral axis itself moved to cP10) come through.
  const knee = isUniformWash ? Math.max(16, Math.min(40, cP10 * 1.2)) : Math.max(7.5, Math.min(15, cP10 * 1.15));
  const hardCut = isUniformWash ? Math.max(46, cP10 + 16) : Math.max(17, Math.min(24, cP10 + 9));

  const weights = new Array<number>(n);
  let sumWeight = 0;
  let usedCount = 0;
  let lowChromaCount = 0;
  for (let i = 0; i < n; i += 1) {
    const c = zone.chroma[i]!;
    if (c <= 15) lowChromaCount += 1;
    if (c > hardCut) {
      weights[i] = 0;
      continue;
    }
    const ratio = c / knee;
    const wChroma = 1 / (1 + ratio * ratio * ratio * ratio);
    const w = zone.toneWeight[i]! * wChroma;
    weights[i] = w;
    sumWeight += w;
    if (w > 0.05) usedCount += 1;
  }

  if (sumWeight <= 1e-6 || usedCount < 8) {
    return { dr: 0, dg: 0, db: 0, a: 0, b: 0, confidence: 0, nearGrayFraction };
  }

  const rawDr = weightedMedian(zone.dr, weights);
  const rawDg = weightedMedian(zone.dg, weights);
  const rawDb = weightedMedian(zone.db, weights);
  // Enforce exact zero-sum offset so color balance stays luminosity-neutral.
  const avg = (rawDr + rawDg + rawDb) / 3;
  const dr = rawDr - avg;
  const dg = rawDg - avg;
  const db = rawDb - avg;
  const a = weightedMedian(zone.a, weights);
  const b = weightedMedian(zone.b, weights);

  // Measure tightness of the weighted neutral core around (a, b).
  let spreadSum = 0;
  for (let i = 0; i < n; i += 1) {
    const w = weights[i]!;
    if (w <= 0) continue;
    const da = zone.a[i]! - a;
    const dbv = zone.b[i]! - b;
    spreadSum += w * Math.hypot(da, dbv);
  }
  const coreSpread = spreadSum / sumWeight;

  // High confidence requires genuine neutral support: either real near-gray pixels (C* <= 8),
  // an intentional monochrome wash, or a tight shifted neutral cluster (e.g. a strong vintage/warm
  // grade that moved true grays to C* ~ 9..14 without landing in green-olive foliage territory).
  const coverageFactor = clamp01(usedCount / 160);
  const tightnessFactor = clamp01(1 - Math.max(0, coreSpread - 6) / 14);
  const objectPenalty = !isUniformWash && cP10 > 14 ? clamp01(1 - (cP10 - 14) / 8) : 1;
  const lowChromaFraction = lowChromaCount / n;
  const isFoliageSector = a < -3 && b > 3;
  const nearGraySupport = clamp01(nearGrayFraction / 0.045);
  const shiftedNeutralSupport = !isFoliageSector && cP10 <= 14 && coreSpread < 5.5
    ? clamp01(lowChromaFraction / 0.14) * clamp01(1 - Math.max(0, cP10 - 8) / 7) * 0.85
    : 0;
  const neutralSupport = isUniformWash ? 1 : Math.max(nearGraySupport, shiftedNeutralSupport);
  const confidence = coverageFactor * tightnessFactor * objectPenalty * neutralSupport;

  return { dr, dg, db, a, b, confidence, nearGrayFraction };
}

/**
 * Quadrant-local radial corner darkening in linear light.
 * Comparing each corner to its own quadrant's inner neighbor rejects natural sky/ground gradients
 * while accurately capturing radially symmetric vignettes.
 */
function measureVignette(grid: LookSampleRaster): { amount: number; quadrants: number } {
  const { width, height, data } = grid;
  if (width < 24 || height < 24) return { amount: 0, quadrants: 0 };

  const innerSum = new Float64Array(4);
  const innerCount = new Uint32Array(4);
  const outerSum = new Float64Array(4);
  const outerCount = new Uint32Array(4);
  const innerLumas: [number[], number[], number[], number[]] = [[], [], [], []];
  const outerLumas: [number[], number[], number[], number[]] = [[], [], [], []];

  const aspect = width / Math.max(1, height);
  // Match `vignetteFragmentShader` at default roundness = 0.5: uv.x scaled by mix(aspect, 1, 0.5).
  const xScale = aspect * 0.5 + 0.5;
  const invW = 1 / width;
  const invH = 1 / height;

  for (let y = 0; y < height; y += 1) {
    const ny = (y + 0.5) * invH - 0.5;
    const qy = ny < 0 ? 0 : 2;
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      if (data[o + 3]! < 128) continue;
      const nx = (x + 0.5) * invW - 0.5;
      const q = qy + (nx < 0 ? 0 : 1);
      // Normalized radial distance in elliptical image coords so all 4 corners reach d = 1.0.
      const dCorner = Math.hypot(nx * 2, ny * 2) / Math.SQRT2;
      const dShader = Math.hypot(nx * xScale, ny) * Math.SQRT2;
      const lum = 0.2126 * SRGB_TO_LINEAR[data[o]!]! + 0.7152 * SRGB_TO_LINEAR[data[o + 1]!]! + 0.0722 * SRGB_TO_LINEAR[data[o + 2]!]!;
      if (dCorner >= 0.22 && dCorner <= 0.52) {
        innerSum[q]! += lum;
        innerCount[q]! += 1;
        innerLumas[q]!.push(lum);
      } else if (dCorner >= 0.76 && dShader >= 0.78) {
        outerSum[q]! += lum;
        outerCount[q]! += 1;
        outerLumas[q]!.push(lum);
      }
    }
  }

  const ratios: number[] = [];
  let darkenedQuadrants = 0;
  for (let q = 0; q < 4; q += 1) {
    if (innerCount[q]! < 16 || outerCount[q]! < 16) continue;
    const inSorted = innerLumas[q]!.sort((a, b) => a - b);
    const outSorted = outerLumas[q]!.sort((a, b) => a - b);
    const inMed = quantileSorted(inSorted, 0.5);
    const outMed = quantileSorted(outSorted, 0.5);
    // Avoid near-black quadrants where division is noisy, and near-clipped white corners.
    if (inMed < 0.025 || inMed > 0.92) continue;
    const ratio = outMed / inMed;
    ratios.push(ratio);
    if (ratio < 0.93) darkenedQuadrants += 1;
  }

  if (ratios.length < 3 || darkenedQuadrants < 3) {
    return { amount: 0, quadrants: darkenedQuadrants };
  }

  ratios.sort((a, b) => a - b);
  // Use the 2nd-brightest corner (conservative against 1 dark foreground object in a corner).
  const conservativeRatio = ratios[ratios.length - 2]!;
  if (conservativeRatio >= 0.93) {
    return { amount: 0, quadrants: darkenedQuadrants };
  }
  // At outer corner band (d ≈ 0.87), smoothstep(0.5, 1.0, 0.87) ≈ 0.84.
  const rawAmount = -(1 - conservativeRatio) / 0.84;
  return {
    amount: Math.max(-0.72, Math.min(0, rawAmount)),
    quadrants: darkenedQuadrants,
  };
}

interface GrainMeasurement {
  readonly intensity: number;
  readonly size: number;
  readonly monochrome: boolean;
}

/**
 * Flat-patch noise estimator matching `filmGrainFragmentShader` (`o = p + (grain - 0.5) * w`,
 * where `std(grain - 0.5) = 1 / sqrt(12)` and `w = intensity * (1 - abs(2*luma - 1) * 0.5)`).
 */
function measureGrainFromRasters(rasters: readonly LookSampleRaster[]): GrainMeasurement {
  const blockSamples: { sigmaLuma: number; sigmaChroma: number; lumaWeight: number; rho1: number }[] = [];

  for (const raster of rasters) {
    const { width, height, data } = raster;
    if (width < 12 || height < 12) continue;

    // Build luma and R-G chroma arrays in sRGB [0..1] for the patch.
    const n = width * height;
    const yBuf = new Float32Array(n);
    const cBuf = new Float32Array(n);
    const alphaOk = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const o = i * 4;
      alphaOk[i] = data[o + 3]! >= 240 ? 1 : 0;
      const r = data[o]! / 255;
      const g = data[o + 1]! / 255;
      const b = data[o + 2]! / 255;
      yBuf[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      cBuf[i] = (r - g) * 0.70710678;
    }

    // Walk non-overlapping 8x8 blocks with a 2-pixel border for 5x5 local detrending.
    for (let by = 2; by + 8 <= height - 2; by += 8) {
      for (let bx = 2; bx + 8 <= width - 2; bx += 8) {
        let sumY = 0;
        let sumLeft = 0;
        let sumRight = 0;
        let sumTop = 0;
        let sumBottom = 0;
        let valid = true;

        for (let dy = 0; dy < 8 && valid; dy += 1) {
          const row = (by + dy) * width + bx;
          for (let dx = 0; dx < 8; dx += 1) {
            const idx = row + dx;
            if (!alphaOk[idx]) {
              valid = false;
              break;
            }
            const yv = yBuf[idx]!;
            sumY += yv;
            if (dx < 4) sumLeft += yv; else sumRight += yv;
            if (dy < 4) sumTop += yv; else sumBottom += yv;
          }
        }
        if (!valid) continue;

        const meanY = sumY / 64;
        if (meanY < 0.12 || meanY > 0.88) continue;
        // Skip blocks straddling an edge or steep shading ramp.
        const gradMag = Math.abs(sumLeft - sumRight) / 32 + Math.abs(sumTop - sumBottom) / 32;
        if (gradMag > 0.085) continue;

        // Compute 3x3 high-pass (Immerkaer normalized Laplacian) AND 5x5-detrended residual
        // so both fine (size=1) and coarser (size=1.5..2.5) grain register cleanly.
        let lapSq = 0;
        let detrendSq = 0;
        let chromaLapSq = 0;
        let cov1 = 0;
        let var1 = 0;
        const detrend = new Float32Array(64);
        let maxAbsLap = 0;

        for (let dy = 0; dy < 8; dy += 1) {
          const y = by + dy;
          for (let dx = 0; dx < 8; dx += 1) {
            const x = bx + dx;
            const c = y * width + x;
            const lap = (
              yBuf[c - width - 1]! - 2 * yBuf[c - width]! + yBuf[c - width + 1]!
              - 2 * yBuf[c - 1]! + 4 * yBuf[c]! - 2 * yBuf[c + 1]!
              + yBuf[c + width - 1]! - 2 * yBuf[c + width]! + yBuf[c + width + 1]!
            ) / 6;
            const cLap = (
              cBuf[c - width - 1]! - 2 * cBuf[c - width]! + cBuf[c - width + 1]!
              - 2 * cBuf[c - 1]! + 4 * cBuf[c]! - 2 * cBuf[c + 1]!
              + cBuf[c + width - 1]! - 2 * cBuf[c + width]! + cBuf[c + width + 1]!
            ) / 6;
            lapSq += lap * lap;
            chromaLapSq += cLap * cLap;
            if (Math.abs(lap) > maxAbsLap) maxAbsLap = Math.abs(lap);

            // 5x5 local mean for capturing coarser grain blocks (size > 1).
            let m5 = 0;
            for (let ky = -2; ky <= 2; ky += 1) {
              const kr = (y + ky) * width + x;
              m5 += yBuf[kr - 2]! + yBuf[kr - 1]! + yBuf[kr]! + yBuf[kr + 1]! + yBuf[kr + 2]!;
            }
            const res = yBuf[c]! - m5 / 25;
            detrend[dy * 8 + dx] = res;
            detrendSq += res * res;
          }
        }

        // Reject sharp isolated micro-edges inside the block.
        const sigmaLap = Math.sqrt(lapSq / 64);
        if (sigmaLap > 0 && maxAbsLap > sigmaLap * 5.2) continue;

        for (let dy = 0; dy < 8; dy += 1) {
          for (let dx = 0; dx < 7; dx += 1) {
            const a = detrend[dy * 8 + dx]!;
            const b = detrend[dy * 8 + dx + 1]!;
            cov1 += a * b;
            var1 += a * a;
          }
        }
        for (let dy = 0; dy < 7; dy += 1) {
          for (let dx = 0; dx < 8; dx += 1) {
            const a = detrend[dy * 8 + dx]!;
            const b = detrend[(dy + 1) * 8 + dx]!;
            cov1 += a * b;
            var1 += a * a;
          }
        }

        const rho1 = var1 > 1e-9 ? Math.max(-0.5, Math.min(0.85, cov1 / var1)) : 0;
        // For i.i.d. noise, 5x5 detrend variance is (24/25) * sigma^2.
        const sigmaDetrend = Math.sqrt(detrendSq / (64 * (24 / 25)));
        const sigmaLuma = Math.max(sigmaLap, sigmaDetrend);
        const sigmaChroma = Math.sqrt(chromaLapSq / 64);
        const lumaWeight = 1 - Math.abs(meanY * 2 - 1) * 0.5;
        blockSamples.push({ sigmaLuma, sigmaChroma, lumaWeight, rho1 });
      }
    }
  }

  if (blockSamples.length < 6) {
    return { intensity: 0, size: 1, monochrome: true };
  }

  // Sort by noise std; the lowest 15%..35% represent truly flat surfaces (sky, walls, smooth bokeh),
  // cleanly separating uniform film grain from high-frequency scene textures (foliage, fabric, hair).
  blockSamples.sort((a, b) => a.sigmaLuma - b.sigmaLuma);
  const lo = Math.floor(blockSamples.length * 0.12);
  const hi = Math.max(lo + 3, Math.floor(blockSamples.length * 0.32));
  const slice = blockSamples.slice(lo, Math.min(blockSamples.length, hi));

  const sigmas = slice.map((s) => s.sigmaLuma / Math.max(0.45, s.lumaWeight)).sort((a, b) => a - b);
  const chromaRatios = slice.map((s) => s.sigmaChroma / Math.max(1e-4, s.sigmaLuma)).sort((a, b) => a - b);
  const rhos = slice.map((s) => s.rho1).sort((a, b) => a - b);

  const flatSigma = quantileSorted(sigmas, 0.5);
  // Natural clean camera/JPEG sensor noise floor (~4/255 sRGB) so ordinary digital photos do not spawn fake grain.
  const NOISE_FLOOR = 0.0165;
  const excessSigma = Math.max(0, flatSigma - NOISE_FLOOR);
  // Uniform[-0.5, 0.5] has std = 1 / sqrt(12).
  const intensity = Math.min(0.6, excessSigma * Math.sqrt(12));
  if (intensity < 0.04) {
    return { intensity: 0, size: 1, monochrome: true };
  }

  const medChromaRatio = quantileSorted(chromaRatios, 0.5);
  const medRho = quantileSorted(rhos, 0.5);
  const size = medRho > 0.14 ? Math.min(2.4, Math.max(1, 1 / Math.max(0.42, 1 - medRho))) : 1;

  return {
    intensity,
    size: Math.round(size * 10) / 10,
    monochrome: medChromaRatio < 0.62,
  };
}

/** Extracts deterministic native-resolution interior patches for grain measurement from a full raster. */
export function extractNativeGrainPatches(raster: LookSampleRaster, patchSize = 64, gridCount = 3): LookSampleRaster[] {
  const { width, height, data } = raster;
  if (width <= 320 && height <= 320) return [raster];
  const pw = Math.min(patchSize, width);
  const ph = Math.min(patchSize, height);
  const patches: LookSampleRaster[] = [];
  for (let gy = 0; gy < gridCount; gy += 1) {
    const cy = Math.floor(((gy + 0.5) / gridCount) * (height - ph));
    for (let gx = 0; gx < gridCount; gx += 1) {
      const cx = Math.floor(((gx + 0.5) / gridCount) * (width - pw));
      const out = new Uint8Array(pw * ph * 4);
      for (let row = 0; row < ph; row += 1) {
        const srcStart = ((cy + row) * width + cx) * 4;
        out.set(data.subarray(srcStart, srcStart + pw * 4), row * pw * 4);
      }
      patches.push({ width: pw, height: ph, data: out });
    }
  }
  return patches;
}

/**
 * Measures one sample photograph into a compact, deterministic `LookSampleProfile`.
 * Pure, synchronous, zero randomness, zero dependence on filename or sample order.
 */
export function measureLookSample(
  raster: LookSampleRaster,
  grainPatches?: readonly LookSampleRaster[],
): LookSampleProfile {
  const grid = downsampleRasterDeterministic(raster, ANALYSIS_MAX_DIM);
  const { width, height, data } = grid;
  const pixelCount = width * height;

  const lumaHist = new Uint32Array(256);
  let visibleCount = 0;

  // Pass 1: luma histogram & circular hue coherence (needed to distinguish true monochrome washes from scenes).
  let hueCos = 0;
  let hueSin = 0;
  let hueWeightSum = 0;
  const satValues: number[] = [];

  for (let i = 0; i < pixelCount; i += 1) {
    const o = i * 4;
    if (data[o + 3]! < 128) continue;
    const r = data[o]! / 255;
    const g = data[o + 1]! / 255;
    const b = data[o + 2]! / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    lumaHist[Math.min(255, Math.max(0, Math.round(y * 255)))]! += 1;
    visibleCount += 1;

    const [h, s, l] = rgbToHsl(r, g, b);
    if (l >= 0.1 && l <= 0.9) {
      satValues.push(s);
      if (s > 0.06) {
        const angle = h * Math.PI * 2;
        const w = s;
        hueCos += Math.cos(angle) * w;
        hueSin += Math.sin(angle) * w;
        hueWeightSum += w;
      }
    }
  }

  const hueConcentration = hueWeightSum > 1e-5 ? Math.hypot(hueCos, hueSin) / hueWeightSum : 0;

  const lumaQuantiles: [number, number, number, number, number, number, number, number, number] = [
    quantileFromHistogram(lumaHist, visibleCount, 0.005),
    quantileFromHistogram(lumaHist, visibleCount, 0.02),
    quantileFromHistogram(lumaHist, visibleCount, 0.1),
    quantileFromHistogram(lumaHist, visibleCount, 0.25),
    quantileFromHistogram(lumaHist, visibleCount, 0.5),
    quantileFromHistogram(lumaHist, visibleCount, 0.75),
    quantileFromHistogram(lumaHist, visibleCount, 0.9),
    quantileFromHistogram(lumaHist, visibleCount, 0.98),
    quantileFromHistogram(lumaHist, visibleCount, 0.995),
  ];
  const blackCliff = (lumaQuantiles[1] - lumaQuantiles[0]) / Math.max(0.012, lumaQuantiles[0]);

  // Pass 2: tonal-zone neutral-core casts matching `colorBalanceFragmentShader` zone envelopes.
  const shadows = emptyZone();
  const midtones = emptyZone();
  const highlights = emptyZone();

  const stride = Math.max(1, Math.floor(pixelCount / 24_000));
  for (let i = 0; i < pixelCount; i += stride) {
    const o = i * 4;
    if (data[o + 3]! < 128) continue;
    const r = data[o]! / 255;
    const g = data[o + 1]! / 255;
    const b = data[o + 2]! / 255;
    const l = (Math.max(r, g, b) + Math.min(r, g, b)) * 0.5;
    if (l < 0.04 || l > 0.97) continue;

    const avg = (r + g + b) / 3;
    const dr = r - avg;
    const dg = g - avg;
    const db = b - avg;
    const [, aLab, bLab] = srgbToLab(r, g, b);
    const chroma = Math.hypot(aLab, bLab);

    // Exact tonal weights from `colorBalanceFragmentShader`.
    const wSh = clamp01((l - 0.333) / -0.25 + 0.5);
    const wMid = clamp01((l - 0.333) / 0.25 + 0.5) * clamp01((l + 0.333 - 1) / -0.25 + 0.5);
    const wHi = clamp01((l + 0.333 - 1) / 0.25 + 0.5);

    const push = (zone: ZoneAccumulator, w: number) => {
      zone.dr.push(dr);
      zone.dg.push(dg);
      zone.db.push(db);
      zone.a.push(aLab);
      zone.b.push(bLab);
      zone.chroma.push(chroma);
      zone.toneWeight.push(w);
      zone.totalCount += 1;
      if (chroma <= 8) zone.nearGrayCount += 1;
    };

    if (wSh > 0.25) push(shadows, wSh);
    if (wMid > 0.25) push(midtones, wMid);
    if (wHi > 0.25) push(highlights, wHi);
  }

  const shadowsCast = finalizeZoneCast(shadows, hueConcentration);
  const midtonesCast = finalizeZoneCast(midtones, hueConcentration);
  const highlightsCast = finalizeZoneCast(highlights, hueConcentration);

  // Pass 3: saturation per color family AFTER subtracting the measured tonal gray-axis shift,
  // so a warm or cool cast doesn't impersonate oversaturated reds/blues.
  const familyBuckets: [number[], number[], number[], number[], number[], number[]] = [[], [], [], [], [], []];
  const compSats: number[] = [];
  const chromaticSats: number[] = [];
  let compVisible = 0;

  for (let i = 0; i < pixelCount; i += stride) {
    const o = i * 4;
    if (data[o + 3]! < 128) continue;
    const r0 = data[o]! / 255;
    const g0 = data[o + 1]! / 255;
    const b0 = data[o + 2]! / 255;
    const l0 = (Math.max(r0, g0, b0) + Math.min(r0, g0, b0)) * 0.5;
    if (l0 < 0.1 || l0 > 0.9) continue;

    const wSh = clamp01((l0 - 0.333) / -0.25 + 0.5);
    const wMid = clamp01((l0 - 0.333) / 0.25 + 0.5) * clamp01((l0 + 0.333 - 1) / -0.25 + 0.5);
    const wHi = clamp01((l0 + 0.333 - 1) / 0.25 + 0.5);
    const cSh = wSh * shadowsCast.confidence;
    const cMid = wMid * midtonesCast.confidence;
    const cHi = wHi * highlightsCast.confidence;

    const r = clamp01(r0 - (shadowsCast.dr * cSh + midtonesCast.dr * cMid + highlightsCast.dr * cHi));
    const g = clamp01(g0 - (shadowsCast.dg * cSh + midtonesCast.dg * cMid + highlightsCast.dg * cHi));
    const b = clamp01(b0 - (shadowsCast.db * cSh + midtonesCast.db * cMid + highlightsCast.db * cHi));
    const [h, s, l] = rgbToHsl(r, g, b);
    compVisible += 1;
    compSats.push(s);
    if (s > 0.08 && l >= 0.12 && l <= 0.88) {
      chromaticSats.push(s);
      // Exact 6-family hue sextant binning matching `hueSaturationFragmentShader`.
      const bucket = Math.floor((h * 6 + 0.5) % 6);
      familyBuckets[bucket]!.push(s);
    }
  }

  satValues.sort((a, b) => a - b);
  compSats.sort((a, b) => a - b);
  chromaticSats.sort((a, b) => a - b);
  const rawSatP90 = quantileSorted(satValues, 0.9);
  const satP50 = quantileSorted(compSats, 0.5);
  // Measure 75th-percentile saturation among chromatic pixels (S > 0.08) weighted by chromatic
  // presence so neutral walls/sky never masquerade as a desaturated Look.
  const chromaticShare = compVisible > 0 ? chromaticSats.length / compVisible : 0;
  const chromP75 = chromaticSats.length >= 24 ? quantileSorted(chromaticSats, 0.75) : quantileSorted(compSats, 0.75);
  const allP85 = quantileSorted(compSats, 0.85);
  const satP75 = chromaticShare < 0.08 ? allP85 : chromP75 * 0.65 + allP85 * 0.35;
  const satP90 = quantileSorted(compSats, 0.9);
  // Both pure B&W (rawSatP90 near 0) and genuine single-hue monochrome washes (sepia/cyanotype,
  // where hueConcentration > 0.94 and post-cast saturation is near zero) register cleanly.
  const pureBwScore = 1 - clamp01((rawSatP90 - 0.03) / 0.11);
  const tintedMonoScore = hueConcentration > 0.94 && satP90 < 0.11
    ? (1 - clamp01((satP90 - 0.03) / 0.08)) * clamp01((hueConcentration - 0.94) / 0.05)
    : 0;
  const monochromeScore = Math.max(pureBwScore, tintedMonoScore);

  const familySatP75: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  const familyCoverage: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  for (let k = 0; k < 6; k += 1) {
    const bucket = familyBuckets[k]!;
    familyCoverage[k] = compVisible > 0 ? bucket.length / compVisible : 0;
    if (bucket.length >= 12) {
      bucket.sort((a, b) => a - b);
      familySatP75[k] = quantileSorted(bucket, 0.75);
    }
  }

  const vignette = measureVignette(grid);
  const grainSources = grainPatches && grainPatches.length > 0 ? grainPatches : extractNativeGrainPatches(raster);
  const grain = measureGrainFromRasters(grainSources);

  const h1 = hashFnv1a32(grid.data, 2166136261 ^ (width * 7919 + height * 104729));
  const h2 = hashFnv1a32(grid.data, 0x9e3779b9 ^ Math.round(grain.intensity * 10000));
  const digest = h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');

  return {
    digest,
    width: raster.width,
    height: raster.height,
    lumaQuantiles,
    blackCliff,
    shadowsCast,
    midtonesCast,
    highlightsCast,
    satP50,
    satP75,
    satP90,
    monochromeScore,
    hueConcentration,
    familySatP75,
    familyCoverage,
    vignetteAmount: vignette.amount,
    vignetteQuadrants: vignette.quadrants,
    grainIntensity: grain.intensity,
    grainSize: grain.size,
    grainMonochrome: grain.monochrome,
  };
}
