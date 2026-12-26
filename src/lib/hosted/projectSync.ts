/**
 * Typed client layer for opt-in project Cloud backup (IMP7 "Projects, Round 2").
 *
 * This module lives inside the lazy hosted chunk and is imported by nothing
 * eager: the wave-2 sync engine wires it to `registerProjectSyncBackend`, and
 * the UI never touches supabase-js directly. To keep the SDK's types out of this
 * file (and therefore out of the entry bundle), the transport is modelled by a
 * NARROW structural `SyncClient` interface covering exactly the supabase-js
 * surface we call. `asSyncClient` duck-checks the real client at the boundary so
 * unit tests can pass a plain object with no SDK dependency.
 *
 * Every value that crosses back from the server is validated strictly before it
 * reaches app state. A row with valid identity/fence metadata but historical,
 * unreadable `documents` is isolated in a delete-only descriptor; other malformed
 * rows throw. `remoteRowFromProject` is the single serialization boundary going
 * out — it structurally cannot leak handles, pixels, or local-only analytics.
 */

import { isRecord } from '@/lib/guards';
import { syncRefusalErrorText } from '@/lib/hosted/syncErrorCopy';
import { HostedApiError } from '@/lib/hosted/types';
import { PROJECT_COLOR_TAGS as MODEL_PROJECT_COLOR_TAGS } from '@/model/projectColorTags';

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

/** The eight project color swatches (mirrors the migration's CHECK constraint). */
export type ProjectColorTag = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'gray';

/**
 * The eight swatches as values. The union above stays this module's own mirror of
 * the migration's CHECK constraint; this assignment is what proves the mirror still
 * covers {@link import('@/model/projectColorTags').PROJECT_COLOR_TAGS} — a tag the
 * app gained and the constraint did not fails to compile here, and the companion
 * test covers the opposite direction.
 */
export const PROJECT_COLOR_TAGS: readonly ProjectColorTag[] = MODEL_PROJECT_COLOR_TAGS;

/**
 * How a backed-up document maps on the server. `'snapshot'` documents also have
 * a Storage object (the `.gimpshop` archive); `'device-file'` documents are the
 * user's own on-disk files and are never uploaded — only their metadata travels
 * so the detail view can flag "file on original device".
 */
export type RemoteDocumentKind = 'snapshot' | 'device-file';

export type RemoteArchiveRefV2 =
  | { readonly version: 'v2'; readonly path: string; readonly sha256: string; readonly byteLength: number }
  | { readonly version: 'legacy'; readonly path: string };

/** Per-document metadata carried in the `projects.documents` jsonb column. */
export interface RemoteDocumentMeta {
  id: string;
  title: string;
  width: number;
  height: number;
  layerCount: number;
  addedAt: number;
  kind: RemoteDocumentKind;
  archived: boolean;
  archive?: RemoteArchiveRefV2;
  thumbnail: string | null;
  /**
   * Lightroom-style cull metadata that DOES sync (editorial, exactly like
   * notes/colorTag): a star rating (integer 1–5) and a pick/reject flag. Both
   * are optional — absent means unrated / unflagged. History-class `versions[]`
   * deliberately never appears here (local-only per the upload contract).
   */
  rating?: number;
  flag?: 'pick' | 'reject';
}

/** One row of `public.projects`, in client (camelCase) form. */
export interface RemoteProjectRow {
  id: string;
  name: string;
  notes: string;
  colorTag: ProjectColorTag | null;
  createdAtMs: number;
  updatedAtMs: number;
  /** Server-owned drift counter; never sent by the client. */
  rev: number;
  /** Persistent server fence generation, retained across row deletion. */
  backupGeneration: string;
  documents: RemoteDocumentMeta[];
}

/**
 * Validated row fields that are sufficient for an exact v2 delete fence but
 * carry no document metadata or Storage paths.
 */
export interface UnreadableRemoteProjectRow {
  id: string;
  name: string;
  notes: string;
  colorTag: ProjectColorTag | null;
  createdAtMs: number;
  updatedAtMs: number;
  rev: number;
  backupGeneration: string;
  reason: 'unreadable-documents';
}

/**
 * Closed result of reading a historical remote row. Only the readable arm can
 * reach adoption, archive download, reconciliation, or an outbound write. The
 * unreadable arm deliberately exposes only display metadata and the server CAS
 * fence needed by an explicit delete.
 */
export type RemoteProjectDescriptor =
  | { readonly status: 'readable'; readonly project: RemoteProjectRow }
  | { readonly status: 'unreadable'; readonly project: UnreadableRemoteProjectRow };

/**
 * Structural view of a local `LibraryProject` for the outbound payload builder.
 * Modelled here (rather than importing `LibraryProject`) so this hosted lane
 * stays decoupled from the wave-1 Library schema additions; the real record
 * assigns structurally once those fields land.
 */
export interface SyncableProjectDocumentSource {
  readonly kind: 'handle' | 'snapshot' | 'placeholder';
  /** Only meaningful for `'placeholder'` refs, which remember the remote kind. */
  readonly remoteKind?: RemoteDocumentKind;
}

export interface SyncableProjectDocument {
  readonly id: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly layerCount: number;
  readonly thumbnail: string | null;
  readonly addedAt: number;
  readonly source: SyncableProjectDocumentSource;
  /** Cull rating (integer 1–5) — editorial metadata that syncs. Absent = unrated. */
  readonly rating?: number;
  /** Cull flag — editorial metadata that syncs. Absent = unflagged. */
  readonly flag?: 'pick' | 'reject';
}

export interface SyncableProject {
  readonly id: string;
  readonly name: string;
  readonly notes?: string;
  readonly colorTag?: ProjectColorTag | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly documents: readonly SyncableProjectDocument[];
}

export interface ProjectBackupFenceV2 {
  readonly generation: string;
  readonly rev: number;
  readonly exists: boolean;
}

