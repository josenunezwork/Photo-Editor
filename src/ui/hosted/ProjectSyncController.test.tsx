// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const controllerMocks = vi.hoisted(() => ({
  adoptRemoteProjectIfCurrentV1: vi.fn(),
  asSyncClient: vi.fn(),
  beginProjectSyncConsentV1: vi.fn(),
  commitProjectSyncMetaIfCurrentV1: vi.fn(),
  commitDisabledProjectSyncMetaIfCurrentV2: vi.fn(),
  clearProjectSyncOperationV2: vi.fn(),
  createProjectSyncApi: vi.fn(),
  deleteProjectDocumentSnapshot: vi.fn(),
  disableProjectSyncConsentV1: vi.fn(),
  getState: vi.fn(),
  installRemoteProjectLocalOnlyV1: vi.fn(),
  loadProjectSyncAuthoritiesForAccountV1: vi.fn(),
  loadProjectDocumentSnapshot: vi.fn(),
  readProjectIncarnationV1: vi.fn(),
  readProjectSyncDeleteFenceV2: vi.fn(),
  readProjectSyncOperationV2: vi.fn(),
  readProjectSyncWriteReplayV2: vi.fn(),
  readProjectSyncAuthorityV1: vi.fn(),
  registerProjectSyncBackend: vi.fn(),
  registerProjectSyncBootstrap: vi.fn(),
  bootstrap: null as { accountId: string; retry(): void } | null,
  reserveProjectSyncOperationV2: vi.fn(),
  saveProjectDocumentSnapshotDetailed: vi.fn(),
  snapshotToSyncArchive: vi.fn(),
  subscribe: vi.fn(),
  syncArchiveToSnapshot: vi.fn(),
}));

vi.mock('@/lib/library/libraryDb', () => ({
  adoptRemoteProjectIfCurrentV1: controllerMocks.adoptRemoteProjectIfCurrentV1,
  beginProjectSyncConsentV1: controllerMocks.beginProjectSyncConsentV1,
  commitProjectSyncMetaIfCurrentV1: controllerMocks.commitProjectSyncMetaIfCurrentV1,
  commitDisabledProjectSyncMetaIfCurrentV2: controllerMocks.commitDisabledProjectSyncMetaIfCurrentV2,
  clearProjectSyncOperationV2: controllerMocks.clearProjectSyncOperationV2,
  disableProjectSyncConsentV1: controllerMocks.disableProjectSyncConsentV1,
  installRemoteProjectLocalOnlyV1: controllerMocks.installRemoteProjectLocalOnlyV1,
  loadProjectSyncAuthoritiesForAccountV1: controllerMocks.loadProjectSyncAuthoritiesForAccountV1,
  readProjectIncarnationV1: controllerMocks.readProjectIncarnationV1,
  readProjectSyncDeleteFenceV2: controllerMocks.readProjectSyncDeleteFenceV2,
  readProjectSyncOperationV2: controllerMocks.readProjectSyncOperationV2,
  readProjectSyncWriteReplayV2: controllerMocks.readProjectSyncWriteReplayV2,
  readProjectSyncAuthorityV1: controllerMocks.readProjectSyncAuthorityV1,
  reserveProjectSyncOperationV2: controllerMocks.reserveProjectSyncOperationV2,
  withLibraryThumbnailDataUrls: (project: unknown) => Promise.resolve(project),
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

vi.mock('@/state/libraryStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/state/libraryStore')>()),
  registerProjectSyncBackend: controllerMocks.registerProjectSyncBackend,
  registerProjectSyncBootstrap: controllerMocks.registerProjectSyncBootstrap,
  useLibraryStore: {
    getState: controllerMocks.getState,
    subscribe: controllerMocks.subscribe,
  },
}));

import { SYNC_UNAVAILABLE_MESSAGE } from '@/lib/library/cloudBackupFailure';

import type { ProjectSyncApi, RemoteProjectDescriptor, RemoteProjectRow } from '@/lib/hosted/projectSync';
import type { ProjectSyncFenceV1 } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject, LibraryProjectSyncMeta } from '@/lib/library/types';
import type { ProjectSyncBackend, RemoteProjectSummary } from '@/state/libraryStore';

