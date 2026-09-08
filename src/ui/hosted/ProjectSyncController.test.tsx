// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const controllerMocks = vi.hoisted(() => ({
  adoptRemoteProjectIfCurrentV1: vi.fn(),
  asSyncClient: vi.fn(),
  beginProjectSyncConsentV1: vi.fn(),
  commitProjectSyncMetaIfCurrentV1: vi.fn(),
  createProjectSyncApi: vi.fn(),
  deleteProjectDocumentSnapshot: vi.fn(),
  disableProjectSyncConsentV1: vi.fn(),
  getState: vi.fn(),
  installRemoteProjectLocalOnlyV1: vi.fn(),
  loadProjectSyncAuthoritiesForAccountV1: vi.fn(),
  loadProjectDocumentSnapshot: vi.fn(),
  readProjectIncarnationV1: vi.fn(),
  readProjectSyncAuthorityV1: vi.fn(),
  registerProjectSyncBackend: vi.fn(),
  saveProjectDocumentSnapshotDetailed: vi.fn(),
  snapshotToSyncArchive: vi.fn(),
  subscribe: vi.fn(),
  syncArchiveToSnapshot: vi.fn(),
}));

vi.mock('@/lib/library/libraryDb', () => ({
  adoptRemoteProjectIfCurrentV1: controllerMocks.adoptRemoteProjectIfCurrentV1,
  beginProjectSyncConsentV1: controllerMocks.beginProjectSyncConsentV1,
  commitProjectSyncMetaIfCurrentV1: controllerMocks.commitProjectSyncMetaIfCurrentV1,
  disableProjectSyncConsentV1: controllerMocks.disableProjectSyncConsentV1,
  installRemoteProjectLocalOnlyV1: controllerMocks.installRemoteProjectLocalOnlyV1,
  loadProjectSyncAuthoritiesForAccountV1: controllerMocks.loadProjectSyncAuthoritiesForAccountV1,
  readProjectIncarnationV1: controllerMocks.readProjectIncarnationV1,
  readProjectSyncAuthorityV1: controllerMocks.readProjectSyncAuthorityV1,
}));

vi.mock('@/lib/hosted/projectSync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/hosted/projectSync')>()),
  asSyncClient: controllerMocks.asSyncClient,
  createProjectSyncApi: controllerMocks.createProjectSyncApi,
}));

vi.mock('@/lib/library/projectDocuments', () => ({
  deleteProjectDocumentSnapshot: controllerMocks.deleteProjectDocumentSnapshot,
  loadProjectDocumentSnapshot: controllerMocks.loadProjectDocumentSnapshot,
  saveProjectDocumentSnapshotDetailed: controllerMocks.saveProjectDocumentSnapshotDetailed,
}));

vi.mock('@/lib/library/syncArchive', () => ({
  snapshotToSyncArchive: controllerMocks.snapshotToSyncArchive,
  syncArchiveToSnapshot: controllerMocks.syncArchiveToSnapshot,
}));

vi.mock('@/state/libraryStore', () => ({
  registerProjectSyncBackend: controllerMocks.registerProjectSyncBackend,
  useLibraryStore: {
    getState: controllerMocks.getState,
    subscribe: controllerMocks.subscribe,
  },
}));

import type { ProjectSyncApi, RemoteProjectRow } from '@/lib/hosted/projectSync';
import type { ProjectSyncFenceV1 } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject, LibraryProjectSyncMeta } from '@/lib/library/types';
import type { ProjectSyncBackend, RemoteProjectSummary } from '@/state/libraryStore';

import ProjectSyncController from './ProjectSyncController';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const INCARNATION = '22222222-2222-4222-8222-222222222222';
const CONSENT_EPOCH = '33333333-3333-4333-8333-333333333333';

