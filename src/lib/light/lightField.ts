/**
 * Pure photographic relighting field and shading-relief math (worker-safe: imports only
 * `@/model/AddedLight` so the worker closure stays tiny).
 *
 * Each lamp's mask combines inverse-square softbox falloff, soft confidence-gated relief shading
 * from the photo's own macro lighting gradients, a deep-black contrast anchor, and a strictly
 * monotonic highlight-headroom shoulder `L_out = L * (1 + A) / (1 + A * L^q)` evaluated on each
 * pixel's peak linear channel.
 */
import {
  MAX_ADDED_LAMPS,
  normalizeAddedLamp,
  type AddedLightLamp,
} from '@/model/AddedLight';

const REC709_R = 0.2126;
const REC709_G = 0.7152;
const REC709_B = 0.0722;

/** Long edge for shading-relief analysis (~68k cells on 3:2 photos). */
export const LIGHT_ANALYSIS_EDGE = 320;
/** Long edge for instant live-drag preview masks (~390k px; ~5 ms per drag frame even on 24 MP). */
export const LIGHT_PREVIEW_EDGE = 768;
/** Highlight shoulder exponent q in (0, 1]: guarantees strict monotonicity and zero channel clipping. */
const HIGHLIGHT_SHOULDER_Q = 0.85;
/** Maximum exposure lift at 100% strength, in linear stops. */
const MAX_LAMP_EXPOSURE_STOPS = 1.55;

/** Exact sRGB [0..255] -> linear [0..1] lookup table. */
const SRGB8_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const s = i / 255;
  SRGB8_TO_LINEAR[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** 1024-entry lookup table for `lMax ** HIGHLIGHT_SHOULDER_Q` and deep-black anchor over [0, 1]. */
const L_LUT_LAST = 1023;
const L_POW_LUT = new Float32Array(L_LUT_LAST + 1);
const BLACK_ANCHOR_LUT = new Float32Array(L_LUT_LAST + 1);
for (let i = 0; i <= L_LUT_LAST; i += 1) {
  const l = i / L_LUT_LAST;
  L_POW_LUT[i] = l > 0 ? l ** HIGHLIGHT_SHOULDER_Q : 0;
  const t = l <= 0.002 ? 0 : l >= 0.028 ? 1 : (l - 0.002) / (0.028 - 0.002);
  BLACK_ANCHOR_LUT[i] = 0.48 + 0.52 * (t * t * (3 - 2 * t));
}

/** Centered 4x4 Bayer ordered dithering offsets in [-0.46875, +0.46875] for banding-free 8-bit masks. */
const BAYER4 = new Float32Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map((v) => (v + 0.5) / 16 - 0.5));

export class LightFieldCancelledError extends Error {
  constructor() {
    super('Add Light was cancelled.');
    this.name = 'LightFieldCancelledError';
  }
}

export interface LightPhotoAnalysis {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  /** Coarse shading-relief grid dimensions. */
  readonly width: number;
  readonly height: number;
  /** Confidence-gated soft surface slope pointing in +X (right) and +Y (down), in [-0.85, 0.85]. */
  readonly reliefX: Float32Array;
  readonly reliefY: Float32Array;
  /** Smoothed macro sRGB luminance [0..1] on the analysis grid (used to place new lamps sensibly). */
  readonly lumaForm: Float32Array;
  /** Preview-resolution grid dimensions (<= LIGHT_PREVIEW_EDGE on long edge). */
  readonly previewWidth: number;
  readonly previewHeight: number;
  /** Peak linear channel max(R_lin, G_lin, B_lin) at preview resolution, top-down. */
  readonly previewMaxLin: Float32Array;
  /** Suggested starting position for Lamp 1 (normalized 0..1). */
  readonly initialLamp: Readonly<{ x: number; y: number }>;
}

export interface ComputeLampMasksInput {
  readonly analysis: LightPhotoAnalysis;
  readonly lamps: readonly AddedLightLamp[];
  readonly targetWidth: number;
  readonly targetHeight: number;
  /** Exact full-resolution sRGB RGBA when generating Keep/settled masks; omit to use `analysis.previewMaxLin`. */
  readonly sourceRgba?: Uint8Array | Uint8ClampedArray;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: number) => void;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Exposure lift in linear stops for a lamp strength 0..100. */
