/**
 * On-demand on-device mask preview overlay for held photos in Review Results and Check the Samples.
 *
 * Contract: runs ONLY when the person clicks "Step Mask" / "Margin Mask" on a card. Downscales the
 * source and masks to <= 320 px immediately so full-resolution buffers are dropped right away and
 * 1 px coral/amber contours stay crisp even on 12 MP+ originals. Writes zero History, mutates zero
 * documents, and uploads nothing.
 *
 * Chunk discipline: dynamically imported by UI cards; imports no runtime code from `capability/*`.
 */
import type { LocalMethodCapabilitySessionHandle, LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import {
  CAPABILITY_MASK_OVERLAP_HEX,
  CAPABILITY_MASK_OVERLAP_RGB,
  CAPABILITY_MASK_STEP_HEX,
  CAPABILITY_MASK_STEP_RGB,
} from './projectMethodMaskColors';
import { downscaleRgba, type RgbaPixels } from './RgbaView';

export {
  CAPABILITY_MASK_OVERLAP_HEX,
  CAPABILITY_MASK_OVERLAP_RGB,
  CAPABILITY_MASK_STEP_HEX,
  CAPABILITY_MASK_STEP_RGB,
};

const DEFAULT_MAX_EDGE = 320;
const PRODUCT_MASK_THRESHOLD = 128;
const OUTLINE_DARK_LUMINANCE_THRESHOLD = 85;

// 1 px exterior halo around mask edges: dark ink on light/grey/tan photos, crisp off-white on dark photos.
const OUTLINE_DARK = [18, 18, 22] as const;
const OUTLINE_LIGHT = [245, 245, 248] as const;

export interface CapabilityMaskPreviewResult {
  readonly pixels: RgbaPixels;
  readonly maskedPixels: number;
  readonly overlapPixels: number;
  readonly hasProductOverlap: boolean;
}

/**
 * Downscales a binary/uint8 mask to `(targetWidth, targetHeight)` using max-pooling over each
 * target cell so thin marks (like 2 px header strokes on 12 MP originals) never vanish.
 */
function downscaleMaskMaxPool(
  mask: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  targetWidth: number,
  targetHeight: number,
  threshold = 1,
): Uint8Array {
  const out = new Uint8Array(targetWidth * targetHeight);
  if (srcWidth === targetWidth && srcHeight === targetHeight) {
    for (let i = 0; i < out.length; i += 1) {
      out[i] = mask[i]! >= threshold ? 255 : 0;
    }
    return out;
  }
  const scaleX = srcWidth / targetWidth;
  const scaleY = srcHeight / targetHeight;
  for (let ty = 0; ty < targetHeight; ty += 1) {
    const sy0 = Math.min(srcHeight - 1, Math.floor(ty * scaleY));
    const sy1 = Math.max(sy0 + 1, Math.min(srcHeight, Math.ceil((ty + 1) * scaleY)));
    for (let tx = 0; tx < targetWidth; tx += 1) {
      const sx0 = Math.min(srcWidth - 1, Math.floor(tx * scaleX));
      const sx1 = Math.max(sx0 + 1, Math.min(srcWidth, Math.ceil((tx + 1) * scaleX)));
      let hit = 0;
      for (let sy = sy0; sy < sy1 && !hit; sy += 1) {
        const rowOffset = sy * srcWidth;
        for (let sx = sx0; sx < sx1; sx += 1) {
          if (mask[rowOffset + sx]! >= threshold) {
            hit = 255;
            break;
          }
        }
      }
      out[ty * targetWidth + tx] = hit;
    }
  }
  return out;
}

function isBoundary(mask: Uint8Array, width: number, height: number, x: number, y: number): boolean {
  if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return true;
  const idx = y * width + x;
  return mask[idx - 1] === 0
    || mask[idx + 1] === 0
    || mask[idx - width] === 0
    || mask[idx + width] === 0;
}

function hasMaskedNeighbor(mask: Uint8Array, width: number, height: number, x: number, y: number): boolean {
  const idx = y * width + x;
  return (x > 0 && mask[idx - 1]! > 0)
    || (x < width - 1 && mask[idx + 1]! > 0)
    || (y > 0 && mask[idx - width]! > 0)
    || (y < height - 1 && mask[idx + width]! > 0);
}

/**
 * Composites a `<= maxEdge` RGBA preview showing the step mask in coral (`#ff5a3c`) and any
 * overlap with the host foreground guard mask in amber (`#ffc400`). Darkens and desaturates the
 * underlying photo and draws a 1 px contrasting outline around mask edges so both hues stay
 * legible on white, grey, tan, and dark photographs.
 */
export function renderCapabilityMaskPreview(input: {
  readonly source: RgbaPixels;
  readonly mask: Uint8Array;
  readonly productMask?: { readonly width: number; readonly height: number; readonly alpha: Uint8Array } | null;
  readonly maxEdge?: number;
}): CapabilityMaskPreviewResult {
  const { source, mask, productMask, maxEdge = DEFAULT_MAX_EDGE } = input;
  const scaled = downscaleRgba(source, maxEdge);
  const { width, height } = scaled;
  const scaledMask = downscaleMaskMaxPool(mask, source.width, source.height, width, height, 1);
  const scaledProduct = productMask
    ? downscaleMaskMaxPool(productMask.alpha, productMask.width, productMask.height, width, height, PRODUCT_MASK_THRESHOLD)
    : null;

  const overlapMask = new Uint8Array(width * height);
  let maskedPixels = 0;
  let overlapPixels = 0;
  for (let i = 0; i < width * height; i += 1) {
    if (scaledMask[i]! > 0) {
      maskedPixels += 1;
      if (scaledProduct && scaledProduct[i]! > 0) {
        overlapMask[i] = 255;
        overlapPixels += 1;
      }
    }
  }

  const out = new Uint8Array(scaled.rgba.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const p = i * 4;
      const r = scaled.rgba[p]!;
      const g = scaled.rgba[p + 1]!;
      const b = scaled.rgba[p + 2]!;
      const a = scaled.rgba[p + 3]!;
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      // Strongly desaturate and compress brightness so warm/light photos never compete with coral or amber.
      const desatR = lum * 0.85 + r * 0.15;
      const desatG = lum * 0.85 + g * 0.15;
      const desatB = lum * 0.85 + b * 0.15;
      const darkR = Math.round(desatR * 0.45 + 10);
      const darkG = Math.round(desatG * 0.45 + 10);
      const darkB = Math.round(desatB * 0.45 + 10);

      if (overlapMask[i]! > 0) {
        if (isBoundary(overlapMask, width, height, x, y)) {
          out[p] = CAPABILITY_MASK_OVERLAP_RGB[0];
          out[p + 1] = CAPABILITY_MASK_OVERLAP_RGB[1];
          out[p + 2] = CAPABILITY_MASK_OVERLAP_RGB[2];
        } else {
          out[p] = Math.round(darkR * 0.22 + CAPABILITY_MASK_OVERLAP_RGB[0] * 0.78);
          out[p + 1] = Math.round(darkG * 0.22 + CAPABILITY_MASK_OVERLAP_RGB[1] * 0.78);
          out[p + 2] = Math.round(darkB * 0.22 + CAPABILITY_MASK_OVERLAP_RGB[2] * 0.78);
        }
        out[p + 3] = 255;
      } else if (scaledMask[i]! > 0) {
        if (isBoundary(scaledMask, width, height, x, y)) {
          out[p] = CAPABILITY_MASK_STEP_RGB[0];
          out[p + 1] = CAPABILITY_MASK_STEP_RGB[1];
          out[p + 2] = CAPABILITY_MASK_STEP_RGB[2];
        } else {
          out[p] = Math.round(darkR * 0.25 + CAPABILITY_MASK_STEP_RGB[0] * 0.75);
          out[p + 1] = Math.round(darkG * 0.25 + CAPABILITY_MASK_STEP_RGB[1] * 0.75);
          out[p + 2] = Math.round(darkB * 0.25 + CAPABILITY_MASK_STEP_RGB[2] * 0.75);
        }
        out[p + 3] = 255;
      } else if (hasMaskedNeighbor(scaledMask, width, height, x, y)) {
        const outline = a >= 128 && lum < OUTLINE_DARK_LUMINANCE_THRESHOLD ? OUTLINE_LIGHT : OUTLINE_DARK;
        out[p] = outline[0];
        out[p + 1] = outline[1];
        out[p + 2] = outline[2];
        out[p + 3] = 255;
      } else {
        out[p] = darkR;
        out[p + 1] = darkG;
        out[p + 2] = darkB;
        out[p + 3] = a;
      }
    }
  }

  return {
    pixels: { width, height, rgba: out },
    maskedPixels,
    overlapPixels,
    hasProductOverlap: overlapPixels > 0,
  };
}

