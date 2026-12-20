/**
 * Proof that a dropped file is already in the destination project, so bulk ingest can skip it instead
 * of storing a second copy. A file is skipped only when a stored photo is proven, now, to be the same
 * unedited bytes; every doubt resolves toward importing (see {@link ./bulkIngest}).
 */

import { sha256Blob, sha256Bytes } from '@/lib/automation/core/digest';
import type { PixelBuffer } from '@/lib/export/encode';
import type { ImageWorkerDecoder } from '@/lib/image/decodeWorkerClient';
import { parseImageMetadataDimensionsFromPrefix, type ProbedImageDimensions } from '@/lib/image/fastHeaderProbe';
import { JPEG_XMP_ORIENTATION_HEAD_BYTES, jpegXmpOnlyOrientation } from '@/lib/image/jpegXmpOrientation';
import { createId, type Layer } from '@/model/Layer';

import { baseName, readHandleMeta, readSnapshot, type HandleMeta, type IngestKind, type SnapshotDecode } from './bulkIngestRead';
import {
  mutateProject,
  mutateProjectTileReferences,
  readCurrentProjectDocuments,
  type ProjectMutationResult,
} from './libraryDb';
import {
  discardFreshProjectDocumentSnapshotV1,
  freshProjectSnapshotProvisioning,
  loadProjectDocumentSnapshot,
  saveProjectDocumentSnapshotAtIdV1,
  type LoadedProjectDocumentSnapshot,
} from './projectDocuments';
import { isValidImportedSnapshotProvenance } from './projectPhotoHead';
import { isProjectPhotoOpenInThisTab, withProjectPhotoWrite } from './projectPhotoOpenLock';
import { isBoundedLocalLibraryThumbnail } from './thumbnailSizing';
import type { LibraryDocumentRef } from './types';

/** Maximum stored candidates (handles and untouched snapshots combined) read per dropped file before importing. */
export const MAX_DUPLICATE_CANDIDATE_READS = 8;

/** A lowercase hex SHA-256, the only shape a stored source or composite hash may take. */
export const SOURCE_BYTE_HASH_PATTERN = /^[0-9a-f]{64}$/u;

export type ExistingPhotoCandidate =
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

export type ExistingPhotoCandidateIndex = ReadonlyMap<string, readonly ExistingPhotoCandidate[]>;

function normalizeStoredTitle(title: string): string {
  return title.normalize('NFKC').trim().toLowerCase();
}

export function normalizeExactFileName(name: string): string {
  return normalizeStoredTitle(baseName(name));
}

function compareCandidateRecency(left: ExistingPhotoCandidate, right: ExistingPhotoCandidate): number {
  return (right.addedAt - left.addedAt) || (right.order - left.order);
}

/** One file of a desktop folder grant, keyed the way {@link folderFileKey} keys it. */
export interface FolderFileIdentity { readonly grantId: string; readonly path: string }

/** The duplicate identity of a granted folder file: the same grant and the same relative path. */
export function folderFileKey(file: FolderFileIdentity): string {
  return `${file.grantId}\n${file.path}`;
}

/**
 * Granted folder files the project already links, unedited: a photo of the same grant and path is
 * the same file, so it is not imported again. An edited, replaced or kept photo is not a link any
 * more and does not count. null when there is none.
 */
export function buildExistingFolderFileKeys(documents: readonly LibraryDocumentRef[] | null | undefined): ReadonlySet<string> | null {
  if (!documents) return null;
  let keys: Set<string> | null = null;
  for (const doc of documents) {
    if (doc.source.kind !== 'folder' || doc.replacedSource !== undefined) continue;
    if (doc.versions !== undefined && doc.versions.length > 0) continue;
    (keys ??= new Set()).add(folderFileKey(doc.source));
  }
  return keys;
}

