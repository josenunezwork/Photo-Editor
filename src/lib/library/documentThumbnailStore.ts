/**
 * Project photo thumbnails live in their own object store, one record per
 * document, instead of inside the project row. Inside the row every thumbnail
 * counted against the per-project byte cap, which stopped a project at about a
 * hundred photos, and every rating or flag rewrote all of them.
 *
 * The stored row has `thumbnail: null` and a `thumbnailRev` naming the record
 * that holds it; the row and the record are always written in one transaction.
 * The row read inside a transaction is therefore the authority on which
 * thumbnail is current.
 *
 * Reads never decode those records. A stored thumbnail reaches callers as a
 * short reference string (`libraryThumbnailReference`) in place of the data
 * URL, so a project of thousands of photos costs a few hundred bytes per photo
 * in memory instead of tens of kilobytes. Screens turn a reference into an
 * object URL only for the tiles on screen; the few readers that need the data
 * URL itself (Cloud backup, automation output) resolve it on demand. Writing a
 * ref back with its reference unchanged keeps the stored record; a reference
 * from another photo or project copies that record.
 *
 * Old rows that still carry an inline thumbnail move it here on their next
 * write. The copy is checked to rebuild the exact same data URL before the
 * inline copy is removed, so a thumbnail that cannot be reproduced stays where
 * it was. Refs that share an id in an old row keep their inline thumbnails,
 * because one record per id could hold only one of them.
 */

import { idbRequestResult } from '@/lib/platform/indexedDb';
import { isValidPhotoReplacement } from './projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject, StoredLibraryDocumentRef } from './types';

export const DOCUMENT_THUMBNAILS_STORE = 'documentThumbnails';
export const DOCUMENT_THUMBNAILS_PROJECT_INDEX = 'projectId';

/** One stored thumbnail: the data URL header verbatim plus its decoded bytes. */
export interface StoredDocumentThumbnail {
  readonly id: string;
  readonly projectId: string;
  readonly refId: string;
  /** Matches the owning row's `thumbnailRev`; a record without the row's revision is not current. */
  readonly rev: string;
  readonly header: string;
  readonly bytes: ArrayBuffer;
}

export const DUPLICATE_DOCUMENT_ID_MESSAGE = 'A Library project cannot hold two photos with the same id.';

/** The storage revision of a row's ref, if it has one. */
function revOf(doc: LibraryDocumentRef): string | undefined {
  const rev = (doc as StoredLibraryDocumentRef).thumbnailRev;
  return typeof rev === 'string' ? rev : undefined;
}

const THUMBNAIL_HEADER = /^data:image\/(?:png|jpe?g|webp);base64$/iu;
const BASE64_BODY = /^[A-Za-z0-9+/]+={0,2}$/u;
/** Generous bound on a stored record; the data URL itself is capped far below this when written. */
const MAX_STORED_THUMBNAIL_BYTES = 256 * 1024;

