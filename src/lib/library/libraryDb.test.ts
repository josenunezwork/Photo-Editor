import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_DOCUMENT_VERSIONS,
  MAX_LIBRARY_PROJECT_DECISIONS,
  MAX_LIBRARY_PROJECT_NOTES_CHARS,
  MAX_LIBRARY_THUMBNAIL_BYTES,
  MAX_PROJECT_BRIEF_LINE_CHARS,
  MAX_PROJECT_BRIEF_LINES,
  MAX_PROJECT_BRIEF_OBJECTIVE_CHARS,
  MAX_PROJECT_DECISION_NOTE_CHARS,
  MAX_RECENT_ASSETS,
  appendProjectDocument,
  adoptRemoteProjectIfCurrentV1,
  beginProjectSyncConsentV1,
  claimTileDeletion,
  clearProjectSyncConsentsV1,
  commitProjectSyncMetaIfCurrentV1,
  clearRecentAssets,
  deleteRecentAsset,
  completeTileDeletion,
  deleteProjectWithTileIntegrity,
  deleteProject,
  failTileDeletion,
  duplicateProjectWithTileIntegrity,
  createProjectSubsetWithTileIntegrity,
  createCurrentProjectReader,
  loadProject,
  loadProjectStrict,
  loadProjects,
  loadProjectSyncAuthoritiesForAccountV1,
  loadRecentAssetsStrict,
  loadTileMaintenanceRecords,
  materializeRemotePendingProjectDocument,
  mutateProject,
  mutateProjectTileReferences,
  pushProjectDocumentVersion,
  pushProjectDocumentVersionIfCapacityV1,
  reconcileTileIntegrity,
  removeProjectDocument,
  replaceProjectWithTileIntegrity,
  reserveTileProvisioning,
  reserveFreshTileProvisioningBatch,
  recentAssetId,
  readProjectIncarnationV1,
  readProjectSyncAuthorityV1,
  readProjectSyncWriteReplayV2,
  reserveProjectSyncOperationV2,
  clearProjectSyncOperationV2,
  restoreProjectDocumentVersion,
  saveProject,
  saveRecentAsset,
  installRemoteProjectLocalOnlyV1,
  withLibraryThumbnailDataUrls,
} from './libraryDb';
import { reserveProjectName } from './projectNames';
import { TILE_EXPLICIT_DELETE_GRACE_MS, TILE_PROVISIONING_GRACE_MS, TILE_REPAIR_ORPHAN_GRACE_MS, tileMaintenanceId } from './tileIntegrity';
import { useLibraryStore } from '@/state/libraryStore';
import { groupProductFamilies } from '@/ui/projects/families-lazy/productFamilies';
import type {
  LibraryDocumentRef,
  LibraryProductFamilyOverride,
  LibraryProject,
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
  LibraryProjectSyncMeta,
  RecentAsset,
} from './types';


/**
 * Project reads name stored thumbnails by reference; these assertions compare
 * the thumbnails themselves, as a reader that needs the bytes gets them.
 */
async function resolved<T>(value: T): Promise<T> {
  if (Array.isArray(value)) return Promise.all(value.map((item: unknown) => resolved(item))) as Promise<T>;
  if (!value || typeof value !== 'object') return value;
  if ('documents' in value && Array.isArray((value as { documents: unknown }).documents)) {
    return withLibraryThumbnailDataUrls(value as unknown as LibraryProject) as Promise<T>;
  }
  if ('project' in value) return { ...value, project: await resolved((value as { project: unknown }).project) };
  return value;
}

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

function makeBrief(overrides: Partial<LibraryProjectBriefV1> = {}): LibraryProjectBriefV1 {
  return {
    objective: 'Deliver a warm editorial campaign.',
    keep: ['Natural skin texture'],
    avoid: ['Clipped highlight detail'],
    successChecks: ['Hero frames share one grade'],
    updatedAt: 3_000,
    ...overrides,
  };
}

function makeDecision(overrides: Partial<LibraryProjectDecisionV1> = {}): LibraryProjectDecisionV1 {
  return {
    id: 'decision-1',
    at: 3_100,
    verdict: 'kept',
    note: 'Warm grade settled at the client review.',
    ...overrides,
  };
}

/**
 * Inserts a raw (unvalidated) record straight into a store to exercise load
 * tolerance. Opens the installed DB version; pass an explicit `version` to
 * simulate a database created before one of the additive upgrades — v1 predates
 * the IMP7 optional fields, v2 predates the FA1 `providerKeys` store.
 */
function putRaw(store: string, value: unknown, version?: number): Promise<void> {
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
      if ((version ?? 1) >= 3 && !db.objectStoreNames.contains('providerKeys')) {
        db.createObjectStore('providerKeys', { keyPath: 'id' });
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

function readRawProjects(): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('projects', 'readonly');
      const getAll = tx.objectStore('projects').getAll();
      getAll.onsuccess = () => resolve(getAll.result);
      getAll.onerror = () => reject(getAll.error ?? new Error('raw read failed'));
      tx.oncomplete = () => db.close();
    };
    request.onerror = () => reject(request.error ?? new Error('raw open failed'));
  });
}

async function currentLibrarySchema(): Promise<{ version: number; stores: string[]; creativeIndexes: string[]; continuityIndexes: string[] }> {
  const request = indexedDB.open('gimpshop-library');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('schema open failed'));
  });
  const schema = {
    version: db.version,
    stores: [...db.objectStoreNames].sort(),
    creativeIndexes: [...db.transaction('creativeExamples', 'readonly').objectStore('creativeExamples').indexNames].sort(),
    continuityIndexes: [...db.transaction('creativeContinuity', 'readonly').objectStore('creativeContinuity').indexNames].sort(),
  };
  db.close();
  return schema;
}

describe('recentAssetId', () => {
  it('is deterministic per name + kind', () => {
    expect(recentAssetId('photo.png', 'image')).toBe(recentAssetId('photo.png', 'image'));
    expect(recentAssetId('photo.png', 'image')).not.toBe(recentAssetId('photo.png', 'project'));
  });
});

/** The project opens without the photo, which is named as unreadable rather than loaded. */
const photoLeftOut = { documents: [], unreadablePhotos: [{ index: 0 }] };