export function buildExistingPhotoCandidateIndex(
  documents: readonly LibraryDocumentRef[] | undefined,
): ExistingPhotoCandidateIndex | null {
  if (!documents || documents.length === 0) return null;
  const index = new Map<string, ExistingPhotoCandidate[]>();
  const recordKey = (key: string, candidate: ExistingPhotoCandidate) => {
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
  const record = (name: string, candidate: ExistingPhotoCandidate) => {
    recordKey(normalizeExactFileName(name), candidate);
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
      && doc.originalFolder === undefined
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
      const keys = new Set<string>([normalizeStoredTitle(doc.title)]);
      if (doc.importedSnapshot.sourceFilename) {
        keys.add(normalizeExactFileName(doc.importedSnapshot.sourceFilename));
      }
      for (const key of keys) recordKey(key, candidate);
    }
  }
  for (const list of index.values()) {
    list.sort(compareCandidateRecency);
  }
  return index.size > 0 ? index : null;
}

export async function computeSourceByteHash(file: File): Promise<string | undefined> {
  try {
    return await sha256Blob(file);
  } catch {
    return undefined;
  }
}

export async function computeCompositeHash(composite: PixelBuffer): Promise<string | undefined> {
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

export function isUntouchedImportSnapshot(snap: SnapshotDecode): boolean {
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
    && currentDoc.originalFolder === undefined
    && (
      normalizeStoredTitle(currentDoc.title) === normalizedIncomingName
      || (
        currentDoc.importedSnapshot.sourceFilename !== undefined
        && normalizeExactFileName(currentDoc.importedSnapshot.sourceFilename) === normalizedIncomingName
      )
    )
  );
}

/** A handle record main wrote sideways for an XMP-only-oriented JPEG, and what its own file reads as now. */
export interface SidewaysRecordFix {
  readonly docId: string;
  readonly sourceByteHash: string;
  readonly storedWidth: number;
  readonly storedHeight: number;
  readonly meta: HandleMeta;
  /** Handle records: the row's revisionAtAdd when it was proven (null when it had none); a row whose value changed is not rewritten. */
  readonly revisionAtAdd?: number | null;
  /** The dropped file (handle records): the correction re-reads its hash, SOF frame and XMP quarter turn. */
  readonly file?: File;
  /** Set when the record is a stored snapshot: its proven untouched import head and the file to decode upright. */
  readonly snapshot?: SidewaysSnapshotHead;
  /** The snapshot candidate that proved the record, so a correction can hand later copies the upright row. */
  readonly proven?: Extract<ExistingPhotoCandidate, { kind: 'snapshot' }>;
}

/** The untouched import snapshot a sideways snapshot record holds, as proven against the file. */
export interface SidewaysSnapshotHead {
  readonly tileDocumentId: string;
  readonly revision: number;
  readonly byteLength: number;
  readonly compositeHash: string;
  readonly file: File;
  readonly kind: IngestKind;
  readonly decodeWorker?: ImageWorkerDecoder;
}

/**
 * The JPEG's own frame size (its SOF, before any orientation) when its only orientation is an XMP
 * tiff:Orientation of 5–8 (a quarter turn); null otherwise. A record stored sideways holds exactly
 * this size, so which copy is sideways is read from the file, never from what a decoder returns.
 */
async function xmpQuarterTurnFrame(file: File): Promise<ProbedImageDimensions | null> {
  const head = new Uint8Array(await file.slice(0, JPEG_XMP_ORIENTATION_HEAD_BYTES).arrayBuffer());
  const orientation = jpegXmpOnlyOrientation(head);
  if (orientation === null || orientation < 5) return null;
  return parseImageMetadataDimensionsFromPrefix(head, file.size);
}

/** True when `stored` is the file's sideways frame and `decoded` is that frame turned a quarter. */
async function isStoredSidewaysFrame(
  file: File,
  stored: { readonly width: number; readonly height: number },
  decoded: { readonly width: number; readonly height: number },
): Promise<boolean> {
  // A square frame turned a quarter is the same size, so a square record is never the sideways one.
  if (stored.width === stored.height) return false;
  if (decoded.width !== stored.height || decoded.height !== stored.width) return false;
  const frame = await xmpQuarterTurnFrame(file);
  return frame !== null && frame.width === stored.width && frame.height === stored.height;
}

