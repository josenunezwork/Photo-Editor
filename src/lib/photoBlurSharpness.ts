/**
 * Shared sharpness, patch selection, blur rounding, and grain-preserving deblur helpers used by
 * both Ask ("make it sharp") and Filter ▸ Sharp and Soft ▸ Recover Detail….
 *
 * Pure leaf module with zero runtime imports so Ask, Recover Detail, and the Recover Detail worker
 * can share exact behavior without pulling Ask's rules chunk into menu code or workers.
 */
import type { PhotoBlur } from './photoBlurShape';

/** How a photo's blur is to be undone. `heldBack`: by less than was read. */
export type BlurToUndo = Readonly<{ blur: PhotoBlur; amount: number; heldBack: boolean }>;

export type SharpnessPixels = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

export interface SharpestCellRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Six parts say how sharp the photo is; which way it is blurred takes edges in every direction, so more of them. */
export const BLUR_PART_SIZE = 256;
export const SHARPNESS_PARTS = 6;
export const BLUR_PARTS = 12;
export const BLUR_SMALL_EDGE = 256;

/** Ask's full-strength scale factor for a soft photo (maps amount 1.0 -> 900 permille). */
export const SOFT_SHARPEN_PERMILLE = 900;

/** Noisy-photo 2-step grain-preserving deblur parameters shared by Ask and Recover Detail. */
export const NOISY_DEBLUR_DENOISE_H = 32;
export const NOISY_DEBLUR_AMOUNT_SCALE = 0.8;

/** A step between two pixels counts as an edge from here on, and a whole edge from there on, in steps of 255. */
const LEAST_STEP = 6;
const LEAST_EDGE = 25;
const LEAST_EDGES = 60;

/** History steps that undid a blur. While one of them stands, what is left of the blur is not undone again: that draws rims. */
export const BLUR_UNDONE_BY = new WeakSet<object>();

/**
 * How sharp the sharpest things in the photo are: the share of a whole edge that its steepest pixel step makes, read from
 * parts of the photo at full size. A blurred background does not count against a photo, because only the best tenth of
 * the strong edges speaks. Null without edges to read.
 */
export function readPhotoSharpness(parts: readonly SharpnessPixels[]): number | null {
  const edges: { share: number; whole: number }[] = [];
  for (const { width, height, data } of parts) {
    const tone = Float32Array.from(
      { length: width * height },
      (_, i) => 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!,
    );
    for (const [step, line, lines, length] of [[1, width, height, width], [width, 1, width, height]] as const) {
      for (let l = 1; l < lines - 1; l += 2) {
        for (let t = 5; t < length - 5; t += 1) {
          const i = l * line + t * step;
          const at = (offset: number) => tone[i + offset * step]!;
          const own = at(1) - at(0);
          const size = Math.abs(own);
          if (size < LEAST_STEP || size < Math.abs(at(0) - at(-1)) || size <= Math.abs(at(2) - at(1))) continue;
          let from = 0;
          let to = 1;
          while (from > -4 && (at(from) - at(from - 1)) * own > 0) from -= 1;
          while (to < 5 && (at(to + 1) - at(to)) * own > 0) to += 1;
          const whole = Math.abs(at(to) - at(from));
          if (whole > LEAST_EDGE) edges.push({ share: size / whole, whole });
        }
      }
    }
  }
  if (edges.length < LEAST_EDGES) return null;
  edges.sort((a, b) => b.whole - a.whole);
  const strong = edges
    .slice(0, Math.max(LEAST_EDGES, Math.floor(edges.length * 0.4)))
    .map(({ share }) => share)
    .sort((a, b) => a - b);
  return strong[Math.floor(strong.length * 0.9)]!;
}