export function lampExposureStops(strength: number): number {
  const s = clamp(strength / 100, 0, 1);
  if (s <= 0.001) return 0;
  return MAX_LAMP_EXPOSURE_STOPS * (s ** 0.88);
}

/**
 * Separable box blur with linear-extrapolated borders (`2 * edge - interior`).
 * Preserves constant planes and linear lighting ramps right up to the frame edges
 * without pulling gradients inward.
 */
function boxBlurExtrapolated(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.floor(radius);
  if (r <= 0 || w < 2 || h < 2) return src.slice();
  const inv = 1 / (2 * r + 1);
  const tmp = new Float32Array(w * h);
  const line = new Float64Array(Math.max(w, h) + 2 * r);

  const sample1d = (arr: Float32Array, base: number, step: number, len: number, idx: number): number => {
    if (idx < 0) {
      const mirror = Math.min(len - 1, -idx);
      return 2 * arr[base]! - arr[base + mirror * step]!;
    }
    if (idx >= len) {
      const mirror = Math.max(0, 2 * (len - 1) - idx);
      return 2 * arr[base + (len - 1) * step]! - arr[base + mirror * step]!;
    }
    return arr[base + idx * step]!;
  };

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let k = 0; k < w + 2 * r; k += 1) line[k] = sample1d(src, row, 1, w, k - r);
    let sum = 0;
    for (let k = 0; k < 2 * r + 1; k += 1) sum += line[k]!;
    tmp[row] = sum * inv;
    for (let x = 1; x < w; x += 1) {
      sum += line[x + 2 * r]! - line[x - 1]!;
      tmp[row + x] = sum * inv;
    }
  }

  const out = new Float32Array(w * h);
  for (let x = 0; x < w; x += 1) {
    for (let k = 0; k < h + 2 * r; k += 1) line[k] = sample1d(tmp, x, w, h, k - r);
    let sum = 0;
    for (let k = 0; k < 2 * r + 1; k += 1) sum += line[k]!;
    out[x] = sum * inv;
    for (let y = 1; y < h; y += 1) {
      sum += line[y + 2 * r]! - line[y - 1]!;
      out[y * w + x] = sum * inv;
    }
  }
  return out;
}

function multiBoxBlur(src: Float32Array, w: number, h: number, radius: number, passes: number): Float32Array {
  let cur = src;
  for (let p = 0; p < passes; p += 1) {
    cur = boxBlurExtrapolated(cur, w, h, radius);
  }
  return cur;
}

/**
 * Picks a natural starting spot for a new lamp: a shaded/mid-dark area comfortably inside the
 * composition (never on bright sky/windows, never stuck on the frame border, and spaced apart
 * from any lamps already placed).
 */
export function suggestLampPosition(
  lumaForm: Float32Array,
  w: number,
  h: number,
  existing: readonly Pick<AddedLightLamp, 'x' | 'y'>[] = [],
): Readonly<{ x: number; y: number }> {
  if (w < 2 || h < 2) return { x: 0.5, y: 0.48 };

  let bestScore = -1;
  let bestX = 0.52;
  let bestY = 0.48;

  const stepX = Math.max(1, Math.floor(w / 40));
  const stepY = Math.max(1, Math.floor(h / 40));
  for (let y = Math.floor(h * 0.18); y <= Math.floor(h * 0.82); y += stepY) {
    const ny = (y + 0.5) / h;
    for (let x = Math.floor(w * 0.16); x <= Math.floor(w * 0.84); x += stepX) {
      const nx = (x + 0.5) / w;
      const lum = lumaForm[y * w + x]!;
      const darkPref = smoothstep(0.03, 0.18, lum) * (1 - smoothstep(0.42, 0.72, lum));
      const cx = (nx - 0.52) / 0.30;
      const cy = (ny - 0.50) / 0.28;
      const centerPrior = Math.exp(-0.5 * (cx * cx + cy * cy));
      let separation = 1;
      for (const other of existing) {
        const dist = Math.hypot(nx - other.x, ny - other.y);
        separation *= smoothstep(0.16, 0.38, dist);
      }
      const score = (0.18 + 0.82 * darkPref) * (0.35 + 0.65 * centerPrior) * separation;
      if (score > bestScore) {
        bestScore = score;
        bestX = nx;
        bestY = ny;
      }
    }
  }

  return {
    x: Math.round(clamp(bestX, 0.14, 0.86) * 1000) / 1000,
    y: Math.round(clamp(bestY, 0.14, 0.86) * 1000) / 1000,
  };
}

