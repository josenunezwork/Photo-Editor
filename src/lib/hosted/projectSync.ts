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
 * reaches app state: a malformed or malicious row throws rather than poisoning
 * the Library. `remoteRowFromProject` is the single serialization boundary going
 * out — it structurally cannot leak handles, pixels, or local-only analytics.
 */

import { isRecord } from '@/lib/guards';
import { HostedApiError } from '@/lib/hosted/types';

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

/** The eight project color swatches (mirrors the migration's CHECK constraint). */
export type ProjectColorTag = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'pink' | 'gray';

export const PROJECT_COLOR_TAGS: readonly ProjectColorTag[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'gray',
];

/**
 * How a backed-up document maps on the server. `'snapshot'` documents also have
 * a Storage object (the `.gimpshop` archive); `'device-file'` documents are the
 * user's own on-disk files and are never uploaded — only their metadata travels
 * so the detail view can flag "file on original device".
 */
export type RemoteDocumentKind = 'snapshot' | 'device-file';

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
  documents: RemoteDocumentMeta[];
}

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

// ---------------------------------------------------------------------------
// Narrow structural supabase-js surface
// ---------------------------------------------------------------------------

/** `{ data, error }` envelope every supabase-js call resolves to. */
export interface SyncResult<T = unknown> {
  data: T;
  error: unknown;
}

export interface SyncSelectBuilder extends PromiseLike<SyncResult> {
  eq(column: string, value: string): PromiseLike<SyncResult>;
}

export interface SyncUpsertBuilder {
  select(columns?: string): PromiseLike<SyncResult>;
}

export interface SyncDeleteBuilder {
  eq(column: string, value: string): PromiseLike<SyncResult>;
}

export interface SyncTable {
  select(columns?: string): SyncSelectBuilder;
  upsert(values: unknown, options?: unknown): SyncUpsertBuilder;
  delete(): SyncDeleteBuilder;
}

export interface SyncStorageBucket {
  upload(path: string, body: unknown, options?: unknown): PromiseLike<SyncResult>;
  download(path: string): PromiseLike<SyncResult>;
  remove(paths: string[]): PromiseLike<SyncResult>;
  list(prefix?: string, options?: unknown): PromiseLike<SyncResult>;
}

export interface SyncStorage {
  from(bucket: string): SyncStorageBucket;
}

export interface SyncClient {
  from(table: string): SyncTable;
  storage: SyncStorage;
}

const PROJECTS_TABLE = 'projects';
const PROJECT_FILES_BUCKET = 'project-files';
const PROJECT_ARCHIVE_CONTENT_TYPE = 'application/zip';
const PROJECT_COLUMNS = 'id,name,notes,color_tag,documents,created_at_ms,updated_at_ms,rev';

/** Storage object cap (50 MiB) — mirrors the bucket's `file_size_limit`. */
export const MAX_PROJECT_ARCHIVE_BYTES = 50 * 1024 * 1024;
/** Per-document thumbnail cap (48 KiB utf8) — mirrors `MAX_LIBRARY_THUMBNAIL_BYTES`. */
export const MAX_REMOTE_THUMBNAIL_BYTES = 48 * 1024;
/** Documents-per-project cap — mirrors the migration's jsonb array-length CHECK. */
export const MAX_REMOTE_DOCUMENTS = 64;

/** Structural id/path token guard — mirrors the migration's `projects_id_format`. */
const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

function syncFailure(code: string, message: string, status = 502): HostedApiError {
  return new HostedApiError({ code, message, status });
}

function errorMessage(error: unknown, fallback: string): string {
  if (isRecord(error) && typeof error.message === 'string' && error.message.length > 0) {
    return error.message;
  }
  return fallback;
}

