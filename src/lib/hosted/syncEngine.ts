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
 *   last-write-wins by client `updatedAt` for the project's own fields. The photo
 *   list is merged: `sync.acknowledgedDocuments` tells a photo deleted elsewhere from
 *   one the other side never saw, and a never-seen photo is kept, in both directions.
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

import {
  MAX_PROJECT_ARCHIVE_BYTES,
  MAX_REMOTE_DOCUMENTS,
  projectArchiveSha256,
  remoteRowFromProject,
} from '@/lib/hosted/projectSync';
import { syncArchiveTooLargeErrorText, syncTooManyPhotosErrorText } from '@/lib/hosted/syncErrorCopy';
import { CLOUD_BACKUP_REMOVED_ELSEWHERE } from '@/lib/library/cloudBackupFailure';
import { DocumentFileRefusal } from '@/lib/project/documentFileRefusal';
import type {
  ProjectColorTag,
  ProjectSyncApi,
  DeleteProjectBackupV2,
  ProjectBackupFenceV2,
  PreparedUploadV2,
  RemoteDocumentMeta,
  RemoteProjectDescriptor,
  RemoteProjectRow,
  RemoteProjectWriteV2,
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
  LibrarySyncAcknowledgedDocument,
} from '@/lib/library/types';
import type {
  ProjectMutationResult,
  ProjectSyncAuthorityStateV1,
  ProjectSyncDeleteFenceV2,
  ProjectSyncFenceV1,
  ProjectSyncMutationResultV1,
  ProjectSyncOperationV2,
  ProjectSyncOperationReservationV2,
  ProjectSyncWriteReplayV2,
  ProjectSyncWriteRequestSnapshotV2,
} from '@/lib/library/libraryDb';
import { withLibraryThumbnailDataUrls } from '@/lib/library/libraryDb';
import type { ProjectSyncBackend, ProjectSourceRecoveryOutcome, RemoteProjectSummary } from '@/state/libraryStore';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Injected Contracts and Collaborators — Store, codec, snapshot, subscription, and engine ports define the closed boundary.
//   2. Projection and Serialization Helpers — Local/remote metadata conversion and readable/quarantine projection stay pure.
//   3. Account-bound Sync Engine           — Owner loops, durable writes, cleanup, deletion, downloads, and lifecycle fencing stay coherent.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Injected Contracts and Collaborators ───────────────────────────────────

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
  /** Publishes delete status only under the exact disabled-consent postimage. */
  commitDisabledSyncMeta(
    fence: ProjectSyncDeleteFenceV2,
    sync: LibraryProjectSyncMeta,
  ): Promise<ProjectSyncMutationResultV1>;
  /** Adopts a remote row from the fresh durable project preimage under the fence. */
  adoptRemote(
    fence: ProjectSyncFenceV1,
    buildNext: (fresh: LibraryProject) => LibraryProject,
  ): Promise<ProjectSyncMutationResultV1>;
  /** Installs a remote-only project with a fresh incarnation and no consent. */
  installRemoteLocalOnly(project: LibraryProject): Promise<ProjectSyncMutationResultV1>;
  /** Returns the current project incarnation, creating it for a legacy project. */
  readProjectIncarnation(projectId: string): Promise<string | null>;
  /** Reads the exact same-account disabled binding used to retry a requested delete. */
  readDisabledDeleteFence(projectId: string): Promise<ProjectSyncDeleteFenceV2 | null>;
  /** Reads the current account's durable operation for delete-cleanup recovery. */
  readOperation(projectId: string): Promise<ProjectSyncOperationV2 | null>;
  /** Reads an exact begin request retained for an ambiguous write retry. */
  readWriteReplay(projectId: string): Promise<ProjectSyncWriteReplayV2 | null>;
  /** Persists a caller-owned v2 operation id before its first remote request. */
  reserveOperation(
    projectId: string,
    kind: 'write' | 'delete',
    requestFingerprint: string,
    fence: ProjectSyncFenceV1 | ProjectSyncDeleteFenceV2 | null,
    writeReplay?: { readonly projectUpdatedAt: number; readonly request: ProjectSyncWriteRequestSnapshotV2 },
  ): Promise<ProjectSyncOperationReservationV2>;
  /** Clears only the exact completed/superseded local operation record. */
  clearOperation(projectId: string, operationId: string): Promise<boolean>;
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
    onAttached?: (tileDocumentId: string) => void,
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

// ── 2. Projection and Serialization Helpers ───────────────────────────────────

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  return 'Cloud backup failed.';
}

/** Words for a project with more photos than the service takes, or null. Linked photos count: they are listed there too. */
function tooManyPhotosText(project: Pick<LibraryProject, 'documents'>, hasOlderCopy = false): string | null {
  const count = project.documents.length;
  return count > MAX_REMOTE_DOCUMENTS ? syncTooManyPhotosErrorText(count, MAX_REMOTE_DOCUMENTS, hasOlderCopy) : null;
}

interface SyncArchiveTooLargeCause {
  readonly code: 'sync-archive-too-large';
  readonly actualBytes: number;
  readonly maxBytes: number;
}

function isSyncArchiveTooLargeCause(error: unknown): error is SyncArchiveTooLargeCause {
  if (!(error instanceof Error)) return false;
  const cause = error as Error & Partial<SyncArchiveTooLargeCause>;
  return cause.code === 'sync-archive-too-large'
    && typeof cause.actualBytes === 'number'
    && Number.isSafeInteger(cause.actualBytes)
    && cause.actualBytes > 0
    && typeof cause.maxBytes === 'number'
    && Number.isSafeInteger(cause.maxBytes)
    && cause.maxBytes > 0;
}

/** Maps a local document ref's source down to the outbound serializer's shape. */
function syncableSource(source: LibraryDocumentRef['source']): SyncableProjectDocumentSource {
  switch (source.kind) {
    case 'snapshot':
      return { kind: 'snapshot' };
    case 'handle':
      return { kind: 'handle' };
    case 'folder':
      // A desktop folder file is a device file too: no grant id or path leaves the device.
      return { kind: 'handle' };
    case 'placeholder':
      // A placeholder remembers the remote kind so a round-trip cannot rewrite a
      // snapshot into a device-file (or vice-versa).
      return { kind: 'placeholder', remoteKind: source.reason === 'remote-pending' ? 'snapshot' : 'device-file' };
    default:
      return { kind: 'handle' };
  }
}

/**
 * Adapts a local {@link LibraryProject} to the outbound {@link SyncableProject}: an explicit
 * allowlist, so local-only fields (`folderSource`, `originalFolder`, `versions`) never travel.
 */
export function toSyncableProject(project: LibraryProject): SyncableProject {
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
    status: 'readable',
    id: row.id,
    name: row.name,
    notes: row.notes,
    colorTag: row.colorTag,
    updatedAt: row.updatedAtMs,
    documentCount: row.documents.length,
    thumbnail: firstThumbnail(row.documents),
  };
}

function summaryFromUnreadable(
  descriptor: Extract<RemoteProjectDescriptor, { status: 'unreadable' }>,
): RemoteProjectSummary {
  return {
    status: 'unreadable',
    id: descriptor.project.id,
    name: descriptor.project.name,
    notes: descriptor.project.notes,
    colorTag: descriptor.project.colorTag,
    updatedAt: descriptor.project.updatedAtMs,
    reason: descriptor.project.reason,
  };
}

function requireReadableRemote(
  descriptor: RemoteProjectDescriptor | null,
): RemoteProjectRow | null {
  if (descriptor?.status === 'unreadable') {
    throw new Error('The cloud project content is unreadable and can only be deleted.');
  }
  return descriptor?.project ?? null;
}

/** Applies a remote row's optional `colorTag` onto a project, deleting when null. */
function applyColorTag(project: LibraryProject, colorTag: ProjectColorTag | null): void {
  if (colorTag === null) {
    delete project.colorTag;
  } else {
    project.colorTag = colorTag;
  }
}

