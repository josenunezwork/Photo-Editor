/**
 * `gimpshop-library` — the client-side Home & Library database (IMP6). Five
 * in-line-keyed object stores back the durable local-first library:
 *
 *   - `projects`      persistent, unbounded {@link LibraryProject} collections.
 *   - `recentAssets`  the heavy/non-JSON side-table for the localStorage MRU.
 *   - `providerKeys`  the ADR 0046 BYO-key side-table. Record shape, validation,
 *                     and access live in `providerKeyStore.ts`; this module owns
 *                     only the store's existence and its connection plumbing.
 *   - `creativeExamples` explicit project examples and suggestion events (ADR
 *                     0078); the on-demand creativeExampleDb adapter owns data.
 *   - `creativeContinuity` ADR 0083 context sidecars; this compatibility layer
 *                     owns envelopes/cleanup only, never positive influence.
 *
 * This is the third hand-rolled IndexedDB database in the app. It deliberately
 * copies `sessionRecovery.ts`'s open-with-timeout / `onblocked` race handling
 * and its module-level mutation queue for legacy writes, and applies the same
 * best-effort read tolerance (corrupt records are skipped, never thrown) and
 * self-imposed byte budgets. Project read-modify-write operations instead rely
 * on one IndexedDB transaction for cross-tab serialization. The `editorStore`
 * is intentionally untouched; library state is exposed elsewhere through a
 * small dedicated zustand store.
 */

import { PROJECTS_AHEAD_DB_VERSION, projectValues, takeProjectsAhead } from './projectsAhead';
import { APP_SHORT_NAME } from '@/lib/brand';
import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';
import { SHARED_IMAGE_QUOTA_STORE, deleteProjectImageSetRows } from './sharedImageQuota';
import { IMAGE_COLLECTION_STORE_NAMES, deleteProjectImageCollectionRows, type ImageCollectionRows, type ImageCollectionStores } from './imageCollectionSchema';
import { collectionRows, collectionStores } from './imageCollectionTransactions';
import { publishLibraryChangeOnCommit } from './libraryNotifications';
import { createIndexedDbEnvelope, idbRequestResult, type IndexedDbEnvelope } from '@/lib/platform/indexedDb';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import {
  DOCUMENT_THUMBNAILS_PROJECT_INDEX,
  DOCUMENT_THUMBNAILS_STORE,
  deleteProjectThumbnails,
  documentCountRead,
  documentThumbnailKey,
  isUniqueDocumentId,
  parseLibraryThumbnailReference,
  readableStoredThumbnail,
  referenceProjectThumbnails,
  referencedAsWritten,
  sameStoredThumbnail,
  storedThumbnailDataUrl,
  stripProjectThumbnails,
  type StoredDocumentThumbnail,
} from './documentThumbnailStore';
import {
  PROJECT_FILE_HANDLES_REVISION_INDEX, PROJECT_FILE_HANDLES_STORE, ProjectFileHandlesCorruptError, deleteProjectFileHandles,
  projectWithoutReadableLinks, restoreProjectFileHandles, splitProjectFileHandles,
} from './projectFileHandles';
import { PROJECT_PICTURES_STORE, createProjectPictureStore, deleteProjectPictureList, listProjectPictures, readPicturesInQuestion, relistProjectPictures } from './projectPictureLists';
import type { RecentFileKind } from '@/lib/recent/recentFiles';
import {
  LIBRARY_PROJECT_BYTES_MESSAGE,
  MAX_LIBRARY_PROJECT_BYTES,
  MAX_LIBRARY_THUMBNAIL_BYTES,
  assertProjectStorable,
  assertRecentAssetStorable,
  describeClosedProject,
  isLibraryProject,
  isProjectShapedRow,
  isRecentAsset,
  isStoredLibraryProject,
  projectMetadataBytes,
  readPartialProject,
  sanitizeLoadedProject,
  utf8ByteLength,
} from './libraryRecordGuards';
import type { ProjectNameReservation } from './projectNames';

import type {
  ClosedLibraryProject,
  LibraryDocumentRef,
  LibraryProject,
  LibraryProjectSyncMeta,
  RecentAsset,
  SnapshotFidelity,
} from './types';
import type { ProjectWriteStep } from './projectChangeUndo';
import {
  TILE_DELETE_LEASE_MS,
  TILE_EXPLICIT_DELETE_GRACE_MS,
  TILE_MAINTENANCE_ID_PREFIX,
  TILE_PROVISIONING_GRACE_MS,
  collectProjectTileIds,
  collectProjectsTileIds,
  createTileMaintenanceRecord,
  decodeTileMaintenanceRecord,
  isReservedLibraryProjectId,
  sameTileIdSet,
  tileMaintenanceId,
  withTileIntegrityLock,
  type TileMaintenanceReason,
  type TileMaintenanceRecord,
} from './tileIntegrity';
import type {
  CapacitySafeVersionOptionsV1,
  CapacitySafeVersionRefusalV1,
  CapacitySafeVersionResultV1,
  ProjectDocumentVersionNextV1,
  RestoreProjectDocumentVersionConflictV1,
  RestoreProjectDocumentVersionExpectationV1,
  VersionSaveEvictionOptionsV1,
} from './libraryVersionActions';

export type {
  CapacitySafeVersionOptionsV1,
  CapacitySafeVersionRefusalV1,
  CapacitySafeVersionResultV1,
  RestoreProjectDocumentVersionConflictV1,
  RestoreProjectDocumentVersionExpectationV1,
  VersionSaveEvictionOptionsV1,
} from './libraryVersionActions';

// The record guards and the caps they enforce live in `libraryRecordGuards.ts`;
// the ones other modules import are re-exported here, so this file stays the
// one public door onto the Library database.
export {
  LIBRARY_PROJECT_BYTES_MESSAGE,
  MAX_LIBRARY_PROJECT_BYTES,
  MAX_LIBRARY_PROJECT_DECISIONS,
  MAX_LIBRARY_PROJECT_NOTES_CHARS,
  MAX_LIBRARY_THUMBNAIL_BYTES,
  MAX_PRODUCT_HANDLE_CHARS,
  MAX_PRODUCT_IMAGE_POSITION,
  MAX_PRODUCT_SKU_CHARS,
  MAX_PRODUCT_TITLE_CHARS,
  MAX_PROJECT_BRIEF_LINES,
  MAX_PROJECT_BRIEF_LINE_CHARS,
  MAX_PROJECT_BRIEF_OBJECTIVE_CHARS,
  MAX_PROJECT_DECISION_NOTE_CHARS,
  assertProductFamilyOverride,
  isProductFamilyOverride,
  isValidProductMetadata,
  projectMetadataBytes,
} from './libraryRecordGuards';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Schema and Storage Limits            — Stores, versions, byte caps, and project vocabularies define the local Library boundary.
//   2. Connection and Mutation Queue        — IndexedDB opening, transactions, serialization, and byte counts share connection state.
//   3. Project Row Transactions             — Cross-tab row mutation and companion-row writes preserve project invariants.
//   4. Tile Integrity Primitives            — Reference claims, journals, maintenance, and replacement share tile ownership rules.
//   5. Project CRUD and Versioning          — Project writes, document membership, remote materialization, and versions stay transactional.
//   6. Project Loads, Deletion, and Maintenance — Eager reads/fences compose deferred local maintenance through private ports.
//   7. Recent Asset Persistence             — Recents keep their bounded non-JSON side-table lifecycle in this database.
//   8. Provider Key Access                  — The BYO-key side table's one door onto this module's connection plumbing.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Schema and Storage Limits ──────────────────────────────────────────────

const DB_NAME = 'gimpshop-library';
// Version 2 (IMP7) adds only optional fields to existing records — no new stores
// and no record rewrite — so the object stores are byte-identical to v1.
// Version 3 (FA1, ADR 0046) adds the empty `providerKeys` store and rewrites no
// record, so a v1/v2 `projects` or `recentAssets` row is already a valid v3 one.
// Version 4 (ADR 0078) adds the client-only creative example companion store.
// Version 5 (ADR 0083) adds the separate context companion store without backfill.
// Version 6 adds project-owned image method records, removed with their project.
// Version 7 adds device-local compute-only image sets without backfill.
// Version 8 adds bounded collection envelopes and spool stores without rewriting old rows.
// Version 9 adds the per-document thumbnail store. Old rows keep their inline
// thumbnails until their next write moves them (see documentThumbnailStore).
// Version 10 adds an index for checking an unchanged project without cloning its
// linked-file handles. Older rows remain readable without the index entry.
// Version 11 moves large sets of linked-file handles into their own store on the next project write.
// Version 12 adds the list of pictures each project uses (see projectPictureLists). It starts empty and fills as projects are read.
// An installed database cannot be reopened by an earlier-version editor.
const DB_VERSION = PROJECTS_AHEAD_DB_VERSION;
const PROJECTS_STORE = 'projects';
const PROJECT_ROW_STORES = [PROJECTS_STORE, DOCUMENT_THUMBNAILS_STORE, PROJECT_FILE_HANDLES_STORE, PROJECT_PICTURES_STORE];
const PROJECT_STORAGE_REVISION_INDEX = 'byStorageRevision';
const CREATIVE_EXAMPLES_STORE = 'creativeExamples';
const CREATIVE_CONTINUITY_STORE = 'creativeContinuity';
const IMAGE_METHODS_STORE = 'imageMethods';
const RECENT_ASSETS_STORE = 'recentAssets';
const PROVIDER_KEYS_STORE = 'providerKeys';
const KEY_PATH = 'id';

/** The most photos one project supports. Past this the project refuses more rather than slowing every write. */
export const MAX_LIBRARY_PROJECT_DOCUMENTS = 5_000;
/** The refusal a person sees when a project is full. */
export const LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE =
  `This project already holds ${countNoun(MAX_LIBRARY_PROJECT_DOCUMENTS, 'photo')}, the most one project supports. Start another project for the rest.`;
/** Name of the error an add rejects with when its project no longer exists. */
export const LIBRARY_PROJECT_MISSING_ERROR = 'LibraryProjectMissingError';
/** Thrown by add facades whose project was removed, so nothing reports a write that did not happen. */
export class LibraryProjectMissingError extends Error {
  override readonly name = LIBRARY_PROJECT_MISSING_ERROR;
  constructor() {
    super('This project no longer exists or is in Recently deleted, so the photos were not added.');
  }
}
/** Refuses a write or delete of a project row this build cannot read, so a newer version's project is never replaced. */
export class ProjectFromNewerVersionError extends Error {
  override readonly name = 'ProjectFromNewerVersionError';
  constructor(reason = `This project holds something this version of ${APP_SHORT_NAME} can’t read, and saving could lose it.`) {
    super(`Nothing was changed. ${reason} Reload the page to update ${APP_SHORT_NAME}, then try again.`);
  }
}
/** Residency cap for the recent-asset side-table. */
export const MAX_RECENT_ASSETS = 24;
/** Cap on unpinned auto-retained per-document versions; pinned versions are kept forever. */
export const MAX_DOCUMENT_VERSIONS = 20;
let libraryMutationQueue: Promise<void> = Promise.resolve();

// ── 2. Connection and Mutation Queue ──────────────────────────────────────────

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

/**
 * Deterministic recent-asset id derived from a file name + kind, so the same
 * file re-opened later collapses onto one side-table record (matching the
 * localStorage MRU dedupe on name + kind).
 */
export function recentAssetId(name: string, kind: RecentFileKind): string {
  return `${kind}:${name}`;
}

/**
 * The exact messages this database's envelope rejects with.
 *
 * The envelope already distinguishes the four open failures, but it distinguishes
 * them only in prose: `hydrateLibrary` caught the error unbound and recorded no
 * cause, so the Projects pane said "Check your browser storage, then try again"
 * and offered a Try Again button for every one of them — including the two where
 * retrying cannot help. Exported so a caller can classify by exact match against
 * these constants instead of re-typing the sentences.
 *
 * `unavailable`, `blocked` and `timeout` are always raised as `new Error(message)`
 * and so always match. `openFailed` and the two transaction messages are
 * FALLBACKS — the envelope prefers the request's or transaction's own
 * `DOMException` when it has one — so a classifier must treat a non-matching
 * error as unknown rather than assuming one of these.
 */
export const LIBRARY_DB_MESSAGES = Object.freeze({
  unavailable: 'IndexedDB is unavailable.',
  openFailed: 'Failed to open library database.',
  blocked: 'Library database upgrade blocked by another open connection.',
  timeout: 'Timed out opening library database.',
  transactionAborted: 'Library transaction aborted.',
  transactionFailed: 'Library transaction failed.',
});

/**
 * The opening clause every "this browser has no IndexedDB" rejection shares.
 *
 * The envelope's own `unavailable` message covers only failures raised while
 * OPENING the database. The strict loaders short-circuit before that with a
 * per-operation sentence of their own, so a reader that matched only the
 * envelope constant would classify the commonest case — private browsing, or
 * storage switched off — as an unknown failure and keep offering a retry that
 * calls the same absent API. Use {@link isLibraryStorageUnavailableError}
 * rather than re-deriving this prefix.
 */
export const LIBRARY_DB_UNAVAILABLE_PREFIX = 'IndexedDB is unavailable';

/** Builds one of the per-operation unavailability rejections. */
function libraryStorageUnavailable(clause: string): Error {
  return new Error(`${LIBRARY_DB_UNAVAILABLE_PREFIX}; ${clause}.`);
}

/**
 * True when `error` says this browser exposes no IndexedDB — whether it came
 * from the envelope's open path or from a strict loader's own guard. Permanent
 * for the session: nothing the user does in the page makes the API appear.
 */
export function isLibraryStorageUnavailableError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.message === LIBRARY_DB_MESSAGES.unavailable
    || error.message.startsWith(`${LIBRARY_DB_UNAVAILABLE_PREFIX};`);
}

const libraryDb = /* @__PURE__ */ namingNewerVersion(/* @__PURE__ */ createIndexedDbEnvelope({
  databaseName: DB_NAME,
  version: DB_VERSION,
  upgrade: (db, tx) => {
      const projects = db.objectStoreNames.contains(PROJECTS_STORE)
        ? tx!.objectStore(PROJECTS_STORE)
        : db.createObjectStore(PROJECTS_STORE, { keyPath: KEY_PATH });
      if (!projects.indexNames.contains(PROJECT_STORAGE_REVISION_INDEX)) {
        projects.createIndex(PROJECT_STORAGE_REVISION_INDEX, ['id', 'storageRevision']);
      }

      if (!db.objectStoreNames.contains(CREATIVE_EXAMPLES_STORE)) {
        const store = db.createObjectStore(CREATIVE_EXAMPLES_STORE, { keyPath: KEY_PATH });
        store.createIndex('projectId', 'projectId');
        store.createIndex('assignmentId', 'assignmentId');
      }
      if (!db.objectStoreNames.contains(CREATIVE_CONTINUITY_STORE)) {
        const store = db.createObjectStore(CREATIVE_CONTINUITY_STORE, { keyPath: KEY_PATH });
        store.createIndex('projectId', 'projectId');
        store.createIndex('assignmentId', 'assignmentId');
      }
      for (const name of [RECENT_ASSETS_STORE, PROVIDER_KEYS_STORE, SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: KEY_PATH });
      if (!db.objectStoreNames.contains(IMAGE_METHODS_STORE)) {
        const store = db.createObjectStore(IMAGE_METHODS_STORE, { keyPath: KEY_PATH });
        store.createIndex('projectId', 'projectId');
      }
      if (!db.objectStoreNames.contains(DOCUMENT_THUMBNAILS_STORE)) {
        const store = db.createObjectStore(DOCUMENT_THUMBNAILS_STORE, { keyPath: KEY_PATH });
        store.createIndex(DOCUMENT_THUMBNAILS_PROJECT_INDEX, 'projectId');
      }
      if (!db.objectStoreNames.contains(PROJECT_FILE_HANDLES_STORE)) {
        const store = db.createObjectStore(PROJECT_FILE_HANDLES_STORE, { keyPath: KEY_PATH });
        store.createIndex(PROJECT_FILE_HANDLES_REVISION_INDEX, ['id', 'revision']);
      }
      if (!db.objectStoreNames.contains(PROJECT_PICTURES_STORE)) createProjectPictureStore(db);
  },
  messages: LIBRARY_DB_MESSAGES,
}));

