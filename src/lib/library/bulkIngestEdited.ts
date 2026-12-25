/**
 * Proof that a dropped file is the one an edited project photo was made from. Saving an edit drops the photo's file hash,
 * so the untouched-photo proof (`bulkIngestDuplicates`) no longer knows it. Every doubt still resolves toward importing:
 * a file changed on disk since its photo was added is new work, not the photo's original.
 */
import { sha256Blob } from '@/lib/automation/core/digest';
import type { ImageWorkerDecoder } from '@/lib/image/decodeWorkerClient';

import { normalizeExactFileName, pixelBuffersEqual, readReadableHandleFile, sameCandidateHandle } from './bulkIngestDuplicates';
import { readSnapshot, type IngestKind } from './bulkIngestRead';
import { loadProjectDocumentSnapshot } from './projectDocuments';
import type { LibraryDocumentRef } from './types';

type ReadDocuments = () => Promise<readonly LibraryDocumentRef[] | null>;

/** A saved edit keeps the linked file beside it, or archives the imported copy as a version. */
function mayBeEditOf(doc: LibraryDocumentRef, name: string): boolean {
  if (doc.source.kind !== 'snapshot' || doc.replacedSource !== undefined) return false;
  if (doc.originalHandle) return normalizeExactFileName(doc.originalHandle.name) === name;
  return normalizeExactFileName(doc.title) === name && doc.versions?.some(version => version.sourceByteHash !== undefined) === true;
}

async function isLinkedOriginal(doc: LibraryDocumentRef, original: FileSystemFileHandle, dropped: DroppedFile, hash: string): Promise<boolean> {
  const { file, handle } = dropped;
  // The same file on disk, not written to since the photo was added; this needs no permission after a restart.
  if (handle && await sameCandidateHandle(original, handle)) return file.lastModified <= doc.addedAt;
  const stored = await readReadableHandleFile(original);
  return stored !== null && stored.size === file.size && stored.lastModified <= doc.addedAt && await sha256Blob(stored) === hash;
}

async function isImportedVersion(doc: LibraryDocumentRef, dropped: DroppedFile, kind: IngestKind, hash: string, decode: ImageWorkerDecoder): Promise<boolean> {
  const version = doc.versions?.find(entry => entry.sourceByteHash === hash);
  if (!version) return false;
  // A stored hash alone can be stale, so the archived pixels must be this file's.
  const stored = (await loadProjectDocumentSnapshot(version.tileDocumentId))?.composite;
  if (!stored) return false;
  const { composite } = await readSnapshot(dropped.file, kind, decode, hash);
  return composite !== null && pixelBuffersEqual(stored, composite);
}

interface DroppedFile { readonly file: File; readonly handle?: FileSystemFileHandle }

/** Whether the project, as stored now, holds a photo made from exactly this file and edited since. */
export async function isOriginalOfEditedPhoto(dropped: DroppedFile, kind: IngestKind, hash: string,
  listed: readonly LibraryDocumentRef[], readDocuments: ReadDocuments, decode: ImageWorkerDecoder): Promise<boolean> {
  const name = normalizeExactFileName(dropped.file.name);
  if (!listed.some(doc => mayBeEditOf(doc, name))) return false;
  try {
    for (const doc of await readDocuments() ?? []) {
      if (!mayBeEditOf(doc, name)) continue;
      if (doc.originalHandle ? await isLinkedOriginal(doc, doc.originalHandle, dropped, hash) : await isImportedVersion(doc, dropped, kind, hash, decode)) return true;
    }
  } catch {
    // An unreadable original or version proves nothing.
  }
  return false;
}
