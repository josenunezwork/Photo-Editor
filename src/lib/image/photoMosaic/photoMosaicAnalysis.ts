/**
 * Perceptual OKLab conversion, saliency-guided smart cropping, and 3×3 spatial tile descriptors.
 *
 * Choosing tiles by 3×3 spatial OKLab fields (27 values per tile) instead of a single average color
 * lets diagonal edges, facial features, horizons, and crisp logo shapes read clearly from afar even
 * with light photographic tinting.
 */

import { srgbToLinearChannel } from '@/lib/color/color';

import { computeCoverCropRect, isInsidePointyHex, tileShapeAspect } from './photoMosaicGeometry';
import type { MosaicTargetTile, MosaicTileCell, MosaicTileShape } from './photoMosaicTypes';

/** Neutral mid-gray matte used to composite transparent source pixels so transparent PNGs never match as pitch black. */
const TRANSPARENT_MATTE = 128;

/** Precomputed sRGB byte (0..255) -> linear light [0..1] lookup table built from the shared sRGB transfer function. */
const SRGB_TO_LINEAR = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    lut[i] = srgbToLinearChannel(i / 255);
  }
  return lut;
})();

/** Converts sRGB 8-bit channels to Björn Ottosson's perceptual OKLab `[L, a, b]`. */
export function srgbBytesToOklab(rByte: number, gByte: number, bByte: number, out: Float32Array, offset: number): void {
  const r = SRGB_TO_LINEAR[rByte & 255]!;
  const g = SRGB_TO_LINEAR[gByte & 255]!;
  const b = SRGB_TO_LINEAR[bByte & 255]!;

  const l3 = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m3 = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s3 = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  out[offset] = 0.2104542553 * l3 + 0.7936177850 * m3 - 0.0040720468 * s3;
  out[offset + 1] = 1.9779984951 * l3 - 2.4285922050 * m3 + 0.4505937099 * s3;
  out[offset + 2] = 0.0259040371 * l3 + 0.7827717662 * m3 - 0.8086757660 * s3;
}

/** Reads an sRGB channel triple composited over neutral gray when RGBA alpha is below 255. */
function readMattedRgb(
  pixels: Uint8Array,
  offset: number,
  channels: 3 | 4,
): readonly [number, number, number] {
  const r = pixels[offset]!;
  const g = pixels[offset + 1]!;
  const b = pixels[offset + 2]!;
  if (channels !== 4) return [r, g, b];
  const a = pixels[offset + 3]!;
  if (a >= 255) return [r, g, b];
  if (a <= 0) return [TRANSPARENT_MATTE, TRANSPARENT_MATTE, TRANSPARENT_MATTE];
  const af = a / 255;
  const inv = 1 - af;
  return [
    Math.round(r * af + TRANSPARENT_MATTE * inv),
    Math.round(g * af + TRANSPARENT_MATTE * inv),
    Math.round(b * af + TRANSPARENT_MATTE * inv),
  ];
}

/**
 * Finds the most visually meaningful cover-crop focus `(cropX, cropY)` in `[0, 1]` for an RGB/RGBA image.
 * Combines local edge/detail energy, color distinctiveness against the photo border, a mild upper-center
 * portrait prior (so heads are not clipped), and a gentle skin-chroma interest cue.
 */
