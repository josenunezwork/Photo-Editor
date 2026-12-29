import { LOCAL_METHOD_IMPLEMENTATION_DIGEST } from '@/lib/automation/generalImage/methodLocalCatalog';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET } from '@/lib/automation/generalImage/methodJsonBudgets';
import { parseMethodSampleWitness, type MethodSampleWitness } from '@/lib/automation/core/methodSampleWitness';
import type { LocalSubjectEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import type { BrandMarkPhotoSummary } from '@/lib/marketplace/brandMarks';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';
import type { SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import type { ProjectSampleSubject } from './projectPhotoPrepSubject';
import type { PhotoMeasurements } from './photoMeasurements';
import { readLinkedFile } from './linkedSource';
import { estimateBrowserStorage } from './storageUsage';
import type { LibraryDocumentRef, LibraryProject } from './types';

const DATABASE = 'gimpshop-project-prep';
const PHOTO_PREP = 'photoPrep';
const BRAND_MARKS = 'brandMarks';
const MATTES = 'mattes';
const EVICTION = 'eviction';
const STORES = [PHOTO_PREP, BRAND_MARKS, MATTES, EVICTION] as const;
const TOTAL_BYTES_KEY = 'totalBytes';
const MAX_BYTES = 256 * 1024 * 1024;
const READ_FAILED = 'Photo preparation cache is unavailable.';

type ProjectSource = Pick<LibraryProject, 'id' | 'createdAt' | 'documents'>;
type Matte = { readonly bytes: Uint8Array; readonly length: number };

export interface PreparedClassicalSubject {
  readonly evidence: Omit<LocalSubjectEvidence, 'alpha'>;
  readonly alpha: Matte | null;
  readonly workingAlpha: Matte | null;
  readonly hasAlpha: boolean;
  readonly busy: boolean;
  /** Written only when true; a row without it (every row written before it existed) reads as not quiet. */
  readonly quietBusy?: true;
}

export type PreparedObjectProbability = Omit<SalientObjectProbability, 'alpha'> & { readonly alpha: Matte };

interface PreparedMattes {
  readonly pixelDigest: string;
  readonly classical: PreparedClassicalSubject;
  readonly probability?: PreparedObjectProbability;
}

interface PreparedPhotoMetadata {
  readonly witness: MethodSampleWitness;
  readonly measurements?: PhotoMeasurements;
  readonly measurementFileKey?: string;
  readonly sampleSubjects?: readonly [ProjectSampleSubject, ProjectSampleSubject];
  readonly objectModelEligible?: true;
}

export interface ProjectPhotoPreparation extends PreparedPhotoMetadata {
  readonly brandSummary?: BrandMarkPhotoSummary;
  readonly mattes?: PreparedMattes;
}

interface PrepIndex {
  readonly prepKey: string;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly docId: string;
  readonly accessedAt: number;
  readonly bytes: number;
}

interface PrepMetadataRow extends PreparedPhotoMetadata {
  readonly prepKey: string;
  readonly projectCreatedAt: number;
  readonly implementationDigest: string;
}

const SHA256_HEX = /^[0-9a-f]{64}$/u;

export function projectPhotoPrepKey(projectId: string, ref: LibraryDocumentRef): string | null {
  if (ref.source.kind === 'folder') {
    // A folder File's lastModified is its read time, so the key binds the bytes (hash) and the place (grant + path).
    return SHA256_HEX.test(ref.sourceByteHash ?? '')
      ? `v1:${JSON.stringify([projectId, ref.id, ref.width, ref.height, `folder:${ref.sourceByteHash}:${ref.storageBytes ?? ''}`,
        ref.source.grantId, ref.source.path])}`
      : null;
  }
  const content = ref.source.kind === 'snapshot'
    ? `snap:${ref.source.tileDocumentId}:${ref.revisionAtAdd ?? 0}`
    // Linked Library rows have a source hash, while storageBytes describes locally stored tiles.
    : ref.source.kind === 'handle' && SHA256_HEX.test(ref.sourceByteHash ?? '')
      ? `handle:${ref.sourceByteHash}:${ref.storageBytes ?? ''}`
      : null;
  return content === null ? null : `v1:${JSON.stringify([projectId, ref.id, ref.width, ref.height, content])}`;
}

/** A folder photo's key is the only one with seven parts (snapshot and handle keys have five). */
function isFolderPrepKey(prepKey: string): boolean {
  try {
    const parts: unknown = JSON.parse(prepKey.slice(3));
    return prepKey.startsWith('v1:') && Array.isArray(parts) && parts.length === 7
      && typeof parts[4] === 'string' && parts[4].startsWith('folder:');
  } catch { return false; }
}

/** The byte length a linked witness revision `file:<lastModified>:<size>` recorded; same parse as projectMethodSourceReader's linkedWitnessFileSize. */
function witnessFileSize(revision: string): string | null {
  return /^file:-?\d+:(\d+)$/u.exec(revision)?.[1] ?? null;
}

let folderPrepChecks = 0;
/** How many folder prep witnesses were checked against live bytes: guard tests prove the folder branch runs. */
export function projectPhotoPrepFolderCheckCount(): number { return folderPrepChecks; }

const database = createIndexedDbEnvelope({
  databaseName: DATABASE,
  version: 1,
  messages: {
    unavailable: READ_FAILED, openFailed: READ_FAILED, blocked: READ_FAILED,
    timeout: READ_FAILED, transactionAborted: READ_FAILED, transactionFailed: READ_FAILED,
  },
  upgrade(db) {
    const photos = db.createObjectStore(PHOTO_PREP, { keyPath: 'prepKey' });
    photos.createIndex('byProjectId', 'projectId');
    photos.createIndex('byDocId', 'docId');
    // Access times are kept apart so touching an entry never rewrites its pixel evidence.
    const eviction = db.createObjectStore(EVICTION, { keyPath: 'prepKey' });
    eviction.createIndex('byProjectId', 'projectId');
    eviction.createIndex('byAccessedAt', 'accessedAt');
    db.createObjectStore(BRAND_MARKS);
    db.createObjectStore(MATTES);
  },
});

function witnessMatches(ref: LibraryDocumentRef, witness: MethodSampleWitness): boolean {
  if (witness.id !== ref.id || witness.sourceIdentity !== ref.id
    || witness.width !== ref.width || witness.height !== ref.height) return false;
  if (ref.source.kind === 'snapshot') {
    return witness.revision === `snapshot:${ref.source.tileDocumentId}:${ref.revisionAtAdd ?? 0}`
      && witness.decoder === 'library-snapshot-composite-v1'
      && witness.originalByteDigest === witness.pixelDigest;
  }
  if (ref.source.kind === 'folder') {
    // No digest or no recorded size: the live bytes could never be proven, so the row is never served.
    return witness.decoder === 'browser-srgb-file-v1' && typeof witness.originalByteDigest === 'string'
      && witness.originalByteDigest === ref.sourceByteHash && witnessFileSize(witness.revision) !== null;
  }
  return ref.source.kind === 'handle' && witness.decoder === 'browser-srgb-file-v1'
    && witness.originalByteDigest === ref.sourceByteHash;
}

export interface ProjectPhotoFileCheck {
  readonly file: File;
  readonly digest: string | null;
}

function matchesFileRevision(file: File, witness: MethodSampleWitness): boolean {
  return witness.revision === `file:${file.lastModified}:${file.size}`;
}

/** A handle without `queryPermission` counts as not granted, so the witness is not trusted. */
async function queryGranted(handle: FileSystemFileHandle): Promise<boolean> {
  return await handle.queryPermission?.({ mode: 'read' }) === 'granted';
}

/**
 * A folder file is re-read query-only (never a prompt, never a write). Its revision timestamp is read time, so the
 * proof is the recorded byte length plus the full sha256; grant and path are already bound by the prep key.
 */
async function verifyFolderUnchanged(ref: LibraryDocumentRef, witness: MethodSampleWitness,
  checkedFiles?: ReadonlyMap<LibraryDocumentRef, ProjectPhotoFileCheck>): Promise<boolean> {
  folderPrepChecks++;
  const size = witnessFileSize(witness.revision);
  if (size === null || typeof witness.originalByteDigest !== 'string') return false;
  const checked = checkedFiles?.get(ref);
  if (checked?.digest) return `${checked.file.size}` === size && checked.digest === witness.originalByteDigest;
  try {
    const read = await readLinkedFile(ref.source, { mustBe: 'whatever-is-there', prompt: false });
    if (!read.ok || `${read.file.size}` !== size) return false;
    return await sha256Bytes(new Uint8Array(await read.file.arrayBuffer())) === witness.originalByteDigest;
  } catch { return false; }
}

async function verifyHandleUnchanged(ref: LibraryDocumentRef, witness: MethodSampleWitness,
  checkedFiles?: ReadonlyMap<LibraryDocumentRef, ProjectPhotoFileCheck>): Promise<boolean> {
  if (ref.source.kind === 'folder') return verifyFolderUnchanged(ref, witness, checkedFiles);
  if (ref.source.kind !== 'handle') return true;
  if (checkedFiles) {
    const checked = checkedFiles.get(ref);
    return checked !== undefined && matchesFileRevision(checked.file, witness)
      && checked.digest === witness.originalByteDigest;
  }
  try {
    const read = await readLinkedFile(ref.source, { mustBe: 'whatever-is-there', prompt: false, permission: queryGranted });
    if (!read.ok) return false;
    const { file } = read;
    // File size and timestamp short-circuit obvious replacements. The original-file hash also catches same-size rewrites.
    if (!matchesFileRevision(file, witness)) return false;
    return await sha256Bytes(new Uint8Array(await file.arrayBuffer())) === witness.originalByteDigest;
  } catch { return false; }
}

const request = <T>(req: IDBRequest<T>) => idbRequestResult(req, READ_FAILED);

function entrySize(value: unknown): number {
  if (ArrayBuffer.isView(value)) return 64 + value.byteLength;
  if (typeof value === 'string') return 32 + 2 * value.length;
  if (value === null || typeof value !== 'object') return 16;
  return Object.entries(value).reduce((sum, [key, item]) => sum + entrySize(key) + entrySize(item), 64);
}

async function discard(tx: IDBTransaction, prepKey: string): Promise<void> {
  await Promise.all(STORES.map(name => request(tx.objectStore(name).delete(prepKey))));
}

async function withAbort<T>(tx: IDBTransaction, signal: AbortSignal | undefined, work: () => Promise<T>): Promise<T> {
  if (!signal) return work();
  signal.throwIfAborted();
  const stop = () => { try { tx.abort(); } catch { /* The write already ended. */ } };
  signal.addEventListener('abort', stop, { once: true });
  const cleanup = () => signal.removeEventListener('abort', stop);
  tx.addEventListener('complete', cleanup, { once: true });
  tx.addEventListener('abort', cleanup, { once: true });
  return work();
}

/** All cache data and its eviction accounting commit together, including across tabs. */
export async function writeProjectPhotoPrep(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  ref: LibraryDocumentRef,
  prep: ProjectPhotoPreparation,
  signal?: AbortSignal,
): Promise<boolean> {
  const prepKey = projectPhotoPrepKey(project.id, ref);
  const witness = parseMethodSampleWitness(prep.witness);
  if (!prepKey || !witness || !witnessMatches(ref, witness) || signal?.aborted) return false;
  if (prep.mattes && prep.mattes.pixelDigest !== witness.pixelDigest) return false;
  const { brandSummary, mattes, ...metadata } = prep;
  const row = { ...metadata, prepKey, projectId: project.id, docId: ref.id, projectCreatedAt: project.createdAt,
    implementationDigest: LOCAL_METHOD_IMPLEMENTATION_DIGEST };
  const size = entrySize(row) + entrySize(brandSummary) + entrySize(mattes) + 512 + 6 * prepKey.length;
  const storage = await estimateBrowserStorage();
  const limit = storage ? Math.min(MAX_BYTES, Math.max(0, (storage.quotaBytes - storage.usageBytes) * 0.1)) : 0;
  if (signal?.aborted || !storage) return false;
  try {
    return await database.transact(STORES, 'readwrite', tx => withAbort(tx, signal, async () => {
      const eviction = tx.objectStore(EVICTION);
      const [storedTotal, previous] = await Promise.all([
        request(eviction.get(TOTAL_BYTES_KEY)) as Promise<{ bytes: number } | undefined>,
        request(eviction.get(prepKey)) as Promise<PrepIndex | undefined>,
      ]);
      let total = storedTotal?.bytes ?? 0;
      const fits = size <= limit;
      if (fits) total += size - (previous?.bytes ?? 0);
      if (total > limit) {
        const rows: PrepIndex[] = await request(eviction.index('byAccessedAt').getAll());
        for (const entry of rows) {
          if (total <= limit) break;
          if (fits && entry.prepKey === prepKey) continue;
          await discard(tx, entry.prepKey);
          total -= entry.bytes;
        }
      }
      await request(eviction.put({ prepKey: TOTAL_BYTES_KEY, bytes: total }));
      if (!fits) return false;
      await Promise.all([
        request(tx.objectStore(PHOTO_PREP).put(row)),
        brandSummary ? request(tx.objectStore(BRAND_MARKS).put(brandSummary, prepKey)) : request(tx.objectStore(BRAND_MARKS).delete(prepKey)),
        mattes ? request(tx.objectStore(MATTES).put(mattes, prepKey)) : request(tx.objectStore(MATTES).delete(prepKey)),
        request(eviction.put({ prepKey, projectId: project.id, projectCreatedAt: project.createdAt,
          docId: ref.id, accessedAt: Date.now(), bytes: size } satisfies PrepIndex)),
      ]);
      return true;
    }));
  } catch { return false; }
}

function uniquePhotos(project: ProjectSource): Map<string, LibraryDocumentRef> {
  const refs = new Map<string, LibraryDocumentRef>();
  const ambiguous = new Set<string>();
  for (const ref of project.documents) {
    if (refs.has(ref.id)) ambiguous.add(ref.id);
    else refs.set(ref.id, ref);
  }
  for (const id of ambiguous) refs.delete(id);
  return refs;
}

export interface PhotoPrepReadOptions {
  readonly brandSummary?: boolean;
  readonly mattes?: boolean;
  readonly signal?: AbortSignal;
  readonly checkedFiles?: ReadonlyMap<LibraryDocumentRef, ProjectPhotoFileCheck>;
}

/** Snapshot hits read only disposable storage. Linked hits must still prove the original file bytes. */
export async function readValidPhotoPreps(
  project: ProjectSource,
  ids: readonly string[],
  options: PhotoPrepReadOptions = {},
): Promise<ReadonlyMap<string, ProjectPhotoPreparation>> {
  const { signal } = options;
  if (signal?.aborted || !globalThis.indexedDB) return new Map();
  const photos = uniquePhotos(project);
  const keys = [...new Set(ids)].flatMap(id => {
    const ref = photos.get(id);
    const prepKey = ref && projectPhotoPrepKey(project.id, ref);
    return prepKey && ref ? [{ ref, prepKey }] : [];
  });
  if (!keys.length) return new Map();

  try {
    const names = [PHOTO_PREP, EVICTION, ...(options.brandSummary ? [BRAND_MARKS] : []), ...(options.mattes ? [MATTES] : [])];
    const rows = await database.transact(names, 'readwrite', tx => withAbort(tx, signal, async () => {
      const metadata = tx.objectStore(PHOTO_PREP);
      const eviction = tx.objectStore(EVICTION);
      return Promise.all(keys.map(async ({ ref, prepKey }) => {
        const row: PrepMetadataRow | undefined = await request(metadata.get(prepKey));
        if (!row || row.projectCreatedAt !== project.createdAt
          || row.implementationDigest !== LOCAL_METHOD_IMPLEMENTATION_DIGEST) return null;
        const witness = parseMethodSampleWitness(row.witness);
        if (!witness || !witnessMatches(ref, witness)) return null;
        const [brandSummary, mattes, index] = await Promise.all([
          options.brandSummary ? request(tx.objectStore(BRAND_MARKS).get(prepKey)) as Promise<BrandMarkPhotoSummary | undefined> : undefined,
          options.mattes ? request(tx.objectStore(MATTES).get(prepKey)) as Promise<PreparedMattes | undefined> : undefined,
          request(eviction.get(prepKey)) as Promise<PrepIndex | undefined>,
        ]);
        if (!index) return null;
        await request(eviction.put({ ...index, accessedAt: Date.now() }));
        const prep: ProjectPhotoPreparation = { witness, measurements: row.measurements, sampleSubjects: row.sampleSubjects,
          measurementFileKey: row.measurementFileKey, objectModelEligible: row.objectModelEligible, brandSummary, mattes: mattes?.pixelDigest === witness.pixelDigest ? mattes : undefined };
        return { ref, prep };
      }));
    }));
    const results = new Map<string, ProjectPhotoPreparation>();
    for (const entry of rows) {
      if (signal?.aborted) return new Map();
      if (entry && await verifyHandleUnchanged(entry.ref, entry.prep.witness, options.checkedFiles)) {
        results.set(entry.ref.id, entry.prep);
      }
    }
    return signal?.aborted ? new Map() : results;
  } catch { return new Map(); }
}

export async function readValidPhotoPrep(project: ProjectSource, refId: string, options?: PhotoPrepReadOptions): Promise<ProjectPhotoPreparation | null> {
  return (await readValidPhotoPreps(project, [refId], options)).get(refId) ?? null;
}

export interface ProjectPhotoPrepLocator {
  readonly prepKey: string;
  readonly projectCreatedAt: number;
}

/**
 * Folder rule for a verified live witness: every field equal except a file revision, which may differ only in its
 * read-time lastModified (same recorded byte length). A witness without a byte digest never matches.
 */
function sameFolderPrepWitness(stored: MethodSampleWitness, live: MethodSampleWitness): boolean {
  if (typeof stored.originalByteDigest !== 'string') return false;
  const size = witnessFileSize(stored.revision);
  const sameSize = size !== null && witnessFileSize(live.revision) === size;
  const keys = Object.keys(stored) as (keyof MethodSampleWitness)[];
  return keys.length === Object.keys(live).length
    && keys.every(key => live[key] === stored[key] || key === 'revision' && sameSize);
}

/** Apply already verified the live source witness. Reuse that proof without reopening a linked file in the worker. */
export async function readVerifiedPhotoPrepClassical(
  { prepKey, projectCreatedAt }: ProjectPhotoPrepLocator,
  verified: MethodSampleWitness,
): Promise<PreparedClassicalSubject | undefined> {
  try {
    return await database.transact([PHOTO_PREP, MATTES], 'readonly', async tx => {
      const [row, mattes] = await Promise.all([
        request(tx.objectStore(PHOTO_PREP).get(prepKey)) as Promise<PrepMetadataRow | undefined>,
        request(tx.objectStore(MATTES).get(prepKey)) as Promise<PreparedMattes | undefined>,
      ]);
      if (!row || row.projectCreatedAt !== projectCreatedAt || row.implementationDigest !== LOCAL_METHOD_IMPLEMENTATION_DIGEST
        || mattes?.pixelDigest !== verified.pixelDigest) return undefined;
      const witness = parseMethodSampleWitness(row.witness);
      const budget = GENERAL_IMAGE_METHOD_PROOF_JSON_BUDGET;
      if (!witness) return undefined;
      if (isFolderPrepKey(prepKey)) return sameFolderPrepWitness(witness, verified) ? mattes.classical : undefined;
      return canonicalStableJson(witness, budget) === canonicalStableJson(verified, budget) ? mattes.classical : undefined;
    });
  } catch { return undefined; }
}

async function removeWhere(projectId: string, remove: (entry: PrepIndex) => boolean, signal?: AbortSignal): Promise<void> {
  try {
    await database.transact(STORES, 'readwrite', tx => withAbort(tx, signal, async () => {
      const eviction = tx.objectStore(EVICTION);
      const entries: PrepIndex[] = await request(eviction.index('byProjectId').getAll(projectId));
      const removed = entries.filter(remove);
      if (!removed.length) return;
      const stored: { bytes: number } | undefined = await request(eviction.get(TOTAL_BYTES_KEY));
      await Promise.all(removed.map(entry => discard(tx, entry.prepKey)));
      const bytes = Math.max(0, (stored?.bytes ?? 0) - removed.reduce((sum, entry) => sum + entry.bytes, 0));
      await request(eviction.put({ prepKey: TOTAL_BYTES_KEY, bytes }));
    }));
  } catch { /* Quota eviction can reclaim any derivatives left behind. */ }
}

export function pruneProjectPhotoPrep(project: ProjectSource, signal?: AbortSignal): Promise<void> {
  const current = new Set([...uniquePhotos(project).values()].map(ref => projectPhotoPrepKey(project.id, ref)));
  return removeWhere(project.id, entry => entry.projectCreatedAt !== project.createdAt || !current.has(entry.prepKey), signal);
}

export function deleteProjectPrep(projectId: string, projectCreatedAt: number): Promise<void> {
  return removeWhere(projectId, entry => entry.projectCreatedAt === projectCreatedAt);
}

/** A head movement invalidates its previous derivatives even when Undo returns to an earlier tile. */
export function invalidateProjectPhotoPrep(projectId: string, projectCreatedAt: number, refId: string): Promise<void> {
  return removeWhere(projectId, entry => entry.projectCreatedAt === projectCreatedAt && entry.docId === refId);
}