/**
 * Computes the soft macro shading-relief field and preview-resolution highlight-headroom buffer
 * once when Add Light opens. Safe to run inside a Web Worker or directly in tests.
 */
export function analyzePhotoForLight(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options?: Readonly<{ signal?: AbortSignal; onProgress?: (progress: number) => void }>,
): LightPhotoAnalysis {
  const signal = options?.signal;
  const onProgress = options?.onProgress;
  const checkAbort = () => {
    if (signal?.aborted) throw new LightFieldCancelledError();
  };
  checkAbort();

  const longEdge = Math.max(width, height, 1);
  const aScale = Math.min(1, LIGHT_ANALYSIS_EDGE / longEdge);
  const aw = Math.max(2, Math.round(width * aScale));
  const ah = Math.max(2, Math.round(height * aScale));

  const pScale = Math.min(1, LIGHT_PREVIEW_EDGE / longEdge);
  const pw = Math.max(2, Math.round(width * pScale));
  const ph = Math.max(2, Math.round(height * pScale));

  // Stride keeps ~3x3 samples per 768 px preview cell and ~7x7 per 320 px relief cell,
  // cutting 24 MP open analysis by ~4x while keeping cached full-res RGBA untouched for Keep.
  const previewMaxLin = new Float32Array(pw * ph);
  const pSeen = new Float32Array(pw * ph);
  const psx = Math.max(1, Math.floor(width / pw / 3));
  const psy = Math.max(1, Math.floor(height / ph / 3));

  const xSampleCount = Math.ceil((width - (psx >> 1)) / psx);
  const sampleSrcX = new Int32Array(xSampleCount);
  const samplePx = new Int32Array(xSampleCount);
  const sampleAx = new Int32Array(xSampleCount);
  for (let i = 0, x = psx >> 1; i < xSampleCount; i += 1, x += psx) {
    sampleSrcX[i] = x;
    samplePx[i] = Math.min(pw - 1, Math.floor((x * pw) / width));
    sampleAx[i] = Math.min(aw - 1, Math.floor((x * aw) / width));
  }

  const aCount = aw * ah;
  const aR = new Float32Array(aCount);
  const aG = new Float32Array(aCount);
  const aB = new Float32Array(aCount);
  const aAlpha = new Float32Array(aCount);
  const aSamples = new Float32Array(aCount);

  const reportEvery = Math.max(16, Math.floor(height / 10));
  for (let y = psy >> 1; y < height; y += psy) {
    if (y % reportEvery < psy) {
      checkAbort();
      onProgress?.(0.55 * (y / height));
    }
    const py = Math.min(ph - 1, Math.floor((y * ph) / height));
    const ay = Math.min(ah - 1, Math.floor((y * ah) / height));
    const pRow = py * pw;
    const aRow = ay * aw;
    const srcRow = y * width;

    for (let sx = 0; sx < xSampleCount; sx += 1) {
      const off = (srcRow + sampleSrcX[sx]!) * 4;
      const alphaByte = rgba[off + 3]!;
      const rByte = rgba[off]!;
      const gByte = rgba[off + 1]!;
      const bByte = rgba[off + 2]!;
      const pIdx = pRow + samplePx[sx]!;
      const maxByte = rByte >= gByte ? (rByte >= bByte ? rByte : bByte) : (gByte >= bByte ? gByte : bByte);
      if (alphaByte > 0) {
        previewMaxLin[pIdx]! += SRGB8_TO_LINEAR[maxByte]!;
        pSeen[pIdx]! += 1;
      }

      const aIdx = aRow + sampleAx[sx]!;
      const aNorm = alphaByte / 255;
      aR[aIdx]! += (rByte / 255) * aNorm;
      aG[aIdx]! += (gByte / 255) * aNorm;
      aB[aIdx]! += (bByte / 255) * aNorm;
      aAlpha[aIdx]! += aNorm;
      aSamples[aIdx]! += 1;
    }
  }

  for (let i = 0; i < previewMaxLin.length; i += 1) {
    previewMaxLin[i] = pSeen[i]! > 0 ? previewMaxLin[i]! / pSeen[i]! : 0;
  }

  checkAbort();
  onProgress?.(0.65);

  const luma = new Float32Array(aCount);
  const chromaR = new Float32Array(aCount);
  const chromaG = new Float32Array(aCount);
  const chromaB = new Float32Array(aCount);
  const seen = new Float32Array(aCount);

  for (let i = 0; i < aCount; i += 1) {
    const wSum = aAlpha[i]!;
    if (wSum > 1e-4) {
      const r = aR[i]! / wSum;
      const g = aG[i]! / wSum;
      const b = aB[i]! / wSum;
      luma[i] = r * REC709_R + g * REC709_G + b * REC709_B;
      const sum = Math.max(r + g + b, 0.06);
      chromaR[i] = r / sum;
      chromaG[i] = g / sum;
      chromaB[i] = b / sum;
      seen[i] = aSamples[i]! > 0 ? wSum / aSamples[i]! : 1;
    } else {
      luma[i] = 0.5;
      chromaR[i] = 1 / 3;
      chromaG[i] = 1 / 3;
      chromaB[i] = 1 / 3;
      seen[i] = 0;
    }
  }

  // Macro shading form and texture-energy estimate (separates smooth 3D form from fine texture and albedo edges).
  const aLong = Math.max(aw, ah);
  const rForm = Math.max(2, Math.round(aLong * 0.028));
  const rFine = Math.max(1, Math.round(rForm * 0.35));

  const lumaForm = multiBoxBlur(luma, aw, ah, rForm, 3);
  const lumaFine = boxBlurExtrapolated(luma, aw, ah, rFine);
  const highFreq = new Float32Array(aCount);
  for (let i = 0; i < aCount; i += 1) {
    highFreq[i] = Math.abs(luma[i]! - lumaFine[i]!);
  }
  const textureEnergy = multiBoxBlur(highFreq, aw, ah, rForm, 2);

  checkAbort();
  onProgress?.(0.8);

  const crForm = multiBoxBlur(chromaR, aw, ah, rForm, 2);
  const cgForm = multiBoxBlur(chromaG, aw, ah, rForm, 2);
  const cbForm = multiBoxBlur(chromaB, aw, ah, rForm, 2);

  // Confidence-gated soft surface tilt (-grad L_form): positive where the surface faces +X / +Y.
  const sxRaw = new Float32Array(aCount);
  const syRaw = new Float32Array(aCount);
  const scaleNorm = aLong * 0.25;
  const slopeDampSq = 0.32 * 0.32;

  for (let y = 0; y < ah; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < ah - 1 ? y + 1 : ah - 1;
    const ny = (y + 0.5) / ah;
    const borderY = smoothstep(0.01, 0.05, Math.min(ny, 1 - ny));
    for (let x = 0; x < aw; x += 1) {
      const idx = y * aw + x;
      const alphaVis = seen[idx]!;
      if (alphaVis < 0.05) continue;
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < aw - 1 ? x + 1 : aw - 1;
      const nx = (x + 0.5) / aw;
      const borderGate = borderY * smoothstep(0.01, 0.05, Math.min(nx, 1 - nx));

      const gx = (lumaForm[y * aw + xp]! - lumaForm[y * aw + xm]!) * 0.5 * scaleNorm;
      const gy = (lumaForm[yp * aw + x]! - lumaForm[ym * aw + x]!) * 0.5 * scaleNorm;
      const gMag = Math.hypot(gx, gy);

      const flatGate = smoothstep(0.04, 0.18, gMag);
      if (flatGate <= 1e-4) continue;

      const dcrX = (crForm[y * aw + xp]! - crForm[y * aw + xm]!) * 0.5 * scaleNorm;
      const dcgX = (cgForm[y * aw + xp]! - cgForm[y * aw + xm]!) * 0.5 * scaleNorm;
      const dcbX = (cbForm[y * aw + xp]! - cbForm[y * aw + xm]!) * 0.5 * scaleNorm;
      const dcrY = (crForm[yp * aw + x]! - crForm[ym * aw + x]!) * 0.5 * scaleNorm;
      const dcgY = (cgForm[yp * aw + x]! - cgForm[ym * aw + x]!) * 0.5 * scaleNorm;
      const dcbY = (cbForm[yp * aw + x]! - cbForm[ym * aw + x]!) * 0.5 * scaleNorm;
      const gc = Math.sqrt(dcrX * dcrX + dcgX * dcgX + dcbX * dcbX + dcrY * dcrY + dcgY * dcgY + dcbY * dcbY);
      const chromaRatio = gc / (gMag + 0.08);
      const albedoGate = Math.exp(-chromaRatio * chromaRatio * 3.0);

      const texRatio = textureEnergy[idx]! / (gMag * 0.12 + 0.03);
      const textureGate = 1 / (1 + texRatio * texRatio * 1.4);

      const lum = lumaForm[idx]!;
      const toneGate = smoothstep(0.05, 0.16, lum) * (1 - smoothstep(0.82, 0.94, lum));
      const edgeGate = 1 / (1 + Math.max(0, gMag - 1.2) * 1.8);

      const conf = flatGate * albedoGate * textureGate * toneGate * edgeGate * borderGate * alphaVis;
      const denom = Math.sqrt(gx * gx + gy * gy + slopeDampSq);
      sxRaw[idx] = (-gx / denom) * conf;
      syRaw[idx] = (-gy / denom) * conf;
    }
  }

  const rSmooth = Math.max(2, Math.round(rForm * 0.85));
  const reliefX = multiBoxBlur(sxRaw, aw, ah, rSmooth, 2);
  const reliefY = multiBoxBlur(syRaw, aw, ah, rSmooth, 2);

  checkAbort();
  const initialLamp = suggestLampPosition(lumaForm, aw, ah);
  onProgress?.(1);

  return {
    sourceWidth: width,
    sourceHeight: height,
    width: aw,
    height: ah,
    reliefX,
    reliefY,
    lumaForm,
    previewWidth: pw,
    previewHeight: ph,
    previewMaxLin,
    initialLamp,
  };
}