interface ApiHarness {
  api: ProjectSyncApi;
  deleteRemote: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;
  downloadDocumentArchive: ReturnType<typeof vi.fn<(projectId: string, docId: string) => Promise<Uint8Array>>>;
  fetchRemote: ReturnType<typeof vi.fn<(id: string) => Promise<RemoteProjectRow | null>>>;
  listRemote: ReturnType<typeof vi.fn<() => Promise<RemoteProjectRow[]>>>;
  removeProjectObjects: ReturnType<typeof vi.fn<(projectId: string, docIds: string[]) => Promise<void>>>;
  uploadDocumentArchive: ReturnType<typeof vi.fn<(projectId: string, docId: string, bytes: Uint8Array) => Promise<void>>>;
  upsertRemote: ReturnType<typeof vi.fn<(row: RemoteProjectRow) => Promise<{ rev: number }>>>;
}

function syncMeta(overrides: Partial<LibraryProjectSyncMeta> = {}): LibraryProjectSyncMeta {
  return {
    enabled: true,
    lastError: null,
    remoteRev: 1,
    replacedRemoteAt: null,
    syncedAt: 1_000,
    ...overrides,
  };
}

function project(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    createdAt: 1_000,
    documents: [],
    id: 'project-1',
    name: 'Local project',
    updatedAt: 2_000,
    ...overrides,
  };
}

function snapshotDocument(id = 'snapshot-doc-1'): LibraryDocumentRef {
  return {
    addedAt: 1_500,
    height: 80,
    id,
    layerCount: 2,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    thumbnail: null,
    title: `${id}.gimpshop`,
    width: 100,
  };
}

function handleDocument(id = 'handle-doc-1'): LibraryDocumentRef {
  return {
    addedAt: 1_500,
    height: 80,
    id,
    layerCount: 1,
    source: { handle: {} as FileSystemFileHandle, kind: 'handle' },
    thumbnail: null,
    title: `${id}.jpg`,
    width: 100,
  };
}

function remoteRow(overrides: Partial<RemoteProjectRow> = {}): RemoteProjectRow {
  return {
    colorTag: null,
    createdAtMs: 1_000,
    documents: [],
    id: 'project-1',
    name: 'Remote project',
    notes: '',
    rev: 2,
    updatedAtMs: 3_000,
    ...overrides,
  };
}

function createApi(rows: RemoteProjectRow[] = []): ApiHarness {
  const listRemote = vi.fn<() => Promise<RemoteProjectRow[]>>(async () => rows);
  const fetchRemote = vi.fn<(id: string) => Promise<RemoteProjectRow | null>>(async (id) => (
    rows.find((row) => row.id === id) ?? null
  ));
  const upsertRemote = vi.fn<(row: RemoteProjectRow) => Promise<{ rev: number }>>(async () => ({ rev: 9 }));
  const deleteRemote = vi.fn<(id: string) => Promise<void>>(async () => undefined);
  const uploadDocumentArchive = vi.fn<(
    projectId: string,
    docId: string,
    bytes: Uint8Array,
  ) => Promise<void>>(async () => undefined);
  const downloadDocumentArchive = vi.fn<(
    projectId: string,
    docId: string,
  ) => Promise<Uint8Array>>(async () => new Uint8Array());
  const removeProjectObjects = vi.fn<(
    projectId: string,
    docIds: string[],
  ) => Promise<void>>(async () => undefined);
  return {
    api: {
      deleteRemote,
      downloadDocumentArchive,
      fetchRemote,
      listRemote,
      removeProjectObjects,
      uploadDocumentArchive,
      upsertRemote,
    },
    deleteRemote,
    downloadDocumentArchive,
    fetchRemote,
    listRemote,
    removeProjectObjects,
    uploadDocumentArchive,
    upsertRemote,
  };
}

