import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { eraseLocalWorkspaceData } from '@/lib/hosted/localPrivacy';
import {
  clearCreativeExampleDataV1,
  clearProjectSyncConsentsV1,
  clearRecentAssets,
} from '@/lib/library/libraryDb';
import { clearProviderKeys } from '@/lib/library/providerKeyStore';

// The recents side table lives inside `gimpshop-library`, which the erase must
// keep. Mocking the one exported clear lets these tests pin both halves of that
// split without standing up the whole Library database.
vi.mock('@/lib/library/libraryDb', () => ({
  clearRecentAssets: vi.fn(async () => true),
  clearCreativeExampleDataV1: vi.fn(async () => true),
  clearProjectSyncConsentsV1: vi.fn(async () => ({ complete: true, changedProjects: [] })),
}));

// The ADR 0046 BYO-key side table lives in that same kept database, and is
// mocked for the same reason.
vi.mock('@/lib/library/providerKeyStore', () => ({
  clearProviderKeys: vi.fn(async () => true),
}));

const clearRecentAssetsMock = vi.mocked(clearRecentAssets);
const clearProviderKeysMock = vi.mocked(clearProviderKeys);

beforeEach(() => {
  clearRecentAssetsMock.mockReset();
  clearRecentAssetsMock.mockResolvedValue(true);
  clearProviderKeysMock.mockReset();
  clearProviderKeysMock.mockResolvedValue(true);
  vi.mocked(clearCreativeExampleDataV1).mockReset();
  vi.mocked(clearCreativeExampleDataV1).mockResolvedValue(true);
  vi.mocked(clearProjectSyncConsentsV1).mockReset();
  vi.mocked(clearProjectSyncConsentsV1).mockResolvedValue({ complete: true, changedProjects: [] });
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
  it('removes Cloud backup consent while preserving Library project bytes', async () => {
    vi.stubGlobal('window', { localStorage: memoryStorage({}), sessionStorage: memoryStorage({}) });
    await eraseLocalWorkspaceData();
    expect(vi.mocked(clearProjectSyncConsentsV1)).toHaveBeenCalledWith();
  });

  it('reports incomplete cleanup when Cloud backup consent cannot be cleared', async () => {
    vi.mocked(clearProjectSyncConsentsV1).mockRejectedValue(new Error('blocked'));
    vi.stubGlobal('window', { localStorage: memoryStorage({}), sessionStorage: memoryStorage({}) });
    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false });
  });

  it('reports incomplete cleanup when creative companion bytes cannot be erased', async () => {
    vi.stubGlobal('window', { localStorage: memoryStorage({}), sessionStorage: memoryStorage({}) });
    vi.mocked(clearCreativeExampleDataV1).mockResolvedValue(false);
    await expect(eraseLocalWorkspaceData()).resolves.toEqual({ complete: false });
  });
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
      'gimpshop-agent-project-fanout',
      'gimpshop-spatial-masks',
      'gimpshop-generated-references',
      'gimpshop-batch-result-previews',
      'gimpshop-project-consistency',
      'gimpshop-brand-kits',
      'gimpshop-project-deliveries',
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

  it('empties the BYO-key side table so a stored provider key does not survive', async () => {
    vi.stubGlobal('window', { localStorage: memoryStorage({}), sessionStorage: memoryStorage({}) });
    vi.stubGlobal('indexedDB', {
      deleteDatabase() {
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => request.onsuccess?.call(request, new Event('success')));
        return request;
      },
    });

    await eraseLocalWorkspaceData();
    expect(clearProviderKeysMock).toHaveBeenCalledTimes(1);
  });

  it('reports incomplete cleanup when the BYO-key side table cannot be emptied', async () => {
    // ADR 0046 names account erase as one of the two kill paths, so a key that
    // may still be on disk must never be reported as a complete erase.
    clearProviderKeysMock.mockResolvedValue(false);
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
