import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSyncEngine,
  type ProjectsSubscribe,
  type SyncEngineCodec,
  type SyncEngineSnapshots,
  type SyncEngineStore,
} from '@/lib/hosted/syncEngine';
import { MAX_REMOTE_DOCUMENTS } from '@/lib/hosted/projectSync';
import type {
  BeginProjectBackupWriteV2,
  DeleteProjectBackupV2,
  PreparedUploadV2,
  ProjectSyncApi,
  RemoteProjectDescriptor,
  RemoteProjectWriteV2,
  RemoteDocumentMeta,
  RemoteProjectRow,
} from '@/lib/hosted/projectSync';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import type {
  LoadedProjectDocumentSnapshot,
  SavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import type { SyncArchiveSnapshot } from '@/lib/library/syncArchive';
import { SyncArchiveTooLargeError } from '@/lib/library/syncArchive';
import { syncArchiveTooLargeErrorText, syncTooManyPhotosErrorText } from '@/lib/hosted/syncErrorCopy';
import { DocumentFileRefusal } from '@/lib/project/documentFileRefusal';
import {
  adoptRemoteProjectIfCurrentV1,
  appendProjectDocument,
  beginProjectSyncConsentV1,
  claimTileDeletion,
  commitProjectSyncMetaIfCurrentV1,
  loadProject,
  loadProjects,
  loadTileMaintenanceRecords,
  readProjectSyncAuthorityV1,
  saveProject,
} from '@/lib/library/libraryDb';
import type {
  LibraryDocumentRef,
  LibraryProject,
  LibraryProjectSyncMeta,
} from '@/lib/library/types';
import type {
  ProjectSyncAuthorityStateV1,
  ProjectSyncFenceV1,
  ProjectSyncMutationResultV1,
  ProjectSyncOperationV2,
  ProjectSyncWriteReplayV2,
} from '@/lib/library/libraryDb';
import type { Document } from '@/model/Document';
import type { RemoteProjectSummary } from '@/state/libraryStore';

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

const NOW = 5_000_000;
const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const BACKUP_GENERATION = '44444444-4444-4444-8444-444444444444';

function enabledSync(overrides: Partial<LibraryProjectSyncMeta> = {}): LibraryProjectSyncMeta {
  return {
    enabled: true,
    syncedAt: 1_000,
    remoteRev: 1,
    lastError: null,
    replacedRemoteAt: null,
    ...overrides,
  };
}

function snapshotRef(id: string, overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title: `${id}.png`,
    width: 100,
    height: 80,
    layerCount: 2,
    thumbnail: null,
    addedAt: 1_500,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...overrides,
  };
}

function handleRef(id: string, overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title: `${id}.jpg`,
    width: 100,
    height: 80,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1_500,
    source: { kind: 'handle', handle: {} as FileSystemFileHandle },
    ...overrides,
  };
}

function makeProject(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'p1',
    name: 'Project one',
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [],
    ...overrides,
  };
}

function remoteDoc(id: string, overrides: Partial<RemoteDocumentMeta> = {}): RemoteDocumentMeta {
  const document: RemoteDocumentMeta = {
    id,
    title: `${id}.png`,
    width: 100,
    height: 80,
    layerCount: 2,
    addedAt: 1_500,
    kind: 'snapshot',
    archived: true,
    thumbnail: null,
    archive: {
      version: 'v2',
      path: `${ACCOUNT_ID}/v2/p1/${BACKUP_GENERATION}/55555555-5555-4555-8555-555555555555/${id}/${'a'.repeat(64)}.gimpshop`,
      sha256: 'a'.repeat(64),
      byteLength: 1,
    },
    ...overrides,
  };
  if (!document.archived || document.kind !== 'snapshot') delete document.archive;
  return document;
}

function makeRow(overrides: Partial<RemoteProjectRow> = {}): RemoteProjectRow {
  const row: RemoteProjectRow = {
    id: 'p1',
    name: 'Project one',
    notes: '',
    colorTag: null,
    createdAtMs: 1_000,
    updatedAtMs: 2_000,
    rev: 1,
    backupGeneration: BACKUP_GENERATION,
    documents: [],
    ...overrides,
  };
  return {
    ...row,
    documents: row.documents.map((document) => document.archive?.version === 'v2'
      ? {
          ...document,
          archive: {
            ...document.archive,
            path: document.archive.path.replace('/v2/p1/', `/v2/${row.id}/`),
          },
        }
      : document),
  };
}

function unreadableDescriptor(
  overrides: Partial<Omit<RemoteProjectRow, 'documents'>> = {},
): Extract<RemoteProjectDescriptor, { status: 'unreadable' }> {
  const { documents: _documents, ...header } = makeRow();
  return {
    status: 'unreadable',
    project: { ...header, ...overrides, reason: 'unreadable-documents' },
  };
}

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

function createFakeStore(projects: LibraryProject[] = []) {
  const accountId = ACCOUNT_ID;
  const incarnation = '22222222-2222-4222-8222-222222222222';
  const epoch = '33333333-3333-4333-8333-333333333333';
  const state = {
    projects: [...projects],
    remoteProjects: [] as RemoteProjectSummary[],
    syncBusy: {} as Record<string, string | undefined>,
    busyLog: [] as Array<[string, string | null]>,
    applied: [] as LibraryProject[],
    metaUpdates: [] as Array<[string, LibraryProjectSyncMeta | undefined]>,
    authorityLog: [] as Array<[string, boolean]>,
    operations: new Map<string, ProjectSyncOperationV2>(),
    writeReplays: new Map<string, ProjectSyncWriteReplayV2>(),
  };
  const fenceFor = (project: LibraryProject): ProjectSyncFenceV1 => ({
    projectId: project.id,
    projectIncarnation: incarnation,
    boundUserId: accountId,
    consentEpoch: epoch,
    projectUpdatedAt: project.updatedAt,
    expectedSync: project.sync,
  });
  const authorityFor = (projectId: string): ProjectSyncAuthorityStateV1 => {
    const project = state.projects.find((candidate) => candidate.id === projectId);
    if (!project) return { status: 'missing' };
    return project.sync?.enabled
      ? { status: 'enabled', project, fence: fenceFor(project) }
      : { status: 'local-only', project, reason: project.sync?.enabled === false ? 'disabled' : 'missing-consent' };
  };
  const applySync = (
    fence: ProjectSyncFenceV1,
    sync: LibraryProjectSyncMeta,
    enabled: boolean,
  ): ProjectSyncMutationResultV1 => {
    const project = state.projects.find((candidate) => candidate.id === fence.projectId);
    if (!project) return { status: 'missing' };
    if (project.updatedAt !== fence.projectUpdatedAt
      || JSON.stringify(project.sync) !== JSON.stringify(fence.expectedSync)) {
      return { status: 'conflict', project, reason: 'project-changed' };
    }
    const next = { ...project, sync };
    state.metaUpdates.push([project.id, sync]);
    state.projects = state.projects.map((candidate) => candidate.id === project.id ? next : candidate);
    return {
      status: 'changed',
      project: next,
      authority: {
        id: ['project-sync-consent-v1', project.id],
        version: 'project-sync-consent-v1',
        projectIncarnation: incarnation,
        boundUserId: accountId,
        consentEpoch: epoch,
        enabled,
      },
    };
  };
  const store: SyncEngineStore = {
    getProjects: () => state.projects,
    getRemoteProjects: () => state.remoteProjects,
    readAuthority: async (projectId) => authorityFor(projectId),
    beginConsent: async (projectId) => {
      const project = state.projects.find((candidate) => candidate.id === projectId);
      if (!project) return { status: 'missing' };
      const sync = enabledSync({ syncedAt: null, remoteRev: null });
      const next = { ...project, sync };
      state.projects = state.projects.map((candidate) => candidate.id === projectId ? next : candidate);
      return {
        status: 'changed',
        project: next,
        authority: {
          id: ['project-sync-consent-v1', projectId],
          version: 'project-sync-consent-v1',
          projectIncarnation: incarnation,
          boundUserId: accountId,
          consentEpoch: epoch,
          enabled: true,
        },
      };
    },
    disableConsent: async (fence, sync) => applySync(fence, sync, false),
    commitSyncMeta: async (fence, sync) => applySync(fence, sync, true),
    adoptRemote: async (fence, buildNext) => {
      const project = state.projects.find((candidate) => candidate.id === fence.projectId);
      if (!project) return { status: 'missing' };
      if (project.updatedAt !== fence.projectUpdatedAt) {
        return { status: 'conflict', project, reason: 'project-changed' };
      }
      const next = buildNext(project);
      state.applied.push(next);
      state.projects = [...state.projects.filter((candidate) => candidate.id !== next.id), next];
      return {
        status: 'changed',
        project: next,
        authority: {
          id: ['project-sync-consent-v1', project.id],
          version: 'project-sync-consent-v1',
          projectIncarnation: incarnation,
          boundUserId: accountId,
          consentEpoch: epoch,
          enabled: true,
        },
      };
    },
    installRemoteLocalOnly: async (project) => {
      const existing = state.projects.find((candidate) => candidate.id === project.id);
      if (existing) return { status: 'conflict', project: existing, reason: 'project-changed' };
      state.applied.push(project);
      state.projects.push(project);
      return { status: 'changed', project, authority: null };
    },
    readProjectIncarnation: async (projectId) => (
      state.projects.some((candidate) => candidate.id === projectId) ? incarnation : null
    ),
    readDisabledDeleteFence: async (projectId) => {
      const project = state.projects.find((candidate) => candidate.id === projectId);
      if (!project || project.sync?.enabled !== false) return null;
      return {
        mode: 'disabled-delete' as const,
        projectId,
        projectIncarnation: incarnation,
        boundUserId: accountId,
        consentEpoch: epoch,
        projectUpdatedAt: project.updatedAt,
        expectedSync: project.sync,
      };
    },
    readOperation: async (projectId) => state.operations.get(projectId) ?? null,
    readWriteReplay: async (projectId) => state.writeReplays.get(projectId) ?? null,
    commitDisabledSyncMeta: async (fence, sync) => applySync(fence, sync, false),
    reserveOperation: async (projectId, kind, requestFingerprint, fence, writeReplay) => {
      const existing = state.operations.get(projectId);
      if (existing) {
        if (writeReplay && existing.kind === 'write') state.writeReplays.set(projectId, {
          id: ['project-sync-write-replay-v2', projectId],
          version: 'project-sync-write-replay-v2',
          boundUserId: accountId,
          operationId: existing.operationId,
          projectUpdatedAt: writeReplay.projectUpdatedAt,
          request: writeReplay.request,
        });
        return existing.kind === kind && existing.requestFingerprint === requestFingerprint
          && existing.projectIncarnation === (fence?.projectIncarnation ?? null)
          && existing.consentEpoch === (fence?.consentEpoch ?? null)
          ? { status: 'ready' as const, operation: existing, reused: true }
          : { status: 'occupied' as const, operation: existing };
      }
      const operation: ProjectSyncOperationV2 = {
        id: ['project-sync-operation-v2', projectId],
        version: 'project-sync-operation-v2',
        projectIncarnation: fence?.projectIncarnation ?? null,
        boundUserId: accountId,
        consentEpoch: fence?.consentEpoch ?? null,
        operationId: `55555555-5555-4555-8555-${(state.operations.size + 1).toString().padStart(12, '0')}`,
        kind,
        requestFingerprint,
      };
      state.operations.set(projectId, operation);
      if (writeReplay && kind === 'write') state.writeReplays.set(projectId, {
        id: ['project-sync-write-replay-v2', projectId],
        version: 'project-sync-write-replay-v2',
        boundUserId: accountId,
        operationId: operation.operationId,
        projectUpdatedAt: writeReplay.projectUpdatedAt,
        request: writeReplay.request,
      });
      return { status: 'ready' as const, operation, reused: false };
    },
    clearOperation: async (projectId, operationId) => {
      const existing = state.operations.get(projectId);
      if (!existing || existing.operationId !== operationId) return false;
      state.operations.delete(projectId);
      state.writeReplays.delete(projectId);
      return true;
    },
    deleteLocalProject: async (projectId) => {
      state.projects = state.projects.filter((candidate) => candidate.id !== projectId);
    },
    publishAuthority: (authority) => {
      if (authority.status !== 'missing') {
        state.authorityLog.push([authority.project.id, authority.status === 'enabled']);
      }
    },
    publishMutation: (result) => {
      if (result.status !== 'missing') {
        state.projects = [...state.projects.filter((candidate) => candidate.id !== result.project.id), result.project];
        if (result.status !== 'conflict') {
          state.authorityLog.push([result.project.id, result.authority?.enabled === true]);
        }
      }
    },
    materializeRemotePendingDocument: async (projectId, documentId, saved, expectedIncarnation, onAttached) => {
      const project = state.projects.find((candidate) => candidate.id === projectId);
      const ref = project?.documents.find((candidate) => candidate.id === documentId);
      if (!project) return { status: 'missing' };
      if (expectedIncarnation !== incarnation) return { status: 'no-op', project };
      if (!ref || ref.source.kind !== 'placeholder' || ref.source.reason !== 'remote-pending') {
        return { status: 'no-op', project };
      }
      const next = {
        ...project,
        documents: project.documents.map((candidate) => candidate.id === documentId ? {
          ...candidate,
          source: {
            kind: 'snapshot' as const,
            tileDocumentId: saved.tileDocumentId,
            ...(saved.fidelity !== undefined ? { fidelity: saved.fidelity } : {}),
          },
          storageBytes: saved.estimatedBytes,
        } : candidate),
      };
      state.applied.push(next);
      state.projects = [...state.projects.filter((candidate) => candidate.id !== projectId), next];
      onAttached?.(saved.tileDocumentId);
      return { status: 'changed', project: next };
    },
    setRemoteProjects: (list) => {
      state.remoteProjects = list;
    },
    setSyncBusy: (id, label) => {
      state.busyLog.push([id, label]);
      if (label === null) delete state.syncBusy[id];
      else state.syncBusy[id] = label;
    },
  };
  return { store, state };
}

