import { renderPaperProofPreviewsInWorker } from '@/lib/export/printRenderClient';
import { isLibraryThumbnailReference, storedThumbnailMimeType } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isAnyLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { PrintPhotoItem } from '@/lib/export/printPlan';

export interface OpenProjectLinkRef {
  readonly projectId: string;
  readonly refId: string;
  readonly projectCreatedAt?: number;
}

export interface PrintableProjectContext {
  readonly project: LibraryProject;
  /** Chosen photos in the project (empty when nothing specific is chosen). */
  readonly chosenRefs: readonly LibraryDocumentRef[];
  /** Every printable (non-placeholder) photo in the project. */
  readonly allRefs: readonly LibraryDocumentRef[];
  /** Ref id matching the open editor document when the open photo belongs to this project. */
  readonly openDocRefId: string | null;
}

/**
 * Discovers the project that Print should offer alongside the open photo:
 * 1. The project open in Project Hub when a hub project is active,
 * 2. The project linked to the currently open document (by ref identity, surviving crops/resizes),
 * 3. Any project that currently has chosen photos.
 */
export function resolvePrintableProjectContext(
  openDocLink?: OpenProjectLinkRef | null,
): PrintableProjectContext | null {
  const library = useLibraryStore.getState();
  const openDoc = useEditorStore.getState().document;

  const projectMatchesLink = (candidate: LibraryProject, link: OpenProjectLinkRef): boolean =>
    candidate.id === link.projectId
    && (link.projectCreatedAt === undefined || candidate.createdAt === link.projectCreatedAt);

  const matchingRefIn = (candidate: LibraryProject): LibraryDocumentRef | undefined => {
    if (openDocLink && projectMatchesLink(candidate, openDocLink)) {
      return candidate.documents.find(
        (ref) => ref.source.kind !== 'placeholder' && ref.id === openDocLink.refId,
      );
    }
    if (!openDoc) return undefined;
    return candidate.documents.find(
      (ref) => ref.source.kind !== 'placeholder' && ref.id === openDoc.id,
    );
  };

  let project: LibraryProject | undefined;
  if (library.hubProjectId) {
    project = library.projects.find((p) => p.id === library.hubProjectId);
  }
  if (!project && openDocLink) {
    project = library.projects.find((p) => projectMatchesLink(p, openDocLink));
  }
  if (!project) {
    project = library.projects.find((p) => projectPhotoSelection(p.id).length > 0);
  }
  if (!project && openDoc) {
    project = library.projects.find((p) => Boolean(matchingRefIn(p)));
  }
  if (!project) return null;

  const printable = project.documents.filter((ref) => ref.source.kind !== 'placeholder');
  if (printable.length === 0) return null;

  const selectedIds = new Set(projectPhotoSelection(project.id));
  const chosenRefs = selectedIds.size > 0
    ? printable.filter((ref) => selectedIds.has(ref.id))
    : [];
  const openDocRefId = matchingRefIn(project)?.id ?? null;

  return { project, chosenRefs, allRefs: printable, openDocRefId };
}

export function projectRefsToPrintItems(refs: readonly LibraryDocumentRef[]): readonly PrintPhotoItem[] {
  return refs.map((ref) => ({
    id: ref.id,
    name: ref.title,
    widthPx: Math.max(1, ref.width),
    heightPx: Math.max(1, ref.height),
  }));
}

/** Decodes a local `data:...;base64,...` thumbnail URL into a Blob purely in memory (zero network). */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  if (!dataUrl.startsWith('data:')) return null;
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const header = dataUrl.slice(5, comma);
  const payload = dataUrl.slice(comma + 1);
  const isBase64 = header.endsWith(';base64');
  const mime = (isBase64 ? header.slice(0, -7) : header) || 'image/png';
  try {
    if (isBase64) {
      const bin = atob(payload);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    }
    return new Blob([decodeURIComponent(payload)], { type: mime });
  } catch {
    return null;
  }
}

/**
 * Resolves stored project thumbnails into local Blobs on-device.
 * Handles both inline `data:` URLs (legacy rows) and `gimpshop-library-thumbnail:`
 * references stored in the `documentThumbnails` IndexedDB store in one batched read.
 */
