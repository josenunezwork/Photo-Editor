import { IDBFactory, IDBObjectStore, IDBKeyRange, IDBIndex as FakeIndex, IDBObjectStore as FakeObjectStore } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';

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
  withLibraryThumbnailDataUrls, appendProjectCollectionWithTileIntegrity, readProjectCollectionChoices, setTileReferenceFullScanForTests, type FreshTileAttachment, type ProjectMutationResult, appendProjectDocuments, MAX_PRODUCT_HANDLE_CHARS, MAX_PRODUCT_IMAGE_POSITION, MAX_PRODUCT_SKU_CHARS, MAX_PRODUCT_TITLE_CHARS, type RestoreProjectDocumentVersionExpectationV1, LIBRARY_PROJECT_BYTES_MESSAGE, LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE, MAX_LIBRARY_PROJECT_BYTES, MAX_LIBRARY_PROJECT_DOCUMENTS, replaceProjectDocumentThumbnail,
} from './libraryDb';
import { createCurrentProjectReader } from './currentProjectReader';
import { reserveProjectName } from './projectNames';
import { TILE_EXPLICIT_DELETE_GRACE_MS, TILE_PROVISIONING_GRACE_MS, TILE_REPAIR_ORPHAN_GRACE_MS, tileMaintenanceId, collectProjectTileIds } from './tileIntegrity';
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
import { parseLibraryThumbnailReference, DUPLICATE_DOCUMENT_ID_MESSAGE, isLibraryThumbnailReference } from './documentThumbnailStore';
import type { ProjectCollectionAppendRequest } from './organization-lazy/projectCollectionAppendActions';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { encodePixelsToBlob } from '@/lib/export/exportFormats';
import { toSyncableProject } from '@/lib/hosted/syncEngine';
import { buildProjectArchiveWithManifest } from '@/lib/project/projectArchive';
import { ingestFilesToProject } from './bulkIngest';
import { saveProjectProductListMatches } from './organization-lazy/productListMatch';
import { createBlankDocument } from '@/model/Document';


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
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  it('lets Library writes use a reserved name and moves the drop to the next free name', async () => {
    const source = makeProject({ id: 'source', name: 'Shoot' });
    await saveProject(source);
    const sourceIncarnation = await readProjectIncarnationV1(source.id);
    const base = 'Shoot copy';
    const reservation = reserveProjectName(base, []);
    try {
      const renamed = await mutateProject(source.id, (project) => ({ ...project, name: base }), 'not-the-person');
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
      version: 12,
      stores: ['creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts', 'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections', 'imageMethods', 'projectFileHandles', 'projectPictures', 'projects', 'providerKeys', 'recentAssets'],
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

    await mutateProject(input.id, project => ({ ...project, name: 'Changed by a peer' }), 'not-the-person');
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
      await expect(mutateProject(input.id, project => ({ ...project, documents: project.documents.slice(1) }), 'not-the-person'))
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
    await expect(mutateProject(input.id, transform, 'not-the-person')).rejects.toThrow(/linked files/);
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

    const changed = await mutateProject(project.id, (fresh) => ({ ...fresh, notes: 'Retouched' }), 'not-the-person');
    expect(await resolved(changed)).toEqual({
      status: 'changed',
      project: { ...project, notes: 'Retouched' },
    });

    const noOp = await mutateProject(project.id, () => null, 'not-the-person');
    expect(await resolved(noOp)).toEqual({ status: 'no-op', project: { ...project, notes: 'Retouched' } });
    expect(await mutateProject('missing', (fresh) => fresh, 'not-the-person')).toEqual({ status: 'missing' });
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

      await mutateProject(project.id, (fresh) => ({ ...fresh, notes: 'Concurrent edit', updatedAt: fresh.updatedAt + 1 }), 'not-the-person');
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
    }), 'not-the-person')).rejects.toThrow(/notes exceed/);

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
      firstCaller.mutateProject(project.id, (fresh) => ({ ...fresh, notes: 'First caller' }), 'not-the-person'),
      secondCaller.mutateProject(project.id, (fresh) => ({ ...fresh, colorTag: 'blue' }), 'not-the-person'),
    ]);

    expect(await loadProject(project.id)).toMatchObject({
      notes: 'First caller',
      colorTag: 'blue',
    });
  });

  it('keeps every change when two tabs write different photos of one project row at the same time', async () => {
    const base = makeProject().documents[0]!;
    const photos = Array.from({ length: 6 }, (_, index) => ({
      ...base, id: `photo-${index}`, source: { kind: 'snapshot' as const, tileDocumentId: `library/head-${index}`, fidelity: 'editable' as const }, versions: [],
    }));
    await saveProject(makeProject({ documents: photos }));
    const keeper = await import('./libraryDb');
    vi.resetModules();
    const person = await import('./libraryDb');
    const next = (index: number) => ({ tileDocumentId: `library/kept-${index}`, estimatedBytes: 10, title: 'Kept', width: 640, height: 480, layerCount: 1, revision: 2 });
    // One tab keeps results for photos 0-2 while the other renames 3-4 and removes 5: all one stored row.
    const results = await Promise.all([
      ...[0, 1, 2].map(index => keeper.pushProjectDocumentVersionIfCapacityV1('project-1', `photo-${index}`, next(index), `version-${index}`, 5_000 + index)),
      ...[3, 4].map(index => person.mutateProject('project-1', fresh => ({
        ...fresh, documents: fresh.documents.map(ref => ref.id === `photo-${index}` ? { ...ref, title: `Renamed ${index}` } : ref),
      }), 'not-the-person')),
      person.removeProjectDocumentWithTileIntegrity('project-1', 'photo-5', 6_000),
    ]);
    expect(results.map(result => result?.status)).toEqual(Array.from({ length: 6 }, () => 'changed'));
    const stored = (await loadProject('project-1'))!.documents;
    expect(stored.map(ref => ref.id)).toEqual(['photo-0', 'photo-1', 'photo-2', 'photo-3', 'photo-4']);
    expect(stored.slice(0, 3).map(ref => ref.source.kind === 'snapshot' && ref.source.tileDocumentId)).toEqual(['library/kept-0', 'library/kept-1', 'library/kept-2']);
    expect(stored.slice(3).map(ref => ref.title)).toEqual(['Renamed 3', 'Renamed 4']);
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
    }), 'not-the-person');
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
        }), 'not-the-person'),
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
          5_000, 'not-the-person',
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
      6_000, 'not-the-person',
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
    expect(db.version).toBe(12);
    expect([...db.objectStoreNames].sort()).toEqual(['creativeContinuity', 'creativeExamples', 'documentThumbnails', 'imageCohorts', 'imageCollectionItems', 'imageCollectionSources', 'imageCollectionSpool', 'imageCollections', 'imageMethods', 'projectFileHandles', 'projectPictures', 'projects', 'providerKeys', 'recentAssets']);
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

    await appendProjectDocument('project-1', tileRef('tile-provision'), 200, 'not-the-person');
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
    await appendProjectDocument('project-2', tileRef('tile-shared'), 300, 'not-the-person');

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
      300, 'not-the-person',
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
      300, 'not-the-person',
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
    }), 'not-the-person')).rejects.toThrow(/cannot change tile references/);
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
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const projectDocuments = await import('./projectDocuments');
    vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockResolvedValue({
      pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
      sourceWidth: 1,
      sourceHeight: 1,
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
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

describe('libraryDb.collectionAppend', () => {
  function ref(id: string): LibraryDocumentRef {
    return { id, title: id, width: 8, height: 6, layerCount: 2, thumbnail: null, addedAt: 1,
      source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' },
      versions: [{ id: `version-${id}`, tileDocumentId: `old-${id}`, savedAt: 1, estimatedBytes: 4, revisionAtSave: 1 }] };
  }
  function project(id: string, documents: LibraryDocumentRef[]): LibraryProject {
    return { id, name: id, createdAt: 1, updatedAt: 2, documents };
  }
  const source = project('source', [ref('second'), ref('first')]);
  const destination = project('destination', [ref('existing')]);

  async function request(): Promise<ProjectCollectionAppendRequest> {
    const sourceIncarnation = await readProjectIncarnationV1(source.id);
    const incarnation = await readProjectIncarnationV1(destination.id);
    if (!sourceIncarnation || !incarnation) throw new Error('Expected durable project identities');
    return { sourceProjectId: source.id, sourceIncarnation,
      destination: { id: destination.id, name: destination.name, count: 1, createdAt: 1, updatedAt: 2,
        eligible: true, incarnation, documentIds: ['existing'] },
      members: [{ sourceId: 'first', destinationId: 'copied-first' }, { sourceId: 'second', destinationId: 'copied-second' }] };
  }

  async function seedStaleProject(value: LibraryProject): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const opening = indexedDB.open('gimpshop-library');
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const database = opening.result;
        const transaction = database.transaction('projects', 'readwrite');
        transaction.objectStore('projects').put(value);
        transaction.oncomplete = () => { database.close(); resolve(); };
        transaction.onabort = () => { database.close(); reject(transaction.error); };
      };
    });
  }

  describe('native collection append guards', () => {
    beforeEach(async () => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      await saveProject(source);
      await saveProject(destination);
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    it('atomically appends the entire requested order and retains saved heads and versions', async () => {
      const result = await appendProjectCollectionWithTileIntegrity(await request());
      expect(result.status).toBe('added');
      const stored = await loadProjectStrict(destination.id);
      expect(stored?.documents).toEqual([destination.documents[0],
        { ...source.documents[1], id: 'copied-first' }, { ...source.documents[0], id: 'copied-second' }]);
      expect(await loadProjectStrict(source.id)).toEqual(source);
      expect(stored?.sync).toBeUndefined();
      expect(await loadTileMaintenanceRecords()).toEqual([]);
    });

    it('returns copies whose thumbnails name the destination, and stores those thumbnails there', async () => {
      const thumbnail = 'data:image/png;base64,AAAA';
      await saveProject({ ...source, documents: source.documents.map(doc => ({ ...doc, thumbnail })) });
      const result = await appendProjectCollectionWithTileIntegrity(await request());
      if (result.status !== 'added') throw new Error(`Expected added, got ${result.status}`);
      const copies = result.project.documents.slice(1);
      expect(copies.map(doc => parseLibraryThumbnailReference(doc.thumbnail)?.projectId)).toEqual(['destination', 'destination']);
      await deleteProjectWithTileIntegrity(source.id);
      const stored = await withLibraryThumbnailDataUrls((await loadProjectStrict(destination.id))!);
      expect(stored.documents.slice(1).map(doc => doc.thumbnail)).toEqual([thumbnail, thumbnail]);
    });

    it.each(['source', 'destination'] as const)('refuses a replaced %s incarnation', async id => {
      const captured = await request();
      const original = id === 'source' ? source : destination;
      await deleteProjectWithTileIntegrity(id);
      await saveProject(original);
      expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: `${id}-changed` });
      expect(await loadProjectStrict(destination.id)).toEqual(destination);
    });

    it('neither offers nor fills a project in Recently deleted', async () => {
      const captured = await request();
      await mutateProject(destination.id, project => ({ ...project, deletedAt: 5 }), 'not-the-person');
      expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'destination-changed' });
      expect((await loadProjectStrict(destination.id))?.documents).toEqual(destination.documents);
      expect((await readProjectCollectionChoices(source.id)).map(choice => choice.id)).not.toContain(destination.id);
    });

    it('refuses destination membership drift even if timestamp and incarnation match', async () => {
      const captured = await request();
      const moved = { ...destination, documents: [ref('replacement')] };
      await saveProject(moved);
      expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'destination-changed' });
      expect(await loadProjectStrict(destination.id)).toEqual(moved);
    });

    it('refuses one missing member without appending the remaining member', async () => {
      const captured = await request();
      await saveProject({ ...source, documents: [source.documents[1]] });
      expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'members-changed' });
      expect(await loadProjectStrict(destination.id)).toEqual(destination);
    });

    it('refuses placeholders without narrowing the requested set', async () => {
      const captured = await request();
      await saveProject({ ...source, documents: [source.documents[0],
        { ...source.documents[1], source: { kind: 'placeholder', reason: 'remote-pending' } }] });
      expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'placeholder' });
      expect(await loadProjectStrict(destination.id)).toEqual(destination);
    });

    it('refuses IDs colliding anywhere in the Library', async () => {
      const captured = await request();
      await saveProject(project('unrelated', [ref('copied-second')]));
      expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'invalid-request' });
      expect(await loadProjectStrict(destination.id)).toEqual(destination);
    });

    it('rechecks durable Cloud sidecars even when destination sync metadata is absent', async () => {
      const captured = await request();
      await beginProjectSyncConsentV1('11111111-1111-4111-8111-111111111111', destination.id);
      await saveProject(destination);
      expect((await readProjectCollectionChoices(source.id)).find(choice => choice.id === destination.id)?.eligible).toBe(false);
      expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'cloud-history' });
      expect(await loadProjectStrict(destination.id)).toEqual(destination);
    });

    it('refuses a tile already claimed for deletion without publishing any destination references', async () => {
      const captured = await request();
      await removeProjectDocument(source.id, 'first', 100, 100);
      const claim = await claimTileDeletion('worker', 100 + TILE_EXPLICIT_DELETE_GRACE_MS);
      expect(claim?.tileDocumentId).toBe('old-first');
      expect(await loadTileMaintenanceRecords()).toContainEqual(expect.objectContaining({ tileDocumentId: 'old-first', phase: 'deleting' }));
      await expect(saveProject(source)).rejects.toThrow(/being deleted/);
      // A stale raw row can survive outside the guarded writer; append must still
      // refuse that row without spreading its deleting tile to another project.
      await seedStaleProject(source);
      expect(await appendProjectCollectionWithTileIntegrity(captured)).toEqual({ status: 'refused', reason: 'native-refused' });
      expect(await loadProjectStrict(destination.id)).toEqual(destination);
      expect((await loadTileMaintenanceRecords()).some(row => row.phase === 'deleting')).toBe(true);
    });
  });
});