export interface ProjectBackupProtocolV2 {
  readonly protocolVersion: 2;
  readonly legacyMutationsDenied: true;
  readonly maxManifestItems: 64;
  readonly maxObjectBytes: 52_428_800;
  readonly prepareTtlSeconds: 900;
  readonly idempotencyRetentionSeconds: 2_592_000;
}

export interface BeginProjectBackupWriteV2 {
  readonly version: 'project-backup-write-v2';
  readonly operationId: string;
  readonly projectId: string;
  readonly expected: ProjectBackupFenceV2 | null;
  readonly explicitCreate: boolean;
  readonly manifest: readonly {
    readonly documentId: string;
    readonly sha256: string;
    readonly byteLength: number;
  }[];
}

export interface PreparedUploadV2 {
  readonly documentId: string;
  readonly path: string;
  readonly sha256: string;
  readonly byteLength: number;
}

export type BeginWriteResultV2 =
  | {
      readonly outcome: 'ready';
      readonly operationId: string;
      readonly target: ProjectBackupFenceV2;
      readonly expiresAt: string;
      readonly uploads: readonly PreparedUploadV2[];
    }
  | {
      readonly outcome: 'conflict';
      readonly operationId: string;
      readonly current: ProjectBackupFenceV2;
      readonly cleanupPaths: readonly string[];
    }
  | {
      readonly outcome: 'committed' | 'current';
      readonly operationId: string;
      readonly generation: string;
      readonly rev: number;
      readonly exists: true;
    }
  | { readonly outcome: 'abandoned'; readonly operationId: string; readonly cleanupPaths: readonly string[] }
  | { readonly outcome: 'operation_mismatch'; readonly operationId: string };

export interface RemoteProjectWriteV2 {
  readonly id: string;
  readonly name: string;
  readonly notes: string;
  readonly colorTag: ProjectColorTag | null;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly documents: readonly RemoteDocumentMeta[];
}

export type CommitWriteResultV2 =
  | {
      readonly outcome: 'committed' | 'current';
      readonly operationId: string;
      readonly generation: string;
      readonly rev: number;
      readonly exists: true;
    }
  | {
      readonly outcome: 'conflict';
      readonly operationId: string;
      readonly current: ProjectBackupFenceV2;
      readonly cleanupPaths: readonly string[];
    }
  | { readonly outcome: 'operation_mismatch'; readonly operationId: string };

export interface DeleteProjectBackupV2 {
  readonly version: 'project-backup-delete-v2';
  readonly operationId: string;
  readonly projectId: string;
  readonly expected: ProjectBackupFenceV2;
}

export type DeleteResultV2 =
  | {
      readonly outcome: 'deleted' | 'current';
      readonly operationId: string;
      readonly generation: string;
      readonly rev: number;
      readonly exists: false;
      readonly cleanupPaths: readonly string[];
    }
  | {
      readonly outcome: 'conflict';
      readonly operationId: string;
      readonly current: ProjectBackupFenceV2;
      readonly cleanupPaths: readonly string[];
    }
  | { readonly outcome: 'operation_mismatch'; readonly operationId: string };

export interface CleanupBatchV2 {
  readonly operationId: string;
  readonly paths: readonly string[];
}

export type ProjectSyncRpcName =
  | 'get_project_backup_protocol_v2'
  | 'begin_project_backup_write_v2'
  | 'commit_project_backup_write_v2'
  | 'abandon_project_backup_write_v2'
  | 'delete_project_backup_v2'
  | 'list_project_backup_cleanup_v2'
  | 'complete_project_backup_cleanup_v2';

// ---------------------------------------------------------------------------
// Narrow structural supabase-js surface
// ---------------------------------------------------------------------------

/** `{ data, error }` envelope every supabase-js call resolves to. */
export interface SyncResult<T = unknown> {
  data: T;
  error: unknown;
  /** HTTP status from postgrest-js (`0` when `fetch` failed before a response). */
  status?: number;
}

export interface SyncSelectBuilder extends PromiseLike<SyncResult> {
  eq(column: string, value: string): PromiseLike<SyncResult>;
}

export interface SyncTable {
  select(columns?: string): SyncSelectBuilder;
}

export interface SyncStorageBucket {
  upload(path: string, body: unknown, options?: unknown): PromiseLike<SyncResult>;
  download(path: string): PromiseLike<SyncResult>;
  remove(paths: string[]): PromiseLike<SyncResult>;
}

export interface SyncStorage {
  from(bucket: string): SyncStorageBucket;
}

export interface SyncClient {
  from(table: string): SyncTable;
  storage: SyncStorage;
  rpc(name: ProjectSyncRpcName, args?: Readonly<Record<string, unknown>>): PromiseLike<SyncResult>;
}

const PROJECTS_TABLE = 'projects';
const PROJECT_FILES_BUCKET = 'project-files';
const PROJECT_ARCHIVE_CONTENT_TYPE = 'application/zip';
const PROJECT_COLUMNS = 'id,name,notes,color_tag,documents,created_at_ms,updated_at_ms,rev,backup_generation';

/** Storage object cap (50 MiB) — mirrors the bucket's `file_size_limit`. */
export const MAX_PROJECT_ARCHIVE_BYTES = 50 * 1024 * 1024;
/** Per-document thumbnail cap (48 KiB utf8) — mirrors `MAX_LIBRARY_THUMBNAIL_BYTES`. */
export const MAX_REMOTE_THUMBNAIL_BYTES = 48 * 1024;
/** Documents-per-project cap — mirrors the migration's jsonb array-length CHECK. */
export const MAX_REMOTE_DOCUMENTS = 64;

/** Structural id/path token guard — mirrors the migration's `projects_id_format`. */
const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

