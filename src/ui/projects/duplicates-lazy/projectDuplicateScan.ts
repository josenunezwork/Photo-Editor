import { sha256Blob } from '@/lib/automation/core/digest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodPhotos, readProjectKeptLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { encodeStoredThumbnail, parseLibraryThumbnailReference, storedThumbnailMimeType,
  type StoredDocumentThumbnail } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isAnyLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { groupDuplicates, type DuplicatePhoto } from './duplicateGroups';
import { duplicateSignature, SIGNATURE_INPUT_EDGE, type DuplicateSignature } from './duplicateSignatures';

const MAX_CACHED_SIGNATURES = 512;
const MAX_LINKED_DIGEST_BYTES = 16 * 1024 * 1024;
const signatures = new Map<string, DuplicateSignature>();

function pauseUntilIdle(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    function finish() {
      signal.removeEventListener('abort', abort);
      resolve();
    }
    function abort() {
      if (idleId !== null) cancelIdleCallback(idleId); else clearTimeout(timer);
      reject(signal.reason);
    }
    const idleId = typeof requestIdleCallback === 'function' ? requestIdleCallback(finish, { timeout: 80 }) : null;
    const timer = idleId === null ? setTimeout(finish, 0) : undefined;
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function thumbnailSignature(ref: LibraryDocumentRef, record: StoredDocumentThumbnail | null | undefined,
  signal: AbortSignal): Promise<DuplicateSignature | null> {
  const value = ref.thumbnail;
  if (!value) return null;
  const cached = signatures.get(value);
  if (cached) return cached;
  const reference = parseLibraryThumbnailReference(value);
  // Display can accept a newer revision of the thumbnail. A comparison must
  // only cache the revision it actually read.
  const thumbnail = reference ? (record?.rev === reference.rev ? record : null)
    : isBoundedLocalLibraryThumbnail(value) ? encodeStoredThumbnail('', '', value, '') : null;
  if (!thumbnail) return null;
  const bitmap = await createImageBitmap(new Blob([thumbnail.bytes], { type: storedThumbnailMimeType(thumbnail) }), {
    resizeWidth: SIGNATURE_INPUT_EDGE, resizeHeight: SIGNATURE_INPUT_EDGE, resizeQuality: 'high',
  });
  try {
    signal.throwIfAborted();
    const canvas = document.createElement('canvas');
    canvas.width = SIGNATURE_INPUT_EDGE;
    canvas.height = SIGNATURE_INPUT_EDGE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const signature = duplicateSignature(context.getImageData(0, 0, canvas.width, canvas.height));
    if (signatures.size >= MAX_CACHED_SIGNATURES) signatures.delete(signatures.keys().next().value!);
    signatures.set(value, signature);
    return signature;
  } finally {
    bitmap.close();
  }
}

/** A handle without queryPermission counts as not granted here, unlike the seam's query-only default. */
async function grantedOnly(handle: FileSystemFileHandle) {
  return await handle.queryPermission?.({ mode: 'read' }) === 'granted';
}

export async function photoDetails(ref: LibraryDocumentRef, signal: AbortSignal) {
  if (ref.source.kind === 'snapshot') {
    const header = await loadProjectDocumentSnapshotHeader(ref.source.tileDocumentId);
    if (!header) throw new Error('Stored photo is unavailable.');
    return {
      exact: header.compositeResource ? 'snapshot:' + header.compositeResource.contentHash : 'tile:' + ref.source.tileDocumentId,
      fileBytes: null,
      notes: header.document.annotations.map(note => JSON.stringify([note.text, note.x, note.y])),
      edits: ref.layerCount > 1 || !!ref.originalHandle || !!ref.originalFolder || !!ref.versions?.length
        || header.document.layers.some(layer => layer.type !== 'raster' || layer.hasMask),
    };
  }
  const read = isAnyLinkedSource(ref.source) ? await readLinkedFile(ref.source, { prompt: false, permission: grantedOnly }) : null;
  if (read && !read.ok && (read.reason === 'missing' || read.reason === 'no-access')) throw read.error;
  if (read?.ok) {
    const { file } = read;
    signal.throwIfAborted();
    const exact = file.size <= MAX_LINKED_DIGEST_BYTES ? 'file:' + await sha256Blob(file) : null;
    return { exact, fileBytes: file.size, notes: [], edits: ref.layerCount > 1 || !!ref.versions?.length };
  }
  return { exact: null, fileBytes: null, notes: [], edits: ref.layerCount > 1 || !!ref.versions?.length };
}

export async function scanProjectDuplicates(project: LibraryProject, signal: AbortSignal,
  progress: (done: number, total: number) => void) {
  const refs = projectMethodPhotos(project);
  const photos: DuplicatePhoto[] = [];
  let done = 0, unavailable = project.documents.length - refs.length;
  progress(done, project.documents.length);
  await pauseUntilIdle(signal);
  const kept = await readProjectKeptLooks(project, automationJobsDatabase, signal);
  for (let start = 0; start < refs.length; start += 8) {
    await pauseUntilIdle(signal);
    const batch = refs.slice(start, start + 8);
    const records = await readLibraryThumbnailRecords(batch.map(ref => ref.thumbnail).filter(value => value && !signatures.has(value)));
    signal.throwIfAborted();
    const measured = await Promise.all(batch.map(async (ref): Promise<DuplicatePhoto | null> => {
      const [signature, details] = await Promise.all([
        thumbnailSignature(ref, records.get(ref.thumbnail ?? ''), signal).catch(() => null),
        photoDetails(ref, signal).catch(() => null),
      ]);
      signal.throwIfAborted();
      return details && (signature || details.exact) ? { ref, signature, ...details, looks: kept.get(ref.id) ?? [] } : null;
    }));
    for (const photo of measured) {
      if (photo) photos.push(photo); else unavailable++;
    }
    done += batch.length;
    progress(done + project.documents.length - refs.length, project.documents.length);
  }
  const groups = await groupDuplicates(photos, () => pauseUntilIdle(signal));
  signal.throwIfAborted();
  return { groups, unavailable };
}
