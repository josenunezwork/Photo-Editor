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
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';
import type { RecentFileKind } from '@/lib/recent/recent';

import type {
  LibraryCaptureMetadata,
  LibraryDocumentRef,
  LibraryDocumentSource,
  LibraryDocumentVersion,
  LibraryProject,
  LibraryProjectBriefV1,
  LibraryProjectDecisionV1,
  LibraryProjectSyncMeta,
  ProjectColorTag,
  RecentAsset,
  SnapshotFidelity,
} from './types';
import {
  TILE_DELETE_LEASE_MS,
  TILE_EXPLICIT_DELETE_GRACE_MS,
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
// Rollback requires this v5-compatible opener/cleanup/accounting; a v4 binary
// cannot open an installed v5 database. Never downgrade or rewrite old rows.
const DB_VERSION = 5;
const PROJECTS_STORE = 'projects';
const CREATIVE_EXAMPLES_STORE = 'creativeExamples';
const CREATIVE_CONTINUITY_STORE = 'creativeContinuity';
const RECENT_ASSETS_STORE = 'recentAssets';
const PROVIDER_KEYS_STORE = 'providerKeys';
const KEY_PATH = 'id';

/** Preview data URL cap, mirrored in `types.ts` doc comments. */
export const MAX_LIBRARY_THUMBNAIL_BYTES = 48 * 1024;
/** Per-project serialized-metadata cap (thumbnails included, handles excluded). */
export const MAX_LIBRARY_PROJECT_BYTES = 4 * 1024 * 1024;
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
/** Hard cap on retained per-document versions (oldest-`savedAt` LRU evicted). */
export const MAX_DOCUMENT_VERSIONS = 5;
/**
 * Load-guard cap on a stored EXIF `make`/`model` string (IMP17). Deliberately
 * looser than the parser's own 64-byte write cap, and deliberately declared here
 * rather than imported from `captureMetadata.ts`: this module is reachable from
 * the eager entry chunk, and a runtime import would drag the parser out of the
 * lazy ingest chunk it is required to stay in. Looser also means a future parser
 * tweak can never retroactively invalidate records already on disk.
 */
const MAX_CAPTURE_STRING_CHARS = 128;

/** The eight valid project color-tag values (see {@link ProjectColorTag}). */
const PROJECT_COLOR_TAGS: ReadonlySet<ProjectColorTag> = new Set<ProjectColorTag>([
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'gray',
]);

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

const libraryDb = createIndexedDbEnvelope({
  databaseName: DB_NAME,
  version: DB_VERSION,
  upgrade: (db) => {

      // Every upgrade this database has ever needed is additive: v2 only added
      // *optional* fields to existing records; v3 through v5 add empty stores,
      // so there is nothing to migrate — a v1 record is already a valid v5
      // record. We therefore run the same idempotent, oldVersion-agnostic
      // store-creation as the initial install (guarded by `contains`), which
      // covers a fresh v5 install and an in-place open from any older
      // version with one code path.
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        db.createObjectStore(PROJECTS_STORE, { keyPath: KEY_PATH });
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
  },
  messages: {
    unavailable: 'IndexedDB is unavailable.',
    openFailed: 'Failed to open library database.',
    blocked: 'Library database upgrade blocked by another open connection.',
    timeout: 'Timed out opening library database.',
    transactionAborted: 'Library transaction aborted.',
    transactionFailed: 'Library transaction failed.',
  },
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

  if (project.colorTag !== undefined && !PROJECT_COLOR_TAGS.has(project.colorTag)) {
    throw new Error(`Library project color tag "${String(project.colorTag)}" is not one of the eight allowed swatches.`);
  }

  const structuredMetadataError = projectBriefStorageError(project.brief)
    ?? projectDecisionsStorageError(project.decisions);
  if (structuredMetadataError) throw new Error(structuredMetadataError);

  if (!isNonEmptyString(project.id) || isReservedLibraryProjectId(project.id) || !isLibraryProject(project)) {
    throw new Error('Cannot store a malformed library project.');
  }

  for (const doc of project.documents) {
    if (typeof doc.thumbnail === 'string' && utf8ByteLength(doc.thumbnail) > MAX_LIBRARY_THUMBNAIL_BYTES) {
      throw new Error(`Library document "${doc.title}" thumbnail exceeds the ${MAX_LIBRARY_THUMBNAIL_BYTES}-byte cap.`);
    }
  }

  if (projectMetadataBytes(project) > MAX_LIBRARY_PROJECT_BYTES) {
    throw new Error('Library project metadata exceeds the storage budget.');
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
  maintenance: Map<string, TileMaintenanceRecord>;
  corruptMaintenanceCount: number;
}

function classifyProjectRows(values: readonly unknown[]): ProjectRows {
  const projects: LibraryProject[] = [];
  const maintenance = new Map<string, TileMaintenanceRecord>();
  let corruptMaintenanceCount = 0;
  for (const value of values) {
    if (isLibraryProject(value)) {
      projects.push(value);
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
  if (!idbAvailable()) throw new Error(`IndexedDB is unavailable; cannot ${operation}.`);
}

/** Runs one authoritative read-all/write transaction against the v2 projects store. */
async function transactProjectRows<T>(
  work: (rows: ProjectRows, store: IDBObjectStore) => T,
  deleteCreativeProjectId?: string,
  readContext = false,
): Promise<T> {
  requireIdb('maintain Library projects');
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(deleteCreativeProjectId === undefined && !readContext
      ? PROJECTS_STORE : [PROJECTS_STORE, CREATIVE_EXAMPLES_STORE, CREATIVE_CONTINUITY_STORE], 'readwrite');
    const store = tx.objectStore(PROJECTS_STORE);
    const request = store.getAll();
    let result: T | undefined;
    let hasResult = false;
    let operationError: unknown;
    const contextReads = readContext ? [tx.objectStore(CREATIVE_EXAMPLES_STORE).getAll(), tx.objectStore(CREATIVE_CONTINUITY_STORE).getAll()] : [];
    let reads = 0;
    const ready = () => {
      reads += 1;
      if (reads !== 1 + contextReads.length) return;
      try {
        const rows = classifyProjectRows(request.result as unknown[]);
        if (readContext) { rows.creativeExamples = contextReads[0].result as unknown[]; rows.creativeContinuity = contextReads[1].result as unknown[]; }
        result = work(rows, store);
        if (deleteCreativeProjectId !== undefined) {
          const companions = tx.objectStore(CREATIVE_EXAMPLES_STORE);
          const lifecycle = companions.get('lifecycle');
          lifecycle.onsuccess = () => {
            try {
              const prior: unknown = lifecycle.result;
              companions.put({ id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID(),
                ...(isRecord(prior) && prior.memoryClosed === true ? { memoryClosed: true } : {}) });
            } catch (error) { operationError = error; tx.abort(); }
          };
          const continuity = tx.objectStore(CREATIVE_CONTINUITY_STORE);
          const contextCursor = continuity.openKeyCursor();
          contextCursor.onsuccess = () => {
            const entry = contextCursor.result;
            if (!entry) return;
            if (creativeContinuityProjectIdV1(entry.primaryKey) === deleteCreativeProjectId) continuity.delete(entry.primaryKey);
            entry.continue();
          };
          const cursor = tx.objectStore(CREATIVE_EXAMPLES_STORE).openKeyCursor();
          cursor.onsuccess = () => {
            const entry = cursor.result;
            if (!entry) return;
            if (creativeCompanionProjectIdV1(entry.primaryKey) === deleteCreativeProjectId) {
              tx.objectStore(CREATIVE_EXAMPLES_STORE).delete(entry.primaryKey);
            }
            entry.continue();
          };
        }
        hasResult = true;
      } catch (error) {
        operationError = error;
        tx.abort();
      }
    };
    request.onsuccess = ready;
    for (const contextRead of contextReads) contextRead.onsuccess = ready;
    request.onerror = () => {
      operationError = request.error ?? new Error('Failed to scan Library project rows.');
    };
    tx.oncomplete = () => {
      db.close();
      if (!hasResult) {
        reject(operationError instanceof Error ? operationError : new Error('Library project transaction produced no result.'));
      } else {
        resolve(result as T);
      }
    };
    tx.onabort = () => {
      db.close();
      reject(operationError instanceof Error ? operationError : (tx.error ?? new Error('Library project transaction aborted.')));
    };
    tx.onerror = () => {
      operationError ??= tx.error ?? new Error('Library project transaction failed.');
    };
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
    continuityRecords: readonly unknown[], continuityStore: IDBObjectStore) => T,
): Promise<T> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is unavailable; cannot access creative examples.');
  const db = await openDb();
  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction;
    try { tx = db.transaction([PROJECTS_STORE, CREATIVE_EXAMPLES_STORE, CREATIVE_CONTINUITY_STORE], mode); }
    catch (error) { db.close(); reject(error); return; }
    const store = tx.objectStore('creativeExamples');
    const projects = tx.objectStore('projects').getAll();
    const examples = store.getAll();
    const continuityStore = tx.objectStore(CREATIVE_CONTINUITY_STORE);
    const continuity = continuityStore.getAll();
    let completedReads = 0;
    let result: T;
    let operationError: unknown;
    const ready = () => {
      completedReads += 1;
      if (completedReads !== 3) return;
      try {
        result = work((projects.result as unknown[]).filter(isLibraryProject), examples.result as unknown[], store, continuity.result as unknown[], continuityStore);
      } catch (error) {
        operationError = error;
        tx.abort();
      }
    };
    projects.onsuccess = ready;
    examples.onsuccess = ready;
    continuity.onsuccess = ready;
    tx.oncomplete = () => { db.close(); resolve(result); };
    tx.onabort = () => {
      db.close();
      reject(operationError instanceof Error ? operationError : tx.error ?? new Error('Creative example transaction aborted.'));
    };
  });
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

/**
 * Reserved continuity record ids. They deliberately stay inside the existing
 * `['context', projectId, <recordId>]` key grammar so a rolled-back
 * compatibility opener still resolves their owner, accounts for their bytes and
 * deletes them; a brand-new key kind would read as unowned and poison the
 * combined envelope. Compatibility never interprets their fields.
 */
export const CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1 = 'lifecycle';
export const CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1 = 'owned-preview:';
export const CREATIVE_CONTINUITY_STATE_ID_V1 = 'state';

/** Ids a person's saved record may never claim. */
export function creativeContinuityReservedRecordIdV1(recordId: string): boolean {
  return recordId === CREATIVE_CONTINUITY_STATE_ID_V1 || recordId === CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1
    || recordId.startsWith(CREATIVE_CONTINUITY_OWNED_PREVIEW_PREFIX_V1);
}

export function creativeContinuityKeyV1(projectId: string, recordId: string): string {
  return JSON.stringify(['context', projectId, recordId]);
}

/**
 * Per-project content-free lifecycle epoch. `null` means the project has never
 * been forgotten. Envelope reading only: no CP payload is parsed or activated.
 */
export function creativeContinuityProjectEpochV1(values: readonly unknown[], projectId: string): string | null {
  const id = creativeContinuityKeyV1(projectId, CREATIVE_CONTINUITY_PROJECT_LIFECYCLE_ID_V1);
  const row = values.find((value) => isRecord(value) && value.id === id);
  return isRecord(row) && typeof row.epoch === 'string' ? row.epoch : null;
}

/** Metadata only: binary values, non-JSON objects, cycles and excessive nesting
 * are never counted as an empty JSON object. Payload admission stays on-demand. */
function creativeContinuityJsonBytes(value: unknown, ancestors = new Set<object>()): number {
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

/** Compatibility accounting only: this must never parse/activate CP payloads.
 * Reserves a project pause and fixed global fence before any positive write. */
export function creativeContinuityMetadataUsageV1(values: readonly unknown[], projectId?: string): { totalBytes: number; projectBytes: number } {
  if (values.length === 0) return { totalBytes: 0, projectBytes: 0 };
  let totalBytes = 0;
  let projectBytes = 0;
  let lifecycleBytes = 0;
  let globalClosed = false;
  const projects = new Set<string>();
  const closed = new Set<string>();
  for (const value of values) {
    if (!isRecord(value) || typeof value.id !== 'string') return { totalBytes: Infinity, projectBytes: Infinity };
    const bytes = creativeContinuityJsonBytes(value);
    totalBytes += bytes;
    if (value.id === 'lifecycle') {
      if (typeof value.epoch !== 'string' || !/^[a-f0-9-]{36}$/.test(value.epoch)
        || Object.keys(value).some((key) => !['id', 'epoch', 'contextClosed'].includes(key))
        || !(value.contextClosed === undefined || value.contextClosed === true)) return { totalBytes: Infinity, projectBytes: Infinity };
      lifecycleBytes = bytes;
      globalClosed = value.contextClosed === true;
      continue;
    }
    const owner = creativeContinuityProjectIdV1(value.id);
    if (owner === null || owner !== value.projectId) return { totalBytes: Infinity, projectBytes: Infinity };
    projects.add(owner);
    if (value.id === JSON.stringify(['context-closed', owner])) closed.add(owner);
    if (owner === projectId) projectBytes += bytes;
  }
  const globalReserve = creativeContinuityJsonBytes({ id: 'lifecycle', epoch: '0'.repeat(36), contextClosed: true });
  totalBytes += Math.max(0, globalReserve - lifecycleBytes);
  if (!globalClosed) for (const owner of projects) {
    if (closed.has(owner)) continue;
    const reserve = creativeContinuityJsonBytes({ id: JSON.stringify(['context-closed', owner]), projectId: owner });
    totalBytes += reserve;
    if (owner === projectId) projectBytes += reserve;
  }
  return { totalBytes, projectBytes };
}

/** Fixed fallback capacity; a UUID epoch plus one global stop bit, no project IDs. */
export const CREATIVE_MEMORY_LIFECYCLE_RESERVE_BYTES_V1 = new TextEncoder().encode(JSON.stringify({
  id: 'lifecycle', kind: 'lifecycle', epoch: 'x'.repeat(36), memoryClosed: true,
})).length;

/** Budget only owned creative projects; unrelated Library membership costs zero. */
export function creativeMemoryReservationBytesV1(values: readonly unknown[], projectId?: string): { totalBytes: number; projectBytes: number } {
  const lifecycle = values.find((value) => isRecord(value) && value.kind === 'lifecycle');
  const globalClosed = isRecord(lifecycle) && lifecycle.memoryClosed === true;
  const lifecycleBytes = lifecycle ? new TextEncoder().encode(JSON.stringify(lifecycle)).length : 0;
  let totalBytes = Math.max(0, CREATIVE_MEMORY_LIFECYCLE_RESERVE_BYTES_V1 - lifecycleBytes);
  let projectBytes = 0;
  if (!globalClosed) {
    const projects = new Set<string>();
    const closed = new Set<string>();
    for (const value of values) {
      if (!isRecord(value) || typeof value.projectId !== 'string') continue;
      if (value.kind === 'memory-closed') closed.add(value.projectId);
      if (value.kind === 'example' || value.kind === 'event' || value.kind === 'settlement-revoked') projects.add(value.projectId);
    }
    for (const id of projects) {
      if (closed.has(id)) continue;
      const bytes = new TextEncoder().encode(JSON.stringify({ id: JSON.stringify(['memory-closed', id]), kind: 'memory-closed', projectId: id })).length;
      totalBytes += bytes;
      if (id === projectId) projectBytes = bytes;
    }
  }
  return { totalBytes, projectBytes };
}

/**
 * Precached privacy cleanup: it reads ownership envelopes only, never imports
 * creative parsers, image decoders or suggestion runtime. Retained examples
 * must still pass the on-demand adapter's full validation before use.
 */
async function cleanupCreativeAssignments(assignmentId: string | null): Promise<void> {
  if (!idbAvailable()) return;
  const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
  if (assignmentId !== null && !validId(assignmentId)) throw new Error('Invalid Assignment identity.');
  await runCreativeExampleTransactionV1('readwrite', (projects, values, store, continuity, continuityStore) => {
    const contextRemoved = continuity.filter((value) => isRecord(value) && value.id !== 'lifecycle'
      && typeof value.id === 'string' && (assignmentId === null ? value.assignmentId !== null && value.assignmentId !== undefined : value.assignmentId === assignmentId));
    const contextNext = continuity.filter((value) => !contextRemoved.includes(value));
    const retiredIds = new Set<string>(assignmentId === null ? [] : [assignmentId]);
    const next: unknown[] = [];
    const writes: Record<string, unknown>[] = [];
    const deletions: string[] = [];
    for (const value of values) {
      if (!isRecord(value)) { next.push(value); continue; }
      const owned = assignmentId === null || value.assignmentId === assignmentId;
      if (!owned || value.kind === 'lifecycle' || value.kind === 'assignment-deleted' || value.kind === 'memory-closed') { next.push(value); continue; }
      if (validId(value.assignmentId)) retiredIds.add(value.assignmentId);
      if ((value.kind === 'event' || value.kind === 'settlement-revoked') && typeof value.id === 'string') {
        deletions.push(value.id); continue;
      }
      if (value.kind === 'example' && value.assignmentId === null) { next.push(value); continue; }
      // Prove the explicit project reference from the canonical owned key and
      // both envelope copies. Treatment validity remains the reader's concern.
      if (value.kind === 'example' && typeof value.id === 'string' && isRecord(value.example)
        && validId(value.assignmentId) && value.example.assignmentId === value.assignmentId
        && value.example.projectId === value.projectId && validId(value.projectId)
        && value.id === JSON.stringify(['example', value.projectId, value.example.id])
        && projects.some((project) => project.id === value.projectId)
        && typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision > 0) {
        const detached = { ...value, assignmentId: null, example: { ...value.example, assignmentId: null }, revision: value.revision + 1 };
        next.push(detached); writes.push(detached);
      } else if (typeof value.id === 'string') { deletions.push(value.id); }
      else { next.push(value); }
    }
    for (const id of retiredIds) {
      const tombstone = { id: JSON.stringify(['assignment-deleted', id]), kind: 'assignment-deleted', assignmentId: id };
      if (!next.some((value) => isRecord(value) && value.id === tombstone.id)) next.push(tombstone);
      writes.push(tombstone);
    }
    const priorLifecycle = values.find((value) => isRecord(value) && value.kind === 'lifecycle');
    const lifecycle = { id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID(),
      ...(isRecord(priorLifecycle) && priorLifecycle.memoryClosed === true ? { memoryClosed: true } : {}) };
    const final = [...next.filter((value) => !(isRecord(value) && value.kind === 'lifecycle')), lifecycle];
    let bytes = final.reduce<number>((sum, value) => sum + new TextEncoder().encode(JSON.stringify(
      isRecord(value) && value.kind === 'example' ? { ...value, blob: undefined } : value,
    )).length, 0);
    bytes += creativeMemoryReservationBytesV1(final).totalBytes + creativeContinuityMetadataUsageV1(contextNext).totalBytes;
    if (bytes > 1024 * 1024) throw new Error('Creative cleanup metadata capacity exceeded.');
    for (const row of contextRemoved) if (isRecord(row) && typeof row.id === 'string') continuityStore.delete(row.id);
    for (const id of deletions) store.delete(id);
    for (const row of writes) store.put(row);
    store.put(lifecycle);
  });
}

/** Retain explicit project examples; release Assignment-owned suggestion events. */
export function deleteCreativeAssignmentDataV1(assignmentId: string): Promise<void> {
  return cleanupCreativeAssignments(assignmentId);
}
/** Explicit Clear Assignments also clears all companion events, including corrupt ones. */
export function clearCreativeAssignmentDataV1(): Promise<void> {
  return cleanupCreativeAssignments(null);
}

/** The on-demand creative adapter shares this database's versioned opener. */
export function openCreativeExampleDatabaseV1(): Promise<IDBDatabase> { return openDb(); }

/** Erase creative companion content (ADRs 0078/0083), preserving saved projects. */
export async function clearCreativeExampleDataV1(): Promise<boolean> {
  if (!idbAvailable()) return true;
  try {
    await runCreativeExampleTransactionV1('readwrite', (_projects, _values, store, _continuity, continuityStore) => {
      store.clear();
      continuityStore.clear();
      // Both content-free epochs fence work captured before Erase. Saved Library
      // projects, including their human-authored brief, intentionally survive.
      store.put({ id: 'lifecycle', kind: 'lifecycle', epoch: crypto.randomUUID() });
      continuityStore.put({ id: 'lifecycle', epoch: crypto.randomUUID() });
    });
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
): Promise<void> {
  assertProjectStorable(project);
  await withTileIntegrityLock(() => transactProjectRows((rows, store) => {
    const before = rows.projects.find((candidate) => candidate.id === project.id);
    const beforeIds = before ? collectProjectTileIds(before) : new Set<string>();
    const afterIds = collectProjectTileIds(project);
    const added = new Set([...afterIds].filter((id) => !beforeIds.has(id)));
    const dropped = new Set([...beforeIds].filter((id) => !afterIds.has(id)));
    assertCanAddTileReferences(added, rows.maintenance);
    const projectsAfter = replaceProjectInRows(rows.projects, project);
    store.put(project);
    cancelMaintenanceForReferences(store, afterIds);
    journalDroppedTiles(store, rows, dropped, collectProjectsTileIds(projectsAfter), reason, now);
  }));
}

/** Inserts or safely replaces a project. Throws on malformed input or budget overflow. */
export async function saveProject(project: LibraryProject): Promise<void> {
  await replaceProjectWithTileIntegrity(project);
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
): Promise<ProjectMutationResult> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot mutate library project.');
  }

  const db = await openDb();
  return new Promise<ProjectMutationResult>((resolve, reject) => {
    const tx = db.transaction(PROJECTS_STORE, 'readwrite');
    const store = tx.objectStore(PROJECTS_STORE);
    const readRequest = store.get(id);
    let result: ProjectMutationResult | undefined;
    let operationError: unknown;
    let settled = false;

    const fail = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      db.close();
      reject(error instanceof Error ? error : new Error('Library project mutation failed.'));
    };

    readRequest.onsuccess = () => {
      try {
        const value: unknown = readRequest.result;
        if (value === undefined) {
          result = { status: 'missing' };
          return;
        }
        if (!isLibraryProject(value)) {
          throw new Error(`Cannot mutate malformed library project "${id}".`);
        }

        // Validate the durable preimage before handing it to user code. This
        // keeps a corrupt/over-budget row from being normalized accidentally by
        // a partial transform and makes the transform's input contract honest.
        assertProjectStorable(value);
        const next = transform(value);
        if (next === null || next === value) {
          result = { status: 'no-op', project: value };
          return;
        }
        if (next.id !== id) {
          throw new Error('A library project mutation cannot change the project id.');
        }

        assertProjectStorable(next);
        if (!sameTileIdSet(collectProjectTileIds(value), collectProjectTileIds(next))) {
          throw new Error('Generic project mutation cannot change tile references; use an integrity-aware operation.');
        }
        result = { status: 'changed', project: next };
        store.put(next);
      } catch (error) {
        operationError = error;
        tx.abort();
      }
    };
    readRequest.onerror = () => {
      operationError = readRequest.error ?? new Error('Failed to read library project for mutation.');
    };
    tx.oncomplete = () => {
      if (settled) {
        return;
      }
      if (!result) {
        fail(operationError ?? new Error('Library project mutation completed without a result.'));
        return;
      }
      settled = true;
      db.close();
      resolve(result);
    };
    tx.onabort = () => {
      fail(operationError ?? tx.error ?? new Error('Library project mutation aborted.'));
    };
    tx.onerror = () => {
      operationError ??= tx.error ?? new Error('Library project mutation failed.');
    };
  });
}

/** Reserves a tile id before any bytes are written to the separate tile DB. */
export async function reserveTileProvisioning(tileDocumentId: string, now = Date.now()): Promise<void> {
  await withTileIntegrityLock(() => transactProjectRows((rows, store) => {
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
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
    if (collectProjectsTileIds(rows.projects).has(tileDocumentId)
      || rows.values.some(value => isRecord(value) && value.id === tileMaintenanceId(tileDocumentId))) {
      throw new Error('The requested snapshot identity is already referenced or reserved.');
    }
    // A random safe integer keeps the existing strict maintenance grammar and leaves room for lease increments.
    const fence = Number.parseInt(crypto.randomUUID().replace(/-/g, '').slice(0, 12), 16) + 1;
    store.put({ ...createTileMaintenanceRecord(tileDocumentId, 'provisioning', 'snapshot-provision', now,
      now + TILE_PROVISIONING_GRACE_MS), fence });
    return fence;
  }));
}

/** Cancel only this failed creator's unchanged reservation; never physical bytes or another lease. */
export async function cancelFreshTileProvisioningV1(tileDocumentId: string, fence: number): Promise<boolean> {
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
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
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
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
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
    const project = rows.projects.find((candidate) => candidate.id === projectId);
    if (!project) return { status: 'missing' } as const;
    const next = {
      ...project,
      updatedAt: Math.max(updatedAt, project.updatedAt + 1),
      documents: [...project.documents, ref],
    };
    assertProjectStorable(next);
    const added = collectProjectTileIds({ ...project, documents: [ref] });
    assertCanAddTileReferences(added, rows.maintenance);
    store.put(next);
    cancelMaintenanceForReferences(store, added);
    return { status: 'changed', project: next } as const;
  }));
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
      collectProjectsTileIds(projectsAfter),
      'document-remove',
      now,
    );
    return { status: 'changed', project: next } as const;
  }));
}

