import type { LibraryDocumentRef } from './types';
import { fitsLibraryThumbnailBudget, isBoundedLocalLibraryThumbnail } from './thumbnailSizing';
import { mutateProject } from './libraryDb';
import { projectDocumentToFile } from './projectDocuments';

/** Only already-granted local files are read; browsing must never prompt or contact a provider. */
export async function projectPhotoPreviewFile(ref: LibraryDocumentRef): Promise<File | null> {
  if (ref.source.kind === 'handle') {
    const handle = ref.source.handle;
    if (!handle.queryPermission || await handle.queryPermission({ mode: 'read' }) !== 'granted') return null;
    const file = await handle.getFile();
    if (/^image\/(jpeg|png|webp)$/u.test(file.type)) return file;
    return (await import('./bulkIngest')).localProjectFilePreview(file);
  }
  return ref.source.kind === 'snapshot' ? projectDocumentToFile(ref) : null;
}

export function gridThumbnailEdge(width: number, height: number, ratio: number, ref: Pick<LibraryDocumentRef, 'width' | 'height'>, square: boolean): number {
  const scale = square ? Math.max(width / ref.width, height / ref.height) : Math.min(width / ref.width, height / ref.height);
  return Math.max(1, Math.ceil(Math.min(1, scale * Math.max(1, ratio)) * Math.max(ref.width, ref.height)));
}

export async function renderGridThumbnail(ref: LibraryDocumentRef, edge: number): Promise<string | null> {
  const file = await projectPhotoPreviewFile(ref);
  if (!file) return null;
  const scale = Math.min(1, edge / Math.max(ref.width, ref.height));
  const bitmap = await createImageBitmap(file, { resizeWidth: Math.max(1, Math.ceil(ref.width * scale)), resizeHeight: Math.max(1, Math.ceil(ref.height * scale)), resizeQuality: 'high' });
  try {
    const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    // Compression changes before dimensions so texture detail does not force a blurry smaller tile.
    for (const quality of [0.9, 0.8, 0.65, 0.45]) {
      const candidate = canvas.toDataURL('image/webp', quality);
      if (isBoundedLocalLibraryThumbnail(candidate) && fitsLibraryThumbnailBudget(candidate)) return candidate;
    }
    return null;
  } finally { bitmap.close(); }
}

export function replaceGridThumbnail(projectId: string, ref: LibraryDocumentRef, thumbnail: string) {
  return mutateProject(projectId, project => {
    const current = project.documents.find(candidate => candidate.id === ref.id);
    if (!current || current.thumbnail !== ref.thumbnail || current.addedAt !== ref.addedAt || current.source.kind !== ref.source.kind
      || (current.source.kind === 'snapshot' && ref.source.kind === 'snapshot' && current.source.tileDocumentId !== ref.source.tileDocumentId)) return null;
    return { ...project, documents: project.documents.map(candidate => candidate.id === ref.id ? { ...candidate, thumbnail } : candidate) };
  });
}

let thumbnailQueue: Promise<unknown> = Promise.resolve();
export function queueGridThumbnail<T>(work: () => Promise<T>): Promise<T> {
  const next = thumbnailQueue.then(work, work);
  thumbnailQueue = next.catch(() => null);
  return next;
}
