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

import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';
import { SHARED_IMAGE_QUOTA_STORE, deleteProjectImageSetRows } from './sharedImageQuota';
import { IMAGE_COLLECTION_STORE_NAMES, deleteProjectImageCollectionRows, type ImageCollectionRows, type ImageCollectionStores } from './imageCollectionSchema';
import { collectionRows, collectionStores, type ImageCollectionTransaction } from './imageCollectionTransactions';
import { publishLibraryChangeOnCommit } from './libraryNotifications';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';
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
  hasProjectFileHandleBundle, hasStoredFileHandleSlot,
  projectWithoutReadableLinks, restoreProjectFileHandles, splitProjectFileHandles,
} from './projectFileHandles';
import type { RecentFileKind } from '@/lib/recent/recent';
import { PROJECT_COLOR_TAG_SET } from '@/model/projectColorTags';
import { isValidImportedSnapshotProvenance, isValidPhotoReplacement } from './projectPhotoHead';
import type { ProjectNameReservation } from './projectNames';

import type {
  LibraryCaptureMetadata,
  LibraryDocumentProductMetadata,
  LibraryDocumentRef,
  LibraryDocumentSource,
  LibraryDocumentVersion,
  LibraryProductFamilyOverride,
  LibraryProject,
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
  LibraryProjectSyncMeta,
  RecentAsset,
  SnapshotFidelity,
  StoredLibraryDocumentRef,
} from './types';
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

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Schema and Storage Limits            — Stores, versions, byte caps, and project vocabularies define the local Library boundary.
//   2. Connection and Mutation Queue        — IndexedDB opening, transactions, serialization, and byte counts share connection state.
//   3. Project Validation and Row Transactions — Record admission and cross-tab row mutation preserve project invariants.
//   4. Tile Integrity Primitives            — Reference claims, journals, maintenance, and replacement share tile ownership rules.
//   5. Project CRUD and Versioning          — Project writes, document membership, remote materialization, and versions stay transactional.
//   6. Project Loads, Deletion, and Maintenance — Eager reads/fences compose deferred local maintenance through private ports.
//   7. Recent Asset Persistence             — Recents keep their bounded non-JSON side-table lifecycle in this database.
//   8. Provider Key Access and Record Guards — Store access and strict legacy-record decoders close the durable data boundary.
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
// An installed database cannot be reopened by an earlier-version editor.
const DB_VERSION = 11;
const PROJECTS_STORE = 'projects';
const PROJECT_ROW_STORES = [PROJECTS_STORE, DOCUMENT_THUMBNAILS_STORE, PROJECT_FILE_HANDLES_STORE];
const PROJECT_STORAGE_REVISION_INDEX = 'byStorageRevision';
const CREATIVE_EXAMPLES_STORE = 'creativeExamples';
const CREATIVE_CONTINUITY_STORE = 'creativeContinuity';
const IMAGE_METHODS_STORE = 'imageMethods';
const RECENT_ASSETS_STORE = 'recentAssets';
const PROVIDER_KEYS_STORE = 'providerKeys';
const KEY_PATH = 'id';

/** Preview data URL cap, mirrored in `types.ts` doc comments. */
export const MAX_LIBRARY_THUMBNAIL_BYTES = 48 * 1024;
/**
 * Per-project stored-row cap. Thumbnails live in their own store and do not
 * count; handles are excluded. Sized so the supported maximum of photos, each
 * with capture facts, measurements and a few saved versions, still fits.
 */
export const MAX_LIBRARY_PROJECT_BYTES = 16 * 1024 * 1024;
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
/** The refusal for a stored row over its byte cap. */
export const LIBRARY_PROJECT_BYTES_MESSAGE = 'Library project metadata exceeds the storage budget.';
/** Hard cap on a project's free-form `notes` field. */
export const MAX_LIBRARY_PROJECT_NOTES_CHARS = 10_000;
/** Hard cap on the standing brief's objective. */
export const MAX_PROJECT_BRIEF_OBJECTIVE_CHARS = 400;
/** Hard cap on each standing-brief list entry. */
export const MAX_PROJECT_BRIEF_LINE_CHARS = 240;
/** Hard cap on entries in each standing-brief list. */
export const MAX_PROJECT_BRIEF_LINES = 6;
/** Hard cap on one settled-decision note. */
export const MAX_PROJECT_DECISION_NOTE_CHARS = 160;
/** Hard cap on settled decisions retained per project. */
export const MAX_LIBRARY_PROJECT_DECISIONS = 24;
/** Residency cap for the recent-asset side-table. */
export const MAX_RECENT_ASSETS = 24;
/** Cap on unpinned auto-retained per-document versions; pinned versions are kept forever. */
export const MAX_DOCUMENT_VERSIONS = 20;
/**
 * Load-guard cap on a stored EXIF `make`/`model` string (IMP17). Deliberately
 * looser than the parser's own 64-byte write cap, and deliberately declared here
 * rather than imported from `captureMetadata.ts`: this module is reachable from
 * the eager entry chunk, and a runtime import would drag the parser out of the
 * lazy ingest chunk it is required to stay in. Looser also means a future parser
 * tweak can never retroactively invalidate records already on disk.
 */
const MAX_CAPTURE_STRING_CHARS = 128;
/** Load-guard caps on stored CSV product identity fields, kept inline so eager Library code never imports the lazy matcher. */
export const MAX_PRODUCT_SKU_CHARS = 128;
export const MAX_PRODUCT_HANDLE_CHARS = 256;
export const MAX_PRODUCT_TITLE_CHARS = 256;
export const MAX_PRODUCT_IMAGE_POSITION = 9_999;
const PRODUCT_METADATA_KEYS = new Set(['sku', 'handle', 'title', 'imagePosition']);
/** Write-guard cap on a manual product-family id or display label. */
const MAX_PRODUCT_FAMILY_CHARS = 240;
const PRODUCT_FAMILY_OVERRIDE_STORAGE_ERROR = 'Cannot store a malformed product family override.';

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

const libraryDb = createIndexedDbEnvelope({
  databaseName: DB_NAME,
  version: DB_VERSION,
  upgrade: (db, tx) => {
      const projects = db.objectStoreNames.contains(PROJECTS_STORE)
        ? tx!.objectStore(PROJECTS_STORE)
        : db.createObjectStore(PROJECTS_STORE, { keyPath: KEY_PATH });
      if (!projects.indexNames.contains(PROJECT_STORAGE_REVISION_INDEX)) {
        projects.createIndex(PROJECT_STORAGE_REVISION_INDEX, ['id', 'storageRevision']);
      }

      if (!db.objectStoreNames.contains(RECENT_ASSETS_STORE)) {
        db.createObjectStore(RECENT_ASSETS_STORE, { keyPath: KEY_PATH });
      }

      if (!db.objectStoreNames.contains(PROVIDER_KEYS_STORE)) {
        db.createObjectStore(PROVIDER_KEYS_STORE, { keyPath: KEY_PATH });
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
      if (!db.objectStoreNames.contains(SHARED_IMAGE_QUOTA_STORE)) {
        db.createObjectStore(SHARED_IMAGE_QUOTA_STORE, { keyPath: KEY_PATH });
      }
      for (const name of IMAGE_COLLECTION_STORE_NAMES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: KEY_PATH });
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
  },
  messages: LIBRARY_DB_MESSAGES,
});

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

