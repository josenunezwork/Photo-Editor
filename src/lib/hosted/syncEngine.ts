/**
 * Cloud-backup sync engine (IMP7 "Projects, Round 2"). This is the wave-2
 * implementation of the {@link ProjectSyncBackend} seam declared in the library
 * store: it owns the last-write-wins reconcile, the archive upload/download
 * choreography, and the mutation-driven debounced push. Everything here lives in
 * the lazy hosted chunk — it is imported only by {@link import('@/ui/hosted/ProjectSyncController')},
 * which itself only mounts inside the already-lazy {@link import('@/ui/hosted/HostedAccessGateImpl')}.
 *
 * The engine is a pure factory: every side-effecting collaborator (the transport
 * API, the store slice, the archive codec, the tile-snapshot store, and even the
 * clock) is injected through {@link SyncEngineDeps}. That keeps the whole
 * last-write-wins state machine unit-testable in the node vitest environment with
 * plain fakes — no supabase-js, no IndexedDB, no canvas.
 *
 * ## Model (see the IMP7 design brief)
 * - Feature name in all bookkeeping is **Cloud backup** — semantics are
 *   last-write-wins by client `updatedAt`, at project granularity.
 * - A server `rev` counter detects that the remote advanced since our last pull.
 *   On a push we compare `rev`: if it drifted and the remote is newer we adopt
 *   the remote (a pull); if it drifted but we are newer we overwrite and record
 *   `replacedRemoteAt` (the informational "Cloud copy replaced" notice).
 * - Only **snapshot-source** documents upload an archive (`archived` on the
 *   remote row); **handle-source** on-disk files never leave the device — only
 *   their metadata travels, surfacing remotely as an "On another device"
 *   placeholder.
 * - Sync bookkeeping, analytics counters, recents, and file handles are never
 *   uploaded; {@link remoteRowFromProject} is the single outbound boundary and
 *   structurally cannot leak them.
 */

import { remoteRowFromProject } from '@/lib/hosted/projectSync';
import type {
  ProjectColorTag,
  ProjectSyncApi,
  RemoteDocumentMeta,
  RemoteProjectRow,
  SyncableProject,
  SyncableProjectDocument,
  SyncableProjectDocumentSource,
} from '@/lib/hosted/projectSync';
import type {
  LoadedProjectDocumentSnapshot,
  ProjectDocumentSnapshotInput,
  SavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import type { SyncArchiveSnapshot } from '@/lib/library/syncArchive';
import type {
  LibraryDocumentRef,
  LibraryProject,
  LibraryProjectSyncMeta,
} from '@/lib/library/types';
import type {
  ProjectMutationResult,
  ProjectSyncAuthorityStateV1,
  ProjectSyncFenceV1,
  ProjectSyncMutationResultV1,
} from '@/lib/library/libraryDb';
import type { ProjectSyncBackend, RemoteProjectSummary } from '@/state/libraryStore';

// ---------------------------------------------------------------------------
// Injected collaborators
// ---------------------------------------------------------------------------

/**
 * The narrow slice of {@link import('@/state/libraryStore').useLibraryStore} the
 * engine reads and writes. Modelled structurally so tests pass a plain object.
 */
export interface SyncEngineStore {
  /** Snapshot of the current durable projects (newest-updated first). */
  getProjects(): readonly LibraryProject[];
  /** Snapshot of the cached remote-only ("In cloud") summaries. */
  getRemoteProjects(): readonly RemoteProjectSummary[];
  /** Reads account-bound upload authority from the durable project sidecars. */
  readAuthority(projectId: string): Promise<ProjectSyncAuthorityStateV1>;
  /** Creates a fresh explicit consent binding and epoch. */
  beginConsent(projectId: string): Promise<ProjectSyncMutationResultV1>;
  /** Rotates and disables consent when the exact fence is still current. */
  disableConsent(fence: ProjectSyncFenceV1, sync: LibraryProjectSyncMeta): Promise<ProjectSyncMutationResultV1>;
  /** Publishes sync metadata only when the exact durable fence remains current. */
  commitSyncMeta(fence: ProjectSyncFenceV1, sync: LibraryProjectSyncMeta): Promise<ProjectSyncMutationResultV1>;
  /** Adopts a remote row from the fresh durable project preimage under the fence. */
  adoptRemote(
    fence: ProjectSyncFenceV1,
    buildNext: (fresh: LibraryProject) => LibraryProject,
  ): Promise<ProjectSyncMutationResultV1>;
  /** Installs a remote-only project with a fresh incarnation and no consent. */
  installRemoteLocalOnly(project: LibraryProject): Promise<ProjectSyncMutationResultV1>;
  /** Returns the current project incarnation, creating it for a legacy project. */
  readProjectIncarnation(projectId: string): Promise<string | null>;
  /** Deletes only the exact project incarnation and its local consent row. */
  deleteLocalProject(projectId: string, expectedIncarnation: string): Promise<void>;
  /** Mirrors one durable authority read into the account-bound UI projection. */
  publishAuthority(state: ProjectSyncAuthorityStateV1): void;
  /** Mirrors one durable conditional-write result into cache/projection. */
  publishMutation(result: ProjectSyncMutationResultV1): void;
  /** Atomically materializes a still-pending remote placeholder from the durable row. */
  materializeRemotePendingDocument(
    projectId: string,
    documentId: string,
    saved: SavedProjectDocumentSnapshot,
    expectedIncarnation: string,
  ): Promise<ProjectMutationResult>;
  /** Replaces the cached remote-only summaries. */
  setRemoteProjects(list: RemoteProjectSummary[]): void;
  /** Sets (or, with `null`, clears) a project's ephemeral busy label. */
  setSyncBusy(projectId: string, label: string | null): void;
}

/** The archive codec seam (defaults, in production, to the library codec functions). */
export interface SyncEngineCodec {
  snapshotToSyncArchive(snapshot: LoadedProjectDocumentSnapshot): Promise<Uint8Array>;
  syncArchiveToSnapshot(bytes: Uint8Array): Promise<SyncArchiveSnapshot>;
}

/** The durable tile-snapshot seam (defaults to the `projectDocuments` helpers). */
export interface SyncEngineSnapshots {
  loadProjectDocumentSnapshot(tileDocumentId: string): Promise<LoadedProjectDocumentSnapshot | null>;
  saveProjectDocumentSnapshotDetailed(input: ProjectDocumentSnapshotInput): Promise<SavedProjectDocumentSnapshot>;
  deleteProjectDocumentSnapshot(tileDocumentId: string): Promise<void>;
}

/**
 * The subscribe surface the engine watches for mutation-driven pushes. The
 * controller adapts `useLibraryStore.subscribe` down to this projects-only shape
 * so the engine never depends on the full store state type.
 */
export type ProjectsSubscribe = (
  listener: (projects: readonly LibraryProject[], previous: readonly LibraryProject[]) => void,
) => () => void;

export interface SyncEngineDeps {
  accountId: string;
  api: ProjectSyncApi;
  store: SyncEngineStore;
  codec: SyncEngineCodec;
  snapshots: SyncEngineSnapshots;
  /** Monotonic clock; injected so tests can pin `syncedAt`/`replacedRemoteAt`. */
  now(): number;
  /** Debounce window for mutation-driven pushes. Defaults to 3000ms. */
  debounceMs?: number;
}

/**
 * The engine value: the seven {@link ProjectSyncBackend} methods the store/UI
 * call, plus two lifecycle methods the controller drives ({@link ProjectSyncEngine.watchStore}
 * and {@link ProjectSyncEngine.dispose}). The extra methods keep it structurally
 * assignable to `ProjectSyncBackend` for `registerProjectSyncBackend`.
 */
export interface ProjectSyncEngine extends ProjectSyncBackend {
  /** Subscribes to the projects array and schedules debounced pushes on change. */
  watchStore(subscribe: ProjectsSubscribe): void;
  /** Synchronously invalidates all account/project owners before auth teardown. */
  invalidateForAuthChange(): void;
  /** Cancels pending debounced pushes and unsubscribes. Idempotent. */
  dispose(): void;
}

const DEFAULT_DEBOUNCE_MS = 3_000;

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return 'Cloud backup failed.';
}