function createFakeApi(initialRows: RemoteProjectRow[] = []) {
  const rows = new Map<string, RemoteProjectRow>();
  for (const row of initialRows) rows.set(row.id, row);
  const objects = new Map<string, Uint8Array>();
  let revCounter = initialRows.reduce((max, row) => Math.max(max, row.rev), 0);
  const calls = {
    list: 0,
    fetch: [] as string[],
    upsert: [] as RemoteProjectRow[],
    deleteRemote: [] as string[],
    upload: [] as Array<[string, string]>,
    download: [] as Array<[string, string]>,
    remove: [] as Array<[string, string[]]>,
    begin: [] as BeginProjectBackupWriteV2[],
    deletes: [] as DeleteProjectBackupV2[],
  };
  const prepared = new Map<string, BeginProjectBackupWriteV2>();
  const api: ProjectSyncApi = {
    getProtocol: async () => ({
      protocolVersion: 2,
      legacyMutationsDenied: true,
      maxManifestItems: 64,
      maxObjectBytes: 52_428_800,
      prepareTtlSeconds: 900,
      idempotencyRetentionSeconds: 2_592_000,
    }),
    listRemote: async () => {
      calls.list += 1;
      return [...rows.values()].map((project): RemoteProjectDescriptor => ({ status: 'readable', project }));
    },
    fetchRemote: async (id) => {
      calls.fetch.push(id);
      const project = rows.get(id);
      return project ? { status: 'readable', project } : null;
    },
    downloadDocumentArchive: async (ref) => {
      const segments = ref.path.split('/');
      const projectId = segments[2] ?? segments[1] ?? '';
      const docId = segments[5] ?? segments[2] ?? '';
      calls.download.push([projectId, docId]);
      const bytes = objects.get(ref.path);
      if (!bytes) return new TextEncoder().encode(`archive:${projectId}/${docId}`);
      return bytes;
    },
    mutations: {
      beginWrite: async (request) => {
        calls.begin.push(request);
        prepared.set(request.operationId, request);
        return {
          outcome: 'ready' as const,
          operationId: request.operationId,
          target: request.expected ?? { generation: BACKUP_GENERATION, rev: 0, exists: false },
          expiresAt: '2030-01-01T00:00:00.000Z',
          uploads: request.manifest.map((item): PreparedUploadV2 => ({
            ...item,
            path: `${ACCOUNT_ID}/v2/${request.projectId}/${request.expected?.generation ?? BACKUP_GENERATION}/${request.operationId}/${item.documentId}/${item.sha256}.gimpshop`,
          })),
        };
      },
      uploadPreparedArchive: async (item, bytes) => {
        const segments = item.path.split('/');
        calls.upload.push([segments[2] ?? '', item.documentId]);
        objects.set(item.path, bytes);
      },
      commitWrite: async (operationId, write: RemoteProjectWriteV2) => {
        revCounter += 1;
        const request = prepared.get(operationId);
        const saved: RemoteProjectRow = {
          ...write,
          documents: [...write.documents],
          rev: revCounter,
          backupGeneration: request?.expected?.generation ?? BACKUP_GENERATION,
        };
        rows.set(write.id, saved);
        calls.upsert.push(saved);
        return {
          outcome: 'committed' as const,
          operationId,
          generation: saved.backupGeneration,
          rev: saved.rev,
          exists: true as const,
        };
      },
      abandonWrite: async (operationId) => ({ outcome: 'abandoned' as const, operationId, paths: [] }),
      deleteRemote: async (request) => {
        calls.deleteRemote.push(request.projectId);
        calls.deletes.push(request);
        const existing = rows.get(request.projectId);
        rows.delete(request.projectId);
        return {
          outcome: 'deleted' as const,
          operationId: request.operationId,
          generation: BACKUP_GENERATION,
          rev: request.expected.rev + 1,
          exists: false as const,
          cleanupPaths: existing?.documents.flatMap((document) => document.archive ? [document.archive.path] : []) ?? [],
        };
      },
      listCleanup: async () => [],
      removeCleanupObjects: async (paths) => {
        calls.remove.push(['cleanup', [...paths]]);
        for (const path of paths) objects.delete(path);
      },
      completeCleanup: async () => 'cleaned' as const,
    },
  };
  return { api, rows, objects, calls };
}

function createFakeSnapshots(opts: { missingTileIds?: Set<string>; savedFidelity?: 'editable' | 'flattened' } = {}) {
  const deleted: string[] = [];
  const saved: Array<{ documentId: string; estimatedBytes: number }> = [];
  let saveCounter = 0;
  const snapshots: SyncEngineSnapshots = {
    loadProjectDocumentSnapshot: async (tileId): Promise<LoadedProjectDocumentSnapshot | null> => {
      if (opts.missingTileIds?.has(tileId)) return null;
      return {
        document: { id: tileId, layers: [] } as unknown as Document,
        composite: {} as PixelBuffer,
        layerPixels: new Map(),
        maskPixels: new Map(),
      };
    },
    saveProjectDocumentSnapshotDetailed: async (): Promise<SavedProjectDocumentSnapshot> => {
      saveCounter += 1;
      const record = {
        tileDocumentId: `saved-tile-${saveCounter.toString()}`,
        estimatedBytes: 4_096,
        ...(opts.savedFidelity !== undefined ? { fidelity: opts.savedFidelity } : {}),
      };
      saved.push({ documentId: record.tileDocumentId, estimatedBytes: record.estimatedBytes });
      return record;
    },
    deleteProjectDocumentSnapshot: async (tileId) => {
      deleted.push(tileId);
    },
  };
  return { snapshots, deleted, saved };
}

function createFakeCodec(opts: {
  encodingFailureTileIds?: Set<string>;
  unwritableTileIds?: Set<string>;
  oversizedTileIds?: Set<string>;
} = {}) {
  const codec: SyncEngineCodec = {
    snapshotToSyncArchive: async (snapshot) => {
      const id = (snapshot.document as unknown as { id: string }).id;
      if (opts.oversizedTileIds?.has(id)) {
        throw new SyncArchiveTooLargeError(60 * 1024 * 1024, 50 * 1024 * 1024);
      }
      if (opts.unwritableTileIds?.has(id)) throw new DocumentFileRefusal('size', 'Nothing was saved.');
      if (opts.encodingFailureTileIds?.has(id)) throw new Error('corrupt pixels');
      return new TextEncoder().encode(`archive:${id}`);
    },
    syncArchiveToSnapshot: async (): Promise<SyncArchiveSnapshot> => ({
      document: { id: 'restored', layers: [] } as unknown as Document,
      composite: {} as PixelBuffer,
      layerPixels: new Map(),
      maskPixels: new Map(),
    }),
  };
  return codec;
}

interface HarnessOverrides {
  projects?: LibraryProject[];
  rows?: RemoteProjectRow[];
  oversizedTileIds?: Set<string>;
  encodingFailureTileIds?: Set<string>;
  unwritableTileIds?: Set<string>;
  missingTileIds?: Set<string>;
  savedFidelity?: 'editable' | 'flattened';
  debounceMs?: number;
}

function createHarness(overrides: HarnessOverrides = {}) {
  const { store, state } = createFakeStore(overrides.projects);
  const { api, calls, objects, rows } = createFakeApi(overrides.rows);
  const snapshotsFake = createFakeSnapshots({
    missingTileIds: overrides.missingTileIds,
    savedFidelity: overrides.savedFidelity,
  });
  const codec = createFakeCodec({
    encodingFailureTileIds: overrides.encodingFailureTileIds,
    unwritableTileIds: overrides.unwritableTileIds,
    oversizedTileIds: overrides.oversizedTileIds,
  });
  const engine = createSyncEngine({
    accountId: ACCOUNT_ID,
    api,
    store,
    codec,
    snapshots: snapshotsFake.snapshots,
    now: () => NOW,
    debounceMs: overrides.debounceMs,
  });
  return { engine, store, state, api, calls, objects, rows, snapshots: snapshotsFake };
}

/** Flushes queued microtasks so a fire-and-forget async chain settles. */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
}

/** Last element (the tsconfig lib target predates `Array.prototype.at`). */
function last<T>(items: readonly T[]): T | undefined {
  return items[items.length - 1];
}

// ---------------------------------------------------------------------------
// refresh()
// ---------------------------------------------------------------------------

describe('createSyncEngine — refresh', () => {
  it('surfaces a remote-only row as an "In cloud" summary', async () => {
    const { engine, state } = createHarness({
      rows: [makeRow({ id: 'remote-1', name: 'Cloud only', documents: [remoteDoc('d1', { thumbnail: 'data:thumb' })] })],
    });

    await engine.refresh();

    expect(state.remoteProjects).toEqual([{
      status: 'readable',
      id: 'remote-1',
      name: 'Cloud only',
      notes: '',
      colorTag: null,
      updatedAt: 2_000,
      documentCount: 1,
      thumbnail: 'data:thumb',
    }]);
  });

  it('surfaces malformed historical documents as delete-only without reconciling or uploading', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: 1 }) });
    const harness = createHarness({ projects: [local] });
    harness.api.listRemote = vi.fn(async () => [unreadableDescriptor({
      id: 'p1', name: 'Historical project', rev: 7,
    })]);

    await harness.engine.refresh();

    expect(harness.state.remoteProjects).toEqual([{
      status: 'unreadable',
      id: 'p1',
      name: 'Historical project',
      notes: '',
      colorTag: null,
      updatedAt: 2_000,
      reason: 'unreadable-documents',
    }]);
    expect(harness.state.applied).toEqual([]);
    expect(harness.calls.begin).toEqual([]);
    expect(harness.calls.upsert).toEqual([]);
    expect(harness.calls.deletes).toEqual([]);
  });

  it('does not surface a local project whose backup is off', async () => {
    const local = makeProject({ id: 'p1' });
    const { engine, state } = createHarness({ projects: [local], rows: [makeRow({ id: 'p1' })] });

    await engine.refresh();

    expect(state.remoteProjects).toEqual([]);
    expect(state.applied).toEqual([]);
    expect(state.metaUpdates).toEqual([]);
  });

  it('adopts the remote copy when it is newer (remote wins)', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync({ remoteRev: 1 }), documents: [snapshotRef('d1', { title: 'old title' })] });
    const row = makeRow({ id: 'p1', name: 'Renamed remotely', updatedAtMs: 9_000, rev: 4, colorTag: 'blue', documents: [remoteDoc('d1', { title: 'new title' })] });
    const { engine, state } = createHarness({ projects: [local], rows: [row] });

    await engine.refresh();

    expect(state.applied).toHaveLength(1);
    const merged = state.applied[0];
    expect(merged.name).toBe('Renamed remotely');
    expect(merged.updatedAt).toBe(9_000);
    expect(merged.colorTag).toBe('blue');
    // Kept the local snapshot source; adopted the remote title.
    expect(merged.documents[0].source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-d1' });
    expect(merged.documents[0].title).toBe('new title');
    expect(merged.sync).toMatchObject({ enabled: true, syncedAt: NOW, remoteRev: 4, lastError: null, replacedRemoteAt: null });
    expect(state.remoteProjects).toEqual([]);
  });

  it('schedules a push when the local copy is newer', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 9_000, sync: enabledSync({ remoteRev: 1 }) });
    const row = makeRow({ id: 'p1', updatedAtMs: 2_000, rev: 1 });
    const { engine, calls } = createHarness({ projects: [local], rows: [row] });

    await engine.refresh();
    await flush();

    expect(calls.upsert).toHaveLength(1);
  });

  it('flips a backup-enabled project to Local only when its remote row is gone', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync() });
    const { engine, state } = createHarness({ projects: [local], rows: [] });

    await engine.refresh();

    expect(state.metaUpdates).toEqual([['p1', {
      enabled: false,
      syncedAt: null,
      remoteRev: null,
      lastError: 'Cloud backup removed on another device',
      replacedRemoteAt: null,
      remoteCopyState: 'absent',
    }]]);
  });

  it('keeps Cloud backup on after a reload when the first backup failed', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null, syncedAt: null }) });
    const harness = createHarness({ projects: [local], rows: [] });
    harness.api.fetchRemote = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    await harness.engine.backupNow('p1');
    expect(last(harness.state.metaUpdates)?.[1]).toMatchObject({ enabled: true, lastError: 'Failed to fetch' });

    await harness.engine.refresh();

    expect(harness.state.metaUpdates.every(([, sync]) => sync?.enabled)).toBe(true);
    expect(last(harness.state.metaUpdates)?.[1]?.lastError).toBe('Failed to fetch');
  });

  // The steady clock stands for a backup confirmed in the same millisecond as the list read.
  it('keeps Cloud backup on when its first backup lands after the cloud list was read', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null, syncedAt: null }) });
    const harness = createHarness({ projects: [local], rows: [] });
    const list = harness.api.listRemote;
    harness.api.listRemote = vi.fn(async () => {
      const listed = await list();
      await harness.engine.backupNow('p1');
      return listed;
    });

    await harness.engine.refresh();

    expect(harness.calls.begin.length + harness.calls.upsert.length).toBeGreaterThan(0);
    expect(last(harness.state.metaUpdates)?.[1]).toMatchObject({ enabled: true, lastError: null });
  });
});

