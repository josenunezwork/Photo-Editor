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
 *
 * This file holds the batch loop and the ref a read photo becomes. Its parts: `bulkIngestRead` (the
 * per-format readers), `bulkIngestDuplicates` (proof a dropped file is already in the project),
 * `bulkIngestSummary` (the toast and storage sentences) and `orderedReadPool` (parallel reads taken
 * in input order). They are imported only from here, so they stay in this lazy chunk.
 */

import { recordDiagnostic } from '@/lib/platform/errorLog';
import { createId } from '@/model/Layer';
import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/exportFormats';
import { createImageDecodeSession, type ImageWorkerDecoder } from '@/lib/image/decodeWorkerClient';
import { decodeForeignImageOffThread, sniffForeignImageFile } from '@/lib/image/foreignImageFormat';
import { isUnreadableRawTiff } from '@/lib/image/rawTiff';
import { isTiffSignature } from '@/lib/image/openableImageFile';

import {
  buildExistingFolderFileKeys,
  buildExistingPhotoCandidateIndex,
  computeCompositeHash,
  computeSourceByteHash,
  folderFileKey,
  isUntouchedImportSnapshot,
  normalizeExactFileName,
  proveDuplicateStoredCopy,
  reconcileHandleLayerCount,
  reconcileSidewaysRecord,
  SOURCE_BYTE_HASH_PATTERN,
  type ExistingPhotoCandidateIndex,
  type HandleLayerCountFix,
  type SidewaysRecordFix,
} from './bulkIngestDuplicates';
import {
  assertIngestFileSizeWithinLimit,
  classifyFileName,
  readCaptureForKind,
  readHandleMeta,
  readSnapshot,
  type HandleMeta,
  type IngestKind,
} from './bulkIngestRead';
import { isOriginalOfEditedPhoto } from './bulkIngestEdited';
import { tellEditedPhotosFound } from './editedPhotosFound';
import { classifyError, INGEST_SKIP_REASONS, skippedFolderImageReason, storageFullSentence, type IngestSummary } from './bulkIngestSummary';
import { readCurrentProjectDocuments } from './libraryDb';
import { readLinkedFile } from './linkedSource';
import { createOrderedReadPool } from './orderedReadPool';
import { beginPhotosArriving } from './photosArriving';
import {
  discardFreshProjectDocumentSnapshotV1,
  saveProjectDocumentSnapshotAtIdV1,
  type AuthoritativeSavedProjectDocumentSnapshot,
  type ProjectSnapshotHashScope,
} from './projectDocuments';
import { isValidImportedSourceFilename } from './projectPhotoHead';
import { pixelsToLibraryThumbnail } from './thumbnailSizing';
import type {
  LibraryDocumentFolderSource,
  LibraryDocumentHandleSource,
  LibraryDocumentRef,
  LibraryImportedSnapshotProvenance,
} from './types';

export { MAX_DUPLICATE_CANDIDATE_READS } from './bulkIngestDuplicates';
export {
  alreadyInProjectSentence,
  INGEST_SKIP_REASONS,
  ingestStoppedSummary,
  ingestSummaryToast,
  type IngestSummary,
} from './bulkIngestSummary';

