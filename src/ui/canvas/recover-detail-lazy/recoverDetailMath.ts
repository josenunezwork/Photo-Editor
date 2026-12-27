import { resampleBilinearUncached } from '@/lib/bilinearResample';
import type { SelectionEditCoverage } from '@/ui/canvas/pixelOps/coverage';

export const RECOVER_DETAIL_MIN_STRENGTH = 0;
export const RECOVER_DETAIL_MAX_STRENGTH = 130;
export const RECOVER_DETAIL_DEFAULT_STRENGTH = 100;
/** Photos larger than this preview at `PREVIEW_MAX_EDGE` so uploads never stall the window; Apply still uses full size. */
export const RECOVER_DETAIL_FULL_PREVIEW_EDGE = 2560;
export const RECOVER_DETAIL_PREVIEW_MAX_EDGE = 1536;

/** Maps the Strength slider (0..130%) onto the found blur's base amount so 100% equals Ask. */
export function recoverDetailAmount(baseAmount: number, strengthPercent: number): number {
  const clamped = Math.max(RECOVER_DETAIL_MIN_STRENGTH, Math.min(RECOVER_DETAIL_MAX_STRENGTH, strengthPercent));
  return baseAmount * (clamped / 100);
}

/**
 * Merges `filtered` with `original` in place inside `filtered`, matching `mergeInsideSelection`
 * byte-for-byte without allocating a second full-layer copy of `original`.
 */
export function mergeInsideSelectionInPlace(
  original: Uint8ClampedArray,
  filtered: Uint8ClampedArray,
  width: number,
  height: number,
  coverage: SelectionEditCoverage,
): Uint8ClampedArray {
  const { rect, bytes } = coverage;
  const rowBytes = width * 4;
  if (rect.y > 0) filtered.set(original.subarray(0, rect.y * rowBytes), 0);
  const afterY = rect.y + rect.h;
  if (afterY < height) filtered.set(original.subarray(afterY * rowBytes, height * rowBytes), afterY * rowBytes);
  const leftBytes = rect.x * 4;
  const rightX = rect.x + rect.w;
  const rightBytes = (width - rightX) * 4;
  for (let y = 0; y < rect.h; y += 1) {
    const rowStart = (rect.y + y) * rowBytes;
    if (leftBytes > 0) filtered.set(original.subarray(rowStart, rowStart + leftBytes), rowStart);
    if (rightBytes > 0) {
      const rightStart = rowStart + rightX * 4;
      filtered.set(original.subarray(rightStart, rightStart + rightBytes), rightStart);
    }
    if (!bytes) continue;
    const start = rowStart + leftBytes;
    for (let x = 0; x < rect.w; x += 1) {
      const share = bytes[y * rect.w + x]! / 255;
      const at = start + x * 4;
      if (share === 0) {
        filtered[at] = original[at]!;
        filtered[at + 1] = original[at + 1]!;
        filtered[at + 2] = original[at + 2]!;
        filtered[at + 3] = original[at + 3]!;
        continue;
      }
      if (share === 1) continue;
      const before = original[at + 3]! * (1 - share);
      const after = filtered[at + 3]! * share;
      const alpha = before + after;
      const mix = alpha > 0 ? after / alpha : share;
      for (let channel = 0; channel < 3; channel += 1) {
        filtered[at + channel] = original[at + channel]! * (1 - mix) + filtered[at + channel]! * mix;
      }
      filtered[at + 3] = alpha;
    }
  }
  return filtered;
}

/** Downsamples a large result for instant GPU preview upload; smaller photos stay full size. */
export function downsamplePreviewRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  maxEdge = RECOVER_DETAIL_PREVIEW_MAX_EDGE,
): Readonly<{ width: number; height: number; data: Uint8ClampedArray }> {
  const longEdge = Math.max(width, height);
  if (longEdge <= maxEdge) return { width, height, data };
  const scale = maxEdge / longEdge;
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));
  return resampleBilinearUncached({ width, height, data }, targetWidth, targetHeight);
}
