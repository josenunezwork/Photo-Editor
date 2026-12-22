// The caller's own output size for `marketplace:batch` (--size, --no-upscale, --upscale). The profile handed to the
// checker carries the same size, so a photo is judged at the size it was made, not at the marketplace's.
import type { LayoutTransform, MarketplaceProfile } from '@/lib/marketplace';

import type { BatchArgs } from './args';

interface Size { readonly width: number; readonly height: number }

/** Enlarging is off with a supplied mask unless the caller names a size or asks for it. */
export function upscaleAllowed(args: Pick<BatchArgs, 'maskDir' | 'size' | 'upscale'>): boolean {
  return args.upscale ?? (args.maskDir === null || Boolean(args.size));
}

export function sizedProfile(profile: MarketplaceProfile, args: Pick<BatchArgs, 'maskDir' | 'size' | 'upscale'>): MarketplaceProfile {
  const enlarge = upscaleAllowed(args), size = args.size;
  if (enlarge && !size) return profile;
  const canvas = size ?? profile.exportCanvas;
  return {
    ...profile,
    exportCanvas: canvas,
    adaptiveCanvas: !enlarge,
    size: { minLongest: null, recommendedLongest: null, exact: enlarge ? canvas : null },
    square: canvas.width === canvas.height ? profile.square : 'none',
    // chooseExportCanvas shrinks the canvas until the product is enlarged by no more than this.
    ...(enlarge ? {} : { subject: { ...profile.subject, enlargementWarn: 1 } }),
  };
}

/** Whole-pixel placement at scale 1, so every product pixel is copied rather than resampled. */
export function nativeTransform(transform: LayoutTransform): LayoutTransform {
  if (transform.scale < 1 - 4 / Math.max(transform.canvas.width, transform.canvas.height)) return transform;
  const { canvas, placedBox, scale } = transform;
  const box = { x: (placedBox.left - transform.translateX) / scale, y: (placedBox.top - transform.translateY) / scale,
    width: (placedBox.right - placedBox.left) / scale, height: (placedBox.bottom - placedBox.top) / scale };
  const translateX = Math.round((canvas.width - box.width) / 2 - box.x), translateY = Math.round((canvas.height - box.height) / 2 - box.y);
  return { ...transform, scale: 1, translateX, translateY, placedBox: { left: box.x + translateX, top: box.y + translateY,
    right: box.x + box.width + translateX, bottom: box.y + box.height + translateY } };
}

/**
 * Mean channel difference between the picture and its JPEG above which the file is not that picture: over the whole
 * canvas, and over any one 16 px block, so that a spoiled patch of the product is not averaged away.
 */
const ENCODE_DIFFERENCE_MAX = 3, ENCODE_BLOCK_DIFFERENCE_MAX = 24, BLOCK = 16;

/** The checker reads the finished picture before JPEG rounding, so the file is compared with it here, before it is written. */
export function assertEncodedFaithfully(rgba: Uint8Array, decoded: Uint8Array, width: number): void {
  let total = 0, worst = rgba.length === decoded.length ? 0 : Infinity;
  const columns = Math.ceil(width / BLOCK), height = rgba.length / 4 / width;
  for (let top = 0; top < height && worst < Infinity; top += BLOCK) {
    const sums = new Float64Array(columns), rows = Math.min(BLOCK, height - top);
    for (let p = top * width * 4, x = 0; p < (top + rows) * width * 4; p += 4) {
      sums[x >> 4]! += Math.abs(rgba[p]! - decoded[p]!) + Math.abs(rgba[p + 1]! - decoded[p + 1]!) + Math.abs(rgba[p + 2]! - decoded[p + 2]!);
      if (++x === width) x = 0;
    }
    for (let i = 0; i < columns; i++) {
      total += sums[i]!;
      worst = Math.max(worst, sums[i]! / (Math.min(BLOCK, width - i * BLOCK) * rows * 3));
    }
  }
  if (worst > ENCODE_BLOCK_DIFFERENCE_MAX || total / (rgba.length / 4 * 3) > ENCODE_DIFFERENCE_MAX) {
    throw new Error('encode-failed: the written file differs from the finished picture');
  }
}

export function parseSize(text: string): Size | null {
  const match = /^(\d{1,5})(?:x(\d{1,5}))?$/u.exec(text);
  if (!match) return null;
  const width = Number(match[1]), height = Number(match[2] ?? match[1]);
  return width >= 64 && height >= 64 && width <= 10_000 && height <= 10_000 && width * height <= 64_000_000 ? { width, height } : null;
}