/** One file to ingest, optionally paired with its re-grantable handle. */
export interface IngestSource {
  file: File;
  /** Present on Chromium drops/pickers; drives the handle-vs-snapshot strategy. */
  handle?: FileSystemFileHandle;
  /**
   * A file in a desktop folder grant. The photo is linked by grant and path and copies no pixels.
   * `file` then only names the photo (it may hold no bytes): the bytes are read through the
   * shell when this photo's turn comes and released after it, so a large folder never sits in memory.
   */
  folder?: { readonly grantId: string; readonly path: string; readonly size?: number };
  /** The file's own date, where `file` does not carry it. */
  modified?: number;
  /** The id for the new photo, when the caller already named it (a project backup's groups name their photos). */
  refId?: string;
  /** Fields of the photo's record no other option names; every named one wins over it. */
  record?: Readonly<Record<string, unknown>>;
  product?: LibraryDocumentRef['product'];
  productFamily?: LibraryDocumentRef['productFamily'];
  /** Optional collection metadata preserved when materializing an archive entry. */
  title?: string;
  addedAt?: number;
  rating?: number;
  flag?: 'pick' | 'reject';
  /** A library thumbnail already made for this photo (a project archive carries one), used instead of rendering it again. */
  thumbnail?: string;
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
  /** Sets upright a record proven a duplicate but stored sideways; defaults to {@link reconcileSidewaysRecord}. */
  reconcileSidewaysRecord?: (projectId: string, fix: SidewaysRecordFix, thumbnail: string | null) => Promise<void>;
  /** Records the real layer count on a linked layered-TIFF row proven a duplicate; defaults to {@link reconcileHandleLayerCount}. */
  reconcileHandleLayerCount?: (projectId: string, fix: HandleLayerCountFix) => Promise<void>;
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
  /**
   * Fired after each file (added or skipped) so the caller can drive a progress bar. `added` is false
   * when that file (the `done`-th, in input order) was skipped or was already in the project.
   */
  onProgress?: (done: number, total: number, added: boolean) => void;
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
   * than duplicated; replaced, archived, missing, or legacy snapshots are imported.
   */
  existingDocuments?: readonly LibraryDocumentRef[];
  /**
   * Also leave out a file whose photo is in the project with edits, and tell `onEditedPhotosFound`, which offers it as a
   * copy. On for an import a person watches (one with `onProgress`); an unattended one has nobody to offer it to.
   */
  recognizeEdited?: boolean;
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

/**
 * The ref to add when the file was read, with the receipt of any snapshot it
 * saved so the snapshot can be reclaimed if the ref never lands; a
 * human-readable reason string when skipped.
 */
type IngestOutcome =
  | { ref: LibraryDocumentRef; receipt?: AuthoritativeSavedProjectDocumentSnapshot }
  | { alreadyInProject: true; edited?: true }
  | string;

/** A read photo waiting for its group write. */
interface PendingRef { name: string; ref: LibraryDocumentRef; receipt?: AuthoritativeSavedProjectDocumentSnapshot }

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
  // An import nobody watches (a watched folder, an agent, a backup coming back) never holds up a person's Undo.
  if (!opts.onProgress) return ingestAll(sources, projectId, deps, opts);
  const arriving = beginPhotosArriving(projectId, opts.signal);
  let landed: readonly LibraryDocumentRef[] = [];
  let summary: IngestSummary | null = null;
  let takenOut = false;
  try {
    summary = await ingestAll(sources, projectId, deps, { ...opts, signal: arriving.signal, onWritten: (written) => {
      const refs = written.map((entry) => entry.ref);
      landed = [...landed, ...refs];
      arriving.arrived(refs);
      opts.onWritten?.(written);
    } });
  } finally {
    takenOut = await arriving.finish();
  }
  // What the notice counts is what the project holds now: photos can be taken out while the rest still arrive.
  const now = landed.length === 0 ? null : await readCurrentProjectDocuments(projectId).catch(() => null);
  const here = now && new Set(now.map((ref) => ref.id));
  const removed = here ? landed.filter((ref) => !here.has(ref.id)).length : 0;
  if (takenOut) return { ...summary, added: summary.added - removed, stopped: true };
  return removed > 0 ? { ...summary, added: summary.added - removed, removedSince: removed } : summary;
}