/**
 * Snapshot candidates a correction in this tab set upright, keyed by the candidate that proved the sideways
 * row. A later copy of the file in the same batch, or a later drop that still lists the old row,
 * tries the upright candidate first; it is proven against storage like any other, so a stale entry
 * only costs one failed read.
 */
const MAX_RECONCILED_CANDIDATES = 256;
const reconciledCandidates = new Map<string, Extract<ExistingPhotoCandidate, { kind: 'snapshot' }>>();

function candidateKey(candidate: Extract<ExistingPhotoCandidate, { kind: 'snapshot' }>): string {
  return JSON.stringify([candidate.docId, candidate.tileDocumentId, candidate.revision, candidate.compositeHash, candidate.width, candidate.height]);
}

function rememberReconciledCandidate(
  proven: Extract<ExistingPhotoCandidate, { kind: 'snapshot' }>,
  upright: Extract<ExistingPhotoCandidate, { kind: 'snapshot' }>,
): void {
  reconciledCandidates.delete(candidateKey(proven));
  reconciledCandidates.set(candidateKey(proven), upright);
  while (reconciledCandidates.size > MAX_RECONCILED_CANDIDATES) {
    const oldest = reconciledCandidates.keys().next();
    if (oldest.done) break;
    reconciledCandidates.delete(oldest.value);
  }
}

export type PhotoRecordReconciledListener = (projectId: string, documentId: string) => void | Promise<void>;
const reconciledListeners = new Set<PhotoRecordReconciledListener>();

/**
 * Calls `listener` after a sideways record's upright correction commits, so an in-memory library view
 * can reload that photo's row. Returns the unsubscribe. A listener that throws or rejects is ignored.
 */
export function onPhotoRecordReconciled(listener: PhotoRecordReconciledListener): () => void {
  reconciledListeners.add(listener);
  return () => { reconciledListeners.delete(listener); };
}

function notifyPhotoRecordReconciled(projectId: string, documentId: string): void {
  for (const listener of [...reconciledListeners]) {
    try {
      Promise.resolve(listener(projectId, documentId)).catch(() => undefined);
    } catch {
      // A view's refresh never changes the correction's outcome.
    }
  }
}

/** Sets a sideways record (handle or untouched import snapshot) upright; see each path for when it refuses. */
export async function reconcileSidewaysRecord(
  projectId: string,
  fix: SidewaysRecordFix,
  thumbnail: string | null,
): Promise<void> {
  // Only a bounded local image is written: an empty canvas ('data:,'), a stored-thumbnail reference or
  // any other string would leave an upright row with no thumbnail, or with the sideways one.
  if (!isBoundedLocalLibraryThumbnail(thumbnail)) return;
  if (fix.snapshot) {
    await reconcileSidewaysSnapshot(projectId, fix, fix.snapshot, thumbnail);
    return;
  }
  await reconcileSidewaysHandle(projectId, fix, thumbnail);
}

/**
 * Sets a sideways handle record upright: size and thumbnail in ONE row write, only while the stored
 * row still holds the same file at the sideways size, so a stop leaves the row wholly sideways and the
 * next add of the file proves it again and finishes.
 *
 * Refused (the row stays sideways for a later add) when: no thumbnail could be made, so the record
 * never turns upright with a sideways thumbnail; the photo is open in an editor in this or another tab
 * (the row write runs under the photo write gate every head writer takes); the project is in Recently
 * deleted; the row gained versions, a replaced source, an original handle or a new revisionAtAdd since
 * the proof; or the dropped file is not the stored bytes with the stored size as its own sideways frame.
 */
