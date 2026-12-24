import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/library/libraryDb', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()),
  clearRecentAssets: vi.fn(async () => true),
}));
vi.mock('@/lib/recent/recentFiles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/recent/recentFiles')>()),
  clearRecentFiles: vi.fn(() => true),
}));

import { useLibraryStore } from '@/state/libraryStore';
import type { RecentAsset } from '@/lib/library/types';

import { createRecentFilesSlice, type RecentFilesSliceState } from './recentFilesSlice';

describe('recent files slice and the library store', () => {
  it('drops the in-memory recentAssets (thumbnails, handles) when Clear Recent Files succeeds', async () => {
    const asset = { id: 'image:hero.png', updatedAt: 1 } as RecentAsset;
    useLibraryStore.setState({ recentAssets: { [asset.id]: asset } });
    let state = {} as RecentFilesSliceState;
    const slice = createRecentFilesSlice({ set: (partial) => { state = { ...state, ...partial }; } });
    state = { ...state, ...slice };

    await expect(slice.clearRecentFiles()).resolves.toBe(true);
    expect(useLibraryStore.getState().recentAssets).toEqual({});
  });
});