// ---------------------------------------------------------------------------
// backupNow() — last-write-wins
// ---------------------------------------------------------------------------

describe('createSyncEngine — backupNow', () => {
  it('does not adopt or overwrite an unreadable historical row', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: 1 }) });
    const harness = createHarness({ projects: [local] });
    harness.api.fetchRemote = vi.fn(async () => unreadableDescriptor({ id: 'p1', rev: 7 }));

    await harness.engine.backupNow('p1');

    expect(harness.calls.begin).toEqual([]);
    expect(harness.calls.upsert).toEqual([]);
    expect(last(harness.state.metaUpdates)?.[1]?.lastError).toContain('can only be deleted');
  });

  it('performs the first backup: uploads snapshot archives and upserts the row', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null, syncedAt: null }), documents: [snapshotRef('d1'), handleRef('d2')] });
    const { engine, state, calls } = createHarness({ projects: [local], rows: [] });

    await engine.backupNow('p1');

    // Only the snapshot-source doc uploads; the handle doc never leaves the device.
    expect(calls.upload).toEqual([['p1', 'd1']]);
    expect(calls.upsert).toHaveLength(1);
    const row = calls.upsert[0];
    expect(row.documents.find((d) => d.id === 'd1')?.archived).toBe(true);
    expect(row.documents.find((d) => d.id === 'd2')?.archived).toBe(false);
    expect(row.documents.find((d) => d.id === 'd2')?.kind).toBe('device-file');
    const lastMeta = last(state.metaUpdates);
    expect(lastMeta?.[1]).toMatchObject({ enabled: true, syncedAt: NOW, remoteRev: row.rev, lastError: null, replacedRemoteAt: null });
  });

  it('backs up the thumbnail itself when the local read names a stored thumbnail by reference', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const thumbnail = 'data:image/png;base64,AAAA';
    await saveProject(makeProject({ id: 'p1', documents: [snapshotRef('d1', { thumbnail })] }));
    const read = (await loadProject('p1'))!;
    expect(read.documents[0]?.thumbnail).not.toBe(thumbnail);
    const local = { ...read, sync: enabledSync({ remoteRev: null, syncedAt: null }) };
    const { engine, calls } = createHarness({ projects: [local], rows: [] });

    await engine.backupNow('p1');

    expect(calls.upsert[0]?.documents.find((d) => d.id === 'd1')?.thumbnail).toBe(thumbnail);
    vi.unstubAllGlobals();
  });

  it('does not re-upload a document already archived remotely', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 5_000, sync: enabledSync({ remoteRev: 2 }), documents: [snapshotRef('d1')] });
    const row = makeRow({ id: 'p1', updatedAtMs: 2_000, rev: 2, documents: [remoteDoc('d1', {
      archived: true,
      archive: {
        version: 'v2',
        path: `${ACCOUNT_ID}/v2/p1/${BACKUP_GENERATION}/55555555-5555-4555-8555-555555555555/d1/62a3de30cf532874874b3311ef2de50aebf2082d74e8d0668c7cbf2ad543c2be.gimpshop`,
        sha256: '62a3de30cf532874874b3311ef2de50aebf2082d74e8d0668c7cbf2ad543c2be',
        byteLength: 15,
      },
    })] });
    const { engine, calls } = createHarness({ projects: [local], rows: [row] });

    await engine.backupNow('p1');

    expect(calls.upload).toEqual([]);
    expect(calls.upsert).toHaveLength(1);
  });

  it('preserves an exact remote-pending archive during an unrelated metadata push', async () => {
    const remoteDocument = remoteDoc('pending');
    const local = makeProject({
      id: 'p1',
      name: 'Renamed project',
      updatedAt: 5_000,
      sync: enabledSync({ remoteRev: 1 }),
      documents: [{
        ...snapshotRef('pending'),
        source: { kind: 'placeholder', reason: 'remote-pending' },
      }],
    });
    const { engine, calls } = createHarness({
      projects: [local],
      rows: [makeRow({ id: 'p1', rev: 1, updatedAtMs: 4_000, documents: [remoteDocument] })],
    });

    await engine.backupNow('p1');

    expect(calls.upload).toEqual([]);
    expect(calls.upsert).toHaveLength(1);
    expect(calls.upsert[0]?.documents[0]?.archive).toEqual(remoteDocument.archive);
  });

  it('pulls instead of pushing when a rev drift reveals a newer remote', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync({ remoteRev: 1 }), documents: [snapshotRef('d1')] });
    const row = makeRow({ id: 'p1', updatedAtMs: 9_000, rev: 7, name: 'Newer remote', documents: [remoteDoc('d1')] });
    const { engine, state, calls } = createHarness({ projects: [local], rows: [row] });

    await engine.backupNow('p1');

    expect(calls.upsert).toEqual([]);
    expect(state.applied).toHaveLength(1);
    expect(state.applied[0].name).toBe('Newer remote');
    expect(state.applied[0].sync?.remoteRev).toBe(7);
  });

  it('overwrites and records "Cloud copy replaced" on a rev drift where local is newer', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 9_000, sync: enabledSync({ remoteRev: 1 }), documents: [snapshotRef('d1')] });
    const row = makeRow({ id: 'p1', updatedAtMs: 3_000, rev: 5, documents: [remoteDoc('d1', { archived: true })] });
    const { engine, state, calls } = createHarness({ projects: [local], rows: [row] });

    await engine.backupNow('p1');

    expect(calls.upsert).toHaveLength(1);
    expect(last(state.metaUpdates)?.[1]).toMatchObject({ replacedRemoteAt: NOW });
  });

  it('guards reentrancy: a concurrent backup for the same project is a no-op', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null }), documents: [snapshotRef('d1')] });
    const { engine, calls } = createHarness({ projects: [local], rows: [] });

    await Promise.all([engine.backupNow('p1'), engine.backupNow('p1')]);

    expect(calls.upsert).toHaveLength(1);
  });

  it('replays an edit that lands while the remote fetch is pending', async () => {
    const local = makeProject({
      id: 'p1',
      name: 'Before',
      sync: enabledSync({ remoteRev: null }),
    });
    const controlled = createFakeApi();
    let releaseFetch: ((row: RemoteProjectDescriptor | null) => void) | undefined;
    const firstFetch = new Promise<RemoteProjectDescriptor | null>((resolve) => { releaseFetch = resolve; });
    controlled.api.fetchRemote = vi.fn()
      .mockImplementationOnce(async () => firstFetch)
      .mockImplementation(async () => null);
    const fakeStore = createFakeStore([local]);
    const engine = createSyncEngine({
      accountId: '11111111-1111-4111-8111-111111111111',
      api: controlled.api,
      store: fakeStore.store,
      codec: createFakeCodec(),
      snapshots: createFakeSnapshots().snapshots,
      now: () => NOW,
    });

    const pending = engine.backupNow('p1');
    await Promise.resolve();
    fakeStore.state.projects = [{
      ...local,
      name: 'After',
      updatedAt: local.updatedAt + 1,
    }];
    releaseFetch!(null);
    await pending;

    expect(controlled.api.fetchRemote).toHaveBeenCalledTimes(2);
    expect(controlled.calls.upsert).toHaveLength(1);
    expect(controlled.calls.upsert[0]?.name).toBe('After');
  });

  it('starts no later request after synchronous auth invalidation', async () => {
    const local = makeProject({
      id: 'p1',
      sync: enabledSync({ remoteRev: null }),
      documents: [snapshotRef('d1')],
    });
    const controlled = createFakeApi();
    let releaseFetch: ((row: RemoteProjectDescriptor | null) => void) | undefined;
    controlled.api.fetchRemote = vi.fn(async () => new Promise<RemoteProjectDescriptor | null>((resolve) => {
      releaseFetch = resolve;
    }));
    const fakeStore = createFakeStore([local]);
    const engine = createSyncEngine({
      accountId: '11111111-1111-4111-8111-111111111111',
      api: controlled.api,
      store: fakeStore.store,
      codec: createFakeCodec(),
      snapshots: createFakeSnapshots().snapshots,
      now: () => NOW,
    });

    const pending = engine.backupNow('p1');
    await vi.waitFor(() => expect(controlled.api.fetchRemote).toHaveBeenCalledTimes(1));
    engine.invalidateForAuthChange();
    releaseFetch!(null);
    await pending;
    await engine.backupNow('p1');
    await engine.downloadRemoteProject('remote-after-auth');

    expect(controlled.api.fetchRemote).toHaveBeenCalledTimes(1);
    expect(controlled.calls.upload).toEqual([]);
    expect(controlled.calls.upsert).toEqual([]);
    expect(fakeStore.state.syncBusy).toEqual({});
  });

  it('records lastError without throwing when a push fails', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null }), documents: [snapshotRef('d1')] });
    const { engine, state, api } = createHarness({ projects: [local], rows: [] });
    if (!api.mutations) throw new Error('Expected the v2 mutation fake.');
    api.mutations.commitWrite = () => Promise.reject(new Error('network down'));

    await expect(engine.backupNow('p1')).resolves.toBeUndefined();

    expect(last(state.metaUpdates)?.[1]).toMatchObject({ enabled: true, lastError: 'network down' });
    // Busy label always cleared in the finally block.
    expect(state.syncBusy.p1).toBeUndefined();
  });

  it('stops reservation retry when durable storage reports an account mismatch', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null }), documents: [snapshotRef('d1')] });
    const apiHarness = createFakeApi();
    const fakeStore = createFakeStore([local]);
    fakeStore.store.reserveOperation = vi.fn(async () => ({
      status: 'conflict' as const,
      reason: 'account-mismatch' as const,
    }));
    fakeStore.store.clearOperation = vi.fn(async () => false);
    const engine = createSyncEngine({
      accountId: ACCOUNT_ID,
      api: apiHarness.api,
      store: fakeStore.store,
      codec: createFakeCodec(),
      snapshots: createFakeSnapshots().snapshots,
      now: () => NOW,
    });

    await expect(engine.backupNow(local.id)).resolves.toBeUndefined();

    expect(fakeStore.store.reserveOperation).toHaveBeenCalledTimes(1);
    expect(fakeStore.store.clearOperation).not.toHaveBeenCalled();
    expect(apiHarness.calls.begin).toEqual([]);
    expect(last(fakeStore.state.metaUpdates)?.[1]?.lastError).toBe('Cloud backup authority changed.');
  });

  it('replays the same durable write after the commit succeeds but its response is lost', async () => {
    const local = makeProject({
      id: 'p1',
      updatedAt: 9_000,
      sync: enabledSync({ remoteRev: 1, replacedRemoteAt: null }),
      documents: [snapshotRef('d1')],
    });
    const remote = makeRow({ id: 'p1', updatedAtMs: 2_000, rev: 4, documents: [] });
    const harness = createHarness({ projects: [local], rows: [remote] });
    if (!harness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    const originalBegin = harness.api.mutations.beginWrite;
    const originalCommit = harness.api.mutations.commitWrite;
    let committedFence: { generation: string; rev: number } | null = null;
    let committedRev = 0;
    harness.api.mutations.beginWrite = vi.fn(async (request) => {
      if (committedFence) {
        harness.calls.begin.push(request);
        return {
          outcome: 'committed' as const,
          operationId: request.operationId,
          generation: committedFence.generation,
          rev: committedFence.rev,
          exists: true as const,
        };
      }
      return originalBegin(request);
    });
    harness.api.mutations.commitWrite = vi.fn(async (operationId, write) => {
      const result = await originalCommit(operationId, write);
      if (result.outcome !== 'committed' && result.outcome !== 'current') {
        throw new Error('Expected the fake commit to succeed.');
      }
      committedFence = { generation: result.generation, rev: result.rev };
      committedRev = result.rev;
      throw new Error('commit response lost');
    });

    await harness.engine.backupNow('p1');
    expect(harness.state.operations.has('p1')).toBe(true);
    expect(harness.calls.upsert).toHaveLength(1);

    harness.engine.dispose();
    const reconstructed = createSyncEngine({
      accountId: ACCOUNT_ID,
      api: harness.api,
      store: harness.store,
      codec: createFakeCodec(),
      snapshots: createFakeSnapshots().snapshots,
      now: () => NOW,
    });
    await reconstructed.backupNow('p1');

    expect(harness.calls.begin).toHaveLength(2);
    expect(harness.calls.begin[1]?.operationId).toBe(harness.calls.begin[0]?.operationId);
    expect(harness.calls.begin[1]?.expected).toEqual({
      generation: remote.backupGeneration,
      rev: 4,
      exists: true,
    });
    expect(harness.calls.upsert).toHaveLength(1);
    expect(harness.state.operations.has('p1')).toBe(false);
    expect(last(harness.state.metaUpdates)?.[1]).toMatchObject({
      remoteRev: committedRev,
      lastError: null,
      replacedRemoteAt: NOW,
    });
  });

  it('replays the exact explicit-create request after its commit response is lost', async () => {
    const local = makeProject({
      id: 'p1',
      updatedAt: 9_000,
      sync: enabledSync({ remoteRev: null, replacedRemoteAt: null }),
      documents: [snapshotRef('d1')],
    });
    const harness = createHarness({ projects: [local], rows: [] });
    if (!harness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    const originalBegin = harness.api.mutations.beginWrite;
    const originalCommit = harness.api.mutations.commitWrite;
    let committedFence: { generation: string; rev: number } | null = null;
    harness.api.mutations.beginWrite = vi.fn(async (request) => {
      if (committedFence) {
        harness.calls.begin.push(request);
        return {
          outcome: 'current' as const,
          operationId: request.operationId,
          generation: committedFence.generation,
          rev: committedFence.rev,
          exists: true as const,
        };
      }
      return originalBegin(request);
    });
    harness.api.mutations.commitWrite = vi.fn(async (operationId, write) => {
      const result = await originalCommit(operationId, write);
      if (result.outcome !== 'committed' && result.outcome !== 'current') {
        throw new Error('Expected the fake commit to succeed.');
      }
      committedFence = { generation: result.generation, rev: result.rev };
      throw new Error('commit response lost');
    });

    await harness.engine.backupNow('p1');
    await harness.engine.backupNow('p1');

    expect(harness.calls.begin).toHaveLength(2);
    expect(harness.calls.begin[1]).toEqual(harness.calls.begin[0]);
    expect(harness.calls.begin[1]).toMatchObject({ expected: null, explicitCreate: true });
    expect(harness.calls.upsert).toHaveLength(1);
    expect(harness.state.operations.has('p1')).toBe(false);
    expect(last(harness.state.metaUpdates)?.[1]?.replacedRemoteAt).toBeNull();
  });

  it('recreates from a tombstone fence and replays a lost commit without a replacement notice', async () => {
    const local = makeProject({
      id: 'p1', updatedAt: 9_000,
      sync: enabledSync({ remoteRev: null, replacedRemoteAt: null }),
    });
    const harness = createHarness({ projects: [local], rows: [] });
    if (!harness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    const originalBegin = harness.api.mutations.beginWrite;
    const originalCommit = harness.api.mutations.commitWrite;
    let beginCount = 0;
    let committedRev = 0;
    harness.api.mutations.beginWrite = vi.fn(async (request) => {
      beginCount += 1;
      if (beginCount === 1) {
        harness.calls.begin.push(request);
        return {
          outcome: 'conflict' as const,
          operationId: request.operationId,
          current: { generation: BACKUP_GENERATION, rev: 6, exists: false },
          cleanupPaths: [],
        };
      }
      if (beginCount === 3) {
        harness.calls.begin.push(request);
        return {
          outcome: 'committed' as const,
          operationId: request.operationId,
          generation: BACKUP_GENERATION,
          rev: committedRev,
          exists: true as const,
        };
      }
      return originalBegin(request);
    });
    harness.api.mutations.commitWrite = vi.fn(async (operationId, write) => {
      const result = await originalCommit(operationId, write);
      if (result.outcome !== 'committed' && result.outcome !== 'current') {
        throw new Error('Expected the fake commit to succeed.');
      }
      committedRev = result.rev;
      throw new Error('commit response lost');
    });

    await harness.engine.backupNow('p1');
    expect(harness.state.operations.has('p1')).toBe(true);
    await harness.engine.backupNow('p1');

    expect(harness.calls.begin).toHaveLength(3);
    expect(harness.calls.begin[1]).toMatchObject({
      expected: { generation: BACKUP_GENERATION, rev: 6, exists: false },
      explicitCreate: true,
    });
    expect(harness.calls.begin[2]).toEqual(harness.calls.begin[1]);
    expect(harness.calls.upsert).toHaveLength(1);
    expect(last(harness.state.metaUpdates)?.[1]?.replacedRemoteAt).toBeNull();
  });

  it('starts no replay RPC when durable consent changes before the replay call', async () => {
    const local = makeProject({
      id: 'p1', updatedAt: 9_000,
      sync: enabledSync({ remoteRev: null }),
      documents: [snapshotRef('d1')],
    });
    const apiHarness = createFakeApi();
    const fakeStore = createFakeStore([local]);
    const operationId = '55555555-5555-4555-8555-000000000077';
    fakeStore.state.operations.set('p1', {
      id: ['project-sync-operation-v2', 'p1'], version: 'project-sync-operation-v2',
      projectIncarnation: '22222222-2222-4222-8222-222222222222',
      boundUserId: ACCOUNT_ID, consentEpoch: '33333333-3333-4333-8333-333333333333',
      operationId, kind: 'write', requestFingerprint: 'f'.repeat(64),
    });
    const replay: ProjectSyncWriteReplayV2 = {
      id: ['project-sync-write-replay-v2', 'p1'], version: 'project-sync-write-replay-v2',
      boundUserId: ACCOUNT_ID, operationId, projectUpdatedAt: local.updatedAt,
      request: {
        version: 'project-backup-write-v2', projectId: 'p1', expected: null,
        explicitCreate: true, manifest: [],
      },
    };
    let releaseReplay: (() => void) | undefined;
    fakeStore.store.readWriteReplay = vi.fn(async () => {
      await new Promise<void>((resolve) => { releaseReplay = resolve; });
      return replay;
    });
    const engine = createSyncEngine({
      accountId: ACCOUNT_ID, api: apiHarness.api, store: fakeStore.store,
      codec: createFakeCodec(), snapshots: createFakeSnapshots().snapshots, now: () => NOW,
    });

    const pending = engine.backupNow('p1');
    await vi.waitFor(() => expect(fakeStore.store.readWriteReplay).toHaveBeenCalledTimes(1));
    fakeStore.state.projects = fakeStore.state.projects.map((project) => ({
      ...project,
      sync: { ...project.sync!, enabled: false },
    }));
    releaseReplay!();
    await pending;

    expect(apiHarness.calls.begin).toEqual([]);
    expect(apiHarness.calls.fetch).toEqual([]);
  });

  it('does not publish replay success after invalidation while clearing its operation', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 9_000, sync: enabledSync({ remoteRev: null }) });
    const apiHarness = createFakeApi();
    const fakeStore = createFakeStore([local]);
    const operationId = '55555555-5555-4555-8555-000000000078';
    fakeStore.state.operations.set('p1', {
      id: ['project-sync-operation-v2', 'p1'], version: 'project-sync-operation-v2',
      projectIncarnation: '22222222-2222-4222-8222-222222222222', boundUserId: ACCOUNT_ID,
      consentEpoch: '33333333-3333-4333-8333-333333333333', operationId,
      kind: 'write', requestFingerprint: 'f'.repeat(64),
    });
    fakeStore.state.writeReplays.set('p1', {
      id: ['project-sync-write-replay-v2', 'p1'], version: 'project-sync-write-replay-v2',
      boundUserId: ACCOUNT_ID, operationId, projectUpdatedAt: local.updatedAt,
      request: {
        version: 'project-backup-write-v2', projectId: 'p1', expected: null,
        explicitCreate: true, manifest: [],
      },
    });
    if (!apiHarness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    apiHarness.api.mutations.beginWrite = vi.fn(async () => ({
      outcome: 'current' as const, operationId,
      generation: BACKUP_GENERATION, rev: 1, exists: true as const,
    }));
    let releaseClear: (() => void) | undefined;
    fakeStore.store.clearOperation = vi.fn(async () => {
      await new Promise<void>((resolve) => { releaseClear = resolve; });
      return true;
    });
    const engine = createSyncEngine({
      accountId: ACCOUNT_ID, api: apiHarness.api, store: fakeStore.store,
      codec: createFakeCodec(), snapshots: createFakeSnapshots().snapshots, now: () => NOW,
    });

    const pending = engine.backupNow('p1');
    await vi.waitFor(() => expect(fakeStore.store.clearOperation).toHaveBeenCalledTimes(1));
    engine.invalidateForAuthChange();
    releaseClear!();
    await pending;

    expect(fakeStore.state.metaUpdates).toEqual([]);
  });

  it('retires a replay whose server operation is missing without starting cleanup completion', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 9_000, sync: enabledSync({ remoteRev: null }) });
    const apiHarness = createFakeApi();
    const fakeStore = createFakeStore([local]);
    const operationId = '55555555-5555-4555-8555-000000000080';
    fakeStore.state.operations.set('p1', {
      id: ['project-sync-operation-v2', 'p1'], version: 'project-sync-operation-v2',
      projectIncarnation: '22222222-2222-4222-8222-222222222222', boundUserId: ACCOUNT_ID,
      consentEpoch: '33333333-3333-4333-8333-333333333333', operationId,
      kind: 'write', requestFingerprint: 'f'.repeat(64),
    });
    fakeStore.state.writeReplays.set('p1', {
      id: ['project-sync-write-replay-v2', 'p1'], version: 'project-sync-write-replay-v2',
      boundUserId: ACCOUNT_ID, operationId, projectUpdatedAt: local.updatedAt,
      request: {
        version: 'project-backup-write-v2', projectId: 'p1', expected: null,
        explicitCreate: true, manifest: [],
      },
    });
    if (!apiHarness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    apiHarness.api.mutations.beginWrite = vi.fn(async () => ({
      outcome: 'operation_mismatch' as const, operationId,
    }));
    apiHarness.api.mutations.completeCleanup = vi.fn(async () => 'operation_mismatch' as const);
    const engine = createSyncEngine({
      accountId: ACCOUNT_ID, api: apiHarness.api, store: fakeStore.store,
      codec: createFakeCodec(), snapshots: createFakeSnapshots().snapshots, now: () => NOW,
    });

    await engine.backupNow('p1');

    expect(fakeStore.state.operations.has('p1')).toBe(false);
    expect(apiHarness.api.mutations.completeCleanup).not.toHaveBeenCalled();
    expect(apiHarness.calls.fetch).toEqual([]);
  });

  it('retires a local reservation when the server never inserted its operation', async () => {
    const local = makeProject({ id: 'p1', name: 'Changed metadata', sync: enabledSync({ remoteRev: null }) });
    const apiHarness = createFakeApi();
    if (!apiHarness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    apiHarness.api.mutations.abandonWrite = vi.fn(async (operationId) => ({
      outcome: 'operation_mismatch' as const,
      operationId,
      paths: [],
    }));
    apiHarness.api.mutations.completeCleanup = vi.fn(async () => 'cleaned' as const);
    const fakeStore = createFakeStore([local]);
    fakeStore.state.operations.set('p1', {
      id: ['project-sync-operation-v2', 'p1'],
      version: 'project-sync-operation-v2',
      projectIncarnation: '22222222-2222-4222-8222-222222222222',
      boundUserId: ACCOUNT_ID,
      consentEpoch: '33333333-3333-4333-8333-333333333333',
      operationId: '55555555-5555-4555-8555-000000000099',
      kind: 'write',
      requestFingerprint: '0'.repeat(64),
    });
    const engine = createSyncEngine({
      accountId: ACCOUNT_ID,
      api: apiHarness.api,
      store: fakeStore.store,
      codec: createFakeCodec(),
      snapshots: createFakeSnapshots().snapshots,
      now: () => NOW,
    });

    await engine.backupNow('p1');

    expect(apiHarness.api.mutations.abandonWrite).toHaveBeenCalledTimes(1);
    expect(apiHarness.api.mutations.completeCleanup).not.toHaveBeenCalled();
    expect(apiHarness.calls.upsert).toHaveLength(1);
  });

  it('preserves the actionable cause when a required snapshot archive is oversized', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null }), documents: [snapshotRef('big'), snapshotRef('ok')] });
    const { engine, state, calls } = createHarness({
      projects: [local],
      rows: [],
      oversizedTileIds: new Set(['tile-big']),
    });

    await engine.backupNow('p1');

    expect(calls.upload).toEqual([]);
    expect(calls.upsert).toHaveLength(0);
    expect(last(state.metaUpdates)?.[1]).toMatchObject({
      lastError: syncArchiveTooLargeErrorText('big.png', 60 * 1024 * 1024, 50 * 1024 * 1024),
    });
  });

  it('says a photo no file could hold is too large, and uploads nothing', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null }), documents: [snapshotRef('huge')] });
    const { engine, state, calls } = createHarness({ projects: [local], rows: [], unwritableTileIds: new Set(['tile-huge']) });

    await engine.backupNow('p1');

    expect(calls.begin).toEqual([]);
    expect(calls.upload).toEqual([]);
    expect(last(state.metaUpdates)?.[1]).toMatchObject({ lastError: '“huge.png” is too large to back up.' });
  });

  it.each([false, true])('says a project has more photos than the service takes and sends nothing (older copy: %s)', async (hasOlderCopy) => {
    const documents = Array.from({ length: MAX_REMOTE_DOCUMENTS + 1 }, (_, index) => snapshotRef(`d${index}`));
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: hasOlderCopy ? 1 : null }), documents });
    const { engine, state, calls } = createHarness({
      projects: [local],
      rows: hasOlderCopy ? [makeRow({ id: 'p1', updatedAtMs: 1_900, documents: [remoteDoc('d0')] })] : [],
    });

    await engine.backupNow('p1');

    expect(calls.fetch).toEqual(['p1']);
    expect([calls.begin, calls.upload, calls.upsert]).toEqual([[], [], []]);
    expect(last(state.metaUpdates)?.[1]).toMatchObject({
      enabled: true,
      lastError: syncTooManyPhotosErrorText(documents.length, MAX_REMOTE_DOCUMENTS, hasOlderCopy),
    });
    expect(engine.backupRefusal?.(local)).toBe(syncTooManyPhotosErrorText(documents.length, MAX_REMOTE_DOCUMENTS, false));
    expect(engine.backupRefusal?.({ ...local, documents: documents.slice(1) })).toBeNull();
  });

  it('keeps unknown archive encoding failures generic', async () => {
    const local = makeProject({
      id: 'p1', sync: enabledSync({ remoteRev: null }), documents: [snapshotRef('corrupt')],
    });
    const { engine, state, calls } = createHarness({
      projects: [local],
      rows: [],
      encodingFailureTileIds: new Set(['tile-corrupt']),
    });

    await engine.backupNow('p1');

    expect(calls.begin).toEqual([]);
    expect(calls.upload).toEqual([]);
    expect(last(state.metaUpdates)?.[1]).toMatchObject({
      lastError: '“corrupt.png” could not be encoded for backup.',
    });
  });

  it('does not advance remote metadata when a required snapshot is missing', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 5_000, sync: enabledSync(), documents: [snapshotRef('changed', {
      width: 640,
      height: 480,
    })] });
    const prior = makeRow({ id: 'p1', updatedAtMs: 4_000, documents: [remoteDoc('changed', {
      width: 100,
      height: 80,
    })] });
    const { engine, state, calls, rows } = createHarness({
      projects: [local],
      rows: [prior],
      missingTileIds: new Set(['tile-changed']),
    });

    await engine.backupNow('p1');

    expect(calls.begin).toEqual([]);
    expect(calls.upsert).toEqual([]);
    expect(rows.get('p1')?.documents[0]).toMatchObject({ width: 100, height: 80 });
    expect(last(state.metaUpdates)?.[1]?.lastError).toBe('“changed.png” could not be read for backup.');
  });
});