async function reconcileSidewaysHandle(
  projectId: string,
  fix: SidewaysRecordFix,
  thumbnail: string | null,
): Promise<void> {
  if (!thumbnail || !fix.file) return;
  if (isProjectPhotoOpenInThisTab(projectId, fix.docId)) return;
  const stored = { width: fix.storedWidth, height: fix.storedHeight };
  if (!await isStoredSidewaysFrame(fix.file, stored, fix.meta)) return;
  if (await computeSourceByteHash(fix.file) !== fix.sourceByteHash) return;
  const stillSideways = (doc: LibraryDocumentRef): boolean => (
    doc.id === fix.docId
    && doc.source.kind === 'handle'
    && doc.sourceByteHash === fix.sourceByteHash
    && doc.width === fix.storedWidth
    && doc.height === fix.storedHeight
    // The unedited-row lineage the proof required (buildExistingPhotoCandidateIndex, isProvingCandidateStillCurrent).
    && (doc.revisionAtAdd ?? null) === (fix.revisionAtAdd ?? null)
    && (doc.versions === undefined || doc.versions.length === 0)
    && doc.replacedSource === undefined
    && doc.originalHandle === undefined
    && doc.originalFolder === undefined
  );
  const now = Date.now();
  const gated = await withProjectPhotoWrite(projectId, fix.docId, () => mutateProject(projectId, (project) => {
    if (project.deletedAt !== undefined) return null;
    if (isProjectPhotoOpenInThisTab(projectId, fix.docId)) return null;
    const matches = project.documents.filter((doc) => doc.id === fix.docId);
    if (matches.length !== 1 || !stillSideways(matches[0]!)) return null;
    return {
      ...project,
      // Like every project write, so sync and expected-updatedAt fences read before it see the change.
      updatedAt: Math.max(now, project.updatedAt + 1),
      documents: project.documents.map((doc) => (doc.id === fix.docId
        ? { ...doc, width: fix.meta.width, height: fix.meta.height, thumbnail }
        : doc)),
    };
  }));
  if (typeof gated !== 'string' && gated.status === 'changed') notifyPhotoRecordReconciled(projectId, fix.docId);
}

/** True while the stored row is still exactly the sideways untouched import snapshot that was proven. */
function holdsSidewaysSnapshot(doc: LibraryDocumentRef, fix: SidewaysRecordFix, head: SidewaysSnapshotHead): boolean {
  return (
    doc.id === fix.docId
    && doc.source.kind === 'snapshot'
    && doc.source.tileDocumentId === head.tileDocumentId
    && isValidImportedSnapshotProvenance(doc.importedSnapshot)
    && doc.importedSnapshot.tileDocumentId === head.tileDocumentId
    && doc.importedSnapshot.revision === head.revision
    && doc.importedSnapshot.sourceByteHash === fix.sourceByteHash
    && doc.importedSnapshot.byteLength === head.byteLength
    && doc.importedSnapshot.compositeHash === head.compositeHash
    && doc.revisionAtAdd === head.revision
    && doc.width === fix.storedWidth
    && doc.height === fix.storedHeight
    && doc.layerCount === 1
    && (doc.versions === undefined || doc.versions.length === 0)
    && doc.replacedSource === undefined
    && doc.originalHandle === undefined
    && doc.originalFolder === undefined
  );
}

/**
 * Sets a sideways snapshot record upright. The file is decoded upright and saved as a fresh snapshot
 * through the same save the import uses, so the stored format is unchanged; then one row write moves
 * the photo's head, size, thumbnail and import provenance to it, only while the row still holds the
 * same untouched sideways import. The old head is journaled like any replaced head. A stop before the
 * row write leaves the row sideways, so the next add of the file proves it again and finishes; the
 * unreferenced fresh snapshot stays under its provisioning reservation for tile maintenance.
 *
 * Refused (the row stays sideways for a later add) when: no thumbnail could be made, so the record
 * never turns upright with a sideways thumbnail; the photo is open in an editor in this or another
 * tab (the row write runs under the photo write gate every head writer takes); the project is in
 * Recently deleted; or the stored size is not the file's own sideways frame.
 */
