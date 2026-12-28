import {
  hexToRgba,
  linearToSrgbChannel,
  rgbaToHex,
  srgbToLinear,
} from '@/lib/color/color';

import {
  areDrawn,
  flatColors,
  linearRgbToOklab,
  logoPalette,
  nearestPrintColor,
  oklabToLinearRgb,
  printPalette,
  type LinearRgbColor,
  type PaletteColor,
  type PaletteSamples,
} from './tracePalette';
import {
  TRACE_QUICK_PIXELS,
  TraceCancelledError,
  type TraceCancelSignal,
  type TraceOptions,
  type TracePictureAnalysis,
} from './traceTypes';
import { TRACE_MAX_COLORS, TRACE_MIN_COLORS, type TracePreset } from './traceChoices';

// ─────────────────────────────────────────────────────────────────────────────
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. OKLab and Working Image Preparation — sRGB/linear/OKLab transforms, area downscaling, and bilateral denoise.
//   2. Local Ink Field and Picture Analysis — Slanted paper-surface normalization and automatic preset detection.
//   3. OKLab Color Gathering and Cleanup    — Weighted clustering, anti-alias ghost pruning, and speck merging.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. OKLab and Working Image Preparation ───────────────────────────────────

/** Precomputed sRGB byte [0..255] -> linear light [0..1] lookup table built from `@/lib/color/color`. */
const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  SRGB_TO_LINEAR[i] = srgbToLinear(i / 255);
}

export function linearToSrgbByte(linear: number): number {
  return Math.round(linearToSrgbChannel(linear) * 255);
}

export type OklabColor = Readonly<PaletteColor>;

export function oklabToHex(L: number, a: number, b: number): string {
  const rgb = oklabToLinearRgb(L, a, b);
  return linearRgbToHex(rgb.r, rgb.g, rgb.b);
}

export function linearRgbToHex(r: number, g: number, b: number): string {
  return rgbaToHex({
    r: linearToSrgbChannel(r),
    g: linearToSrgbChannel(g),
    b: linearToSrgbChannel(b),
    a: 1,
  });
}

export function hexToLinearRgb(hex: string): LinearRgbColor {
  const rgba = hexToRgba(hex);
  return {
    r: srgbToLinear(rgba.r),
    g: srgbToLinear(rgba.g),
    b: srgbToLinear(rgba.b),
  };
}

function oklabDistSq(L1: number, a1: number, b1: number, L2: number, a2: number, b2: number): number {
  const dL = L1 - L2;
  const da = (a1 - a2) * 1.15;
  const db = (b1 - b2) * 1.15;
  return dL * dL + da * da + db * db;
}

/** Planar working representation in linear RGB, OKLab, and alpha [0..1]. */
export interface WorkingImage {
  readonly width: number;
  readonly height: number;
  /** Original (un-denoised) linear RGB for sub-pixel soft edge placement. */
  readonly linR: Float32Array;
  readonly linG: Float32Array;
  readonly linB: Float32Array;
  readonly alpha: Float32Array;
  /** Denoised OKLab for flat color gathering and labeling. */
  readonly L: Float32Array;
  readonly a: Float32Array;
  readonly b: Float32Array;
}

/** Downsamples an RGBA buffer with exact box/area averaging when pixels exceed `maxPixels`. */
export function downscaleRgbaIfNeeded(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  maxPixels: number,
): { readonly rgba: Uint8Array | Uint8ClampedArray; readonly width: number; readonly height: number } {
  const total = width * height;
  if (total <= maxPixels || maxPixels <= 0) {
    return { rgba, width, height };
  }
  const scale = Math.sqrt(maxPixels / total);
  const dstW = Math.max(1, Math.round(width * scale));
  const dstH = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(dstW * dstH * 4);
  const xRatio = width / dstW;
  const yRatio = height / dstH;

  for (let dy = 0; dy < dstH; dy += 1) {
    const sy0 = Math.floor(dy * yRatio);
    const sy1 = Math.min(height, Math.max(sy0 + 1, Math.ceil((dy + 1) * yRatio)));
    for (let dx = 0; dx < dstW; dx += 1) {
      const sx0 = Math.floor(dx * xRatio);
      const sx1 = Math.min(width, Math.max(sx0 + 1, Math.ceil((dx + 1) * xRatio)));
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        let off = (sy * width + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx += 1, off += 4) {
          const a = rgba[off + 3]! / 255;
          sumR += SRGB_TO_LINEAR[rgba[off]!]! * a;
          sumG += SRGB_TO_LINEAR[rgba[off + 1]!]! * a;
          sumB += SRGB_TO_LINEAR[rgba[off + 2]!]! * a;
          sumA += a;
          count += 1;
        }
      }
      const dstOff = (dy * dstW + dx) * 4;
      const meanA = count > 0 ? sumA / count : 0;
      if (sumA > 1e-6) {
        out[dstOff] = linearToSrgbByte(sumR / sumA);
        out[dstOff + 1] = linearToSrgbByte(sumG / sumA);
        out[dstOff + 2] = linearToSrgbByte(sumB / sumA);
      }
      out[dstOff + 3] = Math.round(Math.min(1, Math.max(0, meanA)) * 255);
    }
  }
  return { rgba: out, width: dstW, height: dstH };
}

/** Converts RGBA into planar linear RGB + OKLab buffers. */
export function buildWorkingImage(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): WorkingImage {
  const n = width * height;
  const linR = new Float32Array(n);
  const linG = new Float32Array(n);
  const linB = new Float32Array(n);
  const alpha = new Float32Array(n);
  const L = new Float32Array(n);
  const a = new Float32Array(n);
  const b = new Float32Array(n);

  for (let i = 0, off = 0; i < n; i += 1, off += 4) {
    const r = SRGB_TO_LINEAR[rgba[off]!]!;
    const g = SRGB_TO_LINEAR[rgba[off + 1]!]!;
    const bl = SRGB_TO_LINEAR[rgba[off + 2]!]!;
    linR[i] = r;
    linG[i] = g;
    linB[i] = bl;
    alpha[i] = rgba[off + 3]! / 255;

    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    L[i] = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    a[i] = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    b[i] = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  }

  return { width, height, linR, linG, linB, alpha, L, a, b };
}

/**
 * Fast separable edge-preserving bilateral filter in OKLab.
 * Flattens JPEG 8x8 ringing, chroma subsampling blotches, and sensor grain while keeping sharp
 * edges and thin 1-2 px strokes untouched.
 */
export function denoiseOklab(
  srcL: Float32Array,
  srcA: Float32Array,
  srcB: Float32Array,
  alpha: Float32Array,
  width: number,
  height: number,
  sigmaColor: number,
  passes: number,
  signal?: TraceCancelSignal,
): { readonly L: Float32Array; readonly a: Float32Array; readonly b: Float32Array } {
  const n = width * height;
  if (passes <= 0 || sigmaColor <= 0.001) {
    return { L: new Float32Array(srcL), a: new Float32Array(srcA), b: new Float32Array(srcB) };
  }
  const invTwoSigmaSq = 1 / (2 * sigmaColor * sigmaColor);
  const curL = new Float32Array(srcL);
  const curA = new Float32Array(srcA);
  const curB = new Float32Array(srcB);
  const tmpL = new Float32Array(n);
  const tmpA = new Float32Array(n);
  const tmpB = new Float32Array(n);

  // 5-tap separable spatial kernel weights (sigma_s ≈ 1.25).
  const SPATIAL = [0.28, 0.72, 1.0, 0.72, 0.28];

  for (let pass = 0; pass < passes; pass += 1) {
    if (signal?.aborted) throw new TraceCancelledError();
    // Horizontal pass.
    for (let y = 0; y < height; y += 1) {
      if ((y & 31) === 0 && signal?.aborted) throw new TraceCancelledError();
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        const cA = alpha[idx]!;
        if (cA < 0.05) {
          tmpL[idx] = curL[idx]!;
          tmpA[idx] = curA[idx]!;
          tmpB[idx] = curB[idx]!;
          continue;
        }
        const L0 = curL[idx]!;
        const a0 = curA[idx]!;
        const b0 = curB[idx]!;
        let wSum = 0;
        let sL = 0;
        let sA = 0;
        let sB = 0;
        for (let k = -2; k <= 2; k += 1) {
          const nx = x + k;
          if (nx < 0 || nx >= width) continue;
          const nIdx = row + nx;
          const nAlpha = alpha[nIdx]!;
          if (nAlpha < 0.25) continue;
          const dL = curL[nIdx]! - L0;
          const da = curA[nIdx]! - a0;
          const db = curB[nIdx]! - b0;
          const distSq = dL * dL + da * da + db * db;
          const w = SPATIAL[k + 2]! * Math.exp(-distSq * invTwoSigmaSq);
          wSum += w;
          sL += curL[nIdx]! * w;
          sA += curA[nIdx]! * w;
          sB += curB[nIdx]! * w;
        }
        if (wSum > 0) {
          tmpL[idx] = sL / wSum;
          tmpA[idx] = sA / wSum;
          tmpB[idx] = sB / wSum;
        } else {
          tmpL[idx] = L0;
          tmpA[idx] = a0;
          tmpB[idx] = b0;
        }
      }
    }

    if (signal?.aborted) throw new TraceCancelledError();
    // Vertical pass.
    for (let y = 0; y < height; y += 1) {
      if ((y & 31) === 0 && signal?.aborted) throw new TraceCancelledError();
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        if (alpha[idx]! < 0.05) {
          curL[idx] = tmpL[idx]!;
          curA[idx] = tmpA[idx]!;
          curB[idx] = tmpB[idx]!;
          continue;
        }
        const L0 = tmpL[idx]!;
        const a0 = tmpA[idx]!;
        const b0 = tmpB[idx]!;
        let wSum = 0;
        let sL = 0;
        let sA = 0;
        let sB = 0;
        for (let k = -2; k <= 2; k += 1) {
          const ny = y + k;
          if (ny < 0 || ny >= height) continue;
          const nIdx = ny * width + x;
          if (alpha[nIdx]! < 0.25) continue;
          const dL = tmpL[nIdx]! - L0;
          const da = tmpA[nIdx]! - a0;
          const db = tmpB[nIdx]! - b0;
          const distSq = dL * dL + da * da + db * db;
          const w = SPATIAL[k + 2]! * Math.exp(-distSq * invTwoSigmaSq);
          wSum += w;
          sL += tmpL[nIdx]! * w;
          sA += tmpA[nIdx]! * w;
          sB += tmpB[nIdx]! * w;
        }
        if (wSum > 0) {
          curL[idx] = sL / wSum;
          curA[idx] = sA / wSum;
          curB[idx] = sB / wSum;
        } else {
          curL[idx] = L0;
          curA[idx] = a0;
          curB[idx] = b0;
        }
      }
    }
  }

  return { L: curL, a: curA, b: curB };
}

