import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  CapacitySafeVersionOptionsV1,
  RestoreProjectDocumentVersionExpectationV1,
} from './libraryVersionActions';
import type { LibraryProject } from './types';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function projectFixture(): LibraryProject {
  return {
    id: 'project-1',
    name: 'Project',
    createdAt: 1,
    updatedAt: 20,
    documents: [{
      id: 'target', title: 'Target', width: 10, height: 8, layerCount: 1,
      thumbnail: null, addedAt: 2, revisionAtAdd: 3, storageBytes: 80,
      source: { kind: 'snapshot', tileDocumentId: 'library/head', fidelity: 'editable' },
      versions: [{
        id: 'older', tileDocumentId: 'library/older', savedAt: 10,
        estimatedBytes: 70, revisionAtSave: 2, fidelity: 'editable',
      }],
    }, {
      id: 'example', title: 'Example', width: 4, height: 4, layerCount: 1,
      thumbnail: null, addedAt: 2, revisionAtAdd: 1, storageBytes: 16,
      source: { kind: 'snapshot', tileDocumentId: 'library/example', fidelity: 'flattened' },
      versions: [],
    }],
  };
}

describe('Library version planner first-use boundary', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('./libraryVersionActions');
    vi.doUnmock('./projectDocumentAccess');
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('./libraryVersionActions');
    vi.doUnmock('./projectDocumentAccess');
    vi.unstubAllGlobals();
  });

  it('copies the next row and nested expectations before a delayed planner import', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    vi.doMock('./libraryVersionActions', async () => {
      entered.resolve();
      await release.promise;
      return vi.importActual<typeof import('./libraryVersionActions')>('./libraryVersionActions');
    });
    vi.doMock('./projectDocumentAccess', () => ({
      loadProjectDocuments: async () => ({
        loadProjectDocumentFittedComposite: async () => ({
          pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
          sourceWidth: 1,
          sourceHeight: 1,
        }),
      }),
    }));
    const library = await import('./libraryDb');
    await library.saveProject(projectFixture());
    const next = {
      tileDocumentId: 'library/new-head', estimatedBytes: 90, fidelity: 'editable' as const,
      title: 'New Head', revision: 4,
    };
    const options: CapacitySafeVersionOptionsV1 = {
      mode: 'archive-head',
      expectedHeadTileDocumentId: 'library/head',
      expectedHeadRevisionAtAdd: 3,
      expectedVersionCount: 1,
      expectedProjectUpdatedAt: 20,
      expectedExampleHead: {
        documentRefId: 'example', headTileDocumentId: 'library/example', revisionAtAdd: 1, versionCount: 0,
      },
    };

    const saving = library.pushProjectDocumentVersionIfCapacityV1(
      'project-1', 'target', next, 'archived-head', 30, options,
    );
    await entered.promise;
    next.tileDocumentId = 'library/mutated';
    next.title = 'Mutated';
    (options.expectedExampleHead as { headTileDocumentId: string }).headTileDocumentId = 'library/mutated';
    (options as { expectedProjectUpdatedAt: number }).expectedProjectUpdatedAt = 99;
    release.resolve();

    const result = await saving;
    expect(result).toMatchObject({ status: 'changed', project: { updatedAt: 30 } });
    expect(result.status === 'changed'
      ? result.project.documents.find((document) => document.id === 'target')
      : null).toMatchObject({
      title: 'New Head',
      source: { kind: 'snapshot', tileDocumentId: 'library/new-head', fidelity: 'editable' },
    });
  });

  it('copies an ordinary rolling-window head before a delayed planner import', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    vi.doMock('./libraryVersionActions', async () => {
      entered.resolve();
      await release.promise;
      return vi.importActual<typeof import('./libraryVersionActions')>('./libraryVersionActions');
    });
    vi.doMock('./projectDocumentAccess', () => ({
      loadProjectDocuments: async () => ({
        loadProjectDocumentFittedComposite: async () => ({
          pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
          sourceWidth: 1,
          sourceHeight: 1,
        }),
      }),
    }));
    const library = await import('./libraryDb');
    await library.saveProject(projectFixture());
    const next = {
      tileDocumentId: 'library/new-head', estimatedBytes: 90, fidelity: 'editable' as const,
      title: 'New Head', revision: 4,
    };

    const saving = library.pushProjectDocumentVersion(
      'project-1', 'target', next, 'archived-head', 30,
    );
    await entered.promise;
    next.tileDocumentId = 'library/mutated';
    next.title = 'Mutated';
    release.resolve();

    const result = await saving;
    expect(result.status).toBe('changed');
    expect(result.status === 'changed'
      ? result.project.documents.find((document) => document.id === 'target')
      : null).toMatchObject({
      title: 'New Head',
      source: { kind: 'snapshot', tileDocumentId: 'library/new-head', fidelity: 'editable' },
    });
  });

  it('retains the captured save predicate and evaluates its live state after import', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    vi.doMock('./libraryVersionActions', async () => {
      entered.resolve();
      await release.promise;
      return vi.importActual<typeof import('./libraryVersionActions')>('./libraryVersionActions');
    });
    vi.doMock('./projectDocumentAccess', () => ({
      loadProjectDocuments: async () => ({
        loadProjectDocumentFittedComposite: async () => ({
          pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
          sourceWidth: 1,
          sourceHeight: 1,
        }),
      }),
    }));
    const library = await import('./libraryDb');
    const before = projectFixture();
    await library.saveProject(before);
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');
    let current = true;
    const capturedPredicate = vi.fn(() => {
      expect(transaction).toHaveBeenCalled();
      return current;
    });
    const options: CapacitySafeVersionOptionsV1 = {
      mode: 'archive-head', assertMaySave: capturedPredicate,
    };

    const saving = library.pushProjectDocumentVersionIfCapacityV1(
      'project-1', 'target', { tileDocumentId: 'library/new', estimatedBytes: 90 }, 'archive', 30, options,
    );
    await entered.promise;
    current = false;
    (options as { assertMaySave: () => boolean }).assertMaySave = () => true;
    release.resolve();

    await expect(saving).resolves.toEqual({ status: 'refused', reason: 'source-moved' });
    expect(capturedPredicate).toHaveBeenCalledTimes(1);
    await expect(library.loadProjectStrict('project-1')).resolves.toEqual(before);
  });

  it('copies restore expectations and its live predicate before a delayed import', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    vi.doMock('./libraryVersionActions', async () => {
      entered.resolve();
      await release.promise;
      return vi.importActual<typeof import('./libraryVersionActions')>('./libraryVersionActions');
    });
    vi.doMock('./projectDocumentAccess', () => ({
      loadProjectDocuments: async () => ({
        loadProjectDocumentFittedComposite: async () => ({
          pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
          sourceWidth: 1,
          sourceHeight: 1,
        }),
      }),
    }));
    const library = await import('./libraryDb');
    await library.saveProject(projectFixture());
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const expected: RestoreProjectDocumentVersionExpectationV1 = {
      expectedProjectUpdatedAt: 20,
      expectedHeadTileDocumentId: 'library/head',
      expectedHeadRevisionAtAdd: 3,
      expectedVersionTileDocumentId: 'library/older',
      expectedVersionRevisionAtSave: 2,
      expectedVersionSavedAt: 10,
    };
    let current = true;
    const capturedPredicate = vi.fn(() => {
      expect(transaction).toHaveBeenCalled();
      return current;
    });
    let suppliedPredicate: () => boolean = capturedPredicate;

    const restoring = library.restoreProjectDocumentVersion(
      'project-1', 'target', 'older', 'outgoing', 30, expected, suppliedPredicate,
    );
    await entered.promise;
    (expected as { expectedProjectUpdatedAt: number }).expectedProjectUpdatedAt = 99;
    const replacementPredicate = vi.fn(() => false);
    current = true;
    suppliedPredicate = replacementPredicate;
    release.resolve();

    const result = await restoring;
    expect(result.status).toBe('changed');
    expect(result.status === 'changed'
      ? result.project.documents.find((document) => document.id === 'target')
      : null).toMatchObject({
      source: { kind: 'snapshot', tileDocumentId: 'library/older', fidelity: 'editable' },
    });
    expect(capturedPredicate).toHaveBeenCalledTimes(1);
    expect(replacementPredicate).not.toHaveBeenCalled();
  });

  it('opens no transaction and leaves rows untouched when the planner import fails', async () => {
    vi.doMock('./libraryVersionActions', () => { throw new Error('planner unavailable'); });
    vi.doMock('./projectDocumentAccess', () => ({
      loadProjectDocuments: async () => ({
        loadProjectDocumentFittedComposite: async () => ({
          pixels: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
          sourceWidth: 1,
          sourceHeight: 1,
        }),
      }),
    }));
    const library = await import('./libraryDb');
    const before = projectFixture();
    await library.saveProject(before);
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');

    await expect(library.pushProjectDocumentVersionIfCapacityV1(
      'project-1', 'target', { tileDocumentId: 'library/new', estimatedBytes: 90 }, 'archive', 30,
    )).rejects.toThrow();

    expect(transaction).not.toHaveBeenCalled();
    transaction.mockRestore();
    await expect(library.loadProjectStrict('project-1')).resolves.toEqual(before);
    await expect(library.loadTileMaintenanceRecords()).resolves.toEqual([]);
  });

  it('keeps replacedSource across mid-chain and pre-first-replace version restores so other replacement epochs stay excluded', async () => {
    const { postReplaceTileDocumentIds } = await import('./projectPhotoHead');
    const { buildPhotoReplacementOnUpgrade } = await import('./organization-lazy/projectImportUpgradeActions');
    const { planCapacitySafeProjectDocumentVersionV1, planRestoreProjectDocumentVersionV1 } = await import('./libraryVersionActions');

    let project: LibraryProject = {
      id: 'proj-two-replaces',
      name: 'Two Replaces',
      createdAt: 1,
      updatedAt: 1,
      documents: [{
        id: 'sku',
        title: 'SKU-1',
        width: 320,
        height: 320,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1,
        revisionAtAdd: 2,
        source: { kind: 'snapshot', tileDocumentId: 'tile-a-on-v0', fidelity: 'editable' },
        versions: [{ id: 'ver-v0', tileDocumentId: 'tile-v0', savedAt: 2, estimatedBytes: 50, revisionAtSave: 1, fidelity: 'editable' }],
      }],
    };

    // Replace 1: v0 -> v1
    const r1 = planCapacitySafeProjectDocumentVersionV1(
      project, 'sku', { tileDocumentId: 'tile-v1', estimatedBytes: 100, fidelity: 'editable', width: 800, height: 800, revision: 1 },
      'ver-rep-1', 10, 20, { mode: 'archive-head' },
    ).project!;
    const refAfterR1 = r1.documents[0]!;
    project = {
      ...r1,
      documents: [{
        ...refAfterR1,
        replacedSource: buildPhotoReplacementOnUpgrade(undefined, 'tile-v1', 'ver-rep-1', refAfterR1.versions!)!,
      }],
    };

    // Replace 2: v1 -> v2
    const priorMarker = project.documents[0]!.replacedSource;
    const r2 = planCapacitySafeProjectDocumentVersionV1(
      project, 'sku', { tileDocumentId: 'tile-v2', estimatedBytes: 200, fidelity: 'editable', width: 1200, height: 1200, revision: 1 },
      'ver-rep-2', 20, 20, { mode: 'archive-head' },
    ).project!;
    const refAfterR2 = r2.documents[0]!;
    project = {
      ...r2,
      documents: [{
        ...refAfterR2,
        replacedSource: buildPhotoReplacementOnUpgrade(priorMarker, 'tile-v2', 'ver-rep-2', refAfterR2.versions!)!,
      }],
    };

    // Restore v1 (ver-rep-2): must NOT clear replacedSource, and must keep v0/tile-a-on-v0 + v2 out of active lineage.
    const restoredV1 = planRestoreProjectDocumentVersionV1(project, 'sku', 'ver-rep-2', 'ver-out-v2', 30).project!;
    const refAtV1 = restoredV1.documents[0]!;
    expect(refAtV1.replacedSource).toBeDefined();
    expect(postReplaceTileDocumentIds(refAtV1)).toEqual(new Set(['tile-v1']));

    // Restore pre-first-replace version (ver-rep-1 / tile-a-on-v0): retains replacedSource at activeEpoch 0 so post-replace epochs stay excluded.
    const restoredV0 = planRestoreProjectDocumentVersionV1(restoredV1, 'sku', 'ver-rep-1', 'ver-out-v1', 40).project!;
    const refAtV0 = restoredV0.documents[0]!;
    expect(refAtV0.replacedSource?.lineage?.activeEpoch).toBe(0);
    expect(postReplaceTileDocumentIds(refAtV0)).toEqual(new Set(['tile-a-on-v0', 'tile-v0']));
  });
});

