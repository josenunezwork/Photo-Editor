import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  loadProjectStrict,
  loadTileMaintenanceRecords,
  restoreProjectDocumentVersion,
  pushProjectDocumentVersion,
  pushProjectDocumentVersionIfCapacityV1,
  saveProject,
  type RestoreProjectDocumentVersionExpectationV1,
} from './libraryDb';
import { collectProjectTileIds } from './tileIntegrity';
import type { LibraryProject } from './types';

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
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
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
      title: 'Before', width: 10, height: 6, layerCount: 1,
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