/** Fresh-preimage ref-set mutation for version push and other specialized paths. */
export async function mutateProjectTileReferences(
  projectId: string,
  transform: (project: LibraryProject) => LibraryProject | null,
  reason: TileMaintenanceReason,
  now = Date.now(),
  context?: { ticket: import('./creativeContinuityDb').ProjectContextTicketV1; incarnation: string; manifestDigest: string; refused: () => void },
  lifecycle?: { expectedIncarnation: string; refused: () => void },
): Promise<ProjectMutationResult> {
  const check = context ? (await import('./creativeContinuityDb')).projectContextTicketMatchesStorageV1 : null;
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
    const project = rows.projects.find((candidate) => candidate.id === projectId);
    if (!project) return { status: 'missing' } as const;
    if (lifecycle && projectIncarnation(rows, projectId) !== lifecycle.expectedIncarnation) {
      lifecycle.refused(); return { status: 'no-op', project } as const;
    }
    if (context && (projectIncarnation(rows, projectId) !== context.incarnation || !check?.(context.ticket, projectId, context.manifestDigest,
      rows.projects, rows.creativeExamples ?? [], rows.creativeContinuity ?? []))) {
      context.refused(); return { status: 'no-op', project } as const;
    }
    const next = transform(project);
    if (!next || next === project) return { status: 'no-op', project } as const;
    if (next.id !== projectId) throw new Error('A library project mutation cannot change the project id.');
    assertProjectStorable(next);
    const beforeIds = collectProjectTileIds(project);
    const afterIds = collectProjectTileIds(next);
    const added = new Set([...afterIds].filter((id) => !beforeIds.has(id)));
    const dropped = new Set([...beforeIds].filter((id) => !afterIds.has(id)));
    assertCanAddTileReferences(added, rows.maintenance);
    const projectsAfter = replaceProjectInRows(rows.projects, next);
    store.put(next);
    cancelMaintenanceForReferences(store, afterIds);
    journalDroppedTiles(store, rows, dropped, collectProjectsTileIds(projectsAfter), reason, now);
    return { status: 'changed', project: next } as const;
  }, undefined, context !== undefined));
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
  next: {
    tileDocumentId: string;
    estimatedBytes: number;
    fidelity?: SnapshotFidelity;
    title?: string;
    width?: number;
    height?: number;
    layerCount?: number;
    revision?: number;
  },
  versionId: string,
  savedAt: number,
): Promise<ProjectMutationResult> {
  return mutateProjectTileReferences(projectId, (project) => {
    const ref = project.documents.find((document) => document.id === refId);
    if (!ref || ref.source.kind !== 'snapshot') return null;
    const archivedHead: LibraryDocumentVersion = {
      id: versionId,
      tileDocumentId: ref.source.tileDocumentId,
      savedAt,
      estimatedBytes: ref.storageBytes ?? 0,
      revisionAtSave: ref.revisionAtAdd ?? 0,
      fidelity: ref.source.fidelity,
      title: ref.title,
      width: ref.width,
      height: ref.height,
      layerCount: ref.layerCount,
    };
    const combined = [...(ref.versions ?? []), archivedHead].sort(
      (a, b) => (a.savedAt - b.savedAt) || a.id.localeCompare(b.id),
    );
    const retainedVersions = combined.slice(Math.max(0, combined.length - MAX_DOCUMENT_VERSIONS));
    const updatedRef: LibraryDocumentRef = {
      ...ref,
      source: { kind: 'snapshot', tileDocumentId: next.tileDocumentId, fidelity: next.fidelity ?? ref.source.fidelity },
      storageBytes: next.estimatedBytes,
      title: next.title ?? ref.title,
      width: next.width ?? ref.width,
      height: next.height ?? ref.height,
      layerCount: next.layerCount ?? ref.layerCount,
      revisionAtAdd: next.revision ?? ref.revisionAtAdd,
      versions: retainedVersions,
    };
    return {
      ...project,
      updatedAt: Math.max(savedAt, project.updatedAt + 1),
      documents: project.documents.map((document) => (document.id === refId ? updatedRef : document)),
    };
  }, 'version-eviction', savedAt);
}