interface MaskGridSetup {
  readonly runningLmax: Float32Array;
  readonly ax0: Int32Array;
  readonly atx: Float32Array;
  readonly uxCoords: Float32Array;
  readonly aspectX: number;
  readonly aspectY: number;
}

function prepareMaskGrid(
  analysis: LightPhotoAnalysis,
  tw: number,
  th: number,
  sourceRgba?: Uint8Array | Uint8ClampedArray,
): MaskGridSetup {
  const totalPixels = tw * th;
  const runningLmax = new Float32Array(totalPixels);

  if (sourceRgba && tw === analysis.sourceWidth && th === analysis.sourceHeight) {
    for (let i = 0, off = 0; i < totalPixels; i += 1, off += 4) {
      const r = sourceRgba[off]!;
      const g = sourceRgba[off + 1]!;
      const b = sourceRgba[off + 2]!;
      const mx = r >= g ? (r >= b ? r : b) : (g >= b ? g : b);
      runningLmax[i] = SRGB8_TO_LINEAR[mx]!;
    }
  } else if (tw === analysis.previewWidth && th === analysis.previewHeight) {
    runningLmax.set(analysis.previewMaxLin);
  } else {
    const pw = analysis.previewWidth;
    const ph = analysis.previewHeight;
    const src = analysis.previewMaxLin;
    for (let y = 0; y < th; y += 1) {
      const fy = clamp(((y + 0.5) * ph) / th - 0.5, 0, ph - 1);
      const y0 = Math.min(ph - 2, Math.floor(fy));
      const ty = fy - y0;
      const r0 = y0 * pw;
      const r1 = r0 + pw;
      const dstRow = y * tw;
      for (let x = 0; x < tw; x += 1) {
        const fx = clamp(((x + 0.5) * pw) / tw - 0.5, 0, pw - 1);
        const x0 = Math.min(pw - 2, Math.floor(fx));
        const tx = fx - x0;
        const top = src[r0 + x0]! * (1 - tx) + src[r0 + x0 + 1]! * tx;
        const bot = src[r1 + x0]! * (1 - tx) + src[r1 + x0 + 1]! * tx;
        runningLmax[dstRow + x] = top * (1 - ty) + bot * ty;
      }
    }
  }

  const aw = analysis.width;
  const ax0 = new Int32Array(tw);
  const atx = new Float32Array(tw);
  const uxCoords = new Float32Array(tw);
  for (let x = 0; x < tw; x += 1) {
    const ux = (x + 0.5) / tw;
    uxCoords[x] = ux;
    const fx = clamp(ux * aw - 0.5, 0, aw - 1);
    const ix = Math.min(aw - 2, Math.floor(fx));
    ax0[x] = ix;
    atx[x] = fx - ix;
  }

  const refLen = Math.hypot(analysis.sourceWidth, analysis.sourceHeight) * 0.5;
  return {
    runningLmax,
    ax0,
    atx,
    uxCoords,
    aspectX: analysis.sourceWidth / Math.max(1, refLen),
    aspectY: analysis.sourceHeight / Math.max(1, refLen),
  };
}