/**
 * Every read and write fails until this window reloads, so its callers must not answer with their plain "Try again".
 * Asked here and not in the shared envelope, which every worker with a store carries.
 */
function nameNewerVersion(error: unknown): never {
  throw error instanceof Error && error.name === 'VersionError'
    ? new ProjectFromNewerVersionError(`A newer version of ${APP_SHORT_NAME} has opened your projects in this browser.`) : error;
}
function namingNewerVersion(db: IndexedDbEnvelope): IndexedDbEnvelope {
  return { open: () => db.open().catch(nameNewerVersion), transact: (...request) => db.transact(...request).catch(nameNewerVersion) };
}

function openDb(): Promise<IDBDatabase> { return libraryDb.open(); }

async function runStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return libraryDb.transact(storeName, mode, (tx) =>
    idbRequestResult(work(tx.objectStore(storeName)), 'Library store operation failed.'));
}

function enqueueLibraryMutation<T>(work: () => Promise<T>): Promise<T> {
  const pending = libraryMutationQueue.then(work, work);
  libraryMutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

// ── 3. Project Row Transactions ───────────────────────────────────────────────

// --- Projects ----------------------------------------------------------------

export type ProjectDocumentRemovalGuard = (project: LibraryProject) => void;

/**
 * Result of an atomic project mutation. `project` is always the durable row
 * observed (no-op) or committed (changed) by the transaction; a missing row has
 * no postimage to return.
 */
export type ProjectMutationResult =
  | { status: 'changed'; project: LibraryProject }
  | { status: 'no-op'; project: LibraryProject }
  | { status: 'missing' };

/**
 * Result of removing a batch of document refs in a single metadata transaction.
 * `removedIds` lists the exact document ids removed by this transaction so
 * callers can map per-photo outcomes without re-scanning storage.
 */
export type ProjectBatchRemovalResult =
  | { status: 'changed'; project: LibraryProject; removedIds: readonly string[] }
  | { status: 'no-op'; project: LibraryProject; removedIds: readonly string[] }
  | { status: 'missing'; removedIds: readonly string[] };

export interface ProjectSyncConsentV1 {
  readonly id: readonly ['project-sync-consent-v1', string];
  readonly version: 'project-sync-consent-v1';
  readonly projectIncarnation: string;
  readonly boundUserId: string;
  readonly consentEpoch: string;
  readonly enabled: boolean;
}

export interface ProjectSyncFenceV1 {
  readonly projectId: string;
  readonly projectIncarnation: string;
  readonly boundUserId: string;
  readonly consentEpoch: string;
  readonly projectUpdatedAt: number;
  readonly expectedSync: LibraryProjectSyncMeta | undefined;
}

/**
 * Durable caller-owned identity for one v2 RPC operation. This record carries
 * no upload authority by itself: write reservations are admitted only while the
 * complete consent fence is current, and every remote call rechecks that fence.
 */
export interface ProjectSyncOperationV2 {
  readonly id: readonly ['project-sync-operation-v2', string];
  readonly version: 'project-sync-operation-v2';
  readonly projectIncarnation: string | null;
  readonly boundUserId: string;
  readonly consentEpoch: string | null;
  readonly operationId: string;
  readonly kind: 'write' | 'delete';
  readonly requestFingerprint: string;
}

export interface ProjectSyncWriteRequestSnapshotV2 {
  readonly version: 'project-backup-write-v2';
  readonly projectId: string;
  readonly expected: { readonly generation: string; readonly rev: number; readonly exists: boolean } | null;
  readonly explicitCreate: boolean;
  readonly manifest: readonly {
    readonly documentId: string;
    readonly sha256: string;
    readonly byteLength: number;
  }[];
}

export interface ProjectSyncWriteReplayV2 {
  readonly id: readonly ['project-sync-write-replay-v2', string];
  readonly version: 'project-sync-write-replay-v2';
  readonly boundUserId: string;
  readonly operationId: string;
  readonly projectUpdatedAt: number;
  readonly request: ProjectSyncWriteRequestSnapshotV2;
}

/** Exact disabled-consent binding created by an explicit disable-and-delete action. */
export interface ProjectSyncDeleteFenceV2 {
  readonly mode: 'disabled-delete';
  readonly projectId: string;
  readonly projectIncarnation: string;
  readonly boundUserId: string;
  readonly consentEpoch: string;
  readonly projectUpdatedAt: number;
  readonly expectedSync: LibraryProjectSyncMeta | undefined;
}

export type ProjectSyncOperationReservationV2 =
  | { readonly status: 'ready'; readonly operation: ProjectSyncOperationV2; readonly reused: boolean }
  | { readonly status: 'occupied'; readonly operation: ProjectSyncOperationV2 }
  | { readonly status: 'conflict'; readonly reason:
      'disabled' | 'account-mismatch' | 'incarnation-mismatch' | 'project-changed' | 'sync-changed' | 'malformed-consent' }
  | { readonly status: 'missing' };

export type ProjectSyncAuthorityStateV1 =
  | { readonly status: 'enabled'; readonly project: LibraryProject; readonly fence: ProjectSyncFenceV1 }
  | { readonly status: 'local-only'; readonly project: LibraryProject; readonly reason:
      'missing-consent' | 'disabled' | 'account-mismatch' | 'incarnation-mismatch' | 'malformed-consent' }
  | { readonly status: 'missing' };

export type ProjectSyncMutationResultV1 =
  | { readonly status: 'changed' | 'no-op'; readonly project: LibraryProject; readonly authority: ProjectSyncConsentV1 | null }
  | { readonly status: 'conflict'; readonly project: LibraryProject; readonly reason:
      'disabled' | 'account-mismatch' | 'incarnation-mismatch' | 'project-changed' | 'sync-changed' | 'malformed-consent' }
  | { readonly status: 'missing' };

interface ProjectRows {
  values: readonly unknown[];
  creativeExamples?: readonly unknown[];
  creativeContinuity?: readonly unknown[];
  projects: LibraryProject[];
  unreadableLinkedProjects?: ReadonlyMap<string, LibraryProject>;
  unreadableLinkedTileIds?: ReadonlySet<string>;
  /** Ids of project rows this build cannot read (a newer version's format); see `classifyProjectRows`. */
  foreignProjectIds?: ReadonlySet<string>;
  maintenance: Map<string, TileMaintenanceRecord>;
  corruptMaintenanceCount: number;
  /** Every project's id, given when only part of the store was read (`ProjectPart`). */
  projectIds?: readonly string[];
}

/**
 * What a write needs of the store when it concerns one project, or only some pictures. The work then sees that project,
 * the companion rows, and the reservations of the pictures in question; one of them that another project uses is in
 * `unreadableLinkedTileIds`, so the work's own reference checks hold. It must not conclude anything about other pictures.
 */
interface ProjectPart {
  readonly projectId?: string;
  /** Default: every picture of the project. */
  readonly pictures?: (project: LibraryProject | undefined) => ReadonlySet<string>;
}

function readProjectFileHandles(tx: IDBTransaction, row: LibraryProject, corrupt?: (row: LibraryProject) => LibraryProject | null) {
  return restoreProjectFileHandles(tx, row).catch((error: unknown) => {
    if (!(error instanceof ProjectFileHandlesCorruptError) || !corrupt) throw error;
    return corrupt(row);
  });
}

async function hydrateProjectRows(tx: IDBTransaction, rows: readonly LibraryProject[],
  corrupt?: (row: LibraryProject) => LibraryProject | null): Promise<LibraryProject[]> {
  const projects = await Promise.all(rows.map(row => readProjectFileHandles(tx, row, corrupt)));
  return referenceProjectThumbnails(tx, projects.filter(row => row !== null)).map(sanitizeLoadedProject);
}

async function loadedProjectRow(tx: IDBTransaction, row: LibraryProject): Promise<LibraryProject> {
  return (await hydrateProjectRows(tx, [row]))[0]!;
}

/** Adds every string `tileDocumentId` anywhere in `value`, whatever shape a newer format gives it. */
function addForeignRowTileIds(value: unknown, ids: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) addForeignRowTileIds(item, ids);
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, field] of Object.entries(value)) {
    if (key === 'tileDocumentId' && typeof field === 'string') ids.add(field);
    else if (typeof field === 'object' && field !== null) addForeignRowTileIds(field, ids);
  }
}

/**
 * Sorts the store's rows. A project-shaped row (`isProjectShapedRow`) this build cannot
 * read, usually one a newer version wrote with a field or enum value this build does not know, is
 * not in `projects`, but its tile ids go into `unreadableLinkedTileIds` and its id into
 * `foreignProjectIds`: dropping it silently would let maintenance treat its photos as unreferenced
 * and delete them, and let a write here replace it.
 */
function classifyProjectRows(values: readonly unknown[]): ProjectRows {
  const projects: LibraryProject[] = [];
  const maintenance = new Map<string, TileMaintenanceRecord>();
  const foreignTileIds = new Set<string>();
  const foreignProjectIds = new Set<string>();
  let corruptMaintenanceCount = 0;
  for (const value of values) {
    if (isStoredLibraryProject(value)) {
      projects.push(sanitizeLoadedProject(value));
      continue;
    }
    const record = decodeTileMaintenanceRecord(value);
    if (record) {
      maintenance.set(record.tileDocumentId, record);
      continue;
    }
    const id = value && typeof value === 'object' ? (value as { id?: unknown }).id : undefined;
    if (typeof id !== 'string') continue;
    if (isReservedLibraryProjectId(id)) {
      corruptMaintenanceCount += 1;
      continue;
    }
    // Incarnation, cleanup and other companion rows share this store; only a row shaped like a project counts.
    if (!isProjectShapedRow(value)) continue;
    foreignProjectIds.add(id);
    addForeignRowTileIds(value, foreignTileIds);
  }
  return { projects, maintenance, corruptMaintenanceCount, values, unreadableLinkedTileIds: foreignTileIds, foreignProjectIds };
}

/** The pictures a stored row uses, whichever version wrote it. */
function storedRowPictures(row: unknown): Set<string> {
  if (isStoredLibraryProject(row)) return collectProjectTileIds(row);
  const ids = new Set<string>();
  if (isProjectShapedRow(row)) addForeignRowTileIds(row, ids);
  return ids;
}

async function readProjectPart(tx: IDBTransaction, { projectId, pictures }: ProjectPart, newPictures = false) {
  const store = tx.objectStore(PROJECTS_STORE);
  const [row, companions]: [unknown, unknown[]] = projectId === undefined ? [undefined, []] : await Promise.all([
    idbRequestResult<unknown>(store.get(projectId), 'Failed to read the Library project.'),
    // Companion rows have array keys, which sort after every project.
    idbRequestResult<unknown[]>(store.getAll(IDBKeyRange.lowerBound([])), 'Failed to read Library companion rows.'),
  ]);
  const asked = pictures ? pictures(isStoredLibraryProject(row) ? row : undefined) : storedRowPictures(row);
  const { reservations, ...found } = await readPicturesInQuestion(tx, store, asked, projectId, storedRowPictures, newPictures);
  return { ...found, values: [...(row === undefined ? [] : [row]), ...companions, ...reservations] };
}

/** A project an existing-row write needs, or `undefined` when it is gone. Throws for one this build cannot fully read. */
function projectRowForWrite(rows: Pick<ProjectRows, 'projects' | 'foreignProjectIds'>, id: string): LibraryProject | undefined {
  if (rows.foreignProjectIds?.has(id)) throw new ProjectFromNewerVersionError();
  return rows.projects.find(candidate => candidate.id === id);
}

/** `false` for a row that is gone; throws for one that is present but not fully readable, so it is never taken for deleted. */
function isWritableProjectRow(row: unknown): row is LibraryProject {
  if (isStoredLibraryProject(row)) return true;
  if (isProjectShapedRow(row)) throw new ProjectFromNewerVersionError();
  return false;
}

function requireIdb(operation: string): void {
  if (!idbAvailable()) throw libraryStorageUnavailable(`cannot ${operation}`);
}

function deleteProjectCompanionRows(
  store: IDBObjectStore,
  projectId: string,
  projectIdFromKey: (key: IDBValidKey) => string | null,
  failureMessage: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = store.openKeyCursor();
    request.onsuccess = () => {
      try {
        const cursor = request.result;
        if (!cursor) {
          resolve();
          return;
        }
        if (projectIdFromKey(cursor.primaryKey) === projectId) store.delete(cursor.primaryKey);
        cursor.continue();
      } catch (error) {
        reject(error);
      }
    };
    request.onerror = () => reject(request.error ?? new Error(failureMessage));
  });
}

export type ProjectStorageIdentity = { readonly revision: string; readonly fileHandlesRevision?: string };
const projectWriteRevisions = new WeakMap<IDBRequest<IDBValidKey>, ProjectStorageIdentity>();
const committedProjectRevisions = new WeakMap<LibraryProject, ProjectStorageIdentity>();

