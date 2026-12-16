import { probeImageDimensionsFast, probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { BRAND_MARK_LEARN_MAX_EDGE, downscaleForBrandMarkLearning, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import { readLinkedFile } from './linkedSource';
import { loadProjectDocumentFittedComposite, type ProjectSnapshotResourceCache } from './projectDocuments';
import type { LibraryDocumentRef } from './types';

const MAX_LEARN_HANDLE_PIXELS = 64_000_000;
const MIN_LEARN_EDGE = 32;

/**
 * Derives a bounded brand-mark learning raster in memory from already-decoded RGBA pixels,
 * avoiding a redundant file decode or snapshot composite read while enforcing the 32 px minimum edge.
 */
export function brandMarkRasterFromRgba(
  source: BrandMarkRaster,
  maxEdge = BRAND_MARK_LEARN_MAX_EDGE,
): BrandMarkRaster | null {
  if (
    source.width < 1
    || source.height < 1
    || source.rgba.length !== source.width * source.height * 4
    || source.width * source.height > MAX_LEARN_HANDLE_PIXELS
  ) {
    return null;
  }
  const fitted = downscaleForBrandMarkLearning(source, maxEdge);
  if (fitted.width < MIN_LEARN_EDGE || fitted.height < MIN_LEARN_EDGE) return null;
  return fitted;
}

/** A handle without `queryPermission` counts as not granted. */
async function queryGranted(handle: FileSystemFileHandle): Promise<boolean> {
  return await handle.queryPermission?.({ mode: 'read' }) === 'granted';
}

/** An OffscreenCanvas context where available (workers), else a DOM canvas; `null` with neither. */
function readback2dContext(width: number, height: number): OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null {
  const options: CanvasRenderingContext2DSettings = { colorSpace: 'srgb', willReadFrequently: true };
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height).getContext('2d', options);
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', options);
}

async function decodeHandleBitmapToRgba(
  file: Blob,
  maxEdge: number,
  displaySize?: { readonly width: number; readonly height: number } | null,
): Promise<BrandMarkRaster | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap;
  try {
    const longest = displaySize ? Math.max(displaySize.width, displaySize.height) : 0;
    if (displaySize && longest > maxEdge) {
      const scale = maxEdge / longest;
      const resizeWidth = Math.max(1, Math.round(displaySize.width * scale));
      const resizeHeight = Math.max(1, Math.round(displaySize.height * scale));
      if (resizeWidth < MIN_LEARN_EDGE || resizeHeight < MIN_LEARN_EDGE) return null;
      bitmap = await createImageBitmap(file, { resizeWidth, resizeHeight, resizeQuality: 'high' });
    } else {
      bitmap = await createImageBitmap(file);
    }
  } catch {
    return null;
  }
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (width < MIN_LEARN_EDGE || height < MIN_LEARN_EDGE) return null;
    const ctx = readback2dContext(width, height);
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return { width, height, rgba: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength) };
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

/**
 * Decodes one project photo up to `BRAND_MARK_LEARN_MAX_EDGE` from its fitted snapshot composite, an
 * already-granted file handle, or (folder photos) only the verified File the caller passes. Never uses 256 px thumbnails or data-URL network fetches (blocked by CSP).
 */
export async function decodeProjectPhotoForBrandMarks(ref: Pick<LibraryDocumentRef, 'source'>, verifiedFile?: File,
  snapshotCache?: ProjectSnapshotResourceCache): Promise<BrandMarkRaster | null> {
  if (ref.source.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(ref.source.tileDocumentId, BRAND_MARK_LEARN_MAX_EDGE, snapshotCache);
    if (fitted && fitted.pixels.width >= MIN_LEARN_EDGE && fitted.pixels.height >= MIN_LEARN_EDGE) {
      const { width, height, data } = fitted.pixels;
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    }
    return null;
  }
  if (ref.source.kind === 'handle') {
    try {
      // A file the caller already verified skips the check, as it always has.
      const read = await readLinkedFile(ref.source, { prompt: false, permission: verifiedFile ? null : queryGranted, opened: verifiedFile });
      if (!read.ok) return null;
      const { file } = read;
      const displaySize = await probeImageDimensionsFast(file).catch(() => null);
      const probed = displaySize ?? await probeImageMetadataDimensionsFast(file).catch(() => null);
      if (probed && probed.width * probed.height > MAX_LEARN_HANDLE_PIXELS) return null;
      return await decodeHandleBitmapToRgba(file, BRAND_MARK_LEARN_MAX_EDGE, displaySize);
    } catch {
      return null;
    }
  }
  if (ref.source.kind === 'folder') {
    // Only the File the caller already read and verified: never read the folder here (a worker has no platform host).
    if (!verifiedFile) return null;
    try {
      const displaySize = await probeImageDimensionsFast(verifiedFile).catch(() => null);
      const probed = displaySize ?? await probeImageMetadataDimensionsFast(verifiedFile).catch(() => null);
      if (probed && probed.width * probed.height > MAX_LEARN_HANDLE_PIXELS) return null;
      return await decodeHandleBitmapToRgba(verifiedFile, BRAND_MARK_LEARN_MAX_EDGE, displaySize);
    } catch {
      return null;
    }
  }
  return null;
}