/** Stretched along its rows with Mitchell and Netravali's smooth curve, and turned on its side, ready for the other direction. */
function stretched(plane: Float32Array, width: number, height: number, wide: number): Float32Array {
  const out = new Float32Array(wide * height);
  for (let x = 0; x < wide; x += 1) {
    const at = ((x + 0.5) * width) / wide - 0.5, left = Math.floor(at);
    const taps = [-1, 0, 1, 2].map((k) => {
      const d = Math.abs(at - left - k);
      return { from: Math.min(width - 1, Math.max(0, left + k)), weight: (d < 1 ? 7 * d ** 3 - 12 * d ** 2 + 16 / 3 : (-7 * d ** 3) / 3 + 12 * d ** 2 - 20 * d + 32 / 3) / 6 };
    });
    for (let y = 0; y < height; y += 1) {
      let sum = 0;
      for (const { from, weight } of taps) sum += plane[y * width + from]! * weight;
      out[x * height + y] = sum;
    }
  }
  return out;
}

/** A small picture smoothly enlarged, null for any other: in letters ten pixels high the outline would take two corners for one. */
export function enlargedIfSmall(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): WorkingImage | null {
  const by = Math.min(3, Math.sqrt(TRACE_QUICK_PIXELS / (width * height)));
  if (by < 1.25) return null;
  const wide = Math.round(width * by), high = Math.round(height * by);
  const [red, green, blue, cover] = [0, 1, 2, 3].map((k) => {
    const plane = new Float32Array(width * height);
    for (let i = 0; i < plane.length; i += 1) plane[i] = k === 3 ? rgba[i * 4 + 3]! : (rgba[i * 4 + k]! * rgba[i * 4 + 3]!) / 255;
    return stretched(stretched(plane, width, height, wide), height, wide, high);
  });
  const out = new Uint8ClampedArray(wide * high * 4);
  for (let i = 0; i < wide * high; i += 1) {
    const share = Math.max(1, cover![i]!) / 255;
    out[i * 4] = red![i]! / share; out[i * 4 + 1] = green![i]! / share; out[i * 4 + 2] = blue![i]! / share; out[i * 4 + 3] = cover![i]!;
  }
  return buildWorkingImage(out, wide, high);
}

/**
 * The same color areas on the enlarged copy. Each pixel may only take a color found right beside it at the real size: a soft
 * edge from white to navy passes gray, and would otherwise pick up a third color on its way.
 */
export function enlargedRegions(regions: QuantizedRegions, { height, width }: WorkingImage, large: WorkingImage): QuantizedRegions {
  const colors = [regions.omittedBgLinear, ...regions.paletteLinear].map((color) => color && linearRgbToOklab(color.r, color.g, color.b));
  const labels = new Int32Array(large.width * large.height), pixelAreas = regions.paletteHex.map(() => 0);
  for (let y = 0; y < large.height; y += 1) {
    const row = Math.min(height - 1, Math.floor(((y + 0.5) * height) / large.height));
    for (let x = 0; x < large.width; x += 1) {
      const i = y * large.width + x, column = Math.min(width - 1, Math.floor(((x + 0.5) * width) / large.width));
      let least = Infinity;
      labels[i] = -1;
      if (large.alpha[i]! < 0.5) continue;
      for (let py = Math.max(0, row - 1); py <= Math.min(height - 1, row + 1); py += 1) {
        for (let px = Math.max(0, column - 1); px <= Math.min(width - 1, column + 1); px += 1) {
          const label = regions.labels[py * width + px]!, color = colors[label + 1];
          if (!color) continue;
          const away = oklabDistSq(large.L[i]!, large.a[i]!, large.b[i]!, color.L, color.a, color.b);
          if (away < least) { least = away; labels[i] = label; }
        }
      }
    }
  }
  removeSmallSpecks(labels, large.width, large.height, Math.round((large.width * large.height) / (width * height)));
  for (const label of labels) if (label >= 0) pixelAreas[label] = pixelAreas[label]! + 1;
  return { ...regions, labels, pixelAreas };
}

/** O(N) separable masked box average using prefix sums (handles arbitrary radius cleanly). */
function separableMaskedBoxBlur(
  values: Float32Array,
  weights: Float32Array | null,
  width: number,
  height: number,
  radius: number,
): Float32Array {
  const n = width * height;
  const r = Math.max(1, Math.min(radius, Math.max(width, height)));
  const tmpVal = new Float32Array(n);
  const tmpW = new Float32Array(n);
  const out = new Float32Array(n);

  const rowV = new Float64Array(width + 1);
  const rowW = new Float64Array(width + 1);
  for (let y = 0; y < height; y += 1) {
    const base = y * width;
    rowV[0] = 0;
    rowW[0] = 0;
    for (let x = 0; x < width; x += 1) {
      const w = weights ? weights[base + x]! : 1;
      rowV[x + 1] = rowV[x]! + values[base + x]! * w;
      rowW[x + 1] = rowW[x]! + w;
    }
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width, x + r + 1);
      tmpVal[base + x] = rowV[x1]! - rowV[x0]!;
      tmpW[base + x] = rowW[x1]! - rowW[x0]!;
    }
  }

  const colV = new Float64Array(height + 1);
  const colW = new Float64Array(height + 1);
  for (let x = 0; x < width; x += 1) {
    colV[0] = 0;
    colW[0] = 0;
    for (let y = 0; y < height; y += 1) {
      const idx = y * width + x;
      colV[y + 1] = colV[y]! + tmpVal[idx]!;
      colW[y + 1] = colW[y]! + tmpW[idx]!;
    }
    for (let y = 0; y < height; y += 1) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(height, y + r + 1);
      const sw = colW[y1]! - colW[y0]!;
      out[y * width + x] = sw > 1e-6 ? (colV[y1]! - colV[y0]!) / sw : values[y * width + x]!;
    }
  }

  return out;
}

// ── 2. Local Ink Field and Picture Analysis ──────────────────────────────────

export interface LocalInkField {
  /** Normalized soft ink density in [0..1] (0 = paper/background, 1 = full ink). */
  readonly density: Float32Array;
  /** Detected ink color as `#rrggbb`. */
  readonly inkHex: string;
  /** Detected background/paper color as `#rrggbb`. */
  readonly paperHex: string;
  /** True when ink is lighter than the background (e.g. white chalk on black). */
  readonly lightOnDark: boolean;
}

/** Collects opaque pixels on the outer rim of opaque content (canvas edge or 4-adjacent to alpha < 0.5). */
function collectOpaqueRimIndices(alpha: Float32Array, width: number, height: number): {
  readonly rim: number[];
  readonly opaqueCount: number;
} {
  const rim: number[] = [];
  let opaqueCount = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const isEdgeY = y === 0 || y === height - 1;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      if (alpha[idx]! < 0.5) continue;
      opaqueCount += 1;
      if (
        isEdgeY
        || x === 0
        || x === width - 1
        || alpha[idx - 1]! < 0.5
        || alpha[idx + 1]! < 0.5
        || alpha[idx - width]! < 0.5
        || alpha[idx + width]! < 0.5
      ) {
        rim.push(idx);
      }
    }
  }
  return { rim, opaqueCount };
}

/** Whether the opaque part is one solid block, as a sheet or a card is, and not lettering: that has far more edge for its area. */
function isSheet({ opaqueCount, rim }: ReturnType<typeof collectOpaqueRimIndices>): boolean {
  return rim.length > 0 && rim.length ** 2 < 60 * opaqueCount;
}

