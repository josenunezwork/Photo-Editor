/**
 * CPU-only bulk ingest (IMP9 pillar 1). Turns a batch of dropped/picked files
 * into {@link LibraryDocumentRef}s appended to a project — without ever opening
 * an editor tab or touching the live GL compositor.
 *
 * This module is the concrete reversal of IMP7's "bulk import is a decoder
 * coupled to the live GL compositor" rejection. Every decode path here is pure
 * CPU/IO: {@link openImageFile} retains exact native PNG bytes where possible,
 * {@link parsePhotoshopBuffer} returns already-`PixelBuffer`-shaped assets, and
 * `.gimpshop`/`.ora` layer/composite PNGs are decoded through the sanctioned
 * GL-free {@link decodePngToPixels} path. It MUST NOT import `ResourceManager`
 * or `Compositor` runtime (type-only imports would be fine, but none are
 * needed), and it is reached exclusively via dynamic import so it stays out of
 * the entry chunk.
 *
 * Ref strategy — the scale-honest design dictated by the 512 MiB device-wide
 * tile aggregate (~5 full-res photos):
 *   • a re-grantable `FileSystemFileHandle` is present (Chromium drop/pick) →
 *     store a cheap `{ kind: 'handle' }` ref plus a ≤256px thumbnail ONLY; no
 *     tile-store writes, so ingest scales to hundreds of files;
 *   • no handle (Safari/Firefox drops & pickers, portable-archive import) →
 *     fall back to a durable snapshot via {@link saveProjectDocumentSnapshotAtIdV1}
 *     carrying REAL per-layer pixels for PSD/`.ora`/`.gimpshop` (strictly better
 *     fidelity than the composite-only "Add current" ceiling) and composite-only
 *     pixels for flat rasters.
 *
 * Processing is sequential (mirrors CanvasView's `openFileList` discipline) with
 * a per-file try/catch so one unreadable file never aborts the batch; the caller
 * renders a single aggregate "Added N · Skipped M" toast from the returned
 * {@link IngestSummary}. Refs are written in groups of {@link INGEST_WRITE_BATCH}
 * so a large import does not rewrite the project row once per photo, and the
 * import stops at the first sign that storage is full rather than decoding every
 * remaining file only to skip it.
 */

