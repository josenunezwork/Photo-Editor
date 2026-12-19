// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import { resetLibraryThumbnailUrlsForTests, trimUnheldLibraryThumbnailUrls } from '@/lib/library/libraryThumbnailUrls';
import type { LibraryProject } from '@/lib/library/types';
import { useLibraryThumbnail, useProjectWithThumbnailDataUrls } from './useLibraryThumbnailSource';

const THUMB = 'data:image/png;base64,AAAA';

afterEach(() => {
  cleanup();
  resetLibraryThumbnailUrlsForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('never hands out unresolved thumbnails, and a store update that keeps them resolves at once', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 2, documents: [
    { id: 'a', title: 'A', width: 10, height: 10, layerCount: 1, thumbnail: THUMB, addedAt: 1, source: { kind: 'placeholder', reason: 'remote-handle' } },
  ] });
  const read = (await loadProject('p'))!;
  const seen: (string | null | undefined)[] = [];
  const view = renderHook(({ project }: { project: LibraryProject | null }) => {
    const resolved = useProjectWithThumbnailDataUrls(project);
    seen.push(resolved ? resolved.documents[0]?.thumbnail : undefined);
    return resolved;
  }, { initialProps: { project: read as LibraryProject | null } });

  expect(view.result.current).toBeNull();
  await waitFor(() => expect(view.result.current?.documents[0]?.thumbnail).toBe(THUMB));

  // A rating changes the project's identity but not its thumbnail reference.
  const rated = { ...read, documents: read.documents.map((doc) => ({ ...doc, rating: 4 })) };
  view.rerender({ project: rated });
  expect(view.result.current?.documents[0]).toMatchObject({ rating: 4, thumbnail: THUMB });
  expect(seen.filter((value) => value !== undefined && value !== THUMB)).toEqual([]);
  expect(seen.slice(seen.indexOf(THUMB))).not.toContain(undefined);

  view.rerender({ project: null });
  expect(view.result.current).toBeNull();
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
