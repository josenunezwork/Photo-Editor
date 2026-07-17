import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_LIBRARY_THUMBNAIL_BYTES,
  MAX_RECENT_ASSETS,
  clearRecentAssets,
  deleteProject,
  deleteRecentAsset,
  loadProject,
  loadProjects,
  loadRecentAsset,
  loadRecentAssets,
  recentAssetId,
  saveProject,
  saveRecentAsset,
} from './libraryDb';
import type { LibraryProject, RecentAsset } from './types';

function makeProject(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'project-1',
    name: 'Campaign',
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [
      {
        id: 'doc-1',
        title: 'hero.png',
        width: 1600,
        height: 1000,
        layerCount: 3,
        thumbnail: 'data:image/png;base64,AAAA',
        source: { kind: 'snapshot', tileDocumentId: 'library/doc-1' },
        addedAt: 1_500,
      },
    ],
    ...overrides,
  };
}

/** Inserts a raw (unvalidated) record straight into a store to exercise load tolerance. */
function putRaw(store: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library', 1);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value as never);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('raw put failed'));
      };
    };
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

describe('recentAssetId', () => {
  it('is deterministic per name + kind', () => {
    expect(recentAssetId('photo.png', 'image')).toBe(recentAssetId('photo.png', 'image'));
    expect(recentAssetId('photo.png', 'image')).not.toBe(recentAssetId('photo.png', 'project'));
  });
});

describe('libraryDb projects', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('round-trips a project through save/load/delete', async () => {
    const project = makeProject();
    await saveProject(project);

    expect(await loadProject('project-1')).toEqual(project);
    expect(await loadProjects()).toEqual([project]);

    await deleteProject('project-1');
    expect(await loadProject('project-1')).toBeNull();
    expect(await loadProjects()).toEqual([]);
  });

  it('sorts loaded projects by updatedAt descending', async () => {
    await saveProject(makeProject({ id: 'old', updatedAt: 1 }));
    await saveProject(makeProject({ id: 'new', updatedAt: 9 }));
    await saveProject(makeProject({ id: 'mid', updatedAt: 5 }));

    expect((await loadProjects()).map((project) => project.id)).toEqual(['new', 'mid', 'old']);
  });

  it('persists a re-openable file handle via structured clone', async () => {
    const handle = { name: 'hero.psd', kind: 'file' } as unknown as FileSystemFileHandle;
    const project = makeProject({
      documents: [
        {
          id: 'doc-h',
          title: 'hero.psd',
          width: 800,
          height: 600,
          layerCount: 1,
          thumbnail: null,
          source: { kind: 'handle', handle },
          addedAt: 10,
        },
      ],
    });
    await saveProject(project);

    const loaded = await loadProject('project-1');
    const source = loaded?.documents[0]?.source;
    expect(source?.kind).toBe('handle');
    expect(source && source.kind === 'handle' ? source.handle.name : null).toBe('hero.psd');
  });

  it('rejects an oversized thumbnail without persisting the record', async () => {
    const project = makeProject({
      documents: [
        {
          id: 'doc-big',
          title: 'huge.png',
          width: 10,
          height: 10,
          layerCount: 1,
          thumbnail: 'x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES + 1),
          source: { kind: 'snapshot', tileDocumentId: 'library/doc-big' },
          addedAt: 1,
        },
      ],
    });

    await expect(saveProject(project)).rejects.toThrow(/thumbnail exceeds/);
    expect(await loadProjects()).toEqual([]);
  });

  it('rejects a malformed project', async () => {
    await expect(saveProject({ id: '', name: 'bad', createdAt: 0, updatedAt: 0, documents: [] })).rejects.toThrow();
  });

  it('skips corrupt project records on load', async () => {
    const project = makeProject();
    await saveProject(project);
    await putRaw('projects', { id: 'corrupt', name: 42, documents: 'nope' });

    expect(await loadProjects()).toEqual([project]);
    expect(await loadProject('corrupt')).toBeNull();
  });

  it('persists many concurrent distinct-project writes', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_unused, index) => saveProject(makeProject({ id: `p-${index}`, updatedAt: index }))),
    );

    expect(await loadProjects()).toHaveLength(12);
  });
});

describe('libraryDb recent assets', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  function makeAsset(overrides: Partial<RecentAsset> = {}): RecentAsset {
    return { id: 'asset-1', thumbnail: 'data:image/png;base64,AAAA', updatedAt: 100, ...overrides };
  }

  it('round-trips an asset through save/load/delete/clear', async () => {
    const asset = makeAsset();
    await saveRecentAsset(asset);

    expect(await loadRecentAsset('asset-1')).toEqual(asset);
    expect(await loadRecentAssets()).toEqual([asset]);

    await deleteRecentAsset('asset-1');
    expect(await loadRecentAsset('asset-1')).toBeNull();

    await saveRecentAsset(makeAsset({ id: 'asset-2' }));
    await clearRecentAssets();
    expect(await loadRecentAssets()).toEqual([]);
  });

  it('persists an optional handle and omitted thumbnail', async () => {
    const handle = { name: 'shot.jpg', kind: 'file' } as unknown as FileSystemFileHandle;
    await saveRecentAsset({ id: 'asset-h', handle, updatedAt: 5 });

    const loaded = await loadRecentAsset('asset-h');
    expect(loaded?.thumbnail).toBeUndefined();
    expect(loaded?.handle?.name).toBe('shot.jpg');
  });

  it('serializes concurrent writes and prunes to the residency cap', async () => {
    const total = MAX_RECENT_ASSETS + 6;
    await Promise.all(
      Array.from({ length: total }, (_unused, index) =>
        saveRecentAsset(makeAsset({ id: `asset-${index}`, updatedAt: index })),
      ),
    );

    const remaining = await loadRecentAssets();
    // Serialized read-modify-write prune keeps exactly the cap, retaining the newest.
    expect(remaining).toHaveLength(MAX_RECENT_ASSETS);
    expect(Math.min(...remaining.map((asset) => asset.updatedAt))).toBe(total - MAX_RECENT_ASSETS);
  });

  it('rejects an oversized recent-asset thumbnail', async () => {
    await expect(
      saveRecentAsset(makeAsset({ thumbnail: 'x'.repeat(MAX_LIBRARY_THUMBNAIL_BYTES + 1) })),
    ).rejects.toThrow(/thumbnail exceeds/);
    expect(await loadRecentAssets()).toEqual([]);
  });

  it('skips corrupt recent-asset records on load', async () => {
    const asset = makeAsset();
    await saveRecentAsset(asset);
    await putRaw('recentAssets', { id: 'corrupt', updatedAt: 'nope' });

    expect(await loadRecentAssets()).toEqual([asset]);
    expect(await loadRecentAsset('corrupt')).toBeNull();
  });
});