/** Maps a local document ref's source down to the outbound serializer's shape. */
function syncableSource(source: LibraryDocumentRef['source']): SyncableProjectDocumentSource {
  switch (source.kind) {
    case 'snapshot':
      return { kind: 'snapshot' };
    case 'handle':
      return { kind: 'handle' };
    case 'placeholder':
      // A placeholder remembers the remote kind so a round-trip cannot rewrite a
      // snapshot into a device-file (or vice-versa).
      return { kind: 'placeholder', remoteKind: source.reason === 'remote-pending' ? 'snapshot' : 'device-file' };
    default:
      return { kind: 'handle' };
  }
}

/** Adapts a local {@link LibraryProject} to the outbound {@link SyncableProject}. */
function toSyncableProject(project: LibraryProject): SyncableProject {
  const documents: SyncableProjectDocument[] = project.documents.map((doc) => ({
    id: doc.id,
    title: doc.title,
    width: doc.width,
    height: doc.height,
    layerCount: doc.layerCount,
    thumbnail: doc.thumbnail,
    addedAt: doc.addedAt,
    source: syncableSource(doc.source),
    // Editorial cull metadata rides to the outbound boundary; `remoteRowFromProject`
    // drops absent/invalid values. `versions[]` is deliberately never forwarded.
    ...(doc.rating !== undefined ? { rating: doc.rating } : {}),
    ...(doc.flag !== undefined ? { flag: doc.flag } : {}),
  }));
  return {
    id: project.id,
    name: project.name,
    notes: project.notes ?? '',
    colorTag: project.colorTag ?? null,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    documents,
  };
}

/**
 * Builds the placeholder ref for a remote-only document (no local bytes). An
 * `archived` remote doc is a snapshot whose artifact is downloadable
 * (`remote-pending`); an un-archived one is the origin device's on-disk file
 * (`remote-handle`), only re-openable there.
 */
/**
 * REMOTE-WINS adoption of a document's editorial cull metadata (rating/flag).
 * Absence on the remote clears the local value, so a culling decision made on
 * another device (including clearing one) survives the pull. `versions[]` is
 * local-only and never travels, so it is untouched here.
 */
