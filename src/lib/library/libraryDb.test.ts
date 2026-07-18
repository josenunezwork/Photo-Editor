import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_LIBRARY_PROJECT_NOTES_CHARS,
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
import type { LibraryProject, LibraryProjectSyncMeta, RecentAsset } from './types';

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

/**
 * Inserts a raw (unvalidated) record straight into a store to exercise load
 * tolerance. Defaults to the current DB version (2); pass `version: 1` to
 * simulate a database created before the IMP7 v1 → v2 upgrade.
 */
function putRaw(store: string, value: unknown, version = 2): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library', version);
    // Create the stores when this is the first open (e.g. the v1-migration test
    // opens a fresh factory at version 1 before the module ever touches it).
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) {
        db.createObjectStore('projects', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('recentAssets')) {
        db.createObjectStore('recentAssets', { keyPath: 'id' });
      }
    };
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

  it('loads a raw v1-shaped record with the new IMP7 fields undefined', async () => {
    // Only the fields a pre-IMP7 record ever had; no notes/colorTag/sync, and a
    // document ref without lastOpenedAt/openCount/revisionAtAdd/storageBytes.
    const legacy = {
      id: 'legacy',
      name: 'Legacy project',
      createdAt: 1,
      updatedAt: 2,
      documents: [
        {
          id: 'legacy-doc',
          title: 'old.png',
          width: 640,
          height: 480,
          layerCount: 2,
          thumbnail: null,
          source: { kind: 'snapshot', tileDocumentId: 'library/legacy-doc' },
          addedAt: 1,
        },
      ],
    };
    await putRaw('projects', legacy);

    const loaded = await loadProject('legacy');
    expect(loaded).toEqual(legacy);
    expect(loaded?.notes).toBeUndefined();
    expect(loaded?.colorTag).toBeUndefined();
    expect(loaded?.lastOpenedAt).toBeUndefined();
    expect(loaded?.openCount).toBeUndefined();
    expect(loaded?.sync).toBeUndefined();
    const doc = loaded?.documents[0];
    expect(doc?.lastOpenedAt).toBeUndefined();
    expect(doc?.revisionAtAdd).toBeUndefined();
    expect(doc?.storageBytes).toBeUndefined();
  });

  it('round-trips notes, color, analytics counters, sync meta and placeholder sources', async () => {
    const sync: LibraryProjectSyncMeta = {
      enabled: true,
      syncedAt: 4_200,
      remoteRev: 7,
      lastError: null,
      replacedRemoteAt: null,
    };
    const project = makeProject({
      id: 'rich',
      notes: 'Colour-grade the sunset frames.',
      colorTag: 'purple',
      lastOpenedAt: 5_000,
      openCount: 3,
      sync,
      documents: [
        {
          id: 'snap-doc',
          title: 'hero.png',
          width: 1600,
          height: 1000,
          layerCount: 3,
          thumbnail: 'data:image/png;base64,AAAA',
          source: { kind: 'snapshot', tileDocumentId: 'library/snap-doc' },
          addedAt: 1_500,
          lastOpenedAt: 4_800,
          openCount: 2,
          revisionAtAdd: 11,
          storageBytes: 2_048,
        },
        {
          id: 'placeholder-doc',
          title: 'onlaptop.psd',
          width: 800,
          height: 600,
          layerCount: 1,
          thumbnail: null,
          source: { kind: 'placeholder', reason: 'remote-handle' },
          addedAt: 1_600,
        },
      ],
    });
    await saveProject(project);

    expect(await loadProject('rich')).toEqual(project);
  });

  it('rejects a non-string notes value and drops the corrupt record on load', async () => {
    await expect(
      saveProject(makeProject({ notes: 42 as unknown as string })),
    ).rejects.toThrow();

    await putRaw('projects', { ...makeProject({ id: 'bad-notes' }), notes: 42 });
    expect(await loadProject('bad-notes')).toBeNull();
  });

  it('rejects notes longer than the character cap', async () => {
    await expect(
      saveProject(makeProject({ notes: 'x'.repeat(MAX_LIBRARY_PROJECT_NOTES_CHARS + 1) })),
    ).rejects.toThrow(/notes exceed/);
    expect(await loadProjects()).toEqual([]);
  });

  it('rejects a color tag outside the eight-value set and drops it on load', async () => {
    await expect(
      saveProject(makeProject({ colorTag: 'chartreuse' as never })),
    ).rejects.toThrow(/color tag/);

    await putRaw('projects', { ...makeProject({ id: 'bad-color' }), colorTag: 'chartreuse' });
    expect(await loadProject('bad-color')).toBeNull();
  });

  it('round-trips document cull rating and flag fields', async () => {
    const project = makeProject({
      id: 'cull',
      documents: [
        {
          id: 'rated',
          title: 'a.png',
          width: 100,
          height: 100,
          layerCount: 1,
          thumbnail: null,
          source: { kind: 'snapshot', tileDocumentId: 'library/rated' },
          addedAt: 1,
          rating: 5,
          flag: 'pick',
        },
        {
          id: 'rejected',
          title: 'b.png',
          width: 100,
          height: 100,
          layerCount: 1,
          thumbnail: null,
          source: { kind: 'snapshot', tileDocumentId: 'library/rejected' },
          addedAt: 2,
          rating: 1,
          flag: 'reject',
        },
      ],
    });
    await saveProject(project);

    const loaded = await loadProject('cull');
    expect(loaded).toEqual(project);
    expect(loaded?.documents[0]?.rating).toBe(5);
    expect(loaded?.documents[0]?.flag).toBe('pick');
    expect(loaded?.documents[1]?.flag).toBe('reject');
  });

  it('drops a record with an out-of-range or non-integer rating on load', async () => {
    await putRaw('projects', {
      ...makeProject({ id: 'bad-rating-high' }),
      documents: [{ ...makeProject().documents[0], rating: 6 }],
    });
    expect(await loadProject('bad-rating-high')).toBeNull();

    await putRaw('projects', {
      ...makeProject({ id: 'bad-rating-frac' }),
      documents: [{ ...makeProject().documents[0], rating: 2.5 }],
    });
    expect(await loadProject('bad-rating-frac')).toBeNull();

    await putRaw('projects', {
      ...makeProject({ id: 'bad-rating-zero' }),
      documents: [{ ...makeProject().documents[0], rating: 0 }],
    });
    expect(await loadProject('bad-rating-zero')).toBeNull();
  });

  it('drops a record with an unknown flag value on load', async () => {
    await putRaw('projects', {
      ...makeProject({ id: 'bad-flag' }),
      documents: [{ ...makeProject().documents[0], flag: 'maybe' }],
    });
    expect(await loadProject('bad-flag')).toBeNull();
  });

  it('drops a project whose sync meta is malformed', async () => {
    await putRaw('projects', {
      ...makeProject({ id: 'bad-sync' }),
      sync: { enabled: 'yes', syncedAt: 'nope' },
    });
    expect(await loadProject('bad-sync')).toBeNull();
  });

  it('opens a database created at version 1 and reads it back at version 2', async () => {
    // Simulate a pre-IMP7 install: create the DB at version 1 and write a valid
    // record before the module (which opens at version 2) ever touches it.
    const legacy = makeProject({ id: 'v1-record' });
    await putRaw('projects', legacy, 1);

    // The first module open triggers the v1 → v2 upgrade; the record survives.
    expect(await loadProject('v1-record')).toEqual(legacy);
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