// ---------------------------------------------------------------------------
// Document reconcile
// ---------------------------------------------------------------------------

describe('createSyncEngine — document reconcile', () => {
  it('creates a downloadable placeholder for a remote-only archived doc', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync(), documents: [] });
    const row = makeRow({ id: 'p1', updatedAtMs: 9_000, rev: 2, documents: [remoteDoc('d1', { archived: true })] });
    const { engine, state } = createHarness({ projects: [local], rows: [row] });

    await engine.refresh();

    expect(state.applied[0].documents[0].source).toEqual({ kind: 'placeholder', reason: 'remote-pending' });
  });

  it('creates an on-another-device placeholder for a remote-only device-file doc', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync(), documents: [] });
    const row = makeRow({ id: 'p1', updatedAtMs: 9_000, rev: 2, documents: [remoteDoc('d1', { kind: 'device-file', archived: false })] });
    const { engine, state } = createHarness({ projects: [local], rows: [row] });

    await engine.refresh();

    expect(state.applied[0].documents[0].source).toEqual({ kind: 'placeholder', reason: 'remote-handle' });
  });

  it('drops a local snapshot ref absent remotely without directly deleting tiles', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync({
      acknowledgedDocuments: [{ id: 'keep', tileDocumentId: 'tile-keep' }, { id: 'gone', tileDocumentId: 'tile-gone' }],
    }), documents: [snapshotRef('keep'), snapshotRef('gone')] });
    const row = makeRow({ id: 'p1', updatedAtMs: 9_000, rev: 2, documents: [remoteDoc('keep')] });
    const { engine, state, snapshots } = createHarness({ projects: [local], rows: [row] });

    await engine.refresh();

    expect(state.applied[0].documents.map((d) => d.id)).toEqual(['keep']);
    // The real store's integrity-aware replacement journals the dropped head
    // and versions atomically. The sync engine must never bypass that fence.
    expect(snapshots.deleted).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// enable / disable