import ProjectSyncController from './ProjectSyncController';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const INCARNATION = '22222222-2222-4222-8222-222222222222';
const CONSENT_EPOCH = '33333333-3333-4333-8333-333333333333';
const BACKUP_GENERATION = '44444444-4444-4444-8444-444444444444';
const OPERATION_ID = '55555555-5555-4555-8555-555555555555';
const CONTROLLER_PROPS = {
  isAuthorityCurrent: () => true,
  leaseId: 'lease-1',
  sessionGeneration: 1,
} as const;

interface ApiHarness {
  api: ProjectSyncApi;
  deleteRemote: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;
  downloadDocumentArchive: ReturnType<typeof vi.fn<ProjectSyncApi['downloadDocumentArchive']>>;
  fetchRemote: ReturnType<typeof vi.fn<(id: string) => Promise<RemoteProjectDescriptor | null>>>;
  listRemote: ReturnType<typeof vi.fn<() => Promise<RemoteProjectDescriptor[]>>>;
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
    backupGeneration: BACKUP_GENERATION,
    updatedAtMs: 3_000,
    ...overrides,
  };
}

function createApi(rows: RemoteProjectRow[] = []): ApiHarness {
  const listRemote = vi.fn<() => Promise<RemoteProjectDescriptor[]>>(async () => (
    rows.map((project) => ({ status: 'readable', project }))
  ));
  const fetchRemote = vi.fn<(id: string) => Promise<RemoteProjectDescriptor | null>>(async (id) => {
    const project = rows.find((row) => row.id === id);
    return project ? { status: 'readable', project } : null;
  });
  const upsertRemote = vi.fn<(row: RemoteProjectRow) => Promise<{ rev: number }>>(async () => ({ rev: 9 }));
  const deleteRemote = vi.fn<(id: string) => Promise<void>>(async () => undefined);
  const uploadDocumentArchive = vi.fn<(
    projectId: string,
    docId: string,
    bytes: Uint8Array,
  ) => Promise<void>>(async () => undefined);
  const downloadDocumentArchive = vi.fn<ProjectSyncApi['downloadDocumentArchive']>(async () => new Uint8Array());
  const removeProjectObjects = vi.fn<(
    projectId: string,
    docIds: string[],
  ) => Promise<void>>(async () => undefined);
  return {
    api: {
      getProtocol: async () => null,
      downloadDocumentArchive,
      fetchRemote,
      listRemote,
      mutations: {
        beginWrite: async (request) => ({
          outcome: 'ready' as const,
          operationId: request.operationId,
          target: request.expected ?? { generation: BACKUP_GENERATION, rev: 0, exists: false as const },
          expiresAt: '2030-01-01T00:00:00.000Z',
          uploads: [],
        }),
        uploadPreparedArchive: async (_item, bytes) => uploadDocumentArchive('', '', bytes),
        commitWrite: async (operationId, row) => {
          const committed = await upsertRemote({
            ...row,
            backupGeneration: BACKUP_GENERATION,
            documents: [...row.documents],
            rev: 9,
          });
          return {
            outcome: 'committed' as const,
            operationId,
            generation: BACKUP_GENERATION,
            rev: committed.rev,
            exists: true as const,
          };
        },
        abandonWrite: async (operationId) => ({ outcome: 'abandoned' as const, operationId, paths: [] }),
        deleteRemote: async (request) => {
          await deleteRemote(request.projectId);
          return { outcome: 'deleted' as const, operationId: request.operationId, generation: BACKUP_GENERATION,
            rev: request.expected.rev + 1, exists: false as const, cleanupPaths: [] };
        },
        listCleanup: async () => [],
        removeCleanupObjects: async (paths) => removeProjectObjects('', [...paths]),
        completeCleanup: async () => 'cleaned' as const,
      },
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
    syncAuthorityAccountId: null as string | null,
    syncAuthorityByProjectId: {} as Record<string, boolean | undefined>,
    syncAuthorityReady: false,
    applyRemoteProjectMetadata: vi.fn<(next: LibraryProject) => Promise<void>>(),
    materializeRemotePendingDocument: vi.fn(async () => ({ status: 'missing' as const })),
    updateProjectSyncMeta: vi.fn<(
      projectId: string,
      sync: LibraryProjectSyncMeta | undefined,
    ) => Promise<void>>(),
    setRemoteProjects: vi.fn<(list: RemoteProjectSummary[]) => void>(),
    setSyncBusy: vi.fn<(projectId: string, label: string | null) => void>(),
    setSyncAuthorityProjection: vi.fn(),
    beginSyncAuthorityProjection: vi.fn(),
    failSyncAuthorityProjection: vi.fn(),
    setProjectSyncAuthority: vi.fn(),
    clearSyncAuthorityProjection: vi.fn(),
    applySyncProjectPostimage: vi.fn(),
    deleteProject: vi.fn(),
  };
  state.beginSyncAuthorityProjection.mockImplementation((accountId: string) => {
    state.syncAuthorityAccountId = accountId;
    state.syncAuthorityByProjectId = {};
    state.syncAuthorityReady = false;
  });
  state.failSyncAuthorityProjection.mockImplementation((accountId: string) => {
    state.syncAuthorityAccountId = accountId;
    state.syncAuthorityByProjectId = {};
    state.syncAuthorityReady = false;
  });
  state.setSyncAuthorityProjection.mockImplementation((
    accountId: string,
    enabledProjectIds: readonly string[],
    disabledProjectIds: readonly string[] = [],
  ) => {
    const next: Record<string, boolean | undefined> = {};
    for (const id of disabledProjectIds) next[id] = false;
    for (const id of enabledProjectIds) next[id] = true;
    state.syncAuthorityAccountId = accountId;
    state.syncAuthorityByProjectId = next;
    state.syncAuthorityReady = true;
  });
  state.setProjectSyncAuthority.mockImplementation((
    accountId: string,
    projectId: string,
    enabled: boolean | undefined,
  ) => {
    if (state.syncAuthorityAccountId !== accountId) return;
    const next = { ...state.syncAuthorityByProjectId };
    if (enabled === undefined) delete next[projectId];
    else next[projectId] = enabled;
    state.syncAuthorityByProjectId = next;
  });
  state.clearSyncAuthorityProjection.mockImplementation(() => {
    state.syncAuthorityAccountId = null;
    state.syncAuthorityByProjectId = {};
    state.syncAuthorityReady = false;
  });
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
  controllerMocks.readProjectSyncDeleteFenceV2.mockResolvedValue(null);
  controllerMocks.readProjectSyncOperationV2.mockResolvedValue(null);
  controllerMocks.readProjectSyncWriteReplayV2.mockResolvedValue(null);
  controllerMocks.reserveProjectSyncOperationV2.mockImplementation(async (
    _accountId: string,
    projectId: string,
    kind: 'write' | 'delete',
    requestFingerprint: string,
  ) => ({
    status: 'ready',
    reused: false,
    operation: {
      id: ['project-sync-operation-v2', projectId],
      version: 'project-sync-operation-v2',
      projectIncarnation: kind === 'write' ? INCARNATION : null,
      boundUserId: USER_ID,
      consentEpoch: kind === 'write' ? CONSENT_EPOCH : null,
      operationId: OPERATION_ID,
      kind,
      requestFingerprint,
    },
  }));
  controllerMocks.clearProjectSyncOperationV2.mockResolvedValue(true);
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
  controllerMocks.commitDisabledProjectSyncMetaIfCurrentV2.mockReset();
  controllerMocks.clearProjectSyncOperationV2.mockReset();
  controllerMocks.createProjectSyncApi.mockReset();
  controllerMocks.deleteProjectDocumentSnapshot.mockReset();
  controllerMocks.disableProjectSyncConsentV1.mockReset();
  controllerMocks.getState.mockReset();
  controllerMocks.loadProjectDocumentSnapshot.mockReset();
  controllerMocks.installRemoteProjectLocalOnlyV1.mockReset();
  controllerMocks.loadProjectSyncAuthoritiesForAccountV1.mockReset();
  controllerMocks.readProjectIncarnationV1.mockReset();
  controllerMocks.readProjectSyncDeleteFenceV2.mockReset();
  controllerMocks.readProjectSyncOperationV2.mockReset();
  controllerMocks.readProjectSyncWriteReplayV2.mockReset();
  controllerMocks.readProjectSyncAuthorityV1.mockReset();
  controllerMocks.registerProjectSyncBackend.mockReset();
  controllerMocks.registerProjectSyncBootstrap.mockReset();
  controllerMocks.reserveProjectSyncOperationV2.mockReset();
  controllerMocks.saveProjectDocumentSnapshotDetailed.mockReset();
  controllerMocks.snapshotToSyncArchive.mockReset();
  controllerMocks.subscribe.mockReset();
  controllerMocks.syncArchiveToSnapshot.mockReset();
  controllerMocks.asSyncClient.mockImplementation((value) => value);
  controllerMocks.bootstrap = null;
  controllerMocks.registerProjectSyncBootstrap.mockImplementation((bootstrap: {
    accountId: string;
    retry(): void;
  }) => {
    controllerMocks.bootstrap = bootstrap;
    return () => {
      if (controllerMocks.bootstrap === bootstrap) controllerMocks.bootstrap = null;
    };
  });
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
    const view = render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={getSyncClient} userId={USER_ID} />);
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
      status: 'readable',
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

  it('does not project another account\'s local-only row as a retryable disabled binding', async () => {
    const local = project({
      id: 'project-1',
      sync: syncMeta({ enabled: false, lastError: 'Cloud copy deletion failed: unavailable' }),
    });
    installHarness([local]);
    controllerMocks.readProjectSyncAuthorityV1.mockResolvedValue({
      status: 'local-only', project: local, reason: 'account-mismatch',
    });
    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);
    const backend = await registeredBackend();

    await backend.refresh();

    expect(storeState.setProjectSyncAuthority).toHaveBeenCalledWith(USER_ID, local.id, undefined);
    expect(storeState.setProjectSyncAuthority).not.toHaveBeenCalledWith(USER_ID, local.id, false);
  });

  it('does not register or refresh when the opaque client fails structural validation', async () => {
    controllerMocks.asSyncClient.mockImplementation(() => {
      throw new Error('unusable client');
    });
    const addListener = vi.spyOn(window, 'addEventListener');
    const getSyncClient = vi.fn(() => ({ incomplete: true }));

    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={getSyncClient} userId={USER_ID} />);

    await waitFor(() => expect(getSyncClient).toHaveBeenCalledTimes(1));
    expect(controllerMocks.createProjectSyncApi).not.toHaveBeenCalled();
    expect(controllerMocks.registerProjectSyncBackend).not.toHaveBeenCalled();
    expect(controllerMocks.subscribe).not.toHaveBeenCalled();
    expect(addListener.mock.calls.filter(([event]) => event === 'online')).toHaveLength(0);
    expect(apiHarness.listRemote).not.toHaveBeenCalled();
  });

  it('does not register when the exact auth and lease binding changes during protocol discovery', async () => {
    let resolveApi: ((api: ProjectSyncApi) => void) | undefined;
    controllerMocks.createProjectSyncApi.mockReturnValue(new Promise<ProjectSyncApi>((resolve) => {
      resolveApi = resolve;
    }));
    let authorityCurrent = true;
    render(<ProjectSyncController
      {...CONTROLLER_PROPS}
      getSyncClient={() => ({})}
      isAuthorityCurrent={() => authorityCurrent}
      userId={USER_ID}
    />);
    await waitFor(() => expect(controllerMocks.createProjectSyncApi).toHaveBeenCalledTimes(1));

    authorityCurrent = false;
    resolveApi!(apiHarness.api);
    await Promise.resolve();
    await Promise.resolve();

    expect(controllerMocks.loadProjectSyncAuthoritiesForAccountV1).not.toHaveBeenCalled();
    expect(controllerMocks.registerProjectSyncBackend).not.toHaveBeenCalled();
    expect(apiHarness.listRemote).not.toHaveBeenCalled();
  });

  it('settles a sidecar load failure and retries the exact account initialization', async () => {
    controllerMocks.loadProjectSyncAuthoritiesForAccountV1.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);

    await waitFor(() => expect(storeState.failSyncAuthorityProjection).toHaveBeenCalledWith(USER_ID));
    expect(storeState.beginSyncAuthorityProjection).toHaveBeenCalledTimes(1);
    expect(storeState.clearSyncAuthorityProjection).not.toHaveBeenCalled();
    expect(controllerMocks.registerProjectSyncBackend).not.toHaveBeenCalled();

    controllerMocks.bootstrap?.retry();

    await registeredBackend();
    expect(storeState.beginSyncAuthorityProjection).toHaveBeenCalledTimes(2);
    expect(storeState.setSyncAuthorityProjection).toHaveBeenCalledWith(USER_ID, [], []);
  });

  it('ignores an older initialization attempt after retry succeeds', async () => {
    let resolveFirst: ((api: ProjectSyncApi) => void) | undefined;
    let resolveSecond: ((api: ProjectSyncApi) => void) | undefined;
    controllerMocks.createProjectSyncApi
      .mockReturnValueOnce(new Promise<ProjectSyncApi>((resolve) => { resolveFirst = resolve; }))
      .mockReturnValueOnce(new Promise<ProjectSyncApi>((resolve) => { resolveSecond = resolve; }));
    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);
    await waitFor(() => expect(controllerMocks.createProjectSyncApi).toHaveBeenCalledTimes(1));

    controllerMocks.bootstrap?.retry();
    await waitFor(() => expect(controllerMocks.createProjectSyncApi).toHaveBeenCalledTimes(2));
    resolveSecond!(apiHarness.api);
    await registeredBackend();
    resolveFirst!(apiHarness.api);
    await Promise.resolve();
    await Promise.resolve();

    expect(controllerMocks.registerProjectSyncBackend.mock.calls.filter(([value]) => value !== null)).toHaveLength(1);
    expect(storeState.failSyncAuthorityProjection).not.toHaveBeenCalled();
    expect(controllerMocks.loadProjectSyncAuthoritiesForAccountV1).toHaveBeenCalledTimes(1);
  });

  it('queues a fresh backup after authority loading so edits during setup are not missed', async () => {
    const initial = project({ id: 'p1', name: 'Before setup', sync: syncMeta({ remoteRev: null }) });
    installHarness([initial]);
    apiHarness.listRemote.mockRejectedValueOnce(new Error('initial list unavailable'));
    let resolveAuthorities: ((value: readonly unknown[]) => void) | undefined;
    controllerMocks.loadProjectSyncAuthoritiesForAccountV1.mockReturnValue(new Promise((resolve) => {
      resolveAuthorities = resolve;
    }));
    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);
    await waitFor(() => expect(controllerMocks.loadProjectSyncAuthoritiesForAccountV1).toHaveBeenCalledTimes(1));
    storeState.projects = [{ ...initial, name: 'Edited during setup', updatedAt: initial.updatedAt + 1 }];
    resolveAuthorities!([{
      status: 'enabled',
      project: initial,
      fence: {
        projectId: 'p1',
        projectIncarnation: INCARNATION,
        boundUserId: USER_ID,
        consentEpoch: CONSENT_EPOCH,
        projectUpdatedAt: initial.updatedAt,
        expectedSync: initial.sync,
      },
    }]);

    await waitFor(() => expect(apiHarness.upsertRemote).toHaveBeenCalledTimes(1));
    expect(apiHarness.upsertRemote.mock.calls[0]?.[0].name).toBe('Edited during setup');
  });

  it('retries a connection-stopped backup when the browser comes back online and stops listening on unmount', async () => {
    const stopped = project({
      id: 'p1',
      sync: syncMeta({ remoteRev: null, syncedAt: null, lastError: SYNC_UNAVAILABLE_MESSAGE }),
    });
    installHarness([stopped]);
    apiHarness.listRemote.mockRejectedValue(new Error(SYNC_UNAVAILABLE_MESSAGE));
    apiHarness.fetchRemote.mockRejectedValueOnce(new Error(SYNC_UNAVAILABLE_MESSAGE));
    controllerMocks.loadProjectSyncAuthoritiesForAccountV1.mockResolvedValue([{
      status: 'enabled',
      project: stopped,
      fence: {
        projectId: 'p1',
        projectIncarnation: INCARNATION,
        boundUserId: USER_ID,
        consentEpoch: CONSENT_EPOCH,
        projectUpdatedAt: stopped.updatedAt,
        expectedSync: stopped.sync,
      },
    }]);

    const view = render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);
    await registeredBackend();
    await waitFor(() => expect(apiHarness.fetchRemote).toHaveBeenCalledTimes(1));
    expect(apiHarness.upsertRemote).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('online'));
    await waitFor(() => expect(apiHarness.upsertRemote).toHaveBeenCalledTimes(1));

    const fetchCallsBeforeUnmount = apiHarness.fetchRemote.mock.calls.length;
    view.unmount();
    window.dispatchEvent(new Event('online'));
    await Promise.resolve();
    expect(apiHarness.fetchRemote).toHaveBeenCalledTimes(fetchCallsBeforeUnmount);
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
    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);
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

    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);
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

    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);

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
    render(<ProjectSyncController {...CONTROLLER_PROPS} getSyncClient={() => ({})} userId={USER_ID} />);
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