const SYNC_READ_TIMEOUT_MS = 20_000;
const SYNC_UNAVAILABLE_MESSAGE = 'The cloud backup service could not be reached.';
const SYNC_OFFLINE_MESSAGE = 'This device is offline, so Cloud backup could not be reached. Reconnect, then try again.';
const SYNC_AUTH_EXPIRED_MESSAGE = 'Your sign-in expired. Sign in again to resume Cloud backup.';
const SYNC_TIMEOUT_MESSAGE = 'The Cloud backup service did not respond in time. Check your connection and try again.';
const JWT_EXPIRED_PATTERN = /\bJWT expired\b/i;

function syncFailure(code: string, message: string, status = 502): HostedApiError {
  return new HostedApiError({ code, message, status });
}

function errorMessage(error: unknown, fallback: string): string {
  if (isRecord(error) && typeof error.message === 'string' && error.message.length > 0) {
    return syncRefusalErrorText(error.message) ?? error.message;
  }
  return fallback;
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function unavailableError(stage: string): HostedApiError {
  return new HostedApiError({
    code: 'project_sync_unavailable',
    details: { retryable: true, stage },
    message: isOffline() ? SYNC_OFFLINE_MESSAGE : SYNC_UNAVAILABLE_MESSAGE,
    status: 0,
  });
}

/**
 * Real `@supabase/supabase-js` calls default to `shouldThrowOnError = false`,
 * so `fetch()` rejections resolve `{ data: null, error }` instead of throwing:
 * `postgrest-js` resolves `status: 0`, and `storage-js` resolves a
 * `StorageUnknownError` (`__isStorageError: true`, no HTTP `status`, carries
 * `originalError`).
 */
function isResolvedTransportError(result: SyncResult): boolean {
  if (result.status === 0) return true;
  const { error } = result;
  if (!isRecord(error)) return false;
  if (error.status === 0) return true;
  if (error.name === 'StorageUnknownError') return true;
  return error.__isStorageError === true && error.status === undefined && 'originalError' in error;
}

function isAuthExpiredError(error: unknown): boolean {
  if (typeof error === 'string') return JWT_EXPIRED_PATTERN.test(error);
  if (!isRecord(error)) return false;
  if (error.code === 'PGRST301') return true;
  return typeof error.message === 'string' && JWT_EXPIRED_PATTERN.test(error.message);
}

/** Await a supabase-style builder, throwing a normalized `HostedApiError` on failure. */
async function runSync<T>(
  stage: string,
  request: PromiseLike<SyncResult>,
  timeoutMs?: number,
): Promise<T> {
  let result: SyncResult;
  let timer = null as ReturnType<typeof setTimeout> | null;
  let timeoutError = null as HostedApiError | null;
  try {
    if (timeoutMs !== undefined) {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = globalThis.setTimeout(() => {
          timeoutError = new HostedApiError({
            code: 'project_sync_timeout',
            details: { retryable: true, stage },
            message: SYNC_TIMEOUT_MESSAGE,
            status: 0,
          });
          reject(timeoutError);
        }, timeoutMs);
      });
      result = await Promise.race([request, timeout]);
    } else {
      result = await request;
    }
  } catch (cause) {
    if (timeoutError !== null && cause === timeoutError) {
      throw timeoutError;
    }
    throw unavailableError(stage);
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }
  if (!isRecord(result)) {
    throw syncFailure('project_sync_invalid_response', `The cloud backup service returned an unreadable response (${stage}).`);
  }
  if (result.error != null) {
    if (isResolvedTransportError(result)) {
      throw unavailableError(stage);
    }
    if (isAuthExpiredError(result.error)) {
      throw new HostedApiError({
        code: 'project_sync_auth_expired',
        details: { retryable: false, stage },
        message: SYNC_AUTH_EXPIRED_MESSAGE,
        status: 401,
      });
    }
    throw new HostedApiError({
      code: 'project_sync_failed',
      details: { retryable: true, stage },
      message: errorMessage(result.error, `The cloud backup request failed (${stage}).`),
      status: 502,
    });
  }
  return result.data as T;
}

// ---------------------------------------------------------------------------
// asSyncClient — structural duck-check at the boundary
// ---------------------------------------------------------------------------

/**
 * Narrows an opaque value (the supabase-js client held by the hosted gate) to
 * the `SyncClient` surface, verifying the exact methods we call are present.
 * Throws a `HostedApiError` — never returns a partially-typed client — so the
 * SDK's own types never have to be imported here.
 */
export function asSyncClient(value: unknown): SyncClient {
  if (!isRecord(value) || typeof value.from !== 'function' || !isRecord(value.storage)
    || typeof value.storage.from !== 'function' || typeof value.rpc !== 'function') {
    throw syncFailure(
      'project_sync_unavailable',
      'The cloud backup client is unavailable.',
      0,
    );
  }
  return value as unknown as SyncClient;
}

// ---------------------------------------------------------------------------
// Runtime validators (inbound)
// ---------------------------------------------------------------------------

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isBoundedInt(value: unknown, minimum: number, maximum: number): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= minimum && value <= maximum;
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function exactKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): boolean {
  const allowed = new Set([...required, ...optional]);
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key)) && keys.every((key) => allowed.has(key));
}

function validateArchiveRefV2(
  value: unknown,
  userId: string,
  projectId: string,
  documentId: string,
): RemoteArchiveRefV2 {
  const segments = typeof value === 'object' && value !== null && 'path' in value
    && typeof value.path === 'string' ? value.path.split('/') : [];
  if (!isRecord(value) || value.version !== 'v2'
    || !exactKeys(value, ['version', 'path', 'sha256', 'byteLength'])
    || typeof value.path !== 'string' || segments.length !== 7
    || segments[0] !== userId || segments[1] !== 'v2' || segments[2] !== projectId
    || !isUuid(segments[3]) || !isUuid(segments[4]) || segments[5] !== documentId
    || typeof value.sha256 !== 'string' || !SHA256_PATTERN.test(value.sha256)
    || segments[6] !== `${value.sha256}.gimpshop`
    || !isBoundedInt(value.byteLength, 1, MAX_PROJECT_ARCHIVE_BYTES)) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has an invalid archive reference.');
  }
  return {
    version: 'v2',
    path: value.path,
    sha256: value.sha256,
    byteLength: value.byteLength,
  };
}

