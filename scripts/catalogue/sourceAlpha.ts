// Fully transparent pixels can hold hidden RGB (old backdrop, removed captions) that nobody saw.
// No cutout, measurement, or model may read them.
import { deriveLocalSubjectEvidence, SOURCE_CUTOUT_TRANSPARENT_ALPHA, sourceHasTransparentExterior, TRIMMED_CUTOUT_MIN_CLEAR_CORNERS } from '@/lib/automation/generalImage/methodLocalSubject';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { solidSourceAlpha } from '@/lib/selection/sourceAlphaCoverage';

export function hasTransparency(rgba: Uint8Array): boolean {
  for (let p = 3; p < rgba.length; p += 4) if (rgba[p] !== 255) return true;
  return false;
}

export function isCutoutPhoto(rgba: Uint8Array): boolean {
  if (!sourceHasTransparentExterior(rgba)) return false;
  for (let p = 3; p < rgba.length; p += 4) if (rgba[p]! > SOURCE_CUTOUT_TRANSPARENT_ALPHA) return true;
  return false;
}

/**
 * The visible picture over a plain backdrop, as opaque RGBA. Mixed in linear light because the renderer unmixes the
 * edge in linear light: an sRGB mix came back up to 20 levels off on a wide soft edge.
 */
export function flattenStraightAlphaOverColor(rgba: Uint8Array, backdrop: readonly [number, number, number]): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let p = 0; p < rgba.length; p += 4) {
    const alpha = solidSourceAlpha(rgba[p + 3]!);
    for (let c = 0; c < 3; c += 1) {
      out[p + c] = alpha === 255 ? rgba[p + c]! : alpha === 0 ? backdrop[c]!
        : encodeLinear((SRGB8_TO_LINEAR[rgba[p + c]!]! * alpha + SRGB8_TO_LINEAR[backdrop[c]!]! * (255 - alpha)) / 255);
    }
    out[p + 3] = 255;
  }
  return out;
}

const WHITE = [255, 255, 255] as const;

export function hasUnsureOutline(rgba: Uint8Array, width: number, height: number): boolean {
  if (sourceHasTransparentExterior(rgba)) return false;
  const clear = (x: number, y: number) => rgba[(y * width + x) * 4 + 3]! <= SOURCE_CUTOUT_TRANSPARENT_ALPHA;
  const right = width - 1, bottom = height - 1;
  const corners = [clear(0, 0), clear(right, 0), clear(right, bottom), clear(0, bottom)], count = corners.filter(Boolean).length;
  if (count < TRIMMED_CUTOUT_MIN_CLEAR_CORNERS) return false;
  if (count > 2) return true;
  const wholeRow = (y: number) => { for (let x = 0; x < width; x += 1) if (!clear(x, y)) return false; return true; };
  const wholeColumn = (x: number) => { for (let y = 0; y < height; y += 1) if (!clear(x, y)) return false; return true; };
  return !(wholeRow(0) || wholeRow(bottom) || wholeColumn(0) || wholeColumn(right));
}

export interface PreparePixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly unsureOutline?: true;
  readonly bitmapOnly?: true;
}

const LOOK_ONLY_REFUSALS: ReadonlySet<string> = new Set(['cropped-at-source-frame', 'more-than-one-product']);

export function cutoutDoubt(photo: PreparePixels): string | null {
  const { reason } = deriveLocalSubjectEvidence({ width: photo.width, height: photo.height, rgba: photo.data });
  return reason && (photo.bitmapOnly || !LOOK_ONLY_REFUSALS.has(reason)) ? reason : null;
}

export function preparePixels(photo: PreparePixels): PreparePixels {
  const { width, height, data } = photo;
  if (!hasTransparency(data) || isCutoutPhoto(data)) return photo;
  return { width, height, data: flattenStraightAlphaOverColor(data, WHITE), ...(hasUnsureOutline(data, width, height) ? { unsureOutline: true as const } : {}) };
}

export function readTransparentBitmap(bitmap: TexImageSource, width: number, height: number): PreparePixels | null {
  const context = new OffscreenCanvas(width, height).getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!context) throw new Error('An sRGB decode surface is unavailable in this browser.');
  context.drawImage(bitmap as CanvasImageSource, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height, { colorSpace: 'srgb' });
  const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return hasTransparency(rgba) ? { width, height, data: rgba, bitmapOnly: true } : null;
}