async function reconcileSidewaysSnapshot(
  projectId: string,
  fix: SidewaysRecordFix,
  head: SidewaysSnapshotHead,
  thumbnail: string | null,
): Promise<void> {
  if (!thumbnail) return;
  if (isProjectPhotoOpenInThisTab(projectId, fix.docId)) return;
  const current = await readCurrentProjectDocuments(projectId);
  const matches = current?.filter((doc) => doc.id === fix.docId) ?? [];
  if (matches.length !== 1 || !holdsSidewaysSnapshot(matches[0]!, fix, head)) return;

  const snap = await readSnapshot(head.file, head.kind, head.decodeWorker, fix.sourceByteHash);
  const composite = snap.composite;
  if (!composite || !isUntouchedImportSnapshot(snap)) return;
  const { width, height, revision } = snap.document;
  const stored = { width: fix.storedWidth, height: fix.storedHeight };
  if (!await isStoredSidewaysFrame(head.file, stored, { width, height })) return;
  if (!Number.isSafeInteger(revision) || revision < 0) return;
  const compositeHash = await computeCompositeHash(composite);
  if (compositeHash === undefined || !SOURCE_BYTE_HASH_PATTERN.test(compositeHash)) return;

  const saved = await saveProjectDocumentSnapshotAtIdV1({
    document: snap.document,
    composite,
    readLayerPixels: snap.readLayerPixels,
    readMaskPixels: snap.readMaskPixels,
  }, createId('library-doc'));
  const provisioning = freshProjectSnapshotProvisioning(saved);
  let result = null as ProjectMutationResult | null;
  try {
    const now = Date.now();
    const gated = await withProjectPhotoWrite(projectId, fix.docId, () => mutateProjectTileReferences(projectId, (project) => {
      if (project.deletedAt !== undefined) return null;
      if (isProjectPhotoOpenInThisTab(projectId, fix.docId)) return null;
      const rows = project.documents.filter((doc) => doc.id === fix.docId);
      if (rows.length !== 1 || !holdsSidewaysSnapshot(rows[0]!, fix, head)) return null;
      return {
        ...project,
        // Like every project write, so sync and expected-updatedAt fences read before it see the change.
        updatedAt: Math.max(now, project.updatedAt + 1),
        documents: project.documents.map((doc) => {
          if (doc.id !== fix.docId || !isValidImportedSnapshotProvenance(doc.importedSnapshot)) return doc;
          return {
            ...doc,
            width,
            height,
            thumbnail,
            source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: saved.fidelity },
            revisionAtAdd: revision,
            storageBytes: saved.estimatedBytes,
            importedSnapshot: { ...doc.importedSnapshot, tileDocumentId: saved.tileDocumentId, revision, compositeHash },
          };
        }),
      };
    }, 'project-replace', now, undefined, undefined, undefined, provisioning ? [provisioning] : undefined));
    if (typeof gated !== 'string') result = gated;
  } finally {
    // A refused or failed row write must not keep the snapshot; a referenced one is never discarded.
    if (result?.status !== 'changed') await discardFreshProjectDocumentSnapshotV1(saved).catch(() => undefined);
  }
  if (result?.status === 'changed') notifyPhotoRecordReconciled(projectId, fix.docId);
  if (result?.status === 'changed' && fix.proven) {
    rememberReconciledCandidate(fix.proven, {
      ...fix.proven,
      width,
      height,
      tileDocumentId: saved.tileDocumentId,
      revision,
      compositeHash,
    });
  }
}

/**
 * The file read once: its SHA-256 and a Blob of those same bytes, so a caller that hashes and then
 * parses cannot see two versions of a file that changes between reads. Null when the read fails or
 * WebCrypto is unavailable (an undefined hash is never a match). The read buffer is not kept: only
 * the Blob holds the bytes once this returns.
 */
async function readHashedOnce(file: Blob): Promise<{ readonly hash: string; readonly bytes: Blob } | null> {
  try {
    const buffer = await file.arrayBuffer();
    const hash = await sha256Bytes(new Uint8Array(buffer));
    if (!SOURCE_BYTE_HASH_PATTERN.test(hash)) return null;
    return { hash, bytes: new Blob([buffer]) };
  } catch {
    return null;
  }
}

/**
 * A linked (handle) row main wrote with one layer for a TIFF whose Photoshop layers the editor now opens
 * as layers. Carries the row as proven; the count itself is read again from `file` when written.
 */