function isColorTag(value: unknown): value is ProjectColorTag {
  return typeof value === 'string' && (PROJECT_COLOR_TAGS as readonly string[]).includes(value);
}

function isValidThumbnail(value: unknown): value is string | null {
  if (value === null) return true;
  return typeof value === 'string' && utf8ByteLength(value) <= MAX_REMOTE_THUMBNAIL_BYTES;
}

function validateRemoteDocument(value: unknown): RemoteDocumentMeta {
  if (!isRecord(value)) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document was malformed.');
  }
  if (!exactKeys(value, [
    'id', 'title', 'width', 'height', 'layerCount', 'addedAt', 'kind', 'archived', 'thumbnail',
  ], ['archive', 'rating', 'flag'])) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has unexpected fields.');
  }
  if (!isValidId(value.id)) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has an invalid id.');
  }
  if (typeof value.title !== 'string' || value.title.length > 400) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has an invalid title.');
  }
  if (!isBoundedInt(value.width, 1, 1_000_000) || !isBoundedInt(value.height, 1, 1_000_000)) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has invalid dimensions.');
  }
  if (!isBoundedInt(value.layerCount, 0, 100_000)) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has an invalid layer count.');
  }
  if (!isBoundedInt(value.addedAt, 0, Number.MAX_SAFE_INTEGER)) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has an invalid timestamp.');
  }
  if (value.kind !== 'snapshot' && value.kind !== 'device-file') {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has an invalid kind.');
  }
  if (typeof value.archived !== 'boolean') {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has an invalid archived flag.');
  }
  if ((!value.archived || value.kind !== 'snapshot') && value.archive !== undefined) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document has an invalid archive reference.');
  }
  if (!isValidThumbnail(value.thumbnail)) {
    throw syncFailure('project_sync_invalid_response', 'A backed-up document thumbnail exceeds the size cap.');
  }
  const meta: RemoteDocumentMeta = {
    id: value.id,
    title: value.title,
    width: value.width,
    height: value.height,
    layerCount: value.layerCount,
    addedAt: value.addedAt,
    kind: value.kind,
    archived: value.archived,
    thumbnail: value.thumbnail,
  };
  // Cull metadata is soft-validated: an invalid rating/flag is dropped rather
  // than rejecting the whole document, so a bad editorial value never costs the
  // user their pixels.
  if (isBoundedInt(value.rating, 1, 5)) {
    meta.rating = value.rating;
  }
  if (value.flag === 'pick' || value.flag === 'reject') {
    meta.flag = value.flag;
  }
  return meta;
}

type RemoteProjectHeader = Omit<UnreadableRemoteProjectRow, 'reason'>;

function remoteProjectHeaderFromColumns(value: unknown): RemoteProjectHeader {
  if (!isRecord(value)) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row was malformed.');
  }
  if (!isValidId(value.id)) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has an invalid id.');
  }
  if (typeof value.name !== 'string' || value.name.length < 1 || value.name.length > 200) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has an invalid name.');
  }
  const notes = value.notes ?? '';
  if (typeof notes !== 'string' || notes.length > 10_000) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has invalid notes.');
  }
  if (value.color_tag !== null && value.color_tag !== undefined && !isColorTag(value.color_tag)) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has an invalid color tag.');
  }
  if (!isBoundedInt(value.created_at_ms, 0, Number.MAX_SAFE_INTEGER)
    || !isBoundedInt(value.updated_at_ms, 0, Number.MAX_SAFE_INTEGER)) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has invalid timestamps.');
  }
  if (!isBoundedInt(value.rev, 1, Number.MAX_SAFE_INTEGER)) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has an invalid revision.');
  }
  if (!isUuid(value.backup_generation)) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has an invalid backup generation.');
  }
  return {
    id: value.id,
    name: value.name,
    notes,
    colorTag: isColorTag(value.color_tag) ? value.color_tag : null,
    createdAtMs: value.created_at_ms,
    updatedAtMs: value.updated_at_ms,
    rev: value.rev,
    backupGeneration: value.backup_generation,
  };
}

function remoteProjectDocumentsFromColumns(
  value: unknown,
  userId: string,
  projectId: string,
): RemoteDocumentMeta[] {
  if (!isRecord(value)) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row was malformed.');
  }
  if (!Array.isArray(value.documents) || value.documents.length > MAX_REMOTE_DOCUMENTS) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has an invalid document list.');
  }
  const documents = value.documents.map(validateRemoteDocument).map((document, index) => {
    const raw = (value.documents as unknown[])[index];
    if (!document.archived || document.kind !== 'snapshot') return document;
    const archiveValue = isRecord(raw) ? raw.archive : undefined;
    document.archive = archiveValue === undefined
      ? { version: 'legacy', path: objectPath(userId, projectId, document.id) }
      : validateArchiveRefV2(archiveValue, userId, projectId, document.id);
    return document;
  });
  return documents;
}

/**
 * Validates one raw `public.projects` row (snake_case columns) into a
 * `RemoteProjectRow`. Throws on any shape/range/size violation.
 */
export function remoteProjectRowFromColumns(value: unknown, userId: string): RemoteProjectRow {
  const header = remoteProjectHeaderFromColumns(value);
  return {
    ...header,
    documents: remoteProjectDocumentsFromColumns(value, userId, header.id),
  };
}

/**
 * Reads one remote row without letting malformed historical `documents` JSON
 * hide other valid rows. Invalid top-level identity/fence fields still reject
 * the response. Invalid document content becomes a delete-only descriptor and
 * never enters normal project state.
 */
