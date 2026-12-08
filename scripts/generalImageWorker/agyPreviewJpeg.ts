/**
 * Wire-size trim for agy planner and critic turns: opaque photographic overview previews travel as JPEG q92
 * instead of lossless PNG. Overlays, masks, difference maps, review crops, zoom crops and anything with alpha or few colours stay PNG.
 */
import { Buffer } from 'node:buffer';
import jpeg from 'jpeg-js';
import { decodePngDataUrlSync } from './overviewSheet';

export const AGY_PREVIEW_JPEG_QUALITY = 92;
/** Smaller PNGs are not worth a re-encode and keep tiny fixtures byte-stable. */
export const AGY_PREVIEW_JPEG_MIN_PNG_BYTES = 48 * 1024;
/** Flat graphics, masks and annotations have few distinct colours; photographs have thousands. */
const PHOTO_MIN_DISTINCT_COLOURS = 2048;
/** The JPEG must be clearly smaller, otherwise the PNG is kept. */
const MAX_JPEG_TO_PNG_RATIO = 0.7;
const PHOTO_ROLES = new Set(['source', 'candidate', 'reference']);
/**
 * Whole-photo context views only, named one by one so a new id defaults to lossless: review crops shown at 1:1 for comparison
 * (`crop-<n>`, `original-region`, `crop-<n>-before`/`-after`) stay PNG, because JPEG blocks and chroma blur hide a faint seam or ghost.
 * Plain photo views (including the repair turn's `candidate-draft` overview); numbered-part, target, coverage, repair-strip and
 * difference renders carry hard-edged marks and stay PNG, including the three-panel review crop `crop-<n>-diff` (BEFORE | AFTER | 4x DIFF).
 */
const PLAIN_PHOTO_ASSET_ID = /^(source|candidate(-\d+|-draft)?|overview-(before|after)|working-parent)$/;
/** The review crops that used to convert; they convert again only when the lossless turn would exceed the wire cap. */
const REVIEW_CROP_ASSET_ID = /^(crop-\d+|original-region|crop-\d+-(before|after))$/;

export interface AgyPreviewImage {
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly data: string;
}

function previewIdentity(metadata: string): { role: string; assetId: string; cropped: boolean } | null {
  try {
    const parsed = JSON.parse(metadata) as { role?: unknown; assetId?: unknown; crop?: unknown };
    if (typeof parsed.role !== 'string' || typeof parsed.assetId !== 'string') return null;
    return { role: parsed.role, assetId: parsed.assetId, cropped: parsed.crop !== null && parsed.crop !== undefined };
  } catch {
    return null;
  }
}

/** Returns the JPEG form of a photographic PNG overview, or the input unchanged when it must stay lossless. */
export function agyWirePreview(metadata: string, image: AgyPreviewImage, options: { readonly shrinkReviewCrops?: boolean } = {}): AgyPreviewImage {
  if (image.mimeType !== 'image/png') return image;
  const identity = previewIdentity(metadata);
  if (!identity || identity.cropped || !PHOTO_ROLES.has(identity.role) || !(PLAIN_PHOTO_ASSET_ID.test(identity.assetId) || (options.shrinkReviewCrops === true && REVIEW_CROP_ASSET_ID.test(identity.assetId)))) return image;
  const pngBytes = Math.floor(image.data.length * 3 / 4);
  if (pngBytes < AGY_PREVIEW_JPEG_MIN_PNG_BYTES) return image;
  const decoded = decodePngDataUrlSync(`data:image/png;base64,${image.data}`);
  if (!decoded) return image;
  const { width, height, data } = decoded;
  const colours = new Set<number>();
  const pixels = width * height;
  const stride = Math.max(1, Math.floor(pixels / 65_536));
  for (let p = 0; p < pixels; p += 1) {
    const o = p * 4;
    if (data[o + 3] !== 255) return image;
    if (p % stride === 0 && colours.size < PHOTO_MIN_DISTINCT_COLOURS) colours.add((data[o]! << 16) | (data[o + 1]! << 8) | data[o + 2]!);
  }
  if (colours.size < PHOTO_MIN_DISTINCT_COLOURS) return image;
  const encoded = jpeg.encode({ width, height, data: Buffer.from(data.buffer, data.byteOffset, data.byteLength) }, AGY_PREVIEW_JPEG_QUALITY).data;
  if (encoded.length > pngBytes * MAX_JPEG_TO_PNG_RATIO) return image;
  return { mimeType: 'image/jpeg', data: Buffer.from(encoded).toString('base64') };
}
