import { sha256Blob } from '@/lib/automation/core/digest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { readProjectKeptLooks } from '@/lib/automation/project/jobs/projectMethodKeptReads';
import { encodeStoredThumbnail, parseLibraryThumbnailReference, storedThumbnailMimeType,
  type StoredDocumentThumbnail } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isAnyLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocumentSnapshotHeader } from '@/lib/library/projectDocuments';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { unsavedPhotoIdsInAnyWindow } from '@/ui/projects/organization-lazy/unsavedPhotosInAnyWindow';
import { groupDuplicates, type DuplicatePhoto } from './duplicateGroups';
import { duplicateSignature, SIGNATURE_INPUT_EDGE, type DuplicateSignature } from './duplicateSignatures';

// Each cached signature is about 80 KB, so 1,536 entries hold about 120 MB.
const MAX_CACHED_SIGNATURES = 1536;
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
    // Never a <canvas> of the page: on a Mac the first one made for reading can stop the window for seconds.
    const context = new OffscreenCanvas(SIGNATURE_INPUT_EDGE, SIGNATURE_INPUT_EDGE).getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, SIGNATURE_INPUT_EDGE, SIGNATURE_INPUT_EDGE);
    const signature = duplicateSignature(context.getImageData(0, 0, SIGNATURE_INPUT_EDGE, SIGNATURE_INPUT_EDGE));
    if (!signatures.has(value) && signatures.size >= MAX_CACHED_SIGNATURES) signatures.delete(signatures.keys().next().value!);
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

interface ReadPhotoDetails {
  readonly exact: string | null;
  readonly fileBytes: number | null;
  readonly notes: readonly string[];
  readonly edits: boolean;
  readonly hashableHandleFile: File | null;
  readonly hashableLinked: boolean;
}

async function readPhotoDetails(ref: LibraryDocumentRef, signal: AbortSignal, hashLinked: boolean): Promise<ReadPhotoDetails> {
  if (ref.source.kind === 'snapshot') {
    const header = await loadProjectDocumentSnapshotHeader(ref.source.tileDocumentId);
    if (!header) throw new Error('Stored photo is unavailable.');
    return {
      // The composite holds 8 bits, so a 16-bit photo and its 8-bit copy share it: the deeper pixels are part of the proof.
      exact: header.compositeResource
        ? ['snapshot:' + header.compositeResource.contentHash, header.document.bitDepth ?? 8,
          ...[...header.layerDeepResourceIds?.values() ?? []].map(id => header.resourceRefs?.[id]?.contentHash)].join(':')
        : 'tile:' + ref.source.tileDocumentId,
      fileBytes: null,
      notes: header.document.annotations.map(note => JSON.stringify([note.text, note.x, note.y])),
      edits: ref.layerCount > 1 || !!ref.originalHandle || !!ref.originalFolder || !!ref.versions?.length
        || !!header.savedSelections?.length || header.document.layers.some(layer => layer.type !== 'raster' || layer.hasMask),
      hashableHandleFile: null,
      hashableLinked: false,
    };
  }
  const read = isAnyLinkedSource(ref.source) ? await readLinkedFile(ref.source, { mustBe: 'whatever-is-there', prompt: false, permission: grantedOnly }) : null;
  if (read && !read.ok && (read.reason === 'missing' || read.reason === 'no-access')) throw read.error;
  if (read?.ok) {
    const { file } = read;
    signal.throwIfAborted();
    const hashableLinked = file.size <= MAX_LINKED_DIGEST_BYTES;
    const exact = hashLinked && hashableLinked ? 'file:' + await sha256Blob(file) : null;
    return {
      exact,
      fileBytes: file.size,
      notes: [],
      edits: ref.layerCount > 1 || !!ref.versions?.length,
      // Keep only disk-backed handle Files until the size-collision pass; folder reads hold in-memory bytes and must not stay pinned.
      hashableHandleFile: !hashLinked && hashableLinked && ref.source.kind === 'handle' ? file : null,
      hashableLinked,
    };
  }
  return {
    exact: null,
    fileBytes: null,
    notes: [],
    edits: ref.layerCount > 1 || !!ref.versions?.length,
    hashableHandleFile: null,
    hashableLinked: false,
  };
}

export async function photoDetails(ref: LibraryDocumentRef, signal: AbortSignal) {
  const { exact, fileBytes, notes, edits } = await readPhotoDetails(ref, signal, true);
  return { exact, fileBytes, notes, edits };
}