export function remoteProjectDescriptorFromColumns(
  value: unknown,
  userId: string,
): RemoteProjectDescriptor {
  const header = remoteProjectHeaderFromColumns(value);
  try {
    return {
      status: 'readable',
      project: {
        ...header,
        documents: remoteProjectDocumentsFromColumns(value, userId, header.id),
      },
    };
  } catch (error) {
    if (!(error instanceof HostedApiError) || error.code !== 'project_sync_invalid_response') throw error;
    return {
      status: 'unreadable',
      project: { ...header, reason: 'unreadable-documents' },
    };
  }
}

// ---------------------------------------------------------------------------
// remoteRowFromProject — the single outbound serialization boundary
// ---------------------------------------------------------------------------

function remoteKindForSource(source: SyncableProjectDocumentSource): RemoteDocumentKind {
  switch (source.kind) {
    case 'snapshot':
      return 'snapshot';
    case 'handle':
      return 'device-file';
    case 'placeholder':
      // A placeholder ref stands in for a remote-only document; it remembers the
      // original remote kind so a round-trip does not rewrite snapshot ↔ file.
      return source.remoteKind ?? 'device-file';
    default:
      return 'device-file';
  }
}

/**
 * Builds the outbound `RemoteProjectRow` from a local project. This is the ONLY
 * place a project becomes a server payload, and it structurally cannot leak: it
 * reads a fixed set of metadata fields and never touches file handles, pixel
 * data, `lastOpenedAt`/`openCount`, or the per-project sync meta.
 *
 * `prior` (the last-known remote row, if any) supplies each document's
 * `archived` flag so an outbound push preserves server-side archival state.
 */
export function remoteRowFromProject(
  project: SyncableProject,
  prior?: RemoteProjectRow | null,
): RemoteProjectRow {
  const priorArchived = new Map<string, boolean>();
  const priorArchives = new Map<string, RemoteArchiveRefV2>();
  for (const doc of prior?.documents ?? []) {
    priorArchived.set(doc.id, doc.archived);
    if (doc.archive) priorArchives.set(doc.id, doc.archive);
  }

  const documents: RemoteDocumentMeta[] = project.documents.map((doc) => {
    const thumbnail = doc.thumbnail;
    if (typeof thumbnail === 'string' && utf8ByteLength(thumbnail) > MAX_REMOTE_THUMBNAIL_BYTES) {
      throw syncFailure(
        'project_sync_invalid_payload',
        `Document "${doc.title}" thumbnail exceeds the ${MAX_REMOTE_THUMBNAIL_BYTES}-byte cap.`,
        0,
      );
    }
    const meta: RemoteDocumentMeta = {
      id: doc.id,
      title: doc.title,
      width: doc.width,
      height: doc.height,
      layerCount: doc.layerCount,
      addedAt: doc.addedAt,
      kind: remoteKindForSource(doc.source),
      archived: priorArchived.get(doc.id) ?? false,
      thumbnail: thumbnail ?? null,
    };
    const archive = priorArchives.get(doc.id);
    if (archive) meta.archive = archive;
    // Cull metadata rides along (editorial, syncs). Only valid values are
    // emitted; `versions[]`/analytics/handles remain structurally absent because
    // this builder reads a fixed field set and never spreads the source record.
    if (isBoundedInt(doc.rating, 1, 5)) {
      meta.rating = doc.rating;
    }
    if (doc.flag === 'pick' || doc.flag === 'reject') {
      meta.flag = doc.flag;
    }
    return meta;
  });

  return {
    id: project.id,
    name: project.name,
    notes: project.notes ?? '',
    colorTag: project.colorTag ?? null,
    createdAtMs: project.createdAt,
    updatedAtMs: project.updatedAt,
    // `rev` is server-owned; a locally-built row carries the last-known value
    // for callers but is never written back (see `columnsForUpsert`).
    rev: prior?.rev ?? 0,
    backupGeneration: prior?.backupGeneration ?? '',
    documents,
  };
}

// ---------------------------------------------------------------------------
// Binary helpers
// ---------------------------------------------------------------------------

async function toUint8Array(data: unknown): Promise<Uint8Array> {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (isRecord(data) && typeof (data as { arrayBuffer?: unknown }).arrayBuffer === 'function') {
    const buffer = await (data as { arrayBuffer(): Promise<ArrayBuffer> }).arrayBuffer();
    return new Uint8Array(buffer);
  }
  throw syncFailure('project_sync_invalid_response', 'The downloaded backup archive was unreadable.');
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface ProjectSyncApi {
  getProtocol(): Promise<ProjectBackupProtocolV2 | null>;
  listRemote(): Promise<RemoteProjectDescriptor[]>;
  fetchRemote(id: string): Promise<RemoteProjectDescriptor | null>;
  downloadDocumentArchive(ref: RemoteArchiveRefV2): Promise<Uint8Array>;
  readonly mutations: ProjectSyncMutationApiV2 | null;
}

export interface ProjectSyncMutationApiV2 {
  beginWrite(request: BeginProjectBackupWriteV2): Promise<BeginWriteResultV2>;
  uploadPreparedArchive(item: PreparedUploadV2, bytes: Uint8Array): Promise<void>;
  commitWrite(operationId: string, project: RemoteProjectWriteV2): Promise<CommitWriteResultV2>;
  abandonWrite(operationId: string): Promise<{
    outcome: 'abandoned' | 'current' | 'operation_mismatch';
    operationId: string;
    paths: readonly string[];
  }>;
  deleteRemote(request: DeleteProjectBackupV2): Promise<DeleteResultV2>;
  listCleanup(limit?: number): Promise<readonly CleanupBatchV2[]>;
  removeCleanupObjects(paths: readonly string[]): Promise<void>;
  completeCleanup(operationId: string): Promise<'cleaned' | 'pending' | 'operation_mismatch'>;
}

function assertPathToken(value: string, label: string): void {
  if (!ID_PATTERN.test(value)) {
    throw syncFailure('project_sync_invalid_payload', `Invalid ${label} for a cloud backup path.`, 0);
  }
}

function objectPath(userId: string, projectId: string, docId: string): string {
  assertPathToken(projectId, 'project id');
  assertPathToken(docId, 'document id');
  return `${userId}/${projectId}/${docId}`;
}

function isOwnerObjectPath(userId: string, value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1_024) return false;
  const segments = value.split('/');
  if (segments[0] !== userId) return false;
  if (segments.length === 3) return isValidId(segments[1]) && isValidId(segments[2]);
  return segments.length === 7 && segments[1] === 'v2' && isValidId(segments[2])
    && isUuid(segments[3]) && isUuid(segments[4]) && isValidId(segments[5])
    && /^[0-9a-f]{64}\.gimpshop$/.test(segments[6]);
}

