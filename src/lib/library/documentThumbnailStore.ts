/**
 * Project photo thumbnails live in their own object store, one record per
 * document, instead of inside the project row. Inside the row every thumbnail
 * counted against the per-project byte cap, which stopped a project at about a
 * hundred photos, and every rating or flag rewrote all of them.
 *
 * Callers still see `LibraryDocumentRef.thumbnail` as a bounded data URL. The
 * row stores `null` for each thumbnail kept here, and reads put the value back
 * from a per-database cache that is filled from this store. The cache is only
 * a shortcut: an unknown key is read from the store, and a write that might not
 * have committed never updates it.
 *
 * Old rows that still carry an inline thumbnail move it here on their next
 * write. The copy is checked to rebuild the exact same data URL before the
 * inline copy is removed, so a thumbnail that cannot be reproduced stays where
 * it was.
 */

import { idbRequestResult } from '@/lib/platform/indexedDb';
import type { LibraryDocumentRef, LibraryProject } from './types';

export const DOCUMENT_THUMBNAILS_STORE = 'documentThumbnails';
export const DOCUMENT_THUMBNAILS_PROJECT_INDEX = 'projectId';

/** One stored thumbnail: the data URL header verbatim plus its decoded bytes. */
export interface StoredDocumentThumbnail {
  readonly id: string;
  readonly projectId: string;
  readonly refId: string;
  readonly header: string;
  readonly bytes: ArrayBuffer;
}

const THUMBNAIL_HEADER = /^data:image\/(?:png|jpe?g|webp);base64$/iu;
const BASE64_BODY = /^[A-Za-z0-9+/]+={0,2}$/u;
/** Generous bound on a stored record; the data URL itself is capped far below this when written. */
const MAX_STORED_THUMBNAIL_BYTES = 256 * 1024;