export interface HandleLayerCountFix {
  readonly docId: string;
  readonly sourceByteHash: string;
  readonly width: number;
  readonly height: number;
  /** The row's revisionAtAdd when it was proven (null when it had none); a row whose value changed is not rewritten. */
  readonly revisionAtAdd: number | null;
  /** The dropped file: read once, and those bytes are hashed again and their layers counted through the shared layered-TIFF gate. */
  readonly file: File;
}

/**
 * Records the real layer count on an unedited linked layered-TIFF row that still says 1, in ONE row
 * write (layerCount and updatedAt), so a stop leaves the old row whole and the next add finishes it.
 * The count comes only from readTiffPhotoshopLayersFromFile, the gate every layered surface shares, so
 * a file it doubts (lossy, composite mismatch, broken ancestor chain, too large) leaves the row alone.
 *
 * Refused (the row keeps its count) when: the dropped file is not the stored bytes; the gate reads it
 * flat or at another size; the photo is open in an editor in this or another tab; the project is in
 * Recently deleted; or the row no longer holds the proven file unedited with one layer.
 */
export async function reconcileHandleLayerCount(projectId: string, fix: HandleLayerCountFix): Promise<void> {
  if (isProjectPhotoOpenInThisTab(projectId, fix.docId)) return;
  // An unhashed fix or row never matches: undefined === undefined is not proof of the same bytes.
  if (typeof fix.sourceByteHash !== 'string' || !SOURCE_BYTE_HASH_PATTERN.test(fix.sourceByteHash)) return;
  const { MAX_LAYERED_TIFF_FILE_BYTES, readTiffPhotoshopLayersFromFile } = await import('@/lib/image/tiffLayers');
  // The file is read ONCE; the hash and the count both come from these bytes, so a file whose bytes
  // change between reads cannot pass the hash with one version and give its layers from another.
  // Above the gate's own cap the gate would refuse anyway, so the file is never loaded whole.
  if (fix.file.size > MAX_LAYERED_TIFF_FILE_BYTES) return;
  const read = await readHashedOnce(fix.file);
  if (read === null || read.hash !== fix.sourceByteHash) return;
  const layered = await readTiffPhotoshopLayersFromFile(read.bytes, baseName(fix.file.name));
  if (!layered) return;
  const layerCount = layered.parsed.document.layers.length;
  if (!Number.isSafeInteger(layerCount) || layerCount <= 1) return;
  if (layered.composite.width !== fix.width || layered.composite.height !== fix.height) return;
  const stillOneLayer = (doc: LibraryDocumentRef): boolean => (
    doc.id === fix.docId
    && doc.source.kind === 'handle'
    && typeof doc.sourceByteHash === 'string'
    && SOURCE_BYTE_HASH_PATTERN.test(doc.sourceByteHash)
    && doc.sourceByteHash === fix.sourceByteHash
    && doc.width === fix.width
    && doc.height === fix.height
    && doc.layerCount === 1
    // The unedited-row lineage the proof required (buildExistingPhotoCandidateIndex, isProvingCandidateStillCurrent).
    && (doc.revisionAtAdd ?? null) === fix.revisionAtAdd
    && (doc.versions === undefined || doc.versions.length === 0)
    && doc.replacedSource === undefined
    && doc.originalHandle === undefined
    && doc.originalFolder === undefined
  );
  const now = Date.now();
  const gated = await withProjectPhotoWrite(projectId, fix.docId, () => mutateProject(projectId, (project) => {
    if (project.deletedAt !== undefined) return null;
    if (isProjectPhotoOpenInThisTab(projectId, fix.docId)) return null;
    const matches = project.documents.filter((doc) => doc.id === fix.docId);
    if (matches.length !== 1 || !stillOneLayer(matches[0]!)) return null;
    return {
      ...project,
      // Like every project write, so sync and expected-updatedAt fences read before it see the change.
      updatedAt: Math.max(now, project.updatedAt + 1),
      documents: project.documents.map((doc) => (doc.id === fix.docId ? { ...doc, layerCount } : doc)),
    };
  }));
  if (typeof gated !== 'string' && gated.status === 'changed') notifyPhotoRecordReconciled(projectId, fix.docId);
}