/** Project rows write and remove their companion records atomically. Other records pass straight through. */
function projectRowStore(tx: IDBTransaction, store: IDBObjectStore, projects: readonly LibraryProject[], blocked: ReadonlyMap<string, LibraryProject>,
  foreign: ReadonlySet<string> = new Set()): IDBObjectStore {
  const write = (method: 'put' | 'add') => (value: unknown, key?: IDBValidKey): IDBRequest<IDBValidKey> => {
    if (isRecord(value) && typeof value.id === 'string' && foreign.has(value.id)) throw new ProjectFromNewerVersionError();
    if (isRecord(value) && typeof value.id === 'string' && blocked.has(value.id)) throw new ProjectFileHandlesCorruptError();
    if (!isLibraryProject(value)) {
      if (isStoredLibraryProject(value)) throw new ProjectFileHandlesCorruptError();
      return key === undefined ? store[method](value) : store[method](value, key);
    }
    const row = splitProjectRow(tx, value);
    const request = store[method](row);
    projectWriteRevisions.set(request, { revision: row.storageRevision, fileHandlesRevision: row.fileHandlesRevision });
    notifyProjectWrite(tx, value, projects.find(project => project.id === value.id));
    return request;
  };
  const remove = (key: IDBValidKey | IDBKeyRange): IDBRequest<undefined> => {
    if (typeof key === 'string' && foreign.has(key)) throw new ProjectFromNewerVersionError();
    if (typeof key === 'string' && !isReservedLibraryProjectId(key)) {
      deleteProjectThumbnails(tx, key);
      deleteProjectFileHandles(tx, key);
      deleteProjectPictureList(tx, key);
      publishLibraryChangeOnCommit(tx, { kind: 'project-changed', projectId: key });
    }
    return store.delete(key);
  };
  return new Proxy(store, {
    get(target, property) {
      if (property === 'put') return write('put');
      if (property === 'add') return write('add');
      if (property === 'delete') return remove;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** Reservations of these pictures alone, and whether a project uses them. No project row is read. */
function transactTileProvisioning<T>(tileDocumentIds: readonly string[],
  work: (rows: Pick<ProjectRows, 'values' | 'maintenance'> & { readonly referenced: ReadonlySet<string> }, store: IDBObjectStore) => T): Promise<T> {
  requireIdb('maintain Library snapshot reservations');
  return libraryDb.transact([PROJECTS_STORE, PROJECT_PICTURES_STORE], 'readwrite', async tx => {
    const { values, usedElsewhere } = await readProjectPart(tx, { pictures: () => new Set(tileDocumentIds) }, true);
    return work({ values, maintenance: classifyProjectRows(values).maintenance, referenced: usedElsewhere }, tx.objectStore(PROJECTS_STORE));
  });
}

function notifyProjectWrite(tx: IDBTransaction, project: LibraryProject, previous?: LibraryProject): void {
  const sources = previous && new Map(previous.documents.map(ref => [ref.id, ref.source]));
  const moved = sources && project.documents.find(ref => sources.has(ref.id) && sources.get(ref.id) !== ref.source);
  publishLibraryChangeOnCommit(tx, moved
    ? { kind: 'photo-head-changed', projectId: project.id, photoId: moved.id }
    : { kind: 'project-changed', projectId: project.id }, project, previous);
}

/**
 * The row to store for `project`, with its thumbnails split off in `tx`.
 * Throwing here aborts the transaction, thumbnail writes included. The photo
 * limit refuses growth only; the byte cap measures the row as written, since a
 * thumbnail that cannot be reproduced stays inline.
 */
function splitProjectRow(tx: IDBTransaction, project: LibraryProject): LibraryProject & { storageRevision: string; fileHandlesRevision?: string } {
  if (project.documents.length > MAX_LIBRARY_PROJECT_DOCUMENTS && project.documents.length > documentCountRead(tx, project.id)) {
    throw new Error(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
  }
  const row = stripProjectThumbnails(tx, project);
  if (projectMetadataBytes(row) > MAX_LIBRARY_PROJECT_BYTES) throw new Error(LIBRARY_PROJECT_BYTES_MESSAGE);
  listProjectPictures(tx, project.id, collectProjectTileIds(project));
  return { ...splitProjectFileHandles(tx, row), storageRevision: crypto.randomUUID() };
}

/** Writes one project row through the thumbnail split. */
function putProjectRow(tx: IDBTransaction, store: IDBObjectStore, project: LibraryProject, notifyPeers = true): void {
  store.put(splitProjectRow(tx, project));
  if (notifyPeers) notifyProjectWrite(tx, project);
}

/**
 * Every row of the projects store as a mutation sees it. A project whose linked
 * files cannot be read is left out of `projects`, and its tile references stay
 * claimed so no other project's write can release them.
 */
async function scannedProjectRows(tx: IDBTransaction, values: readonly unknown[], deleteCreativeProjectId?: string,
): Promise<{ rows: ProjectRows; unreadable: Map<string, LibraryProject> }> {
  const rows = classifyProjectRows(values);
  const unreadable = new Map<string, LibraryProject>();
  const unreadableTileIds = new Set(rows.unreadableLinkedTileIds);
  rows.projects = await hydrateProjectRows(tx, rows.projects, row => {
    const withoutLinks = projectWithoutReadableLinks(row);
    unreadable.set(row.id, withoutLinks);
    // Permanent deletion needs the damaged project's tile references for cleanup.
    if (row.id === deleteCreativeProjectId) return withoutLinks;
    for (const id of collectProjectTileIds(withoutLinks)) unreadableTileIds.add(id);
    return null;
  });
  rows.unreadableLinkedProjects = unreadable;
  rows.unreadableLinkedTileIds = unreadableTileIds;
  return { rows, unreadable };
}

/** Runs one authoritative read/write transaction against the projects store: over every row, or over one project's part of it. */
async function transactProjectRows<T>(
  work: (rows: ProjectRows, store: IDBObjectStore, tx: IDBTransaction) => T,
  deleteCreativeProjectId?: string,
  readContext = false,
  writeMethodSettlement = false,
  part?: ProjectPart,
): Promise<T> {
  requireIdb('maintain Library projects');
  const stores = deleteCreativeProjectId === undefined && !readContext
    ? [...PROJECT_ROW_STORES, ...(writeMethodSettlement ? [IMAGE_METHODS_STORE] : [])]
    : [...PROJECT_ROW_STORES, CREATIVE_EXAMPLES_STORE, CREATIVE_CONTINUITY_STORE, IMAGE_METHODS_STORE, SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES];
  return libraryDb.transact(stores, 'readwrite', async (tx) => {
    const store = tx.objectStore(PROJECTS_STORE);
    const projectRows = part ? readProjectPart(tx, part)
      : idbRequestResult<unknown[]>(store.getAll(), 'Failed to scan Library project rows.').then(values => ({ values, usedElsewhere: undefined, projectIds: undefined }));
    const companions = readContext || deleteCreativeProjectId !== undefined
      ? tx.objectStore(CREATIVE_EXAMPLES_STORE) : undefined;
    const continuity = readContext || deleteCreativeProjectId !== undefined
      ? tx.objectStore(CREATIVE_CONTINUITY_STORE) : undefined;
    const creativeRows = readContext && companions
      ? idbRequestResult(companions.getAll(), 'Failed to scan creative example rows.')
      : Promise.resolve<unknown[] | undefined>(undefined);
    const continuityRows = readContext && continuity
      ? idbRequestResult(continuity.getAll(), 'Failed to scan creative continuity rows.')
      : Promise.resolve<unknown[] | undefined>(undefined);
    const lifecycleRow = deleteCreativeProjectId !== undefined && companions
      ? idbRequestResult(companions.get('lifecycle'), 'Failed to read the creative example lifecycle.')
      : Promise.resolve<unknown>(undefined);
    const creativeCleanup = deleteCreativeProjectId !== undefined && companions
      ? deleteProjectCompanionRows(
        companions,
        deleteCreativeProjectId,
        creativeCompanionProjectIdV1,
        'Failed to scan creative example keys for project deletion.',
      )
      : Promise.resolve();
    const continuityCleanup = deleteCreativeProjectId !== undefined && continuity
      ? deleteProjectCompanionRows(
        continuity,
        deleteCreativeProjectId,
        creativeContinuityProjectIdV1,
        'Failed to scan creative continuity keys for project deletion.',
      )
      : Promise.resolve();
    const methodCleanup = deleteCreativeProjectId !== undefined
      ? deleteProjectCompanionRows(tx.objectStore(IMAGE_METHODS_STORE), deleteCreativeProjectId,
        key => imageMethodProjectId(key) ?? methodSettlementProjectId(key), 'Failed to scan image method keys for project deletion.')
      : Promise.resolve();
    const imageCleanup = deleteCreativeProjectId !== undefined
      ? Promise.all([idbRequestResult(tx.objectStore(SHARED_IMAGE_QUOTA_STORE).getAll(), 'Failed to read shared image capacity for deletion.'), collectionRows(collectionStores(tx))])
        .then(([values, collections]) => {
          const remaining = deleteProjectImageCollectionRows(collections, collectionStores(tx), deleteCreativeProjectId, false);
          deleteProjectImageSetRows(values as unknown[], tx.objectStore(SHARED_IMAGE_QUOTA_STORE), deleteCreativeProjectId, remaining);
        })
      : Promise.resolve();
    const [{ values, usedElsewhere, projectIds }, creativeValues, continuityValues, priorLifecycle] = await Promise.all([
      projectRows,
      creativeRows,
      continuityRows,
      lifecycleRow,
      creativeCleanup,
      continuityCleanup,
      methodCleanup,
      imageCleanup,
    ]);
    const { rows, unreadable } = await scannedProjectRows(tx, values, deleteCreativeProjectId);
    if (usedElsewhere) {
      rows.projectIds = projectIds;
      rows.unreadableLinkedTileIds = new Set([...rows.unreadableLinkedTileIds ?? [], ...usedElsewhere]);
    }
    if (readContext) {
      rows.creativeExamples = creativeValues;
      rows.creativeContinuity = continuityValues;
    }
    const result = work(rows, projectRowStore(tx, store, rows.projects, unreadable, rows.foreignProjectIds), tx);
    if (deleteCreativeProjectId !== undefined && companions && continuity) {
      companions.put({ id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID(),
        ...(isRecord(priorLifecycle) && priorLifecycle.memoryClosed === true ? { memoryClosed: true } : {}) });
    }
    return result;
  });
}

/**
 * ADR 0078's narrow storage port. Project existence, companion metadata,
 * encoded images and quota accounting share one transaction. Work must stay
 * synchronous; decoding/digests happen before this port, never inside it.
 */
export async function runCreativeExampleTransactionV1<T>(
  mode: IDBTransactionMode,
  work: (projects: readonly LibraryProject[], records: readonly unknown[], store: IDBObjectStore,
    continuityRecords: readonly unknown[], continuityStore: IDBObjectStore, methodRecords: readonly unknown[], methodStore: IDBObjectStore,
    quotaRecords: readonly unknown[], quotaStore: IDBObjectStore, collections?: Readonly<{ rows: ImageCollectionRows; stores: ImageCollectionStores }>) => T,
  readImageStorage = false,
): Promise<T> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is unavailable; cannot access creative examples.');
  return libraryDb.transact(
    [PROJECTS_STORE, PROJECT_FILE_HANDLES_STORE, CREATIVE_EXAMPLES_STORE, CREATIVE_CONTINUITY_STORE, IMAGE_METHODS_STORE, SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES],
    mode,
    async (tx) => {
      const store = tx.objectStore(CREATIVE_EXAMPLES_STORE);
      const projects = idbRequestResult(
        tx.objectStore(PROJECTS_STORE).getAll(),
        'Failed to scan Library projects for creative examples.',
      );
      const examples = idbRequestResult(store.getAll(), 'Failed to scan creative example rows.');
      const continuityStore = tx.objectStore(CREATIVE_CONTINUITY_STORE);
      const continuity = idbRequestResult(continuityStore.getAll(), 'Failed to scan creative continuity rows.');
      const methodStore = tx.objectStore(IMAGE_METHODS_STORE);
      const methods = idbRequestResult(methodStore.getAll(), 'Failed to scan project image methods.');
      const quotaStore = tx.objectStore(SHARED_IMAGE_QUOTA_STORE);
      const quotaRows = readImageStorage
        ? idbRequestResult(quotaStore.getAll(), 'Failed to scan shared image capacity.') : Promise.resolve<unknown[]>([]);
      const collectionStoreSet = collectionStores(tx);
      const [projectValues, exampleValues, continuityValues, methodValues, quotaValues, collectionValues] = await Promise.all([
        projects,
        examples,
        continuity,
        methods,
        quotaRows,
        collectionRows(collectionStoreSet, readImageStorage),
      ]);
      const projectRows = await Promise.all((projectValues as unknown[]).filter(isStoredLibraryProject)
        .map(row => readProjectFileHandles(tx, row, () => null)));
      return work(
        projectRows.filter(row => row !== null).map(sanitizeLoadedProject),
        exampleValues as unknown[],
        store,
        continuityValues as unknown[],
        continuityStore,
        methodValues as unknown[],
        methodStore,
        quotaValues as unknown[],
        quotaStore,
        { rows: collectionValues, stores: collectionStoreSet },
      );
    },
  );
}

export type ImageMethodRowFamily = 'recipe' | 'role' | 'deleted';

function imageMethodKeyOwner(key: IDBValidKey): { projectId: string; family: ImageMethodRowFamily } | null {
  if (typeof key !== 'string') return null;
  try {
    const parts: unknown = JSON.parse(key);
    if (!Array.isArray(parts) || typeof parts[1] !== 'string') return null;
    if ((parts.length === 4 && parts[0] === 'image-method') || (parts.length === 2 && parts[0] === 'image-method-fence')) {
      return { projectId: parts[1], family: 'recipe' };
    }
    if (parts.length === 4 && (parts[0] === 'image-role-method' || parts[0] === 'image-role-queue')) {
      return { projectId: parts[1], family: 'role' };
    }
    // Looks in Recently deleted (`lookTrash.ts`). Owned here so Forget and permanent project deletion take them too;
    // their own family, so no reader of saved looks ever sees one.
    if (parts.length === 4 && parts[0] === 'image-method-deleted') return { projectId: parts[1], family: 'deleted' };
    return null;
  } catch { return null; }
}

/** Method rows use a project-bound primary key so deletion does not trust mutable row fields. */
export function imageMethodProjectId(key: IDBValidKey): string | null {
  return imageMethodKeyOwner(key)?.projectId ?? null;
}

/**
 * Removes looks in Recently deleted whose project is gone for good. A build from before that row family (an old tab, or a
 * downgrade) leaves them behind when it permanently deletes a project, and nothing else would ever show or remove them.
 * Any stored row under the project's key keeps them, so a project in Recently deleted, or one this build cannot read, does.
 */
export async function removeDeletedLooksWithoutProject(): Promise<number> {
  requireIdb('clean up deleted looks');
  const prefix = '["image-method-deleted",';
  const readKeys = (store: IDBObjectStore) => idbRequestResult(store.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff')), 'Failed to read deleted look keys.');
  // Almost every start ends here, without a write transaction.
  if (!(await libraryDb.transact(IMAGE_METHODS_STORE, 'readonly', tx => readKeys(tx.objectStore(IMAGE_METHODS_STORE)))).length) return 0;
  return libraryDb.transact([PROJECTS_STORE, IMAGE_METHODS_STORE], 'readwrite', async tx => {
    const store = tx.objectStore(IMAGE_METHODS_STORE);
    const [keys, projectKeys] = await Promise.all([readKeys(store),
      idbRequestResult(tx.objectStore(PROJECTS_STORE).getAllKeys(), 'Failed to read Library project keys.')]);
    const stored = new Set(projectKeys);
    const orphans = keys.filter(key => {
      const projectId = imageMethodProjectId(key);
      return projectId !== null && !stored.has(projectId);
    });
    for (const key of orphans) store.delete(key);
    return orphans.length;
  });
}

const METHOD_SETTLEMENT_KEY = 'project-method-journal-v1';

function methodSettlementProjectId(key: IDBValidKey): string | null {
  return Array.isArray(key) && key.length === 5 && key[0] === METHOD_SETTLEMENT_KEY && typeof key[1] === 'string' ? key[1] : null;
}

/** Terminal journal rows share the photo transaction without changing the saved-look records. */
export async function readProjectMethodLibrarySettlements(projectId: string, createdAt: number, jobId: string,
  ordinals: readonly number[]): Promise<unknown[]> {
  const prefix = [METHOD_SETTLEMENT_KEY, projectId, createdAt, jobId];
  return libraryDb.transact(IMAGE_METHODS_STORE, 'readonly', tx => {
    const store = tx.objectStore(IMAGE_METHODS_STORE);
    return Promise.all(ordinals.map(ordinal => idbRequestResult(store.get([...prefix, ordinal]), 'Failed to read project method journal.')));
  });
}

function imageMethodProjectRange(projectId: string): IDBKeyRange {
  const prefix = `["image-method",${JSON.stringify(projectId)},`;
  return IDBKeyRange.bound(prefix, prefix + '\uffff');
}

export interface ProjectLookLabel {
  readonly methodId: string;
  readonly name: string;
  readonly stale: boolean;
  readonly contentDigest?: string;
  /** Earlier versions of a look that itself runs, made with code this editor no longer has: Keep refuses their drafts. */
  readonly outdatedDigests?: readonly string[];
}

/** The Hub needs labels only. Confirmation still reads and verifies the saved look and its sample proof. */
export async function readProjectLookLabels(projectIds: readonly string[]): Promise<ReadonlyMap<string, readonly ProjectLookLabel[]>> {
  if (!projectIds.length) return new Map();
  requireIdb('read saved look names');
  const { installedLocalMethodCatalog, localMethodCapabilitiesMatch } = await import('@/lib/automation/generalImage/methodLocalCompatibility');
  const catalog = await installedLocalMethodCatalog();
  return libraryDb.transact(IMAGE_METHODS_STORE, 'readonly', async tx => {
    const store = tx.objectStore(IMAGE_METHODS_STORE);
    const labels = new Map<string, readonly ProjectLookLabel[]>();
    // The start asks for every project, and few hold a look: only those are read.
    const keys = projectIds.length > 1 ? await idbRequestResult(store.getAllKeys(IDBKeyRange.bound('["image-method",', '["image-method",\uffff')), 'Failed to read saved look names.') : null;
    const holding = keys && new Set(keys.map(key => imageMethodKeyOwner(key)?.projectId));
    await Promise.all(projectIds.filter(projectId => !holding || holding.has(projectId)).map(async projectId => {
      const rows: unknown[] = await idbRequestResult(store.getAll(imageMethodProjectRange(projectId)), 'Failed to read saved look names.');
      const latest = new Map<string, ProjectLookLabel & { version: number }>();
      const outdated = new Map<string, string[]>();
      for (const row of rows) {
        if (!isRecord(row) || row.projectId !== projectId || !isRecord(row.version) || !isRecord(row.evidence)) continue;
        const { methodId, version, definition, contentDigest } = row.version;
        if (typeof methodId !== 'string' || typeof version !== 'number' || !Number.isSafeInteger(version)
          || typeof contentDigest !== 'string' || row.id !== JSON.stringify(['image-method', projectId, methodId, contentDigest])
          || !isRecord(definition) || definition.schema !== 'general-image-method-v6'
          || typeof definition.name !== 'string' || !isRecord(row.evidence.sampleProof)
          || row.evidence.sampleProof.methodContentDigest !== contentDigest) continue;
        const stale = !localMethodCapabilitiesMatch(definition.artifact, catalog);
        if (stale) outdated.set(methodId, [...outdated.get(methodId) ?? [], contentDigest]);
        if ((latest.get(methodId)?.version ?? 0) < version) latest.set(methodId, { methodId, name: definition.name, version, contentDigest, stale });
      }
      if (latest.size) labels.set(projectId, [...latest.values()].map(({ methodId, name, stale, contentDigest }) => ({ methodId, name, stale, contentDigest,
        ...(!stale && outdated.has(methodId) ? { outdatedDigests: outdated.get(methodId)! } : {}) })));
    }));
    return labels;
  });
}

/** What `imageCollectionAccess.ts`, `currentProjectReader.ts` and `imageMethodRows.ts` need of this database. Kept there so an install does not carry them. */
export const onDemandLibrary = {
  db: libraryDb, requireIdb, writesSettled: () => libraryMutationQueue, readableProject, loadedProjectRow, imageMethodKeyOwner,
  incarnationKey: (id: string) => projectIncarnationKey(id),
  committedProjectRevisions, isStorageRevision: (value: string) => UUID_V1.test(value),
  stores: { imageMethods: IMAGE_METHODS_STORE, projectRevisionIndex: PROJECT_STORAGE_REVISION_INDEX, projectRows: PROJECT_ROW_STORES, projects: PROJECTS_STORE },
};

/** Primary keys remain the ownership authority even if a secondary index is corrupt. */
export function creativeCompanionProjectIdV1(key: IDBValidKey): string | null {
  if (typeof key !== 'string') return null;
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) && ((parts.length === 3 && (parts[0] === 'example' || parts[0] === 'event'))
      || (parts.length === 4 && parts[0] === 'settlement-revoked')
      || (parts.length === 2 && parts[0] === 'memory-closed'))
      && parts.every((part) => typeof part === 'string' && part.length > 0)
      && JSON.stringify(parts) === key ? parts[1] as string : null;
  } catch { return null; }
}

/** Canonical ownership survives corrupt payloads/index fields during cleanup. */
export function creativeContinuityProjectIdV1(key: IDBValidKey): string | null {
  if (typeof key !== 'string') return null;
  try {
    const parts: unknown = JSON.parse(key);
    return Array.isArray(parts) && ((parts.length === 3 && (parts[0] === 'context' || parts[0] === 'context-revoked'))
      || (parts.length === 2 && parts[0] === 'context-closed'))
      && parts.every((part) => typeof part === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(part))
      && JSON.stringify(parts) === key ? parts[1] as string : null;
  } catch { return null; }
}

/** Metadata only: binary values, non-JSON objects, cycles and excessive nesting
 * are never counted as an empty JSON object. Payload admission stays on-demand. */
export function creativeContinuityJsonBytes(value: unknown, ancestors = new Set<object>()): number {
  if (value === null || typeof value === 'string' || typeof value === 'boolean'
    || typeof value === 'number' && Number.isFinite(value)) return new TextEncoder().encode(JSON.stringify(value)).length;
  if (typeof value !== 'object' || ancestors.has(value) || ancestors.size >= 32) return Infinity;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) return Infinity;
  ancestors.add(value);
  let bytes = 2;
  const entries = Object.entries(value);
  if (Array.isArray(value) && entries.length !== value.length) { ancestors.delete(value); return Infinity; }
  for (let index = 0; index < entries.length; index += 1) {
    const [key, child] = entries[index]!;
    if (Array.isArray(value) && key !== String(index)) { ancestors.delete(value); return Infinity; }
    bytes += (index ? 1 : 0) + (Array.isArray(value) ? 0 : new TextEncoder().encode(JSON.stringify(key)).length + 1)
      + creativeContinuityJsonBytes(child, ancestors);
  }
  ancestors.delete(value);
  return bytes;
}

/** The on-demand creative adapter shares this database's versioned opener. */
export function openCreativeExampleDatabaseV1(): Promise<IDBDatabase> { return openDb(); }

type CreativeCompanionActions = ReturnType<typeof import('./creativeCompanionActions').createCreativeCompanionActions>;
let creativeCompanionActionsPromise: Promise<CreativeCompanionActions> | undefined;

/** Fixed, cached first-use import; a failed import/factory clears for retry. */
function loadCreativeCompanionActions(): Promise<CreativeCompanionActions> {
  if (creativeCompanionActionsPromise) return creativeCompanionActionsPromise;
  const loading = import('./creativeCompanionActions').then(({ createCreativeCompanionActions }) => createCreativeCompanionActions({
    transact: runCreativeExampleTransactionV1,
    continuityProjectId: creativeContinuityProjectIdV1,
    jsonBytes: creativeContinuityJsonBytes,
    isPhotoJournalKey: key => methodSettlementProjectId(key) !== null,
  }));
  creativeCompanionActionsPromise = loading.catch((error) => {
    creativeCompanionActionsPromise = undefined;
    throw error;
  });
  return creativeCompanionActionsPromise;
}

/** Retain explicit project examples; release Assignment-owned suggestion events. */
export async function deleteCreativeAssignmentDataV1(assignmentId: string): Promise<void> {
  if (!idbAvailable()) return;
  await (await loadCreativeCompanionActions()).deleteCreativeAssignmentDataV1(assignmentId);
}

/** Explicit Clear Assignments also clears all companion events, including corrupt ones. */
export async function clearCreativeAssignmentDataV1(): Promise<void> {
  if (!idbAvailable()) return;
  await (await loadCreativeCompanionActions()).clearCreativeAssignmentDataV1();
}

/** Erase creative companion content (ADRs 0078/0083), preserving saved projects. */
export async function clearCreativeExampleDataV1(): Promise<boolean> {
  if (!idbAvailable()) return true;
  try {
    await (await loadCreativeCompanionActions()).clearCreativeExampleDataV1();
    return true;
  } catch {
    return false;
  }
}

// ── 4. Tile Integrity Primitives ──────────────────────────────────────────────

function assertCanAddTileReferences(
  added: ReadonlySet<string>,
  maintenance: ReadonlyMap<string, TileMaintenanceRecord>,
): void {
  for (const tileId of added) {
    const record = maintenance.get(tileId);
    if (record?.phase === 'deleting') {
      throw new Error(`Tile snapshot "${tileId}" is being deleted; wait for deletion maintenance to finish before reattaching it.`);
    }
  }
}

function cancelMaintenanceForReferences(
  store: IDBObjectStore,
  referenced: ReadonlySet<string>,
): void {
  for (const tileId of referenced) store.delete(tileMaintenanceId(tileId));
}

function journalDroppedTiles(
  store: IDBObjectStore,
  rows: { readonly maintenance: ReadonlyMap<string, TileMaintenanceRecord> },
  dropped: ReadonlySet<string>,
  referencedAfter: ReadonlySet<string>,
  reason: TileMaintenanceReason,
  now: number,
  grace = reason === 'project-delete' ? 0 : TILE_EXPLICIT_DELETE_GRACE_MS,
): void {
  const notBefore = now + grace;
  for (const tileId of dropped) {
    if (referencedAfter.has(tileId)) {
      store.delete(tileMaintenanceId(tileId));
      continue;
    }
    const existing = rows.maintenance.get(tileId);
    if (existing?.phase === 'deleting' && (existing.expiresAt ?? 0) > now) continue;
    const candidate: TileMaintenanceRecord = {
      ...(existing ?? createTileMaintenanceRecord(
        tileId,
        'candidate',
        reason,
        now,
        notBefore,
      )),
      phase: 'candidate',
      reason,
      updatedAt: now,
      notBefore,
    };
    delete candidate.leaseOwner;
    delete candidate.expiresAt;
    store.put(candidate);
  }
}

function replaceProjectInRows(projects: readonly LibraryProject[], next: LibraryProject): LibraryProject[] {
  return [...projects.filter((project) => project.id !== next.id), next];
}

/**
 * Integrity-aware upsert. Any new references cancel provisioning/candidate rows
 * in the same transaction; dropped heads and versions become deletion candidates.
 */
// ── 5. Project CRUD and Versioning ────────────────────────────────────────────

export async function replaceProjectWithTileIntegrity(
  project: LibraryProject,
  reason: TileMaintenanceReason = 'project-replace',
  now = Date.now(),
  nameReservation?: ProjectNameReservation,
): Promise<LibraryProject> {
  assertProjectStorable(project);
  return withTileIntegrityLock(() => transactProjectRows((rows, store, tx) => {
    const before = rows.projects.find((candidate) => candidate.id === project.id);
    const next = before?.name === project.name ? project : withResolvedDropName(project, rows.projects, nameReservation);
    const beforeIds = before ? collectProjectTileIds(before) : new Set<string>();
    const afterIds = collectProjectTileIds(next);
    const added = new Set([...afterIds].filter((id) => !beforeIds.has(id)));
    const dropped = new Set([...beforeIds].filter((id) => !afterIds.has(id)));
    assertCanAddTileReferences(added, rows.maintenance);
    const projectsAfter = replaceProjectInRows(rows.projects, next);
    store.put(next);
    cancelMaintenanceForReferences(store, afterIds);
    journalDroppedTiles(store, rows, dropped, collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds), reason, now);
    return referencedAsWritten(tx, next);
  // Only a name that must differ from every other project's needs them all.
  }, undefined, false, false, nameReservation?.name === project.name ? undefined
    : { projectId: project.id, pictures: before => collectProjectsTileIds(before ? [before, project] : [project]) }));
}

function withResolvedDropName(
  project: LibraryProject,
  projects: readonly LibraryProject[],
  reservation?: ProjectNameReservation,
): LibraryProject {
  if (reservation?.name !== project.name) return project;
  const name = reservation.resolve(projects.filter((candidate) => candidate.id !== project.id).map((candidate) => candidate.name));
  return name === project.name ? project : { ...project, name };
}

/** Inserts or safely replaces a project. Throws on malformed input or budget overflow. */
export async function saveProject(project: LibraryProject, nameReservation?: ProjectNameReservation): Promise<LibraryProject> {
  return replaceProjectWithTileIntegrity(project, 'project-replace', Date.now(), nameReservation);
}

/**
 * Atomically derives and persists one project from its latest durable value.
 *
 * The transform must be synchronous and pure: return a new project to commit,
 * or `null` when the fresh row needs no change. IndexedDB serializes readwrite
 * transactions for the `projects` store across every connection/tab, so the
 * read and write intentionally live in one transaction and intentionally do
 * not rely on this module's process-local Promise queue.
 *
 * `_step` is for the compiler alone: no write goes in without saying how Undo learns of it.
 */
export async function mutateProject(
  id: string,
  transform: (project: LibraryProject) => LibraryProject | null,
  _step: ProjectWriteStep,
  expectedIncarnation?: string,
  notifyPeers = true,
): Promise<ProjectMutationResult> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot mutate library project.');
  }

  return libraryDb.transact(PROJECT_ROW_STORES, 'readwrite', async (tx) => {
    const store = tx.objectStore(PROJECTS_STORE);
    const row: unknown = await idbRequestResult(
      store.get(id),
      'Failed to read library project for mutation.',
    );
    if (row === undefined) return { status: 'missing' };
    if (!isWritableProjectRow(row)) {
      throw new Error(`Cannot mutate malformed library project "${id}".`);
    }
    const value = await loadedProjectRow(tx, row);

    // Validate the durable preimage before handing it to user code. This
    // keeps a corrupt/over-budget row from being normalized accidentally by
    // a partial transform and makes the transform's input contract honest.
    assertProjectStorable(value);
    if (expectedIncarnation !== undefined) {
      const identity: unknown = await idbRequestResult(store.get(projectIncarnationKey(id)), 'Failed to read project identity.');
      if (!isRecord(identity) || identity.incarnation !== expectedIncarnation) return { status: 'no-op', project: value };
    }
    const next = transform(value);
    if (next === null || next === value) return { status: 'no-op', project: value };
    if (next.id !== id) {
      throw new Error('A library project mutation cannot change the project id.');
    }

    assertProjectStorable(next);
    if (!sameTileIdSet(collectProjectTileIds(value), collectProjectTileIds(next))) {
      throw new Error('Generic project mutation cannot change tile references; use an integrity-aware operation.');
    }
    putProjectRow(tx, store, next, notifyPeers);
    return { status: 'changed', project: referencedAsWritten(tx, next) };
  });
}

