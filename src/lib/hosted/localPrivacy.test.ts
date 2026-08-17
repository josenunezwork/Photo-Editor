import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { eraseLocalWorkspaceData } from '@/lib/hosted/localPrivacy';
import { clearRecentAssets } from '@/lib/library/libraryDb';

// The recents side table lives inside `gimpshop-library`, which the erase must
// keep. Mocking the one exported clear lets these tests pin both halves of that
// split without standing up the whole Library database.
vi.mock('@/lib/library/libraryDb', () => ({
  clearRecentAssets: vi.fn(async () => true),
}));

const clearRecentAssetsMock = vi.mocked(clearRecentAssets);

beforeEach(() => {
  clearRecentAssetsMock.mockReset();
  clearRecentAssetsMock.mockResolvedValue(true);
});

function memoryStorage(entries: Record<string, string>): Storage {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hosted local privacy cleanup', () => {
  it('removes only GIMPshop-owned browser keys', async () => {
    const local = memoryStorage({
      'gimpshop:appearance': '{}',
      'gimpshop.recentFiles.v1': '[]',
      unrelated: 'keep-me',
    });
    const session = memoryStorage({
      'gimpshop.hosted.client-instance.v1': 'id',
      unrelated: 'keep-me-too',
    });
    vi.stubGlobal('window', { localStorage: local, sessionStorage: session });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: true });
    expect(local.getItem('gimpshop:appearance')).toBeNull();
    expect(local.getItem('gimpshop.recentFiles.v1')).toBeNull();
    expect(local.getItem('unrelated')).toBe('keep-me');
    expect(session.getItem('gimpshop.hosted.client-instance.v1')).toBeNull();
    expect(session.getItem('unrelated')).toBe('keep-me-too');
  });

  it('reports incomplete cleanup when browser storage is unavailable', async () => {
    vi.stubGlobal('window', {
      get localStorage() { throw new Error('blocked'); },
      get sessionStorage() { throw new Error('blocked'); },
    });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false });
  });

  it('deletes the exact list of session-byproduct databases', async () => {
    const deleted: string[] = [];
    const indexedDb = {
      deleteDatabase(name: string) {
        deleted.push(name);
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
        return request;
      },
    };
    vi.stubGlobal('window', { localStorage: memoryStorage({}), sessionStorage: memoryStorage({}) });
    vi.stubGlobal('indexedDB', indexedDb);

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: true });
    expect(deleted).toEqual([
      'gimpshop-recovery',
      'gimpshop-tile-checkpoints',
      'gimpshop-automation-memory',
      'gimpshop-automation-jobs',
      'gimpshop-agent-run-history',
      'gimpshop-spatial-masks',
      'gimpshop-generated-references',
      'gimpshop-creative-studio',
    ]);
  });

  it('never destroys the durable Library databases', async () => {
    const deleted: string[] = [];
    vi.stubGlobal('window', { localStorage: memoryStorage({}), sessionStorage: memoryStorage({}) });
    vi.stubGlobal('indexedDB', {
      deleteDatabase(name: string) {
        deleted.push(name);
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
        return request;
      },
    });

    await eraseLocalWorkspaceData();
    expect(deleted).not.toContain('gimpshop-library');
    expect(deleted).not.toContain('gimpshop-library-tiles');
  });

  it('empties the recents side table so thumbnails and file handles do not survive', async () => {
    vi.stubGlobal('window', { localStorage: memoryStorage({}), sessionStorage: memoryStorage({}) });
    vi.stubGlobal('indexedDB', {
      deleteDatabase() {
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
        return request;
      },
    });

    await eraseLocalWorkspaceData();
    expect(clearRecentAssetsMock).toHaveBeenCalledTimes(1);
  });

  it('reports incomplete cleanup when the recents side table cannot be emptied', async () => {
    clearRecentAssetsMock.mockResolvedValue(false);
    vi.stubGlobal('window', { localStorage: memoryStorage({}), sessionStorage: memoryStorage({}) });
    vi.stubGlobal('indexedDB', {
      deleteDatabase() {
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
        return request;
      },
    });

    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false });
  });
});