/**
 * CR4 § 3.3 — the capacity-safe version push. It NEVER evicts.
 *
 * `pushProjectDocumentVersion` above archives the current head and then keeps
 * only the newest `MAX_DOCUMENT_VERSIONS`, silently dropping the oldest. That
 * is the right behaviour for an ordinary save: the operator asked to save, and
 * a rolling window is what they expect.
 *
 * It is the wrong behaviour for a *recovery precondition*. A restore point
 * exists so an unreviewed edit can be undone, and paying for the newest
 * recovery point by destroying the oldest one is not a safe trade — it removes
 * the recovery an operator may be relying on to get back further. So this
 * variant refuses at the cap instead, and the caller falls back to asking for
 * review rather than proceeding without a way back.
 *
 * The check and the mutation are one tile-reference transaction, which is the
 * whole point: a precheck followed by the ordinary push can pass the check and
 * then evict, because another writer filled the last slot in between.
 *
 * `unchanged` is reserved for a project or ref that is simply not there any
 * more; it is deliberately distinct from `refused`, which is a full ref that
 * still exists. A caller may retry after freeing a slot only in the second case.
 */
export type CapacitySafeVersionRefusalV1 =
  | 'version-slots-full'
  | 'source-moved'
  | 'context-moved'
  | 'ref-not-snapshot'
  // CR9 § 3A — the compare-and-swap refusals. Each one names exactly which
  // expectation moved under the caller between reservation and commit.
  | 'head-moved'
  | 'version-count-moved'
  | 'project-chain-moved'
  | 'version-already-reserved'
  | 'reserved-version-missing';