// --- Byte-budget validation --------------------------------------------------

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/**
 * Serialized metadata size of a project. Thumbnails count against the budget;
 * file handles are replaced with a placeholder because IndexedDB structure-clones
 * them independently (and they are not JSON-serializable). Exported for the IMP7
 * analytics strip, which reports this same figure as the project's metadata bytes.
 */
// ── 3. Project Validation and Row Transactions ────────────────────────────────

export function projectMetadataBytes(project: LibraryProject): number {
  const serializable = {
    ...project,
    documents: project.documents.map((doc) => ({
      ...doc,
      source: doc.source.kind === 'handle' ? { kind: 'handle' } : doc.source,
      originalHandle: undefined,
    })),
  };

  return utf8ByteLength(JSON.stringify(serializable));
}

/** Throws if a project fails a shape or byte-budget invariant. */
function assertProjectStorable(project: LibraryProject): void {
  // Distinct-message checks run first so a valid-string-but-too-long notes field
  // or an out-of-set color tag reports the specific reason rather than being
  // swallowed by the generic `isLibraryProject` rejection below.
  if (typeof project.notes === 'string' && project.notes.length > MAX_LIBRARY_PROJECT_NOTES_CHARS) {
    throw new Error(`Library project notes exceed the ${MAX_LIBRARY_PROJECT_NOTES_CHARS}-character cap.`);
  }

  if (project.colorTag !== undefined && !PROJECT_COLOR_TAG_SET.has(project.colorTag)) {
    throw new Error(`Library project color tag "${String(project.colorTag)}" is not one of the eight allowed swatches.`);
  }

  const structuredMetadataError = projectBriefStorageError(project.brief)
    ?? projectDecisionsStorageError(project.decisions);
  if (structuredMetadataError) throw new Error(structuredMetadataError);

  if (!isNonEmptyString(project.id) || isReservedLibraryProjectId(project.id) || !isLibraryProject(project)) {
    throw new Error('Cannot store a malformed library project.');
  }

  for (const doc of project.documents) {
    if (!hasValidLoadedProduct(doc) || !hasValidStorableReplacedSource(doc) || !hasValidStorableSourceByteHashes(doc) || !hasValidStorableImportedSnapshot(doc)) {
      throw new Error('Cannot store a malformed library project.');
    }
    if (!hasValidStorableProductFamily(doc)) {
      throw new Error(PRODUCT_FAMILY_OVERRIDE_STORAGE_ERROR);
    }
    if (typeof doc.thumbnail === 'string' && utf8ByteLength(doc.thumbnail) > MAX_LIBRARY_THUMBNAIL_BYTES) {
      throw new Error(`Library document "${doc.title}" thumbnail exceeds the ${MAX_LIBRARY_THUMBNAIL_BYTES}-byte cap.`);
    }
  }

  // An early, friendly check; the row actually written is measured again after
  // its thumbnails are split off (see `splitProjectRow`). The photo limit is
  // applied there too, to growth only, so an older project above it can still
  // be edited and reduced.
  if (projectMetadataBytes({ ...project, documents: project.documents.map((doc) => ({ ...doc, thumbnail: null })) }) > MAX_LIBRARY_PROJECT_BYTES) {
    throw new Error(LIBRARY_PROJECT_BYTES_MESSAGE);
  }
}

/** Throws if a recent asset fails a shape or byte-budget invariant. */
function assertRecentAssetStorable(asset: RecentAsset): void {
  if (!isRecentAsset(asset)) {
    throw new Error('Cannot store a malformed recent asset.');
  }

  if (typeof asset.thumbnail === 'string' && utf8ByteLength(asset.thumbnail) > MAX_LIBRARY_THUMBNAIL_BYTES) {
    throw new Error(`Recent asset "${asset.id}" thumbnail exceeds the ${MAX_LIBRARY_THUMBNAIL_BYTES}-byte cap.`);
  }
}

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
  maintenance: Map<string, TileMaintenanceRecord>;
  corruptMaintenanceCount: number;
}

function hasValidLoadedProduct(doc: LibraryDocumentRef): boolean {
  if (!('product' in doc)) return true;
  const descriptor = Object.getOwnPropertyDescriptor(doc, 'product');
  return Boolean(descriptor?.enumerable && 'value' in descriptor && isValidProductMetadata(descriptor.value));
}

function hasValidLoadedProductFamily(doc: LibraryDocumentRef): boolean {
  if (!('productFamily' in doc)) return true;
  const descriptor = Object.getOwnPropertyDescriptor(doc, 'productFamily');
  return Boolean(descriptor?.enumerable && 'value' in descriptor && isProductFamilyOverride(descriptor.value));
}

const SOURCE_BYTE_HASH_PATTERN = /^[0-9a-f]{64}$/u;

function isValidSourceByteHash(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_BYTE_HASH_PATTERN.test(value);
}

function hasValidLoadedSourceByteHash(entry: { readonly sourceByteHash?: unknown }): boolean {
  if (!('sourceByteHash' in entry)) return true;
  const descriptor = Object.getOwnPropertyDescriptor(entry, 'sourceByteHash');
  return Boolean(descriptor?.enumerable && 'value' in descriptor && isValidSourceByteHash(descriptor.value));
}

function hasValidStorableSourceByteHash(entry: { readonly sourceByteHash?: unknown }): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(entry, 'sourceByteHash');
  if (!descriptor) return !('sourceByteHash' in entry);
  if (!descriptor.enumerable || !('value' in descriptor)) return false;
  return descriptor.value === undefined || isValidSourceByteHash(descriptor.value);
}

function hasValidStorableSourceByteHashes(doc: LibraryDocumentRef): boolean {
  if (!hasValidStorableSourceByteHash(doc)) return false;
  return !doc.versions || doc.versions.every(hasValidStorableSourceByteHash);
}

function hasValidLoadedReplacedSource(doc: LibraryDocumentRef): boolean {
  if (!('replacedSource' in doc)) return true;
  const descriptor = Object.getOwnPropertyDescriptor(doc, 'replacedSource');
  return Boolean(descriptor?.enumerable && 'value' in descriptor && isValidPhotoReplacement(descriptor.value));
}

function hasValidLoadedImportedSnapshot(doc: LibraryDocumentRef): boolean {
  if (!('importedSnapshot' in doc)) return true;
  const descriptor = Object.getOwnPropertyDescriptor(doc, 'importedSnapshot');
  return Boolean(descriptor?.enumerable && 'value' in descriptor && isValidImportedSnapshotProvenance(descriptor.value));
}

function hasValidStorableImportedSnapshot(doc: LibraryDocumentRef): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(doc, 'importedSnapshot');
  if (!descriptor) return !('importedSnapshot' in doc);
  if (!descriptor.enumerable || !('value' in descriptor)) return false;
  return descriptor.value === undefined || isValidImportedSnapshotProvenance(descriptor.value);
}