describe('libraryDb projects', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('lets Library writes use a reserved name and moves the drop to the next free name', async () => {
    const source = makeProject({ id: 'source', name: 'Shoot' });
    await saveProject(source);
    const sourceIncarnation = await readProjectIncarnationV1(source.id);
    const base = 'Shoot copy';
    const reservation = reserveProjectName(base, []);
    try {
      const renamed = await mutateProject(source.id, (project) => ({ ...project, name: base }));
      expect(renamed).toMatchObject({ status: 'changed', project: { name: base } });
      const duplicate = await duplicateProjectWithTileIntegrity(source.id, (project) => ({ ...project, id: 'duplicate', name: base }));
      expect(duplicate?.name).toBe(base);
      const subset = await createProjectSubsetWithTileIntegrity({
        sourceProjectId: source.id,
        sourceIncarnation: sourceIncarnation!,
        destinationId: 'subset',
        destinationIncarnation: 'subset-incarnation',
        name: base,
        members: [{ sourceId: source.documents[0]!.id, destinationId: 'subset-doc' }],
      });
      expect(subset).toMatchObject({ status: 'created', project: { name: base } });
      const installed = await installRemoteProjectLocalOnlyV1(makeProject({ id: 'download', name: base, documents: [] }));
      expect(installed).toMatchObject({ status: 'changed', project: { name: base } });
      const upserted = await replaceProjectWithTileIntegrity(makeProject({ id: 'upsert', name: base, documents: [] }));
      expect(upserted.name).toBe(base);
      const dropped = await saveProject(makeProject({ id: 'drop', name: base, documents: [] }), reservation);
      expect(dropped.name).toBe('Shoot copy (2)');
      expect((await loadProjects()).map((project) => project.name).sort()).toEqual([
        base, base, base, base, base, 'Shoot copy (2)',
      ]);
    } finally {
      reservation.release();
    }
  });

  it('takes the next free suffix from the original drop name when the reserved suffix is taken', async () => {
    await saveProject(makeProject({ id: 'base', name: 'Shoot', documents: [] }));
    const reservation = reserveProjectName('Shoot', ['Shoot']);
    const otherDrop = reserveProjectName('Shoot', ['Shoot']);
    try {
      expect(reservation.name).toBe('Shoot (2)');
      expect(otherDrop.name).toBe('Shoot (3)');
      await saveProject(makeProject({ id: 'manual', name: reservation.name, documents: [] }));
      const saved = await saveProject(makeProject({ id: 'drop', name: reservation.name, documents: [] }), reservation);
      expect(saved.name).toBe('Shoot (4)');
    } finally {
      otherDrop.release();
      reservation.release();
    }
  });

  it('checks durable names again when committing a drop reserved from an older Library view', async () => {
    await saveProject(makeProject({ id: 'other-writer', name: 'Shoot', documents: [] }));
    const reservation = reserveProjectName('Shoot', []);
    try {
      expect(reservation.name).toBe('Shoot');
      const saved = await saveProject(makeProject({ id: 'drop', name: reservation.name, documents: [] }), reservation);
      expect(saved.name).toBe('Shoot (2)');
      expect((await loadProject('other-writer'))?.name).toBe('Shoot');
      expect((await loadProject('drop'))?.name).toBe('Shoot (2)');
    } finally {
      reservation.release();
    }
  });

  it('round-trips a project through save/load/delete', async () => {
    const project = makeProject();
    await saveProject(project);

    expect(await resolved(await loadProject('project-1'))).toEqual(project);
    expect(await resolved(await loadProjects())).toEqual([project]);

    await deleteProject('project-1');
    expect(await loadProject('project-1')).toBeNull();
    expect(await loadProjects()).toEqual([]);
  });

  it('creates the current schema through the public one-store project entry', async () => {
    const project = makeProject({ id: 'fresh-schema-project' });
    await saveProject(project);

    expect(await currentLibrarySchema()).toEqual({
      version: 11,
      stores: ['creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts', 'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections', 'imageMethods', 'projectFileHandles', 'projects', 'providerKeys', 'recentAssets'],
      creativeIndexes: ['assignmentId', 'projectId'],
      continuityIndexes: ['assignmentId', 'projectId'],
    });
    expect(await resolved(await loadProjectStrict(project.id))).toEqual(project);
  });

  it('reuses a checked row until another transaction writes or deletes that project', async () => {
    const input = makeProject();
    await saveProject(input);
    const read = createCurrentProjectReader(input.id);
    const first = await read();
    expect(first).toEqual(await loadProjectStrict(input.id));
    expect(first).not.toHaveProperty('storageRevision');
    expect(await read()).toBe(first);

    const write = await mutateProjectTileReferences(input.id, project => ({
      ...project,
      documents: [{ ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 'library/new-head' } }],
    }), 'project-replace');
    if (write.status !== 'changed') throw new Error('The test head was not written');
    read.acceptCommitted(write.project);
    const replaced = await read();
    expect(replaced).toBe(write.project);
    expect(replaced?.updatedAt).toBe(first?.updatedAt);
    expect(replaced?.documents[0]?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'library/new-head' });
    expect(await read()).toBe(replaced);

    await mutateProject(input.id, project => ({ ...project, name: 'Changed by a peer' }));
    read.acceptCommitted({ ...write.project, name: 'Unwritten' });
    expect((await read())?.name).toBe('Changed by a peer');

    await deleteProjectWithTileIntegrity(input.id);
    await expect(read()).resolves.toBeNull();
  });

  it('reads unstamped version 9 projects live and leaves out a malformed photo', async () => {
    const input = makeProject({ documents: [] });
    await putRaw('projects', input, 9);
    const read = createCurrentProjectReader(input.id);
    await expect(read()).resolves.toEqual(input);

    await putRaw('projects', { ...input, name: 'Written without a revision' });
    await expect(read()).resolves.toEqual({ ...input, name: 'Written without a revision' });

    await putRaw('projects', { ...input, documents: [null] });
    await expect(read()).resolves.toMatchObject({ documents: [], unreadablePhotos: [{ index: 0 }] });
  });

  const linkedProject = () => makeProject({
    documents: Array.from({ length: 130 }, (_, index) => ({
      ...makeProject().documents[0]!,
      id: `linked-${index}`,
      thumbnail: null,
      source: { kind: 'handle', handle: { name: `photo-${index}.jpeg`, kind: 'file' } as FileSystemFileHandle },
    })),
  });

  it('reuses the linked bundle when Keep moves a handle and Undo puts it back', async () => {
    const input = linkedProject();
    await putRaw('projects', input, 10);
    await expect(loadProjectStrict(input.id)).resolves.toEqual(input);
    const put = vi.spyOn(IDBObjectStore.prototype, 'put');
    try {
      const project = await saveProject(input);
      expect(project).toEqual(input);
      const [packed] = await readRawProjects();
      expect(packed).toMatchObject({ fileHandlesRevision: expect.any(String) });
      expect(packed).toHaveProperty('documents.129.source.handle', { libraryFileHandleSlot: 129 });
      const move = await mutateProjectTileReferences(input.id, fresh => ({
        ...fresh,
        documents: fresh.documents.map(ref => ref.id === 'linked-129' && ref.source.kind === 'handle' ? {
          ...ref, source: { kind: 'snapshot', tileDocumentId: 'kept' }, originalHandle: ref.source.handle,
        } : ref),
      }), 'project-replace');
      expect(move.status).toBe('changed');
      expect((await loadProjectStrict(input.id))?.documents[129]).toMatchObject({
        originalHandle: { name: 'photo-129.jpeg' }, source: { kind: 'snapshot', tileDocumentId: 'kept' },
      });

      const restored = await mutateProjectTileReferences(input.id, fresh => ({
        ...fresh,
        documents: fresh.documents.map(ref => {
          if (ref.id !== 'linked-129' || !ref.originalHandle) return ref;
          const { originalHandle, ...rest } = ref;
          return { ...rest, source: { kind: 'handle', handle: originalHandle } };
        }),
      }), 'version-eviction');
      expect(restored.status).toBe('changed');
      await expect(loadProjectStrict(input.id)).resolves.toEqual(input);
      const bundles = put.mock.contexts.filter(store => (store as IDBObjectStore).name === 'projectFileHandles');
      expect(bundles).toHaveLength(1);
    } finally {
      put.mockRestore();
    }
  });

  it('rolls the bundle back with a refused project write and rejects a mismatched revision', async () => {
    const input = linkedProject();
    await saveProject(input);
    const [packed] = await readRawProjects();
    const write = IDBObjectStore.prototype.put;
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      if (this.name === 'projects') throw new Error('project write refused');
      return write.call(this, value, key);
    });
    try {
      await expect(mutateProject(input.id, project => ({ ...project, documents: project.documents.slice(1) })))
        .rejects.toThrow('project write refused');
    } finally {
      put.mockRestore();
    }
    await expect(loadProjectStrict(input.id)).resolves.toEqual(input);
    await expect(readRawProjects()).resolves.toContainEqual(packed);

    // A row can only use handles bound to the revision it committed with.
    await putRaw('projects', { ...packed as object, fileHandlesRevision: crypto.randomUUID() });
    await expect(loadProjectStrict(input.id)).rejects.toThrow(/linked files/);
    const transform = vi.fn((project: LibraryProject) => project);
    await expect(mutateProject(input.id, transform)).rejects.toThrow(/linked files/);
    expect(transform).not.toHaveBeenCalled();

    const unrelated = makeProject({ id: 'unrelated', documents: [] });
    await expect(saveProject(unrelated)).resolves.toEqual(unrelated);
    await expect(loadProjects()).resolves.toEqual([unrelated]);
    await expect(duplicateProjectWithTileIntegrity(input.id, () => makeProject({ id: 'copy' }))).resolves.toBeNull();
    // Losing the marker cannot expose a packed slot as a file handle.
    const { fileHandlesRevision: _revision, ...withoutBinding } = packed as LibraryProject & { fileHandlesRevision: string };
    const sharedRef = makeProject().documents[0]!;
    await putRaw('projects', { ...withoutBinding, documents: [...withoutBinding.documents, { ...sharedRef, thumbnail: null }] });
    await expect(loadProjectStrict(input.id)).rejects.toThrow(/linked files/);
    await expect(saveProject(withoutBinding)).rejects.toThrow(/malformed/);
    await saveProject(makeProject({ id: 'shared' }));
    await deleteProjectWithTileIntegrity('shared');
    expect((await reconcileTileIntegrity([])).referencedTileIds).toEqual(['library/doc-1']);
    await deleteProjectWithTileIntegrity(input.id);
    await expect(loadProjects()).resolves.toEqual([unrelated]);
  });

  it('refuses stale linked reads and a remote-only delete when the local bundle is unreadable', async () => {
    const input = linkedProject();
    const accountId = 'b67696d5-5f76-4c2c-86d9-f966bd73b26b';
    await saveProject(input);
    const read = createCurrentProjectReader(input.id);
    expect((await beginProjectSyncConsentV1(accountId, input.id)).status).toBe('changed');
    expect(await read()).toBeTruthy();
    await putRaw('projectFileHandles', { id: input.id, revision: crypto.randomUUID(), handles: [] });

    await expect(read()).rejects.toThrow(/linked files/);
    await expect(reserveProjectSyncOperationV2(accountId, input.id, 'delete', 'c'.repeat(64), null))
      .resolves.toEqual({ status: 'conflict', reason: 'disabled' });
    await expect(clearProjectSyncConsentsV1(accountId)).resolves.toEqual({ complete: true, changedProjects: [] });
    expect((await readRawProjects()).some(row => JSON.stringify((row as { id: unknown }).id)
      === JSON.stringify(['project-sync-consent-v1', input.id]))).toBe(false);
  });

  it('keeps compatibility reads empty but lets strict reads surface unavailable storage', async () => {
    vi.stubGlobal('indexedDB', undefined);

    await expect(loadProject('missing')).resolves.toBeNull();
    await expect(loadProjectStrict('missing')).rejects.toThrow('IndexedDB is unavailable');
  });

  it.each(['transaction', 'object store', 'store work'] as const)(
    'closes the public one-store loader after synchronous %s failure',
    async (stage) => {
    const raw = new DOMException('expected', 'UnknownError');
    const close = vi.fn();
    const abort = vi.fn();
    const tx = {
      abort,
      error: null,
      objectStore: vi.fn(() => {
        if (stage === 'object store') throw raw;
        return { get: vi.fn(() => { if (stage === 'store work') throw raw; }) } as unknown as IDBObjectStore;
      }),
      onabort: null,
      oncomplete: null,
      onerror: null,
    } as unknown as IDBTransaction;
    const db = {
      close,
      transaction: vi.fn(() => { if (stage === 'transaction') throw raw; return tx; }),
    } as unknown as IDBDatabase;
    const request = { onsuccess: null, result: db } as unknown as IDBOpenDBRequest;
    vi.stubGlobal('indexedDB', {
      open: () => {
        queueMicrotask(() => request.onsuccess?.(new Event('success')));
        return request;
      },
    });

    await expect(loadProjectStrict('missing')).rejects.toBe(raw);
    expect(close).toHaveBeenCalledTimes(1);
    expect(abort).toHaveBeenCalledTimes(stage === 'transaction' ? 0 : 1);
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

    expect(await resolved(await loadProjects())).toEqual([project]);
    expect(await loadProject('corrupt')).toBeNull();
  });

  it('persists many concurrent distinct-project writes', async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_unused, index) => saveProject(makeProject({ id: `p-${index}`, updatedAt: index }))),
    );

    expect(await loadProjects()).toHaveLength(12);
  });

  it('returns changed, no-op, and missing mutation results with durable postimages', async () => {
    const project = makeProject();
    await saveProject(project);

    const changed = await mutateProject(project.id, (fresh) => ({ ...fresh, notes: 'Retouched' }));
    expect(await resolved(changed)).toEqual({
      status: 'changed',
      project: { ...project, notes: 'Retouched' },
    });

    const noOp = await mutateProject(project.id, () => null);
    expect(await resolved(noOp)).toEqual({ status: 'no-op', project: { ...project, notes: 'Retouched' } });
    expect(await mutateProject('missing', (fresh) => fresh)).toEqual({ status: 'missing' });
    expect(await resolved(await loadProject(project.id))).toEqual({ ...project, notes: 'Retouched' });
  });

  describe('Cloud backup consent sidecars', () => {
    const accountA = '11111111-1111-4111-8111-111111111111';
    const accountB = '22222222-2222-4222-8222-222222222222';

    it('treats legacy enabled metadata without an exact sidecar as Local only', async () => {
      const project = makeProject({ sync: {
        enabled: true,
        syncedAt: 1_000,
        remoteRev: 4,
        lastError: null,
        replacedRemoteAt: null,
      } });
      await saveProject(project);

      expect(await resolved(await readProjectSyncAuthorityV1(accountA, project.id))).toEqual({
        status: 'local-only',
        project,
        reason: 'missing-consent',
      });
    });

    it('binds explicit consent to the matching account and incarnation with a fresh epoch', async () => {
      const project = makeProject();
      await saveProject(project);

      const first = await beginProjectSyncConsentV1(accountA, project.id);
      expect(first.status).toBe('changed');
      const firstAuthority = first.status === 'changed' ? first.authority : null;
      expect(firstAuthority?.enabled).toBe(true);
      expect((await readProjectSyncAuthorityV1(accountA, project.id)).status).toBe('enabled');
      expect(await readProjectSyncAuthorityV1(accountB, project.id)).toMatchObject({
        status: 'local-only',
        reason: 'account-mismatch',
      });

      const second = await beginProjectSyncConsentV1(accountA, project.id);
      expect(second.status).toBe('changed');
      expect(second.status === 'changed' ? second.authority?.consentEpoch : null)
        .not.toBe(firstAuthority?.consentEpoch);
    });

    it('fails malformed and extra-key sidecars closed instead of normalizing them', async () => {
      const project = makeProject();
      await saveProject(project);
      const incarnation = await readProjectIncarnationV1(project.id);
      await putRaw('projects', {
        id: ['project-sync-consent-v1', project.id],
        version: 'project-sync-consent-v1',
        projectIncarnation: incarnation,
        boundUserId: accountA,
        consentEpoch: '33333333-3333-4333-8333-333333333333',
        enabled: true,
        inferredFromLegacy: true,
      });

      await expect(readProjectSyncAuthorityV1(accountA, project.id)).resolves.toMatchObject({
        status: 'local-only',
        reason: 'malformed-consent',
      });
    });

    it('refuses stale project and sync postimages and returns the fresh durable row', async () => {
      const project = makeProject();
      await saveProject(project);
      await beginProjectSyncConsentV1(accountA, project.id);
      const joined = await readProjectSyncAuthorityV1(accountA, project.id);
      expect(joined.status).toBe('enabled');
      if (joined.status !== 'enabled') return;

      await mutateProject(project.id, (fresh) => ({ ...fresh, notes: 'Concurrent edit', updatedAt: fresh.updatedAt + 1 }));
      const result = await commitProjectSyncMetaIfCurrentV1(joined.fence, {
        enabled: true,
        syncedAt: 9_000,
        remoteRev: 9,
        lastError: null,
        replacedRemoteAt: null,
      });

      expect(result).toMatchObject({
        status: 'conflict',
        reason: 'project-changed',
        project: { notes: 'Concurrent edit' },
      });
      expect(await loadProject(project.id)).toMatchObject({ notes: 'Concurrent edit' });
    });

    it('adopts only through the current fence and returns the committed postimage', async () => {
      const project = makeProject();
      await saveProject(project);
      await beginProjectSyncConsentV1(accountA, project.id);
      const joined = await readProjectSyncAuthorityV1(accountA, project.id);
      expect(joined.status).toBe('enabled');
      if (joined.status !== 'enabled') return;

      const result = await adoptRemoteProjectIfCurrentV1(joined.fence, (fresh) => ({
        ...fresh,
        name: 'Remote name',
        updatedAt: 3_000,
      }));

      expect(result).toMatchObject({ status: 'changed', project: { name: 'Remote name', updatedAt: 3_000 } });
      expect(await loadProject(project.id)).toEqual(result.status === 'changed' ? result.project : null);
    });

    it('installs downloads Local only and never inherits deleted-project consent', async () => {
      const original = makeProject();
      await saveProject(original);
      await beginProjectSyncConsentV1(accountA, original.id);
      const oldIncarnation = await readProjectIncarnationV1(original.id);
      await deleteProjectWithTileIntegrity(original.id);

      const downloaded = makeProject({ name: 'Downloaded', sync: {
        enabled: true,
        syncedAt: 5_000,
        remoteRev: 2,
        lastError: null,
        replacedRemoteAt: null,
      } });
      const install = await installRemoteProjectLocalOnlyV1(downloaded);
      expect(install).toMatchObject({ status: 'changed', project: { name: 'Downloaded' }, authority: null });
      expect(install.status === 'changed' ? install.project.sync : 'unexpected').toBeUndefined();
      expect(await readProjectSyncAuthorityV1(accountA, original.id)).toMatchObject({
        status: 'local-only',
        reason: 'missing-consent',
      });
      expect(await readProjectIncarnationV1(original.id)).not.toBe(oldIncarnation);
    });

    it('clears account-bound and malformed sidecars without deleting project content', async () => {
      const projectA = makeProject({ id: 'project-a', notes: 'Keep A' });
      const projectB = makeProject({ id: 'project-b', notes: 'Keep B' });
      await saveProject(projectA);
      await saveProject(projectB);
      await beginProjectSyncConsentV1(accountA, projectA.id);
      await beginProjectSyncConsentV1(accountB, projectB.id);
      await putRaw('projects', {
        id: ['project-sync-consent-v1', 'orphan'],
        version: 'project-sync-consent-v1',
        enabled: true,
      });

      const result = await clearProjectSyncConsentsV1(accountA);

      expect(result.complete).toBe(true);
      expect(await readProjectSyncAuthorityV1(accountA, projectA.id)).toMatchObject({
        status: 'local-only',
        reason: 'missing-consent',
      });
      expect((await readProjectSyncAuthorityV1(accountB, projectB.id)).status).toBe('enabled');
      expect((await loadProject(projectA.id))?.notes).toBe('Keep A');
      expect((await loadProjectSyncAuthoritiesForAccountV1(accountB)).map((entry) => entry.status))
        .toEqual(['local-only', 'enabled']);
    });

    it('persists and reuses one exact v2 operation identity before remote I/O', async () => {
      const project = makeProject();
      await saveProject(project);
      await beginProjectSyncConsentV1(accountA, project.id);
      const authority = await readProjectSyncAuthorityV1(accountA, project.id);
      expect(authority.status).toBe('enabled');
      if (authority.status !== 'enabled') return;
      const fingerprint = 'a'.repeat(64);

      const first = await reserveProjectSyncOperationV2(
        accountA, project.id, 'write', fingerprint, authority.fence, {
          projectUpdatedAt: project.updatedAt,
          request: {
            version: 'project-backup-write-v2', projectId: project.id, expected: null,
            explicitCreate: true, manifest: [],
          },
        },
      );
      const second = await reserveProjectSyncOperationV2(
        accountA, project.id, 'write', fingerprint, authority.fence,
      );

      expect(first.status).toBe('ready');
      expect(second).toEqual(first.status === 'ready'
        ? { status: 'ready', operation: first.operation, reused: true }
        : null);
      if (first.status !== 'ready') return;
      await expect(readProjectSyncWriteReplayV2(accountA, project.id)).resolves.toMatchObject({
        operationId: first.operation.operationId,
        projectUpdatedAt: project.updatedAt,
        request: { explicitCreate: true, expected: null },
      });
      await expect(clearProjectSyncOperationV2(project.id, accountB, first.operation.operationId))
        .resolves.toBe(false);
      await expect(clearProjectSyncOperationV2(project.id, accountA, first.operation.operationId))
        .resolves.toBe(true);
      await expect(readProjectSyncWriteReplayV2(accountA, project.id)).resolves.toBeNull();
    });

    it('fails closed on replay extras and removes the replay sidecar with the project', async () => {
      const project = makeProject();
      await saveProject(project);
      await beginProjectSyncConsentV1(accountA, project.id);
      const authority = await readProjectSyncAuthorityV1(accountA, project.id);
      expect(authority.status).toBe('enabled');
      if (authority.status !== 'enabled') return;
      const request = {
        version: 'project-backup-write-v2' as const,
        projectId: project.id,
        expected: null,
        explicitCreate: true,
        manifest: [],
      };
      const reserved = await reserveProjectSyncOperationV2(
        accountA, project.id, 'write', 'd'.repeat(64), authority.fence,
        { projectUpdatedAt: project.updatedAt, request },
      );
      expect(reserved.status).toBe('ready');
      if (reserved.status !== 'ready') return;
      await putRaw('projects', {
        id: ['project-sync-write-replay-v2', project.id],
        version: 'project-sync-write-replay-v2',
        boundUserId: accountA,
        operationId: reserved.operation.operationId,
        projectUpdatedAt: project.updatedAt,
        request: { ...request, unexpected: true },
      });
      await expect(readProjectSyncWriteReplayV2(accountA, project.id)).resolves.toBeNull();

      await deleteProject(project.id);
      expect((await readRawProjects()).filter((value) => {
        if (typeof value !== 'object' || value === null || !('id' in value)) return false;
        const id = (value as { id?: unknown }).id;
        return Array.isArray(id) && id[1] === project.id;
      })).toEqual([]);
    });

    it('does not expose a replay across a rotated consent epoch', async () => {
      const project = makeProject();
      await saveProject(project);
      await beginProjectSyncConsentV1(accountA, project.id);
      const authority = await readProjectSyncAuthorityV1(accountA, project.id);
      expect(authority.status).toBe('enabled');
      if (authority.status !== 'enabled') return;
      await reserveProjectSyncOperationV2(
        accountA, project.id, 'write', 'e'.repeat(64), authority.fence, {
          projectUpdatedAt: project.updatedAt,
          request: {
            version: 'project-backup-write-v2', projectId: project.id,
            expected: null, explicitCreate: true, manifest: [],
          },
        },
      );

      await beginProjectSyncConsentV1(accountA, project.id);

      await expect(readProjectSyncWriteReplayV2(accountA, project.id)).resolves.toBeNull();
    });

    it('removes orphaned or owner-mismatched replay snapshots during account cleanup', async () => {
      const project = makeProject();
      await saveProject(project);
      await beginProjectSyncConsentV1(accountA, project.id);
      const authority = await readProjectSyncAuthorityV1(accountA, project.id);
      expect(authority.status).toBe('enabled');
      if (authority.status !== 'enabled') return;
      const reserved = await reserveProjectSyncOperationV2(
        accountA, project.id, 'write', 'f'.repeat(64), authority.fence, {
          projectUpdatedAt: project.updatedAt,
          request: {
            version: 'project-backup-write-v2', projectId: project.id,
            expected: null, explicitCreate: true, manifest: [],
          },
        },
      );
      expect(reserved.status).toBe('ready');
      if (reserved.status !== 'ready') return;
      await putRaw('projects', {
        id: ['project-sync-write-replay-v2', project.id], version: 'project-sync-write-replay-v2',
        boundUserId: accountB, operationId: reserved.operation.operationId,
        projectUpdatedAt: project.updatedAt,
        request: {
          version: 'project-backup-write-v2', projectId: project.id,
          expected: null, explicitCreate: true, manifest: [],
        },
      });
      await putRaw('projects', {
        id: ['project-sync-write-replay-v2', 'orphan'], version: 'project-sync-write-replay-v2',
        boundUserId: accountB, operationId: '55555555-5555-4555-8555-000000000079',
        projectUpdatedAt: 1,
        request: {
          version: 'project-backup-write-v2', projectId: 'orphan',
          expected: null, explicitCreate: true, manifest: [],
        },
      });

      await clearProjectSyncConsentsV1(accountA);

      expect((await readRawProjects()).filter((value) => {
        if (typeof value !== 'object' || value === null || !('id' in value)) return false;
        const id = (value as { id: unknown }).id;
        return Array.isArray(id) && id[0] === 'project-sync-write-replay-v2';
      })).toEqual([]);
    });

    it('does not reuse a v2 operation across consent epochs or request fingerprints', async () => {
      const project = makeProject();
      await saveProject(project);
      await beginProjectSyncConsentV1(accountA, project.id);
      const firstAuthority = await readProjectSyncAuthorityV1(accountA, project.id);
      expect(firstAuthority.status).toBe('enabled');
      if (firstAuthority.status !== 'enabled') return;
      const first = await reserveProjectSyncOperationV2(
        accountA, project.id, 'write', 'a'.repeat(64), firstAuthority.fence,
      );
      expect(first.status).toBe('ready');

      expect(await reserveProjectSyncOperationV2(
        accountA, project.id, 'write', 'b'.repeat(64), firstAuthority.fence,
      )).toMatchObject({ status: 'occupied' });
      await beginProjectSyncConsentV1(accountA, project.id);
      const rebound = await readProjectSyncAuthorityV1(accountA, project.id);
      expect(rebound.status).toBe('enabled');
      if (rebound.status !== 'enabled') return;
      expect(await reserveProjectSyncOperationV2(
        accountA, project.id, 'write', 'a'.repeat(64), rebound.fence,
      )).toMatchObject({ status: 'occupied' });
    });

    it('admits remote-only delete identities without creating local consent', async () => {
      const result = await reserveProjectSyncOperationV2(
        accountA, 'remote-only', 'delete', 'c'.repeat(64), null,
      );
      expect(result).toMatchObject({
        status: 'ready',
        operation: { projectIncarnation: null, consentEpoch: null, kind: 'delete' },
      });
      await expect(readProjectSyncAuthorityV1(accountA, 'remote-only')).resolves.toEqual({ status: 'missing' });
    });
  });

  it('rejects an invalid mutation postimage and leaves the durable row unchanged', async () => {
    const project = makeProject();
    await saveProject(project);

    await expect(mutateProject(project.id, (fresh) => ({
      ...fresh,
      notes: 'x'.repeat(MAX_LIBRARY_PROJECT_NOTES_CHARS + 1),
    }))).rejects.toThrow(/notes exceed/);

    expect(await resolved(await loadProject(project.id))).toEqual(project);
  });

  it('serializes independent module callers through the IndexedDB transaction lock', async () => {
    const project = makeProject();
    await saveProject(project);

    // Resetting the module registry gives the second caller its own module-level
    // Promise queue, like another tab/bundle realm. Both still share this fake
    // IndexedDB factory, so retaining both edits proves the IDB transaction is
    // the serialization boundary.
    const firstCaller = await import('./libraryDb');
    vi.resetModules();
    const secondCaller = await import('./libraryDb');

    await Promise.all([
      firstCaller.mutateProject(project.id, (fresh) => ({ ...fresh, notes: 'First caller' })),
      secondCaller.mutateProject(project.id, (fresh) => ({ ...fresh, colorTag: 'blue' })),
    ]);

    expect(await loadProject(project.id)).toMatchObject({
      notes: 'First caller',
      colorTag: 'blue',
    });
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
    expect(loaded?.brief).toBeUndefined();
    expect(loaded?.decisions).toBeUndefined();
    expect(loaded?.colorTag).toBeUndefined();
    expect(loaded?.lastOpenedAt).toBeUndefined();
    expect(loaded?.openCount).toBeUndefined();
    expect(loaded?.sync).toBeUndefined();
    const doc = loaded?.documents[0];
    expect(doc?.lastOpenedAt).toBeUndefined();
    expect(doc?.revisionAtAdd).toBeUndefined();
    expect(doc?.storageBytes).toBeUndefined();
  });

  it('round-trips a standing brief and settled-decision ledger', async () => {
    const project = makeProject({
      id: 'briefed',
      brief: makeBrief(),
      decisions: [
        makeDecision(),
        makeDecision({ id: 'decision-2', at: 3_200, verdict: 'undone', note: 'Cooler proof was reverted.' }),
      ],
    });

    await saveProject(project);

    expect(await resolved(await loadProject(project.id))).toEqual(project);
  });

  it('rejects standing-brief and decision-ledger cap violations with distinct messages', async () => {
    await expect(saveProject(makeProject({
      brief: makeBrief({ objective: 'x'.repeat(MAX_PROJECT_BRIEF_OBJECTIVE_CHARS + 1) }),
    }))).rejects.toThrow(/brief objective exceeds/);

    await expect(saveProject(makeProject({
      brief: makeBrief({ keep: Array.from({ length: MAX_PROJECT_BRIEF_LINES + 1 }, () => 'Keep') }),
    }))).rejects.toThrow(/brief list exceeds/);

    await expect(saveProject(makeProject({
      brief: makeBrief({ avoid: ['x'.repeat(MAX_PROJECT_BRIEF_LINE_CHARS + 1)] }),
    }))).rejects.toThrow(/brief line exceeds/);

    await expect(saveProject(makeProject({
      decisions: [makeDecision({ note: 'x'.repeat(MAX_PROJECT_DECISION_NOTE_CHARS + 1) })],
    }))).rejects.toThrow(/decision note exceeds/);

    await expect(saveProject(makeProject({
      decisions: [makeDecision({ verdict: 'maybe' as never })],
    }))).rejects.toThrow(/decision verdict must be/);

    await expect(saveProject(makeProject({
      decisions: Array.from(
        { length: MAX_LIBRARY_PROJECT_DECISIONS + 1 },
        (_unused, index) => makeDecision({ id: `decision-${index.toString()}` }),
      ),
    }))).rejects.toThrow(/decision ledger exceeds/);

    expect(await loadProjects()).toEqual([]);
  });

  it('rejects a malformed standing brief on write and drops a corrupt raw record on load', async () => {
    const malformed = {
      ...makeProject({ id: 'bad-brief' }),
      brief: { ...makeBrief(), objective: 42 },
    };

    await expect(saveProject(malformed as unknown as LibraryProject))
      .rejects.toThrow('Cannot store a malformed library project brief.');
    await expect(saveProject({
      ...makeProject({ id: 'null-brief' }),
      brief: null,
    } as unknown as LibraryProject)).rejects.toThrow('Cannot store a malformed library project brief.');
    await expect(saveProject(makeProject({
      brief: { ...makeBrief(), extra: 'unvalidated' } as unknown as LibraryProjectBriefV1,
    }))).rejects.toThrow('Cannot store a malformed library project brief.');
    const inheritedBrief = Object.assign(Object.create({ successChecks: ['Inherited'] }) as object, {
      objective: 'Campaign',
      keep: ['Texture'],
      avoid: ['Clipping'],
      updatedAt: 3_000,
      extra: 'balances the own-key count',
    });
    await expect(saveProject(makeProject({
      brief: inheritedBrief as unknown as LibraryProjectBriefV1,
    }))).rejects.toThrow('Cannot store a malformed library project brief.');
    await putRaw('projects', malformed);
    expect(await loadProject(malformed.id)).toBeNull();
  });

  it('rejects sparse and non-enumerable standing-brief list entries on write and load', async () => {
    const sparseKeep = Array<string>(1);
    const hiddenKeep: string[] = [];
    Object.defineProperty(hiddenKeep, '0', {
      value: 'Hidden entry',
      enumerable: false,
      configurable: true,
      writable: true,
    });

    for (const [id, keep] of [['sparse-brief-list', sparseKeep], ['hidden-brief-list', hiddenKeep]] as const) {
      const malformed = makeProject({ id, brief: makeBrief({ keep }) });
      await expect(saveProject(malformed))
        .rejects.toThrow('Cannot store a malformed library project brief.');
      await putRaw('projects', malformed);
      expect(await loadProject(id)).toBeNull();
    }
  });

  it('rejects a malformed settled decision on write and drops a corrupt raw record on load', async () => {
    const malformed = {
      ...makeProject({ id: 'bad-decision' }),
      decisions: [{ ...makeDecision(), at: 'today' }],
    };

    await expect(saveProject(malformed as unknown as LibraryProject))
      .rejects.toThrow('Cannot store a malformed library project decision ledger.');
    await expect(saveProject(makeProject({
      decisions: [{ ...makeDecision(), extra: 'unvalidated' } as unknown as LibraryProjectDecisionV1],
    }))).rejects.toThrow('Cannot store a malformed library project decision ledger.');
    const inheritedDecision = Object.assign(Object.create({ verdict: 'kept' }) as object, {
      id: 'inherited-verdict',
      at: 3_000,
      note: 'Inherited verdicts are not durable data.',
      extra: 'balances the own-key count',
    });
    await expect(saveProject(makeProject({
      decisions: [inheritedDecision as unknown as LibraryProjectDecisionV1],
    }))).rejects.toThrow('Cannot store a malformed library project decision ledger.');
    await putRaw('projects', malformed);
    expect(await loadProject(malformed.id)).toBeNull();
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

    expect(await resolved(await loadProject('rich'))).toEqual(project);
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

  it('leaves out a photo with an out-of-range or non-integer rating on load', async () => {
    await putRaw('projects', {
      ...makeProject({ id: 'bad-rating-high' }),
      documents: [{ ...makeProject().documents[0], rating: 6 }],
    });
    expect(await loadProject('bad-rating-high')).toMatchObject(photoLeftOut);

    await putRaw('projects', {
      ...makeProject({ id: 'bad-rating-frac' }),
      documents: [{ ...makeProject().documents[0], rating: 2.5 }],
    });
    expect(await loadProject('bad-rating-frac')).toMatchObject(photoLeftOut);

    await putRaw('projects', {
      ...makeProject({ id: 'bad-rating-zero' }),
      documents: [{ ...makeProject().documents[0], rating: 0 }],
    });
    expect(await loadProject('bad-rating-zero')).toMatchObject(photoLeftOut);
  });

  it('leaves out a photo with an unknown flag value on load', async () => {
    await putRaw('projects', {
      ...makeProject({ id: 'bad-flag' }),
      documents: [{ ...makeProject().documents[0], flag: 'maybe' }],
    });
    expect(await loadProject('bad-flag')).toMatchObject(photoLeftOut);
  });

  it('round-trips optional EXIF capture metadata and keeps pre-IMP17 records loadable', async () => {
    const project = makeProject({
      id: 'capture',
      documents: [
        {
          ...(makeProject().documents[0] as LibraryProject['documents'][number]),
          id: 'shot',
          capture: { capturedAt: 1_715_930_000_000, make: 'FUJIFILM', model: 'X-T5', orientation: 6 },
        },
      ],
    });
    await saveProject(project);

    expect(await resolved(await loadProject('capture'))).toEqual(project);
    // The field is additive: a record written before it existed still loads.
    expect((await loadProject('capture'))?.documents[0]?.capture?.model).toBe('X-T5');
    await saveProject(makeProject({ id: 'legacy' }));
    expect((await loadProject('legacy'))?.documents[0]?.capture).toBeUndefined();
  });

  it('leaves out a photo whose capture metadata is malformed on load', async () => {
    const cases: Record<string, unknown> = {
      'bad-capture-shape': 'yesterday',
      'bad-capture-array': [],
      'bad-capture-time': { capturedAt: Number.POSITIVE_INFINITY },
      'bad-capture-make': { make: '' },
      'bad-capture-long-model': { model: 'M'.repeat(129) },
      'bad-capture-orientation': { orientation: 9 },
      'bad-capture-orientation-frac': { orientation: 1.5 },
    };

    for (const [id, capture] of Object.entries(cases)) {
      await putRaw('projects', {
        ...makeProject({ id }),
        documents: [{ ...makeProject().documents[0], capture }],
      });
      expect(await loadProject(id)).toMatchObject(photoLeftOut);
    }
  });

  it('treats malformed or unknown-key product-family overrides as absent on load while preserving projects, photos, and tile references', async () => {
    const project = makeProject({
      id: 'families',
      documents: [
        {
          ...(makeProject().documents[0] as LibraryDocumentRef),
          id: 'assigned',
          productFamily: { kind: 'family', id: 'stem:door-engraving', label: 'Door Engraving' },
        },
        {
          ...(makeProject().documents[0] as LibraryDocumentRef),
          id: 'pulled-out',
          productFamily: { kind: 'loose' },
        },
      ],
    });
    await saveProject(project);
    expect(await resolved(await loadProject('families'))).toEqual(project);

    const invalid: Record<string, unknown> = {
      'bad-family-string': 'door-engraving',
      'bad-family-null': null,
      'bad-family-array': ['loose'],
      'bad-family-kind': { kind: 'unknown' },
      'bad-family-empty-id': { kind: 'family', id: '', label: 'Door' },
      'bad-family-empty-label': { kind: 'family', id: 'door', label: '' },
      'bad-family-extra-loose': { kind: 'loose', id: 'extra' },
      'bad-family-future-key': { kind: 'family', id: 'stem:other', label: 'Other', confidence: 0.9 },
      'bad-family-long-id': { kind: 'family', id: 'x'.repeat(241), label: 'Door' },
      'bad-family-long-label': { kind: 'family', id: 'door', label: 'x'.repeat(241) },
    };

    const physicalTiles: string[] = ['library/doc-1'];
    for (const [id, productFamily] of Object.entries(invalid)) {
      const tileBad = `library/${id}-a`;
      const tilePeer = `library/${id}-b`;
      physicalTiles.push(tileBad, tilePeer);
      await putRaw('projects', {
        ...makeProject({ id }),
        documents: [
          {
            ...makeProject().documents[0],
            id: 'variant-a',
            title: '01-custom-door-engraving-silver.jpg',
            source: { kind: 'snapshot', tileDocumentId: tileBad },
            productFamily,
          },
          {
            ...makeProject().documents[0],
            id: 'variant-b',
            title: '31-custom-door-engraving-black.jpg',
            source: { kind: 'snapshot', tileDocumentId: tilePeer },
            productFamily: { kind: 'family', id: 'stem:door-engraving', label: 'Door Engraving' },
          },
        ],
      });

      const loaded = await loadProject(id);
      expect(loaded).not.toBeNull();
      expect(loaded!.documents.map((doc) => doc.id)).toEqual(['variant-a', 'variant-b']);
      expect('productFamily' in loaded!.documents[0]!).toBe(false);
      expect(loaded!.documents[1]!.productFamily).toEqual({
        kind: 'family',
        id: 'stem:door-engraving',
        label: 'Door Engraving',
      });

      // Reads never rewrite or delete the stored record on disk.
      const rawRow = (await readRawProjects()).find(
        (candidate) => Boolean(candidate && typeof candidate === 'object' && (candidate as { id?: unknown }).id === id),
      ) as { documents: Array<Record<string, unknown>> } | undefined;
      expect(rawRow?.documents[0]?.productFamily).toEqual(productFamily);

      // The bad override is ignored in the grouped view, both after load and if passed unnormalized.
      const groupedFromLoaded = groupProductFamilies(loaded!.documents);
      expect(groupedFromLoaded.families.map((family) => ({
        id: family.id,
        ids: family.photos.map((photo) => photo.id),
      }))).toEqual([{ id: 'stem:door-engraving', ids: ['variant-a', 'variant-b'] }]);
      expect(groupedFromLoaded.loose).toEqual([]);

      const groupedFromRaw = groupProductFamilies([
        {
          ...loaded!.documents[0]!,
          productFamily: productFamily as LibraryProductFamilyOverride,
        },
        loaded!.documents[1]!,
      ]);
      expect(groupedFromRaw.families.map((family) => ({
        id: family.id,
        ids: family.photos.map((photo) => photo.id),
      }))).toEqual([{ id: 'stem:door-engraving', ids: ['variant-a', 'variant-b'] }]);
    }

    const loadedIds = new Set((await loadProjects()).map((item) => item.id));
    for (const id of Object.keys(invalid)) {
      expect(loadedIds.has(id)).toBe(true);
    }

    // Tile integrity keeps every photo's snapshot referenced across reconciliation passes and grace expiry.
    const t0 = 10_000;
    const firstPass = await reconcileTileIntegrity(physicalTiles, t0);
    expect(firstPass.referencedTileIds).toEqual([...physicalTiles].sort());
    expect(firstPass.orphanTileIds).toEqual([]);
    const secondPass = await reconcileTileIntegrity(physicalTiles, t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 1_000);
    expect(secondPass.orphanTileIds).toEqual([]);
    expect(await claimTileDeletion('worker-1', t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 2_000)).toBeNull();

    // Unrelated mutations on a project that had an unrecognized override succeed cleanly.
    const rated = await mutateProject('bad-family-future-key', (current) => ({
      ...current,
      updatedAt: current.updatedAt + 1,
      documents: current.documents.map((doc) => (doc.id === 'variant-a' ? { ...doc, rating: 4 } : doc)),
    }));
    expect(rated.status).toBe('changed');
  });

  it('refuses writes carrying a malformed or unknown-key product-family override', async () => {
    const base = makeProject({
      id: 'write-guarded',
      documents: [
        {
          ...(makeProject().documents[0] as LibraryDocumentRef),
          id: 'doc-1',
          title: '01-custom-door-engraving-silver.jpg',
        },
      ],
    });
    const savedBase = await saveProject(base);
    useLibraryStore.setState({ projects: [savedBase] });

    const invalidOverrides: unknown[] = [
      'door-engraving',
      null,
      ['loose'],
      { kind: 'unknown' },
      { kind: 'family', id: '', label: 'Door' },
      { kind: 'family', id: 'door', label: '' },
      { kind: 'loose', id: 'extra' },
      { kind: 'family', id: 'stem:door', label: 'Door', extra: true },
      { kind: 'family', id: 'x'.repeat(241), label: 'Door' },
      { kind: 'family', id: 'door', label: 'x'.repeat(241) },
    ];

    for (const bad of invalidOverrides) {
      await expect(
        saveProject({
          ...base,
          id: 'fresh-invalid',
          documents: [{ ...base.documents[0]!, productFamily: bad as LibraryProductFamilyOverride }],
        }),
      ).rejects.toThrow('Cannot store a malformed product family override.');
      expect(await loadProject('fresh-invalid')).toBeNull();

      await expect(
        mutateProject('write-guarded', (current) => ({
          ...current,
          updatedAt: current.updatedAt + 1,
          documents: [{ ...current.documents[0]!, productFamily: bad as LibraryProductFamilyOverride }],
        })),
      ).rejects.toThrow('Cannot store a malformed product family override.');

      await expect(
        appendProjectDocument(
          'write-guarded',
          {
            ...base.documents[0]!,
            id: 'doc-2',
            source: { kind: 'snapshot', tileDocumentId: 'library/doc-2' },
            productFamily: bad as LibraryProductFamilyOverride,
          },
          5_000,
        ),
      ).rejects.toThrow('Cannot store a malformed product family override.');

      await expect(
        useLibraryStore.getState().setDocumentProductFamily(
          'write-guarded',
          'doc-1',
          (bad === null ? undefined : bad) as LibraryProductFamilyOverride,
        ),
      ).rejects.toThrow('Cannot store a malformed product family override.');

      await expect(
        useLibraryStore.getState().setDocumentProductFamily(
          'missing-project',
          'missing-doc',
          (bad === null ? undefined : bad) as LibraryProductFamilyOverride,
        ),
      ).rejects.toThrow('Cannot store a malformed product family override.');
    }

    // Valid overrides and clearing with `null` still succeed through the store write path.
    const assigned = await useLibraryStore.getState().setDocumentProductFamily(
      'write-guarded',
      'doc-1',
      { kind: 'family', id: 'stem:door-engraving', label: 'Door Engraving' },
    );
    expect(assigned.status).toBe('changed');
    expect((await loadProject('write-guarded'))?.documents[0]?.productFamily).toEqual({
      kind: 'family',
      id: 'stem:door-engraving',
      label: 'Door Engraving',
    });

    const cleared = await useLibraryStore.getState().setDocumentProductFamily('write-guarded', 'doc-1', null);
    expect(cleared.status).toBe('changed');
    expect('productFamily' in ((await loadProject('write-guarded'))!.documents[0]!)).toBe(false);

    await appendProjectDocument(
      'write-guarded',
      {
        ...base.documents[0]!,
        id: 'doc-2',
        source: { kind: 'snapshot', tileDocumentId: 'library/doc-2' },
      },
      6_000,
    );

    const pairFamily: LibraryProductFamilyOverride = {
      kind: 'family',
      id: 'manual:doc-1',
      label: 'Paired Product',
    };

    // If any target photo is missing, the batch write is all-or-nothing and leaves the first untouched.
    const missingSecond = await useLibraryStore.getState().setDocumentsProductFamily('write-guarded', [
      { refId: 'doc-1', productFamily: pairFamily },
      { refId: 'missing-doc', productFamily: pairFamily },
    ]);
    expect(missingSecond.status).toBe('no-op');
    expect('productFamily' in ((await loadProject('write-guarded'))!.documents[0]!)).toBe(false);

    // If a later entry is malformed, validation fails closed before touching the first photo.
    await expect(
      useLibraryStore.getState().setDocumentsProductFamily('write-guarded', [
        { refId: 'doc-1', productFamily: pairFamily },
        { refId: 'doc-2', productFamily: { kind: 'family', id: '', label: 'Bad' } as LibraryProductFamilyOverride },
      ]),
    ).rejects.toThrow('Cannot store a malformed product family override.');
    expect('productFamily' in ((await loadProject('write-guarded'))!.documents[0]!)).toBe(false);

    // When all targets exist and are valid, one write updates every listed photo together.
    const paired = await useLibraryStore.getState().setDocumentsProductFamily('write-guarded', [
      { refId: 'doc-1', productFamily: pairFamily },
      { refId: 'doc-2', productFamily: pairFamily },
    ]);
    expect(paired.status).toBe('changed');
    const afterPair = await loadProject('write-guarded');
    expect(afterPair?.documents.map((doc) => doc.productFamily)).toEqual([pairFamily, pairFamily]);
  });

  it('drops a project whose sync meta is malformed', async () => {
    await putRaw('projects', {
      ...makeProject({ id: 'bad-sync' }),
      sync: { enabled: 'yes', syncedAt: 'nope' },
    });
    expect(await loadProject('bad-sync')).toBeNull();
  });

  it('accepts optional snapshot fidelity and version restore metadata while keeping legacy rows valid', async () => {
    const legacyVersion = {
      id: 'v-legacy',
      tileDocumentId: 'tile-v-legacy',
      savedAt: 10,
      estimatedBytes: 100,
      revisionAtSave: 2,
    };
    const modernVersion = {
      id: 'v-modern',
      tileDocumentId: 'tile-v-modern',
      savedAt: 20,
      estimatedBytes: 200,
      revisionAtSave: 3,
      fidelity: 'editable' as const,
      title: 'Editable Head',
      width: 640,
      height: 480,
      layerCount: 4,
    };
    const project = makeProject({
      id: 'snapshot-fields',
      documents: [{
        ...makeProject().documents[0]!,
        source: {
          kind: 'snapshot',
          tileDocumentId: 'library/doc-1',
          fidelity: 'flattened',
        },
        versions: [legacyVersion, modernVersion],
      }],
    });

    await saveProject(project);
    expect(await resolved(await loadProject(project.id))).toEqual(project);
  });

  it.each([
    ['source fidelity', { source: { kind: 'snapshot', tileDocumentId: 'tile', fidelity: 'lossy' } }],
    ['version fidelity', { versions: [{ id: 'v', tileDocumentId: 'tile-v', savedAt: 1, estimatedBytes: 1, revisionAtSave: 1, fidelity: 'lossy' }] }],
    ['version title', { versions: [{ id: 'v', tileDocumentId: 'tile-v', savedAt: 1, estimatedBytes: 1, revisionAtSave: 1, title: 42 }] }],
    ['version width', { versions: [{ id: 'v', tileDocumentId: 'tile-v', savedAt: 1, estimatedBytes: 1, revisionAtSave: 1, width: 0 }] }],
    ['version height', { versions: [{ id: 'v', tileDocumentId: 'tile-v', savedAt: 1, estimatedBytes: 1, revisionAtSave: 1, height: -1 }] }],
    ['version layer count', { versions: [{ id: 'v', tileDocumentId: 'tile-v', savedAt: 1, estimatedBytes: 1, revisionAtSave: 1, layerCount: 1.5 }] }],
  ])('rejects invalid optional snapshot %s metadata', async (_label, documentPatch) => {
    const raw = {
      ...makeProject({ id: `bad-${_label.replace(/ /g, '-')}` }),
      documents: [{ ...makeProject().documents[0], ...documentPatch }],
    };
    await expect(saveProject(raw as LibraryProject)).rejects.toThrow(/malformed/);
    await putRaw('projects', raw);
    expect(await loadProject(raw.id)).toMatchObject(photoLeftOut);
  });

  it('opens a database created at version 1 and reads it back at the current version', async () => {
    // Simulate a pre-IMP7 install: create the DB at version 1 and write a valid
    // record before the module (which opens at version 3) ever touches it.
    const legacy = makeProject({ id: 'v1-record' });
    await putRaw('projects', legacy, 1);

    // The first module open runs every additive upgrade at once; the record
    // survives, and the store the newest upgrade adds exists afterwards.
    expect(await loadProject('v1-record')).toEqual(legacy);
    const request = indexedDB.open('gimpshop-library');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(db.version).toBe(11);
    expect([...db.objectStoreNames].sort()).toEqual(['creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts', 'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections', 'imageMethods', 'projectFileHandles', 'projects', 'providerKeys', 'recentAssets']);
    db.close();
  });
});

