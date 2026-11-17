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

export const MAX_PROJECT_THUMBNAIL_CACHE_ENTRIES = 128;
export const MAX_RENDERED_GRID_THUMBNAIL_EDGE = 1024;

const LOCAL_DATA_IMAGE_URL = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/iu;

interface CachedThumbnailEntry {
  readonly edge: number;
  readonly dataUrl: string;
}

const cache = new Map<string, CachedThumbnailEntry>();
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
  if (!key || !Number.isFinite(edge) || edge <= 0 || !LOCAL_DATA_IMAGE_URL.test(dataUrl)) {
    return;
  }
  const normalizedEdge = Math.max(1, Math.floor(edge));
  const existing = cache.get(key);
  if (existing && existing.edge > normalizedEdge) {
    cache.delete(key);
    cache.set(key, existing);
    return;
  }
  cache.delete(key);
  cache.set(key, { edge: normalizedEdge, dataUrl });
  while (cache.size > MAX_PROJECT_THUMBNAIL_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function clearProjectThumbnailCacheForTests(): void {
  cache.clear();
  handleIds = new WeakMap<object, number>();
  nextHandleId = 1;
}