export async function resolveProjectThumbnailBlobs(
  refs: readonly LibraryDocumentRef[],
): Promise<Readonly<Record<string, Blob>>> {
  const result: Record<string, Blob> = {};
  const idbRefs: { readonly id: string; readonly reference: string }[] = [];

  for (const ref of refs) {
    if (!ref.thumbnail) continue;
    if (ref.thumbnail.startsWith('data:')) {
      const blob = dataUrlToBlob(ref.thumbnail);
      if (blob) result[ref.id] = blob;
    } else if (isLibraryThumbnailReference(ref.thumbnail)) {
      idbRefs.push({ id: ref.id, reference: ref.thumbnail });
    }
  }

  if (idbRefs.length > 0) {
    const records = await readLibraryThumbnailRecords(idbRefs.map((entry) => entry.reference)).catch(() => null);
    if (records) {
      for (const entry of idbRefs) {
        const record = records.get(entry.reference);
        if (record) {
          result[entry.id] = new Blob([record.bytes], { type: storedThumbnailMimeType(record) });
        }
      }
    }
  }

  return result;
}

/** Reads a project photo into a local Blob on-device, honouring cancellation (never uploads or prompts network). */
export async function resolveProjectPhotoBlob(
  ref: LibraryDocumentRef,
  options?: { readonly signal?: AbortSignal; readonly prompt?: boolean },
): Promise<Blob | null> {
  const signal = options?.signal;
  if (signal?.aborted) return null;
  if (isAnyLinkedSource(ref.source)) {
    const read = await readLinkedFile(ref.source, {
      prompt: options?.prompt ?? true,
      ...(signal ? { stillWanted: () => !signal.aborted } : {}),
    });
    if (signal?.aborted || !read.ok) return null;
    return read.file;
  }
  if (ref.source.kind === 'snapshot') {
    const mod = await loadProjectDocuments();
    if (signal?.aborted) return null;
    const file = await mod.projectDocumentToFile(ref);
    if (signal?.aborted) return null;
    return file;
  }
  return null;
}

/**
 * Loads preview blobs for a batch of project refs on-device: stored IndexedDB / inline
 * thumbnails first (delivered immediately via `onBatch`), falling back off-thread to bounded
 * photo decodes when a ref has no thumbnail.
 */
export async function loadProjectPreviewBlobs(
  refs: readonly LibraryDocumentRef[],
  options: {
    readonly maxEdge: number;
    readonly signal: AbortSignal;
    readonly onBatch?: (batch: Readonly<Record<string, Blob>>) => void;
  },
): Promise<{ readonly blobs: Readonly<Record<string, Blob>>; readonly failedIds: readonly string[] }> {
  const { maxEdge, onBatch, signal } = options;
  const blobs: Record<string, Blob> = {};
  const failedIds: string[] = [];
  if (refs.length === 0 || signal.aborted) return { blobs, failedIds };

  const thumbBlobs = await resolveProjectThumbnailBlobs(refs);
  if (signal.aborted) return { blobs, failedIds };

  const missingThumbRefs: LibraryDocumentRef[] = [];
  const immediateBatch: Record<string, Blob> = {};
  for (const ref of refs) {
    const thumb = thumbBlobs[ref.id];
    if (thumb) {
      blobs[ref.id] = thumb;
      immediateBatch[ref.id] = thumb;
    } else {
      missingThumbRefs.push(ref);
    }
  }
  if (Object.keys(immediateBatch).length > 0) onBatch?.(immediateBatch);
  if (missingThumbRefs.length === 0) return { blobs, failedIds };

  const loadedItems: { readonly photoId: string; readonly blob: Blob }[] = [];
  for (const ref of missingThumbRefs) {
    if (signal.aborted) return { blobs, failedIds };
    const blob = await resolveProjectPhotoBlob(ref, { signal, prompt: false }).catch(() => null);
    if (signal.aborted) return { blobs, failedIds };
    if (blob) loadedItems.push({ photoId: ref.id, blob });
    else failedIds.push(ref.id);
  }
  if (signal.aborted || loadedItems.length === 0) return { blobs, failedIds };

  const resized = await renderPaperProofPreviewsInWorker({
    items: loadedItems,
    maxEdge,
    paperProof: false,
    shadowLift: false,
    paperStock: 'matt',
    signal,
  }).catch(() => null);
  if (signal.aborted) return { blobs, failedIds };

  if (resized) {
    for (const [photoId, blob] of Object.entries(resized)) blobs[photoId] = blob;
    if (Object.keys(resized).length > 0) onBatch?.(resized);
  } else {
    for (const item of loadedItems) failedIds.push(item.photoId);
  }
  return { blobs, failedIds };
}