function createStoreState(projects: LibraryProject[] = []) {
  const state = {
    projects: [...projects],
    remoteProjects: [] as RemoteProjectSummary[],
    syncBusy: {} as Record<string, string | undefined>,
    applyRemoteProjectMetadata: vi.fn<(next: LibraryProject) => Promise<void>>(),
    materializeRemotePendingDocument: vi.fn(async () => ({ status: 'missing' as const })),
    updateProjectSyncMeta: vi.fn<(
      projectId: string,
      sync: LibraryProjectSyncMeta | undefined,
    ) => Promise<void>>(),
    setRemoteProjects: vi.fn<(list: RemoteProjectSummary[]) => void>(),
    setSyncBusy: vi.fn<(projectId: string, label: string | null) => void>(),
    setSyncAuthorityProjection: vi.fn(),
    setProjectSyncAuthority: vi.fn(),
    clearSyncAuthorityProjection: vi.fn(),
    applySyncProjectPostimage: vi.fn(),
    deleteProject: vi.fn(),
  };
  state.applyRemoteProjectMetadata.mockImplementation(async (next) => {
    state.projects = [...state.projects.filter((candidate) => candidate.id !== next.id), next];
  });
  state.updateProjectSyncMeta.mockImplementation(async (projectId, sync) => {
    state.projects = state.projects.map((candidate) => (
      candidate.id === projectId ? { ...candidate, sync } : candidate
    ));
  });
  state.setRemoteProjects.mockImplementation((list) => {
    state.remoteProjects = list;
  });
  state.setSyncBusy.mockImplementation((projectId, label) => {
    if (label === null) delete state.syncBusy[projectId];
    else state.syncBusy[projectId] = label;
  });
  state.applySyncProjectPostimage.mockImplementation((next: LibraryProject) => {
    state.projects = [...state.projects.filter((candidate) => candidate.id !== next.id), next];
  });
  state.deleteProject.mockImplementation(async (projectId: string) => {
    state.projects = state.projects.filter((candidate) => candidate.id !== projectId);
  });
  return state;
}

let apiHarness: ApiHarness;
let storeState: ReturnType<typeof createStoreState>;
let unsubscribe: ReturnType<typeof vi.fn>;