describe('libraryDb.keepTx', () => {
  const PROJECT_COUNT = 50;
  const TARGET = 'project-00';
  const STORES = ['projects', 'documentThumbnails', 'projectFileHandles', 'imageMethods'] as const;
  const NOW = 5_000;

  type Settlement = NonNullable<Parameters<typeof mutateProjectTileReferences>[8]>;
  type Lifecycle = NonNullable<Parameters<typeof mutateProjectTileReferences>[5]>;

  function ref(id: string, tileDocumentId: string, versions: readonly string[] = []): LibraryDocumentRef {
    return {
      id,
      title: `${id}.png`,
      width: 1600,
      height: 1000,
      layerCount: 1,
      thumbnail: `data:image/png;base64,${btoa(`thumbnail of ${id}`)}`,
      source: { kind: 'snapshot', tileDocumentId },
      addedAt: 1_500,
      ...(versions.length ? {
        versions: versions.map((tile, index) => ({ id: `${id}-v${index.toString()}`, tileDocumentId: tile, savedAt: 1_600 + index, estimatedBytes: 10, revisionAtSave: 0 })),
      } : {}),
    };
  }

  /**
   * The target project archives one tile another project also holds (`shared`)
   * and one nobody else holds (`solo`). A reservation waits for the new head, and
   * a malformed maintenance row sits on a tile the target keeps.
   */
  async function seed(): Promise<{ fence: number; incarnation: string }> {
    vi.stubGlobal('indexedDB', new IDBFactory());
    let uuid = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      uuid += 1;
      return `00000000-0000-4000-8000-${uuid.toString(16).padStart(12, '0')}`;
    });
    for (let index = 0; index < PROJECT_COUNT; index += 1) {
      // One id sorts before the maintenance keys, as an id that starts with a digit or a capital does.
      const id = `${index === PROJECT_COUNT - 1 ? 'Project' : 'project'}-${index.toString().padStart(2, '0')}`;
      const documents = id === TARGET
        ? [ref('photo', 'head', ['shared', 'solo']), ref('other', 'other-head')]
        : [ref(`${id}-a`, index === 1 ? 'shared' : `${id}-tile-a`), ref(`${id}-b`, `${id}-tile-b`, [`${id}-tile-old`])];
      await saveProject({ id, name: `Project ${index.toString()}`, createdAt: 1_000 + index, updatedAt: 2_000, documents });
    }
    await reserveTileProvisioning('output', 100);
    await rawPut('projects', { id: tileMaintenanceId('head'), recordType: 'tile-maintenance', version: 99 });
    const incarnation = await readProjectIncarnationV1(TARGET);
    if (!incarnation) throw new Error('The target project has no identity record.');
    const reservation = (await loadTileMaintenanceRecords()).find((record) => record.tileDocumentId === 'output');
    if (!reservation) throw new Error('The reservation was not written.');
    return { fence: reservation.fence, incarnation };
  }

  function withDatabase<T>(work: (db: IDBDatabase) => IDBTransaction, read: () => T): Promise<T> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('gimpshop-library');
      open.onsuccess = () => {
        const db = open.result;
        const tx = work(db);
        tx.oncomplete = () => { db.close(); resolve(read()); };
        tx.onerror = () => { db.close(); reject(tx.error ?? new Error('raw transaction failed')); };
      };
      open.onerror = () => reject(open.error ?? new Error('raw open failed'));
    });
  }

  function rawPut(store: string, value: unknown): Promise<void> {
    return withDatabase((db) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value as never);
      return tx;
    }, () => undefined);
  }

  /** Every record of every store a tile-reference mutation may write, with image bytes made comparable. */
  function dump(): Promise<Record<string, unknown[]>> {
    const requests = new Map<string, IDBRequest<unknown[]>>();
    return withDatabase((db) => {
      const tx = db.transaction([...STORES], 'readonly');
      for (const store of STORES) requests.set(store, tx.objectStore(store).getAll());
      return tx;
    }, () => Object.fromEntries([...requests].map(([store, request]) => [store, request.result.map((row) => {
      const bytes = (row as { bytes?: unknown }).bytes;
      return bytes instanceof ArrayBuffer ? { ...(row as object), bytes: [...new Uint8Array(bytes)] } : row;
    })])));
  }

  interface Outcome {
    readonly result: ProjectMutationResult | { readonly threw: string };
    readonly before: Record<string, unknown[]>;
    readonly after: Record<string, unknown[]>;
    readonly projectScans: number;
    readonly refusals: number;
  }

  type Mutation = (seeded: { fence: number; incarnation: string }, refused: () => void) => Promise<ProjectMutationResult>;

  /** Runs `mutation` on a freshly seeded database, reading one row (`fullScan` false) or every row. */
  async function run(fullScan: boolean, mutation: Mutation): Promise<Outcome> {
    const seeded = await seed();
    const before = await dump();
    let projectScans = 0;
    let refusals = 0;
    const getAll = IDBObjectStore.prototype.getAll;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(function scan(this: IDBObjectStore, ...args) {
      if (this.name === 'projects') projectScans += 1;
      return getAll.apply(this, args);
    });
    setTileReferenceFullScanForTests(fullScan);
    let result: Outcome['result'];
    try {
      result = await mutation(seeded, () => { refusals += 1; });
    } catch (error) {
      result = { threw: error instanceof Error ? error.message : String(error) };
    } finally {
      setTileReferenceFullScanForTests(false);
      spy.mockRestore();
    }
    return { result, before, after: await dump(), projectScans, refusals };
  }

  /** The same mutation through both reads, each on its own identically seeded database. */
  async function both(mutation: Mutation): Promise<{ oneRow: Outcome; allRows: Outcome }> {
    const allRows = await run(true, mutation);
    const oneRow = await run(false, mutation);
    expect(oneRow.before).toEqual(allRows.before);
    expect(allRows.projectScans).toBeGreaterThan(0);
    return { oneRow, allRows };
  }

  function editPhoto(project: LibraryProject, edit: (photo: LibraryDocumentRef) => LibraryDocumentRef): LibraryProject {
    return { ...project, updatedAt: NOW, documents: project.documents.map((doc) => (doc.id === 'photo' ? edit(doc) : doc)) };
  }

  /** Keep: the reserved tile becomes the head and the old head joins the versions. Nothing is dropped. */
  function keep(project: LibraryProject): LibraryProject {
    return editPhoto(project, (photo) => ({
      ...photo,
      source: { kind: 'snapshot', tileDocumentId: 'output' },
      versions: [...(photo.versions ?? []), { id: 'kept', tileDocumentId: 'head', savedAt: NOW, estimatedBytes: 10, revisionAtSave: 0 }],
    }));
  }

  function dropVersion(tileDocumentId: string): (project: LibraryProject) => LibraryProject {
    return (project) => editPhoto(project, (photo) => ({ ...photo, versions: photo.versions?.filter((version) => version.tileDocumentId !== tileDocumentId) }));
  }

  function storedRow(outcome: Outcome, id: unknown): unknown {
    return outcome.after.projects!.find((row) => (row as { id: unknown }).id === id);
  }

  const attach = (fence: number): FreshTileAttachment[] => [{ tileDocumentId: 'output', fence }];

  describe('mutateProjectTileReferences reads one project row', () => {
    afterEach(() => {
      setTileReferenceFullScanForTests(false);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('keeps a photo among 50 projects without scanning the projects store, and stores what the full scan stores', async () => {
      const { oneRow, allRows } = await both(({ fence }) => mutateProjectTileReferences(
        TARGET, keep, 'version-eviction', NOW, undefined, undefined, undefined, attach(fence),
      ));

      expect(oneRow.projectScans).toBe(0);
      expect(oneRow.result).toMatchObject({ status: 'changed' });
      expect(oneRow.result).toEqual(allRows.result);
      expect(storedRow(oneRow, TARGET)).toEqual(storedRow(allRows, TARGET));
      expect(oneRow.after).toEqual(allRows.after);
      expect(oneRow.after).not.toEqual(oneRow.before);
      expect(storedRow(oneRow, TARGET)).toMatchObject({ documents: [{ source: { tileDocumentId: 'output' } }, { id: 'other' }] });
      // The reservation and the malformed row on the archived head are both cleared.
      expect(storedRow(oneRow, tileMaintenanceId('output'))).toBeUndefined();
      expect(storedRow(oneRow, tileMaintenanceId('head'))).toBeUndefined();
    });

    it('refuses a Keep whose reservation moved, exactly as the full scan does', async () => {
      const { oneRow, allRows } = await both(({ fence }) => mutateProjectTileReferences(
        TARGET, keep, 'version-eviction', NOW, undefined, undefined, undefined, attach(fence + 1),
      ));

      expect(oneRow.projectScans).toBe(0);
      expect(oneRow.result).toMatchObject({ status: 'no-op' });
      expect(oneRow.result).toEqual(allRows.result);
      expect(oneRow.after).toEqual(oneRow.before);
      expect(allRows.after).toEqual(allRows.before);
    });

    it('keeps a dropped tile another project still holds', async () => {
      const { oneRow, allRows } = await both(() => mutateProjectTileReferences(TARGET, dropVersion('shared'), 'version-eviction', NOW));

      expect(oneRow.result).toMatchObject({ status: 'changed' });
      expect(oneRow.result).toEqual(allRows.result);
      expect(oneRow.after).toEqual(allRows.after);
      expect(storedRow(oneRow, tileMaintenanceId('shared'))).toBeUndefined();
      expect(oneRow.projectScans).toBe(1);
    });

    it('releases a dropped tile no other project holds', async () => {
      const { oneRow, allRows } = await both(() => mutateProjectTileReferences(TARGET, dropVersion('solo'), 'version-eviction', NOW));

      expect(oneRow.result).toMatchObject({ status: 'changed' });
      expect(oneRow.result).toEqual(allRows.result);
      expect(oneRow.after).toEqual(allRows.after);
      expect(storedRow(oneRow, tileMaintenanceId('solo'))).toMatchObject({ tileDocumentId: 'solo', phase: 'candidate', reason: 'version-eviction' });
    });

    it('leaves the row untouched when the transaction aborts after the row was put', async () => {
      const settlement = { jobId: 'job', ordinal: 0, projectCreatedAt: -1, documentRefId: 'photo' } as unknown as Settlement;
      const settled: boolean[] = [];
      const { oneRow, allRows } = await both(({ fence }) => mutateProjectTileReferences(
        TARGET, keep, 'version-eviction', NOW, undefined, undefined, (committed) => { settled.push(committed); }, attach(fence), settlement,
      ));

      expect(oneRow.projectScans).toBe(0);
      expect(oneRow.result).toEqual({ threw: 'Project method journal scope changed.' });
      expect(oneRow.result).toEqual(allRows.result);
      expect(oneRow.after).toEqual(oneRow.before);
      expect(allRows.after).toEqual(allRows.before);
      expect(settled).toEqual([false, false]);
    });

    it('writes the method journal row in the same transaction as the kept row', async () => {
      const settlement = { jobId: 'job', ordinal: 0, projectCreatedAt: 1_000, documentRefId: 'photo' } as unknown as Settlement;
      const { oneRow, allRows } = await both(({ fence }) => mutateProjectTileReferences(
        TARGET, keep, 'version-eviction', NOW, undefined, undefined, undefined, attach(fence), settlement,
      ));

      expect(oneRow.projectScans).toBe(0);
      expect(oneRow.result).toMatchObject({ status: 'changed' });
      expect(oneRow.after).toEqual(allRows.after);
      expect(oneRow.after.imageMethods).toHaveLength(1);
    });

    it('honours the project identity fence from the one identity record', async () => {
      const lifecycle = (expectedIncarnation: string, refused: () => void): Lifecycle => ({ expectedIncarnation, refused });
      const current = await both(({ incarnation }, refused) => mutateProjectTileReferences(
        TARGET, dropVersion('solo'), 'version-eviction', NOW, undefined, lifecycle(incarnation, refused),
      ));
      expect(current.oneRow.result).toMatchObject({ status: 'changed' });
      expect(current.oneRow.after).toEqual(current.allRows.after);
      expect(current.oneRow.refusals).toBe(0);

      const moved = await both((_seeded, refused) => mutateProjectTileReferences(
        TARGET, keep, 'version-eviction', NOW, undefined, lifecycle('11111111-1111-4111-8111-111111111111', refused),
      ));
      expect(moved.oneRow.projectScans).toBe(0);
      expect(moved.oneRow.result).toMatchObject({ status: 'no-op' });
      expect(moved.oneRow.result).toEqual(moved.allRows.result);
      expect(moved.oneRow.after).toEqual(moved.oneRow.before);
      expect([moved.oneRow.refusals, moved.allRows.refusals]).toEqual([1, 1]);
    });

    it('reports a project that is not stored, and a transform that changes nothing, without writing', async () => {
      const missing = await both(() => mutateProjectTileReferences('absent', keep, 'version-eviction', NOW));
      expect(missing.oneRow.result).toEqual({ status: 'missing' });
      expect(missing.oneRow.result).toEqual(missing.allRows.result);

      const unchanged = await both(() => mutateProjectTileReferences(TARGET, () => null, 'version-eviction', NOW));
      expect(unchanged.oneRow.projectScans).toBe(0);
      expect(unchanged.oneRow.result).toMatchObject({ status: 'no-op' });
      expect(unchanged.oneRow.result).toEqual(unchanged.allRows.result);
      expect(unchanged.oneRow.after).toEqual(unchanged.oneRow.before);
    });
  });
});

