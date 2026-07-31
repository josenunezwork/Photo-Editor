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
import type { ProjectMutationResult } from '@/lib/library/libraryDb';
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
  /** Persists a merged project verbatim (trusts the supplied `updatedAt`). */
  applyRemoteProjectMetadata(project: LibraryProject): Promise<void>;
  /** Atomically materializes a still-pending remote placeholder from the durable row. */
  materializeRemotePendingDocument(
    projectId: string,
    documentId: string,
    saved: SavedProjectDocumentSnapshot,
  ): Promise<ProjectMutationResult>;
  /** Replaces a project's sync bookkeeping (never bumps `updatedAt`). */
  updateProjectSyncMeta(projectId: string, sync: LibraryProjectSyncMeta | undefined): Promise<void>;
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
  const { api, store, codec, snapshots } = deps;
  const now = deps.now;
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;

  /** Per-project reentrancy guard for {@link backupNow}. */
  const inFlight = new Set<string>();
  /** Per-project debounce timers for mutation-driven pushes. */
  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let unsubscribe: (() => void) | null = null;

  function findLocal(projectId: string): LibraryProject | undefined {
    return store.getProjects().find((project) => project.id === projectId);
  }

  /**
   * REMOTE-WINS reconcile: adopts the remote row's metadata onto `local`,
   * reconciling documents by id (kept local refs keep their source/analytics but
   * adopt the remote title; remote-only docs become placeholder refs; local refs
   * absent remotely are dropped and their snapshots cascade-deleted). Records the
   * remote `rev` and clears any error/replaced flag.
   */
  async function pullRemote(local: LibraryProject, row: RemoteProjectRow): Promise<void> {
    const localById = new Map(local.documents.map((ref) => [ref.id, ref] as const));

    const documents: LibraryDocumentRef[] = row.documents.map((doc) => {
      const existing = localById.get(doc.id);
      if (existing) {
        // Keep the local source + analytics; adopt the remote title and the
        // remote editorial cull metadata (rating/flag) under remote-wins.
        const merged = { ...existing, title: doc.title };
        applyRemoteCullMetadata(merged, doc);
        return merged;
      }
      return placeholderRefFromRemote(doc);
    });

    const merged: LibraryProject = {
      ...local,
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

    await store.applyRemoteProjectMetadata(merged);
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
      store.setSyncBusy(local.id, `Backing up ${(index + 1).toString()} of ${toUpload.length.toString()}…`);
      if (ref.source.kind !== 'snapshot') continue;
      const snapshot = await snapshots.loadProjectDocumentSnapshot(ref.source.tileDocumentId);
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
      await api.uploadDocumentArchive(local.id, ref.id, archive);
      archivedIds.add(ref.id);
    }

    const row = remoteRowFromProject(toSyncableProject(local), remote);
    for (const doc of row.documents) {
      doc.archived = archivedIds.has(doc.id);
    }
    const { rev } = await api.upsertRemote(row);

    if (removedObjectIds.length > 0) {
      await api.removeProjectObjects(local.id, removedObjectIds);
    }

    return { rev, tooLarge, noOp: false };
  }

  function scheduleDebouncedBackup(projectId: string): void {
    const existing = debounceTimers.get(projectId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      debounceTimers.delete(projectId);
      void backupNow(projectId);
    }, debounceMs);
    debounceTimers.set(projectId, timer);
  }

  // -- ProjectSyncBackend -----------------------------------------------------

  async function refresh(): Promise<void> {
    const rows = await api.listRemote();
    const rowById = new Map(rows.map((row) => [row.id, row] as const));
    const localById = new Map(store.getProjects().map((project) => [project.id, project] as const));

    const summaries: RemoteProjectSummary[] = [];
    for (const row of rows) {
      const local = localById.get(row.id);
      if (!local) {
        summaries.push(summaryFromRow(row));
        continue;
      }
      if (!local.sync?.enabled) {
        // A local project with backup off: it renders as a local card, not an "In
        // cloud" one, and the remote copy is left untouched.
        continue;
      }
      if (row.updatedAtMs > local.updatedAt) {
        await pullRemote(local, row);
      } else if (local.updatedAt > row.updatedAtMs) {
        // We are ahead — push in the background (fire-and-forget; never blocks the
        // refresh and never throws to the caller).
        void backupNow(row.id);
      } else if (local.sync.remoteRev !== row.rev) {
        // Same content timestamp but the server rev drifted (e.g. a metadata-only
        // remote touch): just record the observed rev.
        await store.updateProjectSyncMeta(row.id, {
          ...local.sync,
          syncedAt: now(),
          remoteRev: row.rev,
          lastError: null,
        });
      }
    }

    // Local projects that were backup-enabled but have no remote row anymore →
    // the cloud copy was deleted on another device. Flip to Local only with an
    // explanatory error; never touch the local data.
    for (const project of store.getProjects()) {
      if (project.sync?.enabled && !rowById.has(project.id)) {
        await store.updateProjectSyncMeta(project.id, {
          enabled: false,
          syncedAt: null,
          remoteRev: null,
          lastError: 'Cloud backup removed on another device',
          replacedRemoteAt: null,
        });
      }
    }

    store.setRemoteProjects(summaries);
  }

  async function backupNow(projectId: string): Promise<void> {
    if (inFlight.has(projectId)) return;
    const local = findLocal(projectId);
    if (!local || !local.sync?.enabled) return;
    const priorSync = local.sync;

    inFlight.add(projectId);
    store.setSyncBusy(projectId, 'Backing up…');
    try {
      const remote = await api.fetchRemote(projectId);
      let replaced = false;
      if (remote && remote.rev !== priorSync.remoteRev) {
        if (remote.updatedAtMs > local.updatedAt) {
          // The remote advanced past us since our last pull → adopt it and stop.
          await pullRemote(local, remote);
          return;
        }
        // We are still newer despite the drift → we will overwrite the cloud copy.
        replaced = true;
      }

      const { rev, tooLarge, noOp } = await push(local, remote);

      const lastError = tooLarge > 0
        ? `${tooLarge.toString()} document${tooLarge === 1 ? '' : 's'} too large to back up`
        : null;
      await store.updateProjectSyncMeta(projectId, {
        enabled: true,
        syncedAt: now(),
        remoteRev: rev,
        lastError,
        // Preserve any still-unacknowledged "replaced" notice on a no-op echo push.
        replacedRemoteAt: replaced ? now() : (noOp ? priorSync.replacedRemoteAt : null),
      });
    } catch (error) {
      await store.updateProjectSyncMeta(projectId, {
        ...priorSync,
        enabled: true,
        lastError: messageOf(error),
      });
    } finally {
      inFlight.delete(projectId);
      store.setSyncBusy(projectId, null);
    }
  }

  async function enableBackup(projectId: string): Promise<void> {
    await store.updateProjectSyncMeta(projectId, {
      enabled: true,
      syncedAt: null,
      remoteRev: null,
      lastError: null,
      replacedRemoteAt: null,
    });
    await backupNow(projectId);
  }

  async function disableBackup(projectId: string, opts: { deleteRemote: boolean }): Promise<void> {
    if (opts.deleteRemote) {
      const local = findLocal(projectId);
      const docIds = local ? local.documents.map((ref) => ref.id) : [];
      try {
        await api.deleteRemote(projectId);
        if (docIds.length > 0) {
          await api.removeProjectObjects(projectId, docIds);
        }
      } catch {
        // Best effort: disabling always succeeds locally even if the cloud copy
        // could not be reached. The remote row's owner-scoped RLS + account
        // deletion remain the backstop.
      }
    }
    await store.updateProjectSyncMeta(projectId, {
      enabled: false,
      syncedAt: null,
      remoteRev: null,
      lastError: null,
      replacedRemoteAt: null,
    });
  }

  async function downloadRemoteProject(remoteId: string): Promise<void> {
    const row = await api.fetchRemote(remoteId);
    if (!row) {
      // Already gone from the cloud — drop the stale "In cloud" card.
      store.setRemoteProjects(store.getRemoteProjects().filter((summary) => summary.id !== remoteId));
      return;
    }

    const archivedCount = row.documents.filter((doc) => doc.archived).length;
    let downloaded = 0;
    const documents: LibraryDocumentRef[] = [];
    for (const doc of row.documents) {
      if (doc.archived) {
        downloaded += 1;
        store.setSyncBusy(remoteId, `Downloading ${downloaded.toString()} of ${archivedCount.toString()}…`);
        try {
          documents.push(await materializeArchivedDoc(remoteId, doc));
        } catch {
          // Leave it as a downloadable placeholder rather than failing the whole
          // project download.
          documents.push(placeholderRefFromRemote(doc));
        }
      } else {
        // Device-file doc: its bytes live only on the origin device.
        documents.push(placeholderRefFromRemote(doc));
      }
    }

    // Reuse the remote id so the project keeps a stable identity across devices.
    const project: LibraryProject = {
      id: row.id,
      name: row.name,
      createdAt: row.createdAtMs,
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
    if (row.notes.length > 0) project.notes = row.notes;
    applyColorTag(project, row.colorTag);

    try {
      await store.applyRemoteProjectMetadata(project);
    } finally {
      store.setSyncBusy(remoteId, null);
    }
    store.setRemoteProjects(store.getRemoteProjects().filter((summary) => summary.id !== remoteId));
  }

  async function downloadRemoteDocument(projectId: string, documentId: string): Promise<void> {
    const local = findLocal(projectId);
    if (!local) return;
    const ref = local.documents.find((candidate) => candidate.id === documentId);
    // Only a pending (archived) placeholder is downloadable; a device-file
    // placeholder has no cloud artifact.
    if (!ref || ref.source.kind !== 'placeholder' || ref.source.reason !== 'remote-pending') return;

    store.setSyncBusy(projectId, 'Downloading 1 of 1…');
    let saved: SavedProjectDocumentSnapshot | null = null;
    try {
      const bytes = await api.downloadDocumentArchive(projectId, documentId);
      const snapshot = await codec.syncArchiveToSnapshot(bytes);
      saved = await snapshots.saveProjectDocumentSnapshotDetailed({
        document: snapshot.document,
        composite: snapshot.composite,
        readLayerPixels: (layer) => snapshot.layerPixels.get(layer.id) ?? null,
        readMaskPixels: (layer) => snapshot.maskPixels.get(layer.id) ?? null,
      });
      // The download/archive work above can take long enough for another tab to
      // mutate or delete this project. This store call runs the precondition and
      // source swap inside one durable transaction; never whole-row replace the
      // stale project captured before the awaits.
      const result = await store.materializeRemotePendingDocument(projectId, documentId, saved);
      if (result.status !== 'changed') {
        await snapshots.deleteProjectDocumentSnapshot(saved.tileDocumentId);
        saved = null;
        throw new Error('This Library document changed or was removed before its cloud download completed.');
      }
      saved = null;
    } catch (error) {
      if (saved) {
        await snapshots.deleteProjectDocumentSnapshot(saved.tileDocumentId);
      }
      const latest = findLocal(projectId);
      if (latest?.sync) {
        await store.updateProjectSyncMeta(projectId, { ...latest.sync, lastError: messageOf(error) });
      }
    } finally {
      store.setSyncBusy(projectId, null);
    }
  }

  async function deleteRemoteProject(remoteId: string): Promise<void> {
    // Fetch first so we know which archived objects to purge, then delete.
    let row: RemoteProjectRow | null = null;
    try {
      row = await api.fetchRemote(remoteId);
    } catch {
      row = null;
    }
    await api.deleteRemote(remoteId);
    const objectIds = row ? row.documents.filter((doc) => doc.archived).map((doc) => doc.id) : [];
    if (objectIds.length > 0) {
      await api.removeProjectObjects(remoteId, objectIds);
    }

    store.setRemoteProjects(store.getRemoteProjects().filter((summary) => summary.id !== remoteId));

    const local = findLocal(remoteId);
    if (local?.sync) {
      // A local mirror keeps all its data; only its backup bookkeeping clears.
      await store.updateProjectSyncMeta(remoteId, {
        enabled: false,
        syncedAt: null,
        remoteRev: null,
        lastError: null,
        replacedRemoteAt: null,
      });
    }
  }

  // -- lifecycle --------------------------------------------------------------

  function watchStore(subscribe: ProjectsSubscribe): void {
    unsubscribe?.();
    unsubscribe = subscribe((projects, previous) => {
      const previousById = new Map(previous.map((project) => [project.id, project] as const));
      for (const project of projects) {
        if (!project.sync?.enabled) continue;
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
    for (const timer of debounceTimers.values()) {
      clearTimeout(timer);
    }
    debounceTimers.clear();
    unsubscribe?.();
    unsubscribe = null;
  }

  return {
    refresh,
    enableBackup,
    disableBackup,
    backupNow,
    downloadRemoteProject,
    downloadRemoteDocument,
    deleteRemoteProject,
    watchStore,
    dispose,
  };
}