function installHarness(projects: LibraryProject[] = [], rows: RemoteProjectRow[] = []) {
  apiHarness = createApi(rows);
  storeState = createStoreState(projects);
  controllerMocks.createProjectSyncApi.mockReturnValue(apiHarness.api);
  controllerMocks.getState.mockImplementation(() => storeState);
  const fenceFor = (local: LibraryProject): ProjectSyncFenceV1 => ({
    projectId: local.id,
    projectIncarnation: INCARNATION,
    boundUserId: USER_ID,
    consentEpoch: CONSENT_EPOCH,
    projectUpdatedAt: local.updatedAt,
    expectedSync: local.sync,
  });
  controllerMocks.readProjectSyncAuthorityV1.mockImplementation(async (_accountId: string, projectId: string) => {
    const local = storeState.projects.find((candidate) => candidate.id === projectId);
    if (!local) return { status: 'missing' };
    return local.sync?.enabled
      ? { status: 'enabled', project: local, fence: fenceFor(local) }
      : { status: 'local-only', project: local, reason: 'missing-consent' };
  });
  controllerMocks.beginProjectSyncConsentV1.mockImplementation(async (_accountId: string, projectId: string) => {
    const local = storeState.projects.find((candidate) => candidate.id === projectId);
    if (!local) return { status: 'missing' };
    const next = { ...local, sync: syncMeta({ syncedAt: null, remoteRev: null }) };
    storeState.projects = storeState.projects.map((candidate) => candidate.id === projectId ? next : candidate);
    return {
      status: 'changed',
      project: next,
      authority: {
        id: ['project-sync-consent-v1', projectId],
        version: 'project-sync-consent-v1',
        projectIncarnation: INCARNATION,
        boundUserId: USER_ID,
        consentEpoch: CONSENT_EPOCH,
        enabled: true,
      },
    };
  });
  controllerMocks.commitProjectSyncMetaIfCurrentV1.mockImplementation(async (fence: ProjectSyncFenceV1, sync: LibraryProjectSyncMeta) => {
    const local = storeState.projects.find((candidate) => candidate.id === fence.projectId);
    if (!local) return { status: 'missing' };
    const next = { ...local, sync };
    storeState.projects = storeState.projects.map((candidate) => candidate.id === next.id ? next : candidate);
    return { status: 'changed', project: next, authority: {
      id: ['project-sync-consent-v1', next.id], version: 'project-sync-consent-v1',
      projectIncarnation: INCARNATION, boundUserId: USER_ID, consentEpoch: CONSENT_EPOCH, enabled: true,
    } };
  });
  controllerMocks.disableProjectSyncConsentV1.mockImplementation(async (fence: ProjectSyncFenceV1, sync: LibraryProjectSyncMeta) => {
    const local = storeState.projects.find((candidate) => candidate.id === fence.projectId);
    if (!local) return { status: 'missing' };
    const next = { ...local, sync };
    storeState.projects = storeState.projects.map((candidate) => candidate.id === next.id ? next : candidate);
    return { status: 'changed', project: next, authority: {
      id: ['project-sync-consent-v1', next.id], version: 'project-sync-consent-v1',
      projectIncarnation: INCARNATION, boundUserId: USER_ID, consentEpoch: CONSENT_EPOCH, enabled: false,
    } };
  });
  controllerMocks.adoptRemoteProjectIfCurrentV1.mockImplementation(async (
    fence: ProjectSyncFenceV1,
    buildNext: (fresh: LibraryProject) => LibraryProject,
  ) => {
    const local = storeState.projects.find((candidate) => candidate.id === fence.projectId);
    if (!local) return { status: 'missing' };
    const next = buildNext(local);
    storeState.projects = storeState.projects.map((candidate) => candidate.id === next.id ? next : candidate);
    return { status: 'changed', project: next, authority: {
      id: ['project-sync-consent-v1', next.id], version: 'project-sync-consent-v1',
      projectIncarnation: INCARNATION, boundUserId: USER_ID, consentEpoch: CONSENT_EPOCH, enabled: true,
    } };
  });
  controllerMocks.loadProjectSyncAuthoritiesForAccountV1.mockResolvedValue([]);
  controllerMocks.readProjectIncarnationV1.mockResolvedValue(INCARNATION);
  return { apiHarness, storeState };
}

async function registeredBackend(): Promise<ProjectSyncBackend> {
  await waitFor(() => expect(controllerMocks.registerProjectSyncBackend).toHaveBeenCalled());
  const registration = controllerMocks.registerProjectSyncBackend.mock.calls.find(
    ([backend]) => backend !== null,
  )?.[0];
  if (!registration) throw new Error('Expected ProjectSyncController to register a sync backend.');
  return registration as ProjectSyncBackend;
}