/**
 * Executes a single bound mask capability in an already-open sandbox session and renders its
 * downscaled overlay on-device. When `includeProductOverlap` is true, highlights overlap with the
 * host classical foreground guard mask in amber.
 */
export async function computeCapabilityMaskPreviewForPhoto(input: {
  readonly source: LocalMethodSource;
  readonly session: LocalMethodCapabilitySessionHandle;
  readonly includeProductOverlap?: boolean;
  readonly maxEdge?: number;
}): Promise<CapabilityMaskPreviewResult | null> {
  const { source, session: handle, includeProductOverlap = false, maxEdge = DEFAULT_MAX_EDGE } = input;
  const executed = await handle.session.executePhoto(
    {
      width: source.width,
      height: source.height,
      rgba: source.rgba,
    },
    handle.setSummary,
  );
  if (executed.result.kind !== 'exclusion-mask' && executed.result.kind !== 'subject-mask') {
    return null;
  }
  let productMask: { readonly width: number; readonly height: number; readonly alpha: Uint8Array } | null = null;
  if (includeProductOverlap) {
    const classical = deriveClassicalSubject({ width: source.width, height: source.height, rgba: source.rgba });
    if (classical.workingAlpha) {
      productMask = {
        width: classical.working.width,
        height: classical.working.height,
        alpha: classical.workingAlpha,
      };
    }
  }
  return renderCapabilityMaskPreview({
    source: { width: source.width, height: source.height, rgba: source.rgba },
    mask: executed.result.mask,
    productMask,
    maxEdge,
  });
}