/** Picks the twelve 256 px cells with the strongest edges from a small sample of the photo. */
export function sharpestCellRects(
  small: SharpnessPixels,
  sourceWidth: number,
  sourceHeight: number,
): SharpestCellRect[] {
  const width = Math.min(BLUR_PART_SIZE, sourceWidth);
  const height = Math.min(BLUR_PART_SIZE, sourceHeight);
  const columns = Math.max(1, Math.floor(sourceWidth / width));
  const rows = Math.max(1, Math.floor(sourceHeight / height));
  const strength = new Float64Array(columns * rows);
  for (let y = 0; y + 1 < small.height; y += 1) {
    for (let x = 0; x + 1 < small.width; x += 1) {
      const i = (y * small.width + x) * 4 + 1;
      const step = Math.max(
        Math.abs(small.data[i + 4]! - small.data[i]!),
        Math.abs(small.data[i + small.width * 4]! - small.data[i]!),
      );
      const cell = Math.min(rows - 1, Math.floor((((y + 0.5) / small.height) * sourceHeight) / height)) * columns
        + Math.min(columns - 1, Math.floor((((x + 0.5) / small.width) * sourceWidth) / width));
      strength[cell] = strength[cell]! + step * step;
    }
  }
  return Array.from(strength.keys())
    .sort((a, b) => strength[b]! - strength[a]!)
    .slice(0, BLUR_PARTS)
    .map((cell) => ({
      x: (cell % columns) * width,
      y: Math.floor(cell / columns) * height,
      width,
      height,
    }));
}

export interface EncodedBlurToUndo {
  readonly scalePermille: number;
  readonly blurMilliPixels: number;
  readonly blurDegrees?: number;
  readonly blurHeldBack?: 1;
}

/** Encodes a detected blur into integer milli-pixels / permille fields for Ask operations and normalization. */
export function encodeBlurToUndo(found: BlurToUndo): EncodedBlurToUndo {
  const { blur, amount, heldBack } = found;
  return {
    scalePermille: Math.round(SOFT_SHARPEN_PERMILLE * amount),
    blurMilliPixels: Math.round((blur.kind === 'disk' ? blur.radius : blur.length) * 1000),
    ...(blur.kind === 'smear' ? { blurDegrees: ((Math.round(blur.degrees) % 180) + 180) % 180 } : {}),
    ...(heldBack ? { blurHeldBack: 1 as const } : {}),
  };
}

/** Decodes integer blur fields back into a `BlurToUndo`, or null when they only draw edges harder. */
export function decodeBlurToUndo(input: Readonly<{
  scalePermille: number;
  blurMilliPixels?: number;
  blurDegrees?: number;
  blurHeldBack?: 1;
}>): BlurToUndo | null {
  if (!input.blurMilliPixels || input.scalePermille <= 0) return null;
  const size = input.blurMilliPixels / 1000;
  return {
    blur: input.blurDegrees === undefined
      ? { kind: 'disk', radius: size }
      : { kind: 'smear', length: size, degrees: input.blurDegrees },
    amount: Math.min(1.3, input.scalePermille / SOFT_SHARPEN_PERMILLE),
    heldBack: input.blurHeldBack === 1,
  };
}

/** Rounds a detected blur identically to Ask's encode/decode round trip so both run on identical parameters. */
export function normalizeBlurToUndo(found: BlurToUndo): BlurToUndo {
  return decodeBlurToUndo(encodeBlurToUndo(found)) ?? found;
}

/** Denoise worker parameters for the clean-copy pre-pass on noisy/grainy photos. */
export function noisyDeblurDenoiseParams(
  grainy: boolean,
  h: number = NOISY_DEBLUR_DENOISE_H,
): Readonly<{ patchRadius: number; searchRadius: number; h: number }> {
  return grainy
    ? { patchRadius: 4, searchRadius: 7, h }
    : { patchRadius: 2, searchRadius: 5, h };
}

/**
 * Applies only what deblurring changed on a denoised copy back onto the original grainy pixels.
 * Passing `deblurred` as `target` updates in place without allocating an extra full-photo buffer.
 */
export function applyGrainPreservedDelta(
  original: Uint8Array | Uint8ClampedArray,
  clean: Uint8Array | Uint8ClampedArray,
  deblurred: Uint8Array | Uint8ClampedArray,
  target: Uint8ClampedArray = new Uint8ClampedArray(original.length),
): Uint8ClampedArray {
  for (let i = 0; i < target.length; i += 1) {
    target[i] = original[i]! + deblurred[i]! - clean[i]!;
  }
  return target;
}