function applyRemoteCullMetadata(ref: LibraryDocumentRef, doc: RemoteDocumentMeta): void {
  if (doc.rating === undefined) {
    delete ref.rating;
  } else {
    ref.rating = doc.rating;
  }
  if (doc.flag === undefined) {
    delete ref.flag;
  } else {
    ref.flag = doc.flag;
  }
}

function placeholderRefFromRemote(doc: RemoteDocumentMeta): LibraryDocumentRef {
  const ref: LibraryDocumentRef = {
    id: doc.id,
    title: doc.title,
    width: doc.width,
    height: doc.height,
    layerCount: doc.layerCount,
    thumbnail: doc.thumbnail,
    addedAt: doc.addedAt,
    source: { kind: 'placeholder', reason: doc.archived ? 'remote-pending' : 'remote-handle' },
  };
  applyRemoteCullMetadata(ref, doc);
  return ref;
}

/**
 * Carries the tile store's authoritative fidelity classification onto a newly
 * materialized local source. Older tile-store seams did not return a marker, so
 * deliberately omit it in that case rather than inventing a classification.
 */
function snapshotSourceFromSaved(saved: SavedProjectDocumentSnapshot): LibraryDocumentRef['source'] {
  return {
    kind: 'snapshot',
    tileDocumentId: saved.tileDocumentId,
    ...(saved.fidelity !== undefined ? { fidelity: saved.fidelity } : {}),
  };
}

/** The first remote document carrying a thumbnail (the "In cloud" card cover). */
function firstThumbnail(documents: readonly RemoteDocumentMeta[]): string | null {
  for (const doc of documents) {
    if (doc.thumbnail) return doc.thumbnail;
  }
  return null;
}

/** Projects a validated remote row down to the store's flat summary shape. */
function summaryFromRow(row: RemoteProjectRow): RemoteProjectSummary {
  return {
    id: row.id,
    name: row.name,
    notes: row.notes,
    colorTag: row.colorTag,
    updatedAt: row.updatedAtMs,
    documentCount: row.documents.length,
    thumbnail: firstThumbnail(row.documents),
  };
}