interface LampEvalParams {
  readonly lamp: AddedLightLamp;
  readonly aMax: number;
  readonly invRadiusSq: number;
  readonly lampZSq: number;
  readonly reliefGain: number;
  readonly hasTailCutoff: boolean;
  readonly tailInner: number;
  readonly tailOuter: number;
  readonly tailInnerSq: number;
  readonly falloffLut: Float32Array;
}

function createLampEvalParams(rawLamp: AddedLightLamp): LampEvalParams | null {
  const lamp = normalizeAddedLamp(rawLamp);
  const ev = lampExposureStops(lamp.strength);
  if (ev <= 0.001) return null;

  const baseGain = 2 ** ev;
  const aMax = baseGain - 1;
  const sz = clamp(lamp.size / 100, 0.1, 1);
  const sf = clamp(lamp.softness / 100, 0, 1);

  const radius = 0.16 + 0.72 * (sz ** 1.1);
  const invRadiusSq = 1 / (radius * radius);
  const falloffExp = 2.05 - 1.10 * sf;
  const lampZ = 0.24 + 0.34 * sf + 0.22 * sz;
  const lampZSq = lampZ * lampZ;
  const reliefGain = 0.52 - 0.28 * sf;

  const hasTailCutoff = sf < 0.7;
  const tailInner = radius * (2.6 + sf * 1.4);
  const tailOuter = radius * (3.9 + sf * 1.6);
  const tailInnerSq = tailInner * tailInner;

  const falloffLut = new Float32Array(L_LUT_LAST + 1);
  for (let k = 0; k <= L_LUT_LAST; k += 1) {
    falloffLut[k] = (1 - k / L_LUT_LAST) ** falloffExp;
  }

  return { lamp, aMax, invRadiusSq, lampZSq, reliefGain, hasTailCutoff, tailInner, tailOuter, tailInnerSq, falloffLut };
}