beforeEach(() => {
  controllerMocks.adoptRemoteProjectIfCurrentV1.mockReset();
  controllerMocks.asSyncClient.mockReset();
  controllerMocks.beginProjectSyncConsentV1.mockReset();
  controllerMocks.commitProjectSyncMetaIfCurrentV1.mockReset();
  controllerMocks.createProjectSyncApi.mockReset();
  controllerMocks.deleteProjectDocumentSnapshot.mockReset();
  controllerMocks.disableProjectSyncConsentV1.mockReset();
  controllerMocks.getState.mockReset();
  controllerMocks.loadProjectDocumentSnapshot.mockReset();
  controllerMocks.installRemoteProjectLocalOnlyV1.mockReset();
  controllerMocks.loadProjectSyncAuthoritiesForAccountV1.mockReset();
  controllerMocks.readProjectIncarnationV1.mockReset();
  controllerMocks.readProjectSyncAuthorityV1.mockReset();
  controllerMocks.registerProjectSyncBackend.mockReset();
  controllerMocks.saveProjectDocumentSnapshotDetailed.mockReset();
  controllerMocks.snapshotToSyncArchive.mockReset();
  controllerMocks.subscribe.mockReset();
  controllerMocks.syncArchiveToSnapshot.mockReset();
  controllerMocks.asSyncClient.mockImplementation((value) => value);
  controllerMocks.loadProjectDocumentSnapshot.mockImplementation(async () => null);
  controllerMocks.snapshotToSyncArchive.mockImplementation(async () => new Uint8Array([1, 2, 3]));
  unsubscribe = vi.fn();
  controllerMocks.subscribe.mockImplementation(() => unsubscribe);
  installHarness();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ProjectSyncController lifecycle', () => {
  it('registers the real engine, refreshes once, watches projects, and clears hosted state on unmount', async () => {
    const getSyncClient = vi.fn(() => ({ opaqueTestClient: true }));
    const view = render(<ProjectSyncController getSyncClient={getSyncClient} userId={USER_ID} />);
    const backend = await registeredBackend();
    await waitFor(() => expect(apiHarness.listRemote).toHaveBeenCalledTimes(1));

    expect(getSyncClient).toHaveBeenCalledTimes(1);
    expect(controllerMocks.asSyncClient).toHaveBeenCalledWith({ opaqueTestClient: true });
    expect(controllerMocks.createProjectSyncApi).toHaveBeenCalledWith(
      { opaqueTestClient: true },
      USER_ID,
    );
    expect(controllerMocks.subscribe).toHaveBeenCalledTimes(1);
    expect(controllerMocks.registerProjectSyncBackend).toHaveBeenCalledWith(backend);

    storeState.remoteProjects = [{
      colorTag: null,
      documentCount: 0,
      id: 'remote-1',
      name: 'Remote only',
      notes: '',
      thumbnail: null,
      updatedAt: 5_000,
    }];
    storeState.syncBusy = { 'project-a': 'Backing up…', 'project-b': 'Downloading…' };
    view.unmount();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(controllerMocks.registerProjectSyncBackend).toHaveBeenLastCalledWith(null);
    expect(storeState.remoteProjects).toEqual([]);
    expect(storeState.setSyncBusy).toHaveBeenCalledWith('project-a', null);
    expect(storeState.setSyncBusy).toHaveBeenCalledWith('project-b', null);
    expect(storeState.syncBusy).toEqual({});
  });

  it('does not register or refresh when the opaque client fails structural validation', async () => {
    controllerMocks.asSyncClient.mockImplementation(() => {
      throw new Error('unusable client');
    });
    const getSyncClient = vi.fn(() => ({ incomplete: true }));

    render(<ProjectSyncController getSyncClient={getSyncClient} userId={USER_ID} />);

    await waitFor(() => expect(getSyncClient).toHaveBeenCalledTimes(1));
    expect(controllerMocks.createProjectSyncApi).not.toHaveBeenCalled();
    expect(controllerMocks.registerProjectSyncBackend).not.toHaveBeenCalled();
    expect(controllerMocks.subscribe).not.toHaveBeenCalled();
    expect(apiHarness.listRemote).not.toHaveBeenCalled();
  });
});