// ---------------------------------------------------------------------------

describe('createSyncEngine — enable/disable', () => {
  it('enableBackup creates authority before pushing and publishes the durable success', async () => {
    const local = makeProject({ id: 'p1', documents: [snapshotRef('d1')] });
    const { engine, state, calls } = createHarness({ projects: [local], rows: [] });

    await engine.enableBackup('p1');

    expect(state.authorityLog).toContainEqual(['p1', true]);
    expect(last(state.metaUpdates)).toEqual(['p1', {
      enabled: true,
      syncedAt: NOW,
      remoteRev: 1,
      lastError: null,
      replacedRemoteAt: null,
      acknowledgedDocuments: [{ id: 'd1', tileDocumentId: 'tile-d1' }],
    }]);
    expect(calls.upsert).toHaveLength(1);
  });

  it('disableBackup without deleteRemote leaves the cloud copy intact', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('d1')] });
    const { engine, state, calls } = createHarness({ projects: [local], rows: [makeRow({ id: 'p1' })] });

    await engine.disableBackup('p1', { deleteRemote: false });

    expect(calls.deleteRemote).toEqual([]);
    expect(calls.remove).toEqual([]);
    expect(calls.begin).toEqual([]);
    expect(calls.upload).toEqual([]);
    expect(calls.upsert).toEqual([]);
    expect(last(state.metaUpdates)).toEqual(['p1', {
      enabled: false,
      syncedAt: null,
      remoteRev: null,
      lastError: null,
      replacedRemoteAt: null,
      remoteCopyState: 'retained',
    }]);
  });

  it('deletes a retained copy through the exact disabled-consent fence', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync() });
    const harness = createHarness({ projects: [local], rows: [makeRow({ id: 'p1' })] });

    await harness.engine.disableBackup('p1', { deleteRemote: false });
    await harness.engine.disableBackup('p1', { deleteRemote: true });

    expect(harness.calls.deleteRemote).toEqual(['p1']);
    expect(last(harness.state.metaUpdates)?.[1]).toMatchObject({
      enabled: false,
      lastError: null,
      remoteCopyState: 'absent',
    });
  });

  it('keeps retained-copy deletion pending after failure and retries it durably', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync() });
    const harness = createHarness({ projects: [local], rows: [makeRow({ id: 'p1' })] });
    if (!harness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    const deleteRemote = harness.api.mutations.deleteRemote;
    harness.api.mutations.deleteRemote = vi.fn(async () => { throw new Error('offline'); });

    await expect(harness.engine.disableBackup('p1', { deleteRemote: true })).rejects.toThrow('offline');
    expect(last(harness.state.metaUpdates)?.[1]).toMatchObject({
      remoteCopyState: 'delete-pending',
      lastError: 'Cloud copy deletion failed: offline',
    });

    harness.api.mutations.deleteRemote = deleteRemote;
    await harness.engine.disableBackup('p1', { deleteRemote: true });

    expect(last(harness.state.metaUpdates)?.[1]).toMatchObject({
      remoteCopyState: 'absent',
      lastError: null,
    });
  });

  it('reconciles a retained copy to absent when the current account inventory no longer contains it', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync() });
    const harness = createHarness({ projects: [local], rows: [makeRow({ id: 'p1' })] });

    await harness.engine.disableBackup('p1', { deleteRemote: false });
    harness.rows.delete('p1');
    await harness.engine.refresh();

    expect(last(harness.state.metaUpdates)?.[1]).toMatchObject({ remoteCopyState: 'absent' });
  });

  it('disableBackup with deleteRemote removes the row and its objects', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('d1'), handleRef('d2')] });
    const { engine, calls } = createHarness({ projects: [local], rows: [makeRow({ id: 'p1' })] });

    await engine.disableBackup('p1', { deleteRemote: true });

    expect(calls.deleteRemote).toEqual(['p1']);
    expect(calls.remove).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// download
// ---------------------------------------------------------------------------

