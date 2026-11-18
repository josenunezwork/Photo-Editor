import { IDBFactory, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appendProjectDocuments, loadProject, saveProject } from './libraryDb';
import {
  MAX_LIBRARY_THUMBNAIL_URLS,
  holdLibraryThumbnailUrl,
  libraryThumbnailUrlCount,
  loadLibraryThumbnailUrl,
  peekLibraryThumbnailUrl,
  resetLibraryThumbnailUrlsForTests,
} from './libraryThumbnailUrls';
import type { LibraryDocumentRef } from './types';

const PNG_BODY = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function photo(index: number): LibraryDocumentRef {
  return {
    id: `ref-${index.toString()}`,
    title: `IMG_${index.toString()}`,
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: `data:image/png;base64,${PNG_BODY}`,
    source: { kind: 'handle', handle: { kind: 'file', name: `IMG_${index.toString()}.jpg` } as unknown as FileSystemFileHandle },
    addedAt: 1_000 + index,
  };
}

async function storedReferences(count: number): Promise<string[]> {
  await saveProject({ id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 2, documents: [] });
  for (let start = 0; start < count; start += 200) {
    await appendProjectDocuments('p', Array.from({ length: Math.min(200, count - start) }, (_, offset) => photo(start + offset)), 10 + start);
  }
  return (await loadProject('p'))!.documents.map((doc) => doc.thumbnail!);
}

describe('Library thumbnail object URLs', () => {
  let created: string[];
  let revoked: string[];

  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    created = [];
    revoked = [];
    let next = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:thumb-${(next++).toString()}`;
      created.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => { revoked.push(url); });
  });

  afterEach(() => {
    resetLibraryThumbnailUrlsForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reads every request made in one tick in one batch and makes one URL per thumbnail', async () => {
    const references = await storedReferences(30);
    const get = vi.spyOn(FakeObjectStore.prototype, 'get');

    const urls = await Promise.all([...references, ...references].map(loadLibraryThumbnailUrl));

    expect(new Set(urls).size).toBe(30);
    expect(created).toHaveLength(30);
    expect(get).toHaveBeenCalledTimes(30);
    expect(peekLibraryThumbnailUrl(references[0]!)).toBe(urls[0]);
    expect(await loadLibraryThumbnailUrl('data:image/png;base64,AAAA')).toBeNull();
  });

  it('evicts and revokes the least recently used URLs past the cap, never one still held', async () => {
    const extra = 25;
    const references = await storedReferences(MAX_LIBRARY_THUMBNAIL_URLS + extra);
    const release = holdLibraryThumbnailUrl(references[0]!);

    const urls = await Promise.all(references.map(loadLibraryThumbnailUrl));

    expect(libraryThumbnailUrlCount()).toBe(MAX_LIBRARY_THUMBNAIL_URLS);
    expect(revoked).toHaveLength(extra);
    // The held first photo survives; the next oldest go.
    expect(revoked).not.toContain(urls[0]);
    expect(revoked).toEqual(urls.slice(1, extra + 1));
    expect(peekLibraryThumbnailUrl(references[1]!)).toBeNull();

    release();
    await loadLibraryThumbnailUrl(references[1]!);
    expect(revoked).toContain(urls[0]);
    expect(libraryThumbnailUrlCount()).toBe(MAX_LIBRARY_THUMBNAIL_URLS);
  }, 60_000);
});
