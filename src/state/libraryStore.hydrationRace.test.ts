import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject, RecentAsset } from '@/lib/library/types';

const reads = vi.hoisted(() => ({
  projects: null as Promise<LibraryProject[]> | null,
  recentAssets: null as Promise<RecentAsset[]> | null,
}));

vi.mock('@/lib/library/libraryDb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...actual,
    loadProjectsStrict: () => reads.projects ?? actual.loadProjectsStrict(),
    loadRecentAssetsStrict: () => reads.recentAssets ?? actual.loadRecentAssetsStrict(),
  };
});

import { runImageMethodTransaction } from '@/lib/library/imageMethodRows';
import { loadRecentAssetsStrict } from '@/lib/library/libraryDb';
import { useLibraryStore } from './libraryStore';

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  reads.projects = null;
  reads.recentAssets = null;
  useLibraryStore.setState({ projects: [], recentAssets: {} });
});

it('keeps a recent file saved while hydration was still reading', async () => {
  const store = useLibraryStore.getState();
  await store.putRecentAsset('image:old.png', { id: 'image:old.png', thumbnail: 'data:image/png;base64,AAAA', updatedAt: 1 });
  useLibraryStore.setState({ recentAssets: {} });

  // Hydration reads the side table before the save below, and publishes after it.
  let releaseProjects: (projects: LibraryProject[]) => void = () => undefined;
  reads.projects = new Promise(resolve => { releaseProjects = resolve; });
  reads.recentAssets = loadRecentAssetsStrict();
  await reads.recentAssets;
  const hydration = store.hydrateLibrary();
  await store.putRecentAsset('image:new.png', { id: 'image:new.png', thumbnail: 'data:image/png;base64,BBBB', updatedAt: 2 });
  releaseProjects([]);
  await hydration;

  const state = useLibraryStore.getState();
  expect(state.hydrationStatus).toBe('ready');
  expect(state.getRecentAsset('image:old.png')?.updatedAt).toBe(1);
  expect(state.getRecentAsset('image:new.png')?.updatedAt).toBe(2);
});

it('removes a deleted look an older build left behind with its project', async () => {
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await runImageMethodTransaction('gone', 'readwrite', (_incarnation, _rows, store) => {
    store.put({ id: JSON.stringify(['image-method-deleted', 'gone', 'look', 'deletion']), projectId: 'gone', deletedAt: 1, rows: [] });
  });
  const left = () => runImageMethodTransaction('gone', 'readonly', (_incarnation, rows) => rows.length, 'deleted');
  expect(await left()).toBe(1);
  await useLibraryStore.getState().hydrateLibrary();
  await vi.waitFor(async () => expect(await left()).toBe(0));
});