export function findSmartCropFocus(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: 3 | 4,
  targetAspect: number,
): { readonly cropX: number; readonly cropY: number } {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const srcAspect = safeW / safeH;

  // When aspect ratios already nearly match, the whole photo is visible and center is exact.
  if (Math.abs(srcAspect - targetAspect) < 0.04 || safeW < 6 || safeH < 6) {
    return { cropX: 0.5, cropY: 0.5 };
  }

  // Estimate border background RGB so foreground subjects stand out strongly.
  let br = 0;
  let bg = 0;
  let bb = 0;
  let borderCount = 0;
  for (let x = 0; x < safeW; x += 1) {
    const [tr, tg, tb] = readMattedRgb(pixels, x * channels, channels);
    const [bor, bog, bob] = readMattedRgb(pixels, ((safeH - 1) * safeW + x) * channels, channels);
    br += tr + bor;
    bg += tg + bog;
    bb += tb + bob;
    borderCount += 2;
  }
  for (let y = 1; y < safeH - 1; y += 1) {
    const [lr, lg, lb] = readMattedRgb(pixels, (y * safeW) * channels, channels);
    const [rr, rg, rb] = readMattedRgb(pixels, (y * safeW + safeW - 1) * channels, channels);
    br += lr + rr;
    bg += lg + rg;
    bb += lb + rb;
    borderCount += 2;
  }
  const invBorder = 1 / Math.max(1, borderCount);
  br *= invBorder;
  bg *= invBorder;
  bb *= invBorder;

  // Precompute luma and per-pixel interest energy.
  const n = safeW * safeH;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const [r, g, b] = readMattedRgb(pixels, i * channels, channels);
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  const energy = new Float32Array(n);
  for (let y = 0; y < safeH; y += 1) {
    const ny = (y + 0.5) / safeH;
    // Slight upper-center prior favors faces and subjects near the upper third.
    const yPrior = 1 + 0.35 * Math.exp(-((ny - 0.42) * (ny - 0.42)) / 0.14);
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(safeH - 1, y + 1);
    for (let x = 0; x < safeW; x += 1) {
      const idx = y * safeW + x;
      const [r, g, b] = readMattedRgb(pixels, idx * channels, channels);

      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(safeW - 1, x + 1);
      const gx = luma[y * safeW + x1]! - luma[y * safeW + x0]!;
      const gy = luma[y1 * safeW + x]! - luma[y0 * safeW + x]!;
      const grad = Math.hypot(gx, gy) / 255;

      const borderDiff = (Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb)) / (3 * 255);
      const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

      // Gentle skin-tone prior in upper 65% of the frame helps keep portraits framed on faces.
      const skinCue = ny < 0.65 && r > 75 && g > 40 && b > 25 && r > g && g > b && (r - b) > 15 && (r - g) < 110 ? 0.32 : 0;

      const nx = (x + 0.5) / safeW;
      const xPrior = 1 + 0.22 * Math.exp(-((nx - 0.5) * (nx - 0.5)) / 0.18);

      energy[idx] = (grad * 1.45 + borderDiff * 0.95 + sat * 0.25 + skinCue) * xPrior * yPrior;
    }
  }

  // Evaluate 9 candidate crop windows along the excess axis via prefix sums for exact O(1) window scoring.
  const stride = safeW + 1;
  const integral = new Float64Array(stride * (safeH + 1));
  for (let y = 0; y < safeH; y += 1) {
    let rowSum = 0;
    const rowOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < safeW; x += 1) {
      rowSum += energy[y * safeW + x]!;
      integral[rowOff + x + 1] = integral[prevOff + x + 1]! + rowSum;
    }
  }

  const boxSum = (x0: number, y0: number, x1: number, y1: number): number => {
    const cx0 = Math.max(0, Math.min(safeW, Math.floor(x0)));
    const cy0 = Math.max(0, Math.min(safeH, Math.floor(y0)));
    const cx1 = Math.max(cx0 + 1, Math.min(safeW, Math.ceil(x1)));
    const cy1 = Math.max(cy0 + 1, Math.min(safeH, Math.ceil(y1)));
    return (
      integral[cy1 * stride + cx1]!
      - integral[cy0 * stride + cx1]!
      - integral[cy1 * stride + cx0]!
      + integral[cy0 * stride + cx0]!
    );
  };

  let bestScore = -1;
  let bestX = 0.5;
  let bestY = 0.5;
  const steps = 9;
  const slideHorizontal = srcAspect > targetAspect;

  for (let s = 0; s < steps; s += 1) {
    const t = s / (steps - 1);
    const candidateX = slideHorizontal ? t : 0.5;
    const candidateY = slideHorizontal ? 0.5 : t;
    const rect = computeCoverCropRect(safeW, safeH, targetAspect, candidateX, candidateY);
    // Evaluate both whole-window energy and inner-60% subject framing bonus.
    const total = boxSum(rect.sx, rect.sy, rect.sx + rect.sw, rect.sy + rect.sh);
    const inner = boxSum(
      rect.sx + rect.sw * 0.2,
      rect.sy + rect.sh * 0.16,
      rect.sx + rect.sw * 0.8,
      rect.sy + rect.sh * 0.78,
    );
    const score = total + inner * 0.6;
    if (score > bestScore) {
      bestScore = score;
      bestX = (rect.sx + rect.sw * 0.5) / safeW;
      bestY = (rect.sy + rect.sh * 0.5) / safeH;
    }
  }

  return { cropX: bestX, cropY: bestY };
}

/**
 * Computes the 3×3 spatial OKLab descriptor (27 floats) and optional 3×3 sRGB means (27 bytes)
 * inside a rectangular region of an RGB/RGBA buffer.
 */
