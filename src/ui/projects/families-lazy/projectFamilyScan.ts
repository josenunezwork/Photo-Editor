/**
 * Cancellable idle-sliced shape scanner for the grouped product-families view.
 *
 * Reads stored Library thumbnails in small batches, decodes them at bounded
 * aspect-preserving size (<= 192 px edge), and caches `ProductShapeSignature`
 * by exact thumbnail revision so switching views or filters on a 500-photo
 * project never blocks input or re-decodes unchanged thumbnails.
 */

import {
  encodeStoredThumbnail,
  parseLibraryThumbnailReference,
  storedThumbnailMimeType,
  type StoredDocumentThumbnail,
} from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { extractProductShape, type ScannedProductShape } from './productFamilyShapes';

const MAX_SHAPE_EDGE = 192;
const SCAN_BATCH_SIZE = 8;
const MAX_CACHED_SHAPES = 5120;
const PROGRESS_INTERVAL_MS = 250;

const shapeCache = new Map<string, ScannedProductShape>();

export function cachedProductShape(thumbnail: string | null | undefined): ScannedProductShape | undefined {
  if (!thumbnail) return null;
  return shapeCache.get(thumbnail);
}

function rememberShape(key: string, value: ScannedProductShape): ScannedProductShape {
  if (!shapeCache.has(key) && shapeCache.size >= MAX_CACHED_SHAPES) {
    const oldest = shapeCache.keys().next().value;
    if (oldest !== undefined) shapeCache.delete(oldest);
  }
  shapeCache.set(key, value);
  return value;
}

function pauseUntilIdle(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    };
    const onAbort = () => {
      if (idleId !== null) cancelIdleCallback(idleId);
      else clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const idleId = typeof requestIdleCallback === 'function'
      ? requestIdleCallback(finish, { timeout: 60 })
      : null;
    const timer = idleId === null ? setTimeout(finish, 0) : undefined;
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function decodeThumbnailShape(
  ref: LibraryDocumentRef,
  record: StoredDocumentThumbnail | null | undefined,
  signal: AbortSignal,
): Promise<ScannedProductShape> {
  const value = ref.thumbnail;
  if (!value) return null;
  if (shapeCache.has(value)) return shapeCache.get(value) ?? null;
  signal.throwIfAborted();

  if (typeof createImageBitmap !== 'function') return null;

  const parsedRef = parseLibraryThumbnailReference(value);
  const thumbnail = parsedRef
    ? (record?.rev === parsedRef.rev ? record : null)
    : isBoundedLocalLibraryThumbnail(value)
      ? encodeStoredThumbnail('', '', value, '')
      : null;
  if (!thumbnail) return rememberShape(value, 'decode-failed');

  const scale = Math.min(1, MAX_SHAPE_EDGE / Math.max(1, ref.width, ref.height));
  const targetWidth = Math.max(8, Math.round(ref.width * scale));
  const targetHeight = Math.max(8, Math.round(ref.height * scale));
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(
      new Blob([thumbnail.bytes], { type: storedThumbnailMimeType(thumbnail) }),
      { resizeWidth: targetWidth, resizeHeight: targetHeight, resizeQuality: 'high' },
    );
  } catch (error) {
    if (signal.aborted) throw error;
    return rememberShape(value, 'decode-failed');
  }
  try {
    signal.throwIfAborted();
    // Never a <canvas> of the page: on a Mac the first one made for reading can stop the window for seconds.
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
    if (!context) return rememberShape(value, 'decode-failed');
    context.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height);
    const imageData = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return rememberShape(value, extractProductShape(imageData));
  } catch (error) {
    if (signal.aborted) throw error;
    return rememberShape(value, 'decode-failed');
  } finally {
    bitmap.close();
  }
}

export async function scanProjectFamilyShapes(
  documents: readonly LibraryDocumentRef[],
  signal: AbortSignal,
  onProgress?: (shapes: ReadonlyMap<string, ScannedProductShape>, done: number, total: number) => void,
): Promise<ReadonlyMap<string, ScannedProductShape>> {
  const result = new Map<string, ScannedProductShape>();
  const pending: LibraryDocumentRef[] = [];

  for (const doc of documents) {
    if (!doc.thumbnail) {
      result.set(doc.id, null);
    } else if (shapeCache.has(doc.thumbnail)) {
      result.set(doc.id, shapeCache.get(doc.thumbnail) ?? null);
    } else {
      pending.push(doc);
    }
  }

  const total = documents.length;
  let done = total - pending.length;
  if (onProgress) onProgress(new Map(result), done, total);
  if (pending.length === 0) return result;

  // Throttle intermediate updates to ~4/s so large scans do not regroup all photos on every 8-item batch.
  let lastProgressAt = performance.now();

  for (let start = 0; start < pending.length; start += SCAN_BATCH_SIZE) {
    await pauseUntilIdle(signal);
    const batch = pending.slice(start, start + SCAN_BATCH_SIZE);
    const neededRefs = batch
      .map(doc => doc.thumbnail)
      .filter((thumb): thumb is string => Boolean(thumb && !shapeCache.has(thumb)));
    const records = await readLibraryThumbnailRecords(neededRefs);
    signal.throwIfAborted();

    const measured = await Promise.all(
      batch.map(async doc => ({
        id: doc.id,
        shape: await decodeThumbnailShape(doc, records.get(doc.thumbnail ?? ''), signal),
      })),
    );
    signal.throwIfAborted();
    for (const entry of measured) {
      result.set(entry.id, entry.shape);
    }
    done += batch.length;
    if (onProgress) {
      const now = performance.now();
      if (done >= total || now - lastProgressAt >= PROGRESS_INTERVAL_MS) {
        lastProgressAt = now;
        onProgress(new Map(result), done, total);
      }
    }
  }

  return result;
}
