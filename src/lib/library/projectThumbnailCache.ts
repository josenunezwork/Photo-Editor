/**
 * Session-scoped LRU cache for DPR-sized local project thumbnails.
 *
 * IndexedDB project metadata caps each durable `LibraryDocumentRef.thumbnail`
 * at `MAX_LIBRARY_THUMBNAIL_BYTES` (48 KiB), which is smaller than a sharp high-DPR
 * cover or large grid tile on detailed photographs. Caching rendered local
 * data URLs by exact source identity (`tileDocumentId` for snapshots, object
 * identity + dimensions for file handles) serves instant sharp previews across
 * view switches and size changes while automatically missing whenever a saved
 * or restored version changes `tileDocumentId`.
 */

import type { LibraryDocumentRef } from './types';
import { isLocalLibraryImageDataUrl, MAX_RENDERED_GRID_THUMBNAIL_EDGE } from './thumbnailBudget';

export const MAX_PROJECT_THUMBNAIL_CACHE_ENTRIES = 128;
/** Where WebP encoding is unavailable the canvas returns multi-megabyte PNG data URLs, so entries alone do not bound memory. */
export const MAX_PROJECT_THUMBNAIL_CACHE_CHARS = 32 * 1024 * 1024;
export { MAX_RENDERED_GRID_THUMBNAIL_EDGE };

interface CachedThumbnailEntry {
  readonly edge: number;
  readonly dataUrl: string;
}

const cache = new Map<string, CachedThumbnailEntry>();
let cachedChars = 0;
let handleIds = new WeakMap<object, number>();
let nextHandleId = 1;

function handleCacheId(handle: FileSystemFileHandle): number {
  const existing = handleIds.get(handle);
  if (existing !== undefined) return existing;
  const assigned = nextHandleId++;
  handleIds.set(handle, assigned);
  return assigned;
}

export function projectThumbnailCacheKey(ref: LibraryDocumentRef): string | null {
  if (ref.source.kind === 'snapshot') {
    return `snapshot:${ref.source.tileDocumentId}`;
  }
  if (ref.source.kind === 'handle') {
    return `handle:${handleCacheId(ref.source.handle)}:${ref.width}:${ref.height}`;
  }
  if (ref.source.kind === 'folder') {
    const hashSuffix = ref.sourceByteHash ? `:${ref.sourceByteHash}` : '';
    return `folder:${ref.source.grantId}:${ref.source.path}:${ref.width}:${ref.height}${hashSuffix}`;
  }
  return null;
}

export function achievableGridThumbnailEdge(
  ref: Pick<LibraryDocumentRef, 'width' | 'height'>,
  requestedEdge: number,
): number {
  const sourceEdge = Math.max(1, ref.width, ref.height);
  return Math.min(MAX_RENDERED_GRID_THUMBNAIL_EDGE, sourceEdge, Math.max(1, Math.ceil(requestedEdge)));
}

export function readCachedProjectThumbnail(
  ref: LibraryDocumentRef,
  requiredEdge?: number,
): string | null {
  const key = projectThumbnailCacheKey(ref);
  if (!key) return null;
  const entry = cache.get(key);
  if (!entry) return null;
  cache.delete(key);
  cache.set(key, entry);
  if (requiredEdge !== undefined && entry.edge < achievableGridThumbnailEdge(ref, requiredEdge)) {
    return null;
  }
  return entry.dataUrl;
}

export function writeCachedProjectThumbnail(
  ref: LibraryDocumentRef,
  edge: number,
  dataUrl: string,
): void {
  const key = projectThumbnailCacheKey(ref);
  if (!key || !Number.isFinite(edge) || edge <= 0 || !isLocalLibraryImageDataUrl(dataUrl)) {
    return;
  }
  const normalizedEdge = Math.max(1, Math.floor(edge));
  const existing = cache.get(key);
  if (existing && existing.edge > normalizedEdge) {
    cache.delete(key);
    cache.set(key, existing);
    return;
  }
  if (existing) cachedChars -= existing.dataUrl.length;
  cache.delete(key);
  if (dataUrl.length > MAX_PROJECT_THUMBNAIL_CACHE_CHARS) return;
  cache.set(key, { edge: normalizedEdge, dataUrl });
  cachedChars += dataUrl.length;
  while (cache.size > MAX_PROJECT_THUMBNAIL_CACHE_ENTRIES || cachedChars > MAX_PROJECT_THUMBNAIL_CACHE_CHARS) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cachedChars -= cache.get(oldest.value)?.dataUrl.length ?? 0;
    cache.delete(oldest.value);
  }
}

export function clearProjectThumbnailCacheForTests(): void {
  cache.clear();
  cachedChars = 0;
  handleIds = new WeakMap<object, number>();
  nextHandleId = 1;
}