/** Reserves a tile id before any bytes are written to the separate tile DB. */
export async function reserveTileProvisioning(tileDocumentId: string, now = Date.now()): Promise<void> {
  await withTileIntegrityLock(() => transactTileProvisioning([tileDocumentId], (rows, store) => {
    if (rows.referenced.has(tileDocumentId)) {
      throw new Error(`Tile snapshot "${tileDocumentId}" is already referenced and immutable; cannot provision it again.`);
    }
    const existing = rows.maintenance.get(tileDocumentId);
    if (existing) {
      if (existing.phase === 'provisioning' && existing.reason === 'snapshot-provision' && existing.fence === 0) {
        store.put({
          ...existing,
          updatedAt: now,
          notBefore: now + TILE_PROVISIONING_GRACE_MS,
        } satisfies TileMaintenanceRecord);
        return;
      }
      throw new Error(`Tile snapshot "${tileDocumentId}" already has maintenance state; cannot provision it.`);
    }
    store.put(createTileMaintenanceRecord(
      tileDocumentId,
      'provisioning',
      'snapshot-provision',
      now,
      now + TILE_PROVISIONING_GRACE_MS,
    ));
  }));
}

/** Preallocated output identities cannot refresh another writer's provisioning reservation. */
export async function reserveFreshTileProvisioningV1(tileDocumentId: string, now = Date.now()): Promise<number> {
  return (await reserveFreshTileProvisioningBatch([tileDocumentId], now))[0]!;
}

/** Reserves the original and result against the same set of durable references. */
export async function reserveFreshTileProvisioningBatch(tileDocumentIds: readonly string[], now = Date.now()): Promise<readonly number[]> {
  return withTileIntegrityLock(() => transactTileProvisioning(tileDocumentIds, (rows, store) => {
    const maintenanceIds = new Set(rows.values.flatMap(value => isRecord(value) ? [value.id] : []));
    if (new Set(tileDocumentIds).size !== tileDocumentIds.length
      || tileDocumentIds.some(id => rows.referenced.has(id) || maintenanceIds.has(tileMaintenanceId(id)))) {
      throw new Error('The requested snapshot identity is already referenced or reserved.');
    }
    return tileDocumentIds.map(id => {
      // A random safe integer keeps the maintenance grammar and leaves room for lease increments.
      const fence = Number.parseInt(crypto.randomUUID().replace(/-/g, '').slice(0, 12), 16) + 1;
      store.put({ ...createTileMaintenanceRecord(id, 'provisioning', 'snapshot-provision', now,
        now + TILE_PROVISIONING_GRACE_MS), fence });
      return fence;
    });
  }));
}

/** Cancel only this failed creator's unchanged reservation; never physical bytes or another lease. */
export async function cancelFreshTileProvisioningV1(tileDocumentId: string, fence: number): Promise<boolean> {
  return withTileIntegrityLock(() => transactTileProvisioning([tileDocumentId], (rows, store) => {
    const row = rows.maintenance.get(tileDocumentId);
    if (!row || row.fence !== fence || row.phase !== 'provisioning' || row.reason !== 'snapshot-provision'
      || rows.referenced.has(tileDocumentId)) return false;
    store.delete(row.id);
    return true;
  }));
}