async function ingestAll(
  sources: readonly IngestSource[],
  projectId: string,
  deps: IngestDeps,
  opts: IngestOptions,
): Promise<IngestSummary> {
  const total = sources.length;
  const skipped: { name: string; reason: string }[] = [];
  const pending: PendingRef[] = [];
  const existingIndex = buildExistingPhotoCandidateIndex(opts.existingDocuments);
  const existingFolderKeys = buildExistingFolderFileKeys(opts.existingDocuments);
  const existing = (opts.recognizeEdited ?? opts.onProgress !== undefined) ? opts.existingDocuments : undefined;
  const editedSources: IngestSource[] = [];
  // Stored pixel hashes are listed once for the whole batch, not once per photo.
  const hashScope: ProjectSnapshotHashScope = {};
  const readCurrentDocuments = () => (deps.readProjectDocuments ?? readCurrentProjectDocuments)(projectId);
  const isEdited: EditedPhotoCheck = async (source, kind, hash, decode, link) => {
    if (!existing) return false;
    // A granted folder's file has no date to compare; its photo is the one with the same path, edited or not.
    if (link) return existing.some(doc => isEditedFolderPhoto(doc, link)) && (await readCurrentDocuments())?.some(doc => isEditedFolderPhoto(doc, link)) === true;
    return hash !== undefined && isOriginalOfEditedPhoto(source, kind, hash, existing, readCurrentDocuments, decode);
  };
  // A failed correction never changes the outcome: the file is still already in the project.
  const setUpright = async (fix: SidewaysRecordFix): Promise<void> => {
    try {
      const thumbnail = pixelsToLibraryThumbnail(fix.meta.thumbnailSource);
      await (deps.reconcileSidewaysRecord ?? reconcileSidewaysRecord)(projectId, fix, thumbnail);
    } catch (error) {
      recordDiagnostic({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  };
  // Likewise: a failed count update leaves the row as it was, and the file is still already in the project.
  const setLayerCount = async (fix: HandleLayerCountFix): Promise<void> => {
    try {
      await (deps.reconcileHandleLayerCount ?? reconcileHandleLayerCount)(projectId, fix);
    } catch (error) {
      recordDiagnostic({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  };
  let added = 0;
  let alreadyInProject = 0;
  let stopped = false;
  let storageFull: string | undefined;
  /** The one date this batch stamps on its rows. */
  let batchAddedAt: number | null = null;

  const write = (refs: readonly LibraryDocumentRef[]) => (deps.addDocumentsToProject
    ? deps.addDocumentsToProject(projectId, refs)
    : deps.addDocumentToProject(projectId, refs[0]!));

  // Tells the caller which refs landed. It runs after the write is counted and outside the write's
  // own error handling: a caller that throws here must not make a landed photo look unwritten, which
  // would write it again or reclaim the pixels its row points at.
  const written = (entries: readonly PendingRef[]) => {
    if (!opts.onWritten) return;
    const landed = entries.map((entry) => ({
      ref: entry.ref,
      fileName: entry.name,
      ...(entry.receipt ? { receipt: entry.receipt } : {}),
    }));
    notifyCaller(() => opts.onWritten?.(landed));
  };

  // A photo whose ref never lands must not keep the pixels it saved.
  const notAdded = async (entries: readonly PendingRef[], reason: string): Promise<void> => {
    for (const entry of entries) skipped.push({ name: entry.name, reason });
    await discardIngestedSnapshots(entries.flatMap((entry) => (entry.receipt ? [entry.receipt] : [])));
  };

  // Writes what has been read so far. A failed group is retried one photo at a
  // time so a single bad ref, or a project with room for only part of the
  // group, still adds everything that fits. Only a write that resolves counts.
  const flush = async (): Promise<void> => {
    const group = pending.splice(0);
    if (group.length === 0) return;
    if (deps.addDocumentsToProject && group.length > 1) {
      let landed = false;
      try {
        await write(group.map((entry) => entry.ref));
        landed = true;
      } catch {
        // Fall through to single writes, which find exactly where it stops.
      }
      if (landed) {
        added += group.length;
        written(group);
        return;
      }
    }
    for (let index = 0; index < group.length; index += 1) {
      const entry = group[index]!;
      let failure: { error: unknown } | undefined;
      try {
        await write([entry.ref]);
      } catch (error) {
        failure = { error };
      }
      if (!failure) {
        added += 1;
        written([entry]);
        continue;
      }
      const full = await storageFullSentence(failure.error, deps, new TextEncoder().encode(JSON.stringify(entry.ref)).byteLength);
      if (full) {
        storageFull ??= full;
        await notAdded(group.slice(index), storageFull);
        return;
      }
      await notAdded([entry], classifyError(failure.error));
    }
  };

  // Photos are read by a small pool of lanes, each with its own single-lane decode session, but are
  // consumed strictly in input order so rows, progress and write batches match the serial path.
  const makeSession = deps.createDecodeSession ?? createImageDecodeSession;
  // Granted folder files are read one at a time, each released before the next is read.
  const lanes = sources.some((source) => source.folder !== undefined) ? 1 : deps.readConcurrency ?? ingestReadConcurrency();
  const poolSize = Math.max(1, Math.min(Math.floor(lanes), total));
  const sessions = Array.from({ length: total === 0 ? 0 : poolSize }, () => makeSession());
  const pool = createOrderedReadPool<IngestOutcome>(
    total,
    poolSize,
    (index, lane) => {
      const source = sources[index]!;
      const decode = sessions[lane]!.decode;
      return source.folder
        ? ingestAsFolder(source, source.folder, existingFolderKeys, existingIndex, readCurrentDocuments, decode, hashScope, setUpright, setLayerCount, isEdited)
        : ingestOne(source, existingIndex, readCurrentDocuments, decode, hashScope, setUpright, setLayerCount, isEdited);
    },
    () => opts.signal?.aborted === true,
  );
  let consumed = 0;
  try {
    for (const source of sources) {
      // The file boundary is the only safe exit: a decode/persist already in
      // flight finishes, so a stopped batch never leaves a half-written ref.
      if (opts.signal?.aborted) {
        stopped = true;
        break;
      }

      const settled = await pool.take(consumed);
      consumed += 1;
      if ('halted' in settled) {
        stopped = true;
        break;
      }

      let kept = false;
      if ('error' in settled) {
        const full = await storageFullSentence(settled.error, deps, source.file.size);
        if (full) {
          storageFull = full;
          skipped.push({ name: source.file.name, reason: full });
        } else {
          skipped.push({ name: source.file.name, reason: classifyError(settled.error) });
        }
      } else {
        const outcome = settled.value;
        if (typeof outcome === 'string') {
          skipped.push({ name: source.file.name, reason: outcome });
        } else if ('alreadyInProject' in outcome) {
          alreadyInProject += 1;
          if (outcome.edited) editedSources.push(source);
        } else {
          // One import is one moment: every row this batch dates carries the same date, and rows are stored in input
          // order, so "newest first" shows the latest import first and inside it the order the photos came in. A date
          // the source carries (a project archive's) is kept as it is.
          let ref = outcome.ref;
          if (source.addedAt === undefined) {
            batchAddedAt ??= ref.addedAt;
            ref = { ...ref, addedAt: batchAddedAt };
          }
          pending.push({ name: source.file.name, ref, ...(outcome.receipt ? { receipt: outcome.receipt } : {}) });
          kept = true;
        }
      }

      if (!storageFull && pending.length >= INGEST_WRITE_BATCH) await flush();
      pool.release(consumed);
      const done = consumed;
      notifyCaller(() => opts.onProgress?.(done, total, kept));
      if (storageFull) break;
    }
  } finally {
    try {
      // Lanes stop claiming files; reads in flight finish, and any snapshot read ahead of the
      // consumer that will never get a ref is reclaimed now.
      const unread = await pool.stop();
      await discardIngestedSnapshots(unread.flatMap((outcome) => (
        typeof outcome !== 'string' && 'receipt' in outcome && outcome.receipt ? [outcome.receipt] : []
      )));
    } finally {
      for (const session of sessions) session.dispose();
    }
  }

  // Photos already read are written whether the batch finished, was stopped, or
  // ran out of room while reading the next file: their snapshots are saved.
  await flush();
  if (editedSources.length > 0) notifyCaller(() => { tellEditedPhotosFound({ projectId, sources: editedSources }); });

  return {
    added,
    ...(alreadyInProject > 0 ? { alreadyInProject } : {}),
    skipped,
    total,
    stopped: storageFull ? true : stopped,
    ...(storageFull ? { storageFull } : {}),
  };
}

/** Runs a caller's callback. Its failure is recorded and never changes what the batch stores. */
function notifyCaller(callback: () => void): void {
  try {
    callback();
  } catch (error) {
    recordDiagnostic({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
  }
}

function unsupportedFileTypeReason(name: string): string {
  return skippedFolderImageReason(name) ?? INGEST_SKIP_REASONS.unsupportedFileType;
}

type EditedPhotoCheck = (source: IngestSource, kind: IngestKind, hash: string | undefined, decode: ImageWorkerDecoder,
  link?: LibraryDocumentFolderSource) => Promise<boolean>;

function isEditedFolderPhoto(doc: LibraryDocumentRef, link: LibraryDocumentFolderSource): boolean {
  // Once its edit is taken back a photo is its file again, and keeps the edit as a version.
  const file = doc.source.kind === 'folder' ? doc.source : doc.originalFolder;
  return doc.replacedSource === undefined && file?.grantId === link.grantId && file.path === link.path;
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
  hashScope: ProjectSnapshotHashScope,
  setUpright: (fix: SidewaysRecordFix) => Promise<void>,
  setLayerCount: (fix: HandleLayerCountFix) => Promise<void>,
  isEdited: EditedPhotoCheck,
  folderLink?: LibraryDocumentFolderSource,
): Promise<IngestOutcome> {
  const kind = classifyFileName(source.file.name);

  if (!kind) {
    return unsupportedFileTypeReason(source.file.name);
  }
  if (source.file.size === 0) return INGEST_SKIP_REASONS.emptyFile;
  // A RAW the decoder does not read: its first image is a thumbnail, never to be added as the photo.
  if (kind === 'raster' && await isUnreadableRawTiff(source.file)) return INGEST_SKIP_REASONS.rawConvert;

  assertIngestFileSizeWithinLimit(source.file, kind);

  const sourceByteHash = await computeSourceByteHash(source.file);
  let predecodedMeta: HandleMeta | undefined;
  if (existingIndex && sourceByteHash) {
    const candidates = existingIndex.get(normalizeExactFileName(source.file.name));
    if (candidates && candidates.length > 0) {
      const verdict = await proveDuplicateStoredCopy(source, kind, sourceByteHash, candidates, readCurrentDocuments, decodeWorker);
      if (verdict.duplicate) {
        if (verdict.sidewaysRecord) await setUpright(verdict.sidewaysRecord);
        if (verdict.layerCountFix) await setLayerCount(verdict.layerCountFix);
        return { alreadyInProject: true };
      }
      predecodedMeta = verdict.decodedMeta;
    }
  }

  if (await isEdited(source, kind, sourceByteHash, decodeWorker, folderLink)) return { alreadyInProject: true, edited: true };

  if (folderLink) return ingestAsLink(source, folderLink, kind, decodeWorker, sourceByteHash, predecodedMeta);
  return source.handle
    ? ingestAsHandle(source, source.handle, kind, decodeWorker, sourceByteHash, predecodedMeta)
    : ingestAsSnapshot(source, kind, hashScope, sourceByteHash, decodeWorker);
}

/** The desktop bridge transfer cap (DESKTOP_MAX_TRANSFER_BYTES); pinned equal in bulkIngest.folder.test.ts. */
export const FOLDER_IMPORT_MAX_TRANSFER_BYTES = 512 * 1024 * 1024;

/**
 * Folder-grant path, the twin of {@link ingestAsHandle}: no tile-store writes. A photo of the same
 * grant and path already linked in the project is not imported again, and is not read. Otherwise its
 * bytes are read now through the shell, measured like a linked file, and stored as a
 * `{ kind: 'folder', grantId, path }` ref; the bytes are dropped when this returns.
 */
async function ingestAsFolder(
  source: IngestSource,
  folder: { readonly grantId: string; readonly path: string; readonly size?: number },
  existingFolderKeys: ReadonlySet<string> | null,
  existingIndex: ExistingPhotoCandidateIndex | null,
  readCurrentDocuments: () => Promise<readonly LibraryDocumentRef[] | null>,
  decodeWorker: ImageWorkerDecoder,
  hashScope: ProjectSnapshotHashScope,
  setUpright: (fix: SidewaysRecordFix) => Promise<void>,
  setLayerCount: (fix: HandleLayerCountFix) => Promise<void>,
  isEdited: EditedPhotoCheck,
): Promise<IngestOutcome> {
  const link = { kind: 'folder' as const, grantId: folder.grantId, path: folder.path };
  const key = folderFileKey(link);
  if (existingFolderKeys?.has(key)) {
    // Still linked now, not only when the import started.
    const current = await readCurrentDocuments();
    if (buildExistingFolderFileKeys(current)?.has(key)) return { alreadyInProject: true };
  }
  if (!classifyFileName(source.file.name)) return unsupportedFileTypeReason(source.file.name);
  if (folder.size !== undefined && folder.size > FOLDER_IMPORT_MAX_TRANSFER_BYTES) {
    return INGEST_SKIP_REASONS.exceedsImportLimit;
  }
  const read = await readLinkedFile(link, { mustBe: 'whatever-is-there', prompt: false });
  if (!read.ok) {
    if (read.reason === 'missing') return 'no longer in the folder';
    if (read.reason === 'denied' || read.reason === 'no-access') return INGEST_SKIP_REASONS.permissionDenied;
    return INGEST_SKIP_REASONS.damagedOrUnreadable;
  }
  // The listing carries the file's own date; the file just read is dated now.
  return ingestOne({ ...source, file: read.file, modified: source.file.lastModified }, existingIndex, readCurrentDocuments, decodeWorker, hashScope, setUpright, setLayerCount, isEdited, link);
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
  return ingestAsLink(source, { kind: 'handle', handle }, kind, decodeWorker, sourceByteHash, predecodedMeta);
}

/** What a photo is, or why it is skipped: read from its own bytes where the error does not say it. */
async function readOrReason<T extends object>(file: File, kind: IngestKind, read: () => Promise<T>): Promise<T | string> {
  try {
    return await read();
  } catch (error) {
    if (kind !== 'raster' || classifyError(error) !== INGEST_SKIP_REASONS.damagedOrUnreadable) throw error;
    const { diagnoseImageFailure } = await import('@/lib/image/openDiagnosis').catch(() => { throw error; });
    const { reason } = await diagnoseImageFailure(file, error);
    if (reason === 'not-image') return INGEST_SKIP_REASONS.notAnImage;
    if (reason === 'too-large') return INGEST_SKIP_REASONS.exceedsUnpackedLimit;
    if (reason === 'unsupported') return INGEST_SKIP_REASONS.unsupportedTiff;
    throw error;
  }
}

/** The ref of a linked photo, by file handle or by folder grant: metadata and a thumbnail, no pixels. */
async function ingestAsLink(
  source: IngestSource,
  link: LibraryDocumentHandleSource | LibraryDocumentFolderSource,
  kind: IngestKind,
  decodeWorker: ImageWorkerDecoder,
  sourceByteHash?: string,
  predecodedMeta?: HandleMeta,
): Promise<IngestOutcome> {
  const { file } = source;
  const meta = predecodedMeta ?? await readOrReason(file, kind, () => readHandleMeta(file, kind, decodeWorker, sourceByteHash));
  if (typeof meta === 'string') return meta;
  const capture = await readCaptureForKind(file, kind);
  const ref: LibraryDocumentRef = {
    ...source.record,
    id: source.refId ?? createId('library-doc-ref'),
    title: source.title ?? meta.title,
    width: meta.width,
    height: meta.height,
    layerCount: meta.layerCount,
    thumbnail: source.thumbnail ?? pixelsToLibraryThumbnail(meta.thumbnailSource),
    source: link,
    addedAt: source.addedAt ?? Date.now(),
    ...(source.rating !== undefined ? { rating: source.rating } : {}),
    ...(source.flag !== undefined ? { flag: source.flag } : {}),
    ...(source.product !== undefined ? { product: source.product } : {}),
    ...(source.productFamily !== undefined ? { productFamily: source.productFamily } : {}),
    ...(capture ? { capture } : {}),
    ...(sourceByteHash !== undefined ? { sourceByteHash, linkedFile: { hash: sourceByteHash, size: file.size, modified: source.modified ?? file.lastModified } } : {}),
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
  hashScope: ProjectSnapshotHashScope,
  sourceByteHash?: string,
  decodeWorker?: ImageWorkerDecoder,
): Promise<IngestOutcome> {
  const { file } = source;
  const snap = await readOrReason(file, kind, () => readSnapshot(file, kind, decodeWorker, sourceByteHash));
  if (typeof snap === 'string') return snap;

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
    ...(snap.readLayerDeepPixels ? { readLayerDeepPixels: snap.readLayerDeepPixels } : {}),
    readMaskPixels: snap.readMaskPixels,
  }, createId('library-doc'), hashScope);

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
    ...source.record,
    id: source.refId ?? createId('library-doc-ref'),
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
    ...(source.product !== undefined ? { product: source.product } : {}),
    ...(source.productFamily !== undefined ? { productFamily: source.productFamily } : {}),
    ...(capture ? { capture } : {}),
    ...(sourceByteHash !== undefined ? { sourceByteHash } : {}),
    ...(importedSnapshot !== undefined ? { importedSnapshot } : {}),
  };

  return { ref, receipt: saved };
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

/**
 * Captures a linked project file into a fresh snapshot when upgrading or archiving its head. A caller
 * saving many files passes one `hashScope` for all of them.
 */
export async function saveIngestFileSnapshot(file: File, hashScope?: ProjectSnapshotHashScope): Promise<SavedIngestFileSnapshot> {
  const kind = classifyFileName(file.name);
  if (!kind) throw new Error('unsupported file type');
  assertIngestFileSizeWithinLimit(file, kind);
  const sourceByteHash = await computeSourceByteHash(file);
  const snap = await readSnapshot(file, kind, undefined, sourceByteHash);
  if (!snap.composite) throw new Error('no composite preview');
  const thumbnail = pixelsToLibraryThumbnail(snap.composite);
  const receipt = await saveProjectDocumentSnapshotAtIdV1({
    document: snap.document,
    composite: snap.composite,
    readLayerPixels: snap.readLayerPixels,
    ...(snap.readLayerDeepPixels ? { readLayerDeepPixels: snap.readLayerDeepPixels } : {}),
    readMaskPixels: snap.readMaskPixels,
  }, createId('library-doc'), hashScope);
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
  // A single image the browser shows itself (GIF, BMP, AVIF, WebP, or a JPEG/PNG without a MIME type).
  if (pixels === undefined && classifyFileName(file.name) === 'raster') return file;
  if (!pixels) return null;
  const blob = await encodePixelsToBlob(pixels, { format: 'png' });
  return new File([blob], 'preview.png', { type: 'image/png' });
}

/**
 * Reads a linked layered file's full-size stored composite. Undefined means the format is not layered
 * and the browser decodes it. A TIFF, HEIC or camera RAW, which the browser cannot decode, is answered here with its
 * full-size decoded pixels so export and grid previews of a linked one work.
 */
export async function readLinkedLayeredFileComposite(file: File): Promise<PixelBuffer | null | undefined> {
  const kind = classifyFileName(file.name);
  if (kind === 'raster') {
    // Before the TIFF check: a camera RAW is a TIFF too, and its first image is only a preview.
    if (await sniffForeignImageFile(file)) {
      // Converted to sRGB from the file's colour profile, as the editor open path does.
      const { decodeForeignImageToSrgbPixels } = await import('@/lib/image/foreignImageDecode');
      return decodeForeignImageToSrgbPixels(file, decodeForeignImageOffThread);
    }
    if (isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) {
      const { decodeTiff } = await import('@/lib/image/tiffDecoder');
      const { width, height, data } = decodeTiff(new Uint8Array(await file.arrayBuffer()));
      return { width, height, data };
    }
    return undefined;
  }
  if (!kind) return undefined;
  return (await readHandleMeta(file, kind)).thumbnailSource;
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