/**
 * Estimates a smooth local paper illumination surface and extracts a continuous soft ink density
 * field, so a signature photographed on slanted, unevenly lit paper traces just as cleanly as a
 * digital line drawing — and thin strokes keep their exact sub-pixel width.
 */
export function computeLocalInkField(
  img: WorkingImage,
  detail: number,
  smoothness: number,
  signal?: TraceCancelSignal,
): LocalInkField {
  const { width, height, L, a, b, alpha } = img;
  const n = width * height;

  // Check if transparency itself carries the drawing vs an opaque paper sheet framed by transparency.
  let transparentCount = 0;
  let opaqueCount = 0;
  for (let i = 0; i < n; i += 1) {
    if (alpha[i]! < 0.25) transparentCount += 1;
    else if (alpha[i]! > 0.75) opaqueCount += 1;
  }
  const hasTransparency = transparentCount > n * 0.05 && opaqueCount > 0;

  let opaqueSheetOnTransparency = false;
  let rimIndices: number[] | null = null;
  if (hasTransparency) {
    const block = collectOpaqueRimIndices(alpha, width, height), { rim } = block;
    rimIndices = rim;
    if (isSheet(block)) {
      const rL = rim.map((idx) => L[idx]!).sort((u, v) => u - v);
      const rA = rim.map((idx) => a[idx]!).sort((u, v) => u - v);
      const rB = rim.map((idx) => b[idx]!).sort((u, v) => u - v);
      const mid = Math.floor(rim.length / 2);
      const medL = rL[mid]!;
      const medA = rA[mid]!;
      const medB = rB[mid]!;
      let contrasting = 0;
      const sampleStep = Math.max(1, Math.floor(n / 20_000));
      let sampledOpaque = 0;
      for (let i = 0; i < n; i += sampleStep) {
        if (alpha[i]! < 0.75) continue;
        sampledOpaque += 1;
        const dist = Math.sqrt(oklabDistSq(L[i]!, a[i]!, b[i]!, medL, medA, medB));
        if (dist >= 0.18) contrasting += 1;
      }
      const contrastFrac = sampledOpaque > 0 ? contrasting / sampledOpaque : 0;
      if (contrasting >= 4 && contrastFrac >= 0.001 && contrastFrac <= 0.48) {
        opaqueSheetOnTransparency = true;
      }
    }
  }

  if (hasTransparency && !opaqueSheetOnTransparency) {
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumW = 0;
    const density = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const al = alpha[i]!;
      density[i] = al;
      if (al > 0.5) {
        sumR += img.linR[i]! * al;
        sumG += img.linG[i]! * al;
        sumB += img.linB[i]! * al;
        sumW += al;
      }
    }
    const inkHex = sumW > 0 ? linearRgbToHex(sumR / sumW, sumG / sumW, sumB / sumW) : '#000000';
    return { density, inkHex, paperHex: '#ffffff', lightOnDark: false };
  }

  // Gentle edge-preserving denoise so paper grain doesn't create speckles while thin ink stays sharp.
  const denSigma = 0.025 + (smoothness / 100) * 0.035;
  const denoised = denoiseOklab(L, a, b, alpha, width, height, denSigma, smoothness > 60 ? 2 : 1, signal);

  // Measure border brightness (from the opaque rim when transparent margins exist) to tell
  // dark-ink-on-light-paper from light-ink-on-dark-paper.
  const borderL: number[] = [];
  if (opaqueSheetOnTransparency && rimIndices && rimIndices.length > 0) {
    for (const idx of rimIndices) borderL.push(denoised.L[idx]!);
  } else {
    for (let x = 0; x < width; x += 1) {
      if (alpha[x]! >= 0.5) borderL.push(denoised.L[x]!);
      const bot = (height - 1) * width + x;
      if (alpha[bot]! >= 0.5) borderL.push(denoised.L[bot]!);
    }
    for (let y = 1; y < height - 1; y += 1) {
      const left = y * width;
      const right = left + width - 1;
      if (alpha[left]! >= 0.5) borderL.push(denoised.L[left]!);
      if (alpha[right]! >= 0.5) borderL.push(denoised.L[right]!);
    }
  }
  borderL.sort((u, v) => u - v);
  const medianBorderL = borderL[Math.floor(borderL.length / 2)] ?? 0.9;
  // The ink is what differs strongly from the border: white words on red are light on dark too.
  let lighter = 0, darker = 0;
  for (let i = 0; i < n; i += 1) {
    if (alpha[i]! < 0.5) continue;
    lighter += Math.max(0, denoised.L[i]! - medianBorderL - 0.2);
    darker += Math.max(0, medianBorderL - denoised.L[i]! - 0.2);
  }
  const lightOnDark = lighter > darker;

  // Radius large enough to bridge thick strokes and letter bowls, small enough to follow paper lighting gradients.
  const radius = Math.max(12, Math.min(84, Math.round(Math.min(width, height) / 10)));
  const opaqueMask = opaqueSheetOnTransparency ? new Float32Array(n) : null;
  if (opaqueMask) {
    for (let i = 0; i < n; i += 1) opaqueMask[i] = alpha[i]! >= 0.5 ? 1 : 0;
  }
  const mean1 = separableMaskedBoxBlur(denoised.L, opaqueMask, width, height, radius);

  // Pass 2: mask out transparent pixels and likely ink pixels so strokes don't pull the local paper surface down.
  const paperWeight = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (alpha[i]! < 0.5) {
      paperWeight[i] = 0;
      continue;
    }
    const diff = lightOnDark ? denoised.L[i]! - mean1[i]! : mean1[i]! - denoised.L[i]!;
    paperWeight[i] = diff > 0.035 ? 0 : 1;
  }
  const paperL = separableMaskedBoxBlur(denoised.L, paperWeight, width, height, radius);
  const paperA = separableMaskedBoxBlur(denoised.a, paperWeight, width, height, radius);
  const paperB = separableMaskedBoxBlur(denoised.b, paperWeight, width, height, radius);

  // Measure raw contrast from the local paper surface (combining luminance delta and chromatic ink delta,
  // so colored blue/red pen ink on beige paper reads strongly even where luminance difference is modest).
  const rawContrast = new Float32Array(n);
  const highContrasts: number[] = [];
  let paperSumR = 0;
  let paperSumG = 0;
  let paperSumB = 0;
  let paperCount = 0;
  const stride = Math.max(1, Math.floor(n / 16_000));

  for (let i = 0; i < n; i += 1) {
    if (alpha[i]! < 0.5) {
      rawContrast[i] = 0;
      continue;
    }
    const dL = lightOnDark ? denoised.L[i]! - paperL[i]! : paperL[i]! - denoised.L[i]!;
    const da = denoised.a[i]! - paperA[i]!;
    const db = denoised.b[i]! - paperB[i]!;
    const chromaDiff = Math.hypot(da, db);
    // Ink must either be darker (or lighter in lightOnDark) OR strongly chromatic against paper.
    const contrast = dL > 0 ? Math.hypot(dL, chromaDiff * 0.85) : Math.max(0, chromaDiff - 0.04) * 0.7;
    rawContrast[i] = contrast;
    if (i % stride === 0) {
      if (contrast > 0.05) highContrasts.push(contrast);
      if (paperWeight[i]! > 0.5) {
        paperSumR += img.linR[i]!;
        paperSumG += img.linG[i]!;
        paperSumB += img.linB[i]!;
        paperCount += 1;
      }
    }
  }

  // Estimate peak ink contrast (90th percentile of ink pixels) and background noise floor.
  highContrasts.sort((u, v) => u - v);
  const peakContrast = highContrasts.length > 8
    ? Math.max(0.14, highContrasts[Math.floor(highContrasts.length * 0.90)]!)
    : 0.45;

  // Detail slider adjusts the sensitivity floor: higher detail captures fainter strokes.
  const floorNoise = Math.max(0.03, peakContrast * (0.28 - (detail / 100) * 0.16));

  const density = new Float32Array(n);
  let inkR = 0;
  let inkG = 0;
  let inkB = 0;
  let inkW = 0;

  // Use original (un-denoised) L against paperL for crisp sub-pixel edge density on thin strokes,
  // blending lightly with denoised contrast to suppress paper grain. Keep the midpoint unbiased
  // (`blended / peakContrast`, gating only below `floorNoise`) so 50% anti-aliased stroke edges
  // stay at their exact native width instead of shrinking.
  const denMix = 0.20 + (smoothness / 100) * 0.45;
  for (let i = 0; i < n; i += 1) {
    if (alpha[i]! < 0.5) {
      density[i] = 0;
      continue;
    }
    const dLOrig = lightOnDark ? L[i]! - paperL[i]! : paperL[i]! - L[i]!;
    const chromaOrig = Math.hypot(a[i]! - paperA[i]!, b[i]! - paperB[i]!);
    const origC = dLOrig > 0 ? Math.hypot(dLOrig, chromaOrig * 0.85) : Math.max(0, chromaOrig - 0.04) * 0.7;
    const blended = rawContrast[i]! * denMix + origC * (1 - denMix);
    const d = blended <= floorNoise
      ? 0
      : Math.min(1, Math.max(0, blended / Math.max(0.10, peakContrast)));
    density[i] = d;
    if (d > 0.65) {
      const w = d * d;
      inkR += img.linR[i]! * w;
      inkG += img.linG[i]! * w;
      inkB += img.linB[i]! * w;
      inkW += w;
    }
  }

  const inkHex = inkW > 0
    ? linearRgbToHex(inkR / inkW, inkG / inkW, inkB / inkW)
    : (lightOnDark ? '#ffffff' : '#111111');
  const paperHex = paperCount > 0
    ? linearRgbToHex(paperSumR / paperCount, paperSumG / paperCount, paperSumB / paperCount)
    : (lightOnDark ? '#111111' : '#ffffff');

  return { density, inkHex, paperHex, lightOnDark };
}