describe('A version shelf after a pinned version was brought back', () => {
  const next = { tileDocumentId: 'library/new', estimatedBytes: 1 };
  const shelf = (count: number, from = 1): LibraryProject => {
    const project = projectFixture();
    const [target, example] = project.documents;
    const versions = Array.from({ length: count }, (_, index) => ({
      id: `v${index}`, tileDocumentId: `library/v${index}`, savedAt: from + index, estimatedBytes: 1, revisionAtSave: 1,
    }));
    return { ...project, documents: [{ ...target!, versions }, example!] };
  };

  it.each([['one more unpinned version than the limit', 4, 1], ['versions saved before the clock was set back', 3, 1000]])(
    'saves with either offered choice: %s', async (_name, count, from) => {
      const { findVersionToEvictOnSave, planProjectDocumentVersionV1 } = await import('./libraryVersionActions');
      const project = shelf(count, from);
      const offered = findVersionToEvictOnSave(project.documents[0]!, 3)!;
      const save = (options?: Parameters<typeof planProjectDocumentVersionV1>[6]) =>
        planProjectDocumentVersionV1(project, 'target', next, 'archived', 30, 3, options)?.documents[0]?.versions?.map(({ id }) => id).sort();
      const before = project.documents[0]!.versions!.map(({ id }) => id);

      expect(offered.id).toBe('v0');
      expect(save()).toBeUndefined();
      expect(save({ allowEvictVersionId: 'v1' })).toBeUndefined();
      expect(save({ allowEvictVersionId: 'v0' })).toEqual(['archived', ...before.slice(1)]);
      expect(save({ pinVersionId: 'v0' })).toEqual(['archived', ...before]);
    });
});

