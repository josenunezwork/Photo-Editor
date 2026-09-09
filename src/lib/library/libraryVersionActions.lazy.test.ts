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
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('./libraryVersionActions');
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
});