function sameRemoteDocumentMetadata(left: RemoteDocumentMeta, right: RemoteDocumentMeta): boolean {
  return left.id === right.id && left.title === right.title
    && left.width === right.width && left.height === right.height
    && left.layerCount === right.layerCount && left.addedAt === right.addedAt
    && left.kind === right.kind && left.thumbnail === right.thumbnail
    && left.rating === right.rating && left.flag === right.flag;
}

/** Photo id → the saved pixels held when both sides last agreed (see `LibrarySyncAcknowledgedDocument`). */
type Acknowledged = ReadonlyMap<string, string | null | undefined>;

/** `null` when nothing usable was recorded: then no photo may be treated as deleted elsewhere. */
function readAcknowledged(sync: LibraryProjectSyncMeta | undefined): Acknowledged | null {
  // Stored data another build may have written; the record guard does not check this field.
  const entries: unknown = sync?.acknowledgedDocuments;
  if (!Array.isArray(entries)) return null;
  const acknowledged = new Map<string, string | null | undefined>();
  for (const entry of entries as Array<Partial<LibrarySyncAcknowledgedDocument> | null>) {
    if (typeof entry?.id === 'string') acknowledged.set(entry.id, entry.tileDocumentId);
  }
  return acknowledged;
}

function acknowledgedEntry(id: string, tileDocumentId: string | null | undefined): LibrarySyncAcknowledgedDocument {
  return tileDocumentId === undefined ? { id } : { id, tileDocumentId };
}

/** `undefined` for a placeholder: pixels it gains later are the cloud's own, not an edit made here. */
function heldTileId(ref: LibraryDocumentRef | undefined): string | null | undefined {
  if (ref === undefined || ref.source.kind === 'placeholder') return undefined;
  return ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null;
}

/** After a completed push both sides hold exactly these photos. */
function acknowledgePushed(documents: readonly LibraryDocumentRef[]): LibrarySyncAcknowledgedDocument[] {
  return documents.map((ref) => acknowledgedEntry(ref.id, heldTileId(ref)));
}

/**
 * After reading `row`: every photo in it is acknowledged, but the pixels held here are only ever
 * carried over, never re-stamped, so an edit the cloud has not seen still shows as one.
 */
function acknowledgeRow(row: RemoteProjectRow, prior: Acknowledged | null): LibrarySyncAcknowledgedDocument[] {
  return row.documents.map((doc) => acknowledgedEntry(doc.id, prior?.get(doc.id)));
}

/** Whether the photo holds pixels that differ from those both sides last agreed on, or may differ. */
function mayHoldUnsentPixels(ref: LibraryDocumentRef, acknowledged: Acknowledged | null): boolean {
  return ref.source.kind === 'snapshot' && acknowledged?.get(ref.id) !== ref.source.tileDocumentId;
}

/** Whether this device certainly edited the photo's pixels after both sides last agreed on them. */
function editedSinceAgreed(ref: LibraryDocumentRef, acknowledged: Acknowledged | null): boolean {
  return acknowledged?.get(ref.id) !== undefined && mayHoldUnsentPixels(ref, acknowledged);
}

/** Whether a local photo missing from the cloud copy may hold work the cloud never received. */
function cloudNeverHeld(ref: LibraryDocumentRef, acknowledged: Acknowledged | null): boolean {
  // A placeholder only ever described the cloud's photo; it has no pixels to lose.
  if (ref.source.kind === 'placeholder') return false;
  return !acknowledged?.has(ref.id) || mayHoldUnsentPixels(ref, acknowledged);
}

// ── 3. Account-bound Sync Engine ──────────────────────────────────────────────

