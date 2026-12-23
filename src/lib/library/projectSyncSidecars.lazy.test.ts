import { IDBDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  ProjectSyncConsentV1,
  ProjectSyncFenceV1,
  ProjectSyncWriteRequestSnapshotV2,
} from './libraryDb';
import type { LibraryProject, LibraryProjectSyncMeta } from './types';

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222';
const INCARNATION = '33333333-3333-4333-8333-333333333333';
const EPOCH = '44444444-4444-4444-8444-444444444444';

function project(sync?: LibraryProjectSyncMeta): LibraryProject {
  return { id: 'project-1', name: 'Project', createdAt: 1, updatedAt: 2, documents: [], sync };
}

function putRaw(value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('projects', 'readwrite');
      tx.objectStore('projects').put(value as never);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
    request.onerror = () => reject(request.error);
  });
}

function readRows(): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('gimpshop-library');
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('projects', 'readonly');
      const read = tx.objectStore('projects').getAll();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
      tx.oncomplete = () => db.close();
    };
    request.onerror = () => reject(request.error);
  });
}

async function seedEnabledProject(library: typeof import('./libraryDb'), sync: LibraryProjectSyncMeta) {
  const value = project(sync);
  await library.saveProject(value);
  await putRaw({ id: ['project-incarnation-v1', value.id], incarnation: INCARNATION });
  const consent: ProjectSyncConsentV1 = {
    id: ['project-sync-consent-v1', value.id],
    version: 'project-sync-consent-v1',
    projectIncarnation: INCARNATION,
    boundUserId: ACCOUNT_A,
    consentEpoch: EPOCH,
    enabled: true,
  };
  await putRaw(consent);
  const fence: ProjectSyncFenceV1 = {
    projectId: value.id,
    projectIncarnation: INCARNATION,
    boundUserId: ACCOUNT_A,
    consentEpoch: EPOCH,
    projectUpdatedAt: value.updatedAt,
    expectedSync: sync,
  };
  return { fence, project: value };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('Cloud sidecar first-use boundary', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock('./projectSyncSidecars');
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.doUnmock('./projectSyncSidecars');
  });

  it('snapshots a fence and next sync metadata while the first import is held', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    vi.doMock('./projectSyncSidecars', async () => {
      entered.resolve();
      await release.promise;
      return vi.importActual<typeof import('./projectSyncSidecars')>('./projectSyncSidecars');
    });
    const library = await import('./libraryDb');
    const originalSync: LibraryProjectSyncMeta = {
      enabled: true, syncedAt: 1, remoteRev: 1, lastError: null, replacedRemoteAt: null,
    };
    const seeded = await seedEnabledProject(library, originalSync);
    const mutableFence = seeded.fence as ProjectSyncFenceV1 & {
      projectUpdatedAt: number;
      expectedSync: LibraryProjectSyncMeta;
    };
    const nextSync: LibraryProjectSyncMeta = {
      enabled: true, syncedAt: 3, remoteRev: 2, lastError: null, replacedRemoteAt: null,
    };

    const committing = library.commitProjectSyncMetaIfCurrentV1(mutableFence, nextSync);
    await entered.promise;
    mutableFence.projectUpdatedAt = 99;
    mutableFence.expectedSync.remoteRev = 99;
    nextSync.remoteRev = 99;
    release.resolve();

    await expect(committing).resolves.toMatchObject({
      status: 'changed', project: { sync: { remoteRev: 2 } },
    });
    await expect(library.loadProjectStrict(seeded.project.id)).resolves.toMatchObject({ sync: { remoteRev: 2 } });
  });

  it('snapshots the exact replay request and manifest while the first import is held', async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    vi.doMock('./projectSyncSidecars', async () => {
      entered.resolve();
      await release.promise;
      return vi.importActual<typeof import('./projectSyncSidecars')>('./projectSyncSidecars');
    });
    const library = await import('./libraryDb');
    const sync: LibraryProjectSyncMeta = {
      enabled: true, syncedAt: 1, remoteRev: 1, lastError: null, replacedRemoteAt: null,
    };
    const { fence, project: seeded } = await seedEnabledProject(library, sync);
    const request: ProjectSyncWriteRequestSnapshotV2 = {
      version: 'project-backup-write-v2',
      projectId: seeded.id,
      expected: { generation: '55555555-5555-4555-8555-555555555555', rev: 1, exists: true },
      explicitCreate: false,
      manifest: [{ documentId: 'document-1', sha256: 'a'.repeat(64), byteLength: 10 }],
    };
    const replay = { projectUpdatedAt: seeded.updatedAt, request };

    const reserving = library.reserveProjectSyncOperationV2(
      ACCOUNT_A, seeded.id, 'write', 'b'.repeat(64), fence, replay,
    );
    await entered.promise;
    replay.projectUpdatedAt = 99;
    (request.expected as { rev: number }).rev = 99;
    (request.manifest[0] as { sha256: string }).sha256 = 'c'.repeat(64);
    release.resolve();

    await expect(reserving).resolves.toMatchObject({ status: 'ready' });
    await expect(library.readProjectSyncWriteReplayV2(ACCOUNT_A, seeded.id)).resolves.toMatchObject({
      projectUpdatedAt: seeded.updatedAt,
      request: { expected: { rev: 1 }, manifest: [{ sha256: 'a'.repeat(64) }] },
    });
  });

  it('rejects replay getters and extras before importing or opening a transaction', async () => {
    const optionalImport = vi.fn(() => { throw new Error('must not import'); });
    vi.doMock('./projectSyncSidecars', optionalImport);
    const library = await import('./libraryDb');
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const request = {
      version: 'project-backup-write-v2', projectId: 'project-1', expected: null,
      explicitCreate: true, manifest: [], extra: true,
    } as unknown as ProjectSyncWriteRequestSnapshotV2;
    const getterItem = { documentId: 'document-1', sha256: 'd'.repeat(64) };
    Object.defineProperty(getterItem, 'byteLength', { enumerable: true, get: () => 10 });
    const getterRequest = {
      version: 'project-backup-write-v2', projectId: 'project-1', expected: null,
      explicitCreate: true, manifest: [getterItem],
    } as unknown as ProjectSyncWriteRequestSnapshotV2;

    for (const malformed of [request, getterRequest]) {
      await expect(library.reserveProjectSyncOperationV2(
        ACCOUNT_A, 'project-1', 'write', 'd'.repeat(64), {
          projectId: 'project-1', projectIncarnation: INCARNATION, boundUserId: ACCOUNT_A,
          consentEpoch: EPOCH, projectUpdatedAt: 2, expectedSync: undefined,
        }, { projectUpdatedAt: 2, request: malformed },
      )).rejects.toThrow('replay snapshot is malformed');
    }
    expect(optionalImport).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('starts no transaction on loader rejection and retries the cleared cached promise', async () => {
    let factories = 0;
    vi.doMock('./projectSyncSidecars', async () => {
      const actual = await vi.importActual<typeof import('./projectSyncSidecars')>('./projectSyncSidecars');
      return {
        ...actual,
        createProjectSyncSidecars: (port: Parameters<typeof actual.createProjectSyncSidecars>[0]) => {
          factories += 1;
          if (factories === 1) throw new Error('chunk unavailable');
          return actual.createProjectSyncSidecars(port);
        },
      };
    });
    const library = await import('./libraryDb');
    await library.saveProject(project());
    const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');

    await expect(library.readProjectSyncAuthorityV1(ACCOUNT_A, 'project-1')).rejects.toThrow('chunk unavailable');
    expect(transaction).not.toHaveBeenCalled();
    await expect(library.readProjectSyncAuthorityV1(ACCOUNT_A, 'project-1')).resolves.toMatchObject({
      status: 'local-only', reason: 'missing-consent',
    });
    expect(factories).toBe(2);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('uses the resolved module to rotate consent offline and keeps other-account operations private', async () => {
    let factories = 0;
    vi.doMock('./projectSyncSidecars', async () => {
      const actual = await vi.importActual<typeof import('./projectSyncSidecars')>('./projectSyncSidecars');
      return {
        ...actual,
        createProjectSyncSidecars: (port: Parameters<typeof actual.createProjectSyncSidecars>[0]) => {
          factories += 1;
          return actual.createProjectSyncSidecars(port);
        },
      };
    });
    const library = await import('./libraryDb');
    const enabledSync: LibraryProjectSyncMeta = {
      enabled: true, syncedAt: 1, remoteRev: 1, lastError: null, replacedRemoteAt: null,
    };
    const seeded = await seedEnabledProject(library, enabledSync);
    const authority = await library.readProjectSyncAuthorityV1(ACCOUNT_A, seeded.project.id);
    expect(authority.status).toBe('enabled');
    if (authority.status !== 'enabled') return;
    const reserved = await library.reserveProjectSyncOperationV2(
      ACCOUNT_A, seeded.project.id, 'write', 'e'.repeat(64), authority.fence,
    );
    expect(reserved.status).toBe('ready');
    if (reserved.status !== 'ready') return;
    const rebound = await library.beginProjectSyncConsentV1(ACCOUNT_B, seeded.project.id);
    expect(rebound).toMatchObject({ status: 'changed', authority: { boundUserId: ACCOUNT_B } });
    expect(rebound.status === 'changed' ? rebound.authority?.consentEpoch : null).not.toBe(EPOCH);
    await expect(library.readProjectSyncOperationV2(ACCOUNT_B, seeded.project.id)).resolves.toBeNull();
    await expect(library.reserveProjectSyncOperationV2(
      ACCOUNT_B, seeded.project.id, 'write', 'f'.repeat(64), {
        projectId: seeded.project.id,
        projectIncarnation: INCARNATION,
        boundUserId: ACCOUNT_B,
        consentEpoch: rebound.status === 'changed' && rebound.authority
          ? rebound.authority.consentEpoch
          : EPOCH,
        projectUpdatedAt: seeded.project.updatedAt,
        expectedSync: rebound.status === 'changed' ? rebound.project.sync : enabledSync,
      },
    )).resolves.toEqual({ status: 'conflict', reason: 'account-mismatch' });
    await expect(library.clearProjectSyncOperationV2(
      seeded.project.id, ACCOUNT_B, reserved.operation.operationId,
    )).resolves.toBe(false);

    vi.stubGlobal('navigator', { onLine: false });
    const disabledSync: LibraryProjectSyncMeta = {
      enabled: false, syncedAt: null, remoteRev: 1, lastError: null, replacedRemoteAt: null,
      remoteCopyState: 'retained',
    };
    const reboundAuthority = await library.readProjectSyncAuthorityV1(ACCOUNT_B, seeded.project.id);
    expect(reboundAuthority.status).toBe('enabled');
    if (reboundAuthority.status !== 'enabled') return;
    const disabled = await library.disableProjectSyncConsentV1(reboundAuthority.fence, disabledSync);
    expect(disabled).toMatchObject({ status: 'changed', project: { sync: disabledSync }, authority: { enabled: false } });
    expect(disabled.status === 'changed' ? disabled.authority?.consentEpoch : null)
      .not.toBe(reboundAuthority.fence.consentEpoch);
    await expect(library.readProjectSyncAuthorityV1(ACCOUNT_A, seeded.project.id)).resolves.toMatchObject({
      status: 'local-only', reason: 'account-mismatch',
    });
    await expect(library.readProjectSyncDeleteFenceV2(ACCOUNT_A, seeded.project.id)).resolves.toBeNull();
    await expect(library.readProjectSyncDeleteFenceV2(ACCOUNT_B, seeded.project.id)).resolves.toMatchObject({
      mode: 'disabled-delete', boundUserId: ACCOUNT_B, expectedSync: { remoteCopyState: 'retained' },
    });
    expect(factories).toBe(1);
  });

  it('deletes all canonical sidecars locally without importing the optional module', async () => {
    const optionalImport = vi.fn(() => { throw new Error('Cloud chunk unavailable'); });
    vi.doMock('./projectSyncSidecars', optionalImport);
    const library = await import('./libraryDb');
    const seeded = await seedEnabledProject(library, {
      enabled: true, syncedAt: 1, remoteRev: 1, lastError: null, replacedRemoteAt: null,
    });
    await putRaw({
      id: ['project-sync-operation-v2', seeded.project.id], version: 'project-sync-operation-v2',
      projectIncarnation: INCARNATION, boundUserId: ACCOUNT_A, consentEpoch: EPOCH,
      operationId: '66666666-6666-4666-8666-666666666666', kind: 'write', requestFingerprint: 'f'.repeat(64),
    });
    await putRaw({
      id: ['project-sync-write-replay-v2', seeded.project.id], version: 'project-sync-write-replay-v2',
      boundUserId: ACCOUNT_A, operationId: '66666666-6666-4666-8666-666666666666', projectUpdatedAt: 2,
      request: { version: 'project-backup-write-v2', projectId: seeded.project.id, expected: null,
        explicitCreate: true, manifest: [] },
    });

    await expect(library.deleteProjectWithTileIntegrity(seeded.project.id)).resolves.toMatchObject({ id: seeded.project.id });
    expect(optionalImport).not.toHaveBeenCalled();
    expect((await readRows()).filter((value) => {
      if (typeof value !== 'object' || value === null || !('id' in value)) return false;
      const id = (value as { id: unknown }).id;
      return Array.isArray(id) && id[1] === seeded.project.id;
    })).toEqual([]);
  });
});