describe('libraryDb.product', () => {
  const SYNC_ENGINE_SOURCE = readFileSync(
    fileURLToPath(new URL('../hosted/syncEngine.ts', import.meta.url)),
    'utf8',
  );

  function makeProject(overrides: Partial<LibraryProject> = {}): LibraryProject {
    return {
      id: 'catalogue-1',
      name: 'Spring Catalogue',
      createdAt: 1_000,
      updatedAt: 2_000,
      documents: [
        {
          id: 'photo-1',
          title: '01-61362GY-A_f1',
          width: 1000,
          height: 1000,
          layerCount: 1,
          thumbnail: null,
          addedAt: 1_000,
          rating: 4,
          flag: 'pick',
          source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
        },
      ],
      ...overrides,
    };
  }

  function putRawProject(value: unknown): Promise<void> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library');
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('projects', 'readwrite');
        tx.objectStore('projects').put(value as never);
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

  function getRawProject(id: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library');
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('projects', 'readonly');
        const getReq = tx.objectStore('projects').get(id);
        tx.oncomplete = () => {
          db.close();
          resolve(getReq.result);
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('raw get failed'));
        };
      };
      request.onerror = () => reject(request.error ?? new Error('raw open failed'));
    });
  }

  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  describe('LibraryDocumentRef product metadata storage boundary', () => {
    it('round-trips matched SKU, handle, title, and imagePosition while leaving existing fields untouched', async () => {
      const base = makeProject();
      await saveProject(base);
      expect((await loadProject('catalogue-1'))?.documents[0]?.product).toBeUndefined();

      const updated = await mutateProject('catalogue-1', (project) => ({
        ...project,
        updatedAt: project.updatedAt + 1,
        documents: project.documents.map((doc) => ({
          ...doc,
          product: {
            sku: '61362GY-A',
            handle: 'standard-metal-locker-single-tier-gray',
            title: 'Standard Metal Locker - Single Tier - Gray',
            imagePosition: 2,
          },
        })),
      }), 'not-the-person');

      expect(updated.status).toBe('changed');
      const loaded = await loadProject('catalogue-1');
      expect(loaded?.documents[0]).toMatchObject({
        id: 'photo-1',
        title: '01-61362GY-A_f1',
        rating: 4,
        flag: 'pick',
        product: {
          sku: '61362GY-A',
          handle: 'standard-metal-locker-single-tier-gray',
          title: 'Standard Metal Locker - Single Tier - Gray',
          imagePosition: 2,
        },
      });
    });

    it('rejects extra CSV columns and malformed product values on write while keeping the project, photo, and tile references intact on load', async () => {
      await saveProject(makeProject({ id: 'seed-db', createdAt: 1_000 }));

      await expect(
        saveProjectProductListMatches('seed-db', 1_000, [
          {
            photoId: 'photo-1',
            product: {
              sku: '61362GY-A',
              vendor: 'Acme',
            } as never,
          },
        ], 'not-the-person'),
      ).rejects.toThrow('Cannot store malformed product details.');

      const withExtraCsvField = makeProject({
        id: 'extra-col',
        documents: [
          {
            ...makeProject().documents[0]!,
            source: { kind: 'snapshot', tileDocumentId: 'tile-extra-col' },
            product: {
              sku: '61362GY-A',
              vendor: 'Acme',
              imageSrc: 'https://example.com/01.jpg',
            } as never,
          },
        ],
      });
      await expect(saveProject(withExtraCsvField)).rejects.toThrow('Cannot store a malformed library project.');

      await putRawProject(withExtraCsvField);
      const loadedExtra = await loadProject('extra-col');
      expect(loadedExtra).not.toBeNull();
      expect(loadedExtra?.documents).toHaveLength(1);
      expect(loadedExtra?.documents[0]).toMatchObject({
        id: 'photo-1',
        title: '01-61362GY-A_f1',
        rating: 4,
        flag: 'pick',
        source: { kind: 'snapshot', tileDocumentId: 'tile-extra-col' },
      });
      expect(loadedExtra?.documents[0]?.product).toBeUndefined();
      expect('product' in (loadedExtra?.documents[0] ?? {})).toBe(false);

      const allLoaded = await loadProjects();
      const fromAll = allLoaded.find((project) => project.id === 'extra-col');
      expect(fromAll?.documents[0]?.id).toBe('photo-1');
      expect(fromAll?.documents[0]?.product).toBeUndefined();

      // Reading ignores invalid product metadata without rewriting or deleting the stored row.
      const rawAfterRead = (await getRawProject('extra-col')) as {
        documents: { product?: Record<string, unknown> }[];
      };
      expect(rawAfterRead.documents[0]?.product).toEqual({
        sku: '61362GY-A',
        vendor: 'Acme',
        imageSrc: 'https://example.com/01.jpg',
      });

      // Tile maintenance still counts the project's snapshot tiles as referenced.
      const integrity = await reconcileTileIntegrity(['tile-1', 'tile-extra-col'], 10_000);
      expect(integrity.referencedTileIds).toEqual(['tile-1', 'tile-extra-col']);
      expect(integrity.orphanTileIds).toEqual([]);

      const invalidCases = [
        { id: 'empty-product', product: {} },
        { id: 'empty-sku', product: { sku: '' } },
        { id: 'control-char', product: { sku: '61362\nGY' } },
        { id: 'long-sku', product: { sku: 'X'.repeat(MAX_PRODUCT_SKU_CHARS + 1) } },
        { id: 'long-handle', product: { handle: 'h'.repeat(MAX_PRODUCT_HANDLE_CHARS + 1) } },
        { id: 'long-title', product: { title: 't'.repeat(MAX_PRODUCT_TITLE_CHARS + 1) } },
        { id: 'zero-pos', product: { sku: '61362GY-A', imagePosition: 0 } },
        { id: 'huge-pos', product: { sku: '61362GY-A', imagePosition: MAX_PRODUCT_IMAGE_POSITION + 1 } },
      ];

      for (const entry of invalidCases) {
        const tileId = `tile-${entry.id}`;
        const candidate = makeProject({
          id: entry.id,
          documents: [
            {
              ...makeProject().documents[0]!,
              source: { kind: 'snapshot', tileDocumentId: tileId },
              product: entry.product as never,
            },
          ],
        });
        await expect(saveProject(candidate)).rejects.toThrow('Cannot store a malformed library project.');
        await putRawProject(candidate);
        const survived = await loadProject(entry.id);
        expect(survived).not.toBeNull();
        expect(survived?.documents[0]?.id).toBe('photo-1');
        expect(survived?.documents[0]?.product).toBeUndefined();
        expect('product' in (survived?.documents[0] ?? {})).toBe(false);
      }

      // Mutating unrelated fields on a project that had bad product metadata succeeds, while writing bad product metadata fails.
      await expect(
        mutateProject('extra-col', (project) => ({
          ...project,
          updatedAt: project.updatedAt + 1,
          documents: project.documents.map((doc) => ({
            ...doc,
            product: { sku: '61362GY-A', vendor: 'Acme' } as never,
          })),
        }), 'not-the-person'),
      ).rejects.toThrow('Cannot store a malformed library project.');

      const mutated = await mutateProject('extra-col', (project) => ({
        ...project,
        updatedAt: project.updatedAt + 1,
        notes: 'Still editable',
      }), 'not-the-person');
      expect(mutated.status).toBe('changed');
    });

    it('loads a row carrying both a malformed product and a malformed productFamily, keeps tiles referenced, and permits unrelated rating mutations', async () => {
      await saveProject(makeProject({ id: 'seed-db', createdAt: 1_000 }));

      const badProduct = { sku: '61362GY-A', vendor: 'Acme' };
      const badFamily = { kind: 'family', id: 'stem:locker', label: 'Lockers', confidence: 0.9 };
      const validProduct = { sku: '62362TN-A', handle: 'metal-locker-tan', title: 'Metal Locker - Tan', imagePosition: 1 };
      const validFamily = { kind: 'family' as const, id: 'stem:locker', label: 'Lockers' };

      const rawRow = makeProject({
        id: 'both-malformed',
        documents: [
          {
            ...makeProject().documents[0]!,
            id: 'photo-both-bad',
            source: { kind: 'snapshot', tileDocumentId: 'tile-both-bad' },
            product: badProduct as never,
            productFamily: badFamily as never,
          },
          {
            ...makeProject().documents[0]!,
            id: 'photo-good-product-bad-family',
            source: { kind: 'snapshot', tileDocumentId: 'tile-good-prod' },
            product: validProduct,
            productFamily: badFamily as never,
          },
          {
            ...makeProject().documents[0]!,
            id: 'photo-bad-product-good-family',
            source: { kind: 'snapshot', tileDocumentId: 'tile-good-fam' },
            product: badProduct as never,
            productFamily: validFamily,
          },
          {
            ...makeProject().documents[0]!,
            id: 'photo-both-valid',
            source: { kind: 'snapshot', tileDocumentId: 'tile-both-valid' },
            product: validProduct,
            productFamily: validFamily,
          },
        ],
      });

      await putRawProject(rawRow);

      const loaded = await loadProject('both-malformed');
      expect(loaded).not.toBeNull();
      expect(loaded!.documents.map((doc) => doc.id)).toEqual([
        'photo-both-bad',
        'photo-good-product-bad-family',
        'photo-bad-product-good-family',
        'photo-both-valid',
      ]);

      const bothBadDoc = loaded!.documents[0]!;
      expect(bothBadDoc.product).toBeUndefined();
      expect(bothBadDoc.productFamily).toBeUndefined();
      expect('product' in bothBadDoc).toBe(false);
      expect('productFamily' in bothBadDoc).toBe(false);

      expect(loaded!.documents[1]!.product).toEqual(validProduct);
      expect('productFamily' in loaded!.documents[1]!).toBe(false);

      expect('product' in loaded!.documents[2]!).toBe(false);
      expect(loaded!.documents[2]!.productFamily).toEqual(validFamily);

      expect(loaded!.documents[3]!.product).toEqual(validProduct);
      expect(loaded!.documents[3]!.productFamily).toEqual(validFamily);

      const fromList = (await loadProjects()).find((candidate) => candidate.id === 'both-malformed');
      expect(fromList).toBeDefined();
      expect('product' in fromList!.documents[0]!).toBe(false);
      expect('productFamily' in fromList!.documents[0]!).toBe(false);

      // Reads do not rewrite the stored row on disk.
      const storedAfterRead = (await getRawProject('both-malformed')) as {
        documents: Array<{ product?: unknown; productFamily?: unknown }>;
      };
      expect(storedAfterRead.documents[0]?.product).toEqual(badProduct);
      expect(storedAfterRead.documents[0]?.productFamily).toEqual(badFamily);

      // Tile integrity keeps every snapshot tile referenced across grace expiry.
      const physicalTiles = ['tile-1', 'tile-both-bad', 'tile-good-prod', 'tile-good-fam', 'tile-both-valid'];
      const t0 = 20_000;
      const pass1 = await reconcileTileIntegrity(physicalTiles, t0);
      expect(pass1.referencedTileIds).toEqual([...physicalTiles].sort());
      expect(pass1.orphanTileIds).toEqual([]);
      const pass2 = await reconcileTileIntegrity(physicalTiles, t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 1_000);
      expect(pass2.orphanTileIds).toEqual([]);
      expect(await claimTileDeletion('worker-both-bad', t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 2_000)).toBeNull();

      // Unrelated rating mutation succeeds and leaves both malformed values absent in memory.
      const rated = await mutateProject('both-malformed', (current) => ({
        ...current,
        updatedAt: current.updatedAt + 1,
        documents: current.documents.map((doc) => (doc.id === 'photo-both-bad' ? { ...doc, rating: 5 } : doc)),
      }), 'not-the-person');
      expect(rated.status).toBe('changed');
      if (rated.status === 'changed') {
        const ratedDoc = rated.project.documents[0]!;
        expect(ratedDoc.rating).toBe(5);
        expect(ratedDoc.product).toBeUndefined();
        expect(ratedDoc.productFamily).toBeUndefined();
        expect('product' in ratedDoc).toBe(false);
        expect('productFamily' in ratedDoc).toBe(false);
      }

      const reloaded = await loadProject('both-malformed');
      expect(reloaded!.documents[0]!.rating).toBe(5);
      expect('product' in reloaded!.documents[0]!).toBe(false);
      expect('productFamily' in reloaded!.documents[0]!).toBe(false);
    });

    it('loads a row carrying malformed product, productFamily, and replacedSource together, keeps tiles referenced, enforces all three write guards, and permits unrelated rating mutations', async () => {
      await saveProject(makeProject({ id: 'seed-db', createdAt: 1_000 }));

      const badProduct = { sku: '61362GY-A', vendor: 'Acme' };
      const badFamily = { kind: 'family', id: 'stem:locker', label: 'Lockers', confidence: 0.9 };
      const badReplaced = { tileDocumentId: 'tile-three-bad', archivedVersionId: 'missing-ver', priorVersionIds: ['other-ver'] };
      const validProduct = { sku: '62362TN-A', handle: 'metal-locker-tan', title: 'Metal Locker - Tan', imagePosition: 1 };
      const validFamily = { kind: 'family' as const, id: 'stem:locker', label: 'Lockers' };
      const validReplaced = { tileDocumentId: 'tile-all-valid', archivedVersionId: 'ver-1', priorVersionIds: ['ver-1'] };

      await expect(
        saveProject(makeProject({
          id: 'reject-bad-replaced',
          documents: [{
            ...makeProject().documents[0]!,
            source: { kind: 'snapshot', tileDocumentId: 'tile-reject-replaced' },
            replacedSource: badReplaced as never,
          }],
        })),
      ).rejects.toThrow('Cannot store a malformed library project.');

      const rawRow = makeProject({
        id: 'three-malformed',
        documents: [
          {
            ...makeProject().documents[0]!,
            id: 'photo-three-bad',
            source: { kind: 'snapshot', tileDocumentId: 'tile-three-bad' },
            versions: [{ id: 'ver-0', tileDocumentId: 'tile-three-ver-0', savedAt: 900, estimatedBytes: 100, revisionAtSave: 1 }],
            product: badProduct as never,
            productFamily: badFamily as never,
            replacedSource: badReplaced as never,
          },
          {
            ...makeProject().documents[0]!,
            id: 'photo-two-valid-bad-replaced',
            source: { kind: 'snapshot', tileDocumentId: 'tile-two-valid' },
            product: validProduct,
            productFamily: validFamily,
            replacedSource: badReplaced as never,
          },
          {
            ...makeProject().documents[0]!,
            id: 'photo-all-valid',
            source: { kind: 'snapshot', tileDocumentId: 'tile-all-valid' },
            versions: [{ id: 'ver-1', tileDocumentId: 'tile-all-ver-1', savedAt: 950, estimatedBytes: 100, revisionAtSave: 1 }],
            product: validProduct,
            productFamily: validFamily,
            replacedSource: validReplaced,
          },
        ],
      });

      await putRawProject(rawRow);

      const loaded = await loadProject('three-malformed');
      expect(loaded).not.toBeNull();
      expect(loaded!.documents.map((doc) => doc.id)).toEqual([
        'photo-three-bad',
        'photo-two-valid-bad-replaced',
        'photo-all-valid',
      ]);

      const threeBadDoc = loaded!.documents[0]!;
      expect(threeBadDoc.product).toBeUndefined();
      expect(threeBadDoc.productFamily).toBeUndefined();
      expect(threeBadDoc.replacedSource).toBeUndefined();
      expect('product' in threeBadDoc).toBe(false);
      expect('productFamily' in threeBadDoc).toBe(false);
      expect('replacedSource' in threeBadDoc).toBe(false);

      expect(loaded!.documents[1]!.product).toEqual(validProduct);
      expect(loaded!.documents[1]!.productFamily).toEqual(validFamily);
      expect('replacedSource' in loaded!.documents[1]!).toBe(false);

      expect(loaded!.documents[2]!.product).toEqual(validProduct);
      expect(loaded!.documents[2]!.productFamily).toEqual(validFamily);
      expect(loaded!.documents[2]!.replacedSource).toEqual(validReplaced);

      const fromList = (await loadProjects()).find((candidate) => candidate.id === 'three-malformed');
      expect(fromList).toBeDefined();
      expect('product' in fromList!.documents[0]!).toBe(false);
      expect('productFamily' in fromList!.documents[0]!).toBe(false);
      expect('replacedSource' in fromList!.documents[0]!).toBe(false);

      // Reads never rewrite the stored row on disk.
      const storedAfterRead = (await getRawProject('three-malformed')) as {
        documents: Array<{ product?: unknown; productFamily?: unknown; replacedSource?: unknown }>;
      };
      expect(storedAfterRead.documents[0]?.product).toEqual(badProduct);
      expect(storedAfterRead.documents[0]?.productFamily).toEqual(badFamily);
      expect(storedAfterRead.documents[0]?.replacedSource).toEqual(badReplaced);

      // Tile integrity keeps every head and version tile referenced through reconciliation and grace expiry.
      const physicalTiles = [
        'tile-1',
        'tile-three-bad',
        'tile-three-ver-0',
        'tile-two-valid',
        'tile-all-valid',
        'tile-all-ver-1',
      ];
      const t0 = 30_000;
      const pass1 = await reconcileTileIntegrity(physicalTiles, t0);
      expect(pass1.referencedTileIds).toEqual([...physicalTiles].sort());
      expect(pass1.orphanTileIds).toEqual([]);
      const pass2 = await reconcileTileIntegrity(physicalTiles, t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 1_000);
      expect(pass2.orphanTileIds).toEqual([]);
      expect(await claimTileDeletion('worker-three-bad', t0 + TILE_REPAIR_ORPHAN_GRACE_MS + 2_000)).toBeNull();

      // Unrelated rating mutation succeeds and leaves all three malformed values absent in memory.
      const rated = await mutateProject('three-malformed', (current) => ({
        ...current,
        updatedAt: current.updatedAt + 1,
        documents: current.documents.map((doc) => (doc.id === 'photo-three-bad' ? { ...doc, rating: 5 } : doc)),
      }), 'not-the-person');
      expect(rated.status).toBe('changed');
      if (rated.status === 'changed') {
        const ratedDoc = rated.project.documents[0]!;
        expect(ratedDoc.rating).toBe(5);
        expect(ratedDoc.product).toBeUndefined();
        expect(ratedDoc.productFamily).toBeUndefined();
        expect(ratedDoc.replacedSource).toBeUndefined();
        expect('product' in ratedDoc).toBe(false);
        expect('productFamily' in ratedDoc).toBe(false);
        expect('replacedSource' in ratedDoc).toBe(false);
      }

      const reloaded = await loadProject('three-malformed');
      expect(reloaded!.documents[0]!.rating).toBe(5);
      expect('product' in reloaded!.documents[0]!).toBe(false);
      expect('productFamily' in reloaded!.documents[0]!).toBe(false);
      expect('replacedSource' in reloaded!.documents[0]!).toBe(false);
    });

    it('keeps product data out of Cloud sync and portable archives, and carries it only in a Back Up Project file', async () => {
      const start = SYNC_ENGINE_SOURCE.indexOf('function toSyncableProject(');
      const end = SYNC_ENGINE_SOURCE.indexOf('\n}\n', start);
      expect(SYNC_ENGINE_SOURCE.slice(start, end)).not.toMatch(/\bproduct\b/u);

      const project = makeProject({
        brief: { objective: 'BRIEF-LOCAL', keep: [], avoid: [], successChecks: [], updatedAt: 1 },
        decisions: [{ id: 'decision-1', at: 1, verdict: 'kept', note: 'DECISION-LOCAL' }],
        productSheet: { version: 1, products: [{ id: 'p1', name: 'SHEET-LOCAL' }], shots: [{ id: 's1', label: 'SHOT-LOCAL' }] },
        documents: [
          {
            ...makeProject().documents[0]!,
            title: 'IMG_0001',
            source: { kind: 'handle', handle: { kind: 'file', name: 'IMG_0001.jpg' } as FileSystemFileHandle },
            product: {
              sku: 'SKU-LOCAL-999',
              handle: 'standard-metal-locker',
              title: 'Standard Metal Locker',
              imagePosition: 1,
            },
            productFamily: { kind: 'family', id: 'manual:doc', label: 'FAMILY-LOCAL' },
            shot: 'shot-local',
          },
        ],
      });
      const privateTexts = ['SKU-LOCAL-999', 'standard-metal-locker', 'Standard Metal Locker', 'FAMILY-LOCAL', 'shot-local',
        'SHEET-LOCAL', 'SHOT-LOCAL', 'BRIEF-LOCAL', 'DECISION-LOCAL'];
      const deps = {
        loadSnapshot: async () => null,
        resolveHandleFile: async () => new File([new Uint8Array([1, 2, 3])], 'IMG_0001.jpg', { type: 'image/jpeg' }),
      };

      const synced = JSON.stringify(toSyncableProject(project));
      for (const text of privateTexts) expect(synced).not.toContain(text);

      const portable = await buildProjectArchiveWithManifest(project, deps);
      const shared = JSON.stringify(portable.manifest);
      for (const text of privateTexts) expect(shared).not.toContain(text);
      expect(portable.manifest.documents[0]).not.toHaveProperty('product');

      const backup = JSON.stringify((await buildProjectArchiveWithManifest(project, deps, { fullBackup: {} })).manifest);
      for (const text of privateTexts) expect(backup).toContain(text);
    });

    it('validates optional sourceByteHash on write and tolerates malformed values on load without dropping photos', async () => {
      const validHash = 'a1'.repeat(32);
      const project = makeProject({
        id: 'proj-hash',
        documents: [
          {
            ...makeProject().documents[0]!,
            id: 'doc-valid',
            sourceByteHash: validHash,
            versions: [
              {
                id: 'ver-1',
                tileDocumentId: 'tile-v1',
                savedAt: 1,
                estimatedBytes: 100,
                revisionAtSave: 1,
                sourceByteHash: 'b2'.repeat(32),
              },
            ],
          },
        ],
      });
      await saveProject(project);
      const loadedValid = await loadProject('proj-hash');
      expect(loadedValid?.documents[0]?.sourceByteHash).toBe(validHash);
      expect(loadedValid?.documents[0]?.versions?.[0]?.sourceByteHash).toBe('b2'.repeat(32));

      await expect(saveProject({
        ...project,
        documents: [{ ...project.documents[0]!, sourceByteHash: 'not-a-sha256' }],
      })).rejects.toThrow();
      await expect(saveProject({
        ...project,
        documents: [{
          ...project.documents[0]!,
          versions: [{ ...project.documents[0]!.versions![0]!, sourceByteHash: 'BAD' }],
        }],
      })).rejects.toThrow();

      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('gimpshop-library');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('projects', 'readwrite');
          const store = tx.objectStore('projects');
          const getReq = store.get('proj-hash');
          getReq.onsuccess = () => {
            const raw = getReq.result as { documents: Array<Record<string, unknown>> };
            raw.documents[0]!.sourceByteHash = 'corrupt-hash';
            (raw.documents[0]!.versions as Array<Record<string, unknown>>)[0]!.sourceByteHash = 12345;
            store.put(raw);
          };
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); reject(tx.error); };
        };
      });

      const sanitized = await loadProject('proj-hash');
      expect(sanitized?.documents).toHaveLength(1);
      expect(sanitized?.documents[0]?.sourceByteHash).toBeUndefined();
      expect(sanitized?.documents[0]?.versions?.[0]?.sourceByteHash).toBeUndefined();
    });

    it('validates optional importedSnapshot provenance on write, tolerates malformed values on read without rewriting storage, and excludes it from Cloud sync and archives', async () => {
      const start = SYNC_ENGINE_SOURCE.indexOf('function toSyncableProject(');
      const end = SYNC_ENGINE_SOURCE.indexOf('\n}\n', start);
      expect(SYNC_ENGINE_SOURCE.slice(start, end)).not.toMatch(/\bimportedSnapshot\b/u);

      const validProvenance = {
        tileDocumentId: 'tile-1',
        revision: 1,
        sourceByteHash: 'a1'.repeat(32),
        byteLength: 4096,
        compositeHash: 'c3'.repeat(32),
      };
      const project = makeProject({
        id: 'proj-imported-snap',
        documents: [
          {
            ...makeProject().documents[0]!,
            id: 'doc-provenance',
            sourceByteHash: 'a1'.repeat(32),
            importedSnapshot: { ...validProvenance, sourceFilename: 'Locker, blue.jpg' },
          },
        ],
      });
      await saveProject(project);
      const loaded = await loadProject('proj-imported-snap');
      expect(loaded?.documents[0]?.importedSnapshot).toEqual({ ...validProvenance, sourceFilename: 'Locker, blue.jpg' });

      const built = await buildProjectArchiveWithManifest(
        {
          ...project,
          documents: [
            {
              ...project.documents[0]!,
              title: 'IMG_0001',
              source: { kind: 'handle', handle: { kind: 'file', name: 'IMG_0001.jpg' } as FileSystemFileHandle },
            },
          ],
        },
        {
          loadSnapshot: async () => null,
          resolveHandleFile: async () => new File([new Uint8Array([1, 2, 3])], 'IMG_0001.jpg', { type: 'image/jpeg' }),
        },
      );
      expect(built.manifest.documents).toHaveLength(1);
      expect(JSON.stringify(built.manifest)).not.toContain('importedSnapshot');
      expect(JSON.stringify(built.manifest)).not.toContain('Locker, blue.jpg');
      expect(built.manifest.documents[0]).not.toHaveProperty('importedSnapshot');

      const earlierBranchProvenance = {
        tileDocumentId: 'tile-1',
        revision: 1,
        byteLength: 4096,
        compositeHash: 'c3'.repeat(32),
      };
      const badValues = [
        earlierBranchProvenance,
        { ...validProvenance, extra: true },
        { ...validProvenance, tileDocumentId: '' },
        { ...validProvenance, revision: -1 },
        { ...validProvenance, sourceByteHash: 'not-a-hash' },
        { ...validProvenance, sourceByteHash: 'A1'.repeat(32) },
        { ...validProvenance, byteLength: -5 },
        { ...validProvenance, compositeHash: 'not-a-hash' },
        { ...validProvenance, sourceFilename: '' },
        'corrupt',
      ];
      for (const bad of badValues) {
        await expect(saveProject({
          ...project,
          documents: [{ ...project.documents[0]!, importedSnapshot: bad as never }],
        })).rejects.toThrow('Cannot store a malformed library project.');
      }

      const corruptRow = makeProject({
        id: 'proj-bad-provenance',
        documents: [
          {
            ...makeProject().documents[0]!,
            id: 'doc-corrupt-prov',
            source: { kind: 'snapshot', tileDocumentId: 'tile-bad-prov' },
            importedSnapshot: { ...validProvenance, extra: 'nope' } as never,
          },
          {
            ...makeProject().documents[0]!,
            id: 'doc-earlier-prov',
            source: { kind: 'snapshot', tileDocumentId: 'tile-earlier-prov' },
            importedSnapshot: earlierBranchProvenance as never,
          },
        ],
      });
      await putRawProject(corruptRow);

      const sanitized = await loadProject('proj-bad-provenance');
      expect(sanitized?.documents).toHaveLength(2);
      expect(sanitized?.documents[0]?.id).toBe('doc-corrupt-prov');
      expect(sanitized?.documents[0]?.importedSnapshot).toBeUndefined();
      expect('importedSnapshot' in (sanitized?.documents[0] ?? {})).toBe(false);
      expect(sanitized?.documents[1]?.id).toBe('doc-earlier-prov');
      expect(sanitized?.documents[1]?.importedSnapshot).toBeUndefined();
      expect('importedSnapshot' in (sanitized?.documents[1] ?? {})).toBe(false);

      // Reads never rewrite storage on disk.
      const rawAfterRead = (await getRawProject('proj-bad-provenance')) as {
        documents: Array<{ importedSnapshot?: unknown }>;
      };
      expect(rawAfterRead.documents[0]?.importedSnapshot).toEqual({ ...validProvenance, extra: 'nope' });
      expect(rawAfterRead.documents[1]?.importedSnapshot).toEqual(earlierBranchProvenance);

      // Tile integrity keeps the snapshots referenced.
      const integrity = await reconcileTileIntegrity(['tile-1', 'tile-bad-prov', 'tile-earlier-prov'], 10_000);
      expect(integrity.referencedTileIds).toEqual(['tile-1', 'tile-bad-prov', 'tile-earlier-prov']);
      expect(integrity.orphanTileIds).toEqual([]);
    });

    it('re-reads the persisted project before skipping a duplicate drop so a photo removed mid-drop while another project shares its snapshot is imported', async () => {
      const rgba = new Uint8Array(4 * 4 * 4);
      for (let index = 0; index < rgba.length; index += 4) {
        rgba[index] = 180;
        rgba[index + 1] = 60;
        rgba[index + 2] = 40;
        rgba[index + 3] = 255;
      }
      const pngBlob = await encodePixelsToBlob({ width: 4, height: 4, data: rgba }, { format: 'png' });
      const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
      const openModule = await import('@/lib/image/open');
      const { decodePngPixels } = await import('@/lib/image/pngDecoder');
      const openSpy = vi.spyOn(openModule, 'openImageFile').mockImplementation(async (file) => {
        const decoded = await decodePngPixels(new Uint8Array(await file.arrayBuffer()));
        return {
          width: decoded.width,
          height: decoded.height,
          originalWidth: decoded.width,
          originalHeight: decoded.height,
          pixels: decoded,
        } as never;
      });
      try {
        await saveProject(makeProject({ id: 'proj-a', name: 'Project A', documents: [] }));

        const dbDeps = {
          addDocumentToProject: async (projectId: string, ref: LibraryProject['documents'][number]) => {
            const result = await appendProjectDocument(projectId, ref, Date.now(), 'not-the-person');
            if (result.status !== 'changed') throw new Error('Expected project A to accept document');
          },
          addDocumentsToProject: async (projectId: string, refs: readonly LibraryProject['documents'][number][]) => {
            const result = await appendProjectDocuments(projectId, refs, Date.now(), 'not-the-person');
            if (result.status !== 'changed') throw new Error('Expected project A to accept documents');
          },
        };

        const initialSummary = await ingestFilesToProject(
          [{ file: new File([pngBytes], 'shared-race.png', { type: 'image/png' }) }],
          'proj-a',
          dbDeps,
        );
        expect(initialSummary.skipped).toEqual([]);
        expect(initialSummary.added).toBe(1);

        const projectA = await loadProject('proj-a');
        expect(projectA?.documents).toHaveLength(1);
        const originalDocId = projectA!.documents[0]!.id;

        // Duplicate project A into project B so B shares the stored snapshot tile.
        const duplicated = await duplicateProjectWithTileIntegrity('proj-a', (source) => ({
          ...source,
          id: 'proj-b',
          name: 'Project B',
        }));
        expect(duplicated?.documents).toHaveLength(1);

        // Pause the incoming file's first byte read so a peer tab can remove A's photo mid-drop.
        let markReadStarted!: () => void;
        const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve; });
        let resumeRead!: () => void;
        const readPaused = new Promise<void>((resolve) => { resumeRead = resolve; });

        const pausedFile = new File([pngBytes], 'shared-race.png', { type: 'image/png' });
        const originalArrayBuffer = pausedFile.arrayBuffer.bind(pausedFile);
        let pausedOnce = false;
        pausedFile.arrayBuffer = async () => {
          if (!pausedOnce) {
            pausedOnce = true;
            markReadStarted();
            await readPaused;
          }
          return originalArrayBuffer();
        };

        const dropPromise = ingestFilesToProject(
          [{ file: pausedFile }],
          'proj-a',
          dbDeps,
          { existingDocuments: projectA!.documents },
        );

        await readStarted;
        // Remove A's only photo in IndexedDB (as a peer tab would) while B keeps the snapshot alive.
        const removed = await removeProjectDocument('proj-a', originalDocId, Date.now());
        expect(removed.status).toBe('changed');
        expect((await loadProject('proj-a'))?.documents).toHaveLength(0);

        resumeRead();
        const dropSummary = await dropPromise;

        expect(dropSummary.added).toBe(1);
        expect(dropSummary.alreadyInProject).toBeUndefined();
        expect(dropSummary.skipped).toEqual([]);
        const projectAAfterImport = await loadProject('proj-a');
        expect(projectAAfterImport?.documents).toHaveLength(1);

        // Re-dropping while that untouched photo remains in project A confirms and skips.
        const repeatSummary = await ingestFilesToProject(
          [{ file: new File([pngBytes], 'shared-race.png', { type: 'image/png' }) }],
          'proj-a',
          dbDeps,
          { existingDocuments: projectAAfterImport!.documents },
        );
        expect(repeatSummary.added).toBe(0);
        expect(repeatSummary.alreadyInProject).toBe(1);
        expect((await loadProject('proj-a'))?.documents).toHaveLength(1);
      } finally {
        openSpy.mockRestore();
      }
    });

    it('imports PNG B when PNG A has a stale top-level sourceByteHash matching B in persisted storage', async () => {
      const makeSolidRgba = (r: number, g: number, b: number) => {
        const rgba = new Uint8Array(4 * 4 * 4);
        for (let index = 0; index < rgba.length; index += 4) {
          rgba[index] = r;
          rgba[index + 1] = g;
          rgba[index + 2] = b;
          rgba[index + 3] = 255;
        }
        return rgba;
      };
      const pngBlobA = await encodePixelsToBlob({ width: 4, height: 4, data: makeSolidRgba(10, 20, 30) }, { format: 'png' });
      const pngBlobB = await encodePixelsToBlob({ width: 4, height: 4, data: makeSolidRgba(30, 20, 10) }, { format: 'png' });
      const bytesA = new Uint8Array(await pngBlobA.arrayBuffer());
      const bytesB = new Uint8Array(await pngBlobB.arrayBuffer());
      expect(bytesA.byteLength).toBe(bytesB.byteLength);

      const openModule = await import('@/lib/image/open');
      const { decodePngPixels } = await import('@/lib/image/pngDecoder');
      const { sha256Bytes } = await import('@/lib/automation/core/digest');
      const hashB = await sha256Bytes(bytesB);

      const openSpy = vi.spyOn(openModule, 'openImageFile').mockImplementation(async (file) => {
        const decoded = await decodePngPixels(new Uint8Array(await file.arrayBuffer()));
        return {
          width: decoded.width,
          height: decoded.height,
          originalWidth: decoded.width,
          originalHeight: decoded.height,
          pixels: decoded,
        } as never;
      });
      try {
        await saveProject(makeProject({ id: 'proj-stale-hash', name: 'Stale Hash', documents: [] }));
        const dbDeps = {
          addDocumentToProject: async (projectId: string, ref: LibraryProject['documents'][number]) => {
            const result = await appendProjectDocument(projectId, ref, Date.now(), 'not-the-person');
            if (result.status !== 'changed') throw new Error('Expected project to accept document');
          },
          addDocumentsToProject: async (projectId: string, refs: readonly LibraryProject['documents'][number][]) => {
            const result = await appendProjectDocuments(projectId, refs, Date.now(), 'not-the-person');
            if (result.status !== 'changed') throw new Error('Expected project to accept documents');
          },
        };

        // Import PNG A.
        const first = await ingestFilesToProject(
          [{ file: new File([bytesA], 'product.png', { type: 'image/png' }) }],
          'proj-stale-hash',
          dbDeps,
        );
        expect(first.added).toBe(1);

        // Simulate stale metadata by mutating ONLY top-level sourceByteHash to PNG B's SHA-256.
        const mutated = await mutateProject('proj-stale-hash', (project) => ({
          ...project,
          updatedAt: project.updatedAt + 1,
          documents: project.documents.map((doc) => ({ ...doc, sourceByteHash: hashB })),
        }), 'not-the-person');
        expect(mutated.status).toBe('changed');

        const withStaleHash = await loadProject('proj-stale-hash');
        expect(withStaleHash?.documents[0]?.sourceByteHash).toBe(hashB);

        // Dropping PNG B (same name, byte length, dimensions; different pixels) MUST import.
        const second = await ingestFilesToProject(
          [{ file: new File([bytesB], 'product.png', { type: 'image/png' }) }],
          'proj-stale-hash',
          dbDeps,
          { existingDocuments: withStaleHash!.documents },
        );
        expect(second.added).toBe(1);
        expect(second.alreadyInProject).toBeUndefined();
        expect((await loadProject('proj-stale-hash'))?.documents).toHaveLength(2);
      } finally {
        openSpy.mockRestore();
      }
    });
  });
});