export function createSyncEngine(deps: SyncEngineDeps): ProjectSyncEngine {
  const { accountId, api, store, codec, snapshots } = deps;
  const now = deps.now;
  const debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS;

  interface ProjectOperationOwner {
    accountId: string;
    generation: number;
    pendingBackup: boolean;
    pendingRefresh: RemoteProjectRow | null | undefined;
    /** `cloudCopySeq` when the list behind `pendingRefresh` was asked for: a later `confirmedSeq` outdates a missing row. */
    pendingRefreshListSeq: number;
    /** `cloudCopySeq` when this engine last confirmed the project's cloud copy (pushed, pulled or matched). */
    confirmedSeq: number;
    runner: Promise<void> | null;
    busyToken: symbol | null;
    remoteFence: ProjectBackupFenceV2 | null;
    /** This device's last commit, for when a local edit during it kept the durable record from being written. */
    committed: { readonly rev: number; readonly acknowledged: Acknowledged } | null;
  }

  const owners = new Map<string, ProjectOperationOwner>();
  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let unsubscribe: (() => void) | null = null;
  let active = true;
  // Orders list reads against cloud-copy confirmations. A counter, not the clock: a confirmation in the same
  // millisecond as the list read, or after the clock stepped back, must still count as later.
  let cloudCopySeq = 0;
  const confirmCloudCopy = (owner: ProjectOperationOwner): void => {
    owner.confirmedSeq = ++cloudCopySeq;
  };
  const confirmCloudCopyAt = (owner: ProjectOperationOwner, seq: number): void => {
    if (seq > owner.confirmedSeq) owner.confirmedSeq = seq;
  };

  function ownerFor(projectId: string): ProjectOperationOwner {
    let owner = owners.get(projectId);
    if (!owner) {
      owner = {
        accountId,
        generation: 0,
        pendingBackup: false,
        pendingRefresh: undefined,
        pendingRefreshListSeq: 0,
        confirmedSeq: 0,
        runner: null,
        busyToken: null,
        remoteFence: null,
        committed: null,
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

  async function requestFingerprint(value: unknown): Promise<string> {
    return projectArchiveSha256(new TextEncoder().encode(JSON.stringify(value)));
  }

  async function resumePendingCleanup(): Promise<void> {
    const mutations = api.mutations;
    if (!mutations || !active) return;
    const batches = await mutations.listCleanup();
    if (!active) return;
    for (const batch of batches) {
      if (!active) return;
      if (batch.paths.length > 0) await mutations.removeCleanupObjects(batch.paths);
      if (!active) return;
      await mutations.completeCleanup(batch.operationId);
    }
  }

  async function finishCleanup(
    operationId: string,
    paths: readonly string[],
    owner: ProjectOperationOwner,
    generation: number,
  ): Promise<boolean> {
    const mutations = api.mutations;
    if (!mutations || !ownerIsCurrent(owner, generation)) return false;
    if (paths.length > 0) await mutations.removeCleanupObjects(paths);
    if (!ownerIsCurrent(owner, generation)) return false;
    const result = await mutations.completeCleanup(operationId);
    return ownerIsCurrent(owner, generation) && result !== 'pending';
  }

  async function reserveOperation(
    projectId: string,
    kind: 'write' | 'delete',
    fingerprint: string,
    fence: ProjectSyncFenceV1 | ProjectSyncDeleteFenceV2 | null,
    owner: ProjectOperationOwner,
    generation: number,
    writeReplay?: { readonly projectUpdatedAt: number; readonly request: ProjectSyncWriteRequestSnapshotV2 },
  ): Promise<string> {
    const mutations = api.mutations;
    if (!mutations) throw new Error('Cloud backup writes require the v2 server protocol.');
    for (;;) {
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      if (fence && !('mode' in fence) && !await mayWriteRemote(owner, generation, fence)) {
        throw new Error('Cloud backup authority changed.');
      }
      const result = await store.reserveOperation(projectId, kind, fingerprint, fence, writeReplay);
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      if (result.status === 'ready') return result.operation.operationId;
      if (result.status === 'missing' || result.status === 'conflict') {
        throw new Error('Cloud backup authority changed.');
      }
      const prior = result.operation;
      if (prior.boundUserId === accountId) {
        if (prior.kind === 'write') {
          const cleanup = await mutations.abandonWrite(prior.operationId);
          if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
          if (cleanup.outcome !== 'operation_mismatch'
            && !await finishCleanup(cleanup.operationId, cleanup.paths, owner, generation)) {
            throw new Error('Cloud backup cleanup is still pending.');
          }
        } else {
          const batches = await mutations.listCleanup();
          if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
          const cleanup = batches.find((batch) => batch.operationId === prior.operationId);
          if (cleanup && !await finishCleanup(cleanup.operationId, cleanup.paths, owner, generation)) {
            throw new Error('Cloud backup cleanup is still pending.');
          }
        }
      }
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      await store.clearOperation(projectId, prior.operationId);
    }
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
    owner.pendingRefreshListSeq = 0;
    owner.remoteFence = null;
    owner.committed = null;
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
      if (existing.source.kind === 'placeholder') {
        // It only describes the cloud's photo, which may have gained pixels or changed size since.
        const { width, height, layerCount, thumbnail, source } = placeholderRefFromRemote(doc);
        Object.assign(merged, { width, height, layerCount, thumbnail, source });
      }
      applyRemoteCullMetadata(merged, doc);
      return merged;
    });
    const acknowledged = readAcknowledged(fresh.sync);
    const remoteIds = new Set(row.documents.map((doc) => doc.id));
    const unsent = fresh.documents.filter((ref) => !remoteIds.has(ref.id) && cloudNeverHeld(ref, acknowledged));
    documents.push(...unsent);
    const mustPush = unsent.length > 0 || documents.some((ref) => editedSinceAgreed(ref, acknowledged));
    const merged: LibraryProject = {
      ...fresh,
      name: row.name,
      notes: row.notes,
      // Later than the row while photos are still to upload: the server refuses different content
      // under the same stamp, and a later stamp is what makes other devices take them.
      updatedAt: mustPush ? Math.max(now(), row.updatedAtMs + 1) : row.updatedAtMs,
      documents,
      sync: {
        enabled: true,
        syncedAt: now(),
        remoteRev: row.rev,
        lastError: null,
        replacedRemoteAt: null,
        acknowledgedDocuments: acknowledgeRow(row, acknowledged),
      },
    };
    applyColorTag(merged, row.colorTag);
    return merged;
  }

  /**
   * REMOTE-WINS reconcile: adopts the remote row's metadata onto `local`,
   * reconciling documents by id (kept local refs keep their source/analytics but
   * adopt the remote title; remote-only docs become placeholder refs). A local photo
   * absent remotely is dropped, and its pixels deleted after a short grace, only when
   * the cloud copy once held it as it is here; otherwise it stays and a push follows.
   * Records the remote `rev` and clears any error/replaced flag.
   */
  async function pullRemote(
    fence: ProjectSyncFenceV1,
    row: RemoteProjectRow,
    owner: ProjectOperationOwner,
    generation: number,
    observedSeq: number,
  ): Promise<ProjectSyncMutationResultV1> {
    confirmCloudCopyAt(owner, observedSeq);
    const result = await store.adoptRemote(fence, (fresh) => (
      ownerIsCurrent(owner, generation) ? buildRemoteProject(fresh, row) : fresh
    ));
    if (ownerIsCurrent(owner, generation)) {
      if (api.mutations && result.status === 'changed' && result.project.updatedAt > row.updatedAtMs) {
        owner.pendingBackup = true;
      }
      store.publishMutation(result);
    }
    return result;
  }

  /**
   * Adds photos another device backed up that this one has never seen, before a push that would
   * otherwise publish a list without them: the cloud would drop them, then so would their own device.
   * `remoteRev` stays behind on purpose, so the push still reports that it replaced a newer copy.
   */
  async function adoptUnseenDocuments(
    fence: ProjectSyncFenceV1,
    row: RemoteProjectRow,
    unseen: readonly RemoteDocumentMeta[],
    acknowledged: Acknowledged | null,
    owner: ProjectOperationOwner,
    generation: number,
  ): Promise<ProjectSyncMutationResultV1> {
    confirmCloudCopy(owner);
    const result = await store.adoptRemote(fence, (fresh) => (ownerIsCurrent(owner, generation) ? {
      ...fresh,
      updatedAt: Math.max(now(), fresh.updatedAt + 1, row.updatedAtMs + 1),
      documents: [...fresh.documents, ...unseen.map(placeholderRefFromRemote)],
      sync: {
        enabled: true,
        syncedAt: fresh.sync?.syncedAt ?? null,
        remoteRev: fresh.sync?.remoteRev ?? null,
        lastError: fresh.sync?.lastError ?? null,
        replacedRemoteAt: fresh.sync?.replacedRemoteAt ?? null,
        acknowledgedDocuments: acknowledgeRow(row, acknowledged),
      },
    } : fresh));
    if (ownerIsCurrent(owner, generation)) {
      owner.pendingBackup = true;
      store.publishMutation(result);
    }
    return result;
  }

  /**
   * Rebuilds a stored artifact into a local snapshot ref. Returns the ref on
   * success, or a placeholder (still `remote-pending`, i.e. downloadable) when
   * the download or reconstruction fails so the document is not silently lost.
   */
  async function materializeArchivedDoc(
    _projectId: string,
    doc: RemoteDocumentMeta,
  ): Promise<LibraryDocumentRef> {
    if (!doc.archive) throw new Error('The cloud document has no downloadable archive reference.');
    const bytes = await api.downloadDocumentArchive(doc.archive);
    const snapshot = await codec.syncArchiveToSnapshot(bytes);
    const saved = await snapshots.saveProjectDocumentSnapshotDetailed({
      document: snapshot.document,
      ...(snapshot.savedSelections !== undefined ? { savedSelections: snapshot.savedSelections } : {}),
      composite: snapshot.composite,
      readLayerPixels: (layer) => snapshot.layerPixels.get(layer.id) ?? null,
      ...(snapshot.layerDeepPixels?.size
        ? { readLayerDeepPixels: (layer) => snapshot.layerDeepPixels?.get(layer.id) ?? null }
        : {}),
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
   * for archived docs no longer present locally, and returns the new `rev`.
   * Throws before publication when any required document cannot be archived, or on transport
   * failure — the caller records `lastError` and never rethrows to the UI.
   */
  async function push(
    local: LibraryProject,
    remote: RemoteProjectRow | null,
    acknowledged: Acknowledged | null,
    owner: ProjectOperationOwner,
    generation: number,
    fence: ProjectSyncFenceV1,
  ): Promise<{
    rev: number;
    noOp: boolean;
    conflictFence?: ProjectBackupFenceV2;
    retryOperation?: true;
  }> {
    const mutations = api.mutations;
    if (!mutations) throw new Error('Cloud backup writes require the v2 server protocol.');
    const priorDocuments = new Map((remote?.documents ?? []).map((document) => [document.id, document] as const));
    const snapshotDocs = local.documents.filter((ref) => ref.source.kind === 'snapshot');
    const archives = new Map<string, { bytes: Uint8Array; sha256: string }>();
    const editedElsewhere = new Set<string>();
    for (const ref of local.documents) {
      // A photo that was only ever a file, here or on another device, but has cloud pixels: another device
      // edited and backed it up, and may be gone. A string record means the pixels were this device's own.
      const onlyDescribed = ref.source.kind === 'placeholder'
        ? ref.source.reason === 'remote-handle' : ref.source.kind !== 'snapshot';
      if (onlyDescribed && priorDocuments.get(ref.id)?.archive && typeof acknowledged?.get(ref.id) !== 'string') {
        editedElsewhere.add(ref.id);
      }
    }
    for (let index = 0; index < snapshotDocs.length; index += 1) {
      const ref = snapshotDocs[index];
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      store.setSyncBusy(local.id, `Preparing ${(index + 1).toString()} of ${snapshotDocs.length.toString()}…`);
      if (ref.source.kind !== 'snapshot') continue;
      const snapshot = await snapshots.loadProjectDocumentSnapshot(ref.source.tileDocumentId);
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      if (!snapshot) {
        throw new Error(`“${ref.title}” could not be read for backup.`);
      }
      if (snapshot.depthUnreadable) {
        throw new Error(`“${ref.title}” could not be backed up in 16 bits because its 16-bit copy cannot be read.`);
      }
      let archive: Uint8Array;
      try {
        archive = await codec.snapshotToSyncArchive(snapshot);
      } catch (error) {
        if (isSyncArchiveTooLargeCause(error)) {
          throw new Error(syncArchiveTooLargeErrorText(ref.title, error.actualBytes, error.maxBytes));
        }
        if (error instanceof DocumentFileRefusal && error.reason === 'size') {
          throw new Error(`“${ref.title}” is too large to back up.`);
        }
        throw new Error(`“${ref.title}” could not be encoded for backup.`);
      }
      if (archive.length > MAX_PROJECT_ARCHIVE_BYTES) {
        throw new Error(`“${ref.title}” is too large to back up.`);
      }
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      const sha256 = await projectArchiveSha256(archive);
      const prior = priorDocuments.get(ref.id)?.archive;
      if (prior?.version === 'v2' && prior.sha256 !== sha256
        && acknowledged?.get(ref.id) === ref.source.tileDocumentId) {
        // Untouched here since both sides agreed, so the different cloud pixels are another device's edit.
        editedElsewhere.add(ref.id);
      } else {
        archives.set(ref.id, { bytes: archive, sha256 });
      }
    }

    // Local reads carry stored thumbnails as references; the backup carries the thumbnails themselves.
    const row = remoteRowFromProject(toSyncableProject(await withLibraryThumbnailDataUrls(local)), remote);
    const localDocuments = new Map(local.documents.map((document) => [document.id, document] as const));
    for (const document of row.documents) {
      const localDocument = localDocuments.get(document.id);
      const predecessor = priorDocuments.get(document.id);
      const pending = localDocument?.source.kind === 'placeholder' && localDocument.source.reason === 'remote-pending';
      if (!predecessor?.archive || !(pending || editedElsewhere.has(document.id))) continue;
      // These describe the archive that stays, not the older pixels or placeholder held here.
      document.kind = predecessor.kind;
      document.width = predecessor.width;
      document.height = predecessor.height;
      document.layerCount = predecessor.layerCount;
      document.thumbnail = predecessor.thumbnail;
      if (!pending) continue;
      if (!sameRemoteDocumentMetadata(document, predecessor)) {
        throw new Error(`“${document.title}” must be downloaded before changing its cloud metadata.`);
      }
      document.archive = predecessor.archive;
      document.archived = true;
    }
    const manifest = [...archives.entries()].flatMap(([documentId, archive]) => {
      const prior = priorDocuments.get(documentId)?.archive;
      return prior?.version === 'v2' && prior.sha256 === archive.sha256
        && prior.byteLength === archive.bytes.length
        ? [] : [{ documentId, sha256: archive.sha256, byteLength: archive.bytes.length }];
    });
    const expected: ProjectBackupFenceV2 | null = remote
      ? { generation: remote.backupGeneration, rev: remote.rev, exists: true } as const
      : owner.remoteFence;
    const beginIdentity = {
      version: 'project-backup-write-v2' as const,
      projectId: local.id,
      expected,
      explicitCreate: remote === null,
      manifest,
    };
    const operationId = await reserveOperation(
      local.id,
      'write',
      await requestFingerprint({ begin: beginIdentity, metadata: row }),
      fence,
      owner,
      generation,
      { projectUpdatedAt: local.updatedAt, request: beginIdentity },
    );
    const prepared = await mutations.beginWrite({ ...beginIdentity, operationId });
    if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
    if (prepared.outcome === 'conflict') {
      if (!await finishCleanup(operationId, prepared.cleanupPaths, owner, generation)) {
        throw new Error('Cloud backup cleanup is still pending.');
      }
      await store.clearOperation(local.id, operationId);
      return { rev: prepared.current.rev, noOp: false, conflictFence: prepared.current };
    }
    if (prepared.outcome === 'committed' || prepared.outcome === 'current') {
      await store.clearOperation(local.id, operationId);
      owner.remoteFence = null;
      return { rev: prepared.rev, noOp: true };
    }
    if (prepared.outcome === 'abandoned') {
      if (!await finishCleanup(operationId, prepared.cleanupPaths, owner, generation)) {
        throw new Error('Cloud backup cleanup is still pending.');
      }
      await store.clearOperation(local.id, operationId);
      return { rev: remote?.rev ?? 0, noOp: false, retryOperation: true };
    }
    if (prepared.outcome === 'operation_mismatch') {
      await store.clearOperation(local.id, operationId);
      throw new Error('The Cloud backup operation id was reused with different input.');
    }
    if (prepared.outcome !== 'ready') throw new Error('The Cloud backup prepare response was unsupported.');
    const preparedByDocument = new Map(prepared.uploads.map((item) => [item.documentId, item] as const));
    for (let index = 0; index < prepared.uploads.length; index += 1) {
        const item = prepared.uploads[index];
        const archive = archives.get(item.documentId);
        if (!archive || archive.sha256 !== item.sha256 || archive.bytes.length !== item.byteLength) {
          throw new Error('The prepared Cloud backup upload does not match the local manifest.');
        }
        if (!await mayWriteRemote(owner, generation, fence)) throw new Error('Cloud backup authority changed.');
        store.setSyncBusy(local.id, `Backing up ${(index + 1).toString()} of ${prepared.uploads.length.toString()}…`);
        try {
          await mutations.uploadPreparedArchive(item, archive.bytes);
        } catch (uploadError) {
          if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
          try {
            await api.downloadDocumentArchive({
              version: 'v2',
              path: item.path,
              sha256: item.sha256,
              byteLength: item.byteLength,
            });
          } catch {
            throw uploadError;
          }
        }
        if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      }

      for (let documentIndex = 0; documentIndex < row.documents.length; documentIndex += 1) {
        const doc = row.documents[documentIndex]!;
        const localDocument = localDocuments.get(doc.id);
        const archive = archives.get(doc.id);
        const preparedItem: PreparedUploadV2 | undefined = preparedByDocument.get(doc.id);
        const prior = priorDocuments.get(doc.id)?.archive;
        if (archive && preparedItem) {
          doc.archive = {
            version: 'v2', path: preparedItem.path, sha256: preparedItem.sha256, byteLength: preparedItem.byteLength,
          };
        } else if (archive && prior?.version === 'v2'
          && prior.sha256 === archive.sha256 && prior.byteLength === archive.bytes.length) {
          doc.archive = prior;
        } else if (doc.archive && (editedElsewhere.has(doc.id) || (localDocument?.source.kind === 'placeholder'
          && localDocument.source.reason === 'remote-pending'))) {
          // Another device's edit stays as it is. A remote-pending placeholder's exact predecessor archive was
          // preflighted above; keep it during unrelated metadata pushes.
        } else {
          delete doc.archive;
        }
        const committedDocument = row.documents[documentIndex]!;
        committedDocument.archived = committedDocument.archive !== undefined;
      }
      const write: RemoteProjectWriteV2 = {
        id: row.id,
        name: row.name,
        notes: row.notes,
        colorTag: row.colorTag,
        createdAtMs: row.createdAtMs,
        updatedAtMs: row.updatedAtMs,
        documents: row.documents,
      };
      if (!await mayWriteRemote(owner, generation, fence)) throw new Error('Cloud backup authority changed.');
      const committed = await mutations.commitWrite(operationId, write);
      if (!ownerIsCurrent(owner, generation)) throw new Error('Cloud backup authority changed.');
      if (committed.outcome === 'conflict') {
        if (!await finishCleanup(operationId, committed.cleanupPaths, owner, generation)) {
          throw new Error('Cloud backup cleanup is still pending.');
        }
        await store.clearOperation(local.id, operationId);
        return { rev: committed.current.rev, noOp: false, conflictFence: committed.current };
      }
      if (committed.outcome === 'operation_mismatch') {
        await store.clearOperation(local.id, operationId);
        throw new Error('The Cloud backup operation id was reused with different input.');
      }
      await store.clearOperation(local.id, operationId);
      owner.remoteFence = null;
    return { rev: committed.rev, noOp: committed.outcome === 'current' };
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
    listSeq: number,
  ): Promise<boolean> {
    if (row === null) {
      // No cloud copy was ever confirmed (`remoteRev` null): a first backup that failed or has not run yet. Nobody
      // removed anything, so the person's choice stays on and the next attempt tries again; turning it off here
      // would leave the project unprotected without a word.
      if (authority.project.sync?.remoteRev == null) return false;
      // A backup confirmed after the list was asked for means the list is out of date, not that the copy is gone.
      if (owner.confirmedSeq > listSeq) return false;
      const result = await store.disableConsent(authority.fence, {
        enabled: false,
        syncedAt: null,
        remoteRev: null,
        lastError: CLOUD_BACKUP_REMOVED_ELSEWHERE,
        replacedRemoteAt: null,
        remoteCopyState: 'absent',
      });
      if (!ownerIsCurrent(owner, generation)) return false;
      store.publishMutation(result);
      return result.status === 'conflict'
        && (result.reason === 'project-changed' || result.reason === 'sync-changed');
    }
    if (row.updatedAtMs > authority.project.updatedAt) {
      const result = await pullRemote(authority.fence, row, owner, generation, listSeq);
      return result.status === 'conflict'
        && (result.reason === 'project-changed' || result.reason === 'sync-changed');
    }
    confirmCloudCopyAt(owner, listSeq);
    if (authority.project.updatedAt > row.updatedAtMs) {
      if (api.mutations) owner.pendingBackup = true;
      return false;
    }
    const acknowledged = readAcknowledged(authority.project.sync);
    if (authority.project.sync?.remoteRev !== row.rev || acknowledged === null) {
      const heldHere = new Set(authority.project.documents.map((ref) => ref.id));
      const result = await store.commitSyncMeta(authority.fence, {
        ...authority.project.sync,
        enabled: true,
        syncedAt: now(),
        remoteRev: row.rev,
        lastError: null,
        replacedRemoteAt: authority.project.sync?.replacedRemoteAt ?? null,
        // A photo in the row but not here stays unlisted, so the next push takes it in instead of dropping it.
        // With no record, equal stamps do not prove equal pixels: an older build's pull left unsent edits in place.
        acknowledgedDocuments: acknowledgeRow(row, acknowledged)
          .filter((entry) => heldHere.has(entry.id) || acknowledged?.has(entry.id)),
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
      // The service refuses a project with too many photos whole: newer changes are still read from it, nothing is sent.
      const replay = tooManyPhotosText(local) === null ? await store.readWriteReplay(local.id) : null;
      if (!ownerIsCurrent(owner, generation)) return false;
      if (replay && replay.projectUpdatedAt === local.updatedAt && api.mutations) {
        if (!await mayWriteRemote(owner, generation, fence)) return false;
        const resumed = await api.mutations.beginWrite({ ...replay.request, operationId: replay.operationId });
        if (!ownerIsCurrent(owner, generation)) return false;
        if (resumed.outcome === 'committed' || resumed.outcome === 'current') {
          await store.clearOperation(local.id, replay.operationId);
          if (!ownerIsCurrent(owner, generation)) return false;
          confirmCloudCopy(owner);
          const result = await store.commitSyncMeta(fence, {
            enabled: true,
            syncedAt: now(),
            remoteRev: resumed.rev,
            lastError: null,
            replacedRemoteAt: resumed.outcome === 'committed'
              && !replay.request.explicitCreate
              && replay.request.expected !== null
              && replay.request.expected.rev !== local.sync?.remoteRev
              ? now()
              : local.sync?.replacedRemoteAt ?? null,
            acknowledgedDocuments: acknowledgePushed(local.documents),
          });
          if (!ownerIsCurrent(owner, generation)) return false;
          store.publishMutation(result);
          return result.status === 'conflict'
            && (result.reason === 'project-changed' || result.reason === 'sync-changed');
        }
        if (resumed.outcome === 'conflict') {
          if (!await finishCleanup(replay.operationId, resumed.cleanupPaths, owner, generation)) {
            throw new Error('Cloud backup cleanup is still pending.');
          }
          await store.clearOperation(local.id, replay.operationId);
          if (!ownerIsCurrent(owner, generation)) return false;
          owner.remoteFence = resumed.current;
          return true;
        }
        if (resumed.outcome === 'abandoned') {
          if (!await finishCleanup(replay.operationId, resumed.cleanupPaths, owner, generation)) {
            throw new Error('Cloud backup cleanup is still pending.');
          }
          await store.clearOperation(local.id, replay.operationId);
          if (!ownerIsCurrent(owner, generation)) return false;
          return true;
        }
        if (resumed.outcome === 'operation_mismatch') {
          await store.clearOperation(local.id, replay.operationId);
          if (!ownerIsCurrent(owner, generation)) return false;
          throw new Error('The Cloud backup operation id was reused with different input.');
        }
      }
      const remote = requireReadableRemote(await api.fetchRemote(local.id));
      if (!ownerIsCurrent(owner, generation)) return false;
      if (remote) owner.remoteFence = {
        generation: remote.backupGeneration,
        rev: remote.rev,
        exists: true,
      };
      let replaced = false;
      if (remote && remote.rev !== local.sync?.remoteRev) {
        if (remote.updatedAtMs > local.updatedAt) {
          const result = await pullRemote(fence, remote, owner, generation, ++cloudCopySeq);
          return result.status === 'conflict'
            && (result.reason === 'project-changed' || result.reason === 'sync-changed');
        }
        replaced = true;
      }
      const acknowledged = remote && owner.committed?.rev === remote.rev
        ? owner.committed.acknowledged : readAcknowledged(local.sync);
      const heldHere = new Set(local.documents.map((ref) => ref.id));
      const unseen = (remote?.documents ?? []).filter((doc) => !heldHere.has(doc.id)
        // With no record, only a copy that has not moved since this device wrote it proves a delete made here.
        && (acknowledged ? !acknowledged.has(doc.id) : replaced));
      if (remote && unseen.length > 0) {
        await adoptUnseenDocuments(fence, remote, unseen, acknowledged, owner, generation);
        return false;
      }
      const tooManyPhotos = tooManyPhotosText(local, remote !== null);
      if (tooManyPhotos !== null) throw new Error(tooManyPhotos);
      const pushed = await push(local, remote, acknowledged, owner, generation, fence);
      if (pushed.retryOperation) return true;
      if (pushed.conflictFence) {
        owner.remoteFence = pushed.conflictFence;
        return true;
      }
      const { rev, noOp } = pushed;
      if (!ownerIsCurrent(owner, generation)) return false;
      const acknowledgedDocuments = acknowledgePushed(local.documents);
      owner.committed = { rev, acknowledged: new Map(acknowledgedDocuments.map((entry) => [entry.id, entry.tileDocumentId])) };
      confirmCloudCopy(owner);
      const result = await store.commitSyncMeta(fence, {
        enabled: true,
        syncedAt: now(),
        remoteRev: rev,
        lastError: null,
        replacedRemoteAt: noOp ? local.sync?.replacedRemoteAt ?? null : (replaced ? now() : null),
        acknowledgedDocuments,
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
    let retries = 0;
    while (ownerIsCurrent(owner, generation)) {
      const refreshRow = owner.pendingRefresh;
      const listSeq = owner.pendingRefreshListSeq;
      const wantsBackup = owner.pendingBackup;
      owner.pendingRefresh = undefined;
      owner.pendingBackup = false;
      if (refreshRow === undefined && !wantsBackup) return;
      const authority = await store.readAuthority(projectId);
      if (!ownerIsCurrent(owner, generation)) return;
      store.publishAuthority(authority);
      if (authority.status !== 'enabled') return;
      if (refreshRow !== undefined) {
        const retry = await reconcile(owner, generation, authority, refreshRow, listSeq);
        if (retry && owner.pendingRefresh === undefined) {
          owner.pendingRefresh = refreshRow;
          owner.pendingRefreshListSeq = listSeq;
        }
      }
      if (!ownerIsCurrent(owner, generation)) return;
      if (wantsBackup || owner.pendingBackup) {
        owner.pendingBackup = false;
        const fresh = await store.readAuthority(projectId);
        if (!ownerIsCurrent(owner, generation)) return;
        store.publishAuthority(fresh);
        if (fresh.status !== 'enabled') return;
        if (await backupAttempt(owner, generation, fresh)) {
          retries += 1;
          if (retries <= 2) {
            owner.pendingBackup = true;
          } else {
            const latest = await store.readAuthority(projectId);
            if (latest.status === 'enabled' && ownerIsCurrent(owner, generation)) {
              const result = await store.commitSyncMeta(latest.fence, {
                ...latest.project.sync,
                enabled: true,
                syncedAt: latest.project.sync?.syncedAt ?? null,
                remoteRev: latest.project.sync?.remoteRev ?? null,
                lastError: 'Cloud backup stopped after repeated server conflicts.',
                replacedRemoteAt: latest.project.sync?.replacedRemoteAt ?? null,
              });
              if (ownerIsCurrent(owner, generation)) store.publishMutation(result);
            }
          }
        } else {
          retries = 0;
        }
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

  function requestReconcile(projectId: string, row: RemoteProjectRow | null, listSeq: number): Promise<void> {
    const owner = ownerFor(projectId);
    if (!active) return Promise.resolve();
    owner.pendingRefresh = row;
    owner.pendingRefreshListSeq = listSeq;
    return startDrain(projectId);
  }

  async function refresh(): Promise<void> {
    if (!active) return;
    try {
      await resumePendingCleanup();
    } catch {
      // The server retains pending cleanup inventory for the next refresh.
    }
    if (!active) return;
    const listSeq = ++cloudCopySeq;
    const descriptors = await api.listRemote();
    if (!active) return;
    const remoteIds = new Set(descriptors.map((descriptor) => descriptor.project.id));
    const localById = new Map(store.getProjects().map((project) => [project.id, project] as const));

    const summaries: RemoteProjectSummary[] = [];
    const reconciles: Promise<void>[] = [];
    for (const descriptor of descriptors) {
      if (descriptor.status === 'unreadable') {
        summaries.push(summaryFromUnreadable(descriptor));
        continue;
      }
      const row = descriptor.project;
      const local = localById.get(row.id);
      if (!local) {
        summaries.push(summaryFromRow(row));
        continue;
      }
      reconciles.push(requestReconcile(row.id, row, listSeq));
    }

    for (const project of store.getProjects()) {
      if (!remoteIds.has(project.id)) reconciles.push(requestReconcile(project.id, null, listSeq));
    }
    await Promise.all(reconciles);
    const retainedReconciles = store.getProjects()
      .filter((project) => project.sync?.remoteCopyState === 'retained' && !remoteIds.has(project.id))
      .map(async (project) => {
        const authority = await store.readAuthority(project.id);
        if (!active) return;
        store.publishAuthority(authority);
        if (authority.status !== 'local-only' || authority.reason !== 'disabled'
          || authority.project.sync?.remoteCopyState !== 'retained') return;
        const fence = await store.readDisabledDeleteFence(project.id);
        if (!active || !fence) return;
        const result = await store.commitDisabledSyncMeta(fence, {
          ...authority.project.sync,
          enabled: false,
          syncedAt: null,
          remoteRev: null,
          lastError: null,
          replacedRemoteAt: null,
          remoteCopyState: 'absent',
        });
        if (active) store.publishMutation(result);
      });
    await Promise.all(retainedReconciles);
    if (!active) return;
    store.setRemoteProjects(summaries);
  }

  async function backupNow(projectId: string): Promise<void> {
    await requestBackup(projectId);
  }

  async function enableBackup(projectId: string): Promise<void> {
    if (!api.mutations) throw new Error('Cloud backup writes are unavailable until the server protocol is upgraded.');
    const prior = invalidateOwner(projectId);
    const owner = ownerFor(projectId);
    const generation = owner.generation;
    if (prior) await prior;
    if (!ownerIsCurrent(owner, generation)) return;
    const result = await store.beginConsent(projectId);
    if (!ownerIsCurrent(owner, generation)) {
      if (result.status !== 'missing' && result.status !== 'conflict' && result.authority?.enabled) {
        await store.disableConsent({
          projectId,
          projectIncarnation: result.authority.projectIncarnation,
          boundUserId: result.authority.boundUserId,
          consentEpoch: result.authority.consentEpoch,
          projectUpdatedAt: result.project.updatedAt,
          expectedSync: result.project.sync,
        }, {
          enabled: false,
          syncedAt: null,
          remoteRev: null,
          lastError: null,
          replacedRemoteAt: null,
        });
      }
      return;
    }
    store.publishMutation(result);
    if (result.status === 'changed' || result.status === 'no-op') await requestBackup(projectId);
  }

  async function prepareRemoteDelete(
    row: Pick<RemoteProjectRow, 'id' | 'backupGeneration' | 'rev'>,
    owner: ProjectOperationOwner,
    generation: number,
    fence: ProjectSyncFenceV1 | ProjectSyncDeleteFenceV2 | null,
  ): Promise<DeleteProjectBackupV2> {
    const identity = {
      version: 'project-backup-delete-v2' as const,
      projectId: row.id,
      expected: { generation: row.backupGeneration, rev: row.rev, exists: true } as const,
    };
    const operationId = await reserveOperation(
      row.id,
      'delete',
      await requestFingerprint(identity),
      fence,
      owner,
      generation,
    );
    return { ...identity, operationId };
  }

  function evictRemoteSummary(
    projectId: string,
    owner: ProjectOperationOwner,
    generation: number,
  ): void {
    if (!ownerIsCurrent(owner, generation)) return;
    store.setRemoteProjects(store.getRemoteProjects().filter((summary) => summary.id !== projectId));
  }

  async function executeRemoteDelete(
    request: DeleteProjectBackupV2,
    owner: ProjectOperationOwner,
    generation: number,
  ): Promise<void> {
    const mutations = api.mutations;
    if (!mutations) throw new Error('Cloud backup deletion requires the v2 server protocol.');
    const result = await mutations.deleteRemote(request);
    if (!ownerIsCurrent(owner, generation)) return;
    if (result.outcome === 'operation_mismatch') {
      await store.clearOperation(request.projectId, request.operationId);
      throw new Error('The Cloud backup delete operation id was reused with different input.');
    }
    if (result.outcome === 'conflict') {
      if (!await finishCleanup(request.operationId, result.cleanupPaths, owner, generation)) {
        throw new Error('Cloud backup cleanup is still pending.');
      }
      await store.clearOperation(request.projectId, request.operationId);
      throw new Error('The cloud project changed before it could be deleted.');
    }
    if (!await finishCleanup(result.operationId, result.cleanupPaths, owner, generation)) {
      throw new Error('Cloud backup cleanup is still pending.');
    }
    if (!ownerIsCurrent(owner, generation)) return;
    await store.clearOperation(request.projectId, request.operationId);
    evictRemoteSummary(request.projectId, owner, generation);
  }

  async function finishPendingDeleteCleanup(
    projectId: string,
    owner: ProjectOperationOwner,
    generation: number,
  ): Promise<void> {
    const mutations = api.mutations;
    if (!mutations) throw new Error('Cloud backup deletion requires the v2 server protocol.');
    const operation = await store.readOperation(projectId);
    if (!ownerIsCurrent(owner, generation)) return;
    if (!operation || operation.kind !== 'delete') {
      evictRemoteSummary(projectId, owner, generation);
      return;
    }
    const batches = await mutations.listCleanup();
    if (!ownerIsCurrent(owner, generation)) return;
    const batch = batches.find((candidate) => candidate.operationId === operation.operationId);
    if (batch) {
      if (!await finishCleanup(batch.operationId, batch.paths, owner, generation)) {
        throw new Error('Cloud backup cleanup is still pending.');
      }
    } else if (await mutations.completeCleanup(operation.operationId) === 'pending') {
      throw new Error('Cloud backup cleanup is still pending.');
    }
    if (ownerIsCurrent(owner, generation)) {
      await store.clearOperation(projectId, operation.operationId);
      evictRemoteSummary(projectId, owner, generation);
    }
  }

  async function disableBackup(projectId: string, opts: { deleteRemote: boolean }): Promise<void> {
    const prior = invalidateOwner(projectId);
    const owner = ownerFor(projectId);
    const generation = owner.generation;
    const authority = await store.readAuthority(projectId);
    if (!ownerIsCurrent(owner, generation)) return;
    store.publishAuthority(authority);
    let deleteFence: ProjectSyncDeleteFenceV2 | null = null;
    if (authority.status === 'enabled') {
      const result = await store.disableConsent(authority.fence, {
        enabled: false,
        syncedAt: null,
        remoteRev: null,
        lastError: opts.deleteRemote ? 'Cloud copy deletion is pending.' : null,
        replacedRemoteAt: null,
        remoteCopyState: opts.deleteRemote ? 'delete-pending' : 'retained',
      });
      if (!ownerIsCurrent(owner, generation)) return;
      store.publishMutation(result);
      if (result.status === 'conflict') {
        return;
      }
      if (result.status !== 'missing' && result.authority) {
        deleteFence = {
          mode: 'disabled-delete',
          projectId,
          projectIncarnation: result.authority.projectIncarnation,
          boundUserId: result.authority.boundUserId,
          consentEpoch: result.authority.consentEpoch,
          projectUpdatedAt: result.project.updatedAt,
          expectedSync: result.project.sync,
        };
      }
    } else if (opts.deleteRemote && authority.status === 'local-only' && authority.reason === 'disabled'
      && (authority.project.sync?.remoteCopyState === 'retained'
        || authority.project.sync?.remoteCopyState === 'delete-pending')) {
      deleteFence = await store.readDisabledDeleteFence(projectId);
    }
    if (prior) await prior;
    if (!ownerIsCurrent(owner, generation)) return;
    if (!opts.deleteRemote && deleteFence) {
      try {
        const descriptor = await api.fetchRemote(projectId);
        if (!ownerIsCurrent(owner, generation) || descriptor) return;
        const absent = await store.commitDisabledSyncMeta(deleteFence, {
          enabled: false,
          syncedAt: null,
          remoteRev: null,
          lastError: null,
          replacedRemoteAt: null,
          remoteCopyState: 'absent',
        });
        if (ownerIsCurrent(owner, generation)) store.publishMutation(absent);
      } catch {
        // The retained decision remains manageable; Refresh can reconcile absence later.
      }
    } else if (opts.deleteRemote && deleteFence) {
      try {
        const descriptor = await api.fetchRemote(projectId);
        if (!ownerIsCurrent(owner, generation)) return;
        if (descriptor) {
          const request = await prepareRemoteDelete(descriptor.project, owner, generation, deleteFence);
          await executeRemoteDelete(request, owner, generation);
        } else {
          await finishPendingDeleteCleanup(projectId, owner, generation);
        }
        if (!ownerIsCurrent(owner, generation)) return;
        const cleared = await store.commitDisabledSyncMeta(deleteFence, {
          enabled: false,
          syncedAt: null,
          remoteRev: null,
          lastError: null,
          replacedRemoteAt: null,
          remoteCopyState: 'absent',
        });
        if (ownerIsCurrent(owner, generation)) store.publishMutation(cleared);
      } catch (error) {
        if (ownerIsCurrent(owner, generation)) {
          const failed = await store.commitDisabledSyncMeta(deleteFence, {
            enabled: false,
            syncedAt: null,
            remoteRev: null,
            lastError: `Cloud copy deletion failed: ${messageOf(error)}`,
            replacedRemoteAt: null,
            remoteCopyState: 'delete-pending',
          });
          if (ownerIsCurrent(owner, generation)) store.publishMutation(failed);
        }
        throw error;
      }
    }
  }

  async function downloadRemoteProject(remoteId: string): Promise<void> {
    const prior = invalidateOwner(remoteId);
    if (prior) await prior;
    const owner = ownerFor(remoteId);
    const generation = owner.generation;
    if (!ownerIsCurrent(owner, generation)) return;
    const token = Symbol(remoteId);
    owner.busyToken = token;
    const savedTileIds: string[] = [];
    let committed = false;
    try {
      const row = requireReadableRemote(await api.fetchRemote(remoteId));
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

  /** Records downloaded pixels as the cloud's own; if this fails, a later remote delete only keeps the photo. */
  async function acknowledgeDownloaded(
    projectId: string,
    documentId: string,
    tileDocumentId: string | null,
    owner: ProjectOperationOwner,
    generation: number,
  ): Promise<void> {
    if (!tileDocumentId || !ownerIsCurrent(owner, generation)) return;
    try {
      const authority = await store.readAuthority(projectId);
      if (authority.status !== 'enabled' || !ownerIsCurrent(owner, generation)) return;
      const { documents, sync } = authority.project;
      const ref = documents.find((candidate) => candidate.id === documentId);
      if (!sync || !ref || heldTileId(ref) !== tileDocumentId || !readAcknowledged(sync)?.has(documentId)) return;
      const result = await store.commitSyncMeta(authority.fence, {
        ...sync,
        acknowledgedDocuments: sync.acknowledgedDocuments?.map((entry) => (
          entry.id === documentId ? { id: documentId, tileDocumentId } : entry
        )),
      });
      if (ownerIsCurrent(owner, generation)) store.publishMutation(result);
    } catch {
      // The download itself is already durable.
    }
  }

  async function recoverDocument(projectId: string, documentId: string): Promise<{
    outcome: ProjectSourceRecoveryOutcome; rejection?: unknown;
  }> {
    const transfer: {
      attachedTileId: string | null;
      saved: SavedProjectDocumentSnapshot | null;
      attachmentAttempted: boolean;
      attachmentResolved: boolean;
      materializationRefused: boolean;
      outcome: ProjectSourceRecoveryOutcome;
      rejection?: unknown;
      clearBusy: (() => void) | null;
    } = { attachedTileId: null, saved: null, attachmentAttempted: false, attachmentResolved: false,
      materializationRefused: false, outcome: { status: 'refused' }, clearBusy: null };
    const perform = async () => {
      const prior = invalidateOwner(projectId);
      if (prior) await prior;
      const owner = ownerFor(projectId);
      const generation = owner.generation;
      const local = store.getProjects().find((project) => project.id === projectId);
      const ref = local?.documents.find((candidate) => candidate.id === documentId);
      if (!ref || ref.source.kind !== 'placeholder' || ref.source.reason !== 'remote-pending') return;
      const incarnation = await store.readProjectIncarnation(projectId);
      if (!incarnation || !ownerIsCurrent(owner, generation)) return;
      const token = Symbol(projectId);
      owner.busyToken = token;
      transfer.clearBusy = () => {
        if (owner.busyToken === token) {
          owner.busyToken = null;
          store.setSyncBusy(projectId, null);
        }
      };
      try {
        store.setSyncBusy(projectId, 'Downloading 1 of 1…');
        const row = requireReadableRemote(await api.fetchRemote(projectId));
        if (!ownerIsCurrent(owner, generation)) return;
        const remoteDocument = row?.documents.find((document) => document.id === documentId);
        if (!remoteDocument?.archive) throw new Error('The cloud document is no longer downloadable.');
        const bytes = await api.downloadDocumentArchive(remoteDocument.archive);
        if (!ownerIsCurrent(owner, generation)) return;
        const snapshot = await codec.syncArchiveToSnapshot(bytes);
        if (!ownerIsCurrent(owner, generation)) return;
        transfer.saved = await snapshots.saveProjectDocumentSnapshotDetailed({
          document: snapshot.document,
          ...(snapshot.savedSelections !== undefined ? { savedSelections: snapshot.savedSelections } : {}),
          composite: snapshot.composite,
          readLayerPixels: (layer) => snapshot.layerPixels.get(layer.id) ?? null,
          ...(snapshot.layerDeepPixels?.size
            ? { readLayerDeepPixels: (layer) => snapshot.layerDeepPixels?.get(layer.id) ?? null }
            : {}),
          readMaskPixels: (layer) => snapshot.maskPixels.get(layer.id) ?? null,
        });
        if (!ownerIsCurrent(owner, generation)) return;
        transfer.attachmentAttempted = true;
        const result = await store.materializeRemotePendingDocument(projectId, documentId, transfer.saved, incarnation, tileId => {
          transfer.attachedTileId = tileId;
          transfer.saved = null;
        });
        transfer.attachmentResolved = true;
        if (result.status !== 'changed') {
          transfer.materializationRefused = true;
          throw new Error('This Library document changed or was removed before its cloud download completed.');
        }
        // The return value also supports injected stores which do not publish cache state.
        const attached = result.project.documents.find(document => document.id === documentId);
        if (attached?.source.kind === 'snapshot') transfer.attachedTileId = attached.source.tileDocumentId;
        transfer.saved = null;
        transfer.outcome = transfer.attachedTileId
          ? { status: 'confirmed', tileDocumentId: transfer.attachedTileId }
          : { status: 'uncertain' };
        await acknowledgeDownloaded(projectId, documentId, transfer.attachedTileId, owner, generation);
      } catch (error) {
        if (transfer.attachedTileId || (transfer.attachmentAttempted && !transfer.attachmentResolved)) {
          transfer.outcome = { status: 'uncertain', ...(transfer.attachedTileId ? { tileDocumentId: transfer.attachedTileId } : {}) };
          transfer.rejection = error;
        } else {
          transfer.outcome = transfer.materializationRefused ? { status: 'refused' }
            : { status: 'failed', reason: messageOf(error).slice(0, 500) };
          let recorded = false;
          if (ownerIsCurrent(owner, generation)) {
            const authority = await store.readAuthority(projectId);
            if (authority.status === 'enabled' && ownerIsCurrent(owner, generation)) {
              const result = await store.commitSyncMeta(authority.fence, {
                ...authority.project.sync,
                enabled: true,
                syncedAt: authority.project.sync?.syncedAt ?? null,
                remoteRev: authority.project.sync?.remoteRev ?? null,
                lastError: messageOf(error),
                replacedRemoteAt: authority.project.sync?.replacedRemoteAt ?? null,
              });
              if (ownerIsCurrent(owner, generation)) { store.publishMutation(result); recorded = true; }
            }
          }
          if (!recorded) transfer.rejection = error;
        }
      }
    };
    try { await perform(); } catch (error) {
      transfer.rejection = error;
      transfer.outcome = { status: 'failed', reason: messageOf(error).slice(0, 500) };
    } finally {
      // An unresolved attachment owns its tiles conservatively; cache failure must
      // never turn an attached snapshot back into temporary cleanup work.
      if (transfer.saved && (!transfer.attachmentAttempted || transfer.attachmentResolved)) {
        try { await snapshots.deleteProjectDocumentSnapshot(transfer.saved.tileDocumentId); }
        catch (error) { transfer.rejection = error; transfer.outcome = { status: 'failed', reason: messageOf(error).slice(0, 500) }; }
      }
      try { transfer.clearBusy?.(); }
      catch (error) {
        transfer.rejection = error;
        if (transfer.attachedTileId) transfer.outcome = { status: 'uncertain', tileDocumentId: transfer.attachedTileId };
      }
    }
    return { outcome: transfer.outcome, rejection: transfer.rejection };
  }

  async function downloadRemoteDocument(projectId: string, documentId: string): Promise<void> {
    const result = await recoverDocument(projectId, documentId);
    if (result.rejection !== undefined) throw result.rejection;
  }

  async function recoverRemoteDocument(projectId: string, documentId: string): Promise<ProjectSourceRecoveryOutcome> {
    return (await recoverDocument(projectId, documentId)).outcome;
  }

  async function deleteRemoteProject(remoteId: string): Promise<void> {
    const prior = invalidateOwner(remoteId);
    if (prior) await prior;
    const owner = ownerFor(remoteId);
    const generation = owner.generation;
    const authority = await store.readAuthority(remoteId);
    if (!ownerIsCurrent(owner, generation)) return;
    store.publishAuthority(authority);
    if (authority.status === 'enabled') {
      await disableBackup(remoteId, { deleteRemote: true });
      return;
    }
    if (authority.status === 'local-only') {
      throw new Error('Delete the local project or enable Cloud backup before deleting its cloud copy.');
    }
    const descriptor = await api.fetchRemote(remoteId);
    if (!ownerIsCurrent(owner, generation)) return;
    if (descriptor) {
      const request = await prepareRemoteDelete(descriptor.project, owner, generation, null);
      await executeRemoteDelete(request, owner, generation);
    } else {
      await finishPendingDeleteCleanup(remoteId, owner, generation);
    }
    if (!ownerIsCurrent(owner, generation)) return;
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
    let deleteFence: ProjectSyncDeleteFenceV2 | null = null;
    if (authority.status === 'enabled') {
      const result = await store.disableConsent(authority.fence, {
        enabled: false,
        syncedAt: null,
        remoteRev: null,
        lastError: 'Cloud copy deletion is pending.',
        replacedRemoteAt: null,
        remoteCopyState: 'delete-pending',
      });
      if (!ownerIsCurrent(owner, generation)) return;
      store.publishMutation(result);
      if (result.status === 'conflict') {
        return;
      }
      if (result.status !== 'missing' && result.authority) {
        deleteFence = {
          mode: 'disabled-delete',
          projectId,
          projectIncarnation: result.authority.projectIncarnation,
          boundUserId: result.authority.boundUserId,
          consentEpoch: result.authority.consentEpoch,
          projectUpdatedAt: result.project.updatedAt,
          expectedSync: result.project.sync,
        };
      }
    } else if (authority.status === 'local-only' && authority.reason === 'disabled') {
      deleteFence = await store.readDisabledDeleteFence(projectId);
    }
    if (prior) await prior;
    if (!ownerIsCurrent(owner, generation)) return;
    if (deleteFence) {
      try {
        const descriptor = await api.fetchRemote(projectId);
        if (!ownerIsCurrent(owner, generation)) return;
        if (descriptor) {
          const request = await prepareRemoteDelete(descriptor.project, owner, generation, deleteFence);
          await executeRemoteDelete(request, owner, generation);
        } else {
          await finishPendingDeleteCleanup(projectId, owner, generation);
        }
      } catch (error) {
        if (ownerIsCurrent(owner, generation)) {
          const failed = await store.commitDisabledSyncMeta(deleteFence, {
            enabled: false,
            syncedAt: null,
            remoteRev: null,
            lastError: `Cloud copy deletion failed: ${messageOf(error)}`,
            replacedRemoteAt: null,
            remoteCopyState: 'delete-pending',
          });
          if (ownerIsCurrent(owner, generation)) store.publishMutation(failed);
        }
        throw error;
      }
    }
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
    canMutateCloud: api.mutations !== null,
    backupRefusal: (project) => tooManyPhotosText(project),
    refresh,
    enableBackup,
    disableBackup,
    backupNow,
    downloadRemoteProject,
    downloadRemoteDocument,
    recoverRemoteDocument,
    deleteRemoteProject,
    deleteLocalAndCloudProject,
    invalidateForAuthChange,
    watchStore,
    dispose,
  };
}
