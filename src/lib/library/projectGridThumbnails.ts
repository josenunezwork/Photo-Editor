import type { LibraryDocumentRef } from './types';
import { replaceProjectDocumentThumbnail } from './libraryDb';
import { projectDocumentToFile } from './projectDocuments';
import { renderProjectThumbnailInWorker } from './projectThumbnailWorkerClient';
import {
  achievableGridThumbnailEdge,
  MAX_RENDERED_GRID_THUMBNAIL_EDGE,
  readCachedProjectThumbnail,
  writeCachedProjectThumbnail,
} from './projectThumbnailCache';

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

export interface SharpGridThumbnailResult {
  readonly displayUrl: string;
  readonly durableUrl: string | null;
  readonly renderedEdge: number;
}

export async function renderSharpGridThumbnail(
  ref: LibraryDocumentRef,
  edge: number,
): Promise<SharpGridThumbnailResult | null> {
  const cached = readCachedProjectThumbnail(ref, edge);
  if (cached) {
    return { displayUrl: cached, durableUrl: null, renderedEdge: achievableGridThumbnailEdge(ref, edge) };
  }
  // A missing worker leaves the stored derivative visible instead of decoding a full photo on the UI thread.
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null;
  // A stored photo renders once at the largest grid size and is kept (projectGridDerivativeStore), so a
  // larger tile, a sharper screen or a later visit reuses it instead of inflating the composite again.
  const targetEdge = achievableGridThumbnailEdge(ref, ref.source.kind === 'snapshot' ? MAX_RENDERED_GRID_THUMBNAIL_EDGE : edge);
  const source = ref.source.kind === 'snapshot'
    ? { kind: 'snapshot' as const, tileDocumentId: ref.source.tileDocumentId }
    : await projectPhotoPreviewFile(ref).then(file => file ? { kind: 'file' as const, file, width: ref.width, height: ref.height } : null);
  if (!source) return null;
  const rendered = await renderProjectThumbnailInWorker({ source, edge: targetEdge });
  if (rendered) writeCachedProjectThumbnail(ref, rendered.renderedEdge, rendered.displayUrl);
  return rendered;
}

/** Writes a sharper stored thumbnail for one photo, unless the stored thumbnail has changed since `ref` was read. */
export function replaceGridThumbnail(projectId: string, ref: LibraryDocumentRef, thumbnail: string) {
  return replaceProjectDocumentThumbnail(projectId, ref.id, current => current.thumbnail === ref.thumbnail
    && current.addedAt === ref.addedAt && current.source.kind === ref.source.kind
    && !(current.source.kind === 'snapshot' && ref.source.kind === 'snapshot' && current.source.tileDocumentId !== ref.source.tileDocumentId), thumbnail);
}

export const MAX_ACTIVE_GRID_THUMBNAILS = 2;
let activeThumbnails = 0;
const thumbnailQueue: Array<() => void> = [];

function yieldToThumbnailIdle(): Promise<void> {
  return new Promise(resolve => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 250 });
    else setTimeout(resolve, 0);
  });
}

function drainThumbnailQueue(): void {
  while (activeThumbnails < MAX_ACTIVE_GRID_THUMBNAILS && thumbnailQueue.length) {
    activeThumbnails += 1;
    thumbnailQueue.shift()!();
  }
}

export function queueGridThumbnail<T>(work: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    thumbnailQueue.push(() => {
      void yieldToThumbnailIdle().then(work).then(resolve, reject).finally(() => {
        activeThumbnails -= 1;
        drainThumbnailQueue();
      });
    });
    drainThumbnailQueue();
  });
}