describe('createSyncEngine — download', () => {
  it('refuses to materialize a delete-only historical descriptor', async () => {
    const harness = createHarness();
    harness.api.fetchRemote = vi.fn(async () => unreadableDescriptor({ id: 'legacy-bad' }));

    await expect(harness.engine.downloadRemoteProject('legacy-bad')).rejects.toThrow('can only be deleted');

    expect(harness.snapshots.saved).toEqual([]);
    expect(harness.state.applied).toEqual([]);
    expect(harness.calls.download).toEqual([]);
  });

  it('materializes a remote project, reconstructing archived docs and stubbing device-file docs', async () => {
    const row = makeRow({
      id: 'remote-1',
      name: 'From cloud',
      updatedAtMs: 7_000,
      rev: 3,
      colorTag: 'green',
      documents: [remoteDoc('a', { archived: true }), remoteDoc('b', { kind: 'device-file', archived: false })],
    });
    const { engine, state, calls, objects } = createHarness({ rows: [row] });
    objects.set('remote-1/a', new TextEncoder().encode('archive:a'));
    state.remoteProjects = [{ status: 'readable', id: 'remote-1', name: 'From cloud', notes: '', colorTag: 'green', updatedAt: 7_000, documentCount: 2, thumbnail: null }];

    await engine.downloadRemoteProject('remote-1');

    expect(calls.download).toEqual([['remote-1', 'a']]);
    const project = last(state.applied)!;
    expect(project.id).toBe('remote-1');
    expect(project.colorTag).toBe('green');
    expect(project.documents[0].source).toEqual({ kind: 'snapshot', tileDocumentId: 'saved-tile-1' });
    expect(project.documents[0].storageBytes).toBe(4_096);
    expect(project.documents[1].source).toEqual({ kind: 'placeholder', reason: 'remote-handle' });
    expect(project.sync).toBeUndefined();
    expect(state.authorityLog).toContainEqual(['remote-1', false]);
    // Dropped from the "In cloud" cache once it has a local mirror.
    expect(state.remoteProjects).toEqual([]);
  });

  it('downloadRemoteDocument replaces one placeholder without bumping updatedAt', async () => {
    const local = makeProject({
      id: 'p1',
      updatedAt: 4_242,
      sync: enabledSync(),
      documents: [snapshotRef('a'), { ...snapshotRef('b'), source: { kind: 'placeholder', reason: 'remote-pending' } }],
    });
    const { engine, state } = createHarness({
      projects: [local],
      rows: [makeRow({ id: 'p1', documents: [remoteDoc('b')] })],
    });

    await engine.downloadRemoteDocument('p1', 'b');

    const project = last(state.applied)!;
    expect(project.updatedAt).toBe(4_242);
    expect(project.documents[1].source).toEqual({ kind: 'snapshot', tileDocumentId: 'saved-tile-1' });
    expect(project.documents[1].storageBytes).toBe(4_096);
  });

  it('preserves the authoritative fidelity returned while materializing cloud snapshots', async () => {
    const row = makeRow({
      id: 'remote-1',
      documents: [remoteDoc('a', { archived: true })],
    });
    const { engine, state, objects } = createHarness({ rows: [row], savedFidelity: 'flattened' });
    objects.set('remote-1/a', new TextEncoder().encode('archive:a'));

    await engine.downloadRemoteProject('remote-1');

    expect(last(state.applied)?.documents[0]?.source).toEqual({
      kind: 'snapshot',
      tileDocumentId: 'saved-tile-1',
      fidelity: 'flattened',
    });
  });

  it('preserves the authoritative fidelity returned while replacing one remote placeholder', async () => {
    const local = makeProject({
      id: 'p1',
      sync: enabledSync(),
      documents: [{ ...snapshotRef('b'), source: { kind: 'placeholder', reason: 'remote-pending' } }],
    });
    const { engine, state } = createHarness({
      projects: [local],
      rows: [makeRow({ id: 'p1', documents: [remoteDoc('b')] })],
      savedFidelity: 'editable',
    });

    await engine.downloadRemoteDocument('p1', 'b');

    expect(last(state.applied)?.documents[0]?.source).toEqual({
      kind: 'snapshot',
      tileDocumentId: 'saved-tile-1',
      fidelity: 'editable',
    });
  });

  it('does not resurrect a document removed while its archive download is pending', async () => {
    const local = makeProject({
      id: 'p1',
      sync: enabledSync(),
      documents: [snapshotRef('a'), { ...snapshotRef('b'), source: { kind: 'placeholder', reason: 'remote-pending' } }],
    });
    let releaseArchive: ((bytes: Uint8Array) => void) | undefined;
    const archive = new Promise<Uint8Array>((resolve) => { releaseArchive = resolve; });
    // Build a focused harness with a controlled archive promise instead of a
    // timing-dependent mock delay.
    const controlled = createFakeApi([makeRow({ id: 'p1', documents: [remoteDoc('b')] })]);
    controlled.api.downloadDocumentArchive = async () => archive;
    const fakeStore = createFakeStore([local]);
    const fakeSnapshots = createFakeSnapshots();
    const controlledEngine = createSyncEngine({
      accountId: '11111111-1111-4111-8111-111111111111',
      api: controlled.api,
      store: fakeStore.store,
      codec: createFakeCodec(),
      snapshots: fakeSnapshots.snapshots,
      now: () => NOW,
    });

    const pending = controlledEngine.downloadRemoteDocument('p1', 'b');
    fakeStore.state.projects = [{ ...local, name: 'Renamed while downloading', documents: [snapshotRef('a')] }];
    releaseArchive!(new TextEncoder().encode('archive:p1/b'));
    await pending;

    expect(fakeStore.state.projects).toEqual([{ ...local, name: 'Renamed while downloading', documents: [snapshotRef('a')], sync: expect.objectContaining({ lastError: expect.stringContaining('removed') }) }]);
    expect(fakeStore.state.applied).toEqual([]);
    expect(fakeSnapshots.deleted).toEqual(['saved-tile-1']);
  });

  it('downloadRemoteDocument ignores a device-file placeholder', async () => {
    const local = makeProject({
      id: 'p1',
      sync: enabledSync(),
      documents: [{ ...snapshotRef('b'), source: { kind: 'placeholder', reason: 'remote-handle' } }],
    });
    const { engine, state, calls } = createHarness({ projects: [local], rows: [] });

    await engine.downloadRemoteDocument('p1', 'b');

    expect(calls.download).toEqual([]);
    expect(state.applied).toEqual([]);
  });

  it('returns exact durable attachment proof from reviewed recovery', async () => {
    const local = makeProject({ id: 'p1', documents: [snapshotRef('b', {
      source: { kind: 'placeholder', reason: 'remote-pending' },
    })] });
    const harness = createHarness({ projects: [local], rows: [makeRow({ id: 'p1', documents: [remoteDoc('b')] })] });
    await expect(harness.engine.recoverRemoteDocument('p1', 'b')).resolves.toEqual({ status: 'confirmed', tileDocumentId: 'saved-tile-1' });
    expect(last(harness.state.applied)?.documents[0].source).toEqual({ kind: 'snapshot', tileDocumentId: 'saved-tile-1' });
    expect(harness.snapshots.deleted).toEqual([]);
    expect(harness.calls.upload).toEqual([]);
    expect(harness.state.syncBusy).toEqual({});
  });

  it('retains attached tiles and reports uncertainty when cache notification throws after attachment', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('b', {
      source: { kind: 'placeholder', reason: 'remote-pending' },
    })] });
    const harness = createHarness({ projects: [local], rows: [makeRow({ id: 'p1', documents: [remoteDoc('b')] })] });
    const attach = harness.store.materializeRemotePendingDocument;
    harness.store.materializeRemotePendingDocument = async (...args) => {
      await attach(...args);
      throw new Error('cache subscriber failed after commit');
    };
    await expect(harness.engine.recoverRemoteDocument('p1', 'b')).resolves.toEqual({ status: 'uncertain', tileDocumentId: 'saved-tile-1' });
    expect(last(harness.state.applied)?.documents[0].source).toEqual({ kind: 'snapshot', tileDocumentId: 'saved-tile-1' });
    expect(harness.snapshots.deleted).toEqual([]);
    expect(harness.state.syncBusy).toEqual({});
  });

  it('retains potentially attached tiles when attachment settlement has no durable proof', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('b', {
      source: { kind: 'placeholder', reason: 'remote-pending' },
    })] });
    const harness = createHarness({ projects: [local], rows: [makeRow({ id: 'p1', documents: [remoteDoc('b')] })] });
    harness.store.materializeRemotePendingDocument = async () => { throw new Error('transaction settlement unavailable'); };
    await expect(harness.engine.recoverRemoteDocument('p1', 'b')).resolves.toEqual({ status: 'uncertain' });
    expect(harness.snapshots.deleted).toEqual([]);
    expect(harness.state.applied).toEqual([]);
    expect(harness.state.syncBusy).toEqual({});
  });

  it('cleans temporary tiles only after confirmed materialization refusal', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('b', {
      source: { kind: 'placeholder', reason: 'remote-pending' },
    })] });
    const harness = createHarness({ projects: [local], rows: [makeRow({ id: 'p1', documents: [remoteDoc('b')] })] });
    harness.store.materializeRemotePendingDocument = async () => ({ status: 'no-op', project: local });
    await expect(harness.engine.recoverRemoteDocument('p1', 'b')).resolves.toEqual({ status: 'refused' });
    expect(harness.snapshots.deleted).toEqual(['saved-tile-1']);
    expect(harness.state.applied).toEqual([]);
    expect(harness.state.syncBusy).toEqual({});
  });

  it('returns a pre-attachment failure without mutation or upload', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('b', {
      source: { kind: 'placeholder', reason: 'remote-pending' },
    })] });
    const harness = createHarness({ projects: [local], rows: [makeRow({ id: 'p1', documents: [remoteDoc('b')] })] });
    harness.api.downloadDocumentArchive = async () => { throw new Error('offline'); };
    await expect(harness.engine.recoverRemoteDocument('p1', 'b')).resolves.toEqual({ status: 'failed', reason: 'offline' });
    expect(harness.snapshots.saved).toEqual([]);
    expect(harness.snapshots.deleted).toEqual([]);
    expect(harness.state.applied).toEqual([]);
    expect(harness.calls.upload).toEqual([]);
    expect(harness.state.syncBusy).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// deleteRemoteProject
// ---------------------------------------------------------------------------