export async function projectArchiveSha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function validateFence(value: unknown): ProjectBackupFenceV2 {
  if (!isRecord(value) || !exactKeys(value, ['generation', 'rev', 'exists'])
    || !isUuid(value.generation) || !isBoundedInt(value.rev, 0, Number.MAX_SAFE_INTEGER)
    || typeof value.exists !== 'boolean') {
    throw syncFailure('project_sync_invalid_response', 'The cloud backup fence was malformed.');
  }
  return { generation: value.generation, rev: value.rev, exists: value.exists };
}

function validatePreparedUpload(
  value: unknown,
  userId: string,
  request: BeginProjectBackupWriteV2,
  target: ProjectBackupFenceV2,
): PreparedUploadV2 {
  const segments = isRecord(value) && typeof value.path === 'string' ? value.path.split('/') : [];
  if (!isRecord(value) || !exactKeys(value, ['documentId', 'path', 'sha256', 'byteLength'])
    || !isValidId(value.documentId) || !isOwnerObjectPath(userId, value.path)
    || typeof value.sha256 !== 'string' || !SHA256_PATTERN.test(value.sha256)
    || segments[2] !== request.projectId || segments[3] !== target.generation
    || segments[4] !== request.operationId
    || segments[5] !== value.documentId || segments[6] !== `${value.sha256}.gimpshop`
    || !isBoundedInt(value.byteLength, 1, MAX_PROJECT_ARCHIVE_BYTES)) {
    throw syncFailure('project_sync_invalid_response', 'The prepared Cloud backup upload was malformed.');
  }
  return {
    documentId: value.documentId,
    path: value.path,
    sha256: value.sha256,
    byteLength: value.byteLength,
  };
}

function validateProtocol(value: unknown): ProjectBackupProtocolV2 | null {
  if (!isRecord(value) || !exactKeys(value, [
    'protocolVersion', 'legacyMutationsDenied', 'maxManifestItems', 'maxObjectBytes',
    'prepareTtlSeconds', 'idempotencyRetentionSeconds',
  ])) return null;
  return value.protocolVersion === 2 && value.legacyMutationsDenied === true
    && value.maxManifestItems === 64 && value.maxObjectBytes === MAX_PROJECT_ARCHIVE_BYTES
    && value.prepareTtlSeconds === 900 && value.idempotencyRetentionSeconds === 2_592_000
    ? value as unknown as ProjectBackupProtocolV2 : null;
}

function validateBeginResult(
  value: unknown,
  userId: string,
  request: BeginProjectBackupWriteV2,
): BeginWriteResultV2 {
  if (!isRecord(value) || value.operationId !== request.operationId || typeof value.outcome !== 'string') {
    throw syncFailure('project_sync_invalid_response', 'The Cloud backup prepare response was malformed.');
  }
  if (value.outcome === 'operation_mismatch') {
    if (!exactKeys(value, ['outcome', 'operationId'])) throw syncFailure('project_sync_invalid_response', 'The Cloud backup prepare response was malformed.');
    return { outcome: value.outcome, operationId: value.operationId };
  }
  if (value.outcome === 'ready') {
    if (!exactKeys(value, ['outcome', 'operationId', 'target', 'expiresAt', 'uploads'])
      || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))
      || !Array.isArray(value.uploads) || value.uploads.length > MAX_REMOTE_DOCUMENTS) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup prepare response was malformed.');
    }
    const target = validateFence(value.target);
    const uploads = value.uploads.map((item) => validatePreparedUpload(item, userId, request, target));
    const manifest = new Map(request.manifest.map((item) => [item.documentId, item] as const));
    if (uploads.length !== manifest.size || uploads.some((item) => {
      const expected = manifest.get(item.documentId);
      return !expected || expected.sha256 !== item.sha256 || expected.byteLength !== item.byteLength;
    })) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup prepare response did not match its manifest.');
    }
    return {
      outcome: 'ready',
      operationId: value.operationId,
      target,
      expiresAt: value.expiresAt,
      uploads,
    };
  }
  if (value.outcome === 'conflict') {
    if (!exactKeys(value, ['outcome', 'operationId', 'current', 'cleanupPaths'])) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup prepare response was malformed.');
    }
    return {
      outcome: 'conflict',
      operationId: value.operationId,
      current: validateFence(value.current),
      cleanupPaths: validateCleanupPaths(value.cleanupPaths, userId, MAX_REMOTE_DOCUMENTS),
    };
  }
  if (value.outcome === 'committed' || value.outcome === 'current') {
    if (!exactKeys(value, ['outcome', 'operationId', 'generation', 'rev', 'exists'])
      || !isUuid(value.generation) || !isBoundedInt(value.rev, 0, Number.MAX_SAFE_INTEGER)
      || value.exists !== true) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup terminal prepare response was malformed.');
    }
    return {
      outcome: value.outcome,
      operationId: value.operationId,
      generation: value.generation,
      rev: value.rev,
      exists: true,
    };
  }
  if (value.outcome === 'abandoned') {
    if (!exactKeys(value, ['outcome', 'operationId', 'cleanupPaths'])) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup terminal prepare response was malformed.');
    }
    return {
      outcome: 'abandoned',
      operationId: value.operationId,
      cleanupPaths: validateCleanupPaths(value.cleanupPaths, userId, MAX_REMOTE_DOCUMENTS),
    };
  }
  throw syncFailure('project_sync_invalid_response', 'The Cloud backup prepare response was malformed.');
}