/** A definite refused publication can release only its own still-unreferenced fresh output. */
export async function claimFreshTileDeletionV1(tileDocumentId: string, fence: number, leaseOwner: string,
  now = Date.now()): Promise<TileDeletionClaim | null> {
  return withTileIntegrityLock(() => transactTileProvisioning([tileDocumentId], (rows, store) => {
    const record = rows.maintenance.get(tileDocumentId);
    if (!leaseOwner || !record || record.fence !== fence || record.phase !== 'provisioning' || record.reason !== 'snapshot-provision'
      || rows.referenced.has(tileDocumentId)) return null;
    const next: TileMaintenanceRecord = { ...record, phase: 'deleting', updatedAt: now,
      fence: record.fence + 1, leaseOwner, expiresAt: now + TILE_DELETE_LEASE_MS };
    store.put(next);
    return { tileDocumentId, fence: next.fence, leaseOwner, expiresAt: next.expiresAt!, reason: next.reason, attemptCount: next.attemptCount };
  }));
}

/** Adds one ref and clears every provisioning/candidate row it makes durable. */
export async function appendProjectDocument(
  projectId: string,
  ref: LibraryDocumentRef,
  updatedAt: number,
  step: ProjectWriteStep,
): Promise<ProjectMutationResult> {
  return appendProjectDocuments(projectId, [ref], updatedAt, step);
}

/**
 * Adds refs in one transaction that reads only this project's row and the
 * maintenance rows of the tiles being added, never every project. A batch is
 * all or nothing: when it would pass the photo or byte cap, or the browser
 * refuses the write for lack of space, nothing in it is added.
 */
export async function appendProjectDocuments(
  projectId: string,
  refs: readonly LibraryDocumentRef[],
  updatedAt: number,
  _step: ProjectWriteStep,
): Promise<ProjectMutationResult> {
  requireIdb('add documents to the Library project');
  return withTileIntegrityLock(() => libraryDb.transact(PROJECT_ROW_STORES, 'readwrite', async (tx) => {
    const store = tx.objectStore(PROJECTS_STORE);
    const row: unknown = await idbRequestResult(store.get(projectId), 'Failed to read the Library project.');
    if (!isWritableProjectRow(row)) return { status: 'missing' } as const;
    const project = await loadedProjectRow(tx, row);
    // A project in Recently deleted takes no new photos; the facade reports this
    // as a removed project rather than as photos added.
    if (refs.length === 0 || project.deletedAt !== undefined) return { status: 'no-op', project } as const;
    const next = {
      ...project,
      updatedAt: Math.max(updatedAt, project.updatedAt + 1),
      documents: [...project.documents, ...refs],
    };
    assertProjectStorable(next);
    const added = collectProjectTileIds({ ...project, documents: [...refs] });
    const maintenanceRows = await Promise.all([...added].map((tileId) =>
      idbRequestResult<unknown>(store.get(tileMaintenanceId(tileId)), 'Failed to read tile maintenance.')));
    const maintenance = new Map<string, TileMaintenanceRecord>();
    for (const value of maintenanceRows) {
      const record = decodeTileMaintenanceRecord(value);
      if (record) maintenance.set(record.tileDocumentId, record);
    }
    assertCanAddTileReferences(added, maintenance);
    putProjectRow(tx, store, next);
    cancelMaintenanceForReferences(store, added);
    return { status: 'changed', project: referencedAsWritten(tx, next) } as const;
  }));
}

/**
 * Reads an active project's current persisted photo list through the same
 * tile-integrity lock, `projects` store lookup, and load sanitization that
 * {@link appendProjectDocuments} uses to commit an import. Returns `null` when
 * the project is missing or in Recently deleted, and throws when some of it cannot be read.
 */
export async function readCurrentProjectDocuments(
  projectId: string,
): Promise<readonly LibraryDocumentRef[] | null> {
  requireIdb('read the Library project');
  await libraryMutationQueue;
  return withTileIntegrityLock(() => libraryDb.transact(PROJECT_ROW_STORES, 'readonly', async (tx) => {
    const row: unknown = await idbRequestResult(
      tx.objectStore(PROJECTS_STORE).get(projectId),
      'Failed to read the Library project.',
    );
    if (!isWritableProjectRow(row)) return null;
    const project = await loadedProjectRow(tx, row);
    if (project.deletedAt !== undefined) return null;
    return project.documents;
  }));
}

/**
 * Replaces one photo's stored thumbnail when `accept` still agrees with the
 * ref as stored now. Only that thumbnail's record is written; the row is
 * rewritten small, to point at the new revision.
 */
export async function replaceProjectDocumentThumbnail(
  projectId: string,
  refId: string,
  accept: (current: LibraryDocumentRef) => boolean,
  thumbnail: string,
): Promise<ProjectMutationResult> {
  requireIdb('update the Library thumbnail');
  let requiredBytes = utf8ByteLength(thumbnail);
  if (requiredBytes > MAX_LIBRARY_THUMBNAIL_BYTES) {
    throw new Error(`Library thumbnail exceeds the ${MAX_LIBRARY_THUMBNAIL_BYTES}-byte cap.`);
  }
  return libraryDb.transact(PROJECT_ROW_STORES, 'readwrite', async (tx) => {
    const store = tx.objectStore(PROJECTS_STORE);
    const row: unknown = await idbRequestResult(store.get(projectId), 'Failed to read the Library project.');
    if (!isWritableProjectRow(row)) return { status: 'missing' } as const;
    const project = await loadedProjectRow(tx, row);
    const current = project.documents.find((doc) => doc.id === refId);
    // A shared id in an old row cannot say which photo the render belongs to.
    if (!current || !isUniqueDocumentId(project, refId) || !accept(current) || await sameStoredThumbnail(tx, current.thumbnail, thumbnail)) {
      return { status: 'no-op', project } as const;
    }
    const next = { ...project, documents: project.documents.map((doc) => (doc.id === refId ? { ...doc, thumbnail } : doc)) };
    // The decision above used the row read in this transaction, so a newer
    // thumbnail another tab committed is never replaced by an older render.
    const rowToWrite = splitProjectRow(tx, next);
    requiredBytes += projectMetadataBytes(rowToWrite);
    store.put(rowToWrite);
    notifyProjectWrite(tx, next);
    return { status: 'changed', project: referencedAsWritten(tx, next) } as const;
  }).catch((error: unknown) => {
    if (isQuotaExceededError(error)) throw new StorageFullError(STORAGE_FULL_OPERATION.saveThumbnail, requiredBytes);
    throw error;
  });
}

/** Removes one ref and journals all newly unreferenced heads and versions. */
export async function removeProjectDocument(
  projectId: string,
  documentId: string,
  updatedAt: number,
  now = Date.now(),
): Promise<ProjectMutationResult> {
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
    const project = projectRowForWrite(rows, projectId);
    if (!project) return { status: 'missing' } as const;
    const removed = project.documents.find((document) => document.id === documentId);
    if (!removed) return { status: 'no-op', project } as const;
    const next = {
      ...project,
      updatedAt: Math.max(updatedAt, project.updatedAt + 1),
      documents: project.documents.filter((document) => document.id !== documentId),
    };
    assertProjectStorable(next);
    const projectsAfter = replaceProjectInRows(rows.projects, next);
    store.put(next);
    journalDroppedTiles(
      store,
      rows,
      collectProjectTileIds({ ...project, documents: [removed] }),
      collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds),
      'document-remove',
      now,
    );
    return { status: 'changed', project: next } as const;
  }, undefined, false, false, { projectId }));
}

export interface FreshTileAttachment {
  readonly tileDocumentId: string;
  readonly fence: number;
}

interface PlannedTileReferences {
  readonly next: LibraryProject;
  readonly afterIds: ReadonlySet<string>;
  readonly added: ReadonlySet<string>;
  readonly dropped: ReadonlySet<string>;
}

/**
 * The key of every tile maintenance record, in store order, without reading a
 * row. Keys sort numbers, dates, strings, then everything else, so the cursor
 * jumps to the shared prefix and stops at the first key past it.
 */
function tileMaintenanceKeys(store: IDBObjectStore): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const keys: string[] = [];
    const request = store.openKeyCursor();
    request.onsuccess = () => {
      try {
        const cursor = request.result;
        const key = cursor?.primaryKey;
        if (!cursor) resolve(keys);
        else if (typeof key === 'string' && key.startsWith(TILE_MAINTENANCE_ID_PREFIX)) {
          keys.push(key);
          cursor.continue();
        } else if (typeof key === 'number' || key instanceof Date || (typeof key === 'string' && key < TILE_MAINTENANCE_ID_PREFIX)) {
          cursor.continue(TILE_MAINTENANCE_ID_PREFIX);
        } else resolve(keys);
      } catch (error) {
        reject(error);
      }
    };
    request.onerror = () => reject(request.error ?? new Error('Failed to read Library snapshot reservations.'));
  });
}

/** Maintenance keys, well-formed or not, of tiles the written row references. */
function staleTileMaintenanceIds(values: readonly unknown[], afterIds: ReadonlySet<string>): string[] {
  const ids: string[] = [];
  for (const value of values) {
    if (isRecord(value) && typeof value.id === 'string' && value.id.startsWith(TILE_MAINTENANCE_ID_PREFIX)
      && afterIds.has(value.id.slice(TILE_MAINTENANCE_ID_PREFIX.length))) ids.push(value.id);
  }
  return ids;
}

let tileReferenceFullScanForTests = false;

/**
 * Makes `mutateProjectTileReferences` read every project row on every call, as
 * the project-context path always does, so a test can compare the two reads on
 * identical databases.
 */
export function setTileReferenceFullScanForTests(fullScan: boolean): void {
  tileReferenceFullScanForTests = fullScan;
}

/** Fresh-preimage ref-set mutation for version push and other specialized paths. */
export async function mutateProjectTileReferences(
  projectId: string,
  transform: (project: LibraryProject) => LibraryProject | null,
  reason: TileMaintenanceReason,
  now = Date.now(),
  context?: { ticket: import('./creativeContinuityDb').ProjectContextTicketV1; incarnation: string; manifestDigest: string; refused: () => void },
  lifecycle?: { expectedIncarnation: string; refused: () => void },
  settle?: (committed: boolean) => void,
  freshAttachments?: readonly FreshTileAttachment[],
  methodSettlement?: import('@/lib/automation/project/jobs/projectMethodTypes').ProjectMethodLibrarySettlement,
): Promise<ProjectMutationResult> {
  const check = context ? (await import('./creativeContinuityDb')).projectContextTicketMatchesStorageV1 : null;
  let writtenIdentity: ProjectStorageIdentity | undefined;
  const noOp = (project: LibraryProject) => ({ status: 'no-op', project }) as const;
  /** The checks and the transform, run once on the row this transaction read. Nothing is written here. */
  const plan = (project: LibraryProject, rows: ProjectRows): ProjectMutationResult | PlannedTileReferences => {
    if (lifecycle && projectIncarnation(rows, projectId) !== lifecycle.expectedIncarnation) {
      lifecycle.refused(); return noOp(project);
    }
    if (context && (projectIncarnation(rows, projectId) !== context.incarnation || !check?.(context.ticket, projectId, context.manifestDigest,
      rows.projects, rows.creativeExamples ?? [], rows.creativeContinuity ?? []))) {
      context.refused(); return noOp(project);
    }
    const next = transform(project);
    if (!next || next === project) return noOp(project);
    if (next.id !== projectId) throw new Error('A library project mutation cannot change the project id.');
    assertProjectStorable(next);
    const beforeIds = collectProjectTileIds(project);
    const afterIds = collectProjectTileIds(next);
    return {
      next,
      afterIds,
      added: new Set([...afterIds].filter((id) => !beforeIds.has(id))),
      dropped: new Set([...beforeIds].filter((id) => !afterIds.has(id))),
    };
  };
  /**
   * Writes the planned row. `maintenance` must hold the record of every added
   * tile that has one, and `staleMaintenanceIds` every maintenance key of a tile
   * the row references afterwards. When a reference is dropped, `maintenance` must
   * hold its record too, and `usedElsewhere` every dropped tile another project holds.
   */
  const commit = (
    project: LibraryProject,
    { next, added, dropped }: PlannedTileReferences,
    maintenance: ReadonlyMap<string, TileMaintenanceRecord>,
    staleMaintenanceIds: readonly string[],
    store: IDBObjectStore,
    tx: IDBTransaction,
    usedElsewhere: ReadonlySet<string> | null,
  ): ProjectMutationResult => {
    for (const freshAttachment of freshAttachments ?? []) {
      const reservation = maintenance.get(freshAttachment.tileDocumentId);
      if (!added.has(freshAttachment.tileDocumentId) || reservation?.phase !== 'provisioning'
        || reservation.reason !== 'snapshot-provision' || reservation.fence !== freshAttachment.fence) {
        return noOp(project);
      }
    }
    assertCanAddTileReferences(added, maintenance);
    writtenIdentity = projectWriteRevisions.get(store.put(next));
    // A Keep archives the old head. Clearing a missing maintenance key for every
    // existing head and version creates extra requests on every Keep and Undo.
    // Stored keys include malformed maintenance rows that still need clearing.
    for (const id of staleMaintenanceIds) store.delete(id);
    if (dropped.size) {
      if (!usedElsewhere) throw new Error('A dropped tile reference needs to know the other projects that use it.');
      journalDroppedTiles(store, { maintenance }, dropped, usedElsewhere, reason, now);
    }
    if (methodSettlement) {
      if (project.createdAt !== methodSettlement.projectCreatedAt) throw new Error('Project method journal scope changed.');
      const { jobId, ordinal } = methodSettlement;
      const id = [METHOD_SETTLEMENT_KEY, projectId, project.createdAt, jobId, ordinal];
      tx.objectStore(IMAGE_METHODS_STORE).put({ ...methodSettlement, id });
      publishLibraryChangeOnCommit(tx, { kind: 'look-results-changed', jobId });
    }
    return { status: 'changed', project: referencedAsWritten(tx, next) };
  };
  // The project-context check compares every project and both companion stores.
  const writeFromAllRows = () => transactProjectRows((rows, store, tx) => {
    const project = projectRowForWrite(rows, projectId);
    if (!project) return { status: 'missing' } as const;
    const planned = plan(project, rows);
    if ('status' in planned) return planned;
    return commit(project, planned, rows.maintenance, staleTileMaintenanceIds(rows.values, planned.afterIds), store, tx,
      collectProjectsTileIds(rows.projects.filter(candidate => candidate.id !== projectId), rows.unreadableLinkedTileIds));
  }, undefined, context !== undefined, methodSettlement !== undefined);
  /**
   * Reads and writes this project's row alone. Whether another project uses a
   * dropped tile is asked of the picture lists, in the same transaction.
   */
  const writeOneRow = () => {
    requireIdb('maintain Library projects');
    return libraryDb.transact([...PROJECT_ROW_STORES, ...(methodSettlement ? [IMAGE_METHODS_STORE] : [])], 'readwrite', async (tx): Promise<ProjectMutationResult> => {
      const store = tx.objectStore(PROJECTS_STORE);
      const [stored, incarnationRow]: [unknown, unknown] = await Promise.all([
        idbRequestResult(store.get(projectId), 'Failed to read the Library project.'),
        lifecycle
          ? idbRequestResult(store.get(projectIncarnationKey(projectId)), 'Failed to read the Library project identity.')
          : Promise.resolve(undefined),
      ]);
      if (!isWritableProjectRow(stored)) return { status: 'missing' };
      const [project] = await hydrateProjectRows(tx, [sanitizeLoadedProject(stored)], () => null);
      if (!project) return { status: 'missing' };
      const planned = plan(project, {
        values: incarnationRow === undefined ? [] : [incarnationRow], projects: [project], maintenance: new Map(), corruptMaintenanceCount: 0,
      });
      if ('status' in planned) return planned;
      const staleIds = (await tileMaintenanceKeys(store)).filter((key) => planned.afterIds.has(key.slice(TILE_MAINTENANCE_ID_PREFIX.length)));
      const projectStore = projectRowStore(tx, store, [project], new Map());
      if (planned.dropped.size) {
        const { values, usedElsewhere } = await readProjectPart(tx, { projectId, pictures: () => new Set([...planned.added, ...planned.dropped]) });
        return commit(project, planned, classifyProjectRows(values).maintenance, staleIds, projectStore, tx, usedElsewhere);
      }
      const stale = new Set(staleIds);
      const maintenance = new Map<string, TileMaintenanceRecord>();
      await Promise.all([...planned.added].filter((tileId) => stale.has(tileMaintenanceId(tileId))).map(async (tileId) => {
        const record = decodeTileMaintenanceRecord(await idbRequestResult<unknown>(store.get(tileMaintenanceId(tileId)), 'Failed to read a Library snapshot reservation.'));
        if (record) maintenance.set(record.tileDocumentId, record);
      }));
      return commit(project, planned, maintenance, staleIds, projectStore, tx, null);
    });
  };
  const write = context || tileReferenceFullScanForTests ? writeFromAllRows : writeOneRow;
  return withTileIntegrityLock(async () => {
    let committed = false;
    try {
      const result = await write();
      committed = result.status === 'changed';
      if (result.status === 'changed' && writtenIdentity) committedProjectRevisions.set(result.project, writtenIdentity);
      return result;
    } finally {
      settle?.(committed);
    }
  });
}