export function compute3x3RegionDescriptor(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: 3 | 4,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  isHex: boolean,
): { readonly oklab3x3: Float32Array; readonly srgb3x3: Uint8Array; readonly detailWeight: number } {
  const oklab3x3 = new Float32Array(27);
  const srgb3x3 = new Uint8Array(27);
  const tmp = new Float32Array(3);

  const sumR = new Float64Array(9);
  const sumG = new Float64Array(9);
  const sumB = new Float64Array(9);
  const sumL = new Float64Array(9);
  const sumA = new Float64Array(9);
  const sumOkB = new Float64Array(9);
  const counts = new Float64Array(9);

  // Sample an evenly spaced 12×12 grid inside the tile region for fast, scale-invariant integration.
  const samples = 12;
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);

  for (let py = 0; py < samples; py += 1) {
    const v = (py + 0.5) / samples;
    const uy = v * 2 - 1;
    const gy = Math.min(2, Math.floor(v * 3));
    const iy = Math.max(0, Math.min(maxY, Math.floor(sy + v * sh)));
    for (let px = 0; px < samples; px += 1) {
      const u = (px + 0.5) / samples;
      const ux = u * 2 - 1;
      if (isHex && !isInsidePointyHex(ux, uy)) continue;
      const gx = Math.min(2, Math.floor(u * 3));
      const ix = Math.max(0, Math.min(maxX, Math.floor(sx + u * sw)));
      const cell = gy * 3 + gx;
      const off = (iy * width + ix) * channels;
      const [r, g, b] = readMattedRgb(pixels, off, channels);
      srgbBytesToOklab(r, g, b, tmp, 0);
      sumR[cell] = sumR[cell]! + r;
      sumG[cell] = sumG[cell]! + g;
      sumB[cell] = sumB[cell]! + b;
      sumL[cell] = sumL[cell]! + tmp[0]!;
      sumA[cell] = sumA[cell]! + tmp[1]!;
      sumOkB[cell] = sumOkB[cell]! + tmp[2]!;
      counts[cell] = counts[cell]! + 1;
    }
  }

  let meanL = 0;
  let meanA = 0;
  let meanB = 0;
  for (let c = 0; c < 9; c += 1) {
    const cnt = Math.max(1, counts[c]!);
    const L = sumL[c]! / cnt;
    const a = sumA[c]! / cnt;
    const okB = sumOkB[c]! / cnt;
    const o = c * 3;
    oklab3x3[o] = L;
    oklab3x3[o + 1] = a;
    oklab3x3[o + 2] = okB;
    srgb3x3[o] = Math.round(sumR[c]! / cnt);
    srgb3x3[o + 1] = Math.round(sumG[c]! / cnt);
    srgb3x3[o + 2] = Math.round(sumB[c]! / cnt);
    meanL += L;
    meanA += a;
    meanB += okB;
  }

  meanL /= 9;
  meanA /= 9;
  meanB /= 9;

  // Internal variance across the 9 sub-cells measures edge/feature complexity inside the tile.
  let variance = 0;
  for (let c = 0; c < 9; c += 1) {
    const o = c * 3;
    const dL = oklab3x3[o]! - meanL;
    const da = oklab3x3[o + 1]! - meanA;
    const db = oklab3x3[o + 2]! - meanB;
    variance += dL * dL * 2.0 + da * da + db * db;
  }

  return { oklab3x3, srgb3x3, detailWeight: Math.sqrt(variance / 9) };
}

/**
 * Analyzes one source photo thumbnail for a chosen mosaic tile shape:
 * computes its smart saliency crop focus and its 3×3 OKLab descriptor over that crop.
 */
export function analyzeSourceThumbnail(
  rgbOrRgba: Uint8Array,
  width: number,
  height: number,
  channels: 3 | 4,
  shape: MosaicTileShape,
): { readonly cropX: number; readonly cropY: number; readonly oklab3x3: Float32Array } {
  const aspect = tileShapeAspect(shape);
  const { cropX, cropY } = findSmartCropFocus(rgbOrRgba, width, height, channels, aspect);
  const rect = computeCoverCropRect(width, height, aspect, cropX, cropY);
  const { oklab3x3 } = compute3x3RegionDescriptor(
    rgbOrRgba,
    width,
    height,
    channels,
    rect.sx,
    rect.sy,
    rect.sw,
    rect.sh,
    shape === 'hexagon',
  );
  return { cropX, cropY, oklab3x3 };
}

/** Extracts 3×3 OKLab + sRGB descriptors for every tile cell of the target picture. */
export function extractTargetTileDescriptors(
  targetRgba: Uint8Array,
  targetWidth: number,
  targetHeight: number,
  cells: readonly MosaicTileCell[],
  shape: MosaicTileShape,
): MosaicTargetTile[] {
  const isHex = shape === 'hexagon';
  const result: MosaicTargetTile[] = new Array(cells.length);
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i]!;
    const { oklab3x3, srgb3x3, detailWeight } = compute3x3RegionDescriptor(
      targetRgba,
      targetWidth,
      targetHeight,
      4,
      cell.x * targetWidth,
      cell.y * targetHeight,
      cell.w * targetWidth,
      cell.h * targetHeight,
      isHex,
    );
    result[i] = { cell, oklab3x3, srgb3x3, detailWeight };
  }
  return result;
}