function validateCleanupPaths(value: unknown, userId: string, maximum = 100): readonly string[] {
  if (!Array.isArray(value) || value.length > maximum
    || !value.every((path) => isOwnerObjectPath(userId, path))) {
    throw syncFailure('project_sync_invalid_response', 'The Cloud backup cleanup inventory was malformed.');
  }
  return value;
}

function validateCommitResult(value: unknown, userId: string, operationId: string): CommitWriteResultV2 {
  if (!isRecord(value) || value.operationId !== operationId || typeof value.outcome !== 'string') {
    throw syncFailure('project_sync_invalid_response', 'The Cloud backup commit response was malformed.');
  }
  if (value.outcome === 'operation_mismatch') {
    if (!exactKeys(value, ['outcome', 'operationId'])) throw syncFailure('project_sync_invalid_response', 'The Cloud backup commit response was malformed.');
    return { outcome: value.outcome, operationId: value.operationId };
  }
  if (value.outcome === 'committed' || value.outcome === 'current') {
    if (!exactKeys(value, ['outcome', 'operationId', 'generation', 'rev', 'exists'])
      || !isUuid(value.generation) || !isBoundedInt(value.rev, 0, Number.MAX_SAFE_INTEGER)
      || value.exists !== true) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup commit response was malformed.');
    }
    return {
      outcome: value.outcome,
      operationId: value.operationId,
      generation: value.generation,
      rev: value.rev,
      exists: true,
    };
  }
  if (value.outcome === 'conflict') {
    if (!exactKeys(value, ['outcome', 'operationId', 'current', 'cleanupPaths'])) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup commit response was malformed.');
    }
    return {
      outcome: 'conflict',
      operationId: value.operationId,
      current: validateFence(value.current),
      cleanupPaths: validateCleanupPaths(value.cleanupPaths, userId, MAX_REMOTE_DOCUMENTS),
    };
  }
  throw syncFailure('project_sync_invalid_response', 'The Cloud backup commit response was malformed.');
}

function validateDeleteResult(value: unknown, userId: string, operationId: string): DeleteResultV2 {
  if (!isRecord(value) || value.operationId !== operationId || typeof value.outcome !== 'string') {
    throw syncFailure('project_sync_invalid_response', 'The Cloud backup delete response was malformed.');
  }
  if (value.outcome === 'operation_mismatch') {
    if (!exactKeys(value, ['outcome', 'operationId'])) throw syncFailure('project_sync_invalid_response', 'The Cloud backup delete response was malformed.');
    return { outcome: value.outcome, operationId: value.operationId };
  }
  if (value.outcome === 'deleted' || value.outcome === 'current') {
    if (!exactKeys(value, ['outcome', 'operationId', 'generation', 'rev', 'exists', 'cleanupPaths'])
      || !isUuid(value.generation) || !isBoundedInt(value.rev, 0, Number.MAX_SAFE_INTEGER)
      || value.exists !== false) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup delete response was malformed.');
    }
    return {
      outcome: value.outcome,
      operationId: value.operationId,
      generation: value.generation,
      rev: value.rev,
      exists: false,
      cleanupPaths: validateCleanupPaths(value.cleanupPaths, userId, MAX_REMOTE_DOCUMENTS),
    };
  }
  if (value.outcome === 'conflict') {
    if (!exactKeys(value, ['outcome', 'operationId', 'current', 'cleanupPaths'])) {
      throw syncFailure('project_sync_invalid_response', 'The Cloud backup delete response was malformed.');
    }
    return {
      outcome: 'conflict',
      operationId: value.operationId,
      current: validateFence(value.current),
      cleanupPaths: validateCleanupPaths(value.cleanupPaths, userId, MAX_REMOTE_DOCUMENTS),
    };
  }
  throw syncFailure('project_sync_invalid_response', 'The Cloud backup delete response was malformed.');
}

function writableProject(row: RemoteProjectWriteV2): RemoteProjectWriteV2 {
  return {
    id: row.id,
    name: row.name,
    notes: row.notes,
    colorTag: row.colorTag,
    createdAtMs: row.createdAtMs,
    updatedAtMs: row.updatedAtMs,
    documents: row.documents.map((document) => ({
      id: document.id,
      title: document.title,
      width: document.width,
      height: document.height,
      layerCount: document.layerCount,
      addedAt: document.addedAt,
      kind: document.kind,
      archived: document.archived,
      thumbnail: document.thumbnail,
      ...(document.rating !== undefined ? { rating: document.rating } : {}),
      ...(document.flag !== undefined ? { flag: document.flag } : {}),
      ...(document.archive !== undefined ? { archive: document.archive } : {}),
    })),
  };
}

/**
 * Builds the cloud-backup API bound to a supabase client and the signed-in user
 * id. Reads use owner-scoped table/Storage access. Mutations are exposed only
 * after the exact v2 capability barrier and use the CAS RPC protocol.
 */
