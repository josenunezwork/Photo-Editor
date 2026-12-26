/**
 * Shared photo file normalization and tiny RGBA thumbnail rendering for rare multi-photo dialogs
 * (`CombineGroupPhotosDialog` and `CleanPageDialog`).
 */

import { decodeImageInWorker } from '@/lib/image/decodeWorkerClient';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { toBrowserDecodableImageFile } from '@/lib/image/foreignImageFormat';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

/**
 * Normalizes any photo file off the main thread so a worker can decode it via `createImageBitmap`:
 * - HEIC/HEIF/HIF, camera RAW (DNG/NEF/ARW), and XMP-oriented JPEG go through `toBrowserDecodableImageFile`.
 * - Classic TIFFs are decoded via `decodeImageInWorker` (with Orientation + ICC applied) and encoded to lossless PNG.
 * Browser-native JPEG/PNG/WebP/AVIF/GIF/BMP files pass straight through unchanged.
 */
export async function prepareBrowserPhotoFile(file: File, signal: AbortSignal = new AbortController().signal): Promise<File> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const browserFile = await toBrowserDecodableImageFile(file, { systemImage: getPlatformHost().image });
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  if (browserFile.size < 8) return browserFile;
  const head = new Uint8Array(await browserFile.slice(0, 4).arrayBuffer());
  if (!isTiffSignature(head)) return browserFile;

  const fastDims = await probeImageDimensionsFast(browserFile);
  const bytes = new Uint8Array(await browserFile.arrayBuffer());
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const dims = fastDims ?? (await import('@/lib/image/tiffDecoder')).readTiffDimensions(bytes);

  const surface = await decodeImageInWorker({
    file: browserFile,
    width: dims.width,
    height: dims.height,
    resized: false,
    preview: false,
    bytes,
  });
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  let pixels: { readonly width: number; readonly height: number; readonly data: Uint8Array };
  if (surface?.pixels) {
    pixels = surface.pixels;
  } else if (surface?.bitmap) {
    const canvas = new OffscreenCanvas(dims.width, dims.height);
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    if (!ctx) {
      if ('close' in surface.bitmap && typeof surface.bitmap.close === 'function') surface.bitmap.close();
      throw new Error(`Could not read "${file.name}".`);
    }
    try {
      ctx.drawImage(surface.bitmap as CanvasImageSource, 0, 0, dims.width, dims.height);
    } finally {
      if ('close' in surface.bitmap && typeof surface.bitmap.close === 'function') surface.bitmap.close();
    }
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    return new File([blob], file.name, { type: 'image/png', lastModified: file.lastModified });
  } else {
    const { decodeTiff } = await import('@/lib/image/tiffDecoder');
    const decoded = decodeTiff(bytes);
    pixels = { width: decoded.width, height: decoded.height, data: decoded.data };
  }

  let pngBlob: Blob;
  try {
    if (typeof Worker !== 'undefined') {
      const { encodeCancelableInWorker } = await import('@/lib/export/encoderWorker');
      pngBlob = await encodeCancelableInWorker(pixels, { format: 'png', omitColorProfile: true }, signal, true);
    } else {
      const { encodeRgba8PngFast } = await import('@/lib/export/pngWriter');
      pngBlob = await encodeRgba8PngFast(pixels);
    }
  } catch (error) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    throw error;
  }
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  return new File([pngBlob], file.name, { type: 'image/png', lastModified: file.lastModified });
}

/**
 * Renders straight sRGB RGBA bytes into a PNG data URL for tiny strip/spot thumbnails.
 * When `maxEdge` is given and smaller than the source image, scales proportionally onto a compact thumbnail canvas.
 */
export function rgbaToDataUrl(
  rgba: Uint8Array | Uint8ClampedArray | ArrayBuffer,
  width: number,
  height: number,
  maxEdge?: number,
): string {
  const bytes = rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray ? rgba : new Uint8Array(rgba);
  const src = globalThis.document.createElement('canvas');
  src.width = width;
  src.height = height;
  const sctx = src.getContext('2d', { colorSpace: 'srgb' });
  if (!sctx) return '';
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(bytes.subarray(0, copy.length));
  sctx.putImageData(new ImageData(copy, width, height), 0, 0);

  const longSide = Math.max(width, height);
  if (!maxEdge || longSide <= maxEdge) {
    return src.toDataURL('image/png');
  }
  const scale = maxEdge / longSide;
  const dst = globalThis.document.createElement('canvas');
  dst.width = Math.max(2, Math.round(width * scale));
  dst.height = Math.max(2, Math.round(height * scale));
  const dctx = dst.getContext('2d', { colorSpace: 'srgb' });
  if (!dctx) return '';
  dctx.drawImage(src, 0, 0, dst.width, dst.height);
  return dst.toDataURL('image/png');
}