describe('ProjectSyncController sync safety', () => {
  it('never fetches, serializes, or uploads a local project before its per-project opt-in', async () => {
    installHarness([project({
      documents: [snapshotDocument()],
      id: 'local-only',
      sync: undefined,
    })]);
    controllerMocks.loadProjectDocumentSnapshot.mockImplementation(async () => ({
      composite: { data: new Uint8Array(100 * 80 * 4), height: 80, width: 100 },
      document: { id: 'snapshot-doc-1' },
      fidelity: 'flattened',
      layerPixels: new Map(),
      maskPixels: new Map(),
    }));
    render(<ProjectSyncController getSyncClient={() => ({})} userId={USER_ID} />);
    const backend = await registeredBackend();
    await waitFor(() => expect(apiHarness.listRemote).toHaveBeenCalledTimes(1));

    await backend.backupNow('local-only');

    expect(apiHarness.fetchRemote).not.toHaveBeenCalled();
    expect(apiHarness.upsertRemote).not.toHaveBeenCalled();
    expect(apiHarness.uploadDocumentArchive).not.toHaveBeenCalled();
    expect(apiHarness.removeProjectObjects).not.toHaveBeenCalled();
    expect(controllerMocks.loadProjectDocumentSnapshot).not.toHaveBeenCalled();
    expect(controllerMocks.snapshotToSyncArchive).not.toHaveBeenCalled();
    expect(storeState.updateProjectSyncMeta).not.toHaveBeenCalled();
  });

  it('syncs opted-in handle metadata without reading or uploading the device file', async () => {
    installHarness([project({
      documents: [handleDocument()],
      id: 'handle-project',
      sync: undefined,
    })]);

    render(<ProjectSyncController getSyncClient={() => ({})} userId={USER_ID} />);
    const backend = await registeredBackend();
    await waitFor(() => expect(apiHarness.listRemote).toHaveBeenCalledTimes(1));
    await backend.enableBackup('handle-project');

    expect(apiHarness.fetchRemote).toHaveBeenCalledWith('handle-project');
    expect(apiHarness.upsertRemote).toHaveBeenCalledTimes(1);
    expect(apiHarness.upsertRemote.mock.calls[0]?.[0].documents).toEqual([
      expect.objectContaining({ archived: false, id: 'handle-doc-1', kind: 'device-file' }),
    ]);
    expect(controllerMocks.loadProjectDocumentSnapshot).not.toHaveBeenCalled();
    expect(controllerMocks.snapshotToSyncArchive).not.toHaveBeenCalled();
    expect(apiHarness.uploadDocumentArchive).not.toHaveBeenCalled();
  });

  it('adopts a newer remote project through the controller instead of overwriting the conflict', async () => {
    const local = project({
      id: 'project-1',
      name: 'Older local name',
      sync: syncMeta({ remoteRev: 1 }),
      updatedAt: 2_000,
    });
    const remote = remoteRow({
      id: 'project-1',
      name: 'Newer remote name',
      rev: 7,
      updatedAtMs: 9_000,
    });
    installHarness([local], [remote]);

    render(<ProjectSyncController getSyncClient={() => ({})} userId={USER_ID} />);

    await registeredBackend();
    await waitFor(() => expect(controllerMocks.adoptRemoteProjectIfCurrentV1).toHaveBeenCalledTimes(1));
    expect(storeState.projects[0]).toMatchObject({
      name: 'Newer remote name',
      sync: { enabled: true, lastError: null, remoteRev: 7 },
      updatedAt: 9_000,
    });
    expect(apiHarness.upsertRemote).not.toHaveBeenCalled();
    expect(apiHarness.uploadDocumentArchive).not.toHaveBeenCalled();
  });

  it('records an opted-in push failure and always clears the busy state', async () => {
    installHarness([project({ id: 'project-1', sync: undefined })]);
    apiHarness.upsertRemote.mockRejectedValueOnce(new Error('Cloud storage unavailable'));
    render(<ProjectSyncController getSyncClient={() => ({})} userId={USER_ID} />);
    const backend = await registeredBackend();
    await waitFor(() => expect(apiHarness.listRemote).toHaveBeenCalledTimes(1));

    await expect(backend.enableBackup('project-1')).resolves.toBeUndefined();

    expect(apiHarness.fetchRemote).toHaveBeenCalledWith('project-1');
    expect(apiHarness.upsertRemote).toHaveBeenCalledTimes(1);
    expect(storeState.projects[0].sync).toMatchObject({
      enabled: true,
      lastError: 'Cloud storage unavailable',
    });
    expect(storeState.setSyncBusy).toHaveBeenCalledWith('project-1', 'Backing up…');
    expect(storeState.setSyncBusy).toHaveBeenLastCalledWith('project-1', null);
    expect(storeState.syncBusy).toEqual({});
  });
});