export type CapacitySafeVersionResultV1 =
  | { readonly status: 'changed'; readonly project: LibraryProject }
  | { readonly status: 'refused'; readonly reason: CapacitySafeVersionRefusalV1 }
  | { readonly status: 'unchanged' };

/**
 * CR9 § 3A — the two extra modes this one operation learned, and why there is
 * no second primitive beside it.
 *
 * `archive-head` is CR4's landed behaviour and the default: the outgoing head
 * becomes one new version and `next` becomes the head, in one transaction,
 * refusing rather than evicting at the cap.
 *
 * A cross-document rollout needs the same transaction split into two halves,
 * because the durable road back has to exist *before* the edit that needs it:
 *
 * - `preserve-head` appends a version record pointing at the **existing** head
 *   tile and leaves the head exactly where it is. That is the pre-run restore
 *   point. It costs one slot and copies no tile.
 * - `install-head` installs `next` as the head **without archiving the old head
 *   a second time**, because the reservation already archived it. The version
 *   list does not grow.
 *
 * Both halves take an explicit expectation set, and a mismatch refuses without
 * touching anything. Without it the pair is a check-then-use race across two
 * awaits: another writer can move the head, spend the last slot, or restore an
 * older version between the reservation and the commit, and a commit that
 * ignored that would silently discard someone else's work.
 */
export interface CapacitySafeVersionOptionsV1 {
  /** Live source/Keep fence, evaluated synchronously in the write transaction. */
  readonly assertMaySave?: () => boolean;
  readonly mode: 'archive-head' | 'preserve-head' | 'install-head';
  /** The head tile this caller believes is installed right now. */
  readonly expectedHeadTileDocumentId?: string;
  readonly expectedHeadRevisionAtAdd?: number | null;
  /** Optional saved example source, compared in this same publication transaction. */
  readonly expectedExampleHead?: Readonly<{ documentRefId: string; headTileDocumentId: string; revisionAtAdd: number | null; versionCount: number }>;
  readonly projectContext?: Readonly<{ ticket: import('./creativeContinuityDb').ProjectContextTicketV1; incarnation: string; manifestDigest: string }>;
  /** The number of retained versions this caller believes exists right now. */
  readonly expectedVersionCount?: number;
  /** The project `updatedAt` this caller believes is current right now. */
  readonly expectedProjectUpdatedAt?: number;
  /** `install-head` only: the reservation that must still point at the pre-run head. */
  readonly reservedVersionId?: string;
}