describe('createSyncEngine — deleteRemoteProject', () => {
  it('removes an unreadable summary after deleting through matching enabled local authority', async () => {
    const local = makeProject({ id: 'legacy-bad', sync: enabledSync({ remoteRev: 9 }) });
    const harness = createHarness({ projects: [local] });
    const descriptor = unreadableDescriptor({ id: 'legacy-bad', rev: 9 });
    harness.api.fetchRemote = vi.fn(async () => descriptor);
    harness.state.remoteProjects = [{
      status: 'unreadable', id: 'legacy-bad', name: descriptor.project.name,
      notes: '', colorTag: null, updatedAt: descriptor.project.updatedAtMs,
      reason: 'unreadable-documents',
    }];

    await harness.engine.deleteRemoteProject('legacy-bad');

    expect(harness.calls.deleteRemote).toEqual(['legacy-bad']);
    expect(harness.state.remoteProjects).toEqual([]);
    expect(harness.state.projects[0]?.sync?.enabled).toBe(false);
  });

  it('deletes an unreadable historical row with its exact v2 fence and retries the same operation', async () => {
    const harness = createHarness();
    const descriptor = unreadableDescriptor({ id: 'legacy-bad', rev: 9 });
    harness.api.fetchRemote = vi.fn(async () => descriptor);
    if (!harness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    const originalDelete = harness.api.mutations.deleteRemote;
    const requests: DeleteProjectBackupV2[] = [];
    harness.api.mutations.deleteRemote = vi.fn(async (request) => {
      requests.push(request);
      if (requests.length === 1) throw new Error('delete unavailable');
      return originalDelete(request);
    });

    await expect(harness.engine.deleteRemoteProject('legacy-bad')).rejects.toThrow('delete unavailable');
    expect(harness.state.operations.has('legacy-bad')).toBe(true);

    await harness.engine.deleteRemoteProject('legacy-bad');

    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[0]).toMatchObject({
      projectId: 'legacy-bad',
      expected: { generation: BACKUP_GENERATION, rev: 9, exists: true },
    });
    expect(harness.state.operations.has('legacy-bad')).toBe(false);
  });

  it('deletes the row and archived objects and drops the summary', async () => {
    const row = makeRow({ id: 'remote-1', documents: [remoteDoc('a', { archived: true }), remoteDoc('b', { kind: 'device-file', archived: false })] });
    const { engine, state, calls } = createHarness({ rows: [row] });
    state.remoteProjects = [{ status: 'readable', id: 'remote-1', name: 'x', notes: '', colorTag: null, updatedAt: 1, documentCount: 2, thumbnail: null }];

    await engine.deleteRemoteProject('remote-1');

    expect(calls.deleteRemote).toEqual(['remote-1']);
    expect(calls.remove).toHaveLength(1);
    expect(calls.remove[0]?.[1]).toEqual([row.documents[0].archive?.path]);
    expect(state.remoteProjects).toEqual([]);
  });

  it('resumes remote-only cleanup after delete succeeds but its response is lost', async () => {
    const row = makeRow({ id: 'remote-1', documents: [remoteDoc('a', { archived: true })] });
    const harness = createHarness({ rows: [row] });
    if (!harness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    harness.state.remoteProjects = [{
      status: 'readable', id: 'remote-1', name: 'x', notes: '', colorTag: null,
      updatedAt: 1, documentCount: 1, thumbnail: null,
    }];
    const originalDelete = harness.api.mutations.deleteRemote;
    const cleanupPath = row.documents[0]!.archive!.path;
    let pendingOperationId: string | null = null;
    harness.api.mutations.deleteRemote = vi.fn(async (request) => {
      await originalDelete(request);
      pendingOperationId = request.operationId;
      throw new Error('delete response lost');
    });
    harness.api.mutations.listCleanup = vi.fn(async () => pendingOperationId
      ? [{ operationId: pendingOperationId, paths: [cleanupPath] }]
      : []);

    await expect(harness.engine.deleteRemoteProject('remote-1')).rejects.toThrow('delete response lost');
    expect(harness.rows.has('remote-1')).toBe(false);
    expect(harness.state.operations.has('remote-1')).toBe(true);

    await harness.engine.deleteRemoteProject('remote-1');

    expect(harness.api.mutations.deleteRemote).toHaveBeenCalledTimes(1);
    expect(harness.api.mutations.listCleanup).toHaveBeenCalledTimes(1);
    expect(harness.calls.remove).toEqual([['cleanup', [cleanupPath]]]);
    expect(harness.state.operations.has('remote-1')).toBe(false);
    expect(harness.state.remoteProjects).toEqual([]);
  });

  it('clears the sync meta of a matching local project without touching its data', async () => {
    const local = makeProject({ id: 'remote-1', sync: enabledSync(), documents: [snapshotRef('a')] });
    const row = makeRow({ id: 'remote-1', documents: [remoteDoc('a', { archived: true })] });
    const { engine, state } = createHarness({ projects: [local], rows: [row] });

    await engine.deleteRemoteProject('remote-1');

    expect(last(state.metaUpdates)).toEqual(['remote-1', {
      enabled: false,
      syncedAt: null,
      remoteRev: null,
      lastError: null,
      replacedRemoteAt: null,
      remoteCopyState: 'absent',
    }]);
    // Local documents are never destroyed by a remote deletion.
    const project = state.projects.find((p) => p.id === 'remote-1')!;
    expect(project.documents).toHaveLength(1);
  });

  it('keeps the local project and retries a combined delete after a pre-delete fetch failure', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync() });
    const row = makeRow({ id: 'p1' });
    const harness = createHarness({ projects: [local], rows: [row] });
    const originalFetch = harness.api.fetchRemote;
    harness.api.fetchRemote = vi.fn()
      .mockRejectedValueOnce(new Error('fetch unavailable'))
      .mockImplementation(originalFetch);

    await expect(harness.engine.deleteLocalAndCloudProject('p1')).rejects.toThrow('fetch unavailable');
    expect(harness.state.projects).toHaveLength(1);
    expect(harness.state.projects[0]?.sync?.lastError).toContain('Cloud copy deletion failed:');

    await harness.engine.deleteLocalAndCloudProject('p1');
    expect(harness.calls.deleteRemote).toEqual(['p1']);
    expect(harness.state.projects).toEqual([]);
  });

  it('resumes owned cleanup before deleting local state when the remote row is already gone', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('a')] });
    const row = makeRow({ id: 'p1', documents: [remoteDoc('a')] });
    const harness = createHarness({ projects: [local], rows: [row] });
    if (!harness.api.mutations) throw new Error('Expected the v2 mutation fake.');
    const cleanupPath = row.documents[0]!.archive!.path;
    harness.api.mutations.removeCleanupObjects = vi.fn()
      .mockRejectedValueOnce(new Error('storage unavailable'))
      .mockResolvedValue(undefined);
    harness.api.mutations.listCleanup = vi.fn(async () => {
      const operation = harness.state.operations.get('p1');
      return operation ? [{ operationId: operation.operationId, paths: [cleanupPath] }] : [];
    });

    await expect(harness.engine.deleteLocalAndCloudProject('p1')).rejects.toThrow('storage unavailable');
    expect(harness.rows.has('p1')).toBe(false);
    expect(harness.state.projects).toHaveLength(1);

    await harness.engine.deleteLocalAndCloudProject('p1');
    expect(harness.api.mutations.listCleanup).toHaveBeenCalledTimes(1);
    expect(harness.api.mutations.removeCleanupObjects).toHaveBeenCalledTimes(2);
    expect(harness.state.operations.has('p1')).toBe(false);
    expect(harness.state.projects).toEqual([]);
  });

  it('removes an unreadable summary after coordinated local and cloud deletion', async () => {
    const local = makeProject({ id: 'legacy-bad', sync: enabledSync({ remoteRev: 9 }) });
    const harness = createHarness({ projects: [local] });
    const descriptor = unreadableDescriptor({ id: 'legacy-bad', rev: 9 });
    harness.api.fetchRemote = vi.fn(async () => descriptor);
    harness.state.remoteProjects = [{
      status: 'unreadable', id: 'legacy-bad', name: descriptor.project.name,
      notes: '', colorTag: null, updatedAt: descriptor.project.updatedAtMs,
      reason: 'unreadable-documents',
    }];

    await harness.engine.deleteLocalAndCloudProject('legacy-bad');

    expect(harness.calls.deleteRemote).toEqual(['legacy-bad']);
    expect(harness.state.remoteProjects).toEqual([]);
    expect(harness.state.projects).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// watchStore — mutation-driven debounced push
// ---------------------------------------------------------------------------

describe('createSyncEngine — watchStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces rapid mutations into a single debounced push', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 4_000, sync: enabledSync({ remoteRev: null }) });
    const { engine, calls } = createHarness({ projects: [local], rows: [], debounceMs: 3_000 });

    let listener: Parameters<ProjectsSubscribe>[0] | null = null;
    engine.watchStore((l) => { listener = l; return () => { listener = null; }; });

    const v1 = makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync() });
    const v2 = makeProject({ id: 'p1', updatedAt: 3_000, sync: enabledSync() });
    const v3 = makeProject({ id: 'p1', updatedAt: 4_000, sync: enabledSync() });
    listener!([v2], [v1]);
    listener!([v3], [v2]);

    await vi.advanceTimersByTimeAsync(3_000);

    expect(calls.fetch).toHaveLength(1);
    await vi.waitFor(() => expect(calls.upsert).toHaveLength(1));
  });

  it('does not schedule a push when updatedAt is unchanged (analytics-only write)', async () => {
    const { engine, calls } = createHarness({ projects: [makeProject({ id: 'p1', sync: enabledSync() })], rows: [], debounceMs: 3_000 });

    let listener: Parameters<ProjectsSubscribe>[0] | null = null;
    engine.watchStore((l) => { listener = l; return () => { listener = null; }; });

    const same = makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync() });
    const bumpedOpenCount = { ...same, openCount: 5 };
    listener!([bumpedOpenCount], [same]);

    await vi.advanceTimersByTimeAsync(3_000);

    expect(calls.upsert).toHaveLength(0);
  });

  it('dispose cancels a pending debounced push and unsubscribes', async () => {
    const { engine, calls } = createHarness({ projects: [makeProject({ id: 'p1', updatedAt: 4_000, sync: enabledSync({ remoteRev: null }) })], rows: [], debounceMs: 3_000 });

    let unsubscribed = false;
    let listener: Parameters<ProjectsSubscribe>[0] | null = null;
    engine.watchStore((l) => { listener = l; return () => { unsubscribed = true; }; });

    listener!([makeProject({ id: 'p1', updatedAt: 4_000, sync: enabledSync() })], [makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync() })]);
    engine.dispose();

    await vi.advanceTimersByTimeAsync(3_000);

    expect(unsubscribed).toBe(true);
    expect(calls.upsert).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Two devices, one cloud copy: what a sync may and may not take away
// ---------------------------------------------------------------------------

