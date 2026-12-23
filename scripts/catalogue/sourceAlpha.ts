/**
 * What a photo with its own transparency looks like. The colour under a fully transparent pixel is whatever the
 * exporting program left there (black, white, the old backdrop, smeared edge colours, a removed caption): nobody ever
 * saw it, so no cutout, measure or model may read it.
 */
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

/** Whether straight RGBA has both visible and (partly) transparent pixels. */
export function detectAlphaInput(rgba: Uint8Array): boolean {
  let hasOpaque = false, hasTransparent = false;
  for (let p = 3; p < rgba.length; p += 4) {
    const a = rgba[p]!;
    if (a > 0) hasOpaque = true;
    if (a < 255) hasTransparent = true;
    if (hasOpaque && hasTransparent) return true;
  }
  return false;
}

/**
 * The visible picture over a plain backdrop, as opaque RGBA. Mixed in linear light because the renderer unmixes the
 * edge in linear light: an sRGB mix came back up to 20 levels off on a wide soft edge.
 */
export function flattenStraightAlphaOverColor(rgba: Uint8Array, backdrop: readonly [number, number, number]): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let p = 0; p < rgba.length; p += 4) {
    const alpha = rgba[p + 3]!;
    for (let c = 0; c < 3; c += 1) {
      out[p + c] = alpha === 255 ? rgba[p + c]! : alpha === 0 ? backdrop[c]!
        : encodeLinear((SRGB8_TO_LINEAR[rgba[p + c]!]! * alpha + SRGB8_TO_LINEAR[backdrop[c]!]! * (255 - alpha)) / 255);
    }
    out[p + 3] = 255;
  }
  return out;
}

/**
 * Straight pixels of a decode that came back only as a bitmap (a PNG with an Exif chunk, a WebP), when it has
 * transparency; null for an opaque one, whose pixels are read back from the compositor.
 */
export function readTransparentBitmap(bitmap: TexImageSource, width: number, height: number): { width: number; height: number; data: Uint8Array } | null {
  const context = new OffscreenCanvas(width, height).getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!context) throw new Error('An sRGB decode surface is unavailable in this browser.');
  // `openImageFile` gives a bitmap or a canvas here; its ImageData arm always comes with `pixels`.
  context.drawImage(bitmap as CanvasImageSource, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height, { colorSpace: 'srgb' });
  const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return detectAlphaInput(rgba) ? { width, height, data: rgba } : null;
}