describe('libraryDb tile integrity', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  it('refuses the entire fresh reservation pair when either identity is already attached', async () => {
    const project = makeProject();
    await saveProject(project);
    await expect(reserveFreshTileProvisioningBatch(['fresh-output', 'library/doc-1'])).rejects.toThrow(/already referenced/u);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  const emptyProject = (): LibraryProject => makeProject({ documents: [] });
  const tileRef = (tileDocumentId: string) => ({
    id: `ref-${tileDocumentId}`,
    title: 'snapshot.png',
    width: 10,
    height: 10,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot' as const, tileDocumentId },
    addedAt: 1,
  });

  it('keeps a write-ahead provisioning reservation until attach cancels it atomically', async () => {
    await saveProject(emptyProject());
    await reserveTileProvisioning('tile-provision', 100);

    expect(await claimTileDeletion('worker', 100 + TILE_PROVISIONING_GRACE_MS - 1)).toBeNull();
    expect(await loadTileMaintenanceRecords()).toMatchObject([
      { tileDocumentId: 'tile-provision', phase: 'provisioning', reason: 'snapshot-provision' },
    ]);

    await appendProjectDocument('project-1', tileRef('tile-provision'), 200);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
    expect((await loadProject('project-1'))?.documents[0]?.source).toEqual({
      kind: 'snapshot',
      tileDocumentId: 'tile-provision',
    });
  });

  it('clears existing reservations and legacy maintenance rows without writing deletes for untouched references', async () => {
    const prior = tileRef('prior');
    const other = tileRef('other');
    await saveProject(makeProject({ documents: [prior, other] }));
    await reserveTileProvisioning('output', 100);
    await putRaw('projects', { id: tileMaintenanceId('prior'), recordType: 'tile-maintenance', version: 99 });
    const remove = vi.spyOn(IDBObjectStore.prototype, 'delete');
    try {
      const result = await mutateProjectTileReferences('project-1', project => ({ ...project, documents: [
        { ...prior, source: { kind: 'snapshot', tileDocumentId: 'output' },
          versions: [{ id: 'keep', tileDocumentId: 'prior', savedAt: 200, estimatedBytes: 10, revisionAtSave: 0 }] },
        other,
      ] }), 'version-eviction', 200);
      expect(result.status).toBe('changed');
      expect(remove.mock.calls).toEqual(expect.arrayContaining([[tileMaintenanceId('output')], [tileMaintenanceId('prior')]]));
      expect(remove).not.toHaveBeenCalledWith(tileMaintenanceId('other'));
    } finally { remove.mockRestore(); }
    expect(await loadTileMaintenanceRecords()).toEqual([]);
    expect((await reconcileTileIntegrity([], 300)).corruptMaintenanceRecords).toBe(0);
  });

  it('fails closed before a referenced immutable tile id can be provisioned again', async () => {
    await saveProject(makeProject({ documents: [tileRef('tile-owned')] }));
    let reachedTileWrite = false;

    await expect((async () => {
      await reserveTileProvisioning('tile-owned', 500);
      reachedTileWrite = true;
    })()).rejects.toThrow(/already referenced and immutable/);

    expect(reachedTileWrite).toBe(false);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
    expect((await loadProject('project-1'))?.documents[0]?.source).toEqual({
      kind: 'snapshot',
      tileDocumentId: 'tile-owned',
    });
  });

  it('idempotently refreshes an existing unreferenced provisioning reservation', async () => {
    await reserveTileProvisioning('tile-pending', 100);
    await reserveTileProvisioning('tile-pending', 200);

    expect(await loadTileMaintenanceRecords()).toMatchObject([{
      tileDocumentId: 'tile-pending',
      phase: 'provisioning',
      firstObservedAt: 100,
      updatedAt: 200,
      notBefore: 200 + TILE_PROVISIONING_GRACE_MS,
    }]);
  });

  it('commits metadata removal and a candidate before physical deletion is claimable', async () => {
    await saveProject(makeProject({ documents: [tileRef('tile-remove')] }));
    await removeProjectDocument('project-1', 'ref-tile-remove', 200, 1_000);

    expect((await loadProject('project-1'))?.documents).toEqual([]);
    expect(await claimTileDeletion('worker', 1_000 + TILE_EXPLICIT_DELETE_GRACE_MS - 1)).toBeNull();
    expect(await claimTileDeletion('worker', 1_000 + TILE_EXPLICIT_DELETE_GRACE_MS)).toMatchObject({
      tileDocumentId: 'tile-remove',
      fence: 1,
    });
  });

  it('fences ack and failure, then retries with backoff', async () => {
    await saveProject(makeProject({ documents: [tileRef('tile-retry')] }));
    await removeProjectDocument('project-1', 'ref-tile-retry', 200, 1_000);
    const first = await claimTileDeletion('worker-a', 1_000 + TILE_EXPLICIT_DELETE_GRACE_MS);
    expect(first).not.toBeNull();
    expect(await completeTileDeletion('tile-retry', (first?.fence ?? 0) + 1)).toBe(false);
    expect(await failTileDeletion('tile-retry', first!.fence, 100_000)).toBe(true);
    expect(await claimTileDeletion('worker-b', 159_999)).toBeNull();
    const retry = await claimTileDeletion('worker-b', 160_000);
    expect(retry?.fence).toBe(2);
    expect(await completeTileDeletion('tile-retry', first!.fence)).toBe(false);
    expect(await completeTileDeletion('tile-retry', retry!.fence)).toBe(true);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });

  it('cancels a candidate when another durable project adds the shared tile', async () => {
    await saveProject(makeProject({ documents: [tileRef('tile-shared')] }));
    await saveProject({ ...emptyProject(), id: 'project-2' });
    await removeProjectDocument('project-1', 'ref-tile-shared', 200, 1_000);
    await appendProjectDocument('project-2', tileRef('tile-shared'), 300);

    expect(await loadTileMaintenanceRecords()).toEqual([]);
    expect(await claimTileDeletion('worker', Number.MAX_SAFE_INTEGER)).toBeNull();
  });

  it('serializes duplicate versus delete without a referenced deletion candidate', async () => {
    await saveProject(makeProject({ documents: [tileRef('tile-race')] }));
    const [duplicate] = await Promise.all([
      duplicateProjectWithTileIntegrity('project-1', (source) => ({
        ...source,
        id: 'project-copy',
        documents: source.documents.map((document) => ({ ...document, id: `copy-${document.id}` })),
      })),
      deleteProjectWithTileIntegrity('project-1', 1_000),
    ]);
    const durable = await loadProjects();
    const referenced = new Set(durable.flatMap((project) => project.documents.flatMap((document) => [
      ...(document.source.kind === 'snapshot' ? [document.source.tileDocumentId] : []),
      ...(document.versions ?? []).map((version) => version.tileDocumentId),
    ])));
    const candidates = await loadTileMaintenanceRecords();
    for (const candidate of candidates) expect(referenced.has(candidate.tileDocumentId)).toBe(false);
    if (duplicate) {
      expect(durable.map((project) => project.id)).toContain('project-copy');
      expect(candidates.map((record) => record.tileDocumentId)).not.toContain('tile-race');
    } else {
      expect(durable).toEqual([]);
      expect(candidates.map((record) => record.tileDocumentId)).toContain('tile-race');
    }
  });

  it('fails closed when adding a tile under a live deleting lease', async () => {
    await saveProject(makeProject({ documents: [tileRef('tile-live')] }));
    await saveProject({ ...emptyProject(), id: 'project-2' });
    await removeProjectDocument('project-1', 'ref-tile-live', 200, 1_000);
    await claimTileDeletion('worker', 1_000 + TILE_EXPLICIT_DELETE_GRACE_MS);

    await expect(appendProjectDocument(
      'project-2',
      tileRef('tile-live'),
      300,
      1_000 + TILE_EXPLICIT_DELETE_GRACE_MS + 1,
    )).rejects.toThrow(/being deleted/);
    expect((await loadProject('project-2'))?.documents).toEqual([]);
  });

  it('never reattaches a tile after its deletion lease expires before maintenance finishes', async () => {
    await saveProject(makeProject({ documents: [tileRef('tile-expired-delete')] }));
    await saveProject({ ...emptyProject(), id: 'project-2' });
    await removeProjectDocument('project-1', 'ref-tile-expired-delete', 200, 1_000);
    const claim = await claimTileDeletion('worker-a', 1_000 + TILE_EXPLICIT_DELETE_GRACE_MS);
    expect(claim).toMatchObject({ tileDocumentId: 'tile-expired-delete', fence: 1 });

    await expect(appendProjectDocument(
      'project-2',
      tileRef('tile-expired-delete'),
      300,
      (claim?.expiresAt ?? 0) + 1,
    )).rejects.toThrow(/deletion maintenance to finish/);
    expect((await loadProject('project-2'))?.documents).toEqual([]);
    expect(await loadTileMaintenanceRecords()).toMatchObject([
      { tileDocumentId: 'tile-expired-delete', phase: 'deleting', fence: claim?.fence },
    ]);
  });

  it('refuses a partial Keep postimage if its new tile is leased for deletion', async () => {
    await saveProject(makeProject({ documents: [tileRef('prior'), tileRef('new')] }));
    await removeProjectDocument('project-1', 'ref-new', 200, 1_000);
    await claimTileDeletion('worker', 1_000 + TILE_EXPLICIT_DELETE_GRACE_MS);
    const before = await loadProjectStrict('project-1');
    await expect(mutateProjectTileReferences('project-1', project => ({
      ...project, documents: [tileRef('prior'), tileRef('new')],
    }), 'version-eviction')).rejects.toThrow(/being deleted/);
    expect(await loadProjectStrict('project-1')).toEqual(before);
    expect(await loadTileMaintenanceRecords()).toMatchObject([{ tileDocumentId: 'new', phase: 'deleting' }]);
  });

  it('materializes a remote-pending ref from the durable preimage without dropping concurrent metadata', async () => {
    const pending = {
      ...tileRef('unused'),
      source: { kind: 'placeholder' as const, reason: 'remote-pending' as const },
    };
    await saveProject(makeProject({ documents: [pending], notes: 'Keep this note', colorTag: 'blue' }));

    const result = await materializeRemotePendingProjectDocument('project-1', pending.id, {
      tileDocumentId: 'downloaded-tile', estimatedBytes: 4_096, fidelity: 'editable',
    });

    expect(result).toMatchObject({ status: 'changed', project: {
      notes: 'Keep this note', colorTag: 'blue', documents: [{
        id: pending.id,
        source: { kind: 'snapshot', tileDocumentId: 'downloaded-tile', fidelity: 'editable' },
        storageBytes: 4_096,
      }],
    } });
  });

  it('cannot resurrect a removed remote-pending ref when materialization races its deletion', async () => {
    const pending = {
      ...tileRef('unused'),
      source: { kind: 'placeholder' as const, reason: 'remote-pending' as const },
    };
    await saveProject(makeProject({ documents: [pending] }));

    const [materialized] = await Promise.all([
      materializeRemotePendingProjectDocument('project-1', pending.id, {
        tileDocumentId: 'downloaded-race-tile', estimatedBytes: 4_096,
      }),
      removeProjectDocument('project-1', pending.id, 3_000),
    ]);

    expect(await loadProject('project-1')).toMatchObject({ documents: [] });
    if (materialized.status === 'changed') {
      expect((await loadTileMaintenanceRecords()).map((record) => record.tileDocumentId)).toContain('downloaded-race-tile');
    }
  });

  it('returns missing instead of recreating a project deleted before materialization', async () => {
    const pending = {
      ...tileRef('unused'),
      source: { kind: 'placeholder' as const, reason: 'remote-pending' as const },
    };
    await saveProject(makeProject({ documents: [pending] }));
    await deleteProjectWithTileIntegrity('project-1');

    await expect(materializeRemotePendingProjectDocument('project-1', pending.id, {
      tileDocumentId: 'downloaded-after-delete', estimatedBytes: 4_096,
    })).resolves.toEqual({ status: 'missing' });
    expect(await loadProject('project-1')).toBeNull();
  });

  it('requires two orphan observations plus grace and reports missing references only', async () => {
    await saveProject(makeProject({ documents: [tileRef('tile-missing')] }));
    const first = await reconcileTileIntegrity(['tile-orphan'], 100);
    expect(first.missingReferencedTileIds).toEqual(['tile-missing']);
    expect(first.orphanTileIds).toEqual(['tile-orphan']);
    expect(await claimTileDeletion('worker', 100 + TILE_REPAIR_ORPHAN_GRACE_MS + 1)).toBeNull();

    await reconcileTileIntegrity(['tile-orphan'], 200);
    expect(await claimTileDeletion('worker', 100 + TILE_REPAIR_ORPHAN_GRACE_MS - 1)).toBeNull();
    expect(await claimTileDeletion('worker', 100 + TILE_REPAIR_ORPHAN_GRACE_MS)).toMatchObject({
      tileDocumentId: 'tile-orphan',
      reason: 'repair-orphan',
    });
    expect((await loadTileMaintenanceRecords()).some((record) => record.tileDocumentId === 'tile-missing')).toBe(false);
  });

  it('rejects reserved project ids and generic transforms that change tile references', async () => {
    await expect(saveProject({ ...emptyProject(), id: '__gimpshop_tile_maintenance_v1__:not-a-project' }))
      .rejects.toThrow(/malformed/);
    await saveProject(makeProject({ documents: [tileRef('tile-old')] }));
    await expect(mutateProject('project-1', (project) => ({
      ...project,
      documents: [tileRef('tile-new')],
    }))).rejects.toThrow(/cannot change tile references/);
    expect((await loadProject('project-1'))?.documents[0]?.source).toEqual({
      kind: 'snapshot',
      tileDocumentId: 'tile-old',
    });
  });

  it('journals both dropped heads and versions during an integrity-aware replacement', async () => {
    const old = makeProject({
      documents: [{
        ...tileRef('tile-head'),
        versions: [
          { id: 'v1', tileDocumentId: 'tile-version', savedAt: 1, estimatedBytes: 4, revisionAtSave: 1 },
        ],
      }],
    });
    await saveProject(old);
    await replaceProjectWithTileIntegrity({ ...old, updatedAt: 3_000, documents: [] }, 'project-replace', 5_000);

    expect((await loadTileMaintenanceRecords()).map((record) => ({
      tileDocumentId: record.tileDocumentId,
      reason: record.reason,
    })).sort((a, b) => a.tileDocumentId.localeCompare(b.tileDocumentId))).toEqual([
      { tileDocumentId: 'tile-head', reason: 'project-replace' },
      { tileDocumentId: 'tile-version', reason: 'project-replace' },
    ]);
  });

  it('ignores but counts corrupt tagged maintenance rows', async () => {
    await putRaw('projects', {
      id: '__gimpshop_tile_maintenance_v1__:broken',
      recordType: 'tile-maintenance',
      version: 99,
    });
    const report = await reconcileTileIntegrity([], 100);
    expect(report.corruptMaintenanceRecords).toBe(1);
    expect(await loadProjects()).toEqual([]);
    expect(await loadTileMaintenanceRecords()).toEqual([]);
  });
});

describe('libraryDb recent assets', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  const loadRecentAssets = () => loadRecentAssetsStrict();
  const loadRecentAsset = async (id: string) => (await loadRecentAssetsStrict()).find((asset) => asset.id === id) ?? null;

  function makeAsset(overrides: Partial<RecentAsset> = {}): RecentAsset {
    return { id: 'asset-1', thumbnail: 'data:image/png;base64,AAAA', updatedAt: 100, ...overrides };
  }

  it('round-trips an asset through save/load/clear', async () => {
    const asset = makeAsset();
    await saveRecentAsset(asset);

    expect(await loadRecentAsset('asset-1')).toEqual(asset);
    expect(await loadRecentAssets()).toEqual([asset]);

    await saveRecentAsset(makeAsset({ id: 'asset-2' }));
    await clearRecentAssets();
    expect(await loadRecentAssets()).toEqual([]);
  });

  it('deletes one recent asset and leaves the others', async () => {
    await saveRecentAsset(makeAsset({ id: 'gone' }));
    await saveRecentAsset(makeAsset({ id: 'kept' }));
    await expect(deleteRecentAsset('gone')).resolves.toBe(true);
    expect((await loadRecentAssets()).map((asset) => asset.id)).toEqual(['kept']);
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

  it('writes nothing when pruning to the residency cap fails', async () => {
    for (let index = 0; index < MAX_RECENT_ASSETS; index += 1) {
      await saveRecentAsset(makeAsset({ id: `asset-${index}`, updatedAt: index }));
    }
    const remove = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => {
      throw new DOMException('The eviction failed.', 'UnknownError');
    });
    try {
      await expect(saveRecentAsset(makeAsset({ id: 'late', updatedAt: 1_000 }))).rejects.toThrow('The eviction failed.');
    } finally {
      remove.mockRestore();
    }

    // The save and its eviction are one write: a rejected save must not leave
    // the record behind, over the cap, where the caller's cache never sees it.
    const remaining = await loadRecentAssets();
    expect(remaining).toHaveLength(MAX_RECENT_ASSETS);
    expect(remaining.map((asset) => asset.id)).not.toContain('late');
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

describe('pushProjectDocumentVersionIfCapacityV1 (CR4 — a restore point never evicts one)', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  /** A ref whose archived-version list already holds `count` entries. */
  function projectWithVersions(count: number): LibraryProject {
    return makeProject({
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
          storageBytes: 10,
          revisionAtAdd: count,
          versions: Array.from({ length: count }, (_unused, index) => ({
            id: `version-${index.toString()}`,
            tileDocumentId: `library/version-${index.toString()}`,
            savedAt: 1_000 + index,
            estimatedBytes: 10,
            revisionAtSave: index,
          })),
        },
      ],
    });
  }

  const nextHead = { tileDocumentId: 'library/doc-1-next', estimatedBytes: 12, revision: 9 };

  it('archives the head while a slot is free', async () => {
    await saveProject(projectWithVersions(3));

    const result = await pushProjectDocumentVersionIfCapacityV1(
      'project-1', 'doc-1', nextHead, 'version-new', 5_000,
    );

    expect(result.status).toBe('changed');
    const stored = await loadProject('project-1');
    expect(stored?.documents[0]?.versions).toHaveLength(4);
    expect(stored?.documents[0]?.source).toMatchObject({ tileDocumentId: 'library/doc-1-next' });
  });

  it('fills the last slot exactly, and then refuses instead of evicting', async () => {
    await saveProject(projectWithVersions(MAX_DOCUMENT_VERSIONS - 1));

    const filling = await pushProjectDocumentVersionIfCapacityV1(
      'project-1', 'doc-1', nextHead, 'version-last', 5_000,
    );
    expect(filling.status).toBe('changed');
    const full = await loadProject('project-1');
    expect(full?.documents[0]?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);

    const refused = await pushProjectDocumentVersionIfCapacityV1(
      'project-1', 'doc-1', { ...nextHead, tileDocumentId: 'library/doc-1-third' }, 'version-over', 6_000,
    );
    expect(refused).toEqual({ status: 'refused', reason: 'version-slots-full' });

    // The refusal changed nothing at all: the oldest version is still there,
    // the head is untouched, and no sixth entry was retained.
    const after = await loadProject('project-1');
    expect(after).toEqual(full);
    expect(after?.documents[0]?.versions?.[0]?.id).toBe('version-0');
  });

  it('differs from the ordinary push, which evicts only the version the caller names', async () => {
    await saveProject(projectWithVersions(MAX_DOCUMENT_VERSIONS));

    // No named version: the ordinary push refuses rather than drop anything.
    const unnamed = await pushProjectDocumentVersion(
      'project-1', 'doc-1', nextHead, 'version-unnamed', 6_000,
    );
    expect(unnamed.status).toBe('no-op');
    expect((await loadProject('project-1'))?.documents[0]?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);

    // A name that is not the oldest unpinned version is refused too.
    const misnamed = await pushProjectDocumentVersion(
      'project-1', 'doc-1', nextHead, 'version-misnamed', 6_001, { allowEvictVersionId: 'version-1' },
    );
    expect(misnamed.status).toBe('no-op');

    const evicting = await pushProjectDocumentVersion(
      'project-1', 'doc-1', nextHead, 'version-evicting', 6_002, { allowEvictVersionId: 'version-0' },
    );
    expect(evicting.status).toBe('changed');
    const stored = await loadProject('project-1');
    expect(stored?.documents[0]?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);
    expect(stored?.documents[0]?.versions?.some((version) => version.id === 'version-0')).toBe(false);
  });

  it('refuses two racing admissions once the cap is reached, and never makes a sixth', async () => {
    await saveProject(projectWithVersions(MAX_DOCUMENT_VERSIONS - 1));

    const [first, second] = await Promise.all([
      pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', nextHead, 'version-a', 5_000),
      pushProjectDocumentVersionIfCapacityV1(
        'project-1', 'doc-1', { ...nextHead, tileDocumentId: 'library/doc-1-b' }, 'version-b', 5_001,
      ),
    ]);

    const outcomes = [first?.status, second?.status].sort();
    expect(outcomes).toEqual(['changed', 'refused']);
    const stored = await loadProject('project-1');
    expect(stored?.documents[0]?.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);
    expect(stored?.documents[0]?.versions?.[0]?.id).toBe('version-0');
  });

  it('separates a missing target from a full one, so only the second is retryable', async () => {
    await saveProject(makeProject({
      documents: [
        {
          id: 'doc-1',
          title: 'hero.png',
          width: 1600,
          height: 1000,
          layerCount: 3,
          thumbnail: 'data:image/png;base64,AAAA',
          source: { kind: 'placeholder', reason: 'remote-pending' },
          addedAt: 1_500,
        },
      ],
    }));

    expect(await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', nextHead, 'v', 5_000))
      .toEqual({ status: 'refused', reason: 'ref-not-snapshot' });
    expect(await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-missing', nextHead, 'v', 5_000))
      .toEqual({ status: 'unchanged' });
    expect(await pushProjectDocumentVersionIfCapacityV1('project-missing', 'doc-1', nextHead, 'v', 5_000))
      .toEqual({ status: 'unchanged' });
  });
});

describe('pushProjectDocumentVersionIfCapacityV1 CR9 modes (reserve first, then commit)', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  /** A snapshot-backed ref holding `count` archived versions and one head. */
  function projectWithVersions(count: number): LibraryProject {
    return makeProject({
      documents: [
        {
          id: 'doc-1',
          title: 'hero.png',
          width: 1600,
          height: 1000,
          layerCount: 3,
          thumbnail: 'data:image/png;base64,AAAA',
          source: { kind: 'snapshot', tileDocumentId: 'library/head-0' },
          addedAt: 1_500,
          storageBytes: 10,
          revisionAtAdd: count,
          versions: Array.from({ length: count }, (_unused, index) => ({
            id: `version-${index.toString()}`,
            tileDocumentId: `library/version-${index.toString()}`,
            savedAt: 1_000 + index,
            estimatedBytes: 10,
            revisionAtSave: index,
          })),
        },
      ],
    });
  }

  const sameHead = { tileDocumentId: 'library/head-0', estimatedBytes: 10 };
  const editedHead = { tileDocumentId: 'library/head-edited', estimatedBytes: 22, revision: 11 };

  async function reserve(expectedVersionCount: number, updatedAt: number) {
    return pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', sameHead, 'reserved-1', 5_000, {
      mode: 'preserve-head',
      expectedHeadTileDocumentId: 'library/head-0',
      expectedVersionCount,
      expectedProjectUpdatedAt: updatedAt,
    });
  }

  it('preserve-head appends a version pointing at the head it did NOT replace', async () => {
    const project = projectWithVersions(2);
    await saveProject(project);

    const result = await reserve(2, project.updatedAt);

    expect(result.status).toBe('changed');
    const stored = await loadProject('project-1');
    // The head is byte-for-byte where it was: same tile, same bytes, same title.
    expect(stored?.documents[0]?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'library/head-0' });
    expect(stored?.documents[0]?.storageBytes).toBe(10);
    expect(stored?.documents[0]?.versions).toHaveLength(3);
    const reserved = stored?.documents[0]?.versions?.find((version) => version.id === 'reserved-1');
    expect(reserved?.tileDocumentId).toBe('library/head-0');
    // And it did not archive the head twice.
    expect(stored?.documents[0]?.versions?.filter((v) => v.tileDocumentId === 'library/head-0')).toHaveLength(1);
  });

  it('preserve-head refuses at the cap without touching a single stored id', async () => {
    const project = projectWithVersions(MAX_DOCUMENT_VERSIONS);
    await saveProject(project);
    const before = await loadProject('project-1');

    expect(await reserve(MAX_DOCUMENT_VERSIONS, project.updatedAt))
      .toEqual({ status: 'refused', reason: 'version-slots-full' });
    expect(await loadProject('project-1')).toEqual(before);
  });

  it('preserve-head reports an existing reservation rather than spending a second slot', async () => {
    const project = projectWithVersions(1);
    await saveProject(project);
    const first = await reserve(1, project.updatedAt);
    expect(first.status).toBe('changed');
    const afterFirst = await loadProject('project-1');

    const retry = await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', sameHead, 'reserved-1', 5_100, {
      mode: 'preserve-head',
      expectedHeadTileDocumentId: 'library/head-0',
    });

    expect(retry).toEqual({ status: 'refused', reason: 'version-already-reserved' });
    expect(await loadProject('project-1')).toEqual(afterFirst);
  });

  it('install-head swaps the head without adding a second version', async () => {
    const project = projectWithVersions(1);
    await saveProject(project);
    const reserved = await reserve(1, project.updatedAt);
    expect(reserved.status).toBe('changed');
    const prepared = await loadProject('project-1');
    const versionCount = prepared?.documents[0]?.versions?.length ?? 0;

    const committed = await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', editedHead, 'unused', 6_000, {
      mode: 'install-head',
      reservedVersionId: 'reserved-1',
      expectedHeadTileDocumentId: 'library/head-0',
      expectedVersionCount: versionCount,
      expectedProjectUpdatedAt: prepared?.updatedAt ?? 0,
    });

    expect(committed.status).toBe('changed');
    const stored = await loadProject('project-1');
    expect(stored?.documents[0]?.source).toMatchObject({ tileDocumentId: 'library/head-edited' });
    expect(stored?.documents[0]?.versions).toHaveLength(versionCount);
    expect(stored?.documents[0]?.versions?.find((version) => version.id === 'reserved-1')?.tileDocumentId)
      .toBe('library/head-0');
    // Never more than five, at any point in the pair.
    expect(versionCount).toBeLessThanOrEqual(MAX_DOCUMENT_VERSIONS);
  });

  it('install-head refuses every expectation that moved, and changes nothing', async () => {
    const project = projectWithVersions(1);
    await saveProject(project);
    const reserved = await reserve(1, project.updatedAt);
    expect(reserved.status).toBe('changed');
    const prepared = await loadProject('project-1');
    const versionCount = prepared?.documents[0]?.versions?.length ?? 0;
    const chain = prepared?.updatedAt ?? 0;

    const base = {
      mode: 'install-head' as const,
      reservedVersionId: 'reserved-1',
      expectedHeadTileDocumentId: 'library/head-0',
      expectedVersionCount: versionCount,
      expectedProjectUpdatedAt: chain,
    };

    expect(await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', editedHead, 'x', 6_000, {
      ...base, expectedHeadTileDocumentId: 'library/somebody-elses-head',
    })).toEqual({ status: 'refused', reason: 'head-moved' });
    expect(await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', editedHead, 'x', 6_000, {
      ...base, expectedVersionCount: versionCount + 1,
    })).toEqual({ status: 'refused', reason: 'version-count-moved' });
    expect(await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', editedHead, 'x', 6_000, {
      ...base, expectedProjectUpdatedAt: chain + 1_000,
    })).toEqual({ status: 'refused', reason: 'project-chain-moved' });
    expect(await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', editedHead, 'x', 6_000, {
      ...base, reservedVersionId: 'never-reserved',
    })).toEqual({ status: 'refused', reason: 'reserved-version-missing' });

    expect(await loadProject('project-1')).toEqual(prepared);
  });

  it('install-head refuses once its reservation stops pointing at the head', async () => {
    const project = projectWithVersions(1);
    await saveProject(project);
    expect((await reserve(1, project.updatedAt)).status).toBe('changed');
    const prepared = await loadProject('project-1');

    // Someone else installs a different head through the ordinary path. The
    // reservation now points at a tile that is no longer current, so a commit
    // that ignored it would discard their work.
    await pushProjectDocumentVersion('project-1', 'doc-1', { tileDocumentId: 'library/foreign', estimatedBytes: 4 }, 'foreign-version', 5_500);
    const foreign = await loadProject('project-1');

    const committed = await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', editedHead, 'x', 6_000, {
      mode: 'install-head',
      reservedVersionId: 'reserved-1',
      expectedProjectUpdatedAt: prepared?.updatedAt ?? 0,
    });

    expect(committed.status).toBe('refused');
    expect(await loadProject('project-1')).toEqual(foreign);
  });

  it('leaves CR4 default behaviour untouched when no options are supplied', async () => {
    await saveProject(projectWithVersions(1));

    const result = await pushProjectDocumentVersionIfCapacityV1('project-1', 'doc-1', editedHead, 'archived', 5_000);

    expect(result.status).toBe('changed');
    const stored = await loadProject('project-1');
    expect(stored?.documents[0]?.source).toMatchObject({ tileDocumentId: 'library/head-edited' });
    expect(stored?.documents[0]?.versions?.find((version) => version.id === 'archived')?.tileDocumentId)
      .toBe('library/head-0');
  });
});