interface OklabPlanes { readonly L: Float32Array; readonly a: Float32Array; readonly b: Float32Array }

/** How flat the place of each pixel is, 0 to 1. The soft edge between two colors is not. */
function flatPlaces({ L, a, b }: OklabPlanes, width: number, height: number, signal?: TraceCancelSignal): Float32Array {
  const flat = new Float32Array(width * height).fill(1);
  for (let y = 1; y < height - 1; y += 1) {
    if ((y & 63) === 0 && signal?.aborted) throw new TraceCancelledError();
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const across = oklabDistSq(L[i + 1]!, a[i + 1]!, b[i + 1]!, L[i - 1]!, a[i - 1]!, b[i - 1]!);
      const down = oklabDistSq(L[i + width]!, a[i + width]!, b[i + width]!, L[i - width]!, a[i - width]!, b[i - width]!);
      flat[i] = 1 / (1 + (across + down) / 0.0025);
    }
  }
  return flat;
}

function opaqueSamples({ L, a, b }: OklabPlanes, alpha: Float32Array, flat: Float32Array): PaletteSamples {
  const at = Array.from(alpha.keys()).filter((i) => alpha[i]! >= 0.5);
  return { L: at.map((i) => L[i]!), a: at.map((i) => a[i]!), b: at.map((i) => b[i]!), weight: at.map((i) => flat[i]!) };
}

/** Whether there is only ink and paper: the ink of one color, and nothing half as dark besides its edges. */
function isInkOnPaper(density: Float32Array, { a, b }: OklabPlanes, alpha: Float32Array, width: number, height: number): boolean {
  const none = new Float32Array(density.length), even = { L: density.map((ink) => 1 - 0.6 * ink), a: none, b: none };
  const [paper, ...inks] = flatColors(opaqueSamples(even, alpha, flatPlaces(even, width, height)));
  if (!paper || inks.length !== 1 || !areDrawn([paper, ...inks])) return false;
  const ink = Array.from(density.keys()).filter((i) => density[i]! >= 0.7);
  const middle = (of: Float32Array) => ink.reduce((sum, i) => sum + of[i]!, 0) / ink.length, meanA = middle(a), meanB = middle(b);
  return ink.reduce((sum, i) => sum + Math.hypot(a[i]! - meanA, b[i]! - meanB), 0) / ink.length < 0.05;
}

/**
 * Inspects a picture (on a fast small copy) to pick the best starting point (Logo, Line drawing
 * or signature, or Photo as a print), initial color count, and whether the background is one color.
 */
export function analyzePicture(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): TracePictureAnalysis {
  const sample = downscaleRgbaIfNeeded(rgba, width, height, 65_536);
  const w = sample.width;
  const h = sample.height;
  const img = buildWorkingImage(sample.rgba, w, h);
  const den = denoiseOklab(img.L, img.a, img.b, img.alpha, w, h, 0.035, 1);
  const n = w * h;

  // 1. Border uniformity & transparency inspection.
  let borderTotal = 0;
  let borderTrans = 0;
  let totalTrans = 0;
  for (let i = 0; i < n; i += 1) {
    if (img.alpha[i]! < 0.5) totalTrans += 1;
  }
  const hasTransparency = totalTrans > n * 0.02;

  const borderIdx: number[] = [];
  for (let x = 0; x < w; x += 1) {
    borderIdx.push(x, (h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y += 1) {
    borderIdx.push(y * w, y * w + w - 1);
  }
  const opaqueBorder: number[] = [];
  for (const idx of borderIdx) {
    borderTotal += 1;
    if (img.alpha[idx]! < 0.5) borderTrans += 1;
    else opaqueBorder.push(idx);
  }

  let uniformBackground = false;
  let backgroundColor: string | null = null;
  /** The color of what may be a sheet of paper in uneven light. */
  let unevenPaper: string | null = null;
  let bgL = 1;
  let bgA = 0;
  let bgB = 0;
  let borderIsTransparent = false;

  if (borderTotal > 0 && borderTrans / borderTotal >= 0.2) {
    borderIsTransparent = true;
    // Inspect the opaque perimeter: if a solid neutral card (like a white sheet with transparent
    // margins) surrounds the artwork, recognize it as a removable one-color background; otherwise
    // transparent pixels are already left out without eating a colored logo's outer shape.
    const block = collectOpaqueRimIndices(img.alpha, w, h), { rim } = block;
    if (isSheet(block)) {
      const bins = new Map<string, { count: number; sL: number; sA: number; sB: number }>();
      for (const idx of rim) {
        const key = `${Math.round(den.L[idx]! * 20)},${Math.round(den.a[idx]! * 24)},${Math.round(den.b[idx]! * 24)}`;
        const entry = bins.get(key) ?? { count: 0, sL: 0, sA: 0, sB: 0 };
        entry.count += 1;
        entry.sL += den.L[idx]!;
        entry.sA += den.a[idx]!;
        entry.sB += den.b[idx]!;
        bins.set(key, entry);
      }
      let best = { count: 0, sL: 0, sA: 0, sB: 0 };
      for (const entry of bins.values()) {
        if (entry.count > best.count) best = entry;
      }
      const rimL = best.sL / Math.max(1, best.count);
      const rimA = best.sA / Math.max(1, best.count);
      const rimB = best.sB / Math.max(1, best.count);
      let closeRim = 0;
      for (const idx of rim) {
        if (Math.sqrt(oklabDistSq(den.L[idx]!, den.a[idx]!, den.b[idx]!, rimL, rimA, rimB)) <= 0.085) {
          closeRim += 1;
        }
      }
      const rimSolidFrac = closeRim / rim.length;
      const rimChroma = Math.hypot(rimA, rimB);
      if (rimSolidFrac >= 0.78 && rimChroma <= 0.06 && rimL >= 0.78) {
        let closeOpaque = 0;
        const step = Math.max(1, Math.floor(n / 12_000));
        let sampledOpaque = 0;
        for (let i = 0; i < n; i += step) {
          if (img.alpha[i]! < 0.5) continue;
          sampledOpaque += 1;
          if (Math.sqrt(oklabDistSq(den.L[i]!, den.a[i]!, den.b[i]!, rimL, rimA, rimB)) <= 0.085) {
            closeOpaque += 1;
          }
        }
        // Only treat a light outer rim as a removable card backdrop when it covers a real share
        // of the opaque pixels (never auto-drop a thin white or black outline on a transparent icon).
        if (sampledOpaque > 0 && closeOpaque / sampledOpaque >= 0.25) {
          uniformBackground = true;
          bgL = rimL;
          bgA = rimA;
          bgB = rimB;
          backgroundColor = oklabToHex(bgL, bgA, bgB);
        }
      }
    }
  } else if (opaqueBorder.length > 0) {
    // Find dominant border color by coarse OKLab bucketing.
    const bins = new Map<string, { count: number; sL: number; sA: number; sB: number }>();
    for (const idx of opaqueBorder) {
      const kL = Math.round(den.L[idx]! * 20);
      const kA = Math.round(den.a[idx]! * 24);
      const kB = Math.round(den.b[idx]! * 24);
      const key = `${kL},${kA},${kB}`;
      const entry = bins.get(key) ?? { count: 0, sL: 0, sA: 0, sB: 0 };
      entry.count += 1;
      entry.sL += den.L[idx]!;
      entry.sA += den.a[idx]!;
      entry.sB += den.b[idx]!;
      bins.set(key, entry);
    }
    let best = { count: 0, sL: 0, sA: 0, sB: 0 };
    for (const entry of bins.values()) {
      if (entry.count > best.count) best = entry;
    }
    bgL = best.sL / best.count;
    bgA = best.sA / best.count;
    bgB = best.sB / best.count;

    // Also compute border median for uneven paper-lighting detection (a linear lighting ramp
    // across slanted paper has small distance to its median even when mode sits at one corner).
    const bLs = opaqueBorder.map((idx) => den.L[idx]!).sort((u, v) => u - v);
    const bAs = opaqueBorder.map((idx) => den.a[idx]!).sort((u, v) => u - v);
    const bBs = opaqueBorder.map((idx) => den.b[idx]!).sort((u, v) => u - v);
    const mid = Math.floor(opaqueBorder.length / 2);
    const medL = bLs[mid]!;
    const medA = bAs[mid]!;
    const medB = bBs[mid]!;

    // Count border pixels close to dominant border color (tight radius so shaded studio backdrops
    // and wooden tables aren't misread as flat one-color backgrounds), and measure border smoothness
    // along the perimeter to recognize slanted paper sheets for line drawings.
    let closeSolid = 0;
    let lowChromaBorder = 0;
    for (const idx of opaqueBorder) {
      const d = Math.sqrt(oklabDistSq(den.L[idx]!, den.a[idx]!, den.b[idx]!, bgL, bgA, bgB));
      if (d <= 0.055) closeSolid += 1;
      if (Math.hypot(den.a[idx]!, den.b[idx]!) <= 0.08 && den.L[idx]! >= 0.42) lowChromaBorder += 1;
    }
    const solidFrac = closeSolid / opaqueBorder.length;

    // Check smooth pixel-to-pixel gradient along the border (a photo of a paper page has tiny step changes).
    let smoothSteps = 0;
    let totalSteps = 0;
    for (let x = 1; x < w; x += 1) {
      const topD = Math.sqrt(oklabDistSq(den.L[x]!, den.a[x]!, den.b[x]!, den.L[x - 1]!, den.a[x - 1]!, den.b[x - 1]!));
      const botI = (h - 1) * w + x;
      const botD = Math.sqrt(oklabDistSq(den.L[botI]!, den.a[botI]!, den.b[botI]!, den.L[botI - 1]!, den.a[botI - 1]!, den.b[botI - 1]!));
      if (topD < 0.035) smoothSteps += 1;
      if (botD < 0.035) smoothSteps += 1;
      totalSteps += 2;
    }
    for (let y = 1; y < h; y += 1) {
      const lI = y * w;
      const rI = y * w + w - 1;
      const lD = Math.sqrt(oklabDistSq(den.L[lI]!, den.a[lI]!, den.b[lI]!, den.L[lI - w]!, den.a[lI - w]!, den.b[lI - w]!));
      const rD = Math.sqrt(oklabDistSq(den.L[rI]!, den.a[rI]!, den.b[rI]!, den.L[rI - w]!, den.a[rI - w]!, den.b[rI - w]!));
      if (lD < 0.035) smoothSteps += 1;
      if (rD < 0.035) smoothSteps += 1;
      totalSteps += 2;
    }
    const borderSmoothness = totalSteps > 0 ? smoothSteps / totalSteps : 0;

    if (solidFrac >= 0.78) {
      uniformBackground = true;
      backgroundColor = oklabToHex(bgL, bgA, bgB);
    } else if (lowChromaBorder / opaqueBorder.length >= 0.85 && borderSmoothness >= 0.88) {
      unevenPaper = oklabToHex(medL, medA, medB);
    }
  }

  // 2. Drawn with a few flat colors, or a photo?
  const smooth = denoiseOklab(img.L, img.a, img.b, img.alpha, w, h, 0.045, 2);
  const flat = flatColors(opaqueSamples(smooth, img.alpha, flatPlaces(smooth, w, h)));
  const drawn = areDrawn(flat);
  const fromGround = flat.map((color) => Math.sqrt(oklabDistSq(color.L, color.a, color.b, bgL, bgA, bgB)));
  const ground = backgroundColor ? fromGround.findIndex((away) => away < 0.1 && away === Math.min(...fromGround)) : -1;
  const front = flat.filter((_, i) => i !== ground);

  // 3. One ink in thin strokes is a line drawing, also on paper in uneven light.
  let isLineArt = false;
  if (unevenPaper || (drawn ? front.length === 1 : uniformBackground)) {
    const { density } = computeLocalInkField(img, 65, 30);
    let ink = 0;
    let inside = 0;
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const idx = y * w + x;
        if (density[idx]! < 0.45) continue;
        ink += 1;
        if (density[idx - 1]! >= 0.45 && density[idx + 1]! >= 0.45 && density[idx - w]! >= 0.45 && density[idx + w]! >= 0.45) inside += 1;
      }
    }
    isLineArt = ink >= 0.002 * n && ink <= 0.35 * n && inside <= 0.58 * ink && ((drawn && !unevenPaper) || isInkOnPaper(density, den, img.alpha, w, h));
    if (isLineArt && unevenPaper) {
      uniformBackground = true;
      backgroundColor = unevenPaper;
    }
  }

  let preset: TracePreset;
  let colors: number;
  if (isLineArt) {
    preset = 'line-art';
    colors = 1;
  } else if (drawn) {
    preset = 'logo';
    if (backgroundColor && front.length === 0) {
      // A single solid-color layer has no foreground separate from its border: keep it intact.
      uniformBackground = false;
      backgroundColor = null;
      colors = 1;
    } else {
      colors = Math.max(1, Math.min(12, front.length));
      if (colors < 2 && !uniformBackground && !borderIsTransparent) colors = 2;
    }
  } else {
    preset = 'print';
    colors = 12;
  }

  const leaveBackgroundOut = preset === 'line-art' ? true : preset === 'logo' ? uniformBackground : false;
  const recommended: TraceOptions = {
    preset,
    colors: Math.max(TRACE_MIN_COLORS, Math.min(TRACE_MAX_COLORS, colors)),
    detail: preset === 'line-art' ? 68 : preset === 'logo' ? 62 : 50,
    smoothness: preset === 'line-art' ? 30 : preset === 'logo' ? 34 : 48,
    leaveBackgroundOut,
  };

  return {
    recommended,
    uniformBackground,
    backgroundColor,
    hasTransparency,
  };
}

