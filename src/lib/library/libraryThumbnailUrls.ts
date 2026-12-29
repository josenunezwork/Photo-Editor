/**
 * Object URLs for stored Library thumbnails, made only for photos on screen.
 *
 * Project reads hand out a short reference instead of each thumbnail's data
 * URL (see documentThumbnailStore). A tile asks for its reference here when it
 * mounts; requests made in the same tick are read together in one
 * transaction. Loaded URLs stay in a least-recently-used set so scrolling back
 * is instant, and a URL is revoked when it falls out of that set. A tile holds
 * its URL while mounted, so a URL on screen is never revoked under it.
 */

import { isLibraryThumbnailReference, storedThumbnailDataUrl, storedThumbnailMimeType } from './documentThumbnailStore';
import { readLibraryThumbnailRecords } from './libraryDb';

/** Comfortably more than a full-screen grid of small tiles, and a few megabytes of thumbnails at most. */
export const MAX_LIBRARY_THUMBNAIL_URLS = 400;
export const LIBRARY_THUMBNAIL_HIDDEN_TRIM_MS = 15_000;

const urls = new Map<string, string>();
const holds = new Map<string, number>();
const inflight = new Map<string, Promise<string | null>>();
let batch: Map<string, (url: string | null) => void> | null = null;
let hiddenTrimTimer: ReturnType<typeof setTimeout> | null = null;
let trimmedWhileHidden = false;
let visibilityAttached = false;

function revoke(url: string): void {
  if (url.startsWith('blob:') && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

function cancelHiddenTrim(): void {
  if (hiddenTrimTimer !== null) {
    clearTimeout(hiddenTrimTimer);
    hiddenTrimTimer = null;
  }
}

function evict(limit = trimmedWhileHidden ? 0 : MAX_LIBRARY_THUMBNAIL_URLS): void {
  if (urls.size <= limit) return;
  for (const [reference, url] of urls) {
    if (urls.size <= limit) return;
    if (holds.has(reference)) continue;
    urls.delete(reference);
    revoke(url);
  }
}

function onVisibilityChange(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    if (hiddenTrimTimer === null && !trimmedWhileHidden && urls.size > 0) {
      hiddenTrimTimer = setTimeout(() => {
        hiddenTrimTimer = null;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          trimmedWhileHidden = true;
          evict(0);
        }
      }, LIBRARY_THUMBNAIL_HIDDEN_TRIM_MS);
    }
    return;
  }
  cancelHiddenTrim();
  trimmedWhileHidden = false;
}

function ensureVisibilityListener(): void {
  if (visibilityAttached || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  visibilityAttached = true;
  document.addEventListener('visibilitychange', onVisibilityChange);
}

async function show(requests: readonly (readonly [string, (url: string | null) => void])[]): Promise<void> {
  let records: Awaited<ReturnType<typeof readLibraryThumbnailRecords>>;
  try {
    records = await readLibraryThumbnailRecords(requests.map(([reference]) => reference));
  } catch {
    records = new Map();
  }
  for (const [reference, settle] of requests) {
    const record = records.get(reference);
    let url: string | null = null;
    if (record) {
      url = typeof URL.createObjectURL === 'function' && typeof Blob === 'function'
        ? URL.createObjectURL(new Blob([record.bytes], { type: storedThumbnailMimeType(record) }))
        : storedThumbnailDataUrl(record);
      urls.set(reference, url);
      ensureVisibilityListener();
    }
    inflight.delete(reference);
    settle(url);
  }
}

/** Read and shown together. The browser takes a fifth of a millisecond to give each picture its address, so the first cards do not wait for the last. */
const SHOWN_AT_ONCE = 24;

async function flush(requests: Map<string, (url: string | null) => void>): Promise<void> {
  const asked = [...requests];
  for (let start = 0; start < asked.length; start += SHOWN_AT_ONCE) await show(asked.slice(start, start + SHOWN_AT_ONCE));
  evict();
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') onVisibilityChange();
}

/** The URL already loaded for `reference`, without reading storage. */
export function peekLibraryThumbnailUrl(reference: string): string | null {
  return urls.get(reference) ?? null;
}

/** Loads `reference` as an object URL, batched with every other request made in this tick. */
export function loadLibraryThumbnailUrl(reference: string): Promise<string | null> {
  if (!isLibraryThumbnailReference(reference)) return Promise.resolve(null);
  const known = urls.get(reference);
  if (known) {
    // Touching an entry moves it to the most-recently-used end.
    urls.delete(reference);
    urls.set(reference, known);
    return Promise.resolve(known);
  }
  const pending = inflight.get(reference);
  if (pending) return pending;
  const promise = new Promise<string | null>((resolve) => {
    if (!batch) {
      const requests = new Map<string, (url: string | null) => void>();
      batch = requests;
      queueMicrotask(() => {
        batch = null;
        void flush(requests);
      });
    }
    batch.set(reference, resolve);
  });
  inflight.set(reference, promise);
  return promise;
}

/** Keeps `reference`'s URL from being revoked until the returned release is called. */
export function holdLibraryThumbnailUrl(reference: string): () => void {
  holds.set(reference, (holds.get(reference) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const count = (holds.get(reference) ?? 1) - 1;
    if (count > 0) holds.set(reference, count);
    else holds.delete(reference);
    evict();
  };
}

/** Evicts and revokes all unheld thumbnail object URLs while keeping currently mounted holds alive. */
export function trimUnheldLibraryThumbnailUrls(): void {
  cancelHiddenTrim();
  evict(0);
}

/** Test seam: how many URLs are alive now. */
export function libraryThumbnailUrlCount(): number {
  return urls.size;
}

/** Test seam: revoke every URL and forget every request. */
export function resetLibraryThumbnailUrlsForTests(): void {
  cancelHiddenTrim();
  if (visibilityAttached && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }
  visibilityAttached = false;
  trimmedWhileHidden = false;
  for (const url of urls.values()) revoke(url);
  urls.clear();
  holds.clear();
  inflight.clear();
  batch = null;
}