/**
 * Atomically turns one remote-pending placeholder into a local tile snapshot.
 * The source precondition is deliberately narrow: concurrent title, cull, and
 * project-metadata edits are retained from the transaction's fresh preimage,
 * while a removal or a source transition makes the operation a safe no-op.
 */
export async function materializeRemotePendingProjectDocument(
  projectId: string,
  documentId: string,
  saved: { tileDocumentId: string; estimatedBytes: number; fidelity?: SnapshotFidelity },
  expectedIncarnation?: string,
): Promise<ProjectMutationResult> {
  let incarnationMoved = false;
  return mutateProjectTileReferences(projectId, (project) => {
    const ref = project.documents.find((document) => document.id === documentId);
    if (!ref || ref.source.kind !== 'placeholder' || ref.source.reason !== 'remote-pending') return null;
    return {
      ...project,
      documents: project.documents.map((document) => document.id === documentId
        ? {
            ...document,
            source: {
              kind: 'snapshot',
              tileDocumentId: saved.tileDocumentId,
              ...(saved.fidelity !== undefined ? { fidelity: saved.fidelity } : {}),
            },
            storageBytes: saved.estimatedBytes,
          }
        : document),
    };
  }, 'project-replace', Date.now(), undefined, expectedIncarnation === undefined ? undefined : {
    expectedIncarnation,
    refused: () => { incarnationMoved = true; },
  }).then((result) => {
    if (incarnationMoved && result.status === 'no-op') return result;
    return result;
  });
}

/** Archives the fresh durable head, installs a provisioned head, and journals eviction. */
export async function pushProjectDocumentVersion(
  projectId: string,
  refId: string,
  next: ProjectDocumentVersionNextV1,
  versionId: string,
  savedAt: number,
  options?: VersionSaveEvictionOptionsV1,
): Promise<ProjectMutationResult> {
  const nextSnapshot = { ...next };
  const optionsSnapshot = options ? { ...options, expectedHead: options.expectedHead && { ...options.expectedHead } } : undefined;
  const [{ planProjectDocumentVersionV1 }, maintenance] = await Promise.all([
    loadLibraryVersionActions(),
    loadLibraryMaintenance(),
  ]);
  return maintenance.mutateProjectTileReferencesWithTileIntegrity(
    projectId,
    (project) => planProjectDocumentVersionV1(
      project, refId, nextSnapshot, versionId, savedAt, MAX_DOCUMENT_VERSIONS, optionsSnapshot,
    ),
    'version-eviction',
    savedAt,
  );
}

type LibraryVersionActionsModule = typeof import('./libraryVersionActions');
let libraryVersionActionsPromise: Promise<LibraryVersionActionsModule> | undefined;

/** Resolves the pure planners before any Library transaction begins. */
function loadLibraryVersionActions(): Promise<LibraryVersionActionsModule> {
  if (libraryVersionActionsPromise) return libraryVersionActionsPromise;
  const loading = import('./libraryVersionActions');
  libraryVersionActionsPromise = loading.catch((error) => {
    libraryVersionActionsPromise = undefined;
    throw error;
  });
  return libraryVersionActionsPromise;
}

/**
 * The capacity-safe version push: it refuses at `MAX_DOCUMENT_VERSIONS` instead of
 * evicting. `pushProjectDocumentVersion` above keeps a rolling window, which is right
 * for an ordinary save and wrong for a restore point — a way back paid for by
 * destroying the oldest way back is not a recovery precondition, so this variant
 * refuses and the caller asks for review rather than proceeding without one.
 *
 * The check and the write are one tile-reference transaction. A precheck followed by
 * the ordinary push can pass the check and then evict, because another writer can take
 * the last slot in between.
 *
 * `mode` splits that transaction for a cross-document rollout, which needs the road
 * back to exist before the edit that needs it: `preserve-head` appends a version record
 * pointing at the existing head and leaves the head where it is (one slot, no tile
 * copied), `install-head` commits `next` as the head without archiving the old head a
 * second time, and `archive-head` (the default) does both at once. Both halves of the
 * split take an explicit expectation set and refuse without touching anything when a
 * value moved, because the pair spans two awaits: another writer can move the head,
 * spend the last slot, or restore an older version between reservation and commit.
 *
 * Modes and expectation sets are implemented in `libraryVersionActions.ts`; the refusal
 * vocabulary callers read is `CapacitySafeVersionRefusalV1`.
 */
export async function pushProjectDocumentVersionIfCapacityV1(
  projectId: string,
  refId: string,
  next: ProjectDocumentVersionNextV1,
  versionId: string,
  savedAt: number,
  options?: CapacitySafeVersionOptionsV1,
): Promise<CapacitySafeVersionResultV1> {
  // Freeze the supplied expectations before waiting for the lock/transaction.
  const optionsSnapshot = options ? {
    ...options,
    ...(options.expectedHead ? { expectedHead: { ...options.expectedHead } } : {}),
    ...(options.expectedExampleHead
      ? { expectedExampleHead: { ...options.expectedExampleHead } }
      : {}),
    ...(options.projectContext ? { projectContext: { ...options.projectContext } } : {}),
  } : undefined;
  const nextSnapshot = { ...next };
  const { planCapacitySafeProjectDocumentVersionV1 } = await loadLibraryVersionActions();
  let refusal: CapacitySafeVersionRefusalV1 | null = null;

  const result = await mutateProjectTileReferences(projectId, (project) => {
    const plan = planCapacitySafeProjectDocumentVersionV1(
      project,
      refId,
      nextSnapshot,
      versionId,
      savedAt,
      MAX_DOCUMENT_VERSIONS,
      optionsSnapshot,
    );
    refusal = plan.refusal;
    return plan.project;
  }, 'version-eviction', savedAt, optionsSnapshot?.projectContext
    ? { ...optionsSnapshot.projectContext, refused: () => { refusal = 'context-moved'; } }
    : undefined);

  if (result.status === 'changed') return { status: 'changed', project: result.project };
  // A refusal survives a `no-op`; a missing project or ref does not set one.
  const reason: CapacitySafeVersionRefusalV1 | null = refusal;
  if (reason !== null) return { status: 'refused', reason };
  return { status: 'unchanged' };
}

/**
 * Reviewed restore preconditions. These are correlation identities, not an
 * execution grant. Callers still own explicit user choice and open-editor
 * exclusion. Every field is compared against the same transaction preimage.
 */
export type RestoreProjectDocumentVersionResultV1 = ProjectMutationResult
  | { status: 'conflict'; reason: RestoreProjectDocumentVersionConflictV1 };

/**
 * Atomically swaps one archived version into the snapshot head. The outgoing
 * head replaces that version in-place, preserving every referenced tile and
 * its captured metadata. This must use the tile-aware mutation path: generic
 * metadata mutations intentionally reject changed tile references.
 */
export function restoreProjectDocumentVersion(
  projectId: string,
  refId: string,
  versionId: string,
  archivedHeadId: string,
  savedAt: number,
  expected?: undefined,
  assertMayRestore?: undefined,
  restoredThumbnail?: string | null,
): Promise<RestoreProjectDocumentVersionResultV1>;
export function restoreProjectDocumentVersion(
  projectId: string,
  refId: string,
  versionId: string,
  archivedHeadId: string,
  savedAt: number,
  expected: RestoreProjectDocumentVersionExpectationV1,
  assertMayRestore?: () => boolean,
  restoredThumbnail?: string | null,
): Promise<RestoreProjectDocumentVersionResultV1>;
export async function restoreProjectDocumentVersion(
  projectId: string,
  refId: string,
  versionId: string,
  archivedHeadId: string,
  savedAt: number,
  expected?: RestoreProjectDocumentVersionExpectationV1,
  assertMayRestore?: () => boolean,
  restoredThumbnail?: string | null,
): Promise<RestoreProjectDocumentVersionResultV1> {
  // Snapshot primitive expectations before yielding. A caller changing its
  // review object while the lock is pending must not change what was approved.
  const expectation = expected === undefined ? undefined : { ...expected };
  const mayRestore = assertMayRestore;
  const { planRestoreProjectDocumentVersionV1, verifiedVersionPicture } = await loadLibraryVersionActions();
  const preflight = await loadProject(projectId).catch(() => null);
  const isSameProject = preflight !== null && (expectation?.expectedProjectIncarnation === undefined
    || await readProjectIncarnationV1(projectId) === expectation.expectedProjectIncarnation);
  const picture = isSameProject
    ? await verifiedVersionPicture(preflight, refId, versionId, archivedHeadId, savedAt, expectation, restoredThumbnail) : null;
  if (picture === 'missing') return { status: 'conflict', reason: 'version-picture-missing' };
  let conflict: RestoreProjectDocumentVersionConflictV1 | null = null;
  const result = await mutateProjectTileReferences(projectId, (project) => {
    const plan = planRestoreProjectDocumentVersionV1(project, refId, versionId, archivedHeadId, savedAt, expectation, mayRestore,
      picture ? picture.thumbnail : restoredThumbnail);
    if (plan.conflict !== null || !plan.project) {
      conflict = plan.conflict;
      return null;
    }
    const liveTarget = project.documents.find((document) => document.id === refId)
      ?.versions?.find((version) => version.id === versionId);
    if (!liveTarget || liveTarget.tileDocumentId !== picture?.tileDocumentId) {
      conflict = expectation ? 'version-moved' : 'version-picture-missing';
      return null;
    }
    return plan.project;
  }, 'version-eviction', savedAt, undefined, expectation?.expectedProjectIncarnation === undefined ? undefined : {
    expectedIncarnation: expectation.expectedProjectIncarnation, refused: () => { conflict = 'project-incarnation-moved'; },
  });
  if (conflict !== null) return { status: 'conflict', reason: conflict };
  return result;
}

/** Source read and duplicate insert are one transaction, preventing delete races. */
export async function duplicateProjectWithTileIntegrity(
  sourceProjectId: string,
  buildDuplicate: (source: LibraryProject) => LibraryProject,
  // Kept for signature stability; the tile bookkeeping below no longer reads a clock.
  _now = Date.now(),
): Promise<LibraryProject | null> {
  return withTileIntegrityLock(() => transactProjectRows((rows, store, tx) => {
    const source = projectRowForWrite(rows, sourceProjectId);
    if (!source || source.deletedAt !== undefined) return null;
    const duplicate = buildDuplicate(source);
    assertProjectStorable(duplicate);
    if (rows.projects.some((project) => project.id === duplicate.id)) {
      throw new Error(`Library project "${duplicate.id}" already exists.`);
    }
    const ids = collectProjectTileIds(duplicate);
    assertCanAddTileReferences(ids, rows.maintenance);
    store.put(duplicate);
    cancelMaintenanceForReferences(store, ids);
    return referencedAsWritten(tx, duplicate);
  }));
}

/** First-use collection planning keeps the ordinary Library facade small. */
export async function createProjectSubsetWithTileIntegrity(
  request: import('@/lib/library/organization-lazy/projectSubsetActions').ProjectSubsetRequest,
): Promise<import('@/lib/library/organization-lazy/projectSubsetActions').ProjectSubsetResult> {
  const captured = { ...request, members: request.members.map(member => ({ ...member })) };
  const { createProjectSubset } = await import('@/lib/library/organization-lazy/projectSubsetActions');
  return createProjectSubset(captured, {
    transact: work => withTileIntegrityLock(() => transactProjectRows((rows, store, tx) => work(
      rows.projects,
      id => projectIncarnation(rows, id),
      (project, incarnation) => {
        assertProjectStorable(project);
        const ids = collectProjectTileIds(project);
        assertCanAddTileReferences(ids, rows.maintenance);
        store.add(project);
        store.put({ id: projectIncarnationKey(project.id), incarnation });
        cancelMaintenanceForReferences(store, ids);
        return referencedAsWritten(tx, project);
      },
    ))),
  });
}

/** First-use destination projection includes durable Cloud sidecars from the same native rows. */
export async function readProjectCollectionChoices(sourceId: string): Promise<import('@/lib/library/organization-lazy/projectCollectionAppendActions').ProjectCollectionChoice[]> {
  const { projectCollectionChoices } = await import('@/lib/library/organization-lazy/projectCollectionAppendActions');
  return transactProjectRows(rows => projectCollectionChoices(rows.projects, rows.values, sourceId));
}

/** The optional planner uses the same closed native row and tile-maintenance transaction. */
export async function appendProjectCollectionWithTileIntegrity(
  request: import('@/lib/library/organization-lazy/projectCollectionAppendActions').ProjectCollectionAppendRequest,
): Promise<import('@/lib/library/organization-lazy/projectCollectionAppendActions').ProjectCollectionAppendResult> {
  const captured = { ...request, destination: { ...request.destination, documentIds: [...request.destination.documentIds] },
    members: request.members.map(member => ({ ...member })) };
  const { appendProjectCollection } = await import('@/lib/library/organization-lazy/projectCollectionAppendActions');
  return appendProjectCollection(captured, {
    transact: work => withTileIntegrityLock(() => transactProjectRows((rows, store, tx) => work(
      rows.projects, rows.values, id => projectIncarnation(rows, id), project => {
        const ids = collectProjectTileIds(project);
        try {
          assertProjectStorable(project);
          if (rows.corruptMaintenanceCount !== 0) return null;
          assertCanAddTileReferences(ids, rows.maintenance);
        } catch { return null; }
        store.put(project);
        cancelMaintenanceForReferences(store, ids);
        return referencedAsWritten(tx, project);
      },
    ))),
    read: readProjectSubsetDestination,
  });
}

/** Exact destination read after uncertain insertion; never creates or repairs a row. */
export async function readProjectSubsetDestination(id: string, incarnation: string): Promise<LibraryProject | null> {
  requireIdb('read the created project');
  await libraryMutationQueue;
  return libraryDb.transact(PROJECT_ROW_STORES, 'readonly', async tx => {
    const store = tx.objectStore(PROJECTS_STORE);
    const [project, identity] = await Promise.all([
      idbRequestResult<unknown>(store.get(id), 'Failed to read the created project.'),
      idbRequestResult<unknown>(store.get(projectIncarnationKey(id)), 'Failed to read the created project identity.'),
    ]);
    if (!isStoredLibraryProject(project) || !isRecord(identity) || identity.incarnation !== incarnation) return null;
    return loadedProjectRow(tx, project);
  });
}

// ── 6. Project Loads, Deletion, and Maintenance ───────────────────────────────

/** A stored row as reads show it: whole, or without the photos this build cannot read. */
function readableProject(value: unknown): LibraryProject | null {
  return isStoredLibraryProject(value) ? value : readPartialProject(value);
}

async function loadProjectFromStorage(id: string): Promise<LibraryProject | null> {
  if (!idbAvailable()) {
    throw libraryStorageUnavailable('the Library project cannot be loaded');
  }

  await libraryMutationQueue;
  return libraryDb.transact(PROJECT_ROW_STORES, 'readonly', async (tx) => {
    const value: unknown = await idbRequestResult(tx.objectStore(PROJECTS_STORE).get(id), 'Library store operation failed.');
    const row = readableProject(value);
    return row ? loadedProjectRow(tx, row) : null;
  });
}