export function documentThumbnailKey(projectId: string, refId: string): string {
  return JSON.stringify(['document-thumbnail', projectId, refId]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  // Chunked so a large thumbnail never exceeds the argument limit of fromCharCode.
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(body: string): Uint8Array {
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Builds the stored record for a data URL, or `null` when the bytes would not
 * rebuild exactly the same string (an unusual header, whitespace, or
 * non-canonical padding). A `null` here is what keeps an old inline thumbnail
 * in its row rather than replacing it with a different one.
 */
export function encodeStoredThumbnail(projectId: string, refId: string, dataUrl: string, rev: string): StoredDocumentThumbnail | null {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const header = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  if (!THUMBNAIL_HEADER.test(header) || !BASE64_BODY.test(body)) return null;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(body);
  } catch {
    return null;
  }
  const record: StoredDocumentThumbnail = {
    id: documentThumbnailKey(projectId, refId),
    projectId,
    refId,
    rev,
    header,
    bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
  return decodeStoredThumbnail(record, projectId, refId, rev) === dataUrl ? record : null;
}

/** The record itself when it is well formed and owned by this ref, at `rev` when one is given. */
function validStoredThumbnail(value: unknown, projectId: string, refId: string, rev?: string): StoredDocumentThumbnail | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Partial<StoredDocumentThumbnail>;
  if (record.projectId !== projectId || record.refId !== refId || record.id !== documentThumbnailKey(projectId, refId)) return null;
  if (typeof record.rev !== 'string' || (rev !== undefined && record.rev !== rev)) return null;
  if (typeof record.header !== 'string' || !THUMBNAIL_HEADER.test(record.header)) return null;
  // Compared by tag as well as by class, so a buffer cloned in another realm (a worker, a test DOM) still counts.
  if (!record.bytes || !(record.bytes instanceof ArrayBuffer || Object.prototype.toString.call(record.bytes) === '[object ArrayBuffer]')
    || record.bytes.byteLength === 0 || record.bytes.byteLength > MAX_STORED_THUMBNAIL_BYTES) return null;
  return record as StoredDocumentThumbnail;
}

/** The data URL a stored record holds, or `null` for anything malformed, not owned by this ref, or not the expected revision. */
export function decodeStoredThumbnail(value: unknown, projectId: string, refId: string, rev: string): string | null {
  const record = validStoredThumbnail(value, projectId, refId, rev);
  return record ? storedThumbnailDataUrl(record) : null;
}

export function storedThumbnailDataUrl(record: StoredDocumentThumbnail): string {
  return `${record.header},${bytesToBase64(new Uint8Array(record.bytes))}`;
}

const REFERENCE_PREFIX = 'gimpshop-library-thumbnail:';

/**
 * The string a caller sees in place of a stored thumbnail. It names the record
 * by project, photo and revision, so it can be resolved outside the
 * transaction that read it, and it never passes `isBoundedLocalLibraryThumbnail`,
 * so no reader can mistake it for image bytes.
 */
export function libraryThumbnailReference(projectId: string, refId: string, rev: string): string {
  return `${REFERENCE_PREFIX}${[projectId, refId, rev].map(encodeURIComponent).join('/')}`;
}

export interface LibraryThumbnailReference {
  readonly projectId: string;
  readonly refId: string;
  readonly rev: string;
}

export function parseLibraryThumbnailReference(value: unknown): LibraryThumbnailReference | null {
  if (typeof value !== 'string' || !value.startsWith(REFERENCE_PREFIX)) return null;
  const parts = value.slice(REFERENCE_PREFIX.length).split('/');
  if (parts.length !== 3) return null;
  try {
    const [projectId, refId, rev] = parts.map(decodeURIComponent) as [string, string, string];
    return projectId && refId && rev ? { projectId, refId, rev } : null;
  } catch {
    return null;
  }
}

export function isLibraryThumbnailReference(value: unknown): value is string {
  return parseLibraryThumbnailReference(value) !== null;
}

/** The MIME type a stored record's header names. */
export function storedThumbnailMimeType(record: StoredDocumentThumbnail): string {
  const type = record.header.slice('data:'.length, record.header.indexOf(';')).toLowerCase();
  return type === 'image/jpg' ? 'image/jpeg' : type;
}

/**
 * A stored record as read outside a write transaction, for display or for a
 * reader that needs bytes. Any revision of the named photo's record is
 * accepted: a newer thumbnail another tab committed is the one to show.
 */
export function readableStoredThumbnail(value: unknown, reference: LibraryThumbnailReference): StoredDocumentThumbnail | null {
  return validStoredThumbnail(value, reference.projectId, reference.refId);
}

/** What a transaction read for one ref: its current data URL and, when stored here, the revision. */
interface StoredRefState {
  readonly url: string | null;
  readonly rev: string | null;
}

/** The rows a transaction read, by project id: the authority every write in that transaction compares against. */
interface ProjectThumbnailState {
  readonly refs: Map<string, StoredRefState>;
  readonly idCounts: ReadonlyMap<string, number>;
  readonly documentCount: number;
}

const readByTransaction = new WeakMap<IDBTransaction, Map<string, ProjectThumbnailState>>();

function transactionState(tx: IDBTransaction): Map<string, ProjectThumbnailState> {
  let state = readByTransaction.get(tx);
  if (!state) {
    state = new Map();
    readByTransaction.set(tx, state);
  }
  return state;
}

function idCounts(documents: readonly LibraryDocumentRef[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const doc of documents) counts.set(doc.id, (counts.get(doc.id) ?? 0) + 1);
  return counts;
}

function hasMalformedReplacement(doc: LibraryDocumentRef): boolean {
  return 'replacedSource' in doc && !isValidPhotoReplacement(doc.replacedSource);
}

/** The ref without its storage revision or any malformed optional replacement marker. */
export function withoutRev(doc: LibraryDocumentRef): LibraryDocumentRef {
  const dropRev = 'thumbnailRev' in doc;
  const dropReplaced = hasMalformedReplacement(doc);
  if (!dropRev && !dropReplaced) return doc;
  const { thumbnailRev: _rev, ...withoutThumbnailRev } = doc as StoredLibraryDocumentRef;
  if (!dropReplaced) return withoutThumbnailRev;
  const { replacedSource: _malformed, ...clean } = withoutThumbnailRev;
  return clean;
}

/** The project as callers may see it: no ref carries a storage revision. */
export function withoutStorageRevisions(project: LibraryProject): LibraryProject {
  return project.documents.some((doc) => 'thumbnailRev' in doc || hasMalformedReplacement(doc))
    ? { ...project, documents: project.documents.map(withoutRev) }
    : project;
}

/** Whether `refId` names exactly one photo in `project`; a shared id cannot address one photo. */
export function isUniqueDocumentId(project: LibraryProject, refId: string): boolean {
  return project.documents.filter((doc) => doc.id === refId).length === 1;
}

/**
 * Replaces each stored thumbnail on rows read in `tx` with its reference and
 * records what was read, so writes later in the same transaction compare
 * against this durable state rather than against memory. No thumbnail record
 * is read.
 */
export function referenceProjectThumbnails(tx: IDBTransaction, rows: readonly LibraryProject[]): LibraryProject[] {
  const state = transactionState(tx);
  return rows.map((project) => {
    const refs = new Map<string, StoredRefState>();
    let changed = false;
    const documents = project.documents.map((doc) => {
      const rev = doc.thumbnail === null ? revOf(doc) ?? null : null;
      const url = rev === null ? doc.thumbnail : libraryThumbnailReference(project.id, doc.id, rev);
      refs.set(doc.id, { url, rev });
      if (url === doc.thumbnail && !('thumbnailRev' in doc) && !hasMalformedReplacement(doc)) return doc;
      changed = true;
      return { ...withoutRev(doc), thumbnail: url };
    });
    state.set(project.id, { refs, idCounts: idCounts(project.documents), documentCount: project.documents.length });
    return changed ? { ...project, documents } : project;
  });
}

/**
 * The project as callers see it after it was written in `tx`: each thumbnail
 * that went to its own record is replaced by its reference, so a write result
 * holds no image bytes either.
 */
export function referencedAsWritten(tx: IDBTransaction, project: LibraryProject): LibraryProject {
  const written = readByTransaction.get(tx)?.get(project.id);
  if (!written) return withoutStorageRevisions(project);
  let changed = false;
  const documents = project.documents.map((doc) => {
    const state = written.refs.get(doc.id);
    if (!state?.rev || written.idCounts.get(doc.id) !== 1 || state.url === doc.thumbnail) return withoutRev(doc);
    changed = true;
    return { ...withoutRev(doc), thumbnail: state.url };
  });
  return withoutStorageRevisions(changed ? { ...project, documents } : project);
}

/** How many photos the row read in `tx` held, or 0 for a project this transaction did not read. */
export function documentCountRead(tx: IDBTransaction, projectId: string): number {
  return readByTransaction.get(tx)?.get(projectId)?.documentCount ?? 0;
}

function newRev(): string {
  return crypto.randomUUID();
}

/**
 * The row actually written for `project`. Each thumbnail already stored under
 * the revision this transaction read is referenced by that revision; any other
 * thumbnail gets a fresh record and revision in the same transaction. Removed
 * refs and cleared thumbnails lose their records. Refs that share an id keep
 * their thumbnails inline, and a new shared id is refused.
 */
export function stripProjectThumbnails(tx: IDBTransaction, project: LibraryProject): LibraryProject {
  const read = transactionState(tx).get(project.id);
  let store: IDBObjectStore | undefined;
  const thumbnails = () => (store ??= tx.objectStore(DOCUMENT_THUMBNAILS_STORE));
  const counts = idCounts(project.documents);
  const duplicates = new Set<string>();
  for (const [id, count] of counts) {
    if (count < 2) continue;
    // An old row may already share an id; it may keep or shrink that, never grow it.
    if (count > (read?.idCounts.get(id) ?? 1)) throw new Error(DUPLICATE_DOCUMENT_ID_MESSAGE);
    duplicates.add(id);
  }
  const written = new Map<string, StoredRefState>();
  const documents = project.documents.map((input): StoredLibraryDocumentRef => {
    const doc = withoutRev(input);
    if (duplicates.has(doc.id)) return doc;
    const key = documentThumbnailKey(project.id, doc.id);
    const prior = read?.refs.get(doc.id);
    if (typeof doc.thumbnail === 'string') {
      if (prior?.rev && prior.url === doc.thumbnail) {
        written.set(doc.id, prior);
        return { ...doc, thumbnail: null, thumbnailRev: prior.rev };
      }
      const reference = parseLibraryThumbnailReference(doc.thumbnail);
      if (reference) {
        // The same photo written back from an older read keeps what is stored
        // now: a newer thumbnail from another tab wins over a stale reference.
        if (prior?.rev && reference.projectId === project.id && reference.refId === doc.id) {
          written.set(doc.id, prior);
          return { ...doc, thumbnail: null, thumbnailRev: prior.rev };
        }
        const rev = newRev();
        copyStoredThumbnail(thumbnails(), reference, project.id, doc.id, rev);
        written.set(doc.id, { url: libraryThumbnailReference(project.id, doc.id, rev), rev });
        return { ...doc, thumbnail: null, thumbnailRev: rev };
      }
      const rev = newRev();
      const record = encodeStoredThumbnail(project.id, doc.id, doc.thumbnail, rev);
      if (!record) {
        if (prior?.rev) thumbnails().delete(key);
        written.set(doc.id, { url: doc.thumbnail, rev: null });
        return doc;
      }
      thumbnails().put(record);
      written.set(doc.id, { url: libraryThumbnailReference(project.id, doc.id, rev), rev });
      return { ...doc, thumbnail: null, thumbnailRev: rev };
    }
    if (prior?.rev) thumbnails().delete(key);
    written.set(doc.id, { url: null, rev: null });
    return doc;
  });
  if (read) {
    for (const [refId, prior] of read.refs) {
      if (written.has(refId) || duplicates.has(refId) || !prior.rev) continue;
      thumbnails().delete(documentThumbnailKey(project.id, refId));
    }
  }
  // Later writes of this project in the same transaction compare against what was just written.
  transactionState(tx).set(project.id, { refs: written, idCounts: counts, documentCount: project.documents.length });
  return { ...project, documents };
}

/** Deletes every stored thumbnail of a project whose row is being removed. */
export function deleteProjectThumbnails(tx: IDBTransaction, projectId: string): void {
  transactionState(tx).delete(projectId);
  const index = tx.objectStore(DOCUMENT_THUMBNAILS_STORE).index(DOCUMENT_THUMBNAILS_PROJECT_INDEX);
  const request = index.openCursor(projectId);
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    cursor.delete();
    cursor.continue();
  };
}

/**
 * Whether `value`, as read in `tx`, already holds exactly `dataUrl`: equal
 * strings, or a reference whose stored bytes rebuild that data URL. Rewriting
 * an identical thumbnail would only churn its revision.
 */
export async function sameStoredThumbnail(tx: IDBTransaction, value: string | null, dataUrl: string): Promise<boolean> {
  if (value === dataUrl) return true;
  const reference = parseLibraryThumbnailReference(value);
  if (!reference) return false;
  const record = readableStoredThumbnail(await idbRequestResult<unknown>(
    tx.objectStore(DOCUMENT_THUMBNAILS_STORE).get(documentThumbnailKey(reference.projectId, reference.refId)),
    'Failed to read a Library thumbnail.',
  ), reference);
  return record !== null && storedThumbnailDataUrl(record) === dataUrl;
}

/**
 * Copies the record a reference names to another photo's key under `rev`, in
 * the same transaction, so a photo duplicated or collected into another
 * project keeps its thumbnail. A source that no longer exists leaves the copy
 * without one, which is what that photo's reference would have shown anyway.
 */
function copyStoredThumbnail(store: IDBObjectStore, reference: LibraryThumbnailReference, projectId: string, refId: string, rev: string): void {
  const request = store.get(documentThumbnailKey(reference.projectId, reference.refId));
  request.onsuccess = () => {
    const source = readableStoredThumbnail(request.result, reference);
    if (!source) return;
    store.put({ id: documentThumbnailKey(projectId, refId), projectId, refId, rev, header: source.header, bytes: source.bytes } satisfies StoredDocumentThumbnail);
  };
}