describe('libraryDb.restore', () => {
  function projectFixture(): LibraryProject {
    return {
      id: 'project', name: 'Series', createdAt: 100, updatedAt: 300,
      documents: [{
        id: 'photo', title: 'Rollout', width: 12, height: 8, layerCount: 2,
        thumbnail: null, addedAt: 100, revisionAtAdd: 9, storageBytes: 900,
        source: { kind: 'snapshot', tileDocumentId: 'library/rollout', fidelity: 'editable' },
        versions: [{
          id: 'before', tileDocumentId: 'library/before', savedAt: 200,
          estimatedBytes: 500, revisionAtSave: 5, fidelity: 'editable',
          title: 'Before', width: 10, height: 6, layerCount: 1,
        }, {
          id: 'other', tileDocumentId: 'library/other', savedAt: 150,
          estimatedBytes: 200, revisionAtSave: 2, fidelity: 'flattened',
        }],
      }],
    };
  }

  function expectationFixture(): RestoreProjectDocumentVersionExpectationV1 {
    return {
      expectedProjectUpdatedAt: 300,
      expectedHeadTileDocumentId: 'library/rollout',
      expectedHeadRevisionAtAdd: 9,
      expectedVersionTileDocumentId: 'library/before',
      expectedVersionRevisionAtSave: 5,
      expectedVersionSavedAt: 200,
    };
  }

  function restore(expected = expectationFixture(), versionId = 'before', archivedHeadId = 'put-back-rollout') {
    return restoreProjectDocumentVersion('project', 'photo', versionId, archivedHeadId, 400, expected);
  }

  describe('reviewed Library version restore transaction', () => {
    beforeEach(async () => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      const projectDocuments = await import('./projectDocuments');
      vi.spyOn(projectDocuments, 'loadProjectDocumentFittedComposite').mockResolvedValue({
        pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
        sourceWidth: 1,
        sourceHeight: 1,
      });
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('swaps the exact reviewed version and preserves outgoing bytes and metadata without eviction', async () => {
      const before = projectFixture();
      await saveProject(before);
      const result = await restore();
      expect(result.status).toBe('changed');
      const stored = await loadProjectStrict('project');
      expect(result).toEqual({ status: 'changed', project: stored });
      expect(stored?.documents[0]).toMatchObject({
        title: 'Rollout', width: 10, height: 6, layerCount: 1,
        source: { kind: 'snapshot', tileDocumentId: 'library/before', fidelity: 'editable' },
        storageBytes: 500, revisionAtAdd: 5,
        versions: [{
          id: 'put-back-rollout', tileDocumentId: 'library/rollout', savedAt: 400,
          estimatedBytes: 900, revisionAtSave: 9, fidelity: 'editable',
          title: 'Rollout', width: 12, height: 8, layerCount: 2,
        }, before.documents[0]!.versions![1]],
      });
      expect(stored?.updatedAt).toBe(400);
      expect(collectProjectTileIds(stored!)).toEqual(collectProjectTileIds(before));
      expect(await loadTileMaintenanceRecords()).toEqual([]);
    });

    it('restores against the reviewed photo even when the project timestamp moved', async () => {
      await saveProject({ ...projectFixture(), updatedAt: 350, notes: 'Edited in another tab' });
      const result = await restore({ ...expectationFixture(), expectedProjectUpdatedAt: undefined });
      expect(result).toMatchObject({ status: 'changed', project: { notes: 'Edited in another tab' } });
    });

    it.each([false, true])('refuses a second save from the same old head (confirmed path: %s)', async confirmed => {
      const before = projectFixture();
      await saveProject(before);
      const expectedHead = { tileDocumentId: 'library/rollout', revisionAtAdd: 9 };
      const first = await pushProjectDocumentVersionIfCapacityV1('project', 'photo',
        { tileDocumentId: 'library/winner', estimatedBytes: 10, revision: 9 }, 'first', 400,
        { mode: 'archive-head', expectedHead });
      expect(first.status).toBe('changed');
      const next = { tileDocumentId: 'library/loser', estimatedBytes: 10, revision: 9 };
      const second = confirmed
        ? await pushProjectDocumentVersion('project', 'photo', next, 'second', 401, { expectedHead })
        : await pushProjectDocumentVersionIfCapacityV1('project', 'photo', next, 'second', 401, { mode: 'archive-head', expectedHead });
      expect(second.status).toBe(confirmed ? 'no-op' : 'refused');
      expect(await loadProjectStrict('project')).toEqual(first.status === 'changed' ? first.project : null);
    });

    it.each([
      ['expectedProjectUpdatedAt', 299, 'project-chain-moved'],
      ['expectedHeadTileDocumentId', 'library/old-head', 'head-moved'],
      ['expectedHeadRevisionAtAdd', 8, 'head-moved'],
      ['expectedHeadRevisionAtAdd', undefined, 'head-moved'],
      ['expectedVersionTileDocumentId', 'library/other-version', 'version-moved'],
      ['expectedVersionRevisionAtSave', 4, 'version-moved'],
      ['expectedVersionSavedAt', 199, 'version-moved'],
    ] as const)('refuses mismatched %s without altering the row or maintenance journal', async (key, value, reason) => {
      const before = projectFixture();
      await saveProject(before);
      const expected = { ...expectationFixture(), [key]: value };
      expect(await restore(expected)).toEqual({ status: 'conflict', reason });
      expect(await loadProjectStrict('project')).toEqual(before);
      expect(await loadTileMaintenanceRecords()).toEqual([]);
    });

    it('refuses a removed ref, non-snapshot source, or missing saved version explicitly', async () => {
      const before = projectFixture();
      await saveProject(before);
      expect(await restore(expectationFixture(), 'missing')).toEqual({ status: 'conflict', reason: 'version-missing' });
      expect(await restoreProjectDocumentVersion('project', 'missing', 'before', 'out', 400, expectationFixture()))
        .toEqual({ status: 'conflict', reason: 'ref-missing' });
      const placeholder = projectFixture();
      placeholder.documents[0]!.source = { kind: 'placeholder', reason: 'remote-pending' };
      await saveProject(placeholder);
      expect(await restore()).toEqual({ status: 'conflict', reason: 'ref-not-snapshot' });
      expect(await loadProjectStrict('project')).toEqual(placeholder);
    });

    it.each(['before', 'other', ''])('refuses ambiguous outgoing archive identity %j', async (archiveId) => {
      const before = projectFixture();
      await saveProject(before);
      expect(await restore(expectationFixture(), 'before', archiveId))
        .toEqual({ status: 'conflict', reason: 'archive-id-conflict' });
      expect(await loadProjectStrict('project')).toEqual(before);
    });

    it('retains the legacy revision absence as an exact expectation', async () => {
      const before = projectFixture();
      delete before.documents[0]!.revisionAtAdd;
      await saveProject(before);
      expect(await restore()).toEqual({ status: 'conflict', reason: 'head-moved' });
      expect((await restore({ ...expectationFixture(), expectedHeadRevisionAtAdd: undefined })).status).toBe('changed');
    });

    it('permits only one racing swap even without the process-local serialization lock', async () => {
      await saveProject(projectFixture());
      // Model independent tabs: each callback proceeds immediately. Only the
      // real IndexedDB readwrite transaction may serialize the two preimages.
      vi.stubGlobal('navigator', {
        locks: { request: <T>(_name: string, work: () => Promise<T>) => work() },
      });
      const results = await Promise.all([
        restore(expectationFixture(), 'before', 'out-one'),
        restore(expectationFixture(), 'before', 'out-two'),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual(['changed', 'conflict']);
      expect(results.find((result) => result.status === 'conflict'))
        .toEqual({ status: 'conflict', reason: 'project-chain-moved' });
      const stored = await loadProjectStrict('project');
      expect(stored?.documents[0]?.versions).toHaveLength(2);
      expect(stored?.documents[0]?.versions?.filter((version) => version.tileDocumentId === 'library/rollout')).toHaveLength(1);
    });

    it('reads a later edit from a separate connection inside the write transaction', async () => {
      await saveProject(projectFixture());
      const expected = expectationFixture();
      const later = projectFixture();
      later.updatedAt = 301;
      later.documents[0]!.source = { kind: 'snapshot', tileDocumentId: 'library/manual' };
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('gimpshop-library');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('projects', 'readwrite');
          tx.objectStore('projects').put(later);
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onabort = () => { db.close(); reject(tx.error); };
        };
      });
      expect(await restore(expected)).toEqual({ status: 'conflict', reason: 'project-chain-moved' });
      expect(await loadProjectStrict('project')).toEqual(later);
    });

    it('snapshots the expectations before awaiting a pending lock', async () => {
      await saveProject(projectFixture());
      const expected = { ...expectationFixture(), expectedHeadTileDocumentId: 'library/wrong' };
      const pending = restore(expected);
      expected.expectedHeadTileDocumentId = 'library/rollout';
      expect(await pending).toEqual({ status: 'conflict', reason: 'head-moved' });
      expect(await loadProjectStrict('project')).toEqual(projectFixture());
    });

    it('checks the live editor exclusion inside the transaction after an awaited lock', async () => {
      await saveProject(projectFixture());
      let editing = false;
      const pending = restoreProjectDocumentVersion('project', 'photo', 'before', 'out', 400, expectationFixture(), () => !editing);
      editing = true;
      expect(await pending).toEqual({ status: 'conflict', reason: 'open-in-editor' });
      expect(await loadProjectStrict('project')).toEqual(projectFixture());
    });

    it('rejects transaction aborts and rolls back the swap, never reporting a conflict or success', async () => {
      const before = projectFixture();
      await saveProject(before);
      const originalPut = IDBObjectStore.prototype.put;
      const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
        const request = originalPut.call(this, value, key);
        this.transaction.abort();
        return request;
      });
      await expect(restore()).rejects.toThrow();
      put.mockRestore();
      expect(await loadProjectStrict('project')).toEqual(before);
      expect(await loadTileMaintenanceRecords()).toEqual([]);
      expect((await restore()).status).toBe('changed');
    });

    it('keeps missing-project and legacy five-argument behavior', async () => {
      expect(await restore()).toEqual({ status: 'missing' });
      await saveProject(projectFixture());
      expect((await restoreProjectDocumentVersion('project', 'photo', 'absent', 'out', 400)).status).toBe('no-op');
      expect((await restoreProjectDocumentVersion('project', 'photo', 'before', 'out', 400)).status).toBe('changed');
    });
  });

  describe('stored version picture check, centralized thumbnail, and local-only headPinned', () => {
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('refuses restore without writing when the version’s stored picture is missing from the tile store', async () => {
      const before = projectFixture();
      await saveProject(before);
      expect(await restore()).toEqual({ status: 'conflict', reason: 'version-picture-missing' });
      expect(await restoreProjectDocumentVersion('project', 'photo', 'before', 'out', 400))
        .toEqual({ status: 'conflict', reason: 'version-picture-missing' });
      expect(await loadProjectStrict('project')).toEqual(before);
      expect(await loadTileMaintenanceRecords()).toEqual([]);
    });

    it('reads the real stored picture and renders its thumbnail inside restoreProjectDocumentVersion for every caller', async () => {
      const [projectDocuments, thumbnailSizing] = await Promise.all([
        import('./projectDocuments'),
        import('./thumbnailSizing'),
      ]);
      const tileId = 'library-doc-real-before';
      const doc = createBlankDocument(2, 2, 'Before');
      const pixels = { width: 2, height: 2, data: new Uint8Array(16).fill(200) };
      await projectDocuments.saveProjectDocumentSnapshotAtIdV1(
        { document: doc, composite: pixels, readLayerPixels: () => pixels, fidelity: 'editable' },
        tileId,
      );
      const renderedThumb = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
      vi.stubGlobal('document', {});
      const renderThumb = vi.spyOn(thumbnailSizing, 'pixelsToLibraryThumbnail').mockReturnValue(renderedThumb);
      const project = projectFixture();
      project.documents[0]!.versions![0]!.tileDocumentId = tileId;
      await saveProject(project);

      const result = await restoreProjectDocumentVersion('project', 'photo', 'before', 'put-back-rollout', 400, {
        ...expectationFixture(),
        expectedVersionTileDocumentId: tileId,
      });
      expect(result.status).toBe('changed');
      expect(renderThumb).toHaveBeenCalledTimes(1);
      const stored = await withLibraryThumbnailDataUrls((await loadProjectStrict('project'))!);
      expect(stored.documents[0]!.thumbnail).toBe(renderedThumb);
      expect(stored.documents[0]!.source).toMatchObject({ tileDocumentId: tileId });
    });

    it('persists local-only headPinned, strips corrupt values on load, and never includes it in Cloud sync', async () => {
      const project = projectFixture();
      project.documents[0]!.headPinned = true;
      await saveProject(project);
      expect((await loadProjectStrict('project'))?.documents[0]?.headPinned).toBe(true);
      expect(JSON.stringify(toSyncableProject(project))).not.toContain('headPinned');
      const corrupt = projectFixture();
      (corrupt.documents[0] as unknown as Record<string, unknown>).headPinned = 'yes';
      await expect(saveProject(corrupt)).rejects.toThrow('Cannot store a malformed library project.');
    });
  });
});