/** Strict single-project loader for durable job preflight. */
export async function loadProjectStrict(id: string): Promise<LibraryProject | null> {
  return loadProjectFromStorage(id);
}

export async function loadProject(id: string): Promise<LibraryProject | null> {
  try {
    return await loadProjectFromStorage(id);
  } catch {
    return null;
  }
}

/**
 * Loads every readable project, newest-updated first. One with unreadable photos comes back with `unreadablePhotos`;
 * one that cannot be read at all goes to `onClosed`, so it is named rather than missing without a word.
 */
async function loadProjectsFromStorage(onClosed?: (closed: readonly ClosedLibraryProject[]) => void): Promise<LibraryProject[]> {
  if (!idbAvailable()) {
    throw libraryStorageUnavailable('Library projects cannot be loaded');
  }

  await libraryMutationQueue;
  const ahead = await takeProjectsAhead();
  return libraryDb.transact(PROJECT_ROW_STORES, 'readonly', async (tx) => {
    const values = await projectValues(tx.objectStore(PROJECTS_STORE), PROJECT_STORAGE_REVISION_INDEX, ahead);
    const closed: ClosedLibraryProject[] = [];
    const rows = values.flatMap(value => {
      const row = readableProject(value);
      if (!row && isProjectShapedRow(value)) closed.push(describeClosedProject(value));
      return row ? [row] : [];
    });
    const projects = await hydrateProjectRows(tx, rows, row => {
      closed.push(describeClosedProject({ ...row }));
      return null;
    });
    onClosed?.(closed);
    return projects.sort((a, b) => b.updatedAt - a.updatedAt);
  });
}

/**
 * Strict project loader for front-door hydration. Unlike the compatibility
 * loader below, storage failures propagate so the Hub can offer Retry instead
 * of presenting a false empty Library.
 */
export async function loadProjectsStrict(onClosed?: (closed: readonly ClosedLibraryProject[]) => void): Promise<LibraryProject[]> {
  return loadProjectsFromStorage(onClosed);
}

export async function loadProjects(): Promise<LibraryProject[]> {
  try {
    return await loadProjectsFromStorage();
  } catch {
    return [];
  }
}

/**
 * The stored thumbnail records that `values` name, read together in one
 * transaction. A value that is not a thumbnail reference, or whose record is
 * gone, maps to `null`; no other storage is touched.
 */
export async function readLibraryThumbnailRecords(values: readonly (string | null | undefined)[]): Promise<Map<string, StoredDocumentThumbnail | null>> {
  const found = new Map<string, StoredDocumentThumbnail | null>();
  const wanted = new Map<string, NonNullable<ReturnType<typeof parseLibraryThumbnailReference>>>();
  for (const value of values) {
    if (typeof value !== 'string' || found.has(value)) continue;
    found.set(value, null);
    const reference = parseLibraryThumbnailReference(value);
    if (reference) wanted.set(value, reference);
  }
  if (wanted.size === 0 || !idbAvailable()) return found;
  const records = await libraryDb.transact([DOCUMENT_THUMBNAILS_STORE], 'readonly', (tx) => {
    const store = tx.objectStore(DOCUMENT_THUMBNAILS_STORE);
    return Promise.all([...wanted].map(async ([value, reference]) => [value, readableStoredThumbnail(
      await idbRequestResult<unknown>(store.get(documentThumbnailKey(reference.projectId, reference.refId)), 'Failed to read a Library thumbnail.'),
      reference,
    )] as const));
  });
  for (const [value, record] of records) found.set(value, record);
  return found;
}

/**
 * `project` with every thumbnail reference replaced by its data URL, for the
 * few readers that need the bytes themselves (Cloud backup, automation
 * output). Screens should not use this: it puts the whole project's thumbnails
 * back in memory.
 */
export async function withLibraryThumbnailDataUrls(project: LibraryProject): Promise<LibraryProject> {
  const documents = await refsWithLibraryThumbnailDataUrls(project.documents);
  return documents === project.documents ? project : { ...project, documents: [...documents] };
}

/** `refs` with every thumbnail reference replaced by its data URL; the same array when none had one. */
export async function refsWithLibraryThumbnailDataUrls<T extends LibraryDocumentRef>(refs: readonly T[]): Promise<readonly T[]> {
  if (!refs.some((doc) => parseLibraryThumbnailReference(doc.thumbnail))) return refs;
  const records = await readLibraryThumbnailRecords(refs.map((doc) => doc.thumbnail));
  return refs.map((doc) => {
    if (doc.thumbnail === null || !parseLibraryThumbnailReference(doc.thumbnail)) return doc;
    const record = records.get(doc.thumbnail);
    return { ...doc, thumbnail: record ? storedThumbnailDataUrl(record) : null };
  });
}

/** One thumbnail as a data URL: a reference is resolved, anything else is returned as it is. */
export async function libraryThumbnailDataUrl(value: string | null): Promise<string | null> {
  if (value === null || !parseLibraryThumbnailReference(value)) return value;
  const record = (await readLibraryThumbnailRecords([value])).get(value);
  return record ? storedThumbnailDataUrl(record) : null;
}

export async function deleteProject(id: string): Promise<void> {
  try {
    await deleteProjectWithTileIntegrity(id);
  } catch (error) {
    if (error instanceof ProjectDeletionCleanupPendingError) throw error;
    /* best-effort cleanup */
  }
}


const projectIncarnationKey = (id: string) => ['project-incarnation-v1', id];
const projectSyncConsentKeyV1 = (id: string) => ['project-sync-consent-v1', id];
const projectSyncOperationKeyV2 = (id: string) => ['project-sync-operation-v2', id];
const projectSyncWriteReplayKeyV2 = (id: string) => ['project-sync-write-replay-v2', id];
const seriesCleanupKey = (operationId: string) => ['series-cleanup-v1', operationId];

const UUID_V1 = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROJECT_SYNC_WRITE_REQUEST_KEYS_V2 = [
  'version', 'projectId', 'expected', 'explicitCreate', 'manifest',
] as const;
const PROJECT_SYNC_WRITE_EXPECTED_KEYS_V2 = ['generation', 'rev', 'exists'] as const;
const PROJECT_SYNC_WRITE_MANIFEST_KEYS_V2 = ['documentId', 'sha256', 'byteLength'] as const;

function hasExactOwnDataKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && expected.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return keys.includes(key) && descriptor !== undefined && 'value' in descriptor;
  });
}

function snapshotProjectSyncMeta(meta: LibraryProjectSyncMeta | undefined): LibraryProjectSyncMeta | undefined {
  return meta === undefined ? undefined : { ...meta };
}

function snapshotProjectSyncFence(fence: ProjectSyncFenceV1): ProjectSyncFenceV1 {
  return { ...fence, expectedSync: snapshotProjectSyncMeta(fence.expectedSync) };
}

function snapshotProjectSyncDeleteFence(fence: ProjectSyncDeleteFenceV2): ProjectSyncDeleteFenceV2 {
  return { ...fence, expectedSync: snapshotProjectSyncMeta(fence.expectedSync) };
}

function tolerantProjectIncarnationV1(rows: ProjectRows, id: string): string | null {
  const value = rows.values.find((candidate) => isRecord(candidate) && Array.isArray(candidate.id)
    && candidate.id.length === 2 && candidate.id[0] === 'project-incarnation-v1' && candidate.id[1] === id);
  return isRecord(value) && typeof value.incarnation === 'string' && UUID_V1.test(value.incarnation)
    ? value.incarnation : null;
}

/**
 * Captures the caller-owned replay request before the module await. Exact data
 * properties preserve the existing refusal of request/expected/manifest
 * getters or extras instead of normalizing them through object spread.
 */
function snapshotProjectSyncWriteRequest(
  value: ProjectSyncWriteRequestSnapshotV2,
): ProjectSyncWriteRequestSnapshotV2 {
  if (!isRecord(value) || !hasExactOwnDataKeys(value, PROJECT_SYNC_WRITE_REQUEST_KEYS_V2)
    || value.version !== 'project-backup-write-v2' || typeof value.projectId !== 'string'
    || typeof value.explicitCreate !== 'boolean' || !Array.isArray(value.manifest)
    || value.manifest.length > 64) throw new Error('The Cloud backup replay snapshot is malformed.');
  const expected = value.expected;
  if (expected !== null && (!isRecord(expected)
    || !hasExactOwnDataKeys(expected, PROJECT_SYNC_WRITE_EXPECTED_KEYS_V2))) {
    throw new Error('The Cloud backup replay snapshot is malformed.');
  }
  const manifest = new Array<ProjectSyncWriteRequestSnapshotV2['manifest'][number]>(value.manifest.length);
  for (let index = 0; index < value.manifest.length; index += 1) {
    if (!(index in value.manifest)) continue;
    const item = value.manifest[index];
    if (!isRecord(item) || !hasExactOwnDataKeys(item, PROJECT_SYNC_WRITE_MANIFEST_KEYS_V2)) {
      throw new Error('The Cloud backup replay snapshot is malformed.');
    }
    manifest[index] = {
      documentId: item.documentId as string,
      sha256: item.sha256 as string,
      byteLength: item.byteLength as number,
    };
  }
  return {
    version: value.version,
    projectId: value.projectId,
    expected: expected === null ? null : {
      generation: expected.generation as string,
      rev: expected.rev as number,
      exists: expected.exists as boolean,
    },
    explicitCreate: value.explicitCreate,
    manifest,
  };
}

type ProjectSyncSidecars = ReturnType<typeof import('./projectSyncSidecars').createProjectSyncSidecars>;
let projectSyncSidecarsPromise: Promise<ProjectSyncSidecars> | undefined;

/** One fixed, cached and retryable first-use import before any Cloud-sidecar transaction begins. */
function loadProjectSyncSidecars(): Promise<ProjectSyncSidecars> {
  if (projectSyncSidecarsPromise) return projectSyncSidecarsPromise;
  const loading = import('./projectSyncSidecars').then(({ createProjectSyncSidecars }) => createProjectSyncSidecars({
    transact: transactProjectRows,
    assertProjectStorable,
    projectIncarnation: tolerantProjectIncarnationV1,
    projectIncarnationKey,
    consentKey: projectSyncConsentKeyV1,
    operationKey: projectSyncOperationKeyV2,
    replayKey: projectSyncWriteReplayKeyV2,
  }));
  projectSyncSidecarsPromise = loading.catch((error) => {
    projectSyncSidecarsPromise = undefined;
    throw error;
  });
  return projectSyncSidecarsPromise;
}

function projectIncarnation(rows: ProjectRows, id: string): string | null {
  const value = rows.values.find(value => isRecord(value) && Array.isArray(value.id)
    && value.id.length === 2 && value.id[0] === 'project-incarnation-v1' && value.id[1] === id);
  if (value === undefined) return null;
  if (!isRecord(value) || typeof value.incarnation !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.incarnation)) {
    throw new Error('The project identity record is malformed.');
  }
  return value.incarnation;
}

/** Dedicated identity, preserved through edits and replaced after Delete/recreation. */
export async function readProjectIncarnationV1(id: string, expectedCreatedAt?: number): Promise<string | null> {
  return ensureProjectIncarnation(id, expectedCreatedAt, false);
}

function ensureProjectIncarnation(id: string, expectedCreatedAt: number | undefined, forDeletion: boolean): Promise<string | null> {
  return transactProjectRows((rows, store) => {
    const project = rows.projects.find(candidate => candidate.id === id)
      // The identity is a row of its own, so a project with unreadable photos can still have one.
      ?? readPartialProject(rows.values.find(value => isRecord(value) && value.id === id))
      ?? (forDeletion ? rows.unreadableLinkedProjects?.get(id) : undefined);
    if (!project || (expectedCreatedAt !== undefined && project.createdAt !== expectedCreatedAt)) return null;
    const prior = projectIncarnation(rows, id);
    if (prior !== null) return prior;
    const incarnation = crypto.randomUUID();
    store.put({ id: projectIncarnationKey(id), incarnation });
    return incarnation;
  }, undefined, false, false, { projectId: id, pictures: () => new Set() });
}

export async function readProjectSyncAuthorityV1(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncAuthorityStateV1> {
  return (await loadProjectSyncSidecars()).readAuthority(accountId, projectId);
}

export async function readProjectSyncDeleteFenceV2(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncDeleteFenceV2 | null> {
  return (await loadProjectSyncSidecars()).readDeleteFence(accountId, projectId);
}

export async function loadProjectSyncAuthoritiesForAccountV1(
  accountId: string,
): Promise<readonly ProjectSyncAuthorityStateV1[]> {
  return (await loadProjectSyncSidecars()).loadAuthorities(accountId);
}

export async function beginProjectSyncConsentV1(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncMutationResultV1> {
  return (await loadProjectSyncSidecars()).beginConsent(accountId, projectId);
}

/**
 * Reserves or reuses a durable v2 operation id before its first RPC. A write
 * must present the exact current consent fence. A remote-only delete passes no
 * fence and is admitted only when there is no local project with the same id;
 * its explicit delete action remains its authority boundary.
 */
export async function reserveProjectSyncOperationV2(
  accountId: string,
  projectId: string,
  kind: 'write' | 'delete',
  requestFingerprint: string,
  fence: ProjectSyncFenceV1 | ProjectSyncDeleteFenceV2 | null,
  writeReplay?: { readonly projectUpdatedAt: number; readonly request: ProjectSyncWriteRequestSnapshotV2 },
): Promise<ProjectSyncOperationReservationV2> {
  const fenceSnapshot = fence === null ? null : 'mode' in fence
    ? snapshotProjectSyncDeleteFence(fence)
    : snapshotProjectSyncFence(fence);
  const replaySnapshot = writeReplay === undefined ? undefined : {
    projectUpdatedAt: writeReplay.projectUpdatedAt,
    request: snapshotProjectSyncWriteRequest(writeReplay.request),
  };
  return (await loadProjectSyncSidecars()).reserveOperation(
    accountId, projectId, kind, requestFingerprint, fenceSnapshot, replaySnapshot,
  );
}

/** Removes only the exact durable operation identity observed by the caller. */
export async function clearProjectSyncOperationV2(
  projectId: string,
  accountId: string,
  operationId: string,
): Promise<boolean> {
  return (await loadProjectSyncSidecars()).clearOperation(projectId, accountId, operationId);
}

/** Reads the exact durable begin request for an unchanged current-account write. */
export async function readProjectSyncWriteReplayV2(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncWriteReplayV2 | null> {
  return (await loadProjectSyncSidecars()).readWriteReplay(accountId, projectId);
}

/** Reads only the current account's exact durable v2 operation identity. */
export async function readProjectSyncOperationV2(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncOperationV2 | null> {
  return (await loadProjectSyncSidecars()).readOperation(accountId, projectId);
}

export async function disableProjectSyncConsentV1(
  fence: ProjectSyncFenceV1,
  nextSync: LibraryProjectSyncMeta,
): Promise<ProjectSyncMutationResultV1> {
  const fenceSnapshot = snapshotProjectSyncFence(fence);
  const nextSyncSnapshot = snapshotProjectSyncMeta(nextSync) as LibraryProjectSyncMeta;
  return (await loadProjectSyncSidecars()).disableConsent(fenceSnapshot, nextSyncSnapshot);
}

/** Publishes delete progress only under the exact disabled-consent postimage. */
export async function commitDisabledProjectSyncMetaIfCurrentV2(
  fence: ProjectSyncDeleteFenceV2,
  nextSync: LibraryProjectSyncMeta,
): Promise<ProjectSyncMutationResultV1> {
  const fenceSnapshot = snapshotProjectSyncDeleteFence(fence);
  const nextSyncSnapshot = snapshotProjectSyncMeta(nextSync) as LibraryProjectSyncMeta;
  return (await loadProjectSyncSidecars()).commitDisabledMeta(fenceSnapshot, nextSyncSnapshot);
}

export async function commitProjectSyncMetaIfCurrentV1(
  fence: ProjectSyncFenceV1,
  nextSync: LibraryProjectSyncMeta,
): Promise<ProjectSyncMutationResultV1> {
  const fenceSnapshot = snapshotProjectSyncFence(fence);
  const nextSyncSnapshot = snapshotProjectSyncMeta(nextSync) as LibraryProjectSyncMeta;
  return (await loadProjectSyncSidecars()).commitMeta(fenceSnapshot, nextSyncSnapshot);
}

export async function adoptRemoteProjectIfCurrentV1(
  fence: ProjectSyncFenceV1,
  buildNext: (fresh: LibraryProject) => LibraryProject,
  now = Date.now(),
): Promise<ProjectSyncMutationResultV1> {
  const fenceSnapshot = snapshotProjectSyncFence(fence);
  const sidecars = await loadProjectSyncSidecars();
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
    const admission = sidecars.admitAdoption(rows, fenceSnapshot);
    if ('status' in admission) return admission;
    const { project, authority } = admission;
    const next = buildNext(project);
    if (next.id !== fenceSnapshot.projectId) throw new Error('A remote project adoption cannot change the project id.');
    assertProjectStorable(next);
    const beforeIds = collectProjectTileIds(project);
    const afterIds = collectProjectTileIds(next);
    const added = new Set([...afterIds].filter((id) => !beforeIds.has(id)));
    const dropped = new Set([...beforeIds].filter((id) => !afterIds.has(id)));
    assertCanAddTileReferences(added, rows.maintenance);
    const projectsAfter = replaceProjectInRows(rows.projects, next);
    store.put(next);
    cancelMaintenanceForReferences(store, afterIds);
    journalDroppedTiles(store, rows, dropped, collectProjectsTileIds(projectsAfter, rows.unreadableLinkedTileIds), 'project-replace', now);
    return { status: 'changed', project: next, authority };
  }));
}

export async function installRemoteProjectLocalOnlyV1(
  project: LibraryProject,
): Promise<ProjectSyncMutationResultV1> {
  const localOnly = { ...project };
  delete localOnly.sync;
  assertProjectStorable(localOnly);
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
    const existing = rows.projects.find((candidate) => candidate.id === project.id);
    if (existing) return { status: 'conflict', project: existing, reason: 'project-changed' };
    const afterIds = collectProjectTileIds(localOnly);
    assertCanAddTileReferences(afterIds, rows.maintenance);
    store.put(localOnly);
    store.put({ id: projectIncarnationKey(project.id), incarnation: crypto.randomUUID() });
    store.delete(projectSyncConsentKeyV1(project.id));
    store.delete(projectSyncOperationKeyV2(project.id));
    store.delete(projectSyncWriteReplayKeyV2(project.id));
    cancelMaintenanceForReferences(store, afterIds);
    return { status: 'changed', project: localOnly, authority: null };
  }));
}