interface PendingDuplicatePhoto {
  readonly ref: LibraryDocumentRef;
  readonly signature: DuplicateSignature | null;
  exact: string | null;
  readonly fileBytes: number | null;
  readonly notes: readonly string[];
  readonly looks: readonly string[];
  readonly edits: boolean;
  hashableHandleFile: File | null;
  readonly hashableLinked: boolean;
  hashFailed: boolean;
}

export async function scanProjectDuplicates(project: LibraryProject, signal: AbortSignal,
  progress: (done: number, total: number) => void) {
  const refs = projectMethodPhotos(project);
  const pending: PendingDuplicatePhoto[] = [];
  const sizeCounts = new Map<number, number>();
  let done = 0, unavailable = project.documents.length - refs.length;
  progress(done, project.documents.length);
  await pauseUntilIdle(signal);
  const kept = await readProjectKeptLooks(project, automationJobsDatabase, signal);
  // Work in an open tab is in no project record yet, but the photo carries it all the same.
  const unsaved = await unsavedPhotoIdsInAnyWindow(project);
  signal.throwIfAborted();
  for (let start = 0; start < refs.length; start += 8) {
    await pauseUntilIdle(signal);
    const batch = refs.slice(start, start + 8);
    const records = await readLibraryThumbnailRecords(batch.map(ref => ref.thumbnail).filter(value => value && !signatures.has(value)));
    signal.throwIfAborted();
    const measured = await Promise.all(batch.map(async (ref): Promise<PendingDuplicatePhoto | null> => {
      const [signature, details] = await Promise.all([
        thumbnailSignature(ref, records.get(ref.thumbnail ?? ''), signal).catch(() => null),
        readPhotoDetails(ref, signal, false).catch(() => null),
      ]);
      signal.throwIfAborted();
      if (!details || !(signature || details.exact || details.hashableLinked)) return null;
      return {
        ref,
        signature,
        exact: details.exact,
        fileBytes: details.fileBytes,
        notes: details.notes,
        edits: details.edits || unsaved.has(ref.id),
        looks: kept.get(ref.id) ?? [],
        hashableHandleFile: details.hashableHandleFile,
        hashableLinked: details.hashableLinked,
        hashFailed: false,
      };
    }));
    for (const photo of measured) {
      if (photo) {
        pending.push(photo);
        if (photo.hashableLinked && photo.fileBytes !== null) {
          sizeCounts.set(photo.fileBytes, (sizeCounts.get(photo.fileBytes) ?? 0) + 1);
        }
      } else {
        unavailable++;
      }
    }
    done += batch.length;
    progress(done + project.documents.length - refs.length, project.documents.length);
  }

  // Exact file matches require equal byte size: hash linked files only when another photo has the same size.
  const colliding: PendingDuplicatePhoto[] = [];
  for (const entry of pending) {
    if (entry.hashableLinked && entry.fileBytes !== null && (sizeCounts.get(entry.fileBytes) ?? 0) > 1) {
      colliding.push(entry);
    } else {
      entry.hashableHandleFile = null;
    }
  }
  for (let start = 0; start < colliding.length; start += 8) {
    await pauseUntilIdle(signal);
    const batch = colliding.slice(start, start + 8);
    await Promise.all(batch.map(async entry => {
      const handleFile = entry.hashableHandleFile;
      entry.hashableHandleFile = null;
      try {
        let file = handleFile;
        if (!file) {
          const read = isAnyLinkedSource(entry.ref.source)
            ? await readLinkedFile(entry.ref.source, { mustBe: 'whatever-is-there', prompt: false, permission: grantedOnly })
            : null;
          if (!read?.ok) {
            if (read && (read.reason === 'missing' || read.reason === 'no-access')) throw read.error;
            return;
          }
          file = read.file;
        }
        signal.throwIfAborted();
        if (file.size <= MAX_LINKED_DIGEST_BYTES) {
          entry.exact = 'file:' + await sha256Blob(file);
        }
      } catch (error) {
        if (signal.aborted) throw error;
        entry.hashFailed = true;
      }
    }));
    signal.throwIfAborted();
  }

  const photos: DuplicatePhoto[] = [];
  for (const entry of pending) {
    if (entry.hashFailed) {
      unavailable++;
      continue;
    }
    // A unique-sized linked photo without a thumbnail is accessible (not unavailable) but cannot match any photo.
    if (!entry.signature && !entry.exact) continue;
    photos.push({
      ref: entry.ref,
      signature: entry.signature,
      exact: entry.exact,
      fileBytes: entry.fileBytes,
      notes: entry.notes,
      looks: entry.looks,
      edits: entry.edits,
    });
  }
  const groups = await groupDuplicates(photos, () => pauseUntilIdle(signal));
  signal.throwIfAborted();
  return { groups, unavailable };
}