describe('createSyncEngine — photos only one device has', () => {
  /** Two signed-in devices holding project p1 (photos 1–5), backed up and in agreement. */
  async function twoDevices() {
    const clock = { now: 10_000 };
    const cloud = createFakeApi();
    const device = (name: string, projects: LibraryProject[] = []) => {
      const { store, state } = createFakeStore(projects);
      const snapshotsFake = createFakeSnapshots();
      let saves = 0;
      const snapshots: SyncEngineSnapshots = {
        ...snapshotsFake.snapshots,
        saveProjectDocumentSnapshotDetailed: async () => {
          saves += 1;
          return { tileDocumentId: `${name}-saved-${saves.toString()}`, estimatedBytes: 1 };
        },
      };
      const engine = createSyncEngine({
        accountId: ACCOUNT_ID, api: cloud.api, store, codec: createFakeCodec(), snapshots, now: () => clock.now,
      });
      const project = () => state.projects.find((candidate) => candidate.id === 'p1')!;
      return {
        engine,
        store,
        state,
        project,
        ids: () => project().documents.map((document) => document.id).sort(),
        tile: (id: string) => {
          const source = project().documents.find((document) => document.id === id)?.source;
          return source?.kind === 'snapshot' ? source.tileDocumentId : source?.kind;
        },
        /** One local edit, stamped like every Library write. */
        edit: (change: (project: LibraryProject) => Partial<LibraryProject>) => {
          clock.now += 1_000;
          state.projects = state.projects.map((candidate) => candidate.id === 'p1'
            ? { ...candidate, ...change(candidate), updatedAt: clock.now } : candidate);
        },
      };
    };
    const a = device('a', [makeProject({
      documents: ['1', '2', '3', '4', '5'].map((id) => snapshotRef(id, { source: { kind: 'snapshot', tileDocumentId: `a-${id}` } })),
    })]);
    const b = device('b');
    await a.engine.enableBackup('p1');
    await b.engine.downloadRemoteProject('p1');
    await b.engine.enableBackup('p1');
    await a.engine.refresh();
    const cloudIds = () => cloud.rows.get('p1')!.documents.map((document) => document.id).sort();
    const cloudPixels = (id: string) => {
      const path = cloud.rows.get('p1')!.documents.find((document) => document.id === id)?.archive?.path;
      const bytes = path === undefined ? undefined : cloud.objects.get(path);
      return bytes && new TextDecoder().decode(bytes);
    };
    return { a, b, clock, cloud, cloudIds, cloudPixels };
  }
  const added = (id: string, tileDocumentId: string) => (project: LibraryProject) => ({
    documents: [...project.documents, snapshotRef(id, { source: { kind: 'snapshot', tileDocumentId } })],
  });
  const without = (id: string) => (project: LibraryProject) => ({
    documents: project.documents.filter((document) => document.id !== id),
  });
  const repainted = (id: string, tileDocumentId: string) => (project: LibraryProject) => ({
    documents: project.documents.map((document) => document.id === id
      ? { ...document, source: { kind: 'snapshot' as const, tileDocumentId } } : document),
  });

  it('keeps and uploads a photo added here while the cloud copy moved on elsewhere', async () => {
    const { a, b, cloudIds, cloudPixels } = await twoDevices();
    b.edit(added('6', 'b-6'));
    a.edit((project) => ({ ...added('7', 'a-7')(project), name: 'Renamed on A' }));
    await a.engine.backupNow('p1');

    await b.engine.refresh();

    expect(b.project().name).toBe('Renamed on A');
    expect(b.ids()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(b.tile('6')).toBe('b-6');
    expect(cloudIds()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(cloudPixels('6')).toBe('archive:b-6');

    await a.engine.refresh();
    expect(a.ids()).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(a.tile('7')).toBe('a-7');
  });

  it('does not erase a photo another device backed up when this device has the later edit', async () => {
    const { a, b, cloudIds, cloudPixels } = await twoDevices();
    a.edit(added('7', 'a-7'));
    await a.engine.backupNow('p1');
    b.edit(() => ({ name: 'Renamed on B' }));

    await b.engine.backupNow('p1');
    await a.engine.refresh();

    expect(cloudIds()).toContain('7');
    expect(cloudPixels('7')).toBe('archive:a-7');
    expect(a.tile('7')).toBe('a-7');
    expect(a.project().name).toBe('Renamed on B');
  });

  it('keeps edits made to different photos on two devices', async () => {
    const { a, b, cloudPixels } = await twoDevices();
    b.edit(repainted('3', 'b-3-edit'));
    a.edit(repainted('4', 'a-4-edit'));
    await a.engine.backupNow('p1');

    await b.engine.refresh();
    expect(b.tile('3')).toBe('b-3-edit');
    await a.engine.refresh();

    expect(cloudPixels('3')).toBe('archive:b-3-edit');
    expect(cloudPixels('4')).toBe('archive:a-4-edit');
    expect(a.tile('4')).toBe('a-4-edit');
  });

  it('applies a real delete made on another device, unless the photo was edited here since', async () => {
    const { a, b, cloudIds } = await twoDevices();
    b.edit(repainted('3', 'b-3-edit'));
    a.edit((project) => ({ documents: project.documents.filter((document) => !['2', '3'].includes(document.id)) }));
    await a.engine.backupNow('p1');

    await b.engine.refresh();

    expect(b.ids()).toEqual(['1', '3', '4', '5']);
    expect(b.tile('3')).toBe('b-3-edit');
    expect(cloudIds()).toEqual(['1', '3', '4', '5']);
  });

  it('applies a delete made here to the cloud and the other device', async () => {
    const { a, b, cloudIds } = await twoDevices();
    a.edit(() => ({ name: 'Renamed on A' }));
    await a.engine.backupNow('p1');
    b.edit(without('2'));

    await b.engine.backupNow('p1');
    await a.engine.refresh();

    expect(cloudIds()).toEqual(['1', '3', '4', '5']);
    expect(a.ids()).toEqual(['1', '3', '4', '5']);
  });

  it('keeps every photo here when the cloud project was deleted on another device', async () => {
    const { a, b } = await twoDevices();
    b.edit(added('6', 'b-6'));
    await a.engine.deleteLocalAndCloudProject('p1');

    await b.engine.refresh();

    expect(b.ids()).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(b.tile('6')).toBe('b-6');
    expect(b.project().sync).toMatchObject({ enabled: false, lastError: 'Cloud backup removed on another device' });
  });

  it('keeps a photo whose upload was interrupted before the cloud copy moved on', async () => {
    const { a, b, cloud, cloudIds, cloudPixels } = await twoDevices();
    b.edit(added('6', 'b-6'));
    const upload = cloud.api.mutations!.uploadPreparedArchive;
    const download = cloud.api.downloadDocumentArchive;
    cloud.api.mutations!.uploadPreparedArchive = async () => { throw new Error('offline'); };
    cloud.api.downloadDocumentArchive = async () => { throw new Error('offline'); };
    await b.engine.backupNow('p1');
    expect(b.project().sync?.lastError).toBe('offline');
    cloud.api.mutations!.uploadPreparedArchive = upload;
    cloud.api.downloadDocumentArchive = download;
    a.edit(() => ({ name: 'Renamed on A' }));
    await a.engine.backupNow('p1');

    await b.engine.refresh();

    expect(b.tile('6')).toBe('b-6');
    expect(cloudIds()).toContain('6');
    expect(cloudPixels('6')).toBe('archive:b-6');
  });

  it('keeps photos when an older build left no record of what the cloud copy held', async () => {
    const { a, b, cloudIds } = await twoDevices();
    b.edit((project) => ({ ...added('6', 'b-6')(project), sync: enabledSync({ remoteRev: project.sync!.remoteRev }) }));
    a.edit(() => ({ name: 'Renamed on A' }));
    await a.engine.backupNow('p1');

    await b.engine.refresh();

    expect(b.tile('6')).toBe('b-6');
    expect(cloudIds()).toContain('6');
  });

  it('keeps an edit made after an older build’s record was first filled in', async () => {
    const { a, b, cloudIds } = await twoDevices();
    b.state.projects = b.state.projects.map((project) => ({ ...project, sync: enabledSync({ remoteRev: project.sync!.remoteRev }) }));
    await b.engine.refresh();
    b.edit(repainted('3', 'b-3-edit'));
    a.edit(without('3'));
    await a.engine.backupNow('p1');

    await b.engine.refresh();

    expect(b.tile('3')).toBe('b-3-edit');
    expect(cloudIds()).toContain('3');

    // It came back once; deleting it again is final.
    await a.engine.refresh();
    a.edit(without('3'));
    await a.engine.backupNow('p1');
    await b.engine.refresh();
    await a.engine.refresh();
    expect([a.ids(), b.ids(), cloudIds()]).toEqual(Array(3).fill(['1', '2', '4', '5']));
  });

  it.each(['before this device sees it', 'after it'])('keeps the cloud pixels of a photo that was a file on the other device (%s)', async (order) => {
    const { a, b, cloud, cloudPixels } = await twoDevices();
    a.edit((project) => ({ documents: [...project.documents, handleRef('8')] }));
    await a.engine.backupNow('p1');
    await b.engine.refresh();
    expect(b.tile('8')).toBe('placeholder');
    a.edit((project) => ({ documents: project.documents.map((document) => document.id === '8'
      ? { ...document, width: 60, source: { kind: 'snapshot' as const, tileDocumentId: 'a-8-edit' } } : document) }));
    await a.engine.backupNow('p1');
    if (order === 'after it') await b.engine.refresh();
    b.edit(() => ({ name: 'Renamed on B' }));

    await b.engine.backupNow('p1');

    expect(cloud.rows.get('p1')!.name).toBe('Renamed on B');
    expect(cloudPixels('8')).toBe('archive:a-8-edit');
    expect(cloud.rows.get('p1')!.documents.find((document) => document.id === '8')).toMatchObject({ kind: 'snapshot', width: 60 });
  });

  it('does not bring back a photo deleted here while its own upload was finishing', async () => {
    const { b, cloud, cloudIds } = await twoDevices();
    b.edit(added('6', 'b-6'));
    const commit = cloud.api.mutations!.commitWrite;
    cloud.api.mutations!.commitWrite = async (operationId, write) => {
      cloud.api.mutations!.commitWrite = commit;
      const committed = await commit(operationId, write);
      b.edit(without('6'));
      return committed;
    };

    await b.engine.backupNow('p1');

    expect(b.ids()).toEqual(['1', '2', '3', '4', '5']);
    expect(cloudIds()).toEqual(['1', '2', '3', '4', '5']);
  });

  it('queues only the really deleted photo’s pixels for deletion in the stored Library', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    try {
      await saveProject(makeProject({ documents: ['1', '2'].map((id) => snapshotRef(id)) }));
      await beginProjectSyncConsentV1(ACCOUNT_ID, 'p1');
      const cloud = createFakeApi();
      let cached = await loadProjects();
      const engine = createSyncEngine({
        accountId: ACCOUNT_ID,
        api: cloud.api,
        store: {
          ...createFakeStore().store,
          getProjects: () => cached,
          readAuthority: (projectId) => readProjectSyncAuthorityV1(ACCOUNT_ID, projectId),
          commitSyncMeta: commitProjectSyncMetaIfCurrentV1,
          adoptRemote: adoptRemoteProjectIfCurrentV1,
        },
        codec: createFakeCodec(),
        snapshots: createFakeSnapshots().snapshots,
        now: () => NOW,
      });
      await engine.backupNow('p1');
      await appendProjectDocument('p1', snapshotRef('6'), 3_000);
      cached = await loadProjects();
      const row = cloud.rows.get('p1')!;
      cloud.rows.set('p1', {
        ...row, documents: row.documents.filter((document) => document.id !== '2'), updatedAtMs: 4_000, rev: row.rev + 1,
      });

      await engine.refresh();

      const stored = await loadProject('p1');
      expect(stored?.documents.map((document) => document.source)).toEqual([
        { kind: 'snapshot', tileDocumentId: 'tile-1' }, { kind: 'snapshot', tileDocumentId: 'tile-6' },
      ]);
      expect((await loadTileMaintenanceRecords()).map((record) => record.tileDocumentId)).toEqual(['tile-2']);
      expect((await claimTileDeletion('test', Date.now() + 120_000))?.tileDocumentId).toBe('tile-2');
      expect(await claimTileDeletion('test', Date.now() + 120_000)).toBeNull();
      expect(cloud.rows.get('p1')!.documents.map((document) => document.id)).toEqual(['1', '6']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('backs up an edit to a linked file’s photo after the cloud copy moved on elsewhere', async () => {
    const { a, b, cloudPixels } = await twoDevices();
    b.edit((project) => ({ documents: [...project.documents, handleRef('8')] }));
    await b.engine.backupNow('p1');
    await a.engine.refresh();
    b.edit((project) => ({ documents: project.documents.map((document) => document.id === '8'
      ? { ...document, source: { kind: 'snapshot' as const, tileDocumentId: 'b-8-edit' } } : document) }));
    a.edit(() => ({ name: 'Renamed on A' }));
    await a.engine.backupNow('p1');

    await b.engine.refresh();

    expect(b.tile('8')).toBe('b-8-edit');
    expect(cloudPixels('8')).toBe('archive:b-8-edit');
  });

  it('leaves a stored project with a photo this version cannot read alone, here and in the cloud', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    try {
      await saveProject(makeProject({ documents: ['1', '2'].map((id) => snapshotRef(id)) }));
      await beginProjectSyncConsentV1(ACCOUNT_ID, 'p1');
      const cloud = createFakeApi();
      const engine = createSyncEngine({
        accountId: ACCOUNT_ID,
        api: cloud.api,
        store: {
          ...createFakeStore().store,
          getProjects: () => cached,
          readAuthority: (projectId) => readProjectSyncAuthorityV1(ACCOUNT_ID, projectId),
          commitSyncMeta: commitProjectSyncMetaIfCurrentV1,
          adoptRemote: adoptRemoteProjectIfCurrentV1,
        },
        codec: createFakeCodec(),
        snapshots: createFakeSnapshots().snapshots,
        now: () => NOW,
      });
      let cached = await loadProjects();
      await engine.backupNow('p1');
      const raw = <T>(work: (store: IDBObjectStore) => IDBRequest<T>) => new Promise<T>((resolve, reject) => {
        const open = indexedDB.open('gimpshop-library');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('projects', 'readwrite');
          const request = work(tx.objectStore('projects'));
          tx.oncomplete = () => { open.result.close(); resolve(request.result); };
          tx.onerror = () => reject(tx.error);
        };
      });
      const stored = await raw<{ documents: object[]; sync: LibraryProjectSyncMeta }>((store) => store.get('p1'));
      expect(stored.sync.acknowledgedDocuments).toHaveLength(2);
      stored.documents[1] = { ...stored.documents[1], source: { kind: 'cloud-v9', tileDocumentId: 'tile-2' } };
      await raw((store) => store.put(stored));
      cached = await loadProjects();
      expect(cached[0]?.documents.map((document) => document.id)).toEqual(['1']);
      const row = { ...cloud.rows.get('p1')!, documents: [], updatedAtMs: 4_000, rev: 9 };
      cloud.rows.set('p1', row);
      const writes = cloud.calls.begin.length;

      await engine.refresh();
      await engine.backupNow('p1');

      expect(await raw((store) => store.get('p1'))).toEqual(stored);
      expect(cloud.rows.get('p1')).toEqual(row);
      expect(cloud.calls.begin).toHaveLength(writes);
      expect(await claimTileDeletion('test', Date.now() + 120_000)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('treats a downloaded photo as the cloud’s own, so a delete elsewhere still applies', async () => {
    const { a, b, cloudIds } = await twoDevices();
    a.edit(added('7', 'a-7'));
    await a.engine.backupNow('p1');
    await b.engine.refresh();
    await b.engine.downloadRemoteDocument('p1', '7');
    expect(b.tile('7')).toMatch(/^b-saved-/);
    a.edit(without('7'));
    await a.engine.backupNow('p1');

    await b.engine.refresh();

    expect(b.ids()).toEqual(['1', '2', '3', '4', '5']);
    expect(cloudIds()).toEqual(['1', '2', '3', '4', '5']);
  });

  it('refuses to back up a 16-bit photo in 8 bits when its 16-bit copy cannot be read', async () => {
    const ref: LibraryDocumentRef = {
      id: 'd-deep',
      title: 'Deep Portrait',
      width: 4,
      height: 4,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile-deep', fidelity: 'editable' },
      addedAt: NOW,
    };
    const project: LibraryProject = {
      id: 'p-deep',
      name: 'Deep Project',
      documents: [ref],
      createdAt: NOW,
      updatedAt: NOW,
      sync: enabledSync({ remoteRev: 0 }),
    };
    const fakeApi = createFakeApi();
    const fakeStore = createFakeStore([project]);
    const fakeSnaps = createFakeSnapshots();
    const engine = createSyncEngine({
      accountId: ACCOUNT_ID,
      api: fakeApi.api,
      store: fakeStore.store,
      codec: createFakeCodec(),
      snapshots: {
        ...fakeSnaps.snapshots,
        loadProjectDocumentSnapshot: async () => ({
          ...(await fakeSnaps.snapshots.loadProjectDocumentSnapshot('tile-deep'))!,
          depthUnreadable: true,
        }),
      },
      now: () => NOW,
    });

    await engine.backupNow('p-deep');
    expect(fakeStore.store.getProjects().find((p) => p.id === 'p-deep')?.sync?.lastError).toContain('16-bit copy cannot be read');
    expect(fakeApi.rows.has('p-deep')).toBe(false);
  });
});