function evalLampBand(
  analysis: LightPhotoAnalysis,
  setup: MaskGridSetup,
  params: LampEvalParams,
  alpha8: Uint8Array,
  tw: number,
  th: number,
  yStart: number,
  yEnd: number,
): void {
  const { width: aw, height: ah, reliefX, reliefY } = analysis;
  const { runningLmax, ax0, atx, uxCoords, aspectX, aspectY } = setup;
  const { lamp, aMax, invRadiusSq, lampZSq, reliefGain, hasTailCutoff, tailInner, tailOuter, tailInnerSq, falloffLut } = params;

  for (let y = yStart; y < yEnd; y += 1) {
    const uy = (y + 0.5) / th;
    const dy = (uy - lamp.y) * aspectY;
    const dySq = dy * dy;
    const toLampY = -dy;

    const fy = clamp(uy * ah - 0.5, 0, ah - 1);
    const iy = Math.min(ah - 2, Math.floor(fy));
    const ty = fy - iy;
    const oneMinusTy = 1 - ty;
    const r0 = iy * aw;
    const r1 = r0 + aw;
    const dstRow = y * tw;
    const bayerRow = (y & 3) << 2;

    for (let x = 0; x < tw; x += 1) {
      const dx = (uxCoords[x]! - lamp.x) * aspectX;
      const r2 = dx * dx + dySq;

      const u = r2 * invRadiusSq;
      const t = u / (1 + u);
      const tf = t * L_LUT_LAST;
      const ti = tf | 0;
      const frac = tf - ti;
      let f = ti >= L_LUT_LAST
        ? 0
        : falloffLut[ti]! + (falloffLut[ti + 1]! - falloffLut[ti]!) * frac;
      if (hasTailCutoff && r2 > tailInnerSq) {
        const dist = Math.sqrt(r2);
        f *= 1 - smoothstep(tailInner, tailOuter, dist);
        if (f <= 1e-4) continue;
      }

      const ix = ax0[x]!;
      const tx = atx[x]!;
      const oneMinusTx = 1 - tx;
      const r0i = r0 + ix;
      const r1i = r1 + ix;
      const sx = (reliefX[r0i]! * oneMinusTx + reliefX[r0i + 1]! * tx) * oneMinusTy
        + (reliefX[r1i]! * oneMinusTx + reliefX[r1i + 1]! * tx) * ty;
      const sy = (reliefY[r0i]! * oneMinusTx + reliefY[r0i + 1]! * tx) * oneMinusTy
        + (reliefY[r1i]! * oneMinusTx + reliefY[r1i + 1]! * tx) * ty;

      if (sx !== 0 || sy !== 0) {
        const invDist = 1 / Math.sqrt(r2 + lampZSq);
        const reliefDot = (sx * -dx + sy * toLampY) * invDist;
        const reliefMod = clamp(1 + reliefGain * reliefDot, 0.56, 1.38);
        f = f * reliefMod;
        if (f > 1) f = 1;
      }

      const idx = dstRow + x;
      const lMax = runningLmax[idx]!;
      const lf = lMax <= 0 ? 0 : lMax >= 1 ? L_LUT_LAST : lMax * L_LUT_LAST;
      const li = lf | 0;
      const lFrac = lf - li;
      const lPow = li >= L_LUT_LAST ? 1 : L_POW_LUT[li]! + (L_POW_LUT[li + 1]! - L_POW_LUT[li]!) * lFrac;
      const blackAnchor = li >= L_LUT_LAST
        ? 1
        : BLACK_ANCHOR_LUT[li]! + (BLACK_ANCHOR_LUT[li + 1]! - BLACK_ANCHOR_LUT[li]!) * lFrac;
      const fAnchored = f * blackAnchor;
      const aLocal = aMax * fAnchored;
      const maskVal = clamp((fAnchored * (1 - lPow)) / (1 + aLocal * lPow), 0, 1);

      const nextLmax = lMax * (1 + aMax * maskVal);
      runningLmax[idx] = nextLmax > 1 ? 1 : nextLmax;

      const dither = BAYER4[bayerRow | (x & 3)]!;
      const q = Math.round(maskVal * 255 + dither);
      alpha8[idx] = q < 0 ? 0 : q > 255 ? 255 : q;
    }
  }
}