export async function createProjectSyncApi(client: SyncClient, userId: string): Promise<ProjectSyncApi> {
  if (!isUuid(userId)) {
    throw syncFailure('project_sync_unavailable', 'Cloud backup requires a signed-in user.', 0);
  }

  const getProtocol = async (): Promise<ProjectBackupProtocolV2 | null> => {
    try {
      return validateProtocol(await runSync<unknown>(
        'protocol',
        client.rpc('get_project_backup_protocol_v2'),
      ));
    } catch {
      return null;
    }
  };
  const protocol = await getProtocol();
  const readApi: Omit<ProjectSyncApi, 'mutations'> = {
    getProtocol,
    async listRemote() {
      const data = await runSync<unknown>(
        'list',
        client.from(PROJECTS_TABLE).select(PROJECT_COLUMNS),
        SYNC_READ_TIMEOUT_MS,
      );
      if (!Array.isArray(data)) {
        throw syncFailure('project_sync_invalid_response', 'The cloud project list was malformed.');
      }
      return data.map((row) => remoteProjectDescriptorFromColumns(row, userId));
    },

    async fetchRemote(id) {
      const data = await runSync<unknown>(
        'fetch',
        client.from(PROJECTS_TABLE).select(PROJECT_COLUMNS).eq('id', id),
        SYNC_READ_TIMEOUT_MS,
      );
      if (!Array.isArray(data)) {
        throw syncFailure('project_sync_invalid_response', 'The cloud project response was malformed.');
      }
      if (data.length === 0) return null;
      return remoteProjectDescriptorFromColumns(data[0], userId);
    },
    async downloadDocumentArchive(ref: RemoteArchiveRefV2) {
      if (!isOwnerObjectPath(userId, ref.path)) {
        throw syncFailure('project_sync_invalid_payload', 'Invalid cloud backup archive path.', 0);
      }
      const data = await runSync<unknown>('download', client.storage.from(PROJECT_FILES_BUCKET).download(ref.path));
      const bytes = await toUint8Array(data);
      if (ref.version === 'v2') {
        if (bytes.length !== ref.byteLength || await projectArchiveSha256(bytes) !== ref.sha256) {
          throw syncFailure('project_sync_archive_mismatch', 'The downloaded backup archive failed its integrity check.');
        }
      }
      return bytes;
    },
  };
  if (!protocol) return { ...readApi, mutations: null };

  const mutations: ProjectSyncMutationApiV2 = {
    async beginWrite(request) {
      return validateBeginResult(await runSync<unknown>(
        'begin-write',
        client.rpc('begin_project_backup_write_v2', { request }),
      ), userId, request);
    },
    async uploadPreparedArchive(item, bytes) {
      if (bytes.length !== item.byteLength || await projectArchiveSha256(bytes) !== item.sha256
        || !isOwnerObjectPath(userId, item.path)) {
        throw syncFailure('project_sync_archive_mismatch', 'The prepared backup archive does not match its manifest.', 0);
      }
      await runSync<unknown>('upload', client.storage.from(PROJECT_FILES_BUCKET).upload(item.path, bytes, {
        contentType: PROJECT_ARCHIVE_CONTENT_TYPE,
        upsert: false,
      }));
    },
    async commitWrite(operationId, project) {
      return validateCommitResult(await runSync<unknown>(
        'commit-write',
        client.rpc('commit_project_backup_write_v2', {
          operation_id: operationId,
          metadata: writableProject(project),
        }),
      ), userId, operationId);
    },
    async abandonWrite(operationId) {
      const value = await runSync<unknown>(
        'abandon-write',
        client.rpc('abandon_project_backup_write_v2', { operation_id: operationId }),
      );
      if (!isRecord(value) || value.operationId !== operationId) {
        throw syncFailure('project_sync_invalid_response', 'The Cloud backup abandon response was malformed.');
      }
      if (value.outcome === 'operation_mismatch' && exactKeys(value, ['outcome', 'operationId'])) {
        return { outcome: 'operation_mismatch', operationId, paths: [] };
      }
      if (!exactKeys(value, ['outcome', 'operationId', 'cleanupPaths'])
        || (value.outcome !== 'abandoned' && value.outcome !== 'current')) {
        throw syncFailure('project_sync_invalid_response', 'The Cloud backup abandon response was malformed.');
      }
      return {
        outcome: value.outcome,
        operationId,
        paths: validateCleanupPaths(value.cleanupPaths, userId, MAX_REMOTE_DOCUMENTS),
      };
    },
    async deleteRemote(request) {
      return validateDeleteResult(await runSync<unknown>(
        'delete',
        client.rpc('delete_project_backup_v2', { request }),
      ), userId, request.operationId);
    },
    async listCleanup(limit = 100) {
      const value = await runSync<unknown>(
        'list-cleanup',
        client.rpc('list_project_backup_cleanup_v2', { limit }),
      );
      if (!Array.isArray(value) || value.length > 100) {
        throw syncFailure('project_sync_invalid_response', 'The Cloud backup cleanup list was malformed.');
      }
      return value.map((entry): CleanupBatchV2 => {
        if (!isRecord(entry) || !exactKeys(entry, ['operationId', 'paths']) || !isUuid(entry.operationId)) {
          throw syncFailure('project_sync_invalid_response', 'The Cloud backup cleanup list was malformed.');
        }
        return { operationId: entry.operationId, paths: validateCleanupPaths(entry.paths, userId) };
      });
    },
    async removeCleanupObjects(paths) {
      if (paths.length === 0) return;
      const exact = validateCleanupPaths([...paths], userId);
      await runSync<unknown>('remove-cleanup', client.storage.from(PROJECT_FILES_BUCKET).remove([...exact]));
    },
    async completeCleanup(operationId) {
      const value = await runSync<unknown>(
        'complete-cleanup',
        client.rpc('complete_project_backup_cleanup_v2', { operation_id: operationId }),
      );
      if (!isRecord(value) || !exactKeys(value, ['outcome', 'operationId'])
        || (value.outcome !== 'cleaned' && value.outcome !== 'pending' && value.outcome !== 'operation_mismatch')
        || value.operationId !== operationId) {
        throw syncFailure('project_sync_invalid_response', 'The Cloud backup cleanup response was malformed.');
      }
      return value.outcome;
    },
  };
  return { ...readApi, mutations };
}