describe('Creative Partner Put Back project incarnation', () => {
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
  it('refuses a deleted and recreated project despite identical head, versions and project time', async () => {
    const project = makeProject();
    project.documents[0] = { ...project.documents[0], revisionAtAdd: 7, versions: [{ id: 'before', tileDocumentId: 'library/before',
      savedAt: 1500, revisionAtSave: 3, estimatedBytes: 16 }] };
    await saveProject(project);
    const incarnation = await readProjectIncarnationV1(project.id);
    if (!incarnation) throw new Error('Expected project incarnation');
    await deleteProjectWithTileIntegrity(project.id);
    await saveProject(project);
    const replacement = await readProjectIncarnationV1(project.id);
    if (!replacement) throw new Error('Expected replacement incarnation');
    expect(replacement).not.toBe(incarnation);
    const expected = { expectedProjectIncarnation: incarnation, expectedProjectUpdatedAt: project.updatedAt,
      expectedHeadTileDocumentId: 'library/doc-1', expectedHeadRevisionAtAdd: 7, expectedVersionTileDocumentId: 'library/before',
      expectedVersionRevisionAtSave: 3, expectedVersionSavedAt: 1500 };
    const isOpen = vi.fn(() => true);
    expect(await restoreProjectDocumentVersion(project.id, 'doc-1', 'before', 'outgoing', 3000, expected, isOpen))
      .toEqual({ status: 'conflict', reason: 'project-incarnation-moved' });
    expect(isOpen).not.toHaveBeenCalled();
    expect(await resolved(await loadProjectStrict(project.id))).toEqual(project);
    expect(await restoreProjectDocumentVersion(project.id, 'doc-1', 'before', 'outgoing', 3000,
      { ...expected, expectedProjectIncarnation: replacement }, isOpen)).toMatchObject({ status: 'changed' });
  });
});