function sanitizeLoadedDocument(doc: LibraryDocumentRef): LibraryDocumentRef {
  const validProduct = hasValidLoadedProduct(doc);
  const validProductFamily = hasValidLoadedProductFamily(doc);
  const validReplacedSource = hasValidLoadedReplacedSource(doc);
  const validSourceByteHash = hasValidLoadedSourceByteHash(doc);
  const validImportedSnapshot = hasValidLoadedImportedSnapshot(doc);
  const hasInvalidVersionHash = Boolean(doc.versions?.some(version => !hasValidLoadedSourceByteHash(version)));
  if (validProduct && validProductFamily && validReplacedSource && validSourceByteHash && validImportedSnapshot && !hasInvalidVersionHash) return doc;
  const {
    product: _ignoredProduct,
    productFamily: _ignoredFamily,
    replacedSource: _ignoredReplacedSource,
    sourceByteHash: _ignoredSourceByteHash,
    importedSnapshot: _ignoredImportedSnapshot,
    ...rest
  } = doc;
  const sanitizedVersions = hasInvalidVersionHash && doc.versions
    ? doc.versions.map((version): LibraryDocumentVersion => {
        if (hasValidLoadedSourceByteHash(version)) return version;
        const { sourceByteHash: _ignoredVersionHash, ...keptVersion } = version;
        return keptVersion;
      })
    : doc.versions;
  return {
    ...rest,
    ...(sanitizedVersions !== undefined ? { versions: sanitizedVersions } : {}),
    ...(validProduct && doc.product !== undefined ? { product: doc.product } : {}),
    ...(validProductFamily && doc.productFamily !== undefined ? { productFamily: doc.productFamily } : {}),
    ...(validReplacedSource && doc.replacedSource !== undefined ? { replacedSource: doc.replacedSource } : {}),
    ...(validSourceByteHash && doc.sourceByteHash !== undefined ? { sourceByteHash: doc.sourceByteHash } : {}),
    ...(validImportedSnapshot && doc.importedSnapshot !== undefined ? { importedSnapshot: doc.importedSnapshot } : {}),
  };
}

function withoutProjectStorageRevision(project: LibraryProject): LibraryProject {
  if (!('storageRevision' in project)) return project;
  const { storageRevision: _revision, ...rest } = project;
  return rest;
}

/**
 * Strips any stored `product`, `productFamily`, or `replacedSource` entry that
 * fails its closed-key and bounds contract from the in-memory projection without
 * rewriting storage on read, so malformed optional metadata never hides a project,
 * blocks a mutation, or drops tile references.
 */