export async function pushProjectDocumentVersionIfCapacityV1(
  projectId: string,
  refId: string,
  next: {
    tileDocumentId: string;
    estimatedBytes: number;
    fidelity?: SnapshotFidelity;
    title?: string;
    width?: number;
    height?: number;
    layerCount?: number;
    revision?: number;
  },
  versionId: string,
  savedAt: number,
  options?: CapacitySafeVersionOptionsV1,
): Promise<CapacitySafeVersionResultV1> {
  // Freeze the supplied expectations before waiting for the lock/transaction.
  options = options ? { ...options, ...(options.expectedExampleHead ? { expectedExampleHead: { ...options.expectedExampleHead } } : {}), ...(options.projectContext ? { projectContext: { ...options.projectContext } } : {}) } : undefined;
  next = { ...next };
  const mode = options?.mode ?? 'archive-head';
  // The transform runs exactly once, inside the transaction, so this closure is
  // the only way to tell "there was no room" apart from "there was no ref".
  let refusal: CapacitySafeVersionRefusalV1 | null = null;

  const result = await mutateProjectTileReferences(projectId, (project) => {
    refusal = null;
    const ref = project.documents.find((document) => document.id === refId);
    if (!ref) return null;
    if (ref.source.kind !== 'snapshot') {
      refusal = 'ref-not-snapshot';
      return null;
    }
    const retained = ref.versions ?? [];
    if (options?.assertMaySave && !options.assertMaySave()) {
      refusal = 'source-moved';
      return null;
    }
    if (options) {
      if (options.expectedExampleHead) {
        const expected = options.expectedExampleHead;
        const example = project.documents.find(document => document.id === expected.documentRefId);
        if (!example || example.source.kind !== 'snapshot' || example.source.tileDocumentId !== expected.headTileDocumentId
          || (example.revisionAtAdd ?? null) !== expected.revisionAtAdd || (example.versions?.length ?? 0) !== expected.versionCount) {
          refusal = 'source-moved'; return null;
        }
      }
      // The compare-and-swap, stated once for every mode that supplies one.
      if (options.expectedHeadTileDocumentId !== undefined
        && options.expectedHeadTileDocumentId !== ref.source.tileDocumentId) {
        refusal = 'head-moved';
        return null;
      }
      if (options.expectedHeadRevisionAtAdd !== undefined && options.expectedHeadRevisionAtAdd !== (ref.revisionAtAdd ?? null)) {
        refusal = 'head-moved'; return null;
      }
      if (options.expectedVersionCount !== undefined && options.expectedVersionCount !== retained.length) {
        refusal = 'version-count-moved';
        return null;
      }
      if (options.expectedProjectUpdatedAt !== undefined && options.expectedProjectUpdatedAt !== project.updatedAt) {
        refusal = 'project-chain-moved';
        return null;
      }
    }
    if (mode === 'install-head') {
      // The reservation is the whole authority for skipping the archive. If it
      // is gone, or no longer points at the head it was minted against, this
      // commit would install a head with no proven way back.
      const reserved = options?.reservedVersionId === undefined
        ? undefined
        : retained.find((version) => version.id === options.reservedVersionId);
      if (!reserved || reserved.tileDocumentId !== ref.source.tileDocumentId) {
        refusal = 'reserved-version-missing';
        return null;
      }
      const installedRef: LibraryDocumentRef = {
        ...ref,
        source: { kind: 'snapshot', tileDocumentId: next.tileDocumentId, fidelity: next.fidelity ?? ref.source.fidelity },
        storageBytes: next.estimatedBytes,
        title: next.title ?? ref.title,
        width: next.width ?? ref.width,
        height: next.height ?? ref.height,
        layerCount: next.layerCount ?? ref.layerCount,
        revisionAtAdd: next.revision ?? ref.revisionAtAdd,
        // Deliberately the same array: the outgoing head was archived by the
        // reservation, and archiving it again would spend a second slot for one
        // edit and leave two identical restore points.
        versions: retained,
      };
      return {
        ...project,
        updatedAt: Math.max(savedAt, project.updatedAt + 1),
        documents: project.documents.map((document) => (document.id === refId ? installedRef : document)),
      };
    }
    const archivedHead: LibraryDocumentVersion = {
      id: versionId,
      tileDocumentId: ref.source.tileDocumentId,
      savedAt,
      estimatedBytes: ref.storageBytes ?? 0,
      revisionAtSave: ref.revisionAtAdd ?? 0,
      fidelity: ref.source.fidelity,
      title: ref.title,
      width: ref.width,
      height: ref.height,
      layerCount: ref.layerCount,
    };
    if (mode === 'preserve-head' && retained.some((version) => version.id === versionId)) {
      // A retry after an ambiguous failure must reuse the slot it already paid
      // for, so an existing reservation is reported rather than duplicated.
      refusal = 'version-already-reserved';
      return null;
    }
    const combined = [...retained, archivedHead].sort(
      (a, b) => (a.savedAt - b.savedAt) || a.id.localeCompare(b.id),
    );
    // The refusal, stated once: no slice, no eviction, no "keep the newest".
    if (combined.length > MAX_DOCUMENT_VERSIONS) {
      refusal = 'version-slots-full';
      return null;
    }
    if (mode === 'preserve-head') {
      // `next` describes the head AFTER the call, and this mode does not move
      // it, so it must name the tile that is already installed. Stating it
      // twice is the point: a caller that has lost track of the head cannot
      // reserve a version against a photo it is not looking at.
      if (next.tileDocumentId !== ref.source.tileDocumentId) {
        refusal = 'head-moved';
        return null;
      }
      // The head is not touched at all — not its tile, not its bytes, not its
      // title, not its revision. Only the version list grows, by one record
      // pointing at the tile that is still installed. Every other field of
      // `next` is deliberately ignored here; the archive mode below is the one
      // that adopts them.
      const reservedRef: LibraryDocumentRef = { ...ref, versions: combined };
      return {
        ...project,
        updatedAt: Math.max(savedAt, project.updatedAt + 1),
        documents: project.documents.map((document) => (document.id === refId ? reservedRef : document)),
      };
    }
    const updatedRef: LibraryDocumentRef = {
      ...ref,
      source: { kind: 'snapshot', tileDocumentId: next.tileDocumentId, fidelity: next.fidelity ?? ref.source.fidelity },
      storageBytes: next.estimatedBytes,
      title: next.title ?? ref.title,
      width: next.width ?? ref.width,
      height: next.height ?? ref.height,
      layerCount: next.layerCount ?? ref.layerCount,
      revisionAtAdd: next.revision ?? ref.revisionAtAdd,
      versions: combined,
    };
    return {
      ...project,
      updatedAt: Math.max(savedAt, project.updatedAt + 1),
      documents: project.documents.map((document) => (document.id === refId ? updatedRef : document)),
    };
  }, 'version-eviction', savedAt, options?.projectContext ? { ...options.projectContext, refused: () => { refusal = 'context-moved'; } } : undefined);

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
export interface RestoreProjectDocumentVersionExpectationV1 {
  /** Required by Creative Partner; omitted only by compatible legacy callers. */
  readonly expectedProjectIncarnation?: string;
  readonly expectedProjectUpdatedAt: number;
  readonly expectedHeadTileDocumentId: string;
  /** Undefined means the reviewed head had no legacy revision field. */
  readonly expectedHeadRevisionAtAdd: number | undefined;
  /** The version entry id remains the restore function's `versionId` argument. */
  readonly expectedVersionTileDocumentId: string;
  readonly expectedVersionRevisionAtSave: number;
  readonly expectedVersionSavedAt: number;
}

export type RestoreProjectDocumentVersionConflictV1 =
  | 'project-incarnation-moved'
  | 'open-in-editor'
  | 'project-chain-moved'
  | 'ref-missing'
  | 'ref-not-snapshot'
  | 'head-moved'
  | 'version-missing'
  | 'version-moved'
  | 'archive-id-conflict';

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
): Promise<ProjectMutationResult>;
export function restoreProjectDocumentVersion(
  projectId: string,
  refId: string,
  versionId: string,
  archivedHeadId: string,
  savedAt: number,
  expected: RestoreProjectDocumentVersionExpectationV1,
  assertMayRestore?: () => boolean,
): Promise<RestoreProjectDocumentVersionResultV1>;
export async function restoreProjectDocumentVersion(
  projectId: string,
  refId: string,
  versionId: string,
  archivedHeadId: string,
  savedAt: number,
  expected?: RestoreProjectDocumentVersionExpectationV1,
  assertMayRestore?: () => boolean,
): Promise<RestoreProjectDocumentVersionResultV1> {
  // Snapshot primitive expectations before yielding. A caller changing its
  // review object while the lock is pending must not change what was approved.
  const expectation = expected === undefined ? undefined : { ...expected };
  let conflict: RestoreProjectDocumentVersionConflictV1 | null = null;
  const result = await mutateProjectTileReferences(projectId, (project) => {
    const ref = project.documents.find((document) => document.id === refId);
    if (expectation) {
      if (assertMayRestore && !assertMayRestore()) {
        conflict = 'open-in-editor';
        return null;
      }
      if (project.updatedAt !== expectation.expectedProjectUpdatedAt) {
        conflict = 'project-chain-moved';
        return null;
      }
      if (!ref) {
        conflict = 'ref-missing';
        return null;
      }
      if (ref.source.kind !== 'snapshot') {
        conflict = 'ref-not-snapshot';
        return null;
      }
      if (ref.source.tileDocumentId !== expectation.expectedHeadTileDocumentId
        || ref.revisionAtAdd !== expectation.expectedHeadRevisionAtAdd) {
        conflict = 'head-moved';
        return null;
      }
    }
    if (!ref || ref.source.kind !== 'snapshot') return null;
    const target = (ref.versions ?? []).find((version) => version.id === versionId);
    if (expectation) {
      if (!target) {
        conflict = 'version-missing';
        return null;
      }
      if (target.tileDocumentId !== expectation.expectedVersionTileDocumentId
        || target.revisionAtSave !== expectation.expectedVersionRevisionAtSave
        || target.savedAt !== expectation.expectedVersionSavedAt) {
        conflict = 'version-moved';
        return null;
      }
      // A new archive identity must distinguish the outgoing head from the
      // reviewed target and every retained version for later reconciliation.
      if (!archivedHeadId || (ref.versions ?? []).some((version) => version.id === archivedHeadId)) {
        conflict = 'archive-id-conflict';
        return null;
      }
    }
    if (!target) return null;
    const archivedHead: LibraryDocumentVersion = {
      id: archivedHeadId,
      tileDocumentId: ref.source.tileDocumentId,
      savedAt,
      estimatedBytes: ref.storageBytes ?? 0,
      revisionAtSave: ref.revisionAtAdd ?? 0,
      fidelity: ref.source.fidelity,
      title: ref.title,
      width: ref.width,
      height: ref.height,
      layerCount: ref.layerCount,
    };
    const versions = (ref.versions ?? []).map((version) => version.id === versionId ? archivedHead : version);
    const updatedRef: LibraryDocumentRef = {
      ...ref,
      title: target.title ?? ref.title,
      width: target.width ?? ref.width,
      height: target.height ?? ref.height,
      layerCount: target.layerCount ?? ref.layerCount,
      source: { kind: 'snapshot', tileDocumentId: target.tileDocumentId, fidelity: target.fidelity },
      storageBytes: target.estimatedBytes,
      revisionAtAdd: target.revisionAtSave,
      versions,
    };
    return {
      ...project,
      updatedAt: Math.max(savedAt, project.updatedAt + 1),
      documents: project.documents.map((document) => document.id === refId ? updatedRef : document),
    };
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
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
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
    return duplicate;
  }));
}

// ── 6. Project Loads, Deletion, and Maintenance ───────────────────────────────

async function loadProjectFromStorage(id: string): Promise<LibraryProject | null> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; the Library project cannot be loaded.');
  }

  await libraryMutationQueue;
  const value = await runStore<unknown>(PROJECTS_STORE, 'readonly', (store) => store.get(id));
  return isLibraryProject(value) ? value : null;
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
    throw new Error('IndexedDB is unavailable; Library projects cannot be loaded.');
  }

  await libraryMutationQueue;
  const values = await runStore<unknown[]>(PROJECTS_STORE, 'readonly', (store) => store.getAll());
  return values.filter(isLibraryProject).sort((a, b) => b.updatedAt - a.updatedAt);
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
const PROJECT_SYNC_CONSENT_KEYS_V1 = [
  'id', 'version', 'projectIncarnation', 'boundUserId', 'consentEpoch', 'enabled',
] as const;
const PROJECT_SYNC_OPERATION_KEYS_V2 = [
  'id', 'version', 'projectIncarnation', 'boundUserId', 'consentEpoch', 'operationId', 'kind',
  'requestFingerprint',
] as const;
const PROJECT_SYNC_WRITE_REPLAY_KEYS_V2 = [
  'id', 'version', 'boundUserId', 'operationId', 'projectUpdatedAt', 'request',
] as const;
const PROJECT_SYNC_WRITE_REQUEST_KEYS_V2 = [
  'version', 'projectId', 'expected', 'explicitCreate', 'manifest',
] as const;
const PROJECT_SYNC_WRITE_EXPECTED_KEYS_V2 = ['generation', 'rev', 'exists'] as const;
const PROJECT_SYNC_WRITE_MANIFEST_KEYS_V2 = ['documentId', 'sha256', 'byteLength'] as const;
const SHA256_V1 = /^[0-9a-f]{64}$/;

function hasExactOwnDataKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value).sort();
  return keys.length === expected.length && expected.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return keys.includes(key) && descriptor !== undefined && 'value' in descriptor;
  });
}

