import { afterEach, describe, expect, it } from 'vitest';

import {
  clearProjectThumbnailCacheForTests,
  MAX_PROJECT_THUMBNAIL_CACHE_CHARS,
  MAX_PROJECT_THUMBNAIL_CACHE_ENTRIES,
  readCachedProjectThumbnail,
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

afterEach(clearProjectThumbnailCacheForTests);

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
});
