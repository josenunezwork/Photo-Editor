/**
 * Header-probed resized ImageBitmap decoding for Photo Mosaic.
 *
 * Reads image dimensions from the file header (`probeImageDimensionsFast`) before calling
 * `createImageBitmap(..., { resizeWidth, resizeHeight })` once for large (> 1 MP) photos, so
 * 24 MP photos never decode a full ~96 MB uncompressed raster just to obtain a 96 px analysis
 * copy or 512 px tile. Small images (<= 1 MP, e.g. project thumbnails) decode directly at native
 * speed without software resize overhead.
 */

import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';

/** Above 1 MP (~4 MB RGBA), ask the browser decoder to downscale during decode to keep RAM bounded. */
const RESIZE_DURING_DECODE_PIXELS = 1_000_000;

export interface DecodedResizedBitmap {
  readonly bitmap: ImageBitmap;
  readonly naturalWidth: number;
  readonly naturalHeight: number;
}

export async function decodeResizedImageBitmap(
  blob: Blob,
  maxEdge: number,
  resizeQuality: ResizeQuality = 'high',
): Promise<DecodedResizedBitmap> {
  const safeMax = Math.max(16, Math.round(maxEdge));
  const probed = await probeImageDimensionsFast(blob);

  if (probed && probed.width > 0 && probed.height > 0) {
    const maxDim = Math.max(probed.width, probed.height);
    const pixels = probed.width * probed.height;
    if (maxDim > safeMax && pixels > RESIZE_DURING_DECODE_PIXELS) {
      const scale = safeMax / maxDim;
      const rw = Math.max(1, Math.round(probed.width * scale));
      const rh = Math.max(1, Math.round(probed.height * scale));
      const bitmap = await createImageBitmap(blob, {
        resizeWidth: rw,
        resizeHeight: rh,
        resizeQuality,
      });
      return { bitmap, naturalWidth: probed.width, naturalHeight: probed.height };
    }
    const bitmap = await createImageBitmap(blob);
    return { bitmap, naturalWidth: probed.width, naturalHeight: probed.height };
  }

  // Fallback for formats without a fast header probe (AVIF, GIF, BMP, or EXIF-rotated WebP):
  // decode once and resize directly from the decoded bitmap without re-decoding the file bytes.
  const full = await createImageBitmap(blob);
  const naturalWidth = Math.max(1, full.width);
  const naturalHeight = Math.max(1, full.height);
  const maxDim = Math.max(naturalWidth, naturalHeight);
  if (maxDim > safeMax && naturalWidth * naturalHeight > RESIZE_DURING_DECODE_PIXELS) {
    const scale = safeMax / maxDim;
    const rw = Math.max(1, Math.round(naturalWidth * scale));
    const rh = Math.max(1, Math.round(naturalHeight * scale));
    try {
      const resized = await createImageBitmap(full, {
        resizeWidth: rw,
        resizeHeight: rh,
        resizeQuality,
      });
      return { bitmap: resized, naturalWidth, naturalHeight };
    } finally {
      try { full.close(); } catch { /* Already closed. */ }
    }
  }
  return { bitmap: full, naturalWidth, naturalHeight };
}