export async function clearProjectSyncConsentsV1(accountId?: string): Promise<{
  readonly complete: boolean;
  readonly changedProjects: readonly LibraryProject[];
}> {
  return (await loadProjectSyncSidecars()).clearConsents(accountId);
}

/** The project is durably deleted; only its exact captured sidecar cleanup remains. */
export class ProjectDeletionCleanupPendingError extends Error {
  constructor(readonly project: LibraryProject, readonly operationId: string, readonly cleanupCause: unknown) {
    super('The project was deleted, but local series cleanup needs a retry.');
    this.name = 'ProjectDeletionCleanupPendingError';
  }
}

/** Content-free pending cleanup inventory for reopening and explicit Retry UI. */
export async function loadPendingProjectSeriesCleanupV1(): Promise<readonly {
  operationId: string; projectId: string | null;
}[]> {
  const values = await runStore(PROJECTS_STORE, 'readonly', store => store.getAll(IDBKeyRange.bound(['series-cleanup-v1'], ['series-cleanup-v1', []])));
  const markers = (values as unknown[]).filter(value => isRecord(value) && Array.isArray(value.id) && value.id.length === 2);
  if (markers.length === 0) return [];
  return (await loadLibraryMaintenance()).inspectPendingSeriesCleanup(markers);
}

export interface TileDeletionClaim {
  tileDocumentId: string;
  fence: number;
  leaseOwner: string;
  expiresAt: number;
  reason: TileMaintenanceReason;
  attemptCount: number;
}

export interface TileIntegrityReconcileReport {
  referencedTileIds: string[];
  missingReferencedTileIds: string[];
  orphanTileIds: string[];
  corruptMaintenanceRecords: number;
}

const TILE_MAINTENANCE_KEYS = () => IDBKeyRange.bound(TILE_MAINTENANCE_ID_PREFIX, `${TILE_MAINTENANCE_ID_PREFIX}\uffff`);
/** Due reservations looked at in one transaction; those in use are dropped, so a later pass meets the next ones. */
const RESERVATIONS_PER_PASS = 50;

function transactReservations<T>(due: (records: readonly TileMaintenanceRecord[]) => readonly TileMaintenanceRecord[],
  action: (due: readonly TileMaintenanceRecord[], referenced: ReadonlySet<string>, store: IDBObjectStore) => T): Promise<T> {
  requireIdb('maintain Library snapshot reservations');
  return libraryDb.transact([PROJECTS_STORE, PROJECT_PICTURES_STORE], 'readwrite', async tx => {
    const store = tx.objectStore(PROJECTS_STORE);
    const values = await idbRequestResult<unknown[]>(store.getAll(TILE_MAINTENANCE_KEYS()), 'Failed to read Library snapshot reservations.');
    const first = due([...classifyProjectRows(values).maintenance.values()]).slice(0, RESERVATIONS_PER_PASS);
    const { usedElsewhere } = await readProjectPart(tx, { pictures: () => new Set(first.map(record => record.tileDocumentId)) });
    return action(first, usedElsewhere, store);
  });
}

type LibraryMaintenance = ReturnType<typeof import('./libraryMaintenance').createLibraryMaintenance>;
let libraryMaintenance: LibraryMaintenance | undefined;
async function loadLibraryMaintenance(): Promise<LibraryMaintenance> {
  if (libraryMaintenance) return libraryMaintenance;
  const { createLibraryMaintenance } = await import('./libraryMaintenance');
  libraryMaintenance = createLibraryMaintenance({
    transact: (action, deleteCreativeProjectId, part) => withTileIntegrityLock(() => transactProjectRows(action, deleteCreativeProjectId, false, false, part)),
    transactReservations: (due, action) => withTileIntegrityLock(() => transactReservations(due, action)),
    storedRowPictures, relistProjectPictures,
    readRows: () => runStore<unknown[]>(PROJECTS_STORE, 'readonly', store => store.getAll()),
    openLibrary: openDb,
    deleteCleanupMarker: async operationId => { await runStore(PROJECTS_STORE, 'readwrite', store => store.delete(seriesCleanupKey(operationId))); },
    projectIncarnation, projectForWrite: projectRowForWrite, readProjectIncarnation: id => ensureProjectIncarnation(id, undefined, true), projectIncarnationKey,
    projectSyncConsentKey: projectSyncConsentKeyV1, projectSyncOperationKey: projectSyncOperationKeyV2,
    projectSyncWriteReplayKey: projectSyncWriteReplayKeyV2,
    seriesCleanupKey,
    jsonBytes: creativeContinuityJsonBytes,
    assertProjectStorable,
    assertCanAddTileReferences,
    cancelMaintenanceForReferences,
    journalDroppedTiles,
    pendingError: (project, operationId, cause) => new ProjectDeletionCleanupPendingError(project, operationId, cause),
  });
  return libraryMaintenance;
}

export async function retryPendingProjectSeriesCleanupV1(operationIds?: readonly string[]): Promise<{
  completed: number; pending: number; failures: readonly { operationId: string; cause: unknown }[];
}> {
  return (await loadLibraryMaintenance()).retryPendingProjectSeriesCleanupV1(operationIds);
}

export async function deleteProjectWithTileIntegrity(
  id: string,
  now = Date.now(),
  expectedIncarnation?: string,
  requireDeleted = false,
  expectedDeletedAt?: number,
): Promise<LibraryProject | null> {
  return (await loadLibraryMaintenance()).deleteProjectWithTileIntegrity(id, now, expectedIncarnation, requireDeleted, expectedDeletedAt);
}

export async function removeProjectDocumentWithTileIntegrity(
  projectId: string,
  documentId: string,
  updatedAt: number,
  now = Date.now(),
  guard?: ProjectDocumentRemovalGuard,
): Promise<ProjectMutationResult> {
  return (await loadLibraryMaintenance()).removeProjectDocumentWithTileIntegrity(projectId, documentId, updatedAt, now, guard);
}

export async function removeProjectDocumentsWithTileIntegrity(
  projectId: string,
  documentIds: readonly string[],
  updatedAt: number,
  now = Date.now(),
  guards?: ReadonlyMap<string, ProjectDocumentRemovalGuard> | ProjectDocumentRemovalGuard,
  pixelsStay?: number,
): Promise<ProjectBatchRemovalResult> {
  return (await loadLibraryMaintenance()).removeProjectDocumentsWithTileIntegrity(projectId, documentIds, updatedAt, now, guards, pixelsStay);
}

/**
 * Leases one due, durably unreferenced tile. The durable reference scan and
 * fence increment happen in the same transaction as the lease write.
 */
export async function claimTileDeletion(leaseOwner: string, now = Date.now()): Promise<TileDeletionClaim | null> {
  if (!leaseOwner) throw new Error('A tile deletion claim requires a lease owner.');
  // Fresh Hub hydration must not fetch maintenance code for an empty inventory.
  if (!libraryMaintenance && await runStore(PROJECTS_STORE, 'readonly', store => store.count(TILE_MAINTENANCE_KEYS())) === 0) return null;
  return (await loadLibraryMaintenance()).claimTileDeletion(leaseOwner, now);
}

export async function completeTileDeletion(tileDocumentId: string, fence: number): Promise<boolean> {
  return (await loadLibraryMaintenance()).completeTileDeletion(tileDocumentId, fence);
}

export async function failTileDeletion(tileDocumentId: string, fence: number, now = Date.now()): Promise<boolean> {
  return (await loadLibraryMaintenance()).failTileDeletion(tileDocumentId, fence, now);
}

export async function releaseRemovedTiles(deleteNow: (tileDocumentIds: readonly string[]) => Promise<void>, most: number, only?: ReadonlySet<string>): Promise<number> {
  return (await loadLibraryMaintenance()).releaseRemovedTiles(deleteNow, most, only);
}

export async function putBackTakenOutDocuments(projectId: string, refs: readonly LibraryDocumentRef[]): Promise<ProjectMutationResult | null> {
  return (await loadLibraryMaintenance()).putBackTakenOutDocuments(projectId, refs, Date.now());
}

/** A deleted project's leftovers wait to be removed (`projectLeftovers.ts`), which only the full check finishes. */
const isProjectRemoval = (value: unknown) => isRecord(value) && Array.isArray(value.id) && value.id[0] === 'project-removal-v1';

/**
 * Reconciles physical inventory against authoritative metadata. Missing
 * referenced tiles are reported only; they are never turned into deletions.
 * Legacy orphans need two observations and the 24-hour grace before claim.
 */
export async function reconcileTileIntegrity(physicalTileIds: readonly string[], now = Date.now()): Promise<TileIntegrityReconcileReport> {
  // The fast path observes the same authoritative row transaction as a full reconciliation.
  if (!libraryMaintenance && physicalTileIds.length === 0) {
    const empty = await withTileIntegrityLock(() => transactProjectRows(rows => rows.maintenance.size === 0 && collectProjectsTileIds(rows.projects, rows.unreadableLinkedTileIds).size === 0 && !rows.values.some(isProjectRemoval)
      ? { referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: rows.corruptMaintenanceCount } : null));
    if (empty) return empty;
  }
  return (await loadLibraryMaintenance()).reconcileTileIntegrity(physicalTileIds, now);
}

/** Diagnostic loader; malformed tagged rows are intentionally excluded. */
export async function loadTileMaintenanceRecords(): Promise<TileMaintenanceRecord[]> {
  requireIdb('load tile maintenance records');
  const values = await runStore<unknown[]>(PROJECTS_STORE, 'readonly', (store) => store.getAll(TILE_MAINTENANCE_KEYS()));
  return [...classifyProjectRows(values).maintenance.values()]
    .sort((a, b) => a.tileDocumentId.localeCompare(b.tileDocumentId));
}

// --- Recent assets -----------------------------------------------------------

/**
 * Inserts or replaces a recent-asset side-table record and prunes to
 * `MAX_RECENT_ASSETS` (oldest `updatedAt` evicted first) in the same write.
 * Throws on malformed input or an oversized thumbnail; a rejected save stores nothing.
 */
// ── 7. Recent Asset Persistence ───────────────────────────────────────────────

export async function saveRecentAsset(asset: RecentAsset): Promise<void> {
  assertRecentAssetStorable(asset);

  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot persist recent asset.');
  }

  // One transaction, so the save and its eviction commit or roll back together
  // and another tab's save cannot land between this read and these deletes.
  await enqueueLibraryMutation(() => libraryDb.transact(RECENT_ASSETS_STORE, 'readwrite', async (tx) => {
    const store = tx.objectStore(RECENT_ASSETS_STORE);
    store.put(asset);
    const existing = await idbRequestResult<unknown[]>(store.getAll(), 'Library store operation failed.');
    const valid = existing.filter(isRecentAsset);

    if (valid.length <= MAX_RECENT_ASSETS) {
      return;
    }

    // Evict the oldest entries beyond the residency cap. Ties break on id so the
    // eviction is deterministic under concurrent writes.
    const doomed = [...valid]
      .sort((a, b) => (a.updatedAt - b.updatedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, valid.length - MAX_RECENT_ASSETS);

    for (const victim of doomed) {
      store.delete(victim.id);
    }
  }));
}

/** Loads every valid recent asset, newest-touched first. Corrupt records are skipped. */
async function loadRecentAssetsFromStorage(): Promise<RecentAsset[]> {
  if (!idbAvailable()) {
    throw libraryStorageUnavailable('recent Library assets cannot be loaded');
  }

  await libraryMutationQueue;
  const values = await runStore<unknown[]>(RECENT_ASSETS_STORE, 'readonly', (store) => store.getAll());
  return values.filter(isRecentAsset).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Loads every valid recent asset for Library hydration; storage failures propagate. */
export async function loadRecentAssetsStrict(): Promise<RecentAsset[]> {
  return loadRecentAssetsFromStorage();
}

/**
 * Empties the recent-asset side table: the thumbnails and the re-grantable
 * `FileSystemFileHandle`s captured alongside the localStorage MRU list. Saved
 * projects live in a different store and are untouched.
 *
 * Returns whether the store is now known-empty. A privacy erase reports an
 * incomplete wipe rather than implying handles are gone when they may not be;
 * "no IndexedDB at all" counts as clear, because nothing was ever written.
 */
export async function clearRecentAssets(): Promise<boolean> {
  if (!idbAvailable()) {
    return true;
  }

  try {
    await enqueueLibraryMutation(() => runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.clear()));
    return true;
  } catch {
    return false;
  }
}

/** Deletes one entry's thumbnail and saved file access. Returns whether they are known to be gone, as clearRecentAssets does. */
export async function deleteRecentAsset(id: string): Promise<boolean> {
  if (!idbAvailable()) {
    return true;
  }

  try {
    await enqueueLibraryMutation(() => runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.delete(id)));
    return true;
  } catch {
    return false;
  }
}

// --- Provider keys (ADR 0046 BYO-key side table) -----------------------------

/**
 * The BYO-key side table's only door onto this module's connection plumbing.
 *
 * Deliberately narrow rather than a general `runStore` export: `providerKeyStore.ts`
 * owns the record shape, the validation, and the rule that a key value is never
 * logged or thrown, while this module keeps sole ownership of the
 * open-with-timeout / `onblocked` race handling. Handing out a store-name
 * parameter would also hand out a second, unvalidated door onto `projects`.
 */
// ── 8. Provider Key Access ────────────────────────────────────────────────────

export function runProviderKeyStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  requireIdb('reach the provider-key store');
  return runStore(PROVIDER_KEYS_STORE, mode, work);
}