// ── 3. OKLab Color Gathering and Cleanup ─────────────────────────────────────

export interface QuantizedRegions {
  /** Final label map: `-1` for left-out background / transparent, `0..palette.length-1` sorted largest first. */
  readonly labels: Int32Array;
  /** `#rrggbb` per foreground color layer, sorted largest pixel area first (index 0 = bottom). */
  readonly paletteHex: readonly string[];
  /** Linear RGB per foreground color layer (for exact sub-pixel edge interpolation). */
  readonly paletteLinear: readonly LinearRgbColor[];
  /** Pixel count of each foreground color layer. */
  readonly pixelAreas: readonly number[];
  /** Left-out solid background color in linear RGB, or null when background was transparent / kept. */
  readonly omittedBgLinear: LinearRgbColor | null;
  /** Optional continuous ink field (populated in line-art mode for sub-pixel soft ink-vs-paper edge). */
  readonly inkDensity: Float32Array | null;
  /** Threshold in [0..1] where inkDensity crosses 0.5 (for line-art mode). */
  readonly inkThreshold: number;
  /** Label value representing paper/background for `inkDensity` (`-1` when omitted, `0` when kept). */
  readonly inkPaperLabel: number;
}

interface Cluster extends PaletteColor { isBg: boolean }

function nearestLogoColor(palette: readonly PaletteColor[], L: number, a: number, b: number): number {
  let near = 0, least = Infinity;
  for (let k = 0; k < palette.length; k += 1) {
    const color = palette[k]!, d = oklabDistSq(L, a, b, color.L, color.a, color.b);
    if (d < least) { least = d; near = k; }
  }
  return near;
}

/**
 * Gathers flat colors in OKLab, suppresses anti-aliased edge ghosts, assigns every pixel cleanly,
 * removes tiny noise specks (scaled by Detail), and orders colors biggest-first (bottom-to-top).
 */
