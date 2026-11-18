// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, expect, it, vi } from 'vitest';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useProjectWithThumbnailDataUrls } from './useLibraryThumbnailSource';

const THUMB = 'data:image/png;base64,AAAA';

afterEach(() => { vi.unstubAllGlobals(); });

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
