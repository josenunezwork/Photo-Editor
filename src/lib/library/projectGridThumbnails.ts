import type { LibraryDocumentRef } from './types';
import { replaceProjectDocumentThumbnail } from './libraryDb';
import { isAnyLinkedSource, readLinkedFile, sameFolderFile } from './linkedSource';
import { projectDocumentToFile } from './projectDocuments';
import { renderProjectThumbnailInWorker } from './projectThumbnailWorkerClient';
import {
  achievableGridThumbnailEdge,
  readCachedProjectThumbnail,
  writeCachedProjectThumbnail,
} from './projectThumbnailCache';

/** A handle without `queryPermission` is not read: its grant cannot be confirmed without asking. */
async function grantedOnly(handle: FileSystemFileHandle): Promise<boolean> {
  return !!handle.queryPermission && await handle.queryPermission({ mode: 'read' }) === 'granted';
}

/** Reads an already-granted linked original without prompting or decoding on the UI thread. */
async function readGrantedLinkedFile(ref: LibraryDocumentRef): Promise<File | null> {
  if (!isAnyLinkedSource(ref.source)) return null;
  const read = await readLinkedFile(ref.source, { mustBe: 'whatever-is-there', prompt: false, permission: grantedOnly });
  if (!read.ok) {
    if (read.reason === 'missing' || read.reason === 'no-access') throw read.error;
    return null;
  }
  return read.file;
}

/** Only already-granted local files are read; browsing must never prompt or contact a provider. */
export async function projectPhotoPreviewFile(ref: LibraryDocumentRef): Promise<File | null> {
  if (isAnyLinkedSource(ref.source)) {
    const file = await readGrantedLinkedFile(ref);
    if (!file) return null;
    // Not a WebP: one that is stored turned would show sideways, as a JPEG does that is turned by its XMP alone.
    if (file.type === 'image/png') return file;
    if (file.type === 'image/jpeg') return (await import('@/lib/image/jpegXmpOrientation')).jpegFileWithXmpOrientation(file);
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
  const targetEdge = achievableGridThumbnailEdge(ref, edge);
  // Linked files (including TIFF, HEIC, PSD, ORA and GIMPshop) go straight to the worker so
  // non-browser formats decode and downsample off the UI thread without a full-size PNG round-trip.
  const source = ref.source.kind === 'snapshot'
    ? { kind: 'snapshot' as const, tileDocumentId: ref.source.tileDocumentId }
    : await readGrantedLinkedFile(ref).then(file => file ? { kind: 'file' as const, file, width: ref.width, height: ref.height } : null);
  if (!source) return null;
  const rendered = await renderProjectThumbnailInWorker({ source, edge: targetEdge });
  if (rendered) writeCachedProjectThumbnail(ref, rendered.renderedEdge, rendered.displayUrl);
  return rendered;
}

/** Writes a sharper stored thumbnail for one photo, unless the stored thumbnail has changed since `ref` was read. */
export function replaceGridThumbnail(projectId: string, ref: LibraryDocumentRef, thumbnail: string) {
  return replaceProjectDocumentThumbnail(projectId, ref.id, current => current.thumbnail === ref.thumbnail
    && current.addedAt === ref.addedAt && current.source.kind === ref.source.kind
    && !(current.source.kind === 'snapshot' && ref.source.kind === 'snapshot' && current.source.tileDocumentId !== ref.source.tileDocumentId)
    && !(current.source.kind === 'folder' && ref.source.kind === 'folder' && !sameFolderFile(current.source, ref.source)), thumbnail);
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

/** Grid thumbnails rendering or waiting for a slot. Read-only, for test tooling that waits for the grid to settle. */
export function pendingGridThumbnailCount(): number {
  return activeThumbnails + thumbnailQueue.length;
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