export function quantizeWorkingImage(
  img: WorkingImage,
  options: TraceOptions,
  analysis: TracePictureAnalysis,
  signal?: TraceCancelSignal,
): QuantizedRegions {
  const { width, height, alpha, linR, linG, linB } = img;
  const n = width * height;

  // Line drawing or signature mode: local paper normalization always stays active so thin strokes
  // stay crisp across slanted lighting (always single-color ink, even if a caller passes colors > 1).
  if (options.preset === 'line-art') {
    const ink = computeLocalInkField(img, options.detail, options.smoothness, signal);
    const threshold = 0.50 - ((options.detail - 50) / 100) * 0.22;
    const rawLabels = new Int32Array(n);
    rawLabels.fill(-1);
    for (let i = 0; i < n; i += 1) {
      if (ink.density[i]! >= threshold) rawLabels[i] = 0;
    }

    // Remove tiny isolated dust specks only (never erode thin strokes!).
    const minSpeck = Math.max(1, Math.round((1 - options.detail / 100) * 5 + (options.smoothness / 100) * 3));
    if (minSpeck > 1) {
      removeSmallSpecks(rawLabels, width, height, minSpeck);
    }

    let inkArea = 0;
    for (let i = 0; i < n; i += 1) {
      if (rawLabels[i] === 0) inkArea += 1;
    }

    if (options.leaveBackgroundOut) {
      return {
        labels: rawLabels,
        paletteHex: inkArea > 0 ? [ink.inkHex] : [],
        paletteLinear: inkArea > 0 ? [hexToLinearRgb(ink.inkHex)] : [],
        pixelAreas: inkArea > 0 ? [inkArea] : [],
        omittedBgLinear: hexToLinearRgb(ink.paperHex),
        inkDensity: ink.density,
        inkThreshold: threshold,
        inkPaperLabel: -1,
      };
    }

    // Keep background as bottom layer (index 0) and ink on top (index 1).
    const twoLabels = new Int32Array(n);
    let bgArea = 0;
    for (let i = 0; i < n; i += 1) {
      if (alpha[i]! < 0.5) {
        twoLabels[i] = -1;
      } else if (rawLabels[i] === 0) {
        twoLabels[i] = 1;
      } else {
        twoLabels[i] = 0;
        bgArea += 1;
      }
    }
    return {
      labels: twoLabels,
      paletteHex: [ink.paperHex, ink.inkHex],
      paletteLinear: [hexToLinearRgb(ink.paperHex), hexToLinearRgb(ink.inkHex)],
      pixelAreas: [bgArea, inkArea],
      omittedBgLinear: null,
      inkDensity: ink.density,
      inkThreshold: threshold,
      inkPaperLabel: 0,
    };
  }

  // Logo & Print modes: edge-preserving OKLab denoise to flatten JPEG blocks and noise first.
  const denSigma = options.preset === 'logo'
    ? 0.04 + (options.smoothness / 100) * 0.045
    : 0.065 + (options.smoothness / 100) * 0.075;
  const denPasses = options.preset === 'print'
    ? (options.smoothness >= 40 ? 3 : 2)
    : (options.smoothness >= 40 ? 2 : 1);
  const den = denoiseOklab(img.L, img.a, img.b, alpha, width, height, denSigma, denPasses, signal);

  // Determine solid background color to optionally separate/omit (works even when transparent margins exist).
  const detectSolidBg = options.leaveBackgroundOut;
  let bgLinear: LinearRgbColor | null = null;
  let bgOklab: OklabColor | null = null;
  if (detectSolidBg) {
    bgLinear = analysis.backgroundColor
      ? hexToLinearRgb(analysis.backgroundColor)
      : sampleBorderModeLinear(den, img, width, height);
    if (bgLinear) {
      bgOklab = linearRgbToOklab(bgLinear.r, bgLinear.g, bgLinear.b);
    }
  }

  const isPrint = options.preset === 'print', flat = flatPlaces(den, width, height, signal);
  const weightOf = (i: number) => Math.max(isPrint ? 0.12 : 0.02, flat[i]!);

  // The colors asked for are those of the thing itself: what a logo stands on comes on top of them, kept or not.
  const wantForeground = Math.max(TRACE_MIN_COLORS, Math.min(TRACE_MAX_COLORS, Math.round(options.colors)));
  const keptGround = !isPrint && !bgOklab && analysis.backgroundColor ? hexToLinearRgb(analysis.backgroundColor) : null;
  const ground = keptGround ? linearRgbToOklab(keptGround.r, keptGround.g, keptGround.b) : bgOklab;

  // Build resolution-invariant weighted stratified 2D grid sample of opaque pixels so preview and
  // full working resolution sample the same spatial locations and converge to the same palette.
  const maxSamples = 24_000;
  const sampleL: number[] = [];
  const sampleA: number[] = [];
  const sampleB: number[] = [];
  const sampleW: number[] = [];

  if (n <= maxSamples) {
    for (let i = 0; i < n; i += 1) {
      if (alpha[i]! < 0.5) continue;
      sampleL.push(den.L[i]!);
      sampleA.push(den.a[i]!);
      sampleB.push(den.b[i]!);
      sampleW.push(weightOf(i));
    }
  } else {
    const gridScale = Math.sqrt(maxSamples / n);
    const gridW = Math.max(1, Math.round(width * gridScale));
    const gridH = Math.max(1, Math.round(height * gridScale));
    for (let gy = 0; gy < gridH; gy += 1) {
      const py = Math.min(height - 1, Math.floor(((gy + 0.5) / gridH) * height));
      const row = py * width;
      for (let gx = 0; gx < gridW; gx += 1) {
        const px = Math.min(width - 1, Math.floor(((gx + 0.5) / gridW) * width));
        const idx = row + px;
        if (alpha[idx]! < 0.5) continue;
        sampleL.push(den.L[idx]!);
        sampleA.push(den.a[idx]!);
        sampleB.push(den.b[idx]!);
        sampleW.push(weightOf(idx));
      }
    }
  }

  if (sampleL.length === 0) {
    const empty = new Int32Array(n);
    empty.fill(-1);
    return {
      labels: empty,
      paletteHex: [],
      paletteLinear: [],
      pixelAreas: [],
      omittedBgLinear: null,
      inkDensity: null,
      inkThreshold: 0.5,
      inkPaperLabel: -1,
    };
  }

  if (signal?.aborted) throw new TraceCancelledError();

  const samples = { L: sampleL, a: sampleA, b: sampleB, weight: sampleW };
  let clusters: Cluster[] = isPrint
    ? printPalette(samples, wantForeground + (ground ? 1 : 0)).map((color) => ({ ...color, isBg: false }))
    : logoPalette(samples, wantForeground, ground).map((color, i) => ({ ...color, isBg: i === 0 && ground !== null }));

  // Assign every pixel of the full working image to its nearest cluster.
  const rawLabels = new Int32Array(n);
  const nearest = isPrint ? nearestPrintColor : nearestLogoColor;
  const assignAll = (palette: readonly Cluster[]) => {
    for (let i = 0; i < n; i += 1) {
      if ((i & 32767) === 0 && signal?.aborted) throw new TraceCancelledError();
      rawLabels[i] = alpha[i]! < 0.5 ? -1 : nearest(palette, den.L[i]!, den.a[i]!, den.b[i]!);
    }
  };
  assignAll(clusters);

  // Anti-alias ghost cluster pruning (Logo mode): drop any tiny cluster whose pixels sit almost
  // exclusively along the edge between two other palette colors and whose color lies on their mix line.
  if (options.preset === 'logo' && clusters.length > 2) {
    const pureInterior = new Int32Array(clusters.length);
    const totalCount = new Int32Array(clusters.length);
    for (let y = 1; y < height - 1; y += 1) {
      const row = y * width;
      for (let x = 1; x < width - 1; x += 1) {
        const idx = row + x;
        const lbl = rawLabels[idx]!;
        if (lbl < 0) continue;
        totalCount[lbl] = totalCount[lbl]! + 1;
        if (
          rawLabels[idx - 1] === lbl
          && rawLabels[idx + 1] === lbl
          && rawLabels[idx - width] === lbl
          && rawLabels[idx + width] === lbl
        ) {
          pureInterior[lbl] = pureInterior[lbl]! + 1;
        }
      }
    }

    const kept: Cluster[] = [];
    for (let k = 0; k < clusters.length; k += 1) {
      const c = clusters[k]!;
      if (c.isBg) {
        kept.push(c);
        continue;
      }
      const cnt = totalCount[k]!;
      if (cnt === 0) continue;
      const pureRatio = pureInterior[k]! / cnt;
      // If almost no pixel of this cluster is surrounded by itself AND it lies on the segment between
      // two bigger clusters in linear RGB, it's an anti-aliasing transition halo, not a flat logo color!
      if (pureRatio < 0.08 && cnt < n * 0.015 && isBlendOfOtherClusters(c, k, clusters, totalCount)) {
        continue;
      }
      kept.push(c);
    }
    if (kept.length > 0 && kept.length < clusters.length) {
      clusters = kept;
      assignAll(clusters);
    }
  }

  if (signal?.aborted) throw new TraceCancelledError();

  // Edge-sliver un-mixing pass: snap 1-pixel anti-aliased edge pixels that accidentally landed on
  // a third unrelated color to whichever of their two neighboring colors is closer in OKLab.
  if (clusters.length >= 3) {
    const cLin = clusters.map((c) => oklabToLinearRgb(c.L, c.a, c.b));
    cleanupAntiAliasSlivers(rawLabels, den, linR, linG, linB, clusters, cLin, width, height);
  }

  // Recompute true flat color of each cluster from its interior (non-edge) original linear RGB pixels!
  const kFinal = clusters.length;
  const intR = new Float64Array(kFinal);
  const intG = new Float64Array(kFinal);
  const intB = new Float64Array(kFinal);
  const intCount = new Float64Array(kFinal);
  const allR = new Float64Array(kFinal);
  const allG = new Float64Array(kFinal);
  const allB = new Float64Array(kFinal);
  const allCount = new Float64Array(kFinal);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      const lbl = rawLabels[idx]!;
      if (lbl < 0) continue;
      allR[lbl] = allR[lbl]! + linR[idx]!;
      allG[lbl] = allG[lbl]! + linG[idx]!;
      allB[lbl] = allB[lbl]! + linB[idx]!;
      allCount[lbl] = allCount[lbl]! + 1;
      if (
        x > 0 && x < width - 1 && y > 0 && y < height - 1
        && rawLabels[idx - 1] === lbl && rawLabels[idx + 1] === lbl
        && rawLabels[idx - width] === lbl && rawLabels[idx + width] === lbl
      ) {
        intR[lbl] = intR[lbl]! + linR[idx]!;
        intG[lbl] = intG[lbl]! + linG[idx]!;
        intB[lbl] = intB[lbl]! + linB[idx]!;
        intCount[lbl] = intCount[lbl]! + 1;
      }
    }
  }

  const finalLinear: LinearRgbColor[] = clusters.map((c, k) => {
    if (intCount[k]! >= 4) {
      return { r: intR[k]! / intCount[k]!, g: intG[k]! / intCount[k]!, b: intB[k]! / intCount[k]! };
    }
    if (allCount[k]! >= 1) {
      return { r: allR[k]! / allCount[k]!, g: allG[k]! / allCount[k]!, b: allB[k]! / allCount[k]! };
    }
    return oklabToLinearRgb(c.L, c.a, c.b);
  });

  // Identify dominant outer-border background cluster to omit when "Leave the background out"
  // is checked — works both on opaque borders and on opaque cards framed by transparency, while
  // never deleting the sole remaining color layer on a 1-color image.
  let omittedBgIndex = -1;
  let omittedBgLinear: LinearRgbColor | null = null;
  let nonEmptyClusters = 0;
  for (let k = 0; k < kFinal; k += 1) {
    if (allCount[k]! > 0) nonEmptyClusters += 1;
  }
  if (options.leaveBackgroundOut && nonEmptyClusters >= 2) {
    const borderVotes = new Int32Array(kFinal);
    let borderTotal = 0;
    let borderOpaque = 0;
    for (let x = 0; x < width; x += 1) {
      const t = rawLabels[x]!;
      const bIdx = rawLabels[(height - 1) * width + x]!;
      borderTotal += 2;
      if (t >= 0) { borderVotes[t] = borderVotes[t]! + 1; borderOpaque += 1; }
      if (bIdx >= 0) { borderVotes[bIdx] = borderVotes[bIdx]! + 1; borderOpaque += 1; }
    }
    for (let y = 1; y < height - 1; y += 1) {
      const l = rawLabels[y * width]!;
      const r = rawLabels[y * width + width - 1]!;
      borderTotal += 2;
      if (l >= 0) { borderVotes[l] = borderVotes[l]! + 1; borderOpaque += 1; }
      if (r >= 0) { borderVotes[r] = borderVotes[r]! + 1; borderOpaque += 1; }
    }

    let minShare = 0.35;
    let totalVotes = borderOpaque;
    let rimSeeds: readonly number[] | null = null;
    if (borderTotal > 0 && borderOpaque / borderTotal < 0.30) {
      // Canvas border is mostly transparent: vote along the outer opaque rim instead.
      borderVotes.fill(0);
      totalVotes = 0;
      minShare = 0.75;
      const { rim } = collectOpaqueRimIndices(alpha, width, height);
      rimSeeds = rim;
      for (const idx of rim) {
        const lbl = rawLabels[idx]!;
        if (lbl >= 0) {
          borderVotes[lbl] = borderVotes[lbl]! + 1;
          totalVotes += 1;
        }
      }
    }

    let bestBg = -1;
    let bestVotes = 0;
    for (let k = 0; k < kFinal; k += 1) {
      if (borderVotes[k]! > bestVotes) {
        bestVotes = borderVotes[k]!;
        bestBg = k;
      }
    }
    if (bestBg >= 0 && totalVotes > 0 && bestVotes / totalVotes >= minShare) {
      omittedBgIndex = bestBg;
      omittedBgLinear = finalLinear[bestBg]!;
      if (options.preset === 'print') {
        // Print mode (illustrations/drawings): remove only background pixels connected to the outer border/rim so
        // enclosed interior shapes of the same color (white eyes, bellies, highlights) stay intact.
        const queue = new Int32Array(n);
        let head = 0;
        let tail = 0;
        const pushSeed = (idx: number) => {
          if (rawLabels[idx] === omittedBgIndex) {
            rawLabels[idx] = -1;
            queue[tail] = idx;
            tail += 1;
          }
        };
        if (rimSeeds) {
          for (const idx of rimSeeds) pushSeed(idx);
        } else {
          for (let x = 0; x < width; x += 1) {
            pushSeed(x);
            pushSeed((height - 1) * width + x);
          }
          for (let y = 1; y < height - 1; y += 1) {
            pushSeed(y * width);
            pushSeed(y * width + width - 1);
          }
        }
        while (head < tail) {
          const cur = queue[head]!;
          head += 1;
          const x = cur % width;
          const y = (cur - x) / width;
          if (x > 0) pushSeed(cur - 1);
          if (x + 1 < width) pushSeed(cur + 1);
          if (y > 0) pushSeed(cur - width);
          if (y + 1 < height) pushSeed(cur + width);
        }
      } else {
        // Logo mode: remove the background color globally so enclosed counters (O, A, B, rings) stay transparent.
        for (let i = 0; i < n; i += 1) {
          if (rawLabels[i] === omittedBgIndex) rawLabels[i] = -1;
        }
      }
    }
  }

  // Never emit more color layers than the user asked for: count the clusters still active after background omission
  // and merge the closest pairs in OKLab whenever more than `most` survive.
  const most = wantForeground + (keptGround ? 1 : 0);
  const remainingCount = new Int32Array(kFinal);
  for (let i = 0; i < n; i += 1) {
    const lbl = rawLabels[i]!;
    if (lbl >= 0) remainingCount[lbl] = remainingCount[lbl]! + 1;
  }
  const active = new Set<number>();
  for (let k = 0; k < kFinal; k += 1) {
    if (remainingCount[k]! > 0) active.add(k);
  }
  if (active.size > most) {
    const okColors = finalLinear.map((lin) => linearRgbToOklab(lin.r, lin.g, lin.b));
    const mergeMap = new Int32Array(kFinal);
    for (let k = 0; k < kFinal; k += 1) mergeMap[k] = k;

    while (active.size > most) {
      const ids = Array.from(active);
      let bestU = ids[0]!;
      let bestV = ids[1]!;
      let bestDist = Infinity;
      for (let i = 0; i < ids.length; i += 1) {
        const u = ids[i]!;
        const cu = okColors[u]!;
        for (let j = i + 1; j < ids.length; j += 1) {
          const v = ids[j]!;
          const cv = okColors[v]!;
          const d = oklabDistSq(cu.L, cu.a, cu.b, cv.L, cv.a, cv.b);
          if (d < bestDist) {
            bestDist = d;
            bestU = u;
            bestV = v;
          }
        }
      }
      const keep = remainingCount[bestU]! >= remainingCount[bestV]! ? bestU : bestV;
      const drop = keep === bestU ? bestV : bestU;
      const wKeep = remainingCount[keep]!;
      const wDrop = remainingCount[drop]!;
      const wTot = wKeep + wDrop;
      finalLinear[keep] = {
        r: (finalLinear[keep]!.r * wKeep + finalLinear[drop]!.r * wDrop) / wTot,
        g: (finalLinear[keep]!.g * wKeep + finalLinear[drop]!.g * wDrop) / wTot,
        b: (finalLinear[keep]!.b * wKeep + finalLinear[drop]!.b * wDrop) / wTot,
      };
      okColors[keep] = linearRgbToOklab(finalLinear[keep]!.r, finalLinear[keep]!.g, finalLinear[keep]!.b);
      remainingCount[keep] = wTot;
      remainingCount[drop] = 0;
      active.delete(drop);
      for (let k = 0; k < kFinal; k += 1) {
        if (mergeMap[k] === drop) mergeMap[k] = keep;
      }
    }
    for (let i = 0; i < n; i += 1) {
      const lbl = rawLabels[i]!;
      if (lbl >= 0) rawLabels[i] = mergeMap[lbl]!;
    }
  }

  // Remove tiny noise specks (scaled by Detail & image size; keeps small real details in Logo mode
  // and keeps poster prints clean without micro-confetti in Print mode).
  const areaScale = Math.max(1, n / 40_000);
  const detailFactor = Math.max(0.08, 1.15 - options.detail / 100);
  const baseMinSpeck = options.preset === 'logo'
    ? Math.max(2, Math.round((1 - options.detail / 100) * 10 * Math.sqrt(areaScale)))
    : Math.max(6, Math.round(detailFactor * Math.max(18, n * 0.00022)));
  removeSmallSpecks(rawLabels, width, height, baseMinSpeck);

  // Tally final areas and remap remaining foreground labels 0..M-1 sorted BIGGEST AT BOTTOM (index 0).
  const finalAreas = new Int32Array(kFinal);
  for (let i = 0; i < n; i += 1) {
    const lbl = rawLabels[i]!;
    if (lbl >= 0) finalAreas[lbl] = finalAreas[lbl]! + 1;
  }
  const activeIndices: number[] = [];
  for (let k = 0; k < kFinal; k += 1) {
    if (finalAreas[k]! > 0) activeIndices.push(k);
  }
  activeIndices.sort((u, v) => finalAreas[v]! - finalAreas[u]!);

  const remap = new Int32Array(kFinal);
  remap.fill(-1);
  const paletteHex: string[] = [];
  const paletteLinear: LinearRgbColor[] = [];
  const pixelAreas: number[] = [];

  for (let rank = 0; rank < activeIndices.length; rank += 1) {
    const orig = activeIndices[rank]!;
    remap[orig] = rank;
    const lin = finalLinear[orig]!;
    paletteLinear.push(lin);
    paletteHex.push(linearRgbToHex(lin.r, lin.g, lin.b));
    pixelAreas.push(finalAreas[orig]!);
  }

  const labels = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    const orig = rawLabels[i]!;
    labels[i] = orig >= 0 ? remap[orig]! : -1;
  }

  return {
    labels,
    paletteHex,
    paletteLinear,
    pixelAreas,
    omittedBgLinear,
    inkDensity: null,
    inkThreshold: 0.5,
    inkPaperLabel: -1,
  };
}