/** Applies a remote row's optional `colorTag` onto a project, deleting when null. */
function applyColorTag(project: LibraryProject, colorTag: ProjectColorTag | null): void {
  if (colorTag === null) {
    delete project.colorTag;
  } else {
    project.colorTag = colorTag;
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export function createSyncEngine(deps: SyncEngineDeps): ProjectSyncEngine {
  const { accountId, api, store, codec, snapshots } = deps;
  const now = deps.now;
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;

  interface ProjectOperationOwner {
    accountId: string;
    generation: number;
    pendingBackup: boolean;
    pendingRefresh: RemoteProjectRow | null | undefined;
    runner: Promise<void> | null;
    busyToken: symbol | null;
  }

  const owners = new Map<string, ProjectOperationOwner>();
  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let unsubscribe: (() => void) | null = null;
  let active = true;

  function ownerFor(projectId: string): ProjectOperationOwner {
    let owner = owners.get(projectId);
    if (!owner) {
      owner = {
        accountId,
        generation: 0,
        pendingBackup: false,
        pendingRefresh: undefined,
        runner: null,
        busyToken: null,
      };
      owners.set(projectId, owner);
    }
    return owner;
  }

  function ownerIsCurrent(owner: ProjectOperationOwner, generation: number): boolean {
    return active && owner.accountId === accountId && owner.generation === generation;
  }

  function sameFence(left: ProjectSyncFenceV1, right: ProjectSyncFenceV1): boolean {
    const leftSync = left.expectedSync;
    const rightSync = right.expectedSync;
    return left.projectId === right.projectId
      && left.projectIncarnation === right.projectIncarnation
      && left.boundUserId === right.boundUserId
      && left.consentEpoch === right.consentEpoch
      && left.projectUpdatedAt === right.projectUpdatedAt
      && (leftSync === undefined || rightSync === undefined
        ? leftSync === rightSync
        : leftSync.enabled === rightSync.enabled
          && leftSync.syncedAt === rightSync.syncedAt
          && leftSync.remoteRev === rightSync.remoteRev
          && leftSync.lastError === rightSync.lastError
          && leftSync.replacedRemoteAt === rightSync.replacedRemoteAt);
  }

  async function mayWriteRemote(
    owner: ProjectOperationOwner,
    generation: number,
    fence: ProjectSyncFenceV1,
  ): Promise<boolean> {
    if (!ownerIsCurrent(owner, generation)) return false;
    const authority = await store.readAuthority(fence.projectId);
    if (!ownerIsCurrent(owner, generation)) return false;
    store.publishAuthority(authority);
    return authority.status === 'enabled' && sameFence(authority.fence, fence);
  }

  function clearTimer(projectId: string): void {
    const timer = debounceTimers.get(projectId);
    if (timer) clearTimeout(timer);
    debounceTimers.delete(projectId);
  }

  function invalidateOwner(projectId: string): Promise<void> | null {
    const owner = ownerFor(projectId);
    owner.generation += 1;
    owner.pendingBackup = false;
    owner.pendingRefresh = undefined;
    clearTimer(projectId);
    owner.busyToken = null;
    store.setSyncBusy(projectId, null);
    return owner.runner;
  }

  function buildRemoteProject(fresh: LibraryProject, row: RemoteProjectRow): LibraryProject {
    const localById = new Map(fresh.documents.map((ref) => [ref.id, ref] as const));
    const documents: LibraryDocumentRef[] = row.documents.map((doc) => {
      const existing = localById.get(doc.id);
      if (!existing) return placeholderRefFromRemote(doc);
      const merged = { ...existing, title: doc.title };
      applyRemoteCullMetadata(merged, doc);
      return merged;
    });
    const merged: LibraryProject = {
      ...fresh,
      name: row.name,
      notes: row.notes,
      updatedAt: row.updatedAtMs,
      documents,
      sync: {
        enabled: true,
        syncedAt: now(),
        remoteRev: row.rev,
        lastError: null,
        replacedRemoteAt: null,
      },
    };
    applyColorTag(merged, row.colorTag);
    return merged;
  }

  /**
   * REMOTE-WINS reconcile: adopts the remote row's metadata onto `local`,
   * reconciling documents by id (kept local refs keep their source/analytics but
   * adopt the remote title; remote-only docs become placeholder refs; local refs
   * absent remotely are dropped and their snapshots cascade-deleted). Records the
   * remote `rev` and clears any error/replaced flag.
   */
  async function pullRemote(
    fence: ProjectSyncFenceV1,
    row: RemoteProjectRow,
  ): Promise<ProjectSyncMutationResultV1> {
    const result = await store.adoptRemote(fence, (fresh) => buildRemoteProject(fresh, row));
    store.publishMutation(result);
    return result;
  }

  /**
   * Rebuilds a stored artifact into a local snapshot ref. Returns the ref on
   * success, or a placeholder (still `remote-pending`, i.e. downloadable) when
   * the download or reconstruction fails so the document is not silently lost.
   */
  async function materializeArchivedDoc(
    projectId: string,
    doc: RemoteDocumentMeta,
  ): Promise<LibraryDocumentRef> {
    const bytes = await api.downloadDocumentArchive(projectId, doc.id);
    const snapshot = await codec.syncArchiveToSnapshot(bytes);
    const saved = await snapshots.saveProjectDocumentSnapshotDetailed({
      document: snapshot.document,
      composite: snapshot.composite,
      readLayerPixels: (layer) => snapshot.layerPixels.get(layer.id) ?? null,
      readMaskPixels: (layer) => snapshot.maskPixels.get(layer.id) ?? null,
    });
    const ref: LibraryDocumentRef = {
      id: doc.id,
      title: doc.title,
      width: doc.width,
      height: doc.height,
      layerCount: doc.layerCount,
      thumbnail: doc.thumbnail,
      addedAt: doc.addedAt,
      source: snapshotSourceFromSaved(saved),
      storageBytes: saved.estimatedBytes,
    };
    applyRemoteCullMetadata(ref, doc);
    return ref;
  }

  /**
   * Pushes `local` to the cloud. Assumes the caller has already handled rev-drift
   * (pull vs overwrite). Uploads any snapshot-source doc not yet archived
   * remotely, upserts the row with refreshed `archived` flags, removes objects
   * for archived docs no longer present locally, and returns the skip summary
   * (documents too large to back up) plus the new `rev`. Throws on transport
   * failure — the caller records `lastError` and never rethrows to the UI.
   */
  async function push(
    local: LibraryProject,
    remote: RemoteProjectRow | null,
    owner: ProjectOperationOwner,
    generation: number,
    fence: ProjectSyncFenceV1,
  ): Promise<{ rev: number; tooLarge: number; noOp: boolean }> {
    const priorArchived = new Map<string, boolean>();
    for (const doc of remote?.documents ?? []) {
      priorArchived.set(doc.id, doc.archived);
    }

    const snapshotDocs = local.documents.filter((ref) => ref.source.kind === 'snapshot');
    const toUpload = snapshotDocs.filter((ref) => !priorArchived.get(ref.id));

    const localIds = new Set(local.documents.map((ref) => ref.id));
    const removedObjectIds = [...priorArchived.entries()]
      .filter(([id, archived]) => archived && !localIds.has(id))
      .map(([id]) => id);

    // Nothing to change and we already hold the current rev → skip the round-trip.
    // This is what stops a pull (which bumps `updatedAt`) from immediately
    // provoking a redundant echo push.
    if (
      remote
      && remote.rev === (local.sync?.remoteRev ?? null)
      && remote.updatedAtMs === local.updatedAt
      && toUpload.length === 0
      && removedObjectIds.length === 0
    ) {
      return { rev: remote.rev, tooLarge: 0, noOp: true };
    }

    // Every snapshot doc that will be archived on the server after this push:
    // the ones already archived that still exist locally, plus the ones we upload.
    const archivedIds = new Set<string>();
    for (const ref of snapshotDocs) {
      if (priorArchived.get(ref.id)) archivedIds.add(ref.id);
    }

    let tooLarge = 0;
    for (let index = 0; index < toUpload.length; index += 1) {
      const ref = toUpload[index];
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      store.setSyncBusy(local.id, `Backing up ${(index + 1).toString()} of ${toUpload.length.toString()}…`);
      if (ref.source.kind !== 'snapshot') continue;
      const snapshot = await snapshots.loadProjectDocumentSnapshot(ref.source.tileDocumentId);
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      if (!snapshot) {
        // The tile snapshot vanished (e.g. budget eviction); skip it rather than
        // aborting the whole backup.
        continue;
      }
      let archive: Uint8Array;
      try {
        archive = await codec.snapshotToSyncArchive(snapshot);
      } catch {
        // Oversized (> the 50 MiB object cap) — codec throws. Skip + count.
        tooLarge += 1;
        continue;
      }
      if (!await mayWriteRemote(owner, generation, fence)) throw new Error('Cloud backup authority changed.');
      await api.uploadDocumentArchive(local.id, ref.id, archive);
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      archivedIds.add(ref.id);
    }

    const row = remoteRowFromProject(toSyncableProject(local), remote);
    for (const doc of row.documents) {
      doc.archived = archivedIds.has(doc.id);
    }
    if (!await mayWriteRemote(owner, generation, fence)) throw new Error('Cloud backup authority changed.');
    const { rev } = await api.upsertRemote(row);
    if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');

    if (removedObjectIds.length > 0) {
      if (!await mayWriteRemote(owner, generation, fence)) throw new Error('Cloud backup authority changed.');
      await api.removeProjectObjects(local.id, removedObjectIds);
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
    }

    return { rev, tooLarge, noOp: false };
  }

  function scheduleDebouncedBackup(projectId: string): void {
    const existing = debounceTimers.get(projectId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      debounceTimers.delete(projectId);
      void requestBackup(projectId);
    }, debounceMs);
    debounceTimers.set(projectId, timer);
  }

  // -- ProjectSyncBackend -----------------------------------------------------

  async function reconcile(
    owner: ProjectOperationOwner,
    generation: number,
    authority: Extract<ProjectSyncAuthorityStateV1, { status: 'enabled' }>,
    row: RemoteProjectRow | null,
  ): Promise<boolean> {
    if (row === null) {
      const result = await store.disableConsent(authority.fence, {
        enabled: false,
        syncedAt: null,
        remoteRev: null,
        lastError: 'Cloud backup removed on another device',
        replacedRemoteAt: null,
      });
      if (!ownerIsCurrent(owner, generation)) return false;
      store.publishMutation(result);
      return result.status === 'conflict'
        && (result.reason === 'project-changed' || result.reason === 'sync-changed');
    }
    if (row.updatedAtMs > authority.project.updatedAt) {
      const result = await pullRemote(authority.fence, row);
      return result.status === 'conflict'
        && (result.reason === 'project-changed' || result.reason === 'sync-changed');
    }
    if (authority.project.updatedAt > row.updatedAtMs) {
      owner.pendingBackup = true;
      return false;
    }
    if (authority.project.sync?.remoteRev !== row.rev) {
      const result = await store.commitSyncMeta(authority.fence, {
        ...authority.project.sync,
        enabled: true,
        syncedAt: now(),
        remoteRev: row.rev,
        lastError: null,
        replacedRemoteAt: authority.project.sync?.replacedRemoteAt ?? null,
      });
      if (!ownerIsCurrent(owner, generation)) return false;
      store.publishMutation(result);
      return result.status === 'conflict'
        && (result.reason === 'project-changed' || result.reason === 'sync-changed');
    }
    return false;
  }

  async function backupAttempt(
    owner: ProjectOperationOwner,
    generation: number,
    authority: Extract<ProjectSyncAuthorityStateV1, { status: 'enabled' }>,
  ): Promise<boolean> {
    const { project: local, fence } = authority;
    if (!ownerIsCurrent(owner, generation)) return false;
    store.setSyncBusy(local.id, 'Backing up…');
    try {
      const remote = await api.fetchRemote(local.id);
      if (!ownerIsCurrent(owner, generation)) return false;
      let replaced = false;
      if (remote && remote.rev !== local.sync?.remoteRev) {
        if (remote.updatedAtMs > local.updatedAt) {
          const result = await pullRemote(fence, remote);
          return result.status === 'conflict'
            && (result.reason === 'project-changed' || result.reason === 'sync-changed');
        }
        replaced = true;
      }
      const { rev, tooLarge, noOp } = await push(local, remote, owner, generation, fence);
      if (!ownerIsCurrent(owner, generation)) return false;
      const result = await store.commitSyncMeta(fence, {
        enabled: true,
        syncedAt: now(),
        remoteRev: rev,
        lastError: tooLarge > 0
          ? `${tooLarge.toString()} document${tooLarge === 1 ? '' : 's'} too large to back up`
          : null,
        replacedRemoteAt: replaced ? now() : (noOp ? local.sync?.replacedRemoteAt ?? null : null),
      });
      if (!ownerIsCurrent(owner, generation)) return false;
      store.publishMutation(result);
      return result.status === 'conflict'
        && (result.reason === 'project-changed' || result.reason === 'sync-changed');
    } catch (error) {
      if (!ownerIsCurrent(owner, generation)) return false;
      const priorSync: LibraryProjectSyncMeta = local.sync ?? {
        enabled: true,
        syncedAt: null,
        remoteRev: null,
        lastError: null,
        replacedRemoteAt: null,
      };
      const result = await store.commitSyncMeta(fence, {
        ...priorSync,
        enabled: true,
        lastError: messageOf(error),
      });
      if (!ownerIsCurrent(owner, generation)) return false;
      store.publishMutation(result);
      return result.status === 'conflict'
        && (result.reason === 'project-changed' || result.reason === 'sync-changed');
    }
  }

  async function drain(projectId: string, owner: ProjectOperationOwner, generation: number): Promise<void> {
    while (ownerIsCurrent(owner, generation)) {
      const refreshRow = owner.pendingRefresh;
      const wantsBackup = owner.pendingBackup;
      owner.pendingRefresh = undefined;
      owner.pendingBackup = false;
      if (refreshRow === undefined && !wantsBackup) return;
      const authority = await store.readAuthority(projectId);
      if (!ownerIsCurrent(owner, generation)) return;
      store.publishAuthority(authority);
      if (authority.status !== 'enabled') return;
      if (refreshRow !== undefined) {
        const retry = await reconcile(owner, generation, authority, refreshRow);
        if (retry) owner.pendingRefresh = refreshRow;
      }
      if (!ownerIsCurrent(owner, generation)) return;
      if (wantsBackup || owner.pendingBackup) {
        owner.pendingBackup = false;
        const fresh = await store.readAuthority(projectId);
        if (!ownerIsCurrent(owner, generation)) return;
        store.publishAuthority(fresh);
        if (fresh.status !== 'enabled') return;
        if (await backupAttempt(owner, generation, fresh)) owner.pendingBackup = true;
      }
    }
  }

  function startDrain(projectId: string): Promise<void> {
    const owner = ownerFor(projectId);
    if (!active) return Promise.resolve();
    if (owner.runner) return owner.runner;
    const generation = owner.generation;
    const token = Symbol(projectId);
    owner.busyToken = token;
    const runner = drain(projectId, owner, generation).finally(() => {
      if (owner.runner === runner) owner.runner = null;
      if (owner.busyToken === token) {
        owner.busyToken = null;
        store.setSyncBusy(projectId, null);
      }
      if (ownerIsCurrent(owner, generation)
        && (owner.pendingBackup || owner.pendingRefresh !== undefined)) void startDrain(projectId);
    });
    owner.runner = runner;
    return runner;
  }

  function requestBackup(projectId: string): Promise<void> {
    const owner = ownerFor(projectId);
    if (!active) return Promise.resolve();
    owner.pendingBackup = true;
    return startDrain(projectId);
  }

  function requestReconcile(projectId: string, row: RemoteProjectRow | null): Promise<void> {
    const owner = ownerFor(projectId);
    if (!active) return Promise.resolve();
    owner.pendingRefresh = row;
    return startDrain(projectId);
  }

  async function refresh(): Promise<void> {
    if (!active) return;
    const rows = await api.listRemote();
    if (!active) return;
    const rowById = new Map(rows.map((row) => [row.id, row] as const));
    const localById = new Map(store.getProjects().map((project) => [project.id, project] as const));

    const summaries: RemoteProjectSummary[] = [];
    const reconciles: Promise<void>[] = [];
    for (const row of rows) {
      const local = localById.get(row.id);
      if (!local) {
        summaries.push(summaryFromRow(row));
        continue;
      }
      reconciles.push(requestReconcile(row.id, row));
    }

    for (const project of store.getProjects()) {
      if (!rowById.has(project.id)) reconciles.push(requestReconcile(project.id, null));
    }
    await Promise.all(reconciles);
    if (!active) return;
    store.setRemoteProjects(summaries);
  }

  async function backupNow(projectId: string): Promise<void> {
    await requestBackup(projectId);
  }

  async function enableBackup(projectId: string): Promise<void> {
    const prior = invalidateOwner(projectId);
    if (prior) await prior;
    if (!active) return;
    const result = await store.beginConsent(projectId);
    if (!active) return;
    store.publishMutation(result);
    if (result.status === 'changed' || result.status === 'no-op') await requestBackup(projectId);
  }

  async function disableBackup(projectId: string, opts: { deleteRemote: boolean }): Promise<void> {
    const prior = invalidateOwner(projectId);
    const owner = ownerFor(projectId);
    const generation = owner.generation;
    const authority = await store.readAuthority(projectId);
    if (!ownerIsCurrent(owner, generation)) return;
    store.publishAuthority(authority);
    if (authority.status === 'enabled') {
      const result = await store.disableConsent(authority.fence, {
        enabled: false,
        syncedAt: null,
        remoteRev: null,
        lastError: null,
        replacedRemoteAt: null,
      });
      if (!ownerIsCurrent(owner, generation)) return;
      store.publishMutation(result);
    }
    if (prior) await prior;
    if (!ownerIsCurrent(owner, generation)) return;
    if (opts.deleteRemote) {
      const local = store.getProjects().find((project) => project.id === projectId);
      const docIds = local ? local.documents.map((ref) => ref.id) : [];
      try {
        await api.deleteRemote(projectId);
        if (!ownerIsCurrent(owner, generation)) return;
        if (docIds.length > 0) {
          await api.removeProjectObjects(projectId, docIds);
          if (!ownerIsCurrent(owner, generation)) return;
        }
      } catch {
        // Best effort: disabling always succeeds locally even if the cloud copy
        // could not be reached. The remote row's owner-scoped RLS + account
        // deletion remain the backstop.
      }
    }
  }

  async function downloadRemoteProject(remoteId: string): Promise<void> {
    const prior = invalidateOwner(remoteId);
    if (prior) await prior;
    const owner = ownerFor(remoteId);
    const generation = owner.generation;
    const token = Symbol(remoteId);
    owner.busyToken = token;
    const savedTileIds: string[] = [];
    let committed = false;
    try {
      const row = await api.fetchRemote(remoteId);
      if (!ownerIsCurrent(owner, generation)) return;
      if (!row) {
        store.setRemoteProjects(store.getRemoteProjects().filter((summary) => summary.id !== remoteId));
        return;
      }

      const archivedCount = row.documents.filter((doc) => doc.archived).length;
      let downloaded = 0;
      const documents: LibraryDocumentRef[] = [];
      for (const doc of row.documents) {
        if (!ownerIsCurrent(owner, generation)) return;
        if (doc.archived) {
          downloaded += 1;
          store.setSyncBusy(remoteId, `Downloading ${downloaded.toString()} of ${archivedCount.toString()}…`);
          try {
            const ref = await materializeArchivedDoc(remoteId, doc);
            documents.push(ref);
            if (ref.source.kind === 'snapshot') savedTileIds.push(ref.source.tileDocumentId);
            if (!ownerIsCurrent(owner, generation)) return;
          } catch {
            documents.push(placeholderRefFromRemote(doc));
          }
        } else {
          documents.push(placeholderRefFromRemote(doc));
        }
      }

      const project: LibraryProject = {
        id: row.id,
        name: row.name,
        createdAt: row.createdAtMs,
        updatedAt: row.updatedAtMs,
        documents,
      };
      if (row.notes.length > 0) project.notes = row.notes;
      applyColorTag(project, row.colorTag);
      const result = await store.installRemoteLocalOnly(project);
      committed = result.status === 'changed';
      if (!ownerIsCurrent(owner, generation)) return;
      store.publishMutation(result);
      store.setRemoteProjects(store.getRemoteProjects().filter((summary) => summary.id !== remoteId));
    } finally {
      if (!committed && savedTileIds.length > 0) {
        await Promise.all(savedTileIds.map((tileId) => snapshots.deleteProjectDocumentSnapshot(tileId)));
      }
      if (owner.busyToken === token) {
        owner.busyToken = null;
        store.setSyncBusy(remoteId, null);
      }
    }
  }

  async function downloadRemoteDocument(projectId: string, documentId: string): Promise<void> {
    const prior = invalidateOwner(projectId);
    if (prior) await prior;
    const owner = ownerFor(projectId);
    const generation = owner.generation;
    const local = store.getProjects().find((project) => project.id === projectId);
    if (!local) return;
    const ref = local.documents.find((candidate) => candidate.id === documentId);
    // Only a pending (archived) placeholder is downloadable; a device-file
    // placeholder has no cloud artifact.
    if (!ref || ref.source.kind !== 'placeholder' || ref.source.reason !== 'remote-pending') return;
    const incarnation = await store.readProjectIncarnation(projectId);
    if (!incarnation || !ownerIsCurrent(owner, generation)) return;

    const token = Symbol(projectId);
    owner.busyToken = token;
    store.setSyncBusy(projectId, 'Downloading 1 of 1…');
    let saved: SavedProjectDocumentSnapshot | null = null;
    try {
      const bytes = await api.downloadDocumentArchive(projectId, documentId);
      if (!ownerIsCurrent(owner, generation)) return;
      const snapshot = await codec.syncArchiveToSnapshot(bytes);
      if (!ownerIsCurrent(owner, generation)) return;
      saved = await snapshots.saveProjectDocumentSnapshotDetailed({
        document: snapshot.document,
        composite: snapshot.composite,
        readLayerPixels: (layer) => snapshot.layerPixels.get(layer.id) ?? null,
        readMaskPixels: (layer) => snapshot.maskPixels.get(layer.id) ?? null,
      });
      if (!ownerIsCurrent(owner, generation)) return;
      // The download/archive work above can take long enough for another tab to
      // mutate or delete this project. This store call runs the precondition and
      // source swap inside one durable transaction; never whole-row replace the
      // stale project captured before the awaits.
      const result = await store.materializeRemotePendingDocument(projectId, documentId, saved, incarnation);
      if (result.status !== 'changed') {
        await snapshots.deleteProjectDocumentSnapshot(saved.tileDocumentId);
        saved = null;
        throw new Error('This Library document changed or was removed before its cloud download completed.');
      }
      saved = null;
    } catch (error) {
      if (saved) {
        await snapshots.deleteProjectDocumentSnapshot(saved.tileDocumentId);
        saved = null;
      }
      if (ownerIsCurrent(owner, generation)) {
        const authority = await store.readAuthority(projectId);
        if (authority.status === 'enabled' && ownerIsCurrent(owner, generation)) {
          const result = await store.commitSyncMeta(authority.fence, {
            enabled: true,
            syncedAt: authority.project.sync?.syncedAt ?? null,
            remoteRev: authority.project.sync?.remoteRev ?? null,
            lastError: messageOf(error),
            replacedRemoteAt: authority.project.sync?.replacedRemoteAt ?? null,
          });
          if (ownerIsCurrent(owner, generation)) store.publishMutation(result);
        }
      }
    } finally {
      if (saved) {
        await snapshots.deleteProjectDocumentSnapshot(saved.tileDocumentId);
      }
      if (owner.busyToken === token) {
        owner.busyToken = null;
        store.setSyncBusy(projectId, null);
      }
    }
  }

  async function deleteRemoteProject(remoteId: string): Promise<void> {
    const prior = invalidateOwner(remoteId);
    if (prior) await prior;
    const owner = ownerFor(remoteId);
    const generation = owner.generation;
    // Fetch first so we know which archived objects to purge, then delete.
    let row: RemoteProjectRow | null = null;
    try {
      row = await api.fetchRemote(remoteId);
    } catch {
      row = null;
    }
    if (!ownerIsCurrent(owner, generation)) return;
    await api.deleteRemote(remoteId);
    if (!ownerIsCurrent(owner, generation)) return;
    const objectIds = row ? row.documents.filter((doc) => doc.archived).map((doc) => doc.id) : [];
    if (objectIds.length > 0) {
      await api.removeProjectObjects(remoteId, objectIds);
      if (!ownerIsCurrent(owner, generation)) return;
    }

    store.setRemoteProjects(store.getRemoteProjects().filter((summary) => summary.id !== remoteId));

    const authority = await store.readAuthority(remoteId);
    if (authority.status === 'enabled' && ownerIsCurrent(owner, generation)) {
      const result = await store.disableConsent(authority.fence, {
        enabled: false, syncedAt: null, remoteRev: null, lastError: null, replacedRemoteAt: null,
      });
      if (ownerIsCurrent(owner, generation)) store.publishMutation(result);
    }
  }

  async function deleteLocalAndCloudProject(projectId: string): Promise<void> {
    const prior = invalidateOwner(projectId);
    const owner = ownerFor(projectId);
    const generation = owner.generation;
    const authority = await store.readAuthority(projectId);
    if (!ownerIsCurrent(owner, generation) || authority.status === 'missing') return;
    store.publishAuthority(authority);
    const incarnation = authority.status === 'enabled'
      ? authority.fence.projectIncarnation
      : await store.readProjectIncarnation(projectId);
    if (!incarnation || !ownerIsCurrent(owner, generation)) return;
    if (authority.status === 'enabled') {
      const result = await store.disableConsent(authority.fence, {
        enabled: false, syncedAt: null, remoteRev: null, lastError: null, replacedRemoteAt: null,
      });
      if (!ownerIsCurrent(owner, generation)) return;
      store.publishMutation(result);
      if (result.status === 'conflict') return;
    }
    if (prior) await prior;
    if (!ownerIsCurrent(owner, generation)) return;
    const local = store.getProjects().find((project) => project.id === projectId);
    const docIds = local?.documents.map((ref) => ref.id) ?? [];
    await api.deleteRemote(projectId);
    if (!ownerIsCurrent(owner, generation)) return;
    if (docIds.length > 0) await api.removeProjectObjects(projectId, docIds);
    if (!ownerIsCurrent(owner, generation)) return;
    await store.deleteLocalProject(projectId, incarnation);
  }

  // -- lifecycle --------------------------------------------------------------

  function watchStore(subscribe: ProjectsSubscribe): void {
    unsubscribe?.();
    unsubscribe = subscribe((projects, previous) => {
      const previousById = new Map(previous.map((project) => [project.id, project] as const));
      for (const project of projects) {
        const before = previousById.get(project.id);
        // A content mutation (bumped `updatedAt`) is the only trigger. Analytics
        // writes and sync-meta writes leave `updatedAt` untouched, so opens and
        // our own post-push meta writes never provoke a push.
        if (before && before.updatedAt !== project.updatedAt) {
          scheduleDebouncedBackup(project.id);
        }
      }
    });
  }

  function dispose(): void {
    invalidateForAuthChange();
    unsubscribe?.();
    unsubscribe = null;
  }

  function invalidateForAuthChange(): void {
    if (!active) return;
    active = false;
    for (const projectId of owners.keys()) invalidateOwner(projectId);
    for (const timer of debounceTimers.values()) clearTimeout(timer);
    debounceTimers.clear();
  }

  return {
    refresh,
    enableBackup,
    disableBackup,
    backupNow,
    downloadRemoteProject,
    downloadRemoteDocument,
    deleteRemoteProject,
    deleteLocalAndCloudProject,
    invalidateForAuthChange,
    watchStore,
    dispose,
  };
}