import { sha256Blob, sha256Bytes } from '@/lib/automation/core/digest';
import { countNoun } from '@/lib/shell/copyFormat';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { STORAGE_FULL_OPERATION, StorageFullError, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { createDocument, type Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/encode';
import { createImageDecodeSession, type ImageWorkerDecoder } from '@/lib/image/decodeWorkerClient';
import { hasForeignImageExtension, sniffForeignImageFormat } from '@/lib/image/foreignImageFormat';
import { isRasterImageFileName, isTiffSignature } from '@/lib/image/openableImageFile';
import { loadPhotoshop } from '@/lib/project/photoshopLoader';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { parseOpenRasterArchive } from '@/lib/project/openRaster';

import { readCaptureMetadata } from './captureMetadata';
import {
  LIBRARY_PROJECT_BYTES_MESSAGE,
  LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE,
  LIBRARY_PROJECT_MISSING_ERROR,
  readCurrentProjectDocuments,
} from './libraryDb';
import {
  discardFreshProjectDocumentSnapshotV1,
  loadProjectDocumentSnapshot,
  saveProjectDocumentSnapshotAtIdV1,
  type AuthoritativeSavedProjectDocumentSnapshot,
  type LoadedProjectDocumentSnapshot,
} from './projectDocuments';
import { isValidImportedSnapshotProvenance, isValidImportedSourceFilename } from './projectPhotoHead';
import { decodeInterchangePngToPixels, decodePngToPixels } from './syncArchive';
import { LIBRARY_THUMBNAIL_MAX_EDGE, pixelsToLibraryThumbnail } from './thumbnailSizing';
import type { LibraryCaptureMetadata, LibraryDocumentRef, LibraryImportedSnapshotProvenance } from './types';

/** One file to ingest, optionally paired with its re-grantable handle. */
export interface IngestSource {
  file: File;
  /** Present on Chromium drops/pickers; drives the handle-vs-snapshot strategy. */
  handle?: FileSystemFileHandle;
  /** Optional collection metadata preserved when materializing an archive entry. */
  title?: string;
  addedAt?: number;
  rating?: number;
  flag?: 'pick' | 'reject';
  /** A library thumbnail already made for this photo (a project archive carries one), used instead of rendering it again. */
  thumbnail?: string;
}

/** Per-batch outcome: how many refs were added and which files were skipped. */
export interface IngestSummary {
  added: number;
  /** Files skipped because an identical unedited original file (same name, pixel size, and bytes) is already in the project. */
  alreadyInProject?: number;
  skipped: { name: string; reason: string }[];
  /** How many files the batch was asked to process, whether or not it reached them. */
  total: number;
  /** `true` when the batch ended early: the caller's signal, or storage running out. */
  stopped: boolean;
  /** Why storage ended the batch, in a sentence for the person; absent when it did not. */
  storageFull?: string;
}

/** Collaborators the ingest needs from the caller (kept minimal for testability). */
export interface IngestDeps {
  /** Rejects when the ref was not added, including when the project no longer exists. */
  addDocumentToProject: (projectId: string, ref: LibraryDocumentRef) => Promise<void>;
  /** Writes several refs in one transaction, all or none; rejects when they were not added. */
  addDocumentsToProject?: (projectId: string, refs: readonly LibraryDocumentRef[]) => Promise<void>;
  /**
   * Re-reads the destination project's current persisted photo list before
   * skipping a file as already in this project. Defaults to reading from
   * `libraryDb` through the same lock and row read as the import commit.
   */
  readProjectDocuments?: (projectId: string) => Promise<readonly LibraryDocumentRef[] | null>;
  /** Free space for the storage-full sentence; defaults to the browser's own estimate. */
  estimateStorage?: () => Promise<{ quota?: number; usage?: number } | undefined>;
  /** Makes one single-lane decode session; defaults to the image decode worker client. One per pool lane. */
  createDecodeSession?: () => { decode: ImageWorkerDecoder; dispose: () => void };
  /** How many photos are read at once; defaults to {@link ingestReadConcurrency}. */
  readConcurrency?: number;
}

/**
 * Photos read, decoded and measured at once. A decode session is single-lane, so each lane owns one:
 * 2-4 by core count, and 1 on a low-memory device where parallel full-size decodes risk the tab.
 */
export function ingestReadConcurrency(): number {
  const nav = typeof navigator === 'undefined'
    ? undefined
    : navigator as { hardwareConcurrency?: number; deviceMemory?: number };
  const memory = nav?.deviceMemory;
  if (typeof memory === 'number' && memory <= 2) return 1;
  const cores = nav?.hardwareConcurrency;
  const byCores = typeof cores === 'number' && Number.isFinite(cores) ? Math.floor(cores / 2) : 2;
  const cap = typeof memory === 'number' && memory <= 4 ? 2 : 4;
  return Math.max(2, Math.min(cap, byCores));
}

/** Photos written per project-row write during an import. */
export const INGEST_WRITE_BATCH = 25;

export interface IngestOptions {
  /** Fired after each file (added or skipped) so the caller can drive a progress bar. */
  onProgress?: (done: number, total: number) => void;
  /** Aborts the batch at the next file boundary, so nothing is left half-written. */
  signal?: AbortSignal;
  /**
   * Fired after each write that landed, with the receipt of any snapshot a photo saved. A caller that
   * writes somewhere it may later abandon (a project not saved yet) keeps these to hand to
   * {@link discardIngestedSnapshots} if the photos are never kept.
   */
  onWritten?: (written: readonly IngestWritten[]) => void;
  /**
   * Photos already in the destination project before this drop. Any incoming file matching an
   * unedited linked original file or a provably untouched imported snapshot is skipped rather
   * than duplicated; edited, replaced, archived, missing, or legacy snapshots are imported.
   */
  existingDocuments?: readonly LibraryDocumentRef[];
}

/** A photo whose ref was written, with the snapshot it saved when it had no file handle. */
export interface IngestWritten {
  readonly ref: LibraryDocumentRef;
  readonly fileName?: string;
  readonly receipt?: AuthoritativeSavedProjectDocumentSnapshot;
}

/** Reclaims snapshots saved for photos whose refs were written but are not kept after all. */
export async function discardIngestedSnapshots(receipts: readonly AuthoritativeSavedProjectDocumentSnapshot[]): Promise<void> {
  for (const receipt of receipts) {
    try {
      await discardFreshProjectDocumentSnapshotV1(receipt);
    } catch {
      // Tile maintenance reclaims an unreferenced snapshot after its grace period.
    }
  }
}

/**
 * Why saving imported photos failed, as a sentence for the person, when storage or a project limit
 * refused it; `null` for any other failure.
 */
export async function ingestSaveFailureSentence(error: unknown, requiredBytes?: number): Promise<string | null> {
  const sentence = await storageFullSentence(error, {}, requiredBytes);
  return sentence === null ? null : sentence.replace(/^Stopped\. /u, '');
}

/** The openable file kinds, mirroring `isOpenableFileName` (CanvasView). */
type IngestKind = 'raster' | 'photoshop' | 'gimpshop' | 'openraster';

/**
 * The ref to add when the file was read, with the receipt of any snapshot it
 * saved so the snapshot can be reclaimed if the ref never lands; a
 * human-readable reason string when skipped.
 */
type IngestOutcome =
  | { ref: LibraryDocumentRef; receipt?: AuthoritativeSavedProjectDocumentSnapshot }
  | { alreadyInProject: true }
  | string;

/** Maximum stored candidates (handles and untouched snapshots combined) read per dropped file before importing. */
export const MAX_DUPLICATE_CANDIDATE_READS = 8;

const SOURCE_BYTE_HASH_PATTERN = /^[0-9a-f]{64}$/u;

type ExistingPhotoCandidate =
  | {
      readonly kind: 'handle';
      readonly docId: string;
      readonly width: number;
      readonly height: number;
      readonly revisionAtAdd: number | null;
      readonly hintHash: string;
      readonly handle: FileSystemFileHandle;
      readonly addedAt: number;
      readonly order: number;
    }
  | {
      readonly kind: 'snapshot';
      readonly docId: string;
      readonly width: number;
      readonly height: number;
      readonly sourceByteHash: string;
      readonly tileDocumentId: string;
      readonly revision: number;
      readonly byteLength: number;
      readonly compositeHash: string;
      readonly addedAt: number;
      readonly order: number;
    };

type ExistingPhotoCandidateIndex = ReadonlyMap<string, readonly ExistingPhotoCandidate[]>;

function normalizeExactFileName(name: string): string {
  return baseName(name).normalize('NFKC').trim().toLowerCase();
}

function compareCandidateRecency(left: ExistingPhotoCandidate, right: ExistingPhotoCandidate): number {
  return (right.addedAt - left.addedAt) || (right.order - left.order);
}

function buildExistingPhotoCandidateIndex(
  documents: readonly LibraryDocumentRef[] | undefined,
): ExistingPhotoCandidateIndex | null {
  if (!documents || documents.length === 0) return null;
  const index = new Map<string, ExistingPhotoCandidate[]>();
  const record = (name: string, candidate: ExistingPhotoCandidate) => {
    const key = normalizeExactFileName(name);
    let list = index.get(key);
    if (!list) {
      list = [];
      index.set(key, list);
    }
    const existingIndex = list.findIndex((entry) => entry.docId === candidate.docId);
    if (existingIndex === -1) {
      list.push(candidate);
    } else if (compareCandidateRecency(candidate, list[existingIndex]!) < 0) {
      list[existingIndex] = candidate;
    }
  };
  for (let order = 0; order < documents.length; order += 1) {
    const doc = documents[order]!;
    // Unedited linked original files prove against live bytes read from the handle now.
    if (
      doc.source.kind === 'handle'
      && typeof doc.sourceByteHash === 'string'
      && SOURCE_BYTE_HASH_PATTERN.test(doc.sourceByteHash)
      && doc.replacedSource === undefined
      && (doc.versions === undefined || doc.versions.length === 0)
    ) {
      const candidate: ExistingPhotoCandidate = {
        kind: 'handle',
        docId: doc.id,
        width: doc.width,
        height: doc.height,
        revisionAtAdd: doc.revisionAtAdd ?? null,
        hintHash: doc.sourceByteHash,
        handle: doc.source.handle,
        addedAt: doc.addedAt,
        order,
      };
      const names = new Set<string>([doc.title, doc.source.handle.name]);
      for (const name of names) record(name, candidate);
      continue;
    }
    // A stored snapshot is eligible only when its current head is provably the untouched
    // import snapshot itself: the single bound `importedSnapshot` record carries the source
    // hash, length, composite hash, and snapshot identity matching the current head, no
    // versions or replacement lineage exist, and the snapshot loads untouched now.
    // Separate `sourceByteHash` and archived earlier versions are never consulted here.
    if (
      doc.source.kind === 'snapshot'
      && isValidImportedSnapshotProvenance(doc.importedSnapshot)
      && doc.source.tileDocumentId === doc.importedSnapshot.tileDocumentId
      && doc.revisionAtAdd === doc.importedSnapshot.revision
      && (doc.versions === undefined || doc.versions.length === 0)
      && doc.replacedSource === undefined
      && doc.originalHandle === undefined
      && doc.layerCount === 1
    ) {
      const candidate: ExistingPhotoCandidate = {
        kind: 'snapshot',
        docId: doc.id,
        width: doc.width,
        height: doc.height,
        sourceByteHash: doc.importedSnapshot.sourceByteHash,
        tileDocumentId: doc.importedSnapshot.tileDocumentId,
        revision: doc.importedSnapshot.revision,
        byteLength: doc.importedSnapshot.byteLength,
        compositeHash: doc.importedSnapshot.compositeHash,
        addedAt: doc.addedAt,
        order,
      };
      record(doc.title, candidate);
    }
  }
  for (const list of index.values()) {
    list.sort(compareCandidateRecency);
  }
  return index.size > 0 ? index : null;
}

async function computeSourceByteHash(file: File): Promise<string | undefined> {
  try {
    return await sha256Blob(file);
  } catch {
    return undefined;
  }
}

async function computeCompositeHash(composite: PixelBuffer): Promise<string | undefined> {
  try {
    return await sha256Bytes(composite.data);
  } catch {
    return undefined;
  }
}

function pixelBuffersEqual(left: PixelBuffer, right: PixelBuffer): boolean {
  if (left.width !== right.width || left.height !== right.height) return false;
  if (left.data.byteLength !== right.data.byteLength) return false;
  if (left.data === right.data) return true;
  for (let index = 0; index < left.data.length; index += 1) {
    if (left.data[index] !== right.data[index]) return false;
  }
  return true;
}

function isUntouchedSingleRasterLayer(layer: Layer, width: number, height: number): boolean {
  if (layer.type !== 'raster') return false;
  if (layer.hasMask) return false;
  if (layer.visible === false) return false;
  if (layer.opacity !== undefined && layer.opacity !== 1) return false;
  if (layer.blendMode !== undefined && layer.blendMode !== 'normal') return false;
  if (layer.offset !== undefined && (layer.offset.x !== 0 || layer.offset.y !== 0)) return false;
  if (layer.rotation !== undefined && layer.rotation !== 0) return false;
  if (layer.size !== undefined && (layer.size.w !== width || layer.size.h !== height)) return false;
  if (layer.sourceSize !== undefined && (layer.sourceSize.w !== width || layer.sourceSize.h !== height)) return false;
  if (layer.effects && layer.effects.length > 0) return false;
  if (layer.styles && layer.styles.length > 0) return false;
  if (layer.quad || layer.blendIf || layer.text || layer.vector || layer.smartObject) return false;
  if (layer.parentId !== undefined && layer.parentId !== null) return false;
  if (layer.clipToBelow) return false;
  return true;
}

function isUntouchedImportSnapshot(snap: SnapshotDecode): boolean {
  const { document: doc, composite, readLayerPixels, readMaskPixels } = snap;
  if (!composite) return false;
  if (doc.selection) return false;
  if (doc.annotations && doc.annotations.length > 0) return false;
  if (doc.layoutFrames && doc.layoutFrames.length > 0) return false;
  if (!Array.isArray(doc.layers) || doc.layers.length !== 1) return false;
  const layer = doc.layers[0]!;
  if (!isUntouchedSingleRasterLayer(layer, doc.width, doc.height)) return false;
  if (readMaskPixels(layer) !== null) return false;
  const solePixels = readLayerPixels(layer);
  return solePixels !== null && pixelBuffersEqual(solePixels, composite);
}

async function isUntouchedImportedSnapshotNow(
  loaded: LoadedProjectDocumentSnapshot,
  candidate: Extract<ExistingPhotoCandidate, { kind: 'snapshot' }>,
): Promise<boolean> {
  const { document: doc, composite, layerPixels, maskPixels } = loaded;
  if (!doc || !composite) return false;
  if (doc.width !== candidate.width || doc.height !== candidate.height) return false;
  if (composite.width !== candidate.width || composite.height !== candidate.height) return false;
  if (doc.revision !== candidate.revision) return false;
  if (maskPixels.size !== 0) return false;
  if (doc.selection) return false;
  if (doc.annotations && doc.annotations.length > 0) return false;
  if (doc.layoutFrames && doc.layoutFrames.length > 0) return false;
  if (!Array.isArray(doc.layers) || doc.layers.length !== 1) return false;
  const layer = doc.layers[0]!;
  if (!isUntouchedSingleRasterLayer(layer, candidate.width, candidate.height)) return false;
  const solePixels = layerPixels.get(layer.id);
  if (!solePixels || !pixelBuffersEqual(solePixels, composite)) return false;
  const loadedCompositeHash = await computeCompositeHash(composite);
  return loadedCompositeHash !== undefined && loadedCompositeHash === candidate.compositeHash;
}

async function readReadableHandleFile(handle: FileSystemFileHandle): Promise<File | null> {
  if (typeof handle.queryPermission === 'function') {
    const permission = await handle.queryPermission({ mode: 'read' });
    if (permission !== 'granted') return null;
  }
  if (typeof handle.getFile !== 'function') return null;
  return await handle.getFile();
}

async function sameCandidateHandle(
  current: FileSystemFileHandle,
  candidate: FileSystemFileHandle,
): Promise<boolean> {
  if (current === candidate) return true;
  if (typeof current.isSameEntry === 'function') {
    try {
      return await current.isSameEntry(candidate);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Confirms against the freshly read persisted project row that the proving
 * photo is still in this project with the exact same head and provenance. A
 * photo removed, edited, replaced, or renamed in another tab during the file
 * read fails confirmation so the dropped file is imported instead of skipped.
 */
async function isProvingCandidateStillCurrent(
  currentDocuments: readonly LibraryDocumentRef[] | null,
  candidate: ExistingPhotoCandidate,
  incomingFileName: string,
): Promise<boolean> {
  if (!currentDocuments) return false;
  const currentDoc = currentDocuments.find((doc) => doc.id === candidate.docId);
  if (!currentDoc) return false;
  const normalizedIncomingName = normalizeExactFileName(incomingFileName);

  if (candidate.kind === 'handle') {
    if (currentDoc.source.kind !== 'handle') return false;
    if (currentDoc.width !== candidate.width || currentDoc.height !== candidate.height) return false;
    if ((currentDoc.revisionAtAdd ?? null) !== candidate.revisionAtAdd) return false;
    if (currentDoc.sourceByteHash !== candidate.hintHash) return false;
    if (currentDoc.replacedSource !== undefined) return false;
    if (currentDoc.versions !== undefined && currentDoc.versions.length > 0) return false;
    const matchesName = normalizeExactFileName(currentDoc.title) === normalizedIncomingName
      || normalizeExactFileName(currentDoc.source.handle.name) === normalizedIncomingName;
    if (!matchesName) return false;
    return sameCandidateHandle(currentDoc.source.handle, candidate.handle);
  }

  return (
    currentDoc.source.kind === 'snapshot'
    && isValidImportedSnapshotProvenance(currentDoc.importedSnapshot)
    && currentDoc.source.tileDocumentId === candidate.tileDocumentId
    && currentDoc.revisionAtAdd === candidate.revision
    && currentDoc.importedSnapshot.tileDocumentId === candidate.tileDocumentId
    && currentDoc.importedSnapshot.revision === candidate.revision
    && currentDoc.importedSnapshot.sourceByteHash === candidate.sourceByteHash
    && currentDoc.importedSnapshot.byteLength === candidate.byteLength
    && currentDoc.importedSnapshot.compositeHash === candidate.compositeHash
    && currentDoc.width === candidate.width
    && currentDoc.height === candidate.height
    && currentDoc.layerCount === 1
    && (currentDoc.versions === undefined || currentDoc.versions.length === 0)
    && currentDoc.replacedSource === undefined
    && currentDoc.originalHandle === undefined
    && normalizeExactFileName(currentDoc.title) === normalizedIncomingName
  );
}

async function proveDuplicateStoredCopy(
  source: IngestSource,
  kind: IngestKind,
  incomingHash: string,
  candidates: readonly ExistingPhotoCandidate[],
  readCurrentDocuments: () => Promise<readonly LibraryDocumentRef[] | null>,
  decodeWorker: ImageWorkerDecoder,
): Promise<{
  readonly duplicate: boolean;
  readonly decodedMeta?: HandleMeta;
}> {
  let decodedMeta: HandleMeta | undefined;
  let readsAttempted = 0;

  for (const candidate of candidates) {
    const expectedHash = candidate.kind === 'handle' ? candidate.hintHash : candidate.sourceByteHash;
    if (expectedHash !== incomingHash) continue;
    if (candidate.kind === 'snapshot' && candidate.byteLength !== source.file.size) continue;
    if (readsAttempted >= MAX_DUPLICATE_CANDIDATE_READS) break;
    readsAttempted += 1;
    try {
      if (candidate.kind === 'handle') {
        const storedFile = await readReadableHandleFile(candidate.handle);
        if (!storedFile) continue;
        // Compare byte length first, then compute SHA-256 over the stored bytes now.
        if (storedFile.size !== source.file.size) continue;
        const storedHash = await sha256Blob(storedFile);
        if (storedHash !== incomingHash) continue;
        decodedMeta ??= await readHandleMeta(source.file, kind, decodeWorker);
        if (decodedMeta.width === candidate.width && decodedMeta.height === candidate.height) {
          const currentDocuments = await readCurrentDocuments();
          if (await isProvingCandidateStillCurrent(currentDocuments, candidate, source.file.name)) {
            return { duplicate: true };
          }
        }
        continue;
      }

      // Snapshot proof loads the stored snapshot now so missing, corrupt, masked,
      // adjusted, or byte-altered snapshots always fall back to importing.
      const loaded = await loadProjectDocumentSnapshot(candidate.tileDocumentId);
      if (!loaded) continue;
      if (!await isUntouchedImportedSnapshotNow(loaded, candidate)) continue;
      decodedMeta ??= await readHandleMeta(source.file, kind, decodeWorker);
      if (decodedMeta.width === candidate.width && decodedMeta.height === candidate.height) {
        const currentDocuments = await readCurrentDocuments();
        if (await isProvingCandidateStillCurrent(currentDocuments, candidate, source.file.name)) {
          return { duplicate: true };
        }
      }
    } catch {
      // Any unreadable handle, missing/corrupt snapshot, or decode failure resolves toward importing.
    }
  }

  return {
    duplicate: false,
    ...(decodedMeta ? { decodedMeta } : {}),
  };
}

export function alreadyInProjectSentence(count: number): string {
  return `${countNoun(count, 'photo')} ${count === 1 ? 'is' : 'are'} already in this project.`;
}

/** A read photo waiting for its group write. */
interface PendingRef { name: string; ref: LibraryDocumentRef; receipt?: AuthoritativeSavedProjectDocumentSnapshot }

const PROJECT_REMOVED_SENTENCE = 'Stopped. This project was removed, so nothing more was added to it.';

/** ORA baseline flattened preview asset (see `MERGED_IMAGE_PATH` in openRaster.ts). */
const OPEN_RASTER_MERGED_IMAGE_PATH = 'mergedimage.png';


/**
 * Ingests `sources` into `projectId` sequentially, isolating each file's failure
 * so a single bad decode never aborts the batch. Returns the aggregate counts the
 * caller surfaces as one toast. Never throws.
 *
 * `opts.signal` ends the batch at the next file boundary. Without it a 200-file
 * folder drop runs for minutes with the tab close button as the only exit, and
 * closing the tab leaves a partly populated project with no summary of what
 * landed. An un-aborted signal changes nothing.
 */
export async function ingestFilesToProject(
  sources: readonly IngestSource[],
  projectId: string,
  deps: IngestDeps,
  opts: IngestOptions = {},
): Promise<IngestSummary> {
  const total = sources.length;
  const skipped: { name: string; reason: string }[] = [];
  const pending: PendingRef[] = [];
  const existingIndex = buildExistingPhotoCandidateIndex(opts.existingDocuments);
  const readCurrentDocuments = () => (deps.readProjectDocuments ?? readCurrentProjectDocuments)(projectId);
  let added = 0;
  let alreadyInProject = 0;
  let done = 0;
  let stopped = false;
  let storageFull: string | undefined;

  const write = (refs: readonly LibraryDocumentRef[]) => (deps.addDocumentsToProject
    ? deps.addDocumentsToProject(projectId, refs)
    : deps.addDocumentToProject(projectId, refs[0]!));

  // A photo whose ref never lands must not keep the pixels it saved.
  const written = (entries: readonly PendingRef[]) => {
    opts.onWritten?.(entries.map((entry) => ({
      ref: entry.ref,
      fileName: entry.name,
      ...(entry.receipt ? { receipt: entry.receipt } : {}),
    })));
  };

  const notAdded = async (entries: readonly PendingRef[], reason: string): Promise<void> => {
    for (const entry of entries) {
      skipped.push({ name: entry.name, reason });
      if (entry.receipt) {
        try {
          await discardFreshProjectDocumentSnapshotV1(entry.receipt);
        } catch {
          // Tile maintenance reclaims an unreferenced snapshot after its grace period.
        }
      }
    }
  };

  // Writes what has been read so far. A failed group is retried one photo at a
  // time so a single bad ref, or a project with room for only part of the
  // group, still adds everything that fits. Only a write that resolves counts.
  const flush = async (): Promise<void> => {
    const group = pending.splice(0);
    if (group.length === 0) return;
    if (deps.addDocumentsToProject && group.length > 1) {
      try {
        await write(group.map((entry) => entry.ref));
        added += group.length;
        written(group);
        return;
      } catch {
        // Fall through to single writes, which find exactly where it stops.
      }
    }
    for (let index = 0; index < group.length; index += 1) {
      const entry = group[index]!;
      try {
        await write([entry.ref]);
        added += 1;
        written([entry]);
      } catch (error) {
        const full = await storageFullSentence(error, deps, new TextEncoder().encode(JSON.stringify(entry.ref)).byteLength);
        if (full) {
          storageFull ??= full;
          await notAdded(group.slice(index), full);
          return;
        }
        await notAdded([entry], classifyError(error));
      }
    }
  };

  // Photos are read by a small pool of lanes, each with its own single-lane decode session, but are
  // consumed strictly in input order so rows, progress and write batches match the serial path.
  const makeSession = deps.createDecodeSession ?? createImageDecodeSession;
  const poolSize = Math.max(1, Math.min(Math.floor(deps.readConcurrency ?? ingestReadConcurrency()), total));
  const sessions = Array.from({ length: total === 0 ? 0 : poolSize }, () => makeSession());
  type Settled = { outcome: IngestOutcome } | { error: unknown } | { halted: true };
  const slots = sources.map(() => {
    let settle!: (value: Settled) => void;
    const promise = new Promise<Settled>((resolve) => { settle = resolve; });
    return { promise, settle, value: undefined as Settled | undefined };
  });
  const settleSlot = (index: number, value: Settled) => {
    const slot = slots[index]!;
    if (slot.value) return;
    slot.value = value;
    slot.settle(value);
  };
  let nextIndex = 0;
  let halt = false;
  // Reads run at most `poolSize - 1` files ahead of the file being written up, so one lane is exactly
  // the serial path and a stopped batch over-reads by less than a pool.
  let processed = 0;
  let wake: (() => void) | undefined;
  const advance = (count: number) => {
    processed = count;
    wake?.();
  };
  const lanes = sessions.map(async (session) => {
    while (!halt && !opts.signal?.aborted) {
      const index = nextIndex;
      if (index >= total) return;
      if (index >= processed + poolSize) {
        await new Promise<void>((resolve) => {
          const previous = wake;
          wake = () => { previous?.(); resolve(); };
        });
        continue;
      }
      nextIndex += 1;
      try {
        settleSlot(index, { outcome: await ingestOne(sources[index]!, existingIndex, readCurrentDocuments, session.decode) });
      } catch (error) {
        settleSlot(index, { error });
      }
    }
  });
  const lanesDone = Promise.all(lanes).then(() => {
    for (let index = 0; index < total; index += 1) settleSlot(index, { halted: true });
  });
  let consumed = 0;
  try {
    for (const source of sources) {
      // The file boundary is the only safe exit: a decode/persist already in
      // flight finishes, so a stopped batch never leaves a half-written ref.
      if (opts.signal?.aborted) {
        stopped = true;
        break;
      }

      const settled = await slots[consumed]!.promise;
      consumed += 1;
      if ('halted' in settled) {
        stopped = true;
        break;
      }

      if ('error' in settled) {
        const full = await storageFullSentence(settled.error, deps, source.file.size);
        if (full) {
          storageFull = full;
          skipped.push({ name: source.file.name, reason: full });
        } else {
          skipped.push({ name: source.file.name, reason: classifyError(settled.error) });
        }
      } else {
        const outcome = settled.outcome;
        if (typeof outcome === 'string') {
          skipped.push({ name: source.file.name, reason: outcome });
        } else if ('alreadyInProject' in outcome) {
          alreadyInProject += 1;
        } else {
          pending.push({ name: source.file.name, ...outcome });
        }
      }

      if (!storageFull && pending.length >= INGEST_WRITE_BATCH) await flush();
      done += 1;
      advance(consumed);
      opts.onProgress?.(done, total);
      if (storageFull) break;
    }

    // Lanes stop claiming files; reads in flight finish, and any snapshot read ahead of the
    // consumer that will never get a ref is reclaimed now.
    halt = true;
    wake?.();
    await lanesDone;
    for (let index = consumed; index < total; index += 1) {
      const value = slots[index]!.value;
      if (value && 'outcome' in value && typeof value.outcome !== 'string' && 'receipt' in value.outcome && value.outcome.receipt) {
        try {
          await discardFreshProjectDocumentSnapshotV1(value.outcome.receipt);
        } catch {
          // Tile maintenance reclaims an unreferenced snapshot after its grace period.
        }
      }
    }

    // Photos already read are written whether the batch finished, was stopped, or
    // ran out of room while reading the next file: their snapshots are saved.
    await flush();

    return {
      added,
      ...(alreadyInProject > 0 ? { alreadyInProject } : {}),
      skipped,
      total,
      stopped: storageFull ? true : stopped,
      ...(storageFull ? { storageFull } : {}),
    };
  } finally {
    halt = true;
    wake?.();
    for (const session of sessions) session.dispose();
  }
}

/**
 * The sentence a person sees when an import ends because storage is full, or
 * `null` when `error` is an ordinary per-file failure. Include an estimate of
 * free space only when it agrees with the refused write.
 */
async function storageFullSentence(error: unknown, deps: Pick<IngestDeps, 'estimateStorage'>, requiredBytes?: number): Promise<string | null> {
  const message = error instanceof Error ? error.message : '';
  const name = error && typeof error === 'object' ? (error as { name?: unknown }).name : undefined;
  if (name === LIBRARY_PROJECT_MISSING_ERROR) return PROJECT_REMOVED_SENTENCE;
  if (message === LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE) return 'Stopped. ' + message;
  if (message === LIBRARY_PROJECT_BYTES_MESSAGE) return 'Stopped. This project has no room for more photo details.';
  // The snapshot writer's sentence already says how much room is needed and free.
  if (name === 'ProjectSnapshotCapacityError' && message) return 'Stopped. ' + message;
  if (!isQuotaExceededError(error)) return null;
  const writeBytes = error instanceof StorageFullError ? error.requiredBytes ?? requiredBytes : requiredBytes;
  let left: number | undefined;
  try {
    const estimate = await (deps.estimateStorage ?? defaultStorageEstimate)();
    if (estimate && typeof estimate.quota === 'number' && typeof estimate.usage === 'number') {
      const free = Math.max(0, estimate.quota - estimate.usage);
      if (Number.isFinite(free) && writeBytes !== undefined && free < writeBytes) left = free;
    }
  } catch {
    // Without an estimate the sentence still says storage is full.
  }
  return 'Stopped. ' + storageFullMessage(STORAGE_FULL_OPERATION.importPhoto, writeBytes, left);
}

function defaultStorageEstimate(): Promise<{ quota?: number; usage?: number } | undefined> {
  return typeof navigator !== 'undefined' && navigator.storage?.estimate
    ? navigator.storage.estimate()
    : Promise.resolve(undefined);
}

/**
 * A stopped ingest leads with the number of photos it was able to add.
 */
export function ingestStoppedSummary(added: number, total: number, destination = ''): string {
  return 'Stopped. Added ' + added.toString() + ' of ' + total.toString() + destination + '.';
}

/**
 * Renders an {@link IngestSummary} into the single aggregate toast string every
 * ingest entry point shows — `Added N · Skipped M (reason1; reason2, …)`. It names
 * up to the first two DISTINCT skip reasons (in first-seen order) so the user gets
 * an actual diagnosis, not a bare count; a `, …` tail marks any further distinct
 * reasons. With nothing skipped it collapses to `Added N` (no empty parenthetical).
 * Pure — the DECISION was to make the enriched toast the diagnosis instead of a
 * new dialog/popover (bundle).
 *
 * A stopped batch leads with {@link ingestStoppedSummary} and keeps the skip
 * reasons. A drop can add its saved project name when no banner shows it.
 */
export function ingestSummaryToast(summary: IngestSummary, projectName?: string): string {
  const destination = projectName === undefined ? '' : ` to “${projectName}”`;
  const already = summary.alreadyInProject ?? 0;
  // A storage stop already leads with its reason; listing it again as a skip reason would say it twice.
  const skipped = summary.storageFull
    ? summary.skipped.filter((entry) => entry.reason !== summary.storageFull)
    : summary.skipped;

  if (summary.added === 0 && already > 0 && skipped.length === 0 && !summary.stopped && !summary.storageFull) {
    return alreadyInProjectSentence(already);
  }

  const added = summary.storageFull
    ? summary.storageFull + ' Added ' + summary.added.toString() + ' of ' + summary.total.toString() + destination + '.'
    : summary.stopped
      ? ingestStoppedSummary(summary.added, summary.total, destination)
      : 'Added ' + summary.added.toString() + destination;
  const withAlready = already > 0 ? `${added} · ${alreadyInProjectSentence(already)}` : added;

  if (skipped.length === 0) {
    return withAlready;
  }

  const base = withAlready + ' · Skipped ' + skipped.length.toString();

  const distinctReasons: string[] = [];
  for (const { reason } of skipped) {
    if (!distinctReasons.includes(reason)) {
      distinctReasons.push(reason);
    }
  }

  if (distinctReasons.length === 0) {
    return base;
  }

  const named = distinctReasons.slice(0, 2).join('; ');
  const tail = distinctReasons.length > 2 ? ', …' : '';
  return base + ' (' + named + tail + ')';
}

/**
 * Ingests a single file, dispatching on extension and branching on whether a
 * re-grantable handle is available. Returns the outcome; throws only on
 * unexpected decode/persist failures (the batch loop turns those into skips).
 */
async function ingestOne(
  source: IngestSource,
  existingIndex: ExistingPhotoCandidateIndex | null,
  readCurrentDocuments: () => Promise<readonly LibraryDocumentRef[] | null>,
  decodeWorker: ImageWorkerDecoder,
): Promise<IngestOutcome> {
  const kind = classifyFileName(source.file.name);

  if (!kind) {
    return 'unsupported file type';
  }

  const sourceByteHash = await computeSourceByteHash(source.file);
  let predecodedMeta: HandleMeta | undefined;
  if (existingIndex && sourceByteHash) {
    const candidates = existingIndex.get(normalizeExactFileName(source.file.name));
    if (candidates && candidates.length > 0) {
      const verdict = await proveDuplicateStoredCopy(source, kind, sourceByteHash, candidates, readCurrentDocuments, decodeWorker);
      if (verdict.duplicate) {
        return { alreadyInProject: true };
      }
      predecodedMeta = verdict.decodedMeta;
    }
  }

  return source.handle
    ? ingestAsHandle(source, source.handle, kind, decodeWorker, sourceByteHash, predecodedMeta)
    : ingestAsSnapshot(source, kind, sourceByteHash, decodeWorker);
}

/**
 * Handle path: no tile-store writes. Reads only the cheap metadata + a ≤256px
 * preview and stores a `{ kind: 'handle' }` ref, so the batch scales to hundreds
 * of files without spending the device-wide tile budget.
 */
async function ingestAsHandle(
  source: IngestSource,
  handle: FileSystemFileHandle,
  kind: IngestKind,
  decodeWorker: ImageWorkerDecoder,
  sourceByteHash?: string,
  predecodedMeta?: HandleMeta,
): Promise<IngestOutcome> {
  const { file } = source;
  const meta = predecodedMeta ?? await readHandleMeta(file, kind, decodeWorker);
  const capture = await readCaptureForKind(file, kind);
  const ref: LibraryDocumentRef = {
    id: createId('library-doc-ref'),
    title: source.title ?? meta.title,
    width: meta.width,
    height: meta.height,
    layerCount: meta.layerCount,
    thumbnail: source.thumbnail ?? pixelsToLibraryThumbnail(meta.thumbnailSource),
    source: { kind: 'handle', handle },
    addedAt: source.addedAt ?? Date.now(),
    ...(source.rating !== undefined ? { rating: source.rating } : {}),
    ...(source.flag !== undefined ? { flag: source.flag } : {}),
    ...(capture ? { capture } : {}),
    ...(sourceByteHash !== undefined ? { sourceByteHash } : {}),
  };

  return { ref };
}

/**
 * Snapshot fallback: persists REAL per-layer pixels (PSD/`.ora`/`.gimpshop`) or a
 * composite-only raster into the durable library tile database, then stores a
 * `{ kind: 'snapshot' }` ref carrying the recorded `estimatedBytes`. A storage
 * budget breach is surfaced as a clean skip, never swallowed.
 */
async function ingestAsSnapshot(
  source: IngestSource,
  kind: IngestKind,
  sourceByteHash?: string,
  decodeWorker?: ImageWorkerDecoder,
): Promise<IngestOutcome> {
  const { file } = source;
  const snap = await readSnapshot(file, kind, decodeWorker);

  if (!snap.composite) {
    return 'no composite preview';
  }

  const capture = await readCaptureForKind(file, kind);
  const compositeHash = sourceByteHash !== undefined && isUntouchedImportSnapshot(snap)
    ? await computeCompositeHash(snap.composite)
    : undefined;
  // Everything that can fail runs before the snapshot is saved: after the save,
  // the receipt must reach the caller so the snapshot can be reclaimed if its
  // ref never commits. A fresh identity is what makes it reclaimable.
  const thumbnail = source.thumbnail ?? pixelsToLibraryThumbnail(snap.composite);
  const saved = await saveProjectDocumentSnapshotAtIdV1({
    document: snap.document,
    composite: snap.composite,
    readLayerPixels: snap.readLayerPixels,
    readMaskPixels: snap.readMaskPixels,
  }, createId('library-doc'));

  const importedSnapshot: LibraryImportedSnapshotProvenance | undefined =
    sourceByteHash !== undefined
    && SOURCE_BYTE_HASH_PATTERN.test(sourceByteHash)
    && compositeHash !== undefined
    && SOURCE_BYTE_HASH_PATTERN.test(compositeHash)
    && Number.isSafeInteger(file.size)
    && file.size >= 0
    && Number.isSafeInteger(snap.document.revision)
    && snap.document.revision >= 0
      ? {
          tileDocumentId: saved.tileDocumentId,
          revision: snap.document.revision,
          sourceByteHash,
          byteLength: file.size,
          compositeHash,
          ...(isValidImportedSourceFilename(file.name) ? { sourceFilename: file.name } : {}),
        }
      : undefined;

  const ref: LibraryDocumentRef = {
    id: createId('library-doc-ref'),
    title: source.title ?? snap.title,
    width: snap.document.width,
    height: snap.document.height,
    layerCount: snap.document.layers.length,
    thumbnail,
    source: {
      kind: 'snapshot',
      tileDocumentId: saved.tileDocumentId,
      ...(saved.fidelity !== undefined ? { fidelity: saved.fidelity } : {}),
    },
    addedAt: source.addedAt ?? Date.now(),
    // v2 analytics inputs, exactly like `addCurrentDocument`.
    revisionAtAdd: snap.document.revision,
    storageBytes: saved.estimatedBytes,
    ...(source.rating !== undefined ? { rating: source.rating } : {}),
    ...(source.flag !== undefined ? { flag: source.flag } : {}),
    ...(capture ? { capture } : {}),
    ...(sourceByteHash !== undefined ? { sourceByteHash } : {}),
    ...(importedSnapshot !== undefined ? { importedSnapshot } : {}),
  };

  return { ref, receipt: saved };
}

/**
 * Reads EXIF capture facts for the flat-raster kinds only. PSD/`.ora`/`.gimpshop`
 * are project containers, not camera files — probing them would spend a bounded
 * read per file for a guaranteed miss. The parser itself never throws, so this is
 * additive metadata that can only be absent, never a reason to skip a file.
 *
 * This is the INPUT side of the app's EXIF posture: the values stay on this
 * device for Library display and capture-time sort. The OUTPUT side lives
 * elsewhere — `referenceImages/encodedImage.ts` strips EXIF from outbound
 * artifacts, and `export/metadata.ts` writes only what the user opted into.
 */
async function readCaptureForKind(file: File, kind: IngestKind): Promise<LibraryCaptureMetadata | null> {
  return kind === 'raster' ? readCaptureMetadata(file) : null;
}

/** Cheap metadata + optional preview pixels for the handle path (no per-layer decode). */
interface HandleMeta {
  title: string;
  width: number;
  height: number;
  layerCount: number;
  /** ≤256px-ish preview pixels for the stored thumbnail, or `null` when none is cheap. */
  thumbnailSource: PixelBuffer | null;
}

async function readHandleMeta(file: File, kind: IngestKind, decodeWorker?: ImageWorkerDecoder): Promise<HandleMeta> {
  const title = baseName(file.name);

  switch (kind) {
    case 'raster': {
      // Decode straight to the thumbnail edge — the handle keeps the full pixels.
      const opened = await (await import('@/lib/image/open')).openImageFile(file, {
        maxTextureSize: LIBRARY_THUMBNAIL_MAX_EDGE,
        ...(decodeWorker ? { decodeWorker } : {}),
      });
      try {
        return {
          title,
          width: opened.originalWidth,
          height: opened.originalHeight,
          layerCount: 1,
          thumbnailSource: opened.pixels ?? canvasToPixelBuffer(opened.bitmap, opened.width, opened.height),
        };
      } finally {
        if (typeof ImageBitmap !== 'undefined' && opened.bitmap instanceof ImageBitmap) opened.bitmap.close();
      }
    }
    case 'photoshop': {
      const { parsePhotoshopBuffer } = await loadPhotoshop();
      const parsed = parsePhotoshopBuffer(new Uint8Array(await file.arrayBuffer()), { sourceName: file.name });
      const composite = parsed.compositeAsset;
      return {
        title,
        width: parsed.header.width,
        height: parsed.header.height,
        layerCount: parsed.document.layers.length,
        thumbnailSource: composite ? { width: composite.width, height: composite.height, data: composite.data } : null,
      };
    }
    case 'gimpshop': {
      const parsed = await parseGimpshopProject(file);
      const compositeBytes = parsed.compositeAsset ? parsed.files[parsed.compositeAsset] : undefined;
      return {
        title,
        width: parsed.document.width,
        height: parsed.document.height,
        layerCount: parsed.document.layers.length,
        thumbnailSource: compositeBytes ? await decodePngToPixels(compositeBytes) : null,
      };
    }
    case 'openraster': {
      const parsed = parseOpenRasterArchive(new Uint8Array(await file.arrayBuffer()));
      const mergedBytes = parsed.files[OPEN_RASTER_MERGED_IMAGE_PATH];
      return {
        title,
        width: parsed.document.width,
        height: parsed.document.height,
        layerCount: parsed.document.layers.length,
        thumbnailSource: mergedBytes ? await decodeInterchangePngToPixels(mergedBytes) : null,
      };
    }
  }
}

export interface SavedIngestFileSnapshot {
  readonly receipt: AuthoritativeSavedProjectDocumentSnapshot;
  readonly width: number;
  readonly height: number;
  readonly layerCount: number;
  readonly revision: number;
  readonly thumbnail: string | null;
  readonly sourceByteHash?: string;
}

/** Captures a linked project file into a fresh snapshot when upgrading or archiving its head. */
export async function saveIngestFileSnapshot(file: File): Promise<SavedIngestFileSnapshot> {
  const kind = classifyFileName(file.name);
  if (!kind) throw new Error('unsupported file type');
  const sourceByteHash = await computeSourceByteHash(file);
  const snap = await readSnapshot(file, kind);
  if (!snap.composite) throw new Error('no composite preview');
  const thumbnail = pixelsToLibraryThumbnail(snap.composite);
  const receipt = await saveProjectDocumentSnapshotAtIdV1({
    document: snap.document,
    composite: snap.composite,
    readLayerPixels: snap.readLayerPixels,
    readMaskPixels: snap.readMaskPixels,
  }, createId('library-doc'));
  return {
    receipt,
    width: snap.document.width,
    height: snap.document.height,
    layerCount: snap.document.layers.length,
    revision: snap.document.revision,
    thumbnail,
    ...(sourceByteHash !== undefined ? { sourceByteHash } : {}),
  };
}

/** Reuses each layered format's stored composite for local grid previews, without opening an editor tab. */
export async function localProjectFilePreview(file: File): Promise<File | null> {
  const pixels = await readLinkedLayeredFileComposite(file);
  // A single image the browser shows itself (GIF, BMP, AVIF, or a JPEG/PNG/WebP without a MIME type).
  if (pixels === undefined && classifyFileName(file.name) === 'raster') return file;
  if (!pixels) return null;
  const blob = await encodePixelsToBlob(pixels, { format: 'png' });
  return new File([blob], 'preview.png', { type: 'image/png' });
}

/**
 * Reads a linked layered file's full-size stored composite. Undefined means the format is not layered
 * and the browser decodes it. A TIFF, which the browser cannot decode, is answered here with its
 * full-size decoded pixels so export and grid previews of a linked TIFF work.
 */
export async function readLinkedLayeredFileComposite(file: File): Promise<PixelBuffer | null | undefined> {
  const kind = classifyFileName(file.name);
  if (kind === 'raster' && isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) {
    const { decodeTiff } = await import('@/lib/image/tiffDecoder');
    const { width, height, data } = decodeTiff(new Uint8Array(await file.arrayBuffer()));
    return { width, height, data };
  }
  if (kind === 'raster' && hasForeignImageExtension(file.name)
    && sniffForeignImageFormat(new Uint8Array(await file.slice(0, 16).arrayBuffer())) === 'heic') {
    // Converted to sRGB from the file's colour profile, as the editor open path does.
    const { decodeForeignImageToSrgbPixels } = await import('@/lib/image/foreignImageDecode');
    return decodeForeignImageToSrgbPixels(file);
  }
  if (!kind || kind === 'raster') return undefined;
  return (await readHandleMeta(file, kind)).thumbnailSource;
}

/** Everything the snapshot save needs: a document, a composite, and pixel readers. */
interface SnapshotDecode {
  title: string;
  document: Document;
  /** Full-resolution flattened composite; `null` when no preview is recoverable. */
  composite: PixelBuffer | null;
  readLayerPixels: (layer: Layer) => PixelBuffer | null;
  readMaskPixels: (layer: Layer) => PixelBuffer | null;
}

async function readSnapshot(file: File, kind: IngestKind, decodeWorker?: ImageWorkerDecoder): Promise<SnapshotDecode> {
  const title = baseName(file.name);

  switch (kind) {
    case 'raster':
      return readRasterSnapshot(file, title, decodeWorker);
    case 'photoshop':
      return readPhotoshopSnapshot(file, title);
    case 'gimpshop':
      return readGimpshopSnapshot(file);
    case 'openraster':
      return readOpenRasterSnapshot(file);
  }
}

async function readRasterSnapshot(file: File, title: string, decodeWorker?: ImageWorkerDecoder): Promise<SnapshotDecode> {
  const opened = await (await import('@/lib/image/open')).openImageFile(file, decodeWorker ? { decodeWorker } : {});
  const composite = opened.pixels ?? canvasToPixelBuffer(opened.bitmap, opened.width, opened.height);
  const layer = createRasterLayer({ name: title, width: opened.width, height: opened.height });
  const document = createDocument({ name: title, width: opened.width, height: opened.height, layers: [layer], activeLayerId: layer.id });

  return {
    title,
    document,
    composite,
    // The single flattened layer IS the composite.
    readLayerPixels: (candidate) => (candidate.id === layer.id ? composite : null),
    readMaskPixels: () => null,
  };
}

async function readPhotoshopSnapshot(file: File, title: string): Promise<SnapshotDecode> {
  const { parsePhotoshopBuffer } = await loadPhotoshop();
  const parsed = parsePhotoshopBuffer(new Uint8Array(await file.arrayBuffer()), { sourceName: file.name });
  const composite = parsed.compositeAsset
    ? { width: parsed.compositeAsset.width, height: parsed.compositeAsset.height, data: parsed.compositeAsset.data }
    : null;

  return {
    title,
    document: parsed.document,
    composite,
    readLayerPixels: (layer) => {
      const asset = parsed.layerAssets[layer.id];
      return asset ? { width: asset.width, height: asset.height, data: asset.data } : null;
    },
    // PSD masks are single-channel coverage; expand to the RGBA the snapshot store expects.
    readMaskPixels: (layer) => {
      const mask = parsed.maskAssets[layer.id];
      return mask ? coverageToRgba(mask.width, mask.height, mask.data) : null;
    },
  };
}

async function readGimpshopSnapshot(file: File): Promise<SnapshotDecode> {
  const parsed = await parseGimpshopProject(file);
  // `readLayerPixels` is synchronous, so pre-decode every layer/mask PNG here.
  const layerPixels = new Map<string, PixelBuffer>();
  const maskPixels = new Map<string, PixelBuffer>();

  for (const layer of parsed.manifest.layers) {
    const rasterBytes = layer.rasterAsset ? parsed.files[layer.rasterAsset] : undefined;

    if (rasterBytes) {
      layerPixels.set(layer.id, await decodePngToPixels(rasterBytes));
    }

    const maskBytes = layer.maskAsset ? parsed.files[layer.maskAsset] : undefined;

    if (maskBytes) {
      maskPixels.set(layer.id, await decodePngToPixels(maskBytes));
    }
  }

  const compositeBytes = parsed.compositeAsset ? parsed.files[parsed.compositeAsset] : undefined;

  return {
    title: parsed.document.name,
    document: parsed.document,
    composite: compositeBytes ? await decodePngToPixels(compositeBytes) : null,
    readLayerPixels: (layer) => layerPixels.get(layer.id) ?? null,
    readMaskPixels: (layer) => maskPixels.get(layer.id) ?? null,
  };
}

async function readOpenRasterSnapshot(file: File): Promise<SnapshotDecode> {
  const parsed = parseOpenRasterArchive(new Uint8Array(await file.arrayBuffer()));
  const layerPixels = new Map<string, PixelBuffer>();

  for (const [layerId, assetPath] of Object.entries(parsed.layerAssets)) {
    const rasterBytes = parsed.files[assetPath];

    if (rasterBytes) {
      layerPixels.set(layerId, await decodeInterchangePngToPixels(rasterBytes));
    }
  }

  const mergedBytes = parsed.files[OPEN_RASTER_MERGED_IMAGE_PATH];

  return {
    title: parsed.document.name,
    document: parsed.document,
    composite: mergedBytes ? await decodeInterchangePngToPixels(mergedBytes) : null,
    readLayerPixels: (layer) => layerPixels.get(layer.id) ?? null,
    // The openRaster parser exposes raster assets only; masks are folded into them.
    readMaskPixels: () => null,
  };
}

/**
 * `true` when {@link ingestFilesToProject} recognizes this file name — the shared
 * predicate for directory enumeration (`listOpenableFilesInDirectory`) so a
 * folder scan collects exactly the files ingest can decode. Mirrors
 * `isOpenableFileName` (CanvasView) but scoped to the ingest classifier so the
 * two never drift.
 */
export function isIngestableFileName(name: string): boolean {
  return classifyFileName(name) !== null;
}

function classifyFileName(name: string): IngestKind | null {
  const lower = name.toLowerCase();

  if (lower.endsWith('.gimpshop')) {
    return 'gimpshop';
  }

  if (lower.endsWith('.ora')) {
    return 'openraster';
  }

  if (lower.endsWith('.psd') || lower.endsWith('.psb')) {
    return 'photoshop';
  }

  // The shared single-image list (openableImageFile.ts): browser formats plus TIFF.
  // HEIC/HEIF joins them: `openImageFile` converts it through the lazy decoder (foreignImageDecode.ts).
  if (isRasterImageFileName(lower) || hasForeignImageExtension(lower)) {
    return 'raster';
  }

  return null;
}

/** Filename without its extension, falling back to a stable label. */
function baseName(name: string): string {
  const stripped = name.replace(/\.[^.]+$/, '').trim();
  return stripped.length > 0 ? stripped : 'Untitled';
}

/**
 * Reads a decoded {@link TexImageSource} back to straight-alpha RGBA via
 * `getImageData` — the sanctioned GL-free pixel path (mirrors `decodeCompositePixels`
 * in addCurrentDocument.ts). Returns `null` in a DOM-less environment (the node
 * test seam), where the caller degrades to no thumbnail / a skipped composite.
 */
function canvasToPixelBuffer(source: TexImageSource, width: number, height: number): PixelBuffer | null {
  if (typeof document === 'undefined') {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });

  if (!context) {
    return null;
  }

  // `openImageFile` always yields a drawable canvas/bitmap, never the `ImageData`
  // arm of `TexImageSource`, so narrowing to `CanvasImageSource` here is sound.
  context.drawImage(source as CanvasImageSource, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  return { width, height, data: new Uint8Array(data.buffer.slice(0)) };
}

/**
 * Expands single-channel coverage (`0..1`) into the grayscale RGBA the snapshot
 * store persists, matching `sessionRecovery`'s `maskToRgba8` mapping so a snapshot
 * mask round-trips back to coverage on reopen.
 */
function coverageToRgba(width: number, height: number, coverage: Float32Array): PixelBuffer {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < coverage.length; index += 1) {
    const value = Math.round(Math.min(1, Math.max(0, coverage[index] ?? 0)) * 255);
    const offset = index * 4;
    data[offset] = value;
    data[offset + 1] = value;
    data[offset + 2] = value;
    data[offset + 3] = 255;
  }

  return { width, height, data };
}

function classifyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message === 'Project document snapshot exceeds the per-record storage budget.') {
    return 'storage budget';
  }
  return message || 'could not be read';
}
