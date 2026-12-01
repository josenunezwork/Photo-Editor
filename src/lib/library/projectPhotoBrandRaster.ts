import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { BRAND_MARK_LEARN_MAX_EDGE, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import { loadProjectDocumentFittedComposite, type ProjectSnapshotResourceCache } from './projectDocuments';
import type { LibraryDocumentRef } from './types';

const MAX_LEARN_HANDLE_PIXELS = 64_000_000;

async function decodeHandleBitmapToRgba(file: Blob, maxEdge: number): Promise<BrandMarkRaster | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return null;
  }
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (width < 32 || height < 32) return null;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength) };
    }
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      return { width, height, rgba: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength) };
    }
    return null;
  } catch {
    return null;
  } finally {
    bitmap.close();
  }
}

/**
 * Decodes one project photo up to `BRAND_MARK_LEARN_MAX_EDGE` from its fitted snapshot composite or an
 * already-granted file handle. Never uses 256 px thumbnails or data-URL network fetches (blocked by CSP).
 */
export async function decodeProjectPhotoForBrandMarks(ref: Pick<LibraryDocumentRef, 'source'>, verifiedFile?: File,
  snapshotCache?: ProjectSnapshotResourceCache): Promise<BrandMarkRaster | null> {
  if (ref.source.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(ref.source.tileDocumentId, BRAND_MARK_LEARN_MAX_EDGE, snapshotCache);
    if (fitted && fitted.pixels.width >= 32 && fitted.pixels.height >= 32) {
      const { width, height, data } = fitted.pixels;
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    }
    return null;
  }
  if (ref.source.kind === 'handle') {
    try {
      if (!verifiedFile && await ref.source.handle.queryPermission?.({ mode: 'read' }) !== 'granted') return null;
      const file = verifiedFile ?? await ref.source.handle.getFile();
      const probed = await probeImageMetadataDimensionsFast(file).catch(() => null);
      if (probed && probed.width * probed.height > MAX_LEARN_HANDLE_PIXELS) return null;
      return await decodeHandleBitmapToRgba(file, BRAND_MARK_LEARN_MAX_EDGE);
    } catch {
      return null;
    }
  }
  return null;
}
