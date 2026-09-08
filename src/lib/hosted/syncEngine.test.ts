import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createSyncEngine,
  type ProjectsSubscribe,
  type SyncEngineCodec,
  type SyncEngineSnapshots,
  type SyncEngineStore,
} from '@/lib/hosted/syncEngine';
import type {
  ProjectSyncApi,
  RemoteDocumentMeta,
  RemoteProjectRow,
} from '@/lib/hosted/projectSync';
import type { PixelBuffer } from '@/lib/export/encode';
import type {
  LoadedProjectDocumentSnapshot,
  SavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import type { SyncArchiveSnapshot } from '@/lib/library/syncArchive';
import type {
  LibraryDocumentRef,
  LibraryProject,
  LibraryProjectSyncMeta,
} from '@/lib/library/types';
import type {
  ProjectSyncAuthorityStateV1,
  ProjectSyncFenceV1,
  ProjectSyncMutationResultV1,
} from '@/lib/library/libraryDb';
import type { Document } from '@/model/Document';
import type { RemoteProjectSummary } from '@/state/libraryStore';

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

const NOW = 5_000_000;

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
  return {
    id,
    title: `${id}.png`,
    width: 100,
    height: 80,
    layerCount: 2,
    addedAt: 1_500,
    kind: 'snapshot',
    archived: true,
    thumbnail: null,
    ...overrides,
  };
}

function makeRow(overrides: Partial<RemoteProjectRow> = {}): RemoteProjectRow {
  return {
    id: 'p1',
    name: 'Project one',
    notes: '',
    colorTag: null,
    createdAtMs: 1_000,
    updatedAtMs: 2_000,
    rev: 1,
    documents: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

function createFakeStore(projects: LibraryProject[] = []) {
  const accountId = '11111111-1111-4111-8111-111111111111';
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
      : { status: 'local-only', project, reason: 'missing-consent' };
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
    materializeRemotePendingDocument: async (projectId, documentId, saved) => {
      const project = state.projects.find((candidate) => candidate.id === projectId);
      const ref = project?.documents.find((candidate) => candidate.id === documentId);
      if (!project) return { status: 'missing' };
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
  };
  const api: ProjectSyncApi = {
    listRemote: async () => {
      calls.list += 1;
      return [...rows.values()];
    },
    fetchRemote: async (id) => {
      calls.fetch.push(id);
      return rows.get(id) ?? null;
    },
    upsertRemote: async (row) => {
      revCounter += 1;
      const saved: RemoteProjectRow = { ...row, rev: revCounter };
      rows.set(row.id, saved);
      calls.upsert.push(saved);
      return { rev: revCounter };
    },
    deleteRemote: async (id) => {
      calls.deleteRemote.push(id);
      rows.delete(id);
    },
    uploadDocumentArchive: async (projectId, docId, bytes) => {
      calls.upload.push([projectId, docId]);
      objects.set(`${projectId}/${docId}`, bytes);
    },
    downloadDocumentArchive: async (projectId, docId) => {
      calls.download.push([projectId, docId]);
      const bytes = objects.get(`${projectId}/${docId}`);
      if (!bytes) return new TextEncoder().encode(`archive:${projectId}/${docId}`);
      return bytes;
    },
    removeProjectObjects: async (projectId, docIds) => {
      calls.remove.push([projectId, docIds]);
      for (const docId of docIds) objects.delete(`${projectId}/${docId}`);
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

function createFakeCodec(opts: { oversizedTileIds?: Set<string> } = {}) {
  const codec: SyncEngineCodec = {
    snapshotToSyncArchive: async (snapshot) => {
      const id = (snapshot.document as unknown as { id: string }).id;
      if (opts.oversizedTileIds?.has(id)) throw new Error('This document is too large to back up.');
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
  const codec = createFakeCodec({ oversizedTileIds: overrides.oversizedTileIds });
  const engine = createSyncEngine({
    accountId: '11111111-1111-4111-8111-111111111111',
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
      id: 'remote-1',
      name: 'Cloud only',
      notes: '',
      colorTag: null,
      updatedAt: 2_000,
      documentCount: 1,
      thumbnail: 'data:thumb',
    }]);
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
    expect(merged.sync).toEqual({ enabled: true, syncedAt: NOW, remoteRev: 4, lastError: null, replacedRemoteAt: null });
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
    }]]);
  });
});

// ---------------------------------------------------------------------------
// backupNow() — last-write-wins
// ---------------------------------------------------------------------------

