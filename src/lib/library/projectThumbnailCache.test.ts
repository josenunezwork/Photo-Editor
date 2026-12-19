import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  clearProjectThumbnailCacheForTests,
  MAX_PROJECT_THUMBNAIL_CACHE_CHARS,
  MAX_PROJECT_THUMBNAIL_CACHE_ENTRIES,
  PROJECT_THUMBNAIL_HIDDEN_TRIM_MS,
  projectThumbnailCacheKey,
  readCachedProjectThumbnail,
  trimProjectThumbnailCache,
  writeCachedProjectThumbnail,
} from './projectThumbnailCache';
import type { LibraryDocumentRef } from './types';

function snapshotRef(id: string, tileDocumentId: string, width = 6000, height = 4000): LibraryDocumentRef {
  return {
    id,
    title: id,
    width,
    height,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId },
  };
}

afterEach(() => {
  clearProjectThumbnailCacheForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('projectThumbnailCache', () => {
  it('serves cached DPR thumbnails at or below the rendered edge and misses when a larger size is needed', () => {
    const ref = snapshotRef('photo-1', 'tile-v1');
    const url320 = 'data:image/webp;base64,UklGRg==';
    const url640 = 'data:image/webp;base64,UklGRhA=';

    writeCachedProjectThumbnail(ref, 320, url320);
    expect(readCachedProjectThumbnail(ref)).toBe(url320);
    expect(readCachedProjectThumbnail(ref, 280)).toBe(url320);
    expect(readCachedProjectThumbnail(ref, 480)).toBeNull();

    writeCachedProjectThumbnail(ref, 640, url640);
    expect(readCachedProjectThumbnail(ref, 480)).toBe(url640);
    // A smaller render never overwrites a sharper cached derivative.
    writeCachedProjectThumbnail(ref, 200, url320);
    expect(readCachedProjectThumbnail(ref, 640)).toBe(url640);
  });

  it('invalidates automatically when a saved or restored version changes the snapshot head', () => {
    const beforeSave = snapshotRef('watch', 'tile-colour');
    const afterSave = snapshotRef('watch', 'tile-bw');
    writeCachedProjectThumbnail(beforeSave, 400, 'data:image/webp;base64,UklGRg==');

    expect(readCachedProjectThumbnail(beforeSave, 400)).toBe('data:image/webp;base64,UklGRg==');
    expect(readCachedProjectThumbnail(afterSave, 400)).toBeNull();
  });

  it('rejects non-local URLs and evicts least-recently-used entries past the cap', () => {
    const ref = snapshotRef('external', 'tile-ext');
    writeCachedProjectThumbnail(ref, 400, 'https://example.test/remote.webp');
    expect(readCachedProjectThumbnail(ref)).toBeNull();

    const first = snapshotRef('p0', 'tile-0');
    writeCachedProjectThumbnail(first, 300, 'data:image/png;base64,YQ==');
    for (let index = 1; index <= MAX_PROJECT_THUMBNAIL_CACHE_ENTRIES; index += 1) {
      writeCachedProjectThumbnail(snapshotRef(`p${index}`, `tile-${index}`), 300, 'data:image/png;base64,Yg==');
    }
    expect(readCachedProjectThumbnail(first)).toBeNull();
    expect(readCachedProjectThumbnail(snapshotRef('p1', 'tile-1'))).toBe('data:image/png;base64,Yg==');
  });

  it('bounds the total data-URL size, evicting least-recently-used entries when large PNG fallbacks arrive', () => {
    const big = `data:image/png;base64,${'A'.repeat(Math.floor(MAX_PROJECT_THUMBNAIL_CACHE_CHARS / 3))}`;
    for (let index = 0; index < 4; index += 1) writeCachedProjectThumbnail(snapshotRef(`big${index}`, `tile-big-${index}`), 1024, big);
    expect(readCachedProjectThumbnail(snapshotRef('big0', 'tile-big-0'))).toBeNull();
    expect(readCachedProjectThumbnail(snapshotRef('big3', 'tile-big-3'))).toBe(big);

    const oversized = `data:image/png;base64,${'A'.repeat(MAX_PROJECT_THUMBNAIL_CACHE_CHARS)}`;
    writeCachedProjectThumbnail(snapshotRef('huge', 'tile-huge'), 1024, oversized);
    expect(readCachedProjectThumbnail(snapshotRef('huge', 'tile-huge'))).toBeNull();
    expect(readCachedProjectThumbnail(snapshotRef('big3', 'tile-big-3'))).toBe(big);
  });

  it('caches sharp thumbnails for desktop folder-linked refs by grant, path, and dimensions', () => {
    const folderA: LibraryDocumentRef = {
      id: 'f-1', title: 'chair.jpg', width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'folder', grantId: 'grant-1', path: 'shoot/chair.jpg' },
    };
    const folderB: LibraryDocumentRef = {
      ...folderA, id: 'f-2', source: { kind: 'folder', grantId: 'grant-1', path: 'shoot/lamp.jpg' },
    };
    const folderResized: LibraryDocumentRef = { ...folderA, width: 2000, height: 1500 };

    expect(projectThumbnailCacheKey(folderA)).toBe('folder:grant-1:shoot/chair.jpg:4000:3000');
    writeCachedProjectThumbnail(folderA, 512, 'data:image/webp;base64,UklGRg==');
    expect(readCachedProjectThumbnail(folderA, 480)).toBe('data:image/webp;base64,UklGRg==');
    expect(readCachedProjectThumbnail(folderB, 480)).toBeNull();
    expect(readCachedProjectThumbnail(folderResized, 480)).toBeNull();

    // Same-dimension file replacement updates sourceByteHash and automatically misses the stale entry.
    const hashedV1: LibraryDocumentRef = { ...folderA, sourceByteHash: 'a'.repeat(64) };
    const hashedV2: LibraryDocumentRef = { ...folderA, sourceByteHash: 'b'.repeat(64) };
    expect(projectThumbnailCacheKey(hashedV1)).toBe(`folder:grant-1:shoot/chair.jpg:4000:3000:${'a'.repeat(64)}`);
    writeCachedProjectThumbnail(hashedV1, 512, 'data:image/webp;base64,UklGRhA=');
    expect(readCachedProjectThumbnail(hashedV1, 480)).toBe('data:image/webp;base64,UklGRhA=');
    expect(readCachedProjectThumbnail(hashedV2, 480)).toBeNull();
  });

  it('evicts cached data URLs on explicit trim and after 15 s hidden, cancelling if visible again', () => {
    const listeners = new Set<() => void>();
    const fakeDocument = {
      visibilityState: 'visible',
      addEventListener: (_type: string, listener: () => void) => { listeners.add(listener); },
      removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
      dispatchVisibility: (state: 'visible' | 'hidden') => {
        fakeDocument.visibilityState = state;
        for (const listener of listeners) listener();
      },
    };
    vi.stubGlobal('document', fakeDocument);
    vi.useFakeTimers();

    const ref = snapshotRef('hidden-1', 'tile-h1');
    writeCachedProjectThumbnail(ref, 400, 'data:image/webp;base64,UklGRg==');
    trimProjectThumbnailCache();
    expect(readCachedProjectThumbnail(ref)).toBeNull();

    writeCachedProjectThumbnail(ref, 400, 'data:image/webp;base64,UklGRg==');
    fakeDocument.dispatchVisibility('hidden');
    vi.advanceTimersByTime(PROJECT_THUMBNAIL_HIDDEN_TRIM_MS - 1_000);
    expect(readCachedProjectThumbnail(ref)).toBe('data:image/webp;base64,UklGRg==');

    // Returning before 15 s cancels the trim.
    fakeDocument.dispatchVisibility('visible');
    vi.advanceTimersByTime(PROJECT_THUMBNAIL_HIDDEN_TRIM_MS);
    expect(readCachedProjectThumbnail(ref)).toBe('data:image/webp;base64,UklGRg==');

    // Staying hidden for 15 s clears the cache.
    fakeDocument.dispatchVisibility('hidden');
    vi.advanceTimersByTime(PROJECT_THUMBNAIL_HIDDEN_TRIM_MS);
    expect(readCachedProjectThumbnail(ref)).toBeNull();
  });
});