function parseProjectSyncWriteReplayV2(value: unknown, projectId: string): ProjectSyncWriteReplayV2 | null {
  if (!isRecord(value) || !hasExactOwnDataKeys(value, PROJECT_SYNC_WRITE_REPLAY_KEYS_V2)
    || !Array.isArray(value.id) || value.id.length !== 2
    || value.id[0] !== 'project-sync-write-replay-v2' || value.id[1] !== projectId
    || value.version !== 'project-sync-write-replay-v2'
    || typeof value.boundUserId !== 'string' || !UUID_V1.test(value.boundUserId)
    || typeof value.operationId !== 'string' || !UUID_V1.test(value.operationId)
    || typeof value.projectUpdatedAt !== 'number' || !Number.isSafeInteger(value.projectUpdatedAt)
    || !isRecord(value.request) || !hasExactOwnDataKeys(value.request, PROJECT_SYNC_WRITE_REQUEST_KEYS_V2)) return null;
  const request = value.request;
  if (request.version !== 'project-backup-write-v2' || request.projectId !== projectId
    || typeof request.explicitCreate !== 'boolean' || !Array.isArray(request.manifest)
    || request.manifest.length > 64) return null;
  if (request.expected !== null && (!isRecord(request.expected)
    || !hasExactOwnDataKeys(request.expected, PROJECT_SYNC_WRITE_EXPECTED_KEYS_V2)
    || typeof request.expected.generation !== 'string' || !UUID_V1.test(request.expected.generation)
    || typeof request.expected.rev !== 'number' || !Number.isSafeInteger(request.expected.rev)
    || request.expected.rev < 0 || typeof request.expected.exists !== 'boolean')) return null;
  if (!request.manifest.every((item) => isRecord(item)
    && hasExactOwnDataKeys(item, PROJECT_SYNC_WRITE_MANIFEST_KEYS_V2)
    && typeof item.documentId === 'string' && item.documentId.length > 0 && item.documentId.length <= 512
    && typeof item.sha256 === 'string' && SHA256_V1.test(item.sha256)
    && typeof item.byteLength === 'number' && Number.isSafeInteger(item.byteLength)
    && item.byteLength > 0)) return null;
  if (utf8ByteLength(JSON.stringify(value)) > 32 * 1024) return null;
  return value as unknown as ProjectSyncWriteReplayV2;
}

function projectSyncWriteReplayV2(
  accountId: string,
  projectId: string,
  operationId: string,
  writeReplay: { readonly projectUpdatedAt: number; readonly request: ProjectSyncWriteRequestSnapshotV2 },
): ProjectSyncWriteReplayV2 {
  const value: ProjectSyncWriteReplayV2 = {
    id: projectSyncWriteReplayKeyV2(projectId) as ['project-sync-write-replay-v2', string],
    version: 'project-sync-write-replay-v2',
    boundUserId: accountId,
    operationId,
    projectUpdatedAt: writeReplay.projectUpdatedAt,
    request: writeReplay.request,
  };
  const parsed = parseProjectSyncWriteReplayV2(value, projectId);
  if (!parsed) throw new Error('The Cloud backup replay snapshot is malformed.');
  return parsed;
}

function isProjectSyncConsentKeyV1(value: unknown, projectId?: string): boolean {
  return Array.isArray(value) && value.length === 2 && value[0] === 'project-sync-consent-v1'
    && typeof value[1] === 'string' && (projectId === undefined || value[1] === projectId);
}

function parseProjectSyncConsentV1(value: unknown, projectId?: string): ProjectSyncConsentV1 | null {
  if (!isRecord(value) || !isProjectSyncConsentKeyV1(value.id, projectId)) return null;
  const keys = Object.keys(value).sort();
  if (keys.length !== PROJECT_SYNC_CONSENT_KEYS_V1.length
    || !PROJECT_SYNC_CONSENT_KEYS_V1.every((key) => keys.includes(key))) return null;
  if (!PROJECT_SYNC_CONSENT_KEYS_V1.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && 'value' in descriptor;
  })) return null;
  if (value.version !== 'project-sync-consent-v1'
    || typeof value.projectIncarnation !== 'string' || !UUID_V1.test(value.projectIncarnation)
    || typeof value.boundUserId !== 'string' || !UUID_V1.test(value.boundUserId)
    || typeof value.consentEpoch !== 'string' || !UUID_V1.test(value.consentEpoch)
    || typeof value.enabled !== 'boolean') return null;
  if (utf8ByteLength(JSON.stringify(value)) > 1024) return null;
  return value as unknown as ProjectSyncConsentV1;
}

function rawProjectSyncConsentV1(rows: ProjectRows, projectId: string): unknown {
  return rows.values.find((value) => isRecord(value) && isProjectSyncConsentKeyV1(value.id, projectId));
}

function isProjectSyncOperationKeyV2(value: unknown, projectId?: string): boolean {
  return Array.isArray(value) && value.length === 2 && value[0] === 'project-sync-operation-v2'
    && typeof value[1] === 'string' && (projectId === undefined || value[1] === projectId);
}

function parseProjectSyncOperationV2(value: unknown, projectId?: string): ProjectSyncOperationV2 | null {
  if (!isRecord(value) || !isProjectSyncOperationKeyV2(value.id, projectId)) return null;
  const keys = Object.keys(value).sort();
  if (keys.length !== PROJECT_SYNC_OPERATION_KEYS_V2.length
    || !PROJECT_SYNC_OPERATION_KEYS_V2.every((key) => keys.includes(key))) return null;
  if (!PROJECT_SYNC_OPERATION_KEYS_V2.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && 'value' in descriptor;
  })) return null;
  if (value.version !== 'project-sync-operation-v2'
    || (value.projectIncarnation !== null
      && (typeof value.projectIncarnation !== 'string' || !UUID_V1.test(value.projectIncarnation)))
    || typeof value.boundUserId !== 'string' || !UUID_V1.test(value.boundUserId)
    || (value.consentEpoch !== null
      && (typeof value.consentEpoch !== 'string' || !UUID_V1.test(value.consentEpoch)))
    || typeof value.operationId !== 'string' || !UUID_V1.test(value.operationId)
    || (value.kind !== 'write' && value.kind !== 'delete')
    || typeof value.requestFingerprint !== 'string' || !SHA256_V1.test(value.requestFingerprint)) return null;
  if ((value.kind === 'write' && (value.projectIncarnation === null || value.consentEpoch === null))
    || utf8ByteLength(JSON.stringify(value)) > 1024) return null;
  return value as unknown as ProjectSyncOperationV2;
}

function rawProjectSyncOperationV2(rows: ProjectRows, projectId: string): unknown {
  return rows.values.find((value) => isRecord(value) && isProjectSyncOperationKeyV2(value.id, projectId));
}

function tolerantProjectIncarnationV1(rows: ProjectRows, id: string): string | null {
  const value = rows.values.find((candidate) => isRecord(candidate) && Array.isArray(candidate.id)
    && candidate.id.length === 2 && candidate.id[0] === 'project-incarnation-v1' && candidate.id[1] === id);
  return isRecord(value) && typeof value.incarnation === 'string' && UUID_V1.test(value.incarnation)
    ? value.incarnation : null;
}

function sameProjectSyncMetaV1(
  left: LibraryProjectSyncMeta | undefined,
  right: LibraryProjectSyncMeta | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.enabled === right.enabled && left.syncedAt === right.syncedAt
    && left.remoteRev === right.remoteRev && left.lastError === right.lastError
    && left.replacedRemoteAt === right.replacedRemoteAt;
}

function authorityFromRowsV1(
  rows: ProjectRows,
  accountId: string,
  projectId: string,
): ProjectSyncAuthorityStateV1 {
  const project = rows.projects.find((candidate) => candidate.id === projectId);
  if (!project) return { status: 'missing' };
  const raw = rawProjectSyncConsentV1(rows, projectId);
  if (raw === undefined) return { status: 'local-only', project, reason: 'missing-consent' };
  const consent = parseProjectSyncConsentV1(raw, projectId);
  if (!consent) return { status: 'local-only', project, reason: 'malformed-consent' };
  if (consent.boundUserId !== accountId) return { status: 'local-only', project, reason: 'account-mismatch' };
  const incarnation = tolerantProjectIncarnationV1(rows, projectId);
  if (incarnation === null || incarnation !== consent.projectIncarnation) {
    return { status: 'local-only', project, reason: 'incarnation-mismatch' };
  }
  if (!consent.enabled) return { status: 'local-only', project, reason: 'disabled' };
  return {
    status: 'enabled',
    project,
    fence: {
      projectId,
      projectIncarnation: incarnation,
      boundUserId: consent.boundUserId,
      consentEpoch: consent.consentEpoch,
      projectUpdatedAt: project.updatedAt,
      expectedSync: project.sync,
    },
  };
}