describe('libraryDb.thumbnails', () => {
  /**
   * A thumbnail-sized data URL with the byte length of a real 192px PNG preview
   * (about 38 KB), with varied bytes so no two photos share a thumbnail.
   */
  function realisticThumbnail(seed: number, bytes = 28 * 1024): string {
    const data = new Uint8Array(bytes);
    let state = seed * 2_654_435_761 + 1;
    for (let index = 0; index < bytes; index += 1) {
      state = (state * 1_103_515_245 + 12_345) >>> 0;
      data[index] = state >>> 24;
    }
    let binary = '';
    for (let offset = 0; offset < data.length; offset += 0x8000) binary += String.fromCharCode(...data.subarray(offset, offset + 0x8000));
    return `data:image/png;base64,${btoa(binary)}`;
  }

  function photo(index: number, thumbnail: string | null = realisticThumbnail(index)): LibraryDocumentRef {
    return {
      id: `ref-${index.toString()}`,
      title: `IMG_${index.toString().padStart(4, '0')}`,
      width: 6000,
      height: 4000,
      layerCount: 1,
      thumbnail,
      source: { kind: 'handle', handle: { kind: 'file', name: `IMG_${index.toString()}.jpg` } as unknown as FileSystemFileHandle },
      addedAt: 1_000 + index,
      capture: { capturedAt: 1_700_000_000_000 + index, make: 'FUJIFILM', model: 'X-T5', orientation: 1 },
    };
  }

  function emptyProject(id = 'big'): LibraryProject {
    return { id, name: 'Catalogue', createdAt: 1, updatedAt: 2, documents: [] };
  }

  function rawRead<T>(store: string, key?: IDBValidKey): Promise<T> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('gimpshop-library');
      open.onsuccess = () => {
        const db = open.result;
        const objectStore = db.transaction(store, 'readonly').objectStore(store);
        const request = key === undefined ? objectStore.getAll() : objectStore.get(key);
        request.onsuccess = () => { db.close(); resolve(request.result as T); };
        request.onerror = () => { db.close(); reject(request.error ?? new Error('raw read failed')); };
      };
      open.onerror = () => reject(open.error ?? new Error('raw open failed'));
    });
  }

  /** Puts records straight into stores, the way another tab's committed transaction would leave them. */
  function rawPut(entries: readonly { store: string; value: unknown }[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('gimpshop-library');
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction([...new Set(entries.map((entry) => entry.store))], 'readwrite');
        for (const entry of entries) tx.objectStore(entry.store).put(entry.value as never);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error ?? new Error('raw put failed')); };
      };
      open.onerror = () => reject(open.error ?? new Error('raw open failed'));
    });
  }

  /** Another tab replaces one thumbnail: a new record and the row naming its revision, in one transaction. */
  async function otherTabReplacesThumbnail(projectId: string, refId: string, dataUrl: string): Promise<void> {
    const row = await rawRead<LibraryProject>('projects', projectId);
    const rev = 'other-tab-rev';
    const comma = dataUrl.indexOf(',');
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    await rawPut([
      { store: 'documentThumbnails', value: { id: JSON.stringify(['document-thumbnail', projectId, refId]), projectId, refId, rev, header: dataUrl.slice(0, comma), bytes: bytes.buffer } },
      { store: 'projects', value: { ...row, documents: row.documents.map((doc) => (doc.id === refId ? { ...doc, thumbnailRev: rev } : doc)) } },
    ]);
  }

  /** Writes a project row exactly as a version-8 build stored it, thumbnails inline. */
  function putLegacyRow(project: LibraryProject): Promise<void> {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('gimpshop-library', 8);
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains('projects')) open.result.createObjectStore('projects', { keyPath: 'id' });
      };
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('projects', 'readwrite');
        tx.objectStore('projects').put(project);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error ?? new Error('legacy put failed')); };
      };
      open.onerror = () => reject(open.error ?? new Error('legacy open failed'));
    });
  }

  async function addInBatches(projectId: string, refs: readonly LibraryDocumentRef[], batch = 25): Promise<void> {
    for (let start = 0; start < refs.length; start += batch) {
      const result = await appendProjectDocuments(projectId, refs.slice(start, start + batch), 10 + start, 'not-the-person');
      expect(result.status).toBe('changed');
    }
  }

  /** The thumbnails a project read names, as the data URLs a reader that needs bytes gets. */
  async function thumbnailsOf(project: LibraryProject | null | undefined): Promise<(string | null)[]> {
    return project ? (await withLibraryThumbnailDataUrls(project)).documents.map((doc) => doc.thumbnail) : [];
  }

  describe('project thumbnails in their own store', () => {
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('stores a 500-photo project with realistic thumbnails and reads every thumbnail back', async () => {
      const refs = Array.from({ length: 500 }, (_, index) => photo(index));
      await saveProject(emptyProject());

      await addInBatches('big', refs);

      const loaded = await loadProject('big');
      expect(loaded?.documents).toHaveLength(500);
      expect(await thumbnailsOf(loaded)).toEqual(refs.map((ref) => ref.thumbnail));
      const row = await rawRead<LibraryProject>('projects', 'big');
      expect(row.documents.every((doc) => doc.thumbnail === null)).toBe(true);
      expect(await rawRead<unknown[]>('documentThumbnails')).toHaveLength(500);
    }, 60_000);

    it('reads a 5,000-photo project without reading or holding any thumbnail', async () => {
      const refs = Array.from({ length: MAX_LIBRARY_PROJECT_DOCUMENTS }, (_, index) => photo(index, realisticThumbnail(index, 900)));
      await saveProject(emptyProject());
      await addInBatches('big', refs, 500);
      const get = vi.spyOn(FakeObjectStore.prototype, 'get');
      const getAll = vi.spyOn(FakeObjectStore.prototype, 'getAll');
      const indexGetAll = vi.spyOn(FakeIndex.prototype, 'getAll');

      const [project] = await loadProjects();
      const single = await loadProject('big');

      const thumbnailReads = [...get.mock.contexts, ...getAll.mock.contexts, ...indexGetAll.mock.contexts.map((index) => (index as IDBIndex).objectStore)]
        .filter((store) => (store as IDBObjectStore).name === 'documentThumbnails');
      expect(thumbnailReads).toHaveLength(0);
      for (const loaded of [project, single]) {
        expect(loaded?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS);
        expect(loaded?.documents.every((doc) => isLibraryThumbnailReference(doc.thumbnail) && doc.thumbnail.length < 160)).toBe(true);
      }
      // Every thumbnail is still there for the reader that asks for it.
      expect((await thumbnailsOf(single)).slice(4_990)).toEqual(refs.slice(4_990).map((ref) => ref.thumbnail));
    }, 120_000);

    it('writes a project read with references back without rewriting a thumbnail, even from a stale read', async () => {
      await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });
      const staleRead = (await loadProject('big'))!;
      const newer = realisticThumbnail(600, 900);
      await otherTabReplacesThumbnail('big', 'ref-1', newer);
      const recordsBefore = await rawRead<unknown[]>('documentThumbnails');

      await saveProject({ ...staleRead, name: 'Renamed' });

      expect(await rawRead<unknown[]>('documentThumbnails')).toEqual(recordsBefore);
      // The newer thumbnail another tab committed survives the stale write.
      expect(await thumbnailsOf(await loadProject('big'))).toEqual([newer, photo(2).thumbnail]);
    });

    it('copies stored thumbnails when photos are duplicated into another project', async () => {
      await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });

      const copy = await duplicateProjectWithTileIntegrity('big', (source) => ({ ...source, id: 'copy', name: 'Copy' }));
      await deleteProjectWithTileIntegrity('big');

      expect(copy?.documents.every((doc) => isLibraryThumbnailReference(doc.thumbnail) && doc.thumbnail.includes('copy'))).toBe(true);
      expect(await thumbnailsOf(await loadProject('copy'))).toEqual([photo(1).thumbnail, photo(2).thumbnail]);
    });

    it('migrates a legacy project on its next write, keeping every thumbnail identical', async () => {
      const legacy = { ...emptyProject('legacy'), documents: Array.from({ length: 12 }, (_, index) => photo(index, realisticThumbnail(index, 2_000))) };
      await putLegacyRow(legacy);

      // A read alone changes nothing on disk.
      expect(await loadProject('legacy')).toEqual(legacy);
      expect((await rawRead<LibraryProject>('projects', 'legacy')).documents[0]!.thumbnail).toBe(legacy.documents[0]!.thumbnail);

      const rated = await mutateProject('legacy', (project) => ({
        ...project,
        documents: project.documents.map((doc, index) => (index === 3 ? { ...doc, rating: 5 } : doc)),
      }), 'not-the-person');
      expect(rated.status).toBe('changed');

      const row = await rawRead<LibraryProject>('projects', 'legacy');
      expect(row.documents.every((doc) => doc.thumbnail === null)).toBe(true);
      const migrated = await loadProject('legacy');
      expect(await thumbnailsOf(migrated)).toEqual(legacy.documents.map((doc) => doc.thumbnail));
      expect(migrated?.documents[3]?.rating).toBe(5);
    });

    it('keeps an inline thumbnail that its stored copy would not reproduce exactly', async () => {
      // "AB==" decodes to one zero byte, which encodes back as "AA==": not the same string.
      const odd = 'data:image/png;base64,AB==';
      const legacy = { ...emptyProject('odd'), documents: [photo(0, odd), photo(1, realisticThumbnail(1, 600))] };
      await putLegacyRow(legacy);

      await mutateProject('odd', (project) => ({ ...project, name: 'Renamed' }), 'not-the-person');

      const row = await rawRead<LibraryProject>('projects', 'odd');
      expect(row.documents[0]!.thumbnail).toBe(odd);
      expect(row.documents[1]!.thumbnail).toBeNull();
      expect(await thumbnailsOf(await loadProject('odd'))).toEqual([odd, legacy.documents[1]!.thumbnail]);
    });

    it('refuses photos past the supported maximum with a plain sentence, adding none of the batch', async () => {
      await saveProject(emptyProject('full'));
      const refs = Array.from({ length: MAX_LIBRARY_PROJECT_DOCUMENTS - 5 }, (_, index) => photo(index, null));
      await appendProjectDocuments('full', refs, 10, 'not-the-person');

      await expect(appendProjectDocuments('full', Array.from({ length: 6 }, (_, index) => photo(10_000 + index, null)), 20, 'not-the-person'))
        .rejects.toThrow(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
      expect((await loadProject('full'))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS - 5);

      await appendProjectDocuments('full', Array.from({ length: 5 }, (_, index) => photo(10_000 + index, null)), 30, 'not-the-person');
      expect((await loadProject('full'))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS);
    }, 60_000);

    it('rates a photo without rewriting any thumbnail', async () => {
      await saveProject(emptyProject());
      await addInBatches('big', Array.from({ length: 30 }, (_, index) => photo(index)));
      const before = await rawRead<unknown[]>('documentThumbnails');

      const result = await mutateProject('big', (project) => ({
        ...project,
        documents: project.documents.map((doc) => (doc.id === 'ref-7' ? { ...doc, flag: 'pick' as const } : doc)),
      }), 'not-the-person');

      expect(result.status === 'changed' && (await thumbnailsOf(result.project))[7]).toBe(photo(7).thumbnail);
      expect(await rawRead<unknown[]>('documentThumbnails')).toEqual(before);
      expect(JSON.stringify(await rawRead<LibraryProject>('projects', 'big')).length).toBeLessThan(30 * 1_024);
    });

    it('replaces a grid thumbnail only when the ref still matches, writing that one record', async () => {
      await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });
      const recordsBefore = await rawRead<{ id: string; rev: string }[]>('documentThumbnails');
      const sharper = realisticThumbnail(99, 1_000);

      const stale = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === 'something else', sharper);
      expect(stale.status).toBe('no-op');
      const seen = (await loadProject('big'))!.documents[0]!.thumbnail;
      const replaced = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === seen, sharper);

      expect(replaced.status === 'changed' && (await thumbnailsOf(replaced.project))[0]).toBe(sharper);
      const recordsAfter = await rawRead<{ id: string; rev: string }[]>('documentThumbnails');
      expect(recordsAfter.find((record) => record.id.includes('ref-2'))).toEqual(recordsBefore.find((record) => record.id.includes('ref-2')));
      expect(await thumbnailsOf(await loadProject('big'))).toEqual([sharper, photo(2).thumbnail]);
    });

    it('does not rewrite a grid thumbnail identical to the stored one', async () => {
      await saveProject({ ...emptyProject(), documents: [photo(1)] });
      const before = await rawRead<unknown[]>('documentThumbnails');
      const seen = (await loadProject('big'))!.documents[0]!.thumbnail;

      const result = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === seen, photo(1).thumbnail!);

      expect(result.status).toBe('no-op');
      expect(await rawRead<unknown[]>('documentThumbnails')).toEqual(before);
    });

    it('removes the thumbnail with its photo and every thumbnail with its project', async () => {
      await saveProject({ ...emptyProject(), documents: [photo(1), photo(2), photo(3)] });
      await saveProject({ ...emptyProject('other'), documents: [photo(1)] });

      await removeProjectDocument('big', 'ref-2', 50);
      const keys = (await rawRead<{ id: string }[]>('documentThumbnails')).map((record) => record.id).sort();
      expect(keys).toEqual([
        JSON.stringify(['document-thumbnail', 'big', 'ref-1']),
        JSON.stringify(['document-thumbnail', 'big', 'ref-3']),
        JSON.stringify(['document-thumbnail', 'other', 'ref-1']),
      ]);

      await deleteProjectWithTileIntegrity('big');
      expect((await rawRead<{ projectId: string }[]>('documentThumbnails')).map((record) => record.projectId)).toEqual(['other']);
      expect(await thumbnailsOf((await loadProjects())[0])).toEqual([photo(1).thumbnail]);
    });

    it('deletes a thumbnail the writer cleared, so a reload does not bring it back', async () => {
      await saveProject({ ...emptyProject(), documents: [photo(1), photo(2)] });

      await mutateProject('big', (project) => ({
        ...project,
        documents: project.documents.map((doc) => (doc.id === 'ref-1' ? { ...doc, thumbnail: null } : doc)),
      }), 'not-the-person');

      expect(await thumbnailsOf(await loadProject('big'))).toEqual([null, photo(2).thumbnail]);
      expect(await rawRead<unknown[]>('documentThumbnails')).toHaveLength(1);
    });

    it('never replaces a thumbnail another tab committed with an older render this tab started from', async () => {
      await saveProject({ ...emptyProject(), documents: [photo(1)] });
      const seenHere = (await loadProject('big'))!.documents[0]!;
      const newer = realisticThumbnail(500, 900);

      await otherTabReplacesThumbnail('big', 'ref-1', newer);

      // What Cloud backup and every reader get is the committed thumbnail, not the one this tab remembers.
      expect((await thumbnailsOf(await loadProject('big')))[0]).toBe(newer);
      const stale = await replaceProjectDocumentThumbnail('big', 'ref-1', (current) => current.thumbnail === seenHere.thumbnail, realisticThumbnail(501, 900));
      expect(stale.status).toBe('no-op');
      expect((await thumbnailsOf(await loadProject('big')))[0]).toBe(newer);
    });

    it('keeps the original row and thumbnail when the transaction aborts after the thumbnail was written', async () => {
      const legacy = { ...emptyProject('legacy'), documents: [photo(1, realisticThumbnail(1, 700))] };
      await putLegacyRow(legacy);
      await saveProject({ ...emptyProject(), documents: [photo(2)] });
      const put = FakeObjectStore.prototype.put;
      // Fail only the project row write, which happens after its thumbnail records were put.
      vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (value && typeof value === 'object' && 'documents' in value) throw new DOMException('Injected failure.', 'UnknownError');
        return put.call(this, value, key);
      });

      await expect(mutateProject('legacy', (project) => ({ ...project, name: 'Renamed' }), 'not-the-person')).rejects.toThrow('Injected failure.');
      await expect(replaceProjectDocumentThumbnail('big', 'ref-2', () => true, realisticThumbnail(77, 700))).rejects.toThrow('Injected failure.');
      vi.restoreAllMocks();

      expect(await rawRead<LibraryProject>('projects', 'legacy')).toEqual(legacy);
      expect((await rawRead<{ projectId: string }[]>('documentThumbnails')).map((record) => record.projectId)).toEqual(['big']);
      expect((await thumbnailsOf(await loadProject('big')))[0]).toBe(photo(2).thumbnail);
    });

    it.each(['documentThumbnails', 'projects'])('reports quota at the %s write and keeps the original thumbnail and row', async (storeName) => {
      await saveProject({ ...emptyProject(), documents: [photo(2)] });
      const beforeRow = await rawRead('projects', 'big');
      const beforeThumbnails = await rawRead('documentThumbnails');
      const put = FakeObjectStore.prototype.put;
      vi.spyOn(FakeObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        if (this.name === storeName) throw new DOMException('Injected quota refusal.', 'QuotaExceededError');
        return put.call(this, value, key);
      });

      await expect(replaceProjectDocumentThumbnail('big', 'ref-2', () => true, realisticThumbnail(77, 700)))
        .rejects.toThrow(/the thumbnail was not saved\..*Projects.*about [\d.]+ [KMG]?B needed/u);
      expect(await rawRead('projects', 'big')).toEqual(beforeRow);
      expect(await rawRead('documentThumbnails')).toEqual(beforeThumbnails);
    });

    it('lets a project already above the photo limit be edited and reduced, but not grown', async () => {
      const over = { ...emptyProject('over'), documents: Array.from({ length: MAX_LIBRARY_PROJECT_DOCUMENTS + 2 }, (_, index) => photo(index, null)) };
      await putLegacyRow(over);

      expect((await mutateProject('over', (project) => ({ ...project, name: 'Renamed' }), 'not-the-person')).status).toBe('changed');
      expect((await removeProjectDocument('over', 'ref-0', 50)).status).toBe('changed');
      await expect(appendProjectDocuments('over', [photo(90_000, null)], 60, 'not-the-person')).rejects.toThrow(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
      expect((await loadProject('over'))?.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS + 1);
    }, 60_000);

    it('measures the row as written, so thumbnails that stay inline still count against the byte cap', async () => {
      // Whitespace makes each thumbnail impossible to reproduce byte for byte, so each stays inline.
      const body = 'A'.repeat(44 * 1024);
      const inline = (index: number) => `data:image/png;base64,${index.toString(36)} ${body}`;
      const count = Math.ceil(MAX_LIBRARY_PROJECT_BYTES / (44 * 1024)) + 4;
      await saveProject(emptyProject('wide'));

      await expect(appendProjectDocuments('wide', Array.from({ length: count }, (_, index) => photo(index, inline(index))), 10, 'not-the-person'))
        .rejects.toThrow(LIBRARY_PROJECT_BYTES_MESSAGE);
      expect((await loadProject('wide'))?.documents).toHaveLength(0);
      expect(await rawRead<unknown[]>('documentThumbnails')).toHaveLength(0);
    }, 60_000);

    it('keeps the inline thumbnails of refs that already share an id, and refuses a new shared id', async () => {
      const first = realisticThumbnail(1, 500);
      const second = realisticThumbnail(2, 500);
      const legacy = { ...emptyProject('twins'), documents: [photo(1, first), { ...photo(1, second), title: 'Second' }, photo(3, realisticThumbnail(3, 500))] };
      await putLegacyRow(legacy);

      await mutateProject('twins', (project) => ({ ...project, name: 'Renamed' }), 'not-the-person');
      expect(await thumbnailsOf(await loadProject('twins'))).toEqual([first, second, legacy.documents[2]!.thumbnail]);
      const row = await rawRead<LibraryProject>('projects', 'twins');
      expect(row.documents.map((doc) => doc.thumbnail)).toEqual([first, second, null]);

      await expect(appendProjectDocuments('twins', [photo(3)], 70, 'not-the-person')).rejects.toThrow(DUPLICATE_DOCUMENT_ID_MESSAGE);
    });

    it('adds nothing to a project in Recently deleted, and the add facades say so', async () => {
      await saveProject({ ...emptyProject('trashed'), documents: [photo(1)], deletedAt: 5 });

      const direct = await appendProjectDocuments('trashed', [photo(2)], 10, 'not-the-person');
      expect(direct.status).toBe('no-op');
      await expect(useLibraryStore.getState().addDocumentsToProject('trashed', [photo(3)])).rejects.toMatchObject({ name: 'LibraryProjectMissingError' });
      await expect(useLibraryStore.getState().addDocumentToProject('trashed', photo(4))).rejects.toMatchObject({ name: 'LibraryProjectMissingError' });
      expect((await loadProject('trashed'))?.documents.map((doc) => doc.id)).toEqual(['ref-1']);
    });

    it('refuses a third photo reusing an id two old photos already share', async () => {
      const legacy = { ...emptyProject('twins'), documents: [photo(1, realisticThumbnail(1, 500)), photo(1, realisticThumbnail(2, 500))] };
      await putLegacyRow(legacy);

      await expect(appendProjectDocuments('twins', [photo(1, null)], 10, 'not-the-person')).rejects.toThrow(DUPLICATE_DOCUMENT_ID_MESSAGE);
      expect((await loadProject('twins'))?.documents).toHaveLength(2);
      // Removing one of the pair is allowed; the count only shrinks.
      expect((await mutateProject('twins', (project) => ({ ...project, documents: project.documents.slice(0, 1) }), 'not-the-person')).status).toBe('changed');
    });

    it('does not replace a grid thumbnail when its id names more than one photo', async () => {
      const first = realisticThumbnail(1, 500);
      const second = realisticThumbnail(2, 500);
      await putLegacyRow({ ...emptyProject('twins'), documents: [photo(1, first), photo(1, second)] });

      const result = await replaceProjectDocumentThumbnail('twins', 'ref-1', () => true, realisticThumbnail(3, 500));

      expect(result.status).toBe('no-op');
      expect(await thumbnailsOf(await loadProject('twins'))).toEqual([first, second]);
    });

    it('never hands a storage revision back to callers, even one a caller supplied', async () => {
      await saveProject(emptyProject());
      const smuggled = { ...photo(1), thumbnailRev: 'caller-made' } as LibraryDocumentRef;

      const appended = await appendProjectDocuments('big', [smuggled], 10, 'not-the-person');
      const rated = await mutateProject('big', (project) => ({ ...project, name: 'Renamed' }), 'not-the-person');

      for (const result of [appended, rated]) {
        expect(result.status).toBe('changed');
        if (result.status === 'changed') expect(result.project.documents.every((doc) => !('thumbnailRev' in doc))).toBe(true);
      }
      expect((await loadProject('big'))?.documents.every((doc) => !('thumbnailRev' in doc))).toBe(true);
      expect((await rawRead<{ documents: { thumbnailRev?: string }[] }>('projects', 'big')).documents[0]?.thumbnailRev).not.toBe('caller-made');
    });
  });
});