export function documentThumbnailKey(projectId: string, refId: string): string {
  return JSON.stringify(['document-thumbnail', projectId, refId]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  // Chunked so a large thumbnail never exceeds the argument limit of fromCharCode.
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(body: string): Uint8Array {
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Builds the stored record for a data URL, or `null` when the bytes would not
 * rebuild exactly the same string (an unusual header, whitespace, or
 * non-canonical padding). A `null` here is what keeps an old inline thumbnail
 * in its row rather than replacing it with a different one.
 */
export function encodeStoredThumbnail(projectId: string, refId: string, dataUrl: string): StoredDocumentThumbnail | null {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const header = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  if (!THUMBNAIL_HEADER.test(header) || !BASE64_BODY.test(body)) return null;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(body);
  } catch {
    return null;
  }
  const record: StoredDocumentThumbnail = {
    id: documentThumbnailKey(projectId, refId),
    projectId,
    refId,
    header,
    bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
  return decodeStoredThumbnail(record, projectId, refId) === dataUrl ? record : null;
}

/** The data URL a stored record holds, or `null` for anything malformed or not owned by this ref. */
export function decodeStoredThumbnail(value: unknown, projectId: string, refId: string): string | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<StoredDocumentThumbnail>;
  if (record.projectId !== projectId || record.refId !== refId || record.id !== documentThumbnailKey(projectId, refId)) return null;
  if (typeof record.header !== 'string' || !THUMBNAIL_HEADER.test(record.header)) return null;
  if (!(record.bytes instanceof ArrayBuffer) || record.bytes.byteLength === 0 || record.bytes.byteLength > MAX_STORED_THUMBNAIL_BYTES) return null;
  return `${record.header},${bytesToBase64(new Uint8Array(record.bytes))}`;
}

// The Library envelope opens a fresh connection per transaction, so the cache
// is keyed by the IndexedDB factory: a replaced factory (a new test database,
// or a different browser storage partition) starts empty.
const caches = new WeakMap<object, Map<string, string | null>>();
const fallbackCacheOwner = {};

function thumbnailCache(): Map<string, string | null> {
  const owner = (globalThis.indexedDB as object | undefined) ?? fallbackCacheOwner;
  let cache = caches.get(owner);
  if (!cache) {
    cache = new Map();
    caches.set(owner, cache);
  }
  return cache;
}

/** Cache changes wait for their transaction to commit; an aborted write leaves the cache as it was. */
const pendingByTransaction = new WeakMap<IDBTransaction, Map<string, string | null>>();

function pendingFor(tx: IDBTransaction): Map<string, string | null> {
  let pending = pendingByTransaction.get(tx);
  if (!pending) {
    const created = new Map<string, string | null>();
    pending = created;
    pendingByTransaction.set(tx, created);
    // Chained onto the envelope's own completion handler, which is installed
    // before any work runs and which this must not replace.
    const settle = tx.oncomplete;
    tx.oncomplete = function onComplete(this: IDBTransaction, event: Event) {
      const cache = thumbnailCache();
      for (const [key, value] of created) cache.set(key, value);
      settle?.call(this, event);
    };
  }
  return pending;
}

function needsHydration(project: LibraryProject, cache: Map<string, string | null>): boolean {
  return project.documents.some((doc) => doc.thumbnail === null && !cache.has(documentThumbnailKey(project.id, doc.id)));
}

/**
 * Puts stored thumbnails back on rows read in `tx`. Refs the cache does not
 * know are read from the store in one request per project; a ref with no
 * record is remembered as having none.
 */
export async function hydrateProjectThumbnails(tx: IDBTransaction, projects: readonly LibraryProject[]): Promise<LibraryProject[]> {
  const cache = thumbnailCache();
  const missing = projects.filter((project) => needsHydration(project, cache));
  if (missing.length > 0) {
    const index = tx.objectStore(DOCUMENT_THUMBNAILS_STORE).index(DOCUMENT_THUMBNAILS_PROJECT_INDEX);
    const fetched = await Promise.all(missing.map((project) =>
      idbRequestResult<unknown[]>(index.getAll(project.id), 'Failed to read Library thumbnails.')));
    missing.forEach((project, position) => {
      const byRef = new Map<string, unknown>();
      for (const value of fetched[position] ?? []) {
        if (value && typeof value === 'object' && typeof (value as { refId?: unknown }).refId === 'string') {
          byRef.set((value as { refId: string }).refId, value);
        }
      }
      for (const doc of project.documents) {
        if (doc.thumbnail !== null) continue;
        cache.set(documentThumbnailKey(project.id, doc.id), decodeStoredThumbnail(byRef.get(doc.id), project.id, doc.id));
      }
    });
  }
  return projects.map((project) => withCachedThumbnails(project, cache));
}

function withCachedThumbnails(project: LibraryProject, cache: Map<string, string | null>): LibraryProject {
  let changed = false;
  const documents = project.documents.map((doc) => {
    if (doc.thumbnail !== null) return doc;
    const stored = cache.get(documentThumbnailKey(project.id, doc.id));
    if (typeof stored !== 'string') return doc;
    changed = true;
    return { ...doc, thumbnail: stored };
  });
  return changed ? { ...project, documents } : project;
}

/**
 * The row actually written for `project`: every thumbnail already stored, or
 * stored by this call, becomes `null`. Thumbnails are written to their own
 * store in the same transaction, removed refs lose theirs, and a thumbnail the
 * caller cleared is deleted. A `null` the cache cannot account for (a ref this
 * tab never read) leaves any stored copy alone.
 */
export function stripProjectThumbnails(
  tx: IDBTransaction,
  project: LibraryProject,
  before: LibraryProject | undefined,
): LibraryProject {
  const cache = thumbnailCache();
  const pending = pendingFor(tx);
  let store: IDBObjectStore | undefined;
  const thumbnails = () => (store ??= tx.objectStore(DOCUMENT_THUMBNAILS_STORE));
  const known = (key: string) => (pending.has(key) ? pending.get(key) : cache.get(key));
  const documents = project.documents.map((doc): LibraryDocumentRef => {
    const key = documentThumbnailKey(project.id, doc.id);
    if (typeof doc.thumbnail === 'string') {
      if (known(key) === doc.thumbnail) return { ...doc, thumbnail: null };
      const record = encodeStoredThumbnail(project.id, doc.id, doc.thumbnail);
      if (!record) return doc;
      thumbnails().put(record);
      pending.set(key, doc.thumbnail);
      return { ...doc, thumbnail: null };
    }
    if (typeof known(key) === 'string') {
      thumbnails().delete(key);
      pending.set(key, null);
    }
    return doc;
  });
  if (before) {
    const kept = new Set(project.documents.map((doc) => doc.id));
    for (const doc of before.documents) {
      if (kept.has(doc.id)) continue;
      const key = documentThumbnailKey(project.id, doc.id);
      thumbnails().delete(key);
      pending.set(key, null);
    }
  }
  return { ...project, documents };
}

/** Deletes every stored thumbnail of a project whose row is being removed. */
export function deleteProjectThumbnails(tx: IDBTransaction, projectId: string): void {
  const pending = pendingFor(tx);
  const index = tx.objectStore(DOCUMENT_THUMBNAILS_STORE).index(DOCUMENT_THUMBNAILS_PROJECT_INDEX);
  const request = index.openCursor(projectId);
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    pending.set(String(cursor.primaryKey), null);
    cursor.delete();
    cursor.continue();
  };
}

/** Test seam: forget what this tab knows about stored thumbnails. */
export function resetDocumentThumbnailCacheForTests(): void {
  thumbnailCache().clear();
}
