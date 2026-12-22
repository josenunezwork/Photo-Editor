// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import { resetLibraryThumbnailUrlsForTests, trimUnheldLibraryThumbnailUrls } from '@/lib/library/libraryThumbnailUrls';
import { useLibraryThumbnail } from './useLibraryThumbnailSource';

const THUMB = 'data:image/png;base64,AAAA';

afterEach(() => {
  cleanup();
  resetLibraryThumbnailUrlsForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('never returns a revoked blob URL when a tile temporarily releases its hold and the cache trims', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  let next = 0;
  const revoked: string[] = [];
  URL.createObjectURL = vi.fn(() => `blob:thumb-${++next}`);
  URL.revokeObjectURL = vi.fn((url: string) => { revoked.push(url); });

  await saveProject({ id: 'p2', name: 'Catalogue', createdAt: 1, updatedAt: 2, documents: [
    { id: 'a', title: 'A', width: 10, height: 10, layerCount: 1, thumbnail: THUMB, addedAt: 1, source: { kind: 'placeholder', reason: 'remote-handle' } },
  ] });
  const reference = (await loadProject('p2'))!.documents[0]!.thumbnail!;

  const seenAfterTrim: Array<string | null> = [];
  let recording = false;
  const view = renderHook(({ value }: { value: string | null }) => {
    const result = useLibraryThumbnail(value);
    if (recording) seenAfterTrim.push(result.source);
    return result;
  }, { initialProps: { value: reference as string | null } });

  await waitFor(() => expect(view.result.current).toEqual({ source: 'blob:thumb-1', pending: false }));

  // Release the hold (e.g. a sharp preview took over or the tile scrolled off-screen), then trim.
  view.rerender({ value: null });
  expect(view.result.current).toEqual({ source: null, pending: false });
  trimUnheldLibraryThumbnailUrls();
  expect(revoked).toContain('blob:thumb-1');

  // Re-asking for the same reference must never hand the revoked URL back before reload finishes.
  recording = true;
  view.rerender({ value: reference });
  await waitFor(() => expect(view.result.current).toEqual({ source: 'blob:thumb-2', pending: false }));
  expect(seenAfterTrim).not.toContain('blob:thumb-1');
});