/** Identity of a candidate as proven: the row's head (snapshot) or handle record size and revision. */
function anyCandidateKey(candidate: ExistingPhotoCandidate): string {
  return candidate.kind === 'snapshot'
    ? `s${candidateKey(candidate)}`
    : `h${JSON.stringify([candidate.docId, candidate.width, candidate.height, candidate.revisionAtAdd, candidate.hintHash])}`;
}

/**
 * The candidate for the listed photo as it is now, when that differs from every candidate already
 * tried: the upright row this tab remembered for it, else the current row read again. Null when the
 * row is gone or no longer eligible to prove a duplicate.
 */
async function currentCandidateFor(
  listed: ExistingPhotoCandidate,
  readCurrentDocuments: () => Promise<readonly LibraryDocumentRef[] | null>,
  tried: ReadonlySet<string>,
): Promise<ExistingPhotoCandidate | null> {
  const remembered = listed.kind === 'snapshot' ? reconciledCandidates.get(candidateKey(listed)) : undefined;
  if (remembered && !tried.has(anyCandidateKey(remembered))) return remembered;
  const row = (await readCurrentDocuments())?.find((doc) => doc.id === listed.docId);
  if (!row) return null;
  for (const list of buildExistingPhotoCandidateIndex([row])?.values() ?? []) {
    const current = list.find((candidate) => candidate.docId === listed.docId && candidate.kind === listed.kind);
    if (current && !tried.has(anyCandidateKey(current))) return current;
  }
  return null;
}