function conflictForFenceV1(
  rows: ProjectRows,
  fence: ProjectSyncFenceV1,
): ProjectSyncMutationResultV1 | null {
  const project = rows.projects.find((candidate) => candidate.id === fence.projectId);
  if (!project) return { status: 'missing' };
  const raw = rawProjectSyncConsentV1(rows, fence.projectId);
  const consent = parseProjectSyncConsentV1(raw, fence.projectId);
  if (raw !== undefined && !consent) return { status: 'conflict', project, reason: 'malformed-consent' };
  if (!consent || !consent.enabled) return { status: 'conflict', project, reason: 'disabled' };
  if (consent.boundUserId !== fence.boundUserId) return { status: 'conflict', project, reason: 'account-mismatch' };
  const incarnation = tolerantProjectIncarnationV1(rows, fence.projectId);
  if (incarnation !== fence.projectIncarnation || consent.projectIncarnation !== fence.projectIncarnation
    || consent.consentEpoch !== fence.consentEpoch) {
    return { status: 'conflict', project, reason: 'incarnation-mismatch' };
  }
  if (project.updatedAt !== fence.projectUpdatedAt) return { status: 'conflict', project, reason: 'project-changed' };
  if (!sameProjectSyncMetaV1(project.sync, fence.expectedSync)) return { status: 'conflict', project, reason: 'sync-changed' };
  return null;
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
export async function readProjectIncarnationV1(id: string): Promise<string | null> {
  return transactProjectRows((rows, store) => {
    if (!rows.projects.some(project => project.id === id)) return null;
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
  return transactProjectRows((rows) => authorityFromRowsV1(rows, accountId, projectId));
}

export async function readProjectSyncDeleteFenceV2(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncDeleteFenceV2 | null> {
  return transactProjectRows((rows) => {
    const authority = authorityFromRowsV1(rows, accountId, projectId);
    if (authority.status !== 'local-only' || authority.reason !== 'disabled') return null;
    const consent = parseProjectSyncConsentV1(rawProjectSyncConsentV1(rows, projectId), projectId);
    const incarnation = tolerantProjectIncarnationV1(rows, projectId);
    if (!consent || incarnation !== consent.projectIncarnation) return null;
    return {
      mode: 'disabled-delete',
      projectId,
      projectIncarnation: consent.projectIncarnation,
      boundUserId: consent.boundUserId,
      consentEpoch: consent.consentEpoch,
      projectUpdatedAt: authority.project.updatedAt,
      expectedSync: authority.project.sync,
    };
  });
}

export async function loadProjectSyncAuthoritiesForAccountV1(
  accountId: string,
): Promise<readonly ProjectSyncAuthorityStateV1[]> {
  return transactProjectRows((rows) => rows.projects.map((project) => authorityFromRowsV1(rows, accountId, project.id)));
}

export async function beginProjectSyncConsentV1(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncMutationResultV1> {
  if (!UUID_V1.test(accountId)) throw new Error('Cloud backup requires a valid account id.');
  return transactProjectRows((rows, store) => {
    const project = rows.projects.find((candidate) => candidate.id === projectId);
    if (!project) return { status: 'missing' };
    assertProjectStorable(project);
    const incarnation = tolerantProjectIncarnationV1(rows, projectId) ?? crypto.randomUUID();
    const nextSync: LibraryProjectSyncMeta = {
      enabled: true,
      syncedAt: null,
      remoteRev: null,
      lastError: null,
      replacedRemoteAt: null,
    };
    const next = { ...project, sync: nextSync };
    const authority: ProjectSyncConsentV1 = {
      id: projectSyncConsentKeyV1(projectId) as ['project-sync-consent-v1', string],
      version: 'project-sync-consent-v1',
      projectIncarnation: incarnation,
      boundUserId: accountId,
      consentEpoch: crypto.randomUUID(),
      enabled: true,
    };
    assertProjectStorable(next);
    store.put({ id: projectIncarnationKey(projectId), incarnation });
    store.put(authority);
    store.put(next);
    return { status: 'changed', project: next, authority };
  });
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
  if (!UUID_V1.test(accountId) || !SHA256_V1.test(requestFingerprint)) {
    throw new Error('The Cloud backup operation identity is malformed.');
  }
  if (kind === 'write' && (fence === null || 'mode' in fence)) {
    throw new Error('A Cloud backup write requires an exact consent fence.');
  }
  if (writeReplay !== undefined && (kind !== 'write'
    || writeReplay.projectUpdatedAt !== fence?.projectUpdatedAt)) {
    throw new Error('The Cloud backup replay snapshot does not match its write fence.');
  }
  if (fence !== null && (fence.projectId !== projectId || fence.boundUserId !== accountId)) {
    throw new Error('The Cloud backup operation fence does not match its owner.');
  }
  return transactProjectRows((rows, store) => {
    if (fence !== null && !('mode' in fence)) {
      const conflict = conflictForFenceV1(rows, fence);
      if (conflict) {
        if (conflict.status === 'missing') return { status: 'missing' };
        if (conflict.status === 'conflict') return { status: 'conflict', reason: conflict.reason };
        throw new Error('The Cloud backup consent fence returned an invalid result.');
      }
    } else if (fence !== null) {
      const project = rows.projects.find((candidate) => candidate.id === projectId);
      if (!project) return { status: 'missing' };
      const consent = parseProjectSyncConsentV1(rawProjectSyncConsentV1(rows, projectId), projectId);
      const incarnation = tolerantProjectIncarnationV1(rows, projectId);
      if (!consent || consent.enabled || consent.boundUserId !== fence.boundUserId
        || consent.projectIncarnation !== fence.projectIncarnation
        || consent.consentEpoch !== fence.consentEpoch || incarnation !== fence.projectIncarnation
        || project.updatedAt !== fence.projectUpdatedAt
        || !sameProjectSyncMetaV1(project.sync, fence.expectedSync)) {
        return { status: 'conflict', reason: !consent ? 'malformed-consent' : 'disabled' };
      }
    } else if (rows.projects.some((project) => project.id === projectId)) {
      return { status: 'conflict', reason: 'disabled' };
    }
    const raw = rawProjectSyncOperationV2(rows, projectId);
    const existing = parseProjectSyncOperationV2(raw, projectId);
    const projectIncarnation = fence?.projectIncarnation ?? null;
    const consentEpoch = fence?.consentEpoch ?? null;
    if (existing
      && existing.boundUserId === accountId
      && existing.projectIncarnation === projectIncarnation
      && existing.consentEpoch === consentEpoch
      && existing.kind === kind
      && existing.requestFingerprint === requestFingerprint) {
      if (writeReplay) store.put(projectSyncWriteReplayV2(
        accountId, projectId, existing.operationId, writeReplay,
      ));
      return { status: 'ready', operation: existing, reused: true };
    }
    if (existing) return { status: 'occupied', operation: existing };
    const operation: ProjectSyncOperationV2 = {
      id: projectSyncOperationKeyV2(projectId) as ['project-sync-operation-v2', string],
      version: 'project-sync-operation-v2',
      projectIncarnation,
      boundUserId: accountId,
      consentEpoch,
      operationId: crypto.randomUUID(),
      kind,
      requestFingerprint,
    };
    store.put(operation);
    if (writeReplay) store.put(projectSyncWriteReplayV2(
      accountId, projectId, operation.operationId, writeReplay,
    ));
    return { status: 'ready', operation, reused: false };
  });
}

/** Removes only the exact durable operation identity observed by the caller. */
export async function clearProjectSyncOperationV2(
  projectId: string,
  accountId: string,
  operationId: string,
): Promise<boolean> {
  if (!UUID_V1.test(accountId) || !UUID_V1.test(operationId)) return false;
  return transactProjectRows((rows, store) => {
    const operation = parseProjectSyncOperationV2(rawProjectSyncOperationV2(rows, projectId), projectId);
    if (!operation || operation.operationId !== operationId) return false;
    const current = authorityFromRowsV1(rows, accountId, projectId);
    if (operation.boundUserId !== accountId && current.status !== 'enabled') return false;
    store.delete(projectSyncOperationKeyV2(projectId));
    store.delete(projectSyncWriteReplayKeyV2(projectId));
    return true;
  });
}

/** Reads the exact durable begin request for an unchanged current-account write. */
export async function readProjectSyncWriteReplayV2(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncWriteReplayV2 | null> {
  return transactProjectRows((rows) => {
    const operation = parseProjectSyncOperationV2(rawProjectSyncOperationV2(rows, projectId), projectId);
    const replay = parseProjectSyncWriteReplayV2(
      rows.values.find((value) => isRecord(value) && Array.isArray(value.id)
        && value.id[0] === 'project-sync-write-replay-v2' && value.id[1] === projectId),
      projectId,
    );
    const authority = authorityFromRowsV1(rows, accountId, projectId);
    return authority.status === 'enabled' && operation?.kind === 'write'
      && operation.boundUserId === accountId
      && operation.projectIncarnation === authority.fence.projectIncarnation
      && operation.consentEpoch === authority.fence.consentEpoch
      && replay?.boundUserId === accountId && replay.operationId === operation.operationId
      && replay.projectUpdatedAt === authority.project.updatedAt ? replay : null;
  });
}

/** Reads only the current account's exact durable v2 operation identity. */
export async function readProjectSyncOperationV2(
  accountId: string,
  projectId: string,
): Promise<ProjectSyncOperationV2 | null> {
  return transactProjectRows((rows) => {
    const operation = parseProjectSyncOperationV2(rawProjectSyncOperationV2(rows, projectId), projectId);
    return operation?.boundUserId === accountId ? operation : null;
  });
}

export async function disableProjectSyncConsentV1(
  fence: ProjectSyncFenceV1,
  nextSync: LibraryProjectSyncMeta,
): Promise<ProjectSyncMutationResultV1> {
  return transactProjectRows((rows, store) => {
    const conflict = conflictForFenceV1(rows, fence);
    if (conflict) return conflict;
    const project = rows.projects.find((candidate) => candidate.id === fence.projectId) as LibraryProject;
    const next = { ...project, sync: nextSync };
    const authority: ProjectSyncConsentV1 = {
      id: projectSyncConsentKeyV1(fence.projectId) as ['project-sync-consent-v1', string],
      version: 'project-sync-consent-v1',
      projectIncarnation: fence.projectIncarnation,
      boundUserId: fence.boundUserId,
      consentEpoch: crypto.randomUUID(),
      enabled: false,
    };
    assertProjectStorable(next);
    store.put(authority);
    store.put(next);
    return { status: 'changed', project: next, authority };
  });
}

/** Publishes delete progress only under the exact disabled-consent postimage. */
export async function commitDisabledProjectSyncMetaIfCurrentV2(
  fence: ProjectSyncDeleteFenceV2,
  nextSync: LibraryProjectSyncMeta,
): Promise<ProjectSyncMutationResultV1> {
  return transactProjectRows((rows, store) => {
    const project = rows.projects.find((candidate) => candidate.id === fence.projectId);
    if (!project) return { status: 'missing' };
    const consent = parseProjectSyncConsentV1(rawProjectSyncConsentV1(rows, fence.projectId), fence.projectId);
    const incarnation = tolerantProjectIncarnationV1(rows, fence.projectId);
    if (!consent) return { status: 'conflict', project, reason: 'malformed-consent' };
    if (consent.enabled || consent.boundUserId !== fence.boundUserId
      || consent.projectIncarnation !== fence.projectIncarnation
      || consent.consentEpoch !== fence.consentEpoch || incarnation !== fence.projectIncarnation) {
      return { status: 'conflict', project, reason: consent.boundUserId !== fence.boundUserId
        ? 'account-mismatch' : 'disabled' };
    }
    if (project.updatedAt !== fence.projectUpdatedAt) {
      return { status: 'conflict', project, reason: 'project-changed' };
    }
    if (!sameProjectSyncMetaV1(project.sync, fence.expectedSync)) {
      return { status: 'conflict', project, reason: 'sync-changed' };
    }
    const next = { ...project, sync: nextSync };
    assertProjectStorable(next);
    if (sameProjectSyncMetaV1(project.sync, nextSync)) {
      return { status: 'no-op', project, authority: consent };
    }
    store.put(next);
    return { status: 'changed', project: next, authority: consent };
  });
}

export async function commitProjectSyncMetaIfCurrentV1(
  fence: ProjectSyncFenceV1,
  nextSync: LibraryProjectSyncMeta,
): Promise<ProjectSyncMutationResultV1> {
  return transactProjectRows((rows, store) => {
    const conflict = conflictForFenceV1(rows, fence);
    if (conflict) return conflict;
    const project = rows.projects.find((candidate) => candidate.id === fence.projectId) as LibraryProject;
    const authority = parseProjectSyncConsentV1(
      rawProjectSyncConsentV1(rows, fence.projectId),
      fence.projectId,
    ) as ProjectSyncConsentV1;
    const next = { ...project, sync: nextSync };
    assertProjectStorable(next);
    if (sameProjectSyncMetaV1(project.sync, nextSync)) return { status: 'no-op', project, authority };
    store.put(next);
    return { status: 'changed', project: next, authority };
  });
}

export async function adoptRemoteProjectIfCurrentV1(
  fence: ProjectSyncFenceV1,
  buildNext: (fresh: LibraryProject) => LibraryProject,
  now = Date.now(),
): Promise<ProjectSyncMutationResultV1> {
  return withTileIntegrityLock(() => transactProjectRows((rows, store) => {
    const conflict = conflictForFenceV1(rows, fence);
    if (conflict) return conflict;
    const project = rows.projects.find((candidate) => candidate.id === fence.projectId) as LibraryProject;
    const authority = parseProjectSyncConsentV1(
      rawProjectSyncConsentV1(rows, fence.projectId),
      fence.projectId,
    ) as ProjectSyncConsentV1;
    const next = buildNext(project);
    if (next.id !== fence.projectId) throw new Error('A remote project adoption cannot change the project id.');
    assertProjectStorable(next);
    const beforeIds = collectProjectTileIds(project);
    const afterIds = collectProjectTileIds(next);
    const added = new Set([...afterIds].filter((id) => !beforeIds.has(id)));
    const dropped = new Set([...beforeIds].filter((id) => !afterIds.has(id)));
    assertCanAddTileReferences(added, rows.maintenance);
    const projectsAfter = replaceProjectInRows(rows.projects, next);
    store.put(next);
    cancelMaintenanceForReferences(store, afterIds);
    journalDroppedTiles(store, rows, dropped, collectProjectsTileIds(projectsAfter), 'project-replace', now);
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
  return transactProjectRows((rows, store) => {
    const retained = new Map<string, ProjectSyncConsentV1>();
    for (const value of rows.values) {
      if (!isRecord(value) || !isProjectSyncConsentKeyV1(value.id)) continue;
      const key = value.id as ['project-sync-consent-v1', string];
      const projectId = key[1];
      const consent = parseProjectSyncConsentV1(value, projectId);
      if (!consent || accountId === undefined || consent.boundUserId === accountId) {
        store.delete(key);
      } else {
        retained.set(projectId, consent);
      }
    }
    const operations = new Map<string, ProjectSyncOperationV2>();
    for (const value of rows.values) {
      if (!isRecord(value) || !isProjectSyncOperationKeyV2(value.id)) continue;
      const key = value.id as ['project-sync-operation-v2', string];
      const operation = parseProjectSyncOperationV2(value, key[1]);
      if (operation) operations.set(key[1], operation);
      if (!operation || accountId === undefined || operation.boundUserId === accountId) store.delete(key);
    }
    for (const value of rows.values) {
      if (!isRecord(value) || !Array.isArray(value.id) || value.id[0] !== 'project-sync-write-replay-v2') continue;
      const key = value.id as ['project-sync-write-replay-v2', string];
      const replay = parseProjectSyncWriteReplayV2(value, key[1]);
      const operation = operations.get(key[1]);
      if (!replay || !operation || operation.kind !== 'write'
        || operation.operationId !== replay.operationId
        || operation.boundUserId !== replay.boundUserId
        || accountId === undefined || replay.boundUserId === accountId) store.delete(key);
    }
    const changedProjects: LibraryProject[] = [];
    for (const project of rows.projects) {
      const consent = retained.get(project.id);
      const incarnation = tolerantProjectIncarnationV1(rows, project.id);
      if (consent?.enabled && consent.projectIncarnation === incarnation) continue;
      if (!project.sync) continue;
      const next: LibraryProject = { ...project, sync: {
        enabled: false,
        syncedAt: null,
        remoteRev: null,
        lastError: null,
        replacedRemoteAt: null,
      } };
      store.put(next);
      changedProjects.push(next);
    }
    return { complete: true, changedProjects };
  });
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
    projectIncarnation, readProjectIncarnation: readProjectIncarnationV1, projectIncarnationKey,
    projectSyncConsentKey: projectSyncConsentKeyV1, projectSyncOperationKey: projectSyncOperationKeyV2,
    projectSyncWriteReplayKey: projectSyncWriteReplayKeyV2,
    seriesCleanupKey,
    jsonBytes: creativeContinuityJsonBytes, journalDroppedTiles,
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
): Promise<LibraryProject | null> {
  return (await loadLibraryMaintenance()).deleteProjectWithTileIntegrity(id, now, expectedIncarnation);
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
    const empty = await withTileIntegrityLock(() => transactProjectRows(rows => rows.maintenance.size === 0 && collectProjectsTileIds(rows.projects).size === 0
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

export async function loadRecentAsset(id: string): Promise<RecentAsset | null> {
  if (!idbAvailable()) {
    return null;
  }

  try {
    await libraryMutationQueue;
    const value = await runStore<unknown>(RECENT_ASSETS_STORE, 'readonly', (store) => store.get(id));
    return isRecentAsset(value) ? value : null;
  } catch {
    return null;
  }
}

/** Loads every valid recent asset, newest-touched first. Corrupt records are skipped. */
async function loadRecentAssetsFromStorage(): Promise<RecentAsset[]> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; recent Library assets cannot be loaded.');
  }

  await libraryMutationQueue;
  const values = await runStore<unknown[]>(RECENT_ASSETS_STORE, 'readonly', (store) => store.getAll());
  return values.filter(isRecentAsset).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Strict companion to {@link loadRecentAssets}; used by Library hydration. */
export async function loadRecentAssetsStrict(): Promise<RecentAsset[]> {
  return loadRecentAssetsFromStorage();
}

export async function loadRecentAssets(): Promise<RecentAsset[]> {
  try {
    return await loadRecentAssetsFromStorage();
  } catch {
    return [];
  }
}

export async function deleteRecentAsset(id: string): Promise<void> {
  if (!idbAvailable()) {
    return;
  }

  try {
    await enqueueLibraryMutation(() => runStore(RECENT_ASSETS_STORE, 'readwrite', (store) => store.delete(id)));
  } catch {
    /* best-effort cleanup */
  }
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
    && isOptionalLayerCount(version.layerCount);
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

/** Optional version history: absent, or an array of well-shaped entries. */
function isOptionalVersions(value: unknown): value is readonly LibraryDocumentVersion[] | undefined {
  return value === undefined || (Array.isArray(value) && value.every(isLibraryDocumentVersion));
}

function isLibraryDocumentSource(value: unknown): value is LibraryDocumentSource {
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
    return Boolean(source.handle) && typeof source.handle === 'object';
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

function isLibraryDocumentRef(value: unknown): value is LibraryDocumentRef {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const ref = value as Partial<LibraryDocumentRef>;
  return isNonEmptyString(ref.id)
    && typeof ref.title === 'string'
    && validDimension(ref.width)
    && validDimension(ref.height)
    && typeof ref.layerCount === 'number'
    && Number.isInteger(ref.layerCount)
    && (ref.thumbnail === null || typeof ref.thumbnail === 'string')
    && typeof ref.addedAt === 'number'
    && Number.isFinite(ref.addedAt)
    && isLibraryDocumentSource(ref.source)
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
      || (typeof meta.replacedRemoteAt === 'number' && Number.isFinite(meta.replacedRemoteAt)));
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
    && project.documents.every(isLibraryDocumentRef)
    // Optional IMP7 fields: absent on v1 records, well-typed when present.
    && (project.notes === undefined || typeof project.notes === 'string')
    && projectBriefStorageError(project.brief) === null
    && projectDecisionsStorageError(project.decisions) === null
    && (project.colorTag === undefined || (typeof project.colorTag === 'string' && PROJECT_COLOR_TAGS.has(project.colorTag)))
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