/**
 * Evaluates all active lamps sequentially onto a target grid (`preview` for instant drag,
 * or full `document.width x document.height` for Keep/settled preview).
 */
export function computeLampMasks(input: ComputeLampMasksInput): { readonly alpha8ByLampId: ReadonlyMap<string, Uint8Array> } {
  const { analysis, lamps, targetWidth: tw, targetHeight: th, sourceRgba, signal, onProgress } = input;
  const checkAbort = () => {
    if (signal?.aborted) throw new LightFieldCancelledError();
  };
  checkAbort();

  const setup = prepareMaskGrid(analysis, tw, th, sourceRgba);
  const result = new Map<string, Uint8Array>();
  const activeLamps = lamps.slice(0, MAX_ADDED_LAMPS);
  const lampCount = Math.max(1, activeLamps.length);
  const bandRows = Math.max(32, Math.floor(th / 8));

  for (let lampIdx = 0; lampIdx < activeLamps.length; lampIdx += 1) {
    checkAbort();
    const rawLamp = activeLamps[lampIdx]!;
    const alpha8 = new Uint8Array(tw * th);
    const params = createLampEvalParams(rawLamp);
    if (!params) {
      result.set(rawLamp.id, alpha8);
      continue;
    }
    for (let y = 0; y < th; y += bandRows) {
      checkAbort();
      onProgress?.((lampIdx + y / th) / lampCount);
      evalLampBand(analysis, setup, params, alpha8, tw, th, y, Math.min(th, y + bandRows));
    }
    result.set(params.lamp.id, alpha8);
  }

  onProgress?.(1);
  return { alpha8ByLampId: result };
}