describe('Bringing back a version', () => {
  it('never leaves the picture of the head put away on the photo', async () => {
    const { planRestoreProjectDocumentVersionV1 } = await import('./libraryVersionActions');
    const project = projectFixture();
    const pictured = { ...project, documents: project.documents.map(ref => ({ ...ref, thumbnail: 'data:image/png;base64,aGVhZA==' })) };
    const restore = (thumbnail?: string) =>
      planRestoreProjectDocumentVersionV1(pictured, 'target', 'older', 'out', 30, undefined, undefined, thumbnail).project!.documents[0]!.thumbnail;

    expect(restore()).toBeNull();
    expect(restore('data:image/png;base64,b2xkZXI=')).toBe('data:image/png;base64,b2xkZXI=');
  });

  it('keeps every stored picture of a damaged row that holds one version id twice', async () => {
    const { planRestoreProjectDocumentVersionV1 } = await import('./libraryVersionActions');
    const project = projectFixture();
    const [target, example] = project.documents;
    const older = target!.versions![0]!;
    const damaged = { ...project, documents: [{ ...target!, versions: [older, { ...older, tileDocumentId: 'library/twin' }] }, example!] };

    const restored = planRestoreProjectDocumentVersionV1(damaged, 'target', 'older', 'out', 30).project!.documents[0]!;
    expect(restored.source).toMatchObject({ tileDocumentId: 'library/older' });
    expect(restored.versions!.map(version => version.tileDocumentId)).toEqual(['library/head', 'library/twin']);
  });

  it('keeps the photo’s current name when an older version had a different filename', async () => {
    const { planRestoreProjectDocumentVersionV1 } = await import('./libraryVersionActions');
    const project = projectFixture();
    const [target, example] = project.documents;
    const renamed: LibraryProject = {
      ...project,
      documents: [{
        ...target!,
        title: 'SKU-4012',
        versions: [{ ...target!.versions![0]!, title: 'IMG_0042.JPG' }],
      }, example!],
    };

    const restored = planRestoreProjectDocumentVersionV1(renamed, 'target', 'older', 'out', 30).project!.documents[0]!;
    expect(restored.title).toBe('SKU-4012');
    expect(restored.versions![0]!.title).toBe('SKU-4012');
  });

  it('preserves a Keep-forever pin on the active head across restore and subsequent save or restore', async () => {
    const {
      findVersionToEvictOnSave,
      isVersionShelfFull,
      planCapacitySafeProjectDocumentVersionV1,
      planProjectDocumentVersionV1,
      planRestoreProjectDocumentVersionV1,
    } = await import('./libraryVersionActions');
    const project = projectFixture();
    const [target, example] = project.documents;
    const pinnedProject: LibraryProject = {
      ...project,
      documents: [{
        ...target!,
        versions: [
          { ...target!.versions![0]!, id: 'pinned-v', tileDocumentId: 'library/pinned', pinned: true },
          { id: 'u1', tileDocumentId: 'library/u1', savedAt: 11, estimatedBytes: 10, revisionAtSave: 1 },
          { id: 'u2', tileDocumentId: 'library/u2', savedAt: 12, estimatedBytes: 10, revisionAtSave: 1 },
        ],
      }, example!],
    };

    const afterRestore = planRestoreProjectDocumentVersionV1(pinnedProject, 'target', 'pinned-v', 'out-head', 30).project!;
    const restoredRef = afterRestore.documents[0]!;
    expect(restoredRef.headPinned).toBe(true);
    expect(restoredRef.versions!.find(v => v.id === 'out-head')?.pinned).toBeUndefined();
    // Shelf already has 3 unpinned versions (limit 3), but archiving the pinned head adds 0 unpinned slots.
    expect(findVersionToEvictOnSave(restoredRef, 3)).toBeNull();
    expect(isVersionShelfFull(restoredRef, 3)).toBe(false);

    const afterSave = planProjectDocumentVersionV1(
      afterRestore, 'target', { tileDocumentId: 'library/new-edit', estimatedBytes: 20 }, 're-archived-pinned', 40, 3,
    )!;
    const savedRef = afterSave.documents[0]!;
    expect(savedRef.headPinned).toBeUndefined();
    expect(savedRef.versions!.find(v => v.id === 're-archived-pinned')?.pinned).toBe(true);

    const afterSecondRestore = planRestoreProjectDocumentVersionV1(afterRestore, 'target', 'u1', 'pinned-back-on-shelf', 50).project!;
    const secondRef = afterSecondRestore.documents[0]!;
    expect(secondRef.headPinned).toBeUndefined();
    expect(secondRef.versions!.find(v => v.id === 'pinned-back-on-shelf')?.pinned).toBe(true);

    const capacitySave = planCapacitySafeProjectDocumentVersionV1(
      afterRestore, 'target', { tileDocumentId: 'library/cap-edit', estimatedBytes: 20 }, 'cap-archived', 60, 3,
    );
    expect(capacitySave.refusal).toBeNull();
    expect(capacitySave.project!.documents[0]!.headPinned).toBeUndefined();
    expect(capacitySave.project!.documents[0]!.versions!.find(v => v.id === 'cap-archived')?.pinned).toBe(true);
  });

  it('ignores pinned versions in isVersionShelfFull and linked-photo Keep Undo', async () => {
    const { isVersionShelfFull } = await import('./libraryVersionActions');
    const { planProjectHeadRevert } = await import('./projectHeadRevert');
    const versions = Array.from({ length: 20 }, (_, i) => ({
      id: `v${i}`, tileDocumentId: `library/v${i}`, savedAt: i + 1, estimatedBytes: 1, revisionAtSave: 1,
      ...(i < 5 ? { pinned: true } : {}),
    }));
    expect(isVersionShelfFull({ versions }, 20)).toBe(false);
    expect(isVersionShelfFull({ versions: versions.map(({ pinned: _p, ...rest }) => rest) }, 20)).toBe(true);

    const linkedHandle = { kind: 'file', name: 'orig.jpg' } as FileSystemFileHandle;
    const project = projectFixture();
    const [target, example] = project.documents;
    const withPinned: LibraryProject = {
      ...project,
      documents: [{ ...target!, source: { kind: 'snapshot', tileDocumentId: 'library/kept' }, versions }, example!],
    };
    const reverted = planProjectHeadRevert(withPinned, {
      kind: 'handle', projectId: 'project-1', refId: 'target', handle: linkedHandle,
      keptTileDocumentId: 'library/kept', keptRevision: 4, beforeWidth: 10, beforeHeight: 8, beforeLayerCount: 1,
    }, 'archived-kept', 100, 20);
    expect(reverted.refusal).toBeNull();
    expect(reverted.project?.documents[0]?.versions).toHaveLength(21);
  });
});