describe('createSyncEngine — backupNow', () => {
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

  it('does not re-upload a document already archived remotely', async () => {
    const local = makeProject({ id: 'p1', updatedAt: 5_000, sync: enabledSync({ remoteRev: 2 }), documents: [snapshotRef('d1')] });
    const row = makeRow({ id: 'p1', updatedAtMs: 2_000, rev: 2, documents: [remoteDoc('d1', { archived: true })] });
    const { engine, calls } = createHarness({ projects: [local], rows: [row] });

    await engine.backupNow('p1');

    expect(calls.upload).toEqual([]);
    expect(calls.upsert).toHaveLength(1);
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
    let releaseFetch: ((row: RemoteProjectRow | null) => void) | undefined;
    const firstFetch = new Promise<RemoteProjectRow | null>((resolve) => { releaseFetch = resolve; });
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
    let releaseFetch: ((row: RemoteProjectRow | null) => void) | undefined;
    controlled.api.fetchRemote = vi.fn(async () => new Promise<RemoteProjectRow | null>((resolve) => {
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

    expect(controlled.api.fetchRemote).toHaveBeenCalledTimes(1);
    expect(controlled.calls.upload).toEqual([]);
    expect(controlled.calls.upsert).toEqual([]);
    expect(fakeStore.state.syncBusy).toEqual({});
  });

  it('records lastError without throwing when a push fails', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null }), documents: [snapshotRef('d1')] });
    const { engine, state, api } = createHarness({ projects: [local], rows: [] });
    api.upsertRemote = () => Promise.reject(new Error('network down'));

    await expect(engine.backupNow('p1')).resolves.toBeUndefined();

    expect(last(state.metaUpdates)?.[1]).toMatchObject({ enabled: true, lastError: 'network down' });
    // Busy label always cleared in the finally block.
    expect(state.syncBusy.p1).toBeUndefined();
  });

  it('skips oversized documents and summarizes them in lastError', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync({ remoteRev: null }), documents: [snapshotRef('big'), snapshotRef('ok')] });
    const { engine, state, calls } = createHarness({
      projects: [local],
      rows: [],
      oversizedTileIds: new Set(['tile-big']),
    });

    await engine.backupNow('p1');

    expect(calls.upload).toEqual([['p1', 'ok']]);
    expect(calls.upsert).toHaveLength(1);
    expect(calls.upsert[0].documents.find((d) => d.id === 'big')?.archived).toBe(false);
    expect(last(state.metaUpdates)?.[1]).toMatchObject({ lastError: '1 document too large to back up' });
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
    const local = makeProject({ id: 'p1', updatedAt: 2_000, sync: enabledSync(), documents: [snapshotRef('keep'), snapshotRef('gone')] });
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
    }]);
    expect(calls.upsert).toHaveLength(1);
  });

  it('disableBackup without deleteRemote leaves the cloud copy intact', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('d1')] });
    const { engine, state, calls } = createHarness({ projects: [local], rows: [makeRow({ id: 'p1' })] });

    await engine.disableBackup('p1', { deleteRemote: false });

    expect(calls.deleteRemote).toEqual([]);
    expect(calls.remove).toEqual([]);
    expect(last(state.metaUpdates)).toEqual(['p1', { enabled: false, syncedAt: null, remoteRev: null, lastError: null, replacedRemoteAt: null }]);
  });

  it('disableBackup with deleteRemote removes the row and its objects', async () => {
    const local = makeProject({ id: 'p1', sync: enabledSync(), documents: [snapshotRef('d1'), handleRef('d2')] });
    const { engine, calls } = createHarness({ projects: [local], rows: [makeRow({ id: 'p1' })] });

    await engine.disableBackup('p1', { deleteRemote: true });

    expect(calls.deleteRemote).toEqual(['p1']);
    expect(calls.remove).toEqual([['p1', ['d1', 'd2']]]);
  });
});

// ---------------------------------------------------------------------------
// download
// ---------------------------------------------------------------------------

describe('createSyncEngine — download', () => {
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
    state.remoteProjects = [{ id: 'remote-1', name: 'From cloud', notes: '', colorTag: 'green', updatedAt: 7_000, documentCount: 2, thumbnail: null }];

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
    const { engine, state } = createHarness({ projects: [local], rows: [] });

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
    const { engine, state } = createHarness({ projects: [local], savedFidelity: 'editable' });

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
    const controlled = createFakeApi();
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
});

// ---------------------------------------------------------------------------
// deleteRemoteProject
// ---------------------------------------------------------------------------

describe('createSyncEngine — deleteRemoteProject', () => {
  it('deletes the row and archived objects and drops the summary', async () => {
    const row = makeRow({ id: 'remote-1', documents: [remoteDoc('a', { archived: true }), remoteDoc('b', { kind: 'device-file', archived: false })] });
    const { engine, state, calls } = createHarness({ rows: [row] });
    state.remoteProjects = [{ id: 'remote-1', name: 'x', notes: '', colorTag: null, updatedAt: 1, documentCount: 2, thumbnail: null }];

    await engine.deleteRemoteProject('remote-1');

    expect(calls.deleteRemote).toEqual(['remote-1']);
    expect(calls.remove).toEqual([['remote-1', ['a']]]);
    expect(state.remoteProjects).toEqual([]);
  });

  it('clears the sync meta of a matching local project without touching its data', async () => {
    const local = makeProject({ id: 'remote-1', sync: enabledSync(), documents: [snapshotRef('a')] });
    const row = makeRow({ id: 'remote-1', documents: [remoteDoc('a', { archived: true })] });
    const { engine, state } = createHarness({ projects: [local], rows: [row] });

    await engine.deleteRemoteProject('remote-1');

    expect(last(state.metaUpdates)).toEqual(['remote-1', { enabled: false, syncedAt: null, remoteRev: null, lastError: null, replacedRemoteAt: null }]);
    // Local documents are never destroyed by a remote deletion.
    const project = state.projects.find((p) => p.id === 'remote-1')!;
    expect(project.documents).toHaveLength(1);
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
    expect(calls.upsert).toHaveLength(1);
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
