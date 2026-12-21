import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/library/libraryDb', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()),
  clearRecentAssets: vi.fn(async () => true),
  deleteRecentAsset: vi.fn(async () => true),
}));
vi.mock('@/lib/recent/recent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/recent/recent')>()),
  clearRecentFiles: vi.fn(() => true),
}));

import { deleteRecentAsset } from '@/lib/library/libraryDb';
import { loadRecentFiles, rememberRecentFile } from '@/lib/recent/recent';
import { useLibraryStore } from '@/state/libraryStore';
import type { RecentAsset } from '@/lib/library/types';

import { createRecentFilesSlice, type RecentFilesSliceState } from './recentFilesSlice';

function memoryWindow(): void {
  const items = new Map<string, string>();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => { items.set(key, value); },
      removeItem: (key: string) => { items.delete(key); },
      clear: () => items.clear(),
    },
  });
}

describe('recent files slice and the library store', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('drops the in-memory recentAssets (thumbnails, handles) when Clear Recent Files succeeds', async () => {
    const asset = { id: 'image:hero.png', updatedAt: 1 } as RecentAsset;
    useLibraryStore.setState({ recentAssets: { [asset.id]: asset } });
    let state = {} as RecentFilesSliceState;
    const slice = createRecentFilesSlice({ set: (partial) => { state = { ...state, ...partial }; } });
    state = { ...state, ...slice };

    await expect(slice.clearRecentFiles()).resolves.toBe(true);
    expect(useLibraryStore.getState().recentAssets).toEqual({});
  });

  it('Remove from List deletes the entry, its saved file access and its in-memory copy', async () => {
    memoryWindow();
    rememberRecentFile({ name: 'kept.png', kind: 'image' });
    rememberRecentFile({ name: 'gone.png', kind: 'image' });
    const gone = { id: 'image:gone.png', updatedAt: 2 } as RecentAsset;
    const kept = { id: 'image:kept.png', updatedAt: 1 } as RecentAsset;
    useLibraryStore.setState({ recentAssets: { [gone.id]: gone, [kept.id]: kept } });
    let state = {} as RecentFilesSliceState;
    const slice = createRecentFilesSlice({ set: (partial) => { state = { ...state, ...partial }; } });

    await expect(slice.removeRecentFile({ id: gone.id })).resolves.toBe(true);
    expect(deleteRecentAsset).toHaveBeenCalledWith(gone.id);
    expect(Object.keys(useLibraryStore.getState().recentAssets)).toEqual([kept.id]);
    expect(state.recentFiles.map((entry) => entry.id)).toEqual([kept.id]);
    expect(loadRecentFiles().map((entry) => entry.id)).toEqual([kept.id]);
  });

  it('keeps the entry when its saved file access could not be deleted', async () => {
    memoryWindow();
    rememberRecentFile({ name: 'stuck.png', kind: 'image' });
    const stuck = { id: 'image:stuck.png', updatedAt: 1 } as RecentAsset;
    useLibraryStore.setState({ recentAssets: { [stuck.id]: stuck } });
    vi.mocked(deleteRecentAsset).mockResolvedValueOnce(false);
    let state = {} as RecentFilesSliceState;
    const slice = createRecentFilesSlice({ set: (partial) => { state = { ...state, ...partial }; } });

    await expect(slice.removeRecentFile({ id: stuck.id })).resolves.toBe(false);
    expect(Object.keys(useLibraryStore.getState().recentAssets)).toEqual([stuck.id]);
    expect(state.recentFiles).toBeUndefined();
    expect(loadRecentFiles().map((entry) => entry.id)).toEqual([stuck.id]);
  });
});