function sampleBorderModeLinear(
  den: { readonly L: Float32Array; readonly a: Float32Array; readonly b: Float32Array },
  img: WorkingImage,
  width: number,
  height: number,
): LinearRgbColor | null {
  const bins = new Map<string, { count: number; r: number; g: number; b: number }>();
  let opaqueBorderCount = 0;
  const borderTotal = width * 2 + Math.max(0, height - 2) * 2;
  const add = (idx: number) => {
    if (img.alpha[idx]! < 0.5) return;
    opaqueBorderCount += 1;
    const key = `${Math.round(den.L[idx]! * 16)},${Math.round(den.a[idx]! * 20)},${Math.round(den.b[idx]! * 20)}`;
    const e = bins.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    e.count += 1;
    e.r += img.linR[idx]!;
    e.g += img.linG[idx]!;
    e.b += img.linB[idx]!;
    bins.set(key, e);
  };
  for (let x = 0; x < width; x += 1) {
    add(x);
    add((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    add(y * width);
    add(y * width + width - 1);
  }
  if (borderTotal > 0 && opaqueBorderCount / borderTotal < 0.30) {
    bins.clear();
    const { rim } = collectOpaqueRimIndices(img.alpha, width, height);
    for (const idx of rim) add(idx);
  }
  let best = { count: 0, r: 1, g: 1, b: 1 };
  for (const e of bins.values()) {
    if (e.count > best.count) best = e;
  }
  return best.count > 0
    ? { r: best.r / best.count, g: best.g / best.count, b: best.b / best.count }
    : null;
}

function isBlendOfOtherClusters(
  target: { readonly L: number; readonly a: number; readonly b: number },
  targetIndex: number,
  clusters: readonly { readonly L: number; readonly a: number; readonly b: number }[],
  counts: Int32Array,
): boolean {
  const tLin = oklabToLinearRgb(target.L, target.a, target.b);
  const tCount = counts[targetIndex]!;
  for (let i = 0; i < clusters.length; i += 1) {
    if (i === targetIndex || counts[i]! < tCount * 1.5) continue;
    const aLin = oklabToLinearRgb(clusters[i]!.L, clusters[i]!.a, clusters[i]!.b);
    for (let j = i + 1; j < clusters.length; j += 1) {
      if (j === targetIndex || counts[j]! < tCount * 1.5) continue;
      const bLin = oklabToLinearRgb(clusters[j]!.L, clusters[j]!.a, clusters[j]!.b);
      const dx = bLin.r - aLin.r;
      const dy = bLin.g - aLin.g;
      const dz = bLin.b - aLin.b;
      const lenSq = dx * dx + dy * dy + dz * dz;
      if (lenSq < 1e-4) continue;
      const u = ((tLin.r - aLin.r) * dx + (tLin.g - aLin.g) * dy + (tLin.b - aLin.b) * dz) / lenSq;
      if (u <= 0.08 || u >= 0.92) continue;
      const proj = linearRgbToOklab(aLin.r + u * dx, aLin.g + u * dy, aLin.b + u * dz);
      const dist = Math.sqrt(oklabDistSq(target.L, target.a, target.b, proj.L, proj.a, proj.b));
      if (dist < 0.055) return true;
    }
  }
  return false;
}

/** The most frequent third color at most three pixels away, or -1. */
function colorNearby(labels: Int32Array, width: number, height: number, x: number, y: number, one: number, two: number): number {
  const counts = new Map<number, number>();
  for (let py = Math.max(0, y - 3); py <= Math.min(height - 1, y + 3); py += 1) {
    for (let px = Math.max(0, x - 3); px <= Math.min(width - 1, x + 3); px += 1) {
      const label = labels[py * width + px]!;
      if (label >= 0 && label !== one && label !== two) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  return [...counts].reduce((most, entry) => (entry[1] > most[1] ? entry : most), [-1, 0] as [number, number])[0];
}

/**
 * Eliminates 1-pixel anti-aliasing phantom slivers where a boundary pixel between colors A and B
 * accidentally falls closer to an unrelated palette color C.
 */
function cleanupAntiAliasSlivers(
  labels: Int32Array,
  den: { readonly L: Float32Array; readonly a: Float32Array; readonly b: Float32Array },
  linR: Float32Array,
  linG: Float32Array,
  linB: Float32Array,
  clusters: readonly { readonly L: number; readonly a: number; readonly b: number }[],
  cLin: readonly LinearRgbColor[],
  width: number,
  height: number,
): void {
  const copy = new Int32Array(labels);
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const cur = copy[idx]!;
      if (cur < 0) continue;
      const l = copy[idx - 1]!;
      const r = copy[idx + 1]!;
      const t = copy[idx - width]!;
      const b = copy[idx + width]!;
      // Check horizontal or vertical sandwich between two distinct other colors (A | cur | B).
      let pairA = -1;
      let pairB = -1;
      if (l >= 0 && r >= 0 && l !== cur && r !== cur && l !== r) {
        pairA = l;
        pairB = r;
      } else if (t >= 0 && b >= 0 && t !== cur && b !== cur && t !== b) {
        pairA = t;
        pairB = b;
      } else if (l === r ? l !== cur && l >= 0 : t === b && t !== cur && t >= 0) {
        // The far end of a narrow gap, as in an M: the color behind it is only near.
        pairA = l === r ? l : t;
        pairB = colorNearby(copy, width, height, x, y, cur, pairA);
      }
      if (pairA < 0 || pairB < 0) continue;

      // Test if pixel color lies near the linear-RGB mix segment between pairA and pairB.
      const aC = cLin[pairA]!;
      const bC = cLin[pairB]!;
      const dx = bC.r - aC.r;
      const dy = bC.g - aC.g;
      const dz = bC.b - aC.b;
      const lenSq = dx * dx + dy * dy + dz * dz;
      if (lenSq < 1e-4) continue;
      const u = Math.min(1, Math.max(0, ((linR[idx]! - aC.r) * dx + (linG[idx]! - aC.g) * dy + (linB[idx]! - aC.b) * dz) / lenSq));
      const mixLab = linearRgbToOklab(aC.r + u * dx, aC.g + u * dy, aC.b + u * dz);
      const pL = den.L[idx]!;
      const pA = den.a[idx]!;
      const pB = den.b[idx]!;
      const distMix = Math.sqrt(oklabDistSq(pL, pA, pB, mixLab.L, mixLab.a, mixLab.b));
      if (distMix < 0.065) {
        const dA = oklabDistSq(pL, pA, pB, clusters[pairA]!.L, clusters[pairA]!.a, clusters[pairA]!.b);
        const dB = oklabDistSq(pL, pA, pB, clusters[pairB]!.L, clusters[pairB]!.a, clusters[pairB]!.b);
        labels[idx] = dA <= dB ? pairA : pairB;
      }
    }
  }
}

/** Merges tiny 4-connected regions smaller than `minArea` into their most-common bordering neighbor. */
function removeSmallSpecks(labels: Int32Array, width: number, height: number, minArea: number): void {
  if (minArea <= 1) return;
  const n = width * height;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);

  for (let start = 0; start < n; start += 1) {
    if (visited[start]!) continue;
    const lbl = labels[start]!;
    if (lbl < 0) {
      visited[start] = 1;
      continue;
    }

    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    visited[start] = 1;

    while (head < tail) {
      const idx = queue[head]!;
      head += 1;
      const x = idx % width;
      const y = (idx - x) / width;

      if (x > 0 && !visited[idx - 1] && labels[idx - 1] === lbl) {
        visited[idx - 1] = 1;
        queue[tail] = idx - 1;
        tail += 1;
      }
      if (x + 1 < width && !visited[idx + 1] && labels[idx + 1] === lbl) {
        visited[idx + 1] = 1;
        queue[tail] = idx + 1;
        tail += 1;
      }
      if (y > 0 && !visited[idx - width] && labels[idx - width] === lbl) {
        visited[idx - width] = 1;
        queue[tail] = idx - width;
        tail += 1;
      }
      if (y + 1 < height && !visited[idx + width] && labels[idx + width] === lbl) {
        visited[idx + width] = 1;
        queue[tail] = idx + width;
        tail += 1;
      }
    }

    if (tail >= minArea) continue;

    // Tally border neighbor labels (preferring any non-self neighbor).
    const counts = new Map<number, number>();
    let bestNeighbor = -1;
    let bestVotes = -1;
    for (let q = 0; q < tail; q += 1) {
      const idx = queue[q]!;
      const x = idx % width;
      const y = (idx - x) / width;
      const check = (nIdx: number) => {
        const nl = labels[nIdx]!;
        if (nl === lbl) return;
        const v = (counts.get(nl) ?? 0) + 1;
        counts.set(nl, v);
        if (v > bestVotes) {
          bestVotes = v;
          bestNeighbor = nl;
        }
      };
      if (x > 0) check(idx - 1);
      if (x + 1 < width) check(idx + 1);
      if (y > 0) check(idx - width);
      if (y + 1 < height) check(idx + width);
    }
    if (bestVotes > 0) {
      for (let q = 0; q < tail; q += 1) {
        labels[queue[q]!] = bestNeighbor;
      }
    }
  }
}