export async function proveDuplicateStoredCopy(
  source: { readonly file: File },
  kind: IngestKind,
  incomingHash: string,
  candidates: readonly ExistingPhotoCandidate[],
  readCurrentDocuments: () => Promise<readonly LibraryDocumentRef[] | null>,
  decodeWorker: ImageWorkerDecoder,
): Promise<{
  readonly duplicate: boolean;
  readonly decodedMeta?: HandleMeta;
  /** Set when the proven record (handle or untouched snapshot) was stored sideways for an XMP-only-oriented JPEG. */
  readonly sidewaysRecord?: SidewaysRecordFix;
  /** Set when the proven handle row records one layer for a TIFF whose layers the shared gate reads. */
  readonly layerCountFix?: HandleLayerCountFix;
}> {
  let decodedMeta: HandleMeta | undefined;
  let readsAttempted = 0;
  type Verdict = Awaited<ReturnType<typeof proveDuplicateStoredCopy>>;

  // One candidate proven against storage and the current row; null when it does not prove the file.
  const proveCandidate = async (candidate: ExistingPhotoCandidate): Promise<Verdict | null> => {
    try {
      if (candidate.kind === 'handle') {
        const storedFile = await readReadableHandleFile(candidate.handle);
        if (!storedFile) return null;
        // Compare byte length first, then compute SHA-256 over the stored bytes now.
        if (storedFile.size !== source.file.size) return null;
        const storedHash = await sha256Blob(storedFile);
        if (storedHash !== incomingHash) return null;
        decodedMeta ??= await readHandleMeta(source.file, kind, decodeWorker, incomingHash);
        const sameSize = decodedMeta.width === candidate.width && decodedMeta.height === candidate.height;
        // Before XMP-only orientation was read, a handle record of such a JPEG stored the sideways size.
        // The bytes and handle are the same file, so the swapped size is accepted only for a quarter turn.
        const sideways = !sameSize && await isStoredSidewaysFrame(source.file, candidate, decodedMeta);
        if (sameSize || sideways) {
          const currentDocuments = await readCurrentDocuments();
          if (await isProvingCandidateStillCurrent(currentDocuments, candidate, source.file.name)) {
            // decodedMeta counted the file's layers through readTiffPhotoshopLayersFromFile (readHandleMeta).
            const row = currentDocuments?.find((doc) => doc.id === candidate.docId);
            if (!sideways && kind === 'raster' && decodedMeta.layerCount > 1 && row?.layerCount === 1) {
              return {
                duplicate: true,
                layerCountFix: {
                  docId: candidate.docId,
                  sourceByteHash: candidate.hintHash,
                  width: candidate.width,
                  height: candidate.height,
                  revisionAtAdd: candidate.revisionAtAdd,
                  file: source.file,
                },
              };
            }
            return sideways
              ? {
                  duplicate: true,
                  sidewaysRecord: {
                    docId: candidate.docId,
                    sourceByteHash: candidate.hintHash,
                    storedWidth: candidate.width,
                    storedHeight: candidate.height,
                    revisionAtAdd: candidate.revisionAtAdd,
                    meta: decodedMeta,
                    file: source.file,
                  },
                }
              : { duplicate: true };
          }
        }
        return null;
      }

      // Snapshot proof loads the stored snapshot now so missing, corrupt, masked,
      // adjusted, or byte-altered snapshots always fall back to importing.
      const loaded = await loadProjectDocumentSnapshot(candidate.tileDocumentId);
      if (!loaded) return null;
      if (!await isUntouchedImportedSnapshotNow(loaded, candidate)) return null;
      decodedMeta ??= await readHandleMeta(source.file, kind, decodeWorker, incomingHash);
      const sameSize = decodedMeta.width === candidate.width && decodedMeta.height === candidate.height;
      // Before XMP-only orientation was read, an import snapshot of such a JPEG stored sideways pixels.
      // The bytes are the same file and the snapshot is the untouched import, so only a quarter turn swaps,
      // and only a record holding the file's own frame size is the sideways one.
      const sideways = !sameSize && await isStoredSidewaysFrame(source.file, candidate, decodedMeta);
      if (sameSize || sideways) {
        const currentDocuments = await readCurrentDocuments();
        if (await isProvingCandidateStillCurrent(currentDocuments, candidate, source.file.name)) {
          return sideways
            ? {
                duplicate: true,
                sidewaysRecord: {
                  docId: candidate.docId,
                  sourceByteHash: candidate.sourceByteHash,
                  storedWidth: candidate.width,
                  storedHeight: candidate.height,
                  meta: decodedMeta,
                  snapshot: {
                    tileDocumentId: candidate.tileDocumentId,
                    revision: candidate.revision,
                    byteLength: candidate.byteLength,
                    compositeHash: candidate.compositeHash,
                    file: source.file,
                    kind,
                    decodeWorker,
                  },
                  proven: candidate,
                },
              }
            : { duplicate: true };
        }
      }
    } catch {
      // Any unreadable handle, missing/corrupt snapshot, or decode failure resolves toward importing.
    }
    return null;
  };

  // A row this tab already set upright is tried as it is now, before the row the caller listed.
  const attempts = candidates.flatMap((listed) => {
    const upright = listed.kind === 'snapshot' ? reconciledCandidates.get(candidateKey(listed)) : undefined;
    return upright ? [upright, listed] : [listed];
  });
  const tried = new Set<string>();
  for (let index = 0; index < attempts.length; index += 1) {
    const candidate = attempts[index]!;
    const expectedHash = candidate.kind === 'handle' ? candidate.hintHash : candidate.sourceByteHash;
    if (expectedHash !== incomingHash) continue;
    if (candidate.kind === 'snapshot' && candidate.byteLength !== source.file.size) continue;
    if (tried.has(anyCandidateKey(candidate))) continue;
    if (readsAttempted >= MAX_DUPLICATE_CANDIDATE_READS) break;
    readsAttempted += 1;
    tried.add(anyCandidateKey(candidate));
    const verdict = await proveCandidate(candidate);
    if (verdict) return verdict;
    // A copy whose proof began before another copy's correction committed holds the row as listed,
    // which no longer matches. Retry against the row as it is now: the upright candidate this tab
    // remembered, else the current row itself (corrected in another tab, or forgotten). It is proven
    // against storage like any listed candidate; a candidate is never tried twice, and every try
    // counts toward the read cap.
    const next = await currentCandidateFor(candidate, readCurrentDocuments, tried).catch(() => null);
    if (next) attempts.splice(index + 1, 0, next);
  }

  return {
    duplicate: false,
    ...(decodedMeta ? { decodedMeta } : {}),
  };
}