/** Await a supabase-style builder, throwing a normalized `HostedApiError` on failure. */
async function runSync<T>(
  stage: string,
  request: PromiseLike<SyncResult>,
): Promise<T> {
  let result: SyncResult;
  try {
    result = await request;
  } catch (cause) {
    throw new HostedApiError({
      code: 'project_sync_unavailable',
      details: { retryable: true, stage },
      message: errorMessage(cause, 'The cloud backup service could not be reached.'),
      status: 0,
    });
  }
  if (!isRecord(result)) {
    throw syncFailure('project_sync_invalid_response', `The cloud backup service returned an unreadable response (${stage}).`);
  }
  if (result.error != null) {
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
    || typeof value.storage.from !== 'function') {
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

/**
 * Validates one raw `public.projects` row (snake_case columns) into a
 * `RemoteProjectRow`. Throws on any shape/range/size violation.
 */
export function remoteProjectRowFromColumns(value: unknown): RemoteProjectRow {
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
  if (!Array.isArray(value.documents) || value.documents.length > MAX_REMOTE_DOCUMENTS) {
    throw syncFailure('project_sync_invalid_response', 'A cloud project row has an invalid document list.');
  }
  return {
    id: value.id,
    name: value.name,
    notes,
    colorTag: isColorTag(value.color_tag) ? value.color_tag : null,
    createdAtMs: value.created_at_ms,
    updatedAtMs: value.updated_at_ms,
    rev: value.rev,
    documents: value.documents.map(validateRemoteDocument),
  };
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
  for (const doc of prior?.documents ?? []) {
    priorArchived.set(doc.id, doc.archived);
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
    documents,
  };
}

/** Maps a `RemoteProjectRow` to the writable snake_case columns (never rev/server_updated_at). */
function columnsForUpsert(row: RemoteProjectRow, userId: string): Record<string, unknown> {
  return {
    user_id: userId,
    id: row.id,
    name: row.name,
    notes: row.notes,
    color_tag: row.colorTag,
    documents: row.documents,
    created_at_ms: row.createdAtMs,
    updated_at_ms: row.updatedAtMs,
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
  listRemote(): Promise<RemoteProjectRow[]>;
  fetchRemote(id: string): Promise<RemoteProjectRow | null>;
  upsertRemote(row: RemoteProjectRow): Promise<{ rev: number }>;
  deleteRemote(id: string): Promise<void>;
  uploadDocumentArchive(projectId: string, docId: string, bytes: Uint8Array): Promise<void>;
  downloadDocumentArchive(projectId: string, docId: string): Promise<Uint8Array>;
  removeProjectObjects(projectId: string, docIds: string[]): Promise<void>;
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

/**
 * Builds the cloud-backup API bound to a supabase client and the signed-in user
 * id. All server access is direct table/Storage under owner-scoped RLS; there
 * are no Edge Functions in this path.
 */
export function createProjectSyncApi(client: SyncClient, userId: string): ProjectSyncApi {
  if (!userId) {
    throw syncFailure('project_sync_unavailable', 'Cloud backup requires a signed-in user.', 0);
  }

  return {
    async listRemote() {
      const data = await runSync<unknown>('list', client.from(PROJECTS_TABLE).select(PROJECT_COLUMNS));
      if (!Array.isArray(data)) {
        throw syncFailure('project_sync_invalid_response', 'The cloud project list was malformed.');
      }
      return data.map(remoteProjectRowFromColumns);
    },

    async fetchRemote(id) {
      const data = await runSync<unknown>(
        'fetch',
        client.from(PROJECTS_TABLE).select(PROJECT_COLUMNS).eq('id', id),
      );
      if (!Array.isArray(data)) {
        throw syncFailure('project_sync_invalid_response', 'The cloud project response was malformed.');
      }
      if (data.length === 0) return null;
      return remoteProjectRowFromColumns(data[0]);
    },

    async upsertRemote(row) {
      const data = await runSync<unknown>(
        'upsert',
        client.from(PROJECTS_TABLE).upsert(columnsForUpsert(row, userId), { onConflict: 'user_id,id' }).select(PROJECT_COLUMNS),
      );
      const first = Array.isArray(data) ? data[0] : data;
      const saved = remoteProjectRowFromColumns(first);
      return { rev: saved.rev };
    },

    async deleteRemote(id) {
      if (!isValidId(id)) {
        throw syncFailure('project_sync_invalid_payload', 'Invalid project id for cloud deletion.', 0);
      }
      await runSync<unknown>('delete', client.from(PROJECTS_TABLE).delete().eq('id', id));
    },

    async uploadDocumentArchive(projectId, docId, bytes) {
      if (bytes.length > MAX_PROJECT_ARCHIVE_BYTES) {
        throw syncFailure(
          'project_sync_payload_too_large',
          `The backup archive exceeds the ${MAX_PROJECT_ARCHIVE_BYTES}-byte object cap.`,
          0,
        );
      }
      const path = objectPath(userId, projectId, docId);
      await runSync<unknown>(
        'upload',
        client.storage.from(PROJECT_FILES_BUCKET).upload(path, bytes, {
          contentType: PROJECT_ARCHIVE_CONTENT_TYPE,
          upsert: true,
        }),
      );
    },

    async downloadDocumentArchive(projectId, docId) {
      const path = objectPath(userId, projectId, docId);
      const data = await runSync<unknown>('download', client.storage.from(PROJECT_FILES_BUCKET).download(path));
      return toUint8Array(data);
    },

    async removeProjectObjects(projectId, docIds) {
      if (docIds.length === 0) return;
      const paths = docIds.map((docId) => objectPath(userId, projectId, docId));
      await runSync<unknown>('remove', client.storage.from(PROJECT_FILES_BUCKET).remove(paths));
    },
  };
}