function sanitizeLoadedProject(row: LibraryProject): LibraryProject {
  const project = withoutProjectStorageRevision(row);
  let changed = false;
  const documents = project.documents.map((doc) => {
    const next = sanitizeLoadedDocument(doc);
    if (next !== doc) changed = true;
    return next;
  });
  return changed ? { ...project, documents } : project;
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

function classifyProjectRows(values: readonly unknown[]): ProjectRows {
  const projects: LibraryProject[] = [];
  const maintenance = new Map<string, TileMaintenanceRecord>();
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
    if (typeof id === 'string' && isReservedLibraryProjectId(id)) corruptMaintenanceCount += 1;
  }
  return { projects, maintenance, corruptMaintenanceCount, values };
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

type ProjectStorageIdentity = { readonly revision: string; readonly fileHandlesRevision?: string };
const projectWriteRevisions = new WeakMap<IDBRequest<IDBValidKey>, ProjectStorageIdentity>();
const committedProjectRevisions = new WeakMap<LibraryProject, ProjectStorageIdentity>();

/** Project rows write and remove their companion records atomically. Other records pass straight through. */
function projectRowStore(tx: IDBTransaction, store: IDBObjectStore, projects: readonly LibraryProject[], blocked: ReadonlyMap<string, LibraryProject>): IDBObjectStore {
  const write = (method: 'put' | 'add') => (value: unknown, key?: IDBValidKey): IDBRequest<IDBValidKey> => {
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
    if (typeof key === 'string' && !isReservedLibraryProjectId(key)) {
      deleteProjectThumbnails(tx, key);
      deleteProjectFileHandles(tx, key);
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

/** Tile provisioning needs reference identities and maintenance rows, never live links or thumbnails. */
function transactTileProvisioning<T>(work: (rows: ProjectRows, store: IDBObjectStore) => T): Promise<T> {
  requireIdb('maintain Library snapshot reservations');
  return libraryDb.transact(PROJECTS_STORE, 'readwrite', async tx => {
    const store = tx.objectStore(PROJECTS_STORE);
    const values: unknown[] = await idbRequestResult(store.getAll(), 'Failed to scan Library snapshot reservations.');
    return work(classifyProjectRows(values), store);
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
  const unreadableTileIds = new Set<string>();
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

/** Runs one authoritative read-all/write transaction against the v2 projects store. */
async function transactProjectRows<T>(
  work: (rows: ProjectRows, store: IDBObjectStore, tx: IDBTransaction) => T,
  deleteCreativeProjectId?: string,
  readContext = false,
  writeMethodSettlement = false,
): Promise<T> {
  requireIdb('maintain Library projects');
  const stores = deleteCreativeProjectId === undefined && !readContext
    ? [...PROJECT_ROW_STORES, ...(writeMethodSettlement ? [IMAGE_METHODS_STORE] : [])]
    : [...PROJECT_ROW_STORES, CREATIVE_EXAMPLES_STORE, CREATIVE_CONTINUITY_STORE, IMAGE_METHODS_STORE, SHARED_IMAGE_QUOTA_STORE, ...IMAGE_COLLECTION_STORE_NAMES];
  return libraryDb.transact(stores, 'readwrite', async (tx) => {
    const store = tx.objectStore(PROJECTS_STORE);
    const projectRows = idbRequestResult(store.getAll(), 'Failed to scan Library project rows.');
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
    const [values, creativeValues, continuityValues, priorLifecycle] = await Promise.all([
      projectRows,
      creativeRows,
      continuityRows,
      lifecycleRow,
      creativeCleanup,
      continuityCleanup,
      methodCleanup,
      imageCleanup,
    ]);
    const { rows, unreadable } = await scannedProjectRows(tx, values as unknown[], deleteCreativeProjectId);
    if (readContext) {
      rows.creativeExamples = creativeValues;
      rows.creativeContinuity = continuityValues;
    }
    const result = work(rows, projectRowStore(tx, store, rows.projects, unreadable), tx);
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

type ImageMethodRowFamily = 'recipe' | 'role';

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
    return null;
  } catch { return null; }
}

/** Method rows use a project-bound primary key so deletion does not trust mutable row fields. */
export function imageMethodProjectId(key: IDBValidKey): string | null {
  return imageMethodKeyOwner(key)?.projectId ?? null;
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
    await Promise.all(projectIds.map(async projectId => {
      const rows: unknown[] = await idbRequestResult(store.getAll(imageMethodProjectRange(projectId)), 'Failed to read saved look names.');
      const latest = new Map<string, ProjectLookLabel & { version: number }>();
      for (const row of rows) {
        if (!isRecord(row) || row.projectId !== projectId || !isRecord(row.version) || !isRecord(row.evidence)) continue;
        const { methodId, version, definition, contentDigest } = row.version;
        if (typeof methodId !== 'string' || typeof version !== 'number' || !Number.isSafeInteger(version)
          || typeof contentDigest !== 'string' || row.id !== JSON.stringify(['image-method', projectId, methodId, contentDigest])
          || !isRecord(definition) || definition.schema !== 'general-image-method-v6'
          || typeof definition.name !== 'string' || !isRecord(row.evidence.sampleProof)
          || row.evidence.sampleProof.methodContentDigest !== contentDigest) continue;
        if ((latest.get(methodId)?.version ?? 0) < version) latest.set(methodId, {
          methodId,
          name: definition.name,
          version,
          contentDigest,
          stale: !localMethodCapabilitiesMatch(definition.artifact, catalog),
        });
      }
      if (latest.size) labels.set(projectId, [...latest.values()].map(({ methodId, name, stale, contentDigest }) => ({ methodId, name, stale, contentDigest })));
    }));
    return labels;
  });
}

/** Project identity, forget fence and method writes share a transaction with project deletion. */
export async function runImageMethodTransaction<T>(projectId: string, mode: IDBTransactionMode,
  work: (incarnation: string | null, rows: readonly unknown[], store: IDBObjectStore, project: Readonly<LibraryProject> | null) => T,
  family: ImageMethodRowFamily = 'recipe'): Promise<T> {
  requireIdb('access project image methods');
  return libraryDb.transact([PROJECTS_STORE, PROJECT_FILE_HANDLES_STORE, IMAGE_METHODS_STORE], mode, async tx => {
    const store = tx.objectStore(IMAGE_METHODS_STORE);
    const projects = tx.objectStore(PROJECTS_STORE);
    const [project, identity, keys] = await Promise.all([
      idbRequestResult(projects.get(projectId), 'Failed to read the image method project.'),
      idbRequestResult(projects.get(projectIncarnationKey(projectId)), 'Failed to read the image method project identity.'),
      idbRequestResult(store.getAllKeys(), 'Failed to read project image method keys.'),
    ]);
    // Ownership comes from the key parser so even a malformed method belonging to this project is checked.
    const [durableProject, rows] = await Promise.all([
      isStoredLibraryProject(project) ? restoreProjectFileHandles(tx, withoutProjectStorageRevision(project)) : null,
      Promise.all(keys.filter(key => {
        const owner = imageMethodKeyOwner(key);
        return owner?.projectId === projectId && owner.family === family;
      }).map(key => idbRequestResult<unknown>(store.get(key), 'Failed to read a project image method.'))),
    ]);
    const incarnation = durableProject && isRecord(identity) && typeof identity.incarnation === 'string' && UUID_V1.test(identity.incarnation) ? identity.incarnation : null;
    return work(incarnation, rows.filter(isRecord), store, durableProject);
  });
}

/** Collection access uses the versioned Library opener; compatibility reads never restore grants. */
export async function runImageCollectionTransaction<T>(projectId: string, mode: IDBTransactionMode, work: (view: ImageCollectionTransaction) => T): Promise<T> {
  requireIdb('access image collections');
  const { runCollectionTransaction } = await import('./imageCollectionTransactions');
  return runCollectionTransaction(libraryDb, projectId, projectIncarnationKey(projectId), isStoredLibraryProject, mode, work);
}
export async function readImageCollectionCompatibility(projectId: string): Promise<Readonly<{ headers: readonly unknown[]; items: readonly unknown[] }>> {
  requireIdb('read image collection history');
  return (await import('./imageCollectionTransactions')).readCollectionCompatibility(libraryDb, projectId);
}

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
  rows: ProjectRows,
  dropped: ReadonlySet<string>,
  referencedAfter: ReadonlySet<string>,
  reason: TileMaintenanceReason,
  now: number,
): void {
  const notBefore = reason === 'project-delete'
    ? now
    : now + TILE_EXPLICIT_DELETE_GRACE_MS;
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
  }));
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
 */
export async function mutateProject(
  id: string,
  transform: (project: LibraryProject) => LibraryProject | null,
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
    if (!isStoredLibraryProject(row)) {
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
  await withTileIntegrityLock(() => transactTileProvisioning((rows, store) => {
    if (collectProjectsTileIds(rows.projects).has(tileDocumentId)) {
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
  return withTileIntegrityLock(() => transactTileProvisioning((rows, store) => {
    const referenced = collectProjectsTileIds(rows.projects);
    const maintenanceIds = new Set(rows.values.flatMap(value => isRecord(value) ? [value.id] : []));
    if (new Set(tileDocumentIds).size !== tileDocumentIds.length
      || tileDocumentIds.some(id => referenced.has(id) || maintenanceIds.has(tileMaintenanceId(id)))) {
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
  return withTileIntegrityLock(() => transactTileProvisioning((rows, store) => {
    const row = rows.maintenance.get(tileDocumentId);
    if (!row || row.fence !== fence || row.phase !== 'provisioning' || row.reason !== 'snapshot-provision'
      || collectProjectsTileIds(rows.projects).has(tileDocumentId)) return false;
    store.delete(row.id);
    return true;
  }));
}

/** A definite refused publication can release only its own still-unreferenced fresh output. */
export async function claimFreshTileDeletionV1(tileDocumentId: string, fence: number, leaseOwner: string,
  now = Date.now()): Promise<TileDeletionClaim | null> {
  return withTileIntegrityLock(() => transactTileProvisioning((rows, store) => {
    const record = rows.maintenance.get(tileDocumentId);
    if (!leaseOwner || !record || record.fence !== fence || record.phase !== 'provisioning' || record.reason !== 'snapshot-provision'
      || collectProjectsTileIds(rows.projects).has(tileDocumentId)) return null;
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
  // Kept for signature stability; the tile bookkeeping below no longer reads a clock.
  _now = Date.now(),
): Promise<ProjectMutationResult> {
  return appendProjectDocuments(projectId, [ref], updatedAt);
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
): Promise<ProjectMutationResult> {
  requireIdb('add documents to the Library project');
  return withTileIntegrityLock(() => libraryDb.transact(PROJECT_ROW_STORES, 'readwrite', async (tx) => {
    const store = tx.objectStore(PROJECTS_STORE);
    const row: unknown = await idbRequestResult(store.get(projectId), 'Failed to read the Library project.');
    if (row === undefined || !isStoredLibraryProject(row)) return { status: 'missing' } as const;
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
 * the project is missing, malformed, or in Recently deleted.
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
    if (row === undefined || !isStoredLibraryProject(row)) return null;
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
    if (row === undefined || !isStoredLibraryProject(row)) return { status: 'missing' } as const;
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
    const project = rows.projects.find((candidate) => candidate.id === projectId);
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
  }));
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
   * the row references afterwards. `allRows` is the whole store, and is required
   * when a reference is dropped: only it can say whether another project still
   * holds the tile.
   */
  const commit = (
    project: LibraryProject,
    { next, afterIds, added, dropped }: PlannedTileReferences,
    maintenance: ReadonlyMap<string, TileMaintenanceRecord>,
    staleMaintenanceIds: readonly string[],
    store: IDBObjectStore,
    tx: IDBTransaction,
    allRows: ProjectRows | null,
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
      if (!allRows) throw new Error('A dropped tile reference needs every Library project row.');
      const projectsAfter = replaceProjectInRows(allRows.projects, next);
      journalDroppedTiles(store, allRows, dropped, collectProjectsTileIds(projectsAfter, allRows.unreadableLinkedTileIds), reason, now);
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
    const project = rows.projects.find((candidate) => candidate.id === projectId);
    if (!project) return { status: 'missing' } as const;
    const planned = plan(project, rows);
    if ('status' in planned) return planned;
    return commit(project, planned, rows.maintenance, staleTileMaintenanceIds(rows.values, planned.afterIds), store, tx, rows);
  }, undefined, context !== undefined, methodSettlement !== undefined);
  /**
   * Reads and writes this project's row alone. Other projects matter only when
   * a tile reference is dropped, so only then is the whole store read, in the
   * same transaction and before the first write.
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
      if (!isStoredLibraryProject(stored)) return { status: 'missing' };
      const [project] = await hydrateProjectRows(tx, [sanitizeLoadedProject(stored)], () => null);
      if (!project) return { status: 'missing' };
      const planned = plan(project, {
        values: incarnationRow === undefined ? [] : [incarnationRow], projects: [project], maintenance: new Map(), corruptMaintenanceCount: 0,
      });
      if ('status' in planned) return planned;
      if (planned.dropped.size) {
        const values: unknown[] = await idbRequestResult(store.getAll(), 'Failed to scan Library project rows.');
        const { rows, unreadable } = await scannedProjectRows(tx, values);
        // The transform ran on `project`; the scan's copy of the same row gives way to it.
        rows.projects = rows.projects.map((candidate) => (candidate.id === projectId ? project : candidate));
        return commit(project, planned, rows.maintenance, staleTileMaintenanceIds(values, planned.afterIds),
          projectRowStore(tx, store, rows.projects, unreadable), tx, rows);
      }
      const staleIds = (await tileMaintenanceKeys(store)).filter((key) => planned.afterIds.has(key.slice(TILE_MAINTENANCE_ID_PREFIX.length)));
      const stale = new Set(staleIds);
      const maintenance = new Map<string, TileMaintenanceRecord>();
      await Promise.all([...planned.added].filter((tileId) => stale.has(tileMaintenanceId(tileId))).map(async (tileId) => {
        const record = decodeTileMaintenanceRecord(await idbRequestResult<unknown>(store.get(tileMaintenanceId(tileId)), 'Failed to read a Library snapshot reservation.'));
        if (record) maintenance.set(record.tileDocumentId, record);
      }));
      return commit(project, planned, maintenance, staleIds, projectRowStore(tx, store, [project], new Map()), tx, null);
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
 * vocabulary callers read is `CapacitySafeVersionRefusalV1`. Specs:
 * `.codex/cr4-undo-is-the-consent.md` § 3.3 (the refusal) and
 * `.codex/cr9-do-this-to-the-rest.md` § 3A (the modes).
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
): Promise<ProjectMutationResult>;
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
  const thumbnailSnapshot = restoredThumbnail;
  const { planRestoreProjectDocumentVersionV1 } = await loadLibraryVersionActions();
  let conflict: RestoreProjectDocumentVersionConflictV1 | null = null;
  const result = await mutateProjectTileReferences(projectId, (project) => {
    const plan = planRestoreProjectDocumentVersionV1(
      project,
      refId,
      versionId,
      archivedHeadId,
      savedAt,
      expectation,
      mayRestore,
      thumbnailSnapshot,
    );
    conflict = plan.conflict;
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
    const source = rows.projects.find((candidate) => candidate.id === sourceProjectId);
    if (!source) return null;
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

async function loadProjectFromStorage(id: string): Promise<LibraryProject | null> {
  if (!idbAvailable()) {
    throw libraryStorageUnavailable('the Library project cannot be loaded');
  }

  await libraryMutationQueue;
  return libraryDb.transact(PROJECT_ROW_STORES, 'readonly', async (tx) => {
    const value: unknown = await idbRequestResult(tx.objectStore(PROJECTS_STORE).get(id), 'Library store operation failed.');
    return isStoredLibraryProject(value) ? loadedProjectRow(tx, value) : null;
  });
}

/**
 * Reads the project's current durable state for a single operation. The index
 * check and fallback row read share a snapshot, so deletion or a write from
 * another connection cannot leave a cached project looking current.
 */
export function createCurrentProjectReader(projectId: string) {
  let previous: { identity: ProjectStorageIdentity; project: LibraryProject } | undefined;
  const read = async () => {
    requireIdb('read the Library project');
    await libraryMutationQueue;
    return libraryDb.transact(PROJECT_ROW_STORES, 'readonly', async tx => {
      const store = tx.objectStore(PROJECTS_STORE);
      const cached = previous;
      if (cached) {
        const { revision, fileHandlesRevision } = cached.identity;
        const [key, handlesMatch] = await Promise.all([
          idbRequestResult(store.index(PROJECT_STORAGE_REVISION_INDEX).getKey([projectId, revision]), 'Failed to check the Library project revision.'),
          fileHandlesRevision === undefined || hasProjectFileHandleBundle(tx, projectId, fileHandlesRevision),
        ]);
        if (key === projectId && handlesMatch) return cached.project;
      }

      const value: unknown = await idbRequestResult(store.get(projectId), 'Library store operation failed.');
      const project = isStoredLibraryProject(value) ? await loadedProjectRow(tx, value) : null;
      const revision = isRecord(value) ? value.storageRevision : undefined;
      const fileHandlesRevision = isRecord(value) && typeof value.fileHandlesRevision === 'string' ? value.fileHandlesRevision : undefined;
      previous = project && typeof revision === 'string' && UUID_V1.test(revision) ? { identity: { revision, fileHandlesRevision }, project } : undefined;
      return project;
    });
  };
  return Object.assign(read, {
    acceptCommitted(project: LibraryProject): void {
      const identity = committedProjectRevisions.get(project);
      // The writer hands back its exact postimage only after commit. A peer can
      // still overtake it, so even this value must pass the index check.
      if (project.id === projectId && identity) previous = { identity, project };
    },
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

/** Loads every valid project, newest-updated first. Corrupt records are skipped. */
async function loadProjectsFromStorage(): Promise<LibraryProject[]> {
  if (!idbAvailable()) {
    throw libraryStorageUnavailable('Library projects cannot be loaded');
  }

  await libraryMutationQueue;
  return libraryDb.transact(PROJECT_ROW_STORES, 'readonly', async (tx) => {
    const values = await idbRequestResult<unknown[]>(tx.objectStore(PROJECTS_STORE).getAll(), 'Library store operation failed.');
    const projects = await hydrateProjectRows(tx, values.filter(isStoredLibraryProject), () => null);
    return projects.sort((a, b) => b.updatedAt - a.updatedAt);
  });
}

/**
 * Strict project loader for front-door hydration. Unlike the compatibility
 * loader below, storage failures propagate so the Hub can offer Retry instead
 * of presenting a false empty Library.
 */
export async function loadProjectsStrict(): Promise<LibraryProject[]> {
  return loadProjectsFromStorage();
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
    const project = rows.projects.find(candidate => candidate.id === id) ?? (forDeletion ? rows.unreadableLinkedProjects?.get(id) : undefined);
    if (!project || (expectedCreatedAt !== undefined && project.createdAt !== expectedCreatedAt)) return null;
    const prior = projectIncarnation(rows, id);
    if (prior !== null) return prior;
    const incarnation = crypto.randomUUID();
    store.put({ id: projectIncarnationKey(id), incarnation });
    return incarnation;
  });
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
  const values = await runStore(PROJECTS_STORE, 'readonly', store => store.getAll());
  const markers = (values as unknown[]).filter(value => isRecord(value) && Array.isArray(value.id)
    && value.id.length === 2 && value.id[0] === 'series-cleanup-v1');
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

type LibraryMaintenance = ReturnType<typeof import('./libraryMaintenance').createLibraryMaintenance>;
let libraryMaintenance: LibraryMaintenance | undefined;
async function loadLibraryMaintenance(): Promise<LibraryMaintenance> {
  if (libraryMaintenance) return libraryMaintenance;
  const { createLibraryMaintenance } = await import('./libraryMaintenance');
  libraryMaintenance = createLibraryMaintenance({
    transact: (action, deleteCreativeProjectId) => withTileIntegrityLock(() => transactProjectRows(action, deleteCreativeProjectId)),
    readRows: () => runStore<unknown[]>(PROJECTS_STORE, 'readonly', store => store.getAll()),
    deleteCleanupMarker: async operationId => { await runStore(PROJECTS_STORE, 'readwrite', store => store.delete(seriesCleanupKey(operationId))); },
    projectIncarnation, readProjectIncarnation: id => ensureProjectIncarnation(id, undefined, true), projectIncarnationKey,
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

/**
 * Leases one due, durably unreferenced tile. The durable reference scan and
 * fence increment happen in the same transaction as the lease write.
 */
export async function claimTileDeletion(leaseOwner: string, now = Date.now()): Promise<TileDeletionClaim | null> {
  if (!leaseOwner) throw new Error('A tile deletion claim requires a lease owner.');
  // Fresh Hub hydration must not fetch maintenance code for an empty inventory.
  if (!libraryMaintenance && await withTileIntegrityLock(() => transactProjectRows(rows => rows.maintenance.size === 0))) return null;
  return (await loadLibraryMaintenance()).claimTileDeletion(leaseOwner, now);
}

export async function completeTileDeletion(tileDocumentId: string, fence: number): Promise<boolean> {
  return (await loadLibraryMaintenance()).completeTileDeletion(tileDocumentId, fence);
}

export async function failTileDeletion(tileDocumentId: string, fence: number, now = Date.now()): Promise<boolean> {
  return (await loadLibraryMaintenance()).failTileDeletion(tileDocumentId, fence, now);
}

/**
 * Reconciles physical inventory against authoritative metadata. Missing
 * referenced tiles are reported only; they are never turned into deletions.
 * Legacy orphans need two observations and the 24-hour grace before claim.
 */
export async function reconcileTileIntegrity(physicalTileIds: readonly string[], now = Date.now()): Promise<TileIntegrityReconcileReport> {
  // The fast path observes the same authoritative row transaction as a full reconciliation.
  if (!libraryMaintenance && physicalTileIds.length === 0) {
    const empty = await withTileIntegrityLock(() => transactProjectRows(rows => rows.maintenance.size === 0 && collectProjectsTileIds(rows.projects, rows.unreadableLinkedTileIds).size === 0
      ? { referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: rows.corruptMaintenanceCount } : null));
    if (empty) return empty;
  }
  return (await loadLibraryMaintenance()).reconcileTileIntegrity(physicalTileIds, now);
}

/** Diagnostic loader; malformed tagged rows are intentionally excluded. */
export async function loadTileMaintenanceRecords(): Promise<TileMaintenanceRecord[]> {
  requireIdb('load tile maintenance records');
  const values = await runStore<unknown[]>(PROJECTS_STORE, 'readonly', (store) => store.getAll());
  return [...classifyProjectRows(values).maintenance.values()]
    .sort((a, b) => a.tileDocumentId.localeCompare(b.tileDocumentId));
}

// --- Recent assets -----------------------------------------------------------

/**
 * Inserts or replaces a recent-asset side-table record, then prunes to
 * `MAX_RECENT_ASSETS` (oldest `updatedAt` evicted first). Throws on malformed
 * input or an oversized thumbnail.
 */
// ── 7. Recent Asset Persistence ───────────────────────────────────────────────

export async function saveRecentAsset(asset: RecentAsset): Promise<void> {
  assertRecentAssetStorable(asset);

  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot persist recent asset.');
  }

  await enqueueLibraryMutation(async () => {
    await runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.put(asset));
    const existing = await runStore<unknown[]>(RECENT_ASSETS_STORE, 'readonly', (store) => store.getAll());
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
      await runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.delete(victim.id));
    }
  });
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
// ── 8. Provider Key Access and Record Guards ──────────────────────────────────

export function runProviderKeyStore<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  requireIdb('reach the provider-key store');
  return runStore(PROVIDER_KEYS_STORE, mode, work);
}

// --- Type guards (load-time corrupt-record tolerance) ------------------------

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** Optional finite number: absent, or a finite `number` when present. */
function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value));
}

/** Optional cull rating: absent, or an integer 1..5 when present. */
function isOptionalRating(value: unknown): value is number | undefined {
  return value === undefined
    || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5);
}

/** Optional cull flag: absent, or exactly `'pick'`/`'reject'` when present. */
function isOptionalFlag(value: unknown): value is 'pick' | 'reject' | undefined {
  return value === undefined || value === 'pick' || value === 'reject';
}

function isOptionalSnapshotFidelity(value: unknown): value is SnapshotFidelity | undefined {
  return value === undefined || value === 'editable' || value === 'flattened';
}

function isOptionalTitle(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

function isOptionalDimension(value: unknown): value is number | undefined {
  return value === undefined || validDimension(value);
}

function isOptionalLayerCount(value: unknown): value is number | undefined {
  return value === undefined
    || (typeof value === 'number' && Number.isInteger(value) && value >= 0);
}

/** A single version entry: numbers/ids only, every field required and finite. */
function isLibraryDocumentVersion(value: unknown): value is LibraryDocumentVersion {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const version = value as Partial<LibraryDocumentVersion>;
  return isNonEmptyString(version.id)
    && isNonEmptyString(version.tileDocumentId)
    && typeof version.savedAt === 'number' && Number.isFinite(version.savedAt)
    && typeof version.estimatedBytes === 'number' && Number.isFinite(version.estimatedBytes)
    && typeof version.revisionAtSave === 'number' && Number.isFinite(version.revisionAtSave)
    && isOptionalSnapshotFidelity(version.fidelity)
    && isOptionalTitle(version.title)
    && isOptionalDimension(version.width)
    && isOptionalDimension(version.height)
    && isOptionalLayerCount(version.layerCount)
    && (version.pinned === undefined || typeof version.pinned === 'boolean');
}

/** Optional bounded capture string: absent, or a non-empty, length-capped string. */
function isOptionalCaptureString(value: unknown): value is string | undefined {
  return value === undefined
    || (typeof value === 'string' && value.length > 0 && value.length <= MAX_CAPTURE_STRING_CHARS);
}

/**
 * Optional EXIF capture metadata (IMP17): absent, or an object whose four
 * optional fields each validate. Follows the house drop-invalid rule — a record
 * carrying a malformed `capture` object is skipped on load rather than silently
 * normalized, exactly as an out-of-range `rating` behaves.
 */
function isOptionalCaptureMetadata(value: unknown): value is LibraryCaptureMetadata | undefined {
  if (value === undefined) {
    return true;
  }

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const capture = value as Partial<LibraryCaptureMetadata>;
  return isOptionalFiniteNumber(capture.capturedAt)
    && isOptionalCaptureString(capture.make)
    && isOptionalCaptureString(capture.model)
    && (capture.orientation === undefined
      || (typeof capture.orientation === 'number'
        && Number.isInteger(capture.orientation)
        && capture.orientation >= 1
        && capture.orientation <= 8));
}

function isOptionalProductString(value: unknown, maxChars: number): value is string | undefined {
  return value === undefined
    || (typeof value === 'string' && value.length > 0 && value.length <= maxChars && !/[\u0000-\u001f\u007f]/u.test(value));
}

/**
 * Closed-key and bounds guard for matched product metadata. Enforced on write so
 * extra spreadsheet columns cannot be stored in IndexedDB, and used on load to
 * ignore malformed `product` fields without discarding the photo or project.
 */
export function isValidProductMetadata(value: unknown): value is LibraryDocumentProductMetadata {
  if (!isRecord(value)) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const keys = Reflect.ownKeys(value);
  if (
    keys.length === 0
    || !keys.every((key) => {
      if (typeof key !== 'string' || !PRODUCT_METADATA_KEYS.has(key)) return false;
      const descriptor = descriptors[key];
      return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor;
    })
  ) {
    return false;
  }
  const product = value as Partial<LibraryDocumentProductMetadata>;
  if (!isOptionalProductString(product.sku, MAX_PRODUCT_SKU_CHARS)
    || !isOptionalProductString(product.handle, MAX_PRODUCT_HANDLE_CHARS)
    || !isOptionalProductString(product.title, MAX_PRODUCT_TITLE_CHARS)
    || (product.imagePosition !== undefined
      && (typeof product.imagePosition !== 'number'
        || !Number.isInteger(product.imagePosition)
        || product.imagePosition < 1
        || product.imagePosition > MAX_PRODUCT_IMAGE_POSITION))) {
    return false;
  }
  return product.sku !== undefined || product.handle !== undefined || product.title !== undefined;
}

/** Optional version history: absent, or an array of well-shaped entries. */
function isOptionalVersions(value: unknown): value is readonly LibraryDocumentVersion[] | undefined {
  return value === undefined || (Array.isArray(value) && value.every(isLibraryDocumentVersion));
}

function isLibraryDocumentSource(value: unknown, stored: boolean): value is LibraryDocumentSource {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const source = value as {
    kind?: unknown;
    handle?: unknown;
    tileDocumentId?: unknown;
    reason?: unknown;
    fidelity?: unknown;
  };

  if (source.kind === 'handle') {
    return Boolean(source.handle) && typeof source.handle === 'object' && (stored || !hasStoredFileHandleSlot(source.handle));
  }

  if (source.kind === 'snapshot') {
    return isNonEmptyString(source.tileDocumentId)
      && isOptionalSnapshotFidelity(source.fidelity);
  }

  if (source.kind === 'placeholder') {
    return source.reason === 'remote-handle' || source.reason === 'remote-pending';
  }

  return false;
}

export function isProductFamilyOverride(value: unknown): value is LibraryProductFamilyOverride {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const mark = value as Partial<LibraryProductFamilyOverride> & { id?: unknown; label?: unknown };
  if (mark.kind === 'loose') {
    return hasExactEnumerableDataProperties(mark, ['kind']);
  }
  if (mark.kind === 'family') {
    return hasExactEnumerableDataProperties(mark, ['kind', 'id', 'label'])
      && isNonEmptyString(mark.id)
      && mark.id.length <= MAX_PRODUCT_FAMILY_CHARS
      && isNonEmptyString(mark.label)
      && mark.label.length <= MAX_PRODUCT_FAMILY_CHARS;
  }
  return false;
}

export function assertProductFamilyOverride(value: unknown): asserts value is LibraryProductFamilyOverride {
  if (!isProductFamilyOverride(value)) {
    throw new Error(PRODUCT_FAMILY_OVERRIDE_STORAGE_ERROR);
  }
}

function hasValidStorableReplacedSource(doc: LibraryDocumentRef): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(doc, 'replacedSource');
  if (!descriptor) return !('replacedSource' in doc);
  if (!descriptor.enumerable || !('value' in descriptor)) return false;
  return descriptor.value === undefined || isValidPhotoReplacement(descriptor.value);
}

function hasValidStorableProductFamily(doc: LibraryDocumentRef): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(doc, 'productFamily');
  if (!descriptor) return !('productFamily' in doc);
  if (!descriptor.enumerable || !('value' in descriptor)) return false;
  return descriptor.value === undefined || isProductFamilyOverride(descriptor.value);
}

function isLibraryDocumentRef(value: unknown, stored: boolean): value is LibraryDocumentRef {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const ref = value as Partial<StoredLibraryDocumentRef>;
  // Optional `product`, `productFamily`, and `replacedSource` are intentionally not
  // gated here: an unrecognized or malformed value is ignored on load
  // (`sanitizeLoadedProject`) and refused on write (`assertProjectStorable`),
  // never costing a photo or project.
  return isNonEmptyString(ref.id)
    && typeof ref.title === 'string'
    && validDimension(ref.width)
    && validDimension(ref.height)
    && typeof ref.layerCount === 'number'
    && Number.isInteger(ref.layerCount)
    && (ref.thumbnail === null || typeof ref.thumbnail === 'string')
    && (ref.thumbnailRev === undefined || isNonEmptyString(ref.thumbnailRev))
    && typeof ref.addedAt === 'number'
    && Number.isFinite(ref.addedAt)
    && isLibraryDocumentSource(ref.source, stored)
    && (ref.originalHandle === undefined || isLibraryDocumentSource({ kind: 'handle', handle: ref.originalHandle }, stored))
    // Optional IMP7 analytics fields: absent on v1 records, finite when present.
    && isOptionalFiniteNumber(ref.lastOpenedAt)
    && isOptionalFiniteNumber(ref.openCount)
    && isOptionalFiniteNumber(ref.revisionAtAdd)
    && isOptionalFiniteNumber(ref.storageBytes)
    // Optional IMP9 cull fields: rating is an integer 1..5, flag is pick/reject.
    && isOptionalRating(ref.rating)
    && isOptionalFlag(ref.flag)
    // Optional IMP9 version history: an array of well-shaped entries when present.
    && isOptionalVersions(ref.versions)
    // Optional IMP17 EXIF capture metadata: absent on every pre-IMP17 record.
    && isOptionalCaptureMetadata(ref.capture);
}

/** Optional cloud-backup bookkeeping: absent, or a well-shaped meta object. */
function isLibraryProjectSyncMeta(value: unknown): value is LibraryProjectSyncMeta | undefined {
  if (value === undefined) {
    return true;
  }

  if (!value || typeof value !== 'object') {
    return false;
  }

  const meta = value as Partial<LibraryProjectSyncMeta>;
  return typeof meta.enabled === 'boolean'
    && (meta.syncedAt === null || (typeof meta.syncedAt === 'number' && Number.isFinite(meta.syncedAt)))
    && (meta.remoteRev === null || (typeof meta.remoteRev === 'number' && Number.isFinite(meta.remoteRev)))
    && (meta.lastError === null || typeof meta.lastError === 'string')
    && (meta.replacedRemoteAt === null
      || (typeof meta.replacedRemoteAt === 'number' && Number.isFinite(meta.replacedRemoteAt)))
    && (meta.remoteCopyState === undefined
      || meta.remoteCopyState === 'retained'
      || meta.remoteCopyState === 'delete-pending'
      || meta.remoteCopyState === 'absent');
}

function hasExactEnumerableDataProperties(value: object, keys: readonly string[]): boolean {
  const descriptors = Object.getOwnPropertyDescriptors(value);
  return Reflect.ownKeys(value).length === keys.length
    && keys.every((key) => {
      const descriptor = descriptors[key];
      return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor;
    });
}

function isDenseStringArray(value: unknown): value is readonly string[] {
  if (!Array.isArray(value) || Reflect.ownKeys(value).length !== value.length + 1) return false;
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index.toString());
    if (!descriptor?.enumerable || !('value' in descriptor) || typeof descriptor.value !== 'string') {
      return false;
    }
  }
  return true;
}

function projectBriefStorageError(value: unknown): string | null {
  if (value === undefined) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return 'Cannot store a malformed library project brief.';
  }

  const brief = value as Partial<LibraryProjectBriefV1>;
  const keep = brief.keep;
  const avoid = brief.avoid;
  const successChecks = brief.successChecks;
  if (!hasExactEnumerableDataProperties(brief, ['objective', 'keep', 'avoid', 'successChecks', 'updatedAt'])
    || typeof brief.objective !== 'string'
    || typeof brief.updatedAt !== 'number'
    || !Number.isFinite(brief.updatedAt)
    || !isDenseStringArray(keep)
    || !isDenseStringArray(avoid)
    || !isDenseStringArray(successChecks)) {
    return 'Cannot store a malformed library project brief.';
  }
  const lists = [keep, avoid, successChecks];
  if (brief.objective.length > MAX_PROJECT_BRIEF_OBJECTIVE_CHARS) {
    return `Library project brief objective exceeds the ${MAX_PROJECT_BRIEF_OBJECTIVE_CHARS}-character cap.`;
  }
  if (lists.some((lines) => lines.length > MAX_PROJECT_BRIEF_LINES)) {
    return `Library project brief list exceeds the ${MAX_PROJECT_BRIEF_LINES}-line cap.`;
  }
  if (lists.some((lines) => lines.some((line) => line.length > MAX_PROJECT_BRIEF_LINE_CHARS))) {
    return `Library project brief line exceeds the ${MAX_PROJECT_BRIEF_LINE_CHARS}-character cap.`;
  }
  return null;
}

function projectDecisionsStorageError(value: unknown): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value)) return 'Cannot store a malformed library project decision ledger.';
  if (value.length > MAX_LIBRARY_PROJECT_DECISIONS) {
    return `Library project decision ledger exceeds the ${MAX_LIBRARY_PROJECT_DECISIONS}-entry cap.`;
  }
  for (const valueDecision of value) {
    if (!valueDecision || typeof valueDecision !== 'object' || Array.isArray(valueDecision)) {
      return 'Cannot store a malformed library project decision ledger.';
    }
    const decision = valueDecision as Partial<LibraryProjectDecisionV1>;
    if (decision.verdict !== 'kept' && decision.verdict !== 'undone') {
      return 'Library project decision verdict must be “kept” or “undone”.';
    }
    if (!hasExactEnumerableDataProperties(decision, ['id', 'at', 'verdict', 'note'])
      || !isNonEmptyString(decision.id)
      || typeof decision.at !== 'number'
      || !Number.isFinite(decision.at)
      || typeof decision.note !== 'string') {
      return 'Cannot store a malformed library project decision ledger.';
    }
    if (decision.note.length > MAX_PROJECT_DECISION_NOTE_CHARS) {
      return `Library project decision note exceeds the ${MAX_PROJECT_DECISION_NOTE_CHARS}-character cap.`;
    }
  }
  return null;
}

export function isLibraryProject(value: unknown): value is LibraryProject {
  return isProjectRow(value, false);
}

function isStoredLibraryProject(value: unknown): value is LibraryProject {
  return isProjectRow(value, true);
}

function isProjectRow(value: unknown, stored: boolean): value is LibraryProject {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const project = value as Partial<LibraryProject>;
  return isNonEmptyString(project.id)
    && !isReservedLibraryProjectId(project.id)
    && typeof project.name === 'string'
    && typeof project.createdAt === 'number'
    && Number.isFinite(project.createdAt)
    && typeof project.updatedAt === 'number'
    && Number.isFinite(project.updatedAt)
    && Array.isArray(project.documents)
    && (stored || !('fileHandlesRevision' in project))
    && project.documents.every(ref => isLibraryDocumentRef(ref, stored))
    // Optional IMP7 fields: absent on v1 records, well-typed when present.
    && (project.notes === undefined || typeof project.notes === 'string')
    && projectBriefStorageError(project.brief) === null
    && projectDecisionsStorageError(project.decisions) === null
    && (project.colorTag === undefined || (typeof project.colorTag === 'string' && PROJECT_COLOR_TAG_SET.has(project.colorTag)))
    && (project.editingSession === undefined || (isRecord(project.editingSession)
      && Array.isArray(project.editingSession.documentIds) && project.editingSession.documentIds.length <= 24
      && project.editingSession.documentIds.every(isNonEmptyString)
      && (project.editingSession.activeDocumentId === undefined || typeof project.editingSession.activeDocumentId === 'string')))
    && isOptionalFiniteNumber(project.archivedAt)
    && isOptionalFiniteNumber(project.deletedAt)
    && isOptionalFiniteNumber(project.lastOpenedAt)
    && isOptionalFiniteNumber(project.openCount)
    && isLibraryProjectSyncMeta(project.sync);
}

function isRecentAsset(value: unknown): value is RecentAsset {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const asset = value as Partial<RecentAsset>;
  return isNonEmptyString(asset.id)
    && typeof asset.updatedAt === 'number'
    && Number.isFinite(asset.updatedAt)
    && (asset.thumbnail === undefined || typeof asset.thumbnail === 'string')
    && (asset.handle === undefined || (Boolean(asset.handle) && typeof asset.handle === 'object'));
}