/**
 * Cooperative async variant used by `lightField.worker.ts`: yields between row bands so a new
 * cancel message aborts a 24 MP settled refinement within ~20 ms without terminating the worker
 * or discarding the cached full-resolution photo.
 */
export async function computeLampMasksAsync(
  input: ComputeLampMasksInput & Readonly<{
    isCancelled?: () => boolean;
    yieldSlice: () => Promise<void>;
  }>,
): Promise<{ readonly alpha8ByLampId: ReadonlyMap<string, Uint8Array> }> {
  const { analysis, lamps, targetWidth: tw, targetHeight: th, sourceRgba, signal, onProgress, isCancelled, yieldSlice } = input;
  const checkAbort = () => {
    if (signal?.aborted || isCancelled?.()) throw new LightFieldCancelledError();
  };
  checkAbort();

  const setup = prepareMaskGrid(analysis, tw, th, sourceRgba);
  checkAbort();

  const result = new Map<string, Uint8Array>();
  const activeLamps = lamps.slice(0, MAX_ADDED_LAMPS);
  const lampCount = Math.max(1, activeLamps.length);
  const bandRows = Math.max(64, Math.min(256, Math.floor(400_000 / Math.max(1, tw))));
  let sliceStart = performance.now();

  for (let lampIdx = 0; lampIdx < activeLamps.length; lampIdx += 1) {
    checkAbort();
    const rawLamp = activeLamps[lampIdx]!;
    const alpha8 = new Uint8Array(tw * th);
    const params = createLampEvalParams(rawLamp);
    if (!params) {
      result.set(rawLamp.id, alpha8);
      continue;
    }
    for (let y = 0; y < th; y += bandRows) {
      checkAbort();
      onProgress?.((lampIdx + y / th) / lampCount);
      evalLampBand(analysis, setup, params, alpha8, tw, th, y, Math.min(th, y + bandRows));
      if (y + bandRows < th && performance.now() - sliceStart >= 18) {
        await yieldSlice();
        sliceStart = performance.now();
      }
    }
    result.set(params.lamp.id, alpha8);
  }

  onProgress?.(1);
  return { alpha8ByLampId: result };
}

/** Converts an 8-bit top-down mask (0..255) to normalized Float32Array (0..1) for `uploadMaskTopDown`. */
export function alpha8ToFloatMask(alpha8: Uint8Array): Float32Array {
  const out = new Float32Array(alpha8.length);
  for (let i = 0; i < alpha8.length; i += 1) out[i] = alpha8[i]! / 255;
  return out;
}

/**
 * Converts an 8-bit top-down mask (0..255) to WebGL bottom-up Float32Array (0..1)
 * for `previewTransientResources` / `bridge.uploadMask`.
 */
export function alpha8ToBottomUpFloatMask(alpha8: Uint8Array, width: number, height: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * width;
    const dstRow = y * width;
    for (let x = 0; x < width; x += 1) {
      out[dstRow + x] = alpha8[srcRow + x]! / 255;
    }
  }
  return out;
}
