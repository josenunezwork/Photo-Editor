import type { PixelBuffer } from '@/lib/export/exportFormats';
import { probePlacedImageSourceSize } from '@/lib/image/open';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { uprightImageSource } from '@/lib/image/uprightImageSource';
import { readLinkedFile } from '@/lib/library/linkedSource';
import {
  admittedVersionReviewDimensions, fittedVersionReviewSize, originalVersionLinkedSource, type VersionReviewSource,
} from './versionReviewModel';

const files = new WeakMap<VersionReviewSource, Promise<File | null>>();

/** Each visit reads the same File snapshot; neither its bytes nor its handle are copied to storage. */
async function originalFile(source: VersionReviewSource): Promise<File | null> {
  let pending = files.get(source);
  if (!pending) {
    pending = (async () => {
      const linked = originalVersionLinkedSource(source);
      if (!linked) return null;
      // Query only: a handle without queryPermission counts as granted; a folder grant is its own permission
      // (the web has no folders section: unavailable). A failed open still rejects with its own error.
      const read = await readLinkedFile(linked, { mustBe: 'whatever-is-there', prompt: false });
      if (read.ok) return read.file;
      if (read.reason === 'missing' || read.reason === 'no-access') throw read.error;
      return null;
    })();
    files.set(source, pending);
  }
  return pending;
}

function pixelsFromBitmap(bitmap: ImageBitmap): PixelBuffer | null {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    // This canvas displays a decoded file only; it never supplies editor pixels or composites layers.
    context.drawImage(bitmap, 0, 0);
    const image = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: image.width, height: image.height, data: new Uint8Array(image.data.buffer) };
  } finally { bitmap.close(); }
}

export async function loadOriginalVersionPreview(source: VersionReviewSource) {
  const file = await originalFile(source);
  if (!file) return null;
  const upright = await uprightImageSource(file);
  const dimensions = 'data' in upright ? upright : await probeImageDimensionsFast(upright) ?? (await probePlacedImageSourceSize(file, undefined)).source;
  if (!admittedVersionReviewDimensions(dimensions.width, dimensions.height)) return null;
  const size = fittedVersionReviewSize(dimensions.width, dimensions.height);
  const pixels = pixelsFromBitmap(await createImageBitmap(upright, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' }));
  return pixels ? { pixels, sourceWidth: dimensions.width, sourceHeight: dimensions.height } : null;
}

export async function loadOriginalVersionRegion(source: VersionReviewSource,
  metadata: { width: number; height: number }, region: { x: number; y: number; width: number; height: number }) {
  const file = await originalFile(source);
  if (!file) return null;
  const finite = (value: number) => Number.isFinite(value) ? Math.round(value) : 0;
  const width = Math.max(1, Math.min(metadata.width, 1600, finite(region.width)));
  const height = Math.max(1, Math.min(metadata.height, 1600, finite(region.height)));
  const x = Math.max(0, Math.min(metadata.width - width, finite(region.x)));
  const y = Math.max(0, Math.min(metadata.height - height, finite(region.y)));
  if (width <= 0 || height <= 0) return null;
  const pixels = pixelsFromBitmap(await createImageBitmap(await uprightImageSource(file), x, y, width, height));
  return pixels ? { x, y, pixels } : null;
}
