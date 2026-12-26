import { clamp01, clampNumber } from '@/lib/mathUtils';
import type { LookSampleProfile, LookSampleRaster, LookSampleZoneCast } from './lookSampleTypes';

const ANALYSIS_MAX_DIM = 256;
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const s = i / 255;
  SRGB_TO_LINEAR[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function labCurve(t: number): number {
  return t > 0.008856451679035631 ? Math.cbrt(t) : 7.787037037037037 * t + 16 / 116;
}

type Lab = readonly [l: number, a: number, b: number];

/** sRGB bytes to CIE Lab (D65). */
function srgb8ToLab(r: number, g: number, b: number): Lab {
  const rl = SRGB_TO_LINEAR[r]!;
  const gl = SRGB_TO_LINEAR[g]!;
  const bl = SRGB_TO_LINEAR[b]!;
  const fx = labCurve((0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl) / 0.95047);
  const fy = labCurve(0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl);
  const fz = labCurve((0.0193339 * rl + 0.1191920 * gl + 0.9503041 * bl) / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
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
function downsampleRasterDeterministic(source: LookSampleRaster, maxDim = ANALYSIS_MAX_DIM): LookSampleRaster {
  const { width, height, data } = source;
  const longer = Math.max(width, height);
  if (longer <= maxDim) return source;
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

const ascending = (a: number, b: number): number => a - b;

function quantileSorted(values: ArrayLike<number>, q: number): number {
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

interface SamplePixel {
  /** sRGB, 0..1. */
  readonly r: number;
  readonly g: number;
  readonly b: number;
  /** HSL lightness, which Color Balance sorts shadows, middle and lights by. */
  readonly lightness: number;
  readonly zones: readonly [shadows: number, middle: number, lights: number];
  readonly lab: Lab;
  readonly chroma: number;
}

/** The zone weights of `colorBalanceFragmentShader`, so what is measured in a zone is what its slider changes. */
function zoneWeights(lightness: number): SamplePixel['zones'] {
  const shadows = clamp01((lightness - 0.333) / -0.25 + 0.5);
  const lights = clamp01((lightness + 0.333 - 1) / 0.25 + 0.5);
  return [shadows, (1 - shadows) * (1 - lights), lights];
}

/** Every second pixel: enough for medians and quantiles at this size. */
function readSamplePixels({ data }: LookSampleRaster): SamplePixel[] {
  const pixels: SamplePixel[] = [];
  for (let o = 0; o < data.length; o += 8) {
    if (data[o + 3]! < 128) continue;
    const r = data[o]!;
    const g = data[o + 1]!;
    const b = data[o + 2]!;
    const lightness = (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
    const lab = srgb8ToLab(r, g, b);
    pixels.push({ r: r / 255, g: g / 255, b: b / 255, lightness, zones: zoneWeights(lightness), lab, chroma: Math.hypot(lab[1], lab[2]) });
  }
  return pixels;
}

function measureBrightness({ data }: LookSampleRaster): Pick<LookSampleProfile, 'black' | 'middle' | 'white' | 'spread'> {
  const luma: number[] = [];
  let sum = 0;
  for (let o = 0; o < data.length; o += 4) {
    if (data[o + 3]! < 128) continue;
    const y = (0.2126 * data[o]! + 0.7152 * data[o + 1]! + 0.0722 * data[o + 2]!) / 255;
    luma.push(y);
    sum += y;
  }
  if (luma.length === 0) return { black: 0, middle: 0.5, white: 1, spread: 0 };
  const mean = sum / luma.length;
  let squares = 0;
  for (const y of luma) squares += (y - mean) ** 2;
  luma.sort(ascending);
  return {
    black: (quantileSorted(luma, 0.005) + quantileSorted(luma, 0.02)) / 2,
    middle: quantileSorted(luma, 0.5),
    white: quantileSorted(luma, 0.995),
    spread: Math.sqrt(squares / luma.length),
  };
}

/**
 * The tint of one zone, read from its palest colors. Where even the palest tenth is clearly colored
 * the zone holds things and no gray (a face, a wooden table), so its vote falls to nothing.
 */
function measureZoneCast(pixels: readonly SamplePixel[], zone: 0 | 1 | 2): LookSampleZoneCast {
  const own = pixels.filter((p) => p.zones[zone] >= 0.25 && p.lightness > 0.03 && p.lightness < 0.975);
  if (own.length < 24) return { warm: 0, green: 0, vote: 0 };
  const palest = quantileSorted(own.map((p) => p.chroma).sort(ascending), 0.1);
  const knee = clampNumber(palest * 1.15, 7.5, 15);
  const cutoff = Math.max(palest + 1, clampNumber(palest + 9, 17, 24));
  const weights = own.map((p) => (p.chroma > cutoff ? 0 : p.zones[zone] / (1 + (p.chroma / knee) ** 4)));
  return {
    warm: weightedMedian(own.map((p) => (p.r - p.b) / 2), weights),
    green: weightedMedian(own.map((p) => p.g - (p.r + p.g + p.b) / 3), weights),
    vote: clamp01(own.length / pixels.length / 0.06) * clamp01((26 - palest) / 13),
  };
}

/** How strong the colors are once the cast is off: a warm light must not pass for strong reds. */
function measureColorStrength(pixels: readonly SamplePixel[], casts: LookSampleProfile['casts']): Pick<LookSampleProfile, 'strongColor' | 'someColor'> {
  const toByte = (v: number): number => Math.round(clamp01(v) * 255);
  const chromas: number[] = [];
  for (const { r, g, b, lightness, zones } of pixels) {
    if (lightness < 0.08 || lightness > 0.94) continue;
    let warm = 0;
    let green = 0;
    for (const zone of [0, 1, 2] as const) {
      const share = zones[zone] * casts[zone].vote;
      warm += share * casts[zone].warm;
      green += share * casts[zone].green;
    }
    const lab = srgb8ToLab(toByte(r - warm + green / 2), toByte(g - green), toByte(b + warm + green / 2));
    chromas.push(Math.hypot(lab[1], lab[2]));
  }
  chromas.sort(ascending);
  return {
    strongColor: (quantileSorted(chromas, 0.9) + quantileSorted(chromas, 0.97)) / 2,
    someColor: quantileSorted(chromas, 0.6),
  };
}

const STRAY_BANDS = 12;

/** In a black and white or toned print every brightness has one color, so nothing lies far from it. */
function measureStray(pixels: readonly SamplePixel[]): number {
  const bands: Lab[][] = Array.from({ length: STRAY_BANDS }, () => []);
  for (const { lab } of pixels) bands[clampNumber(Math.floor((lab[0] / 100) * STRAY_BANDS), 0, STRAY_BANDS - 1)]!.push(lab);
  const distances: number[] = [];
  for (const band of bands) {
    if (band.length < 20) continue;
    const a = quantileSorted(band.map((lab) => lab[1]).sort(ascending), 0.5);
    const b = quantileSorted(band.map((lab) => lab[2]).sort(ascending), 0.5);
    for (const lab of band) distances.push(Math.hypot(lab[1] - a, lab[2] - b));
  }
  return quantileSorted(distances.sort(ascending), 0.93);
}

/**
 * Quadrant-local radial corner darkening in linear light.
 * Comparing each corner to its own quadrant's inner neighbor rejects natural sky/ground gradients
 * while accurately capturing radially symmetric vignettes.
 */
function measureVignette(grid: LookSampleRaster): number {
  const { width, height, data } = grid;
  if (width < 24 || height < 24) return 0;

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
      if (dCorner >= 0.22 && dCorner <= 0.52) innerLumas[q]!.push(lum);
      else if (dCorner >= 0.76 && dShader >= 0.78) outerLumas[q]!.push(lum);
    }
  }

  const ratios: number[] = [];
  for (let q = 0; q < 4; q += 1) {
    if (innerLumas[q]!.length < 16 || outerLumas[q]!.length < 16) continue;
    const inMed = quantileSorted(innerLumas[q]!.sort(ascending), 0.5);
    const outMed = quantileSorted(outerLumas[q]!.sort(ascending), 0.5);
    // Avoid near-black quadrants where division is noisy, and near-clipped white corners.
    if (inMed < 0.025 || inMed > 0.92) continue;
    ratios.push(outMed / inMed);
  }
  if (ratios.filter((ratio) => ratio < 0.93).length < 3) return 0;

  // Use the 2nd-brightest corner (conservative against 1 dark foreground object in a corner).
  const conservativeRatio = ratios.sort(ascending)[ratios.length - 2]!;
  // At outer corner band (d ≈ 0.87), smoothstep(0.5, 1.0, 0.87) ≈ 0.84.
  return Math.max(-0.72, (conservativeRatio - 1) / 0.84);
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
        // A smooth white backdrop counts: it proves that there is no grain where the goods on it are knitted.
        if (meanY < 0.12 || meanY > 0.95) continue;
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

  const sigmas = slice.map((s) => s.sigmaLuma / Math.max(0.45, s.lumaWeight)).sort(ascending);
  const chromaRatios = slice.map((s) => s.sigmaChroma / Math.max(1e-4, s.sigmaLuma)).sort(ascending);
  const rhos = slice.map((s) => s.rho1).sort(ascending);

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
function extractNativeGrainPatches(raster: LookSampleRaster, patchSize = 64, gridCount = 3): LookSampleRaster[] {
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
  const grid = downsampleRasterDeterministic(raster);
  const pixels = readSamplePixels(grid);
  const casts = [measureZoneCast(pixels, 0), measureZoneCast(pixels, 1), measureZoneCast(pixels, 2)] as const;
  const grain = measureGrainFromRasters(grainPatches && grainPatches.length > 0 ? grainPatches : extractNativeGrainPatches(raster));

  const h1 = hashFnv1a32(grid.data, 2166136261 ^ (grid.width * 7919 + grid.height * 104729));
  const h2 = hashFnv1a32(grid.data, 0x9e3779b9 ^ Math.round(grain.intensity * 10000));

  return {
    digest: h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'),
    width: raster.width,
    height: raster.height,
    ...measureBrightness(grid),
    casts,
    warmth: pixels.length > 0 ? pixels.reduce((sum, p) => sum + (p.r - p.b) / 2, 0) / pixels.length : 0,
    ...measureColorStrength(pixels, casts),
    stray: measureStray(pixels),
    vignetteAmount: measureVignette(grid),
    grainIntensity: grain.intensity,
    grainSize: grain.size,
    grainMonochrome: grain.monochrome,
  };
}
