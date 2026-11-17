import type { LibraryDocumentRef } from './types';
import { fitsLibraryThumbnailBudget, isBoundedLocalLibraryThumbnail } from './thumbnailSizing';
import { mutateProject } from './libraryDb';
import { loadProjectDocumentFittedComposite, projectDocumentToFile } from './projectDocuments';
import {
  achievableGridThumbnailEdge,
  readCachedProjectThumbnail,
  writeCachedProjectThumbnail,
} from './projectThumbnailCache';

const LOCAL_DATA_IMAGE_URL = /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/]+={0,2}$/iu;
const DURABLE_FALLBACK_EDGE = 320;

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

async function renderThumbnailCanvas(ref: LibraryDocumentRef, edge: number): Promise<HTMLCanvasElement | null> {
  const targetEdge = achievableGridThumbnailEdge(ref, edge);
  if (ref.source.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(ref.source.tileDocumentId, targetEdge);
    if (!fitted) return null;
    const canvas = document.createElement('canvas');
    canvas.width = fitted.pixels.width;
    canvas.height = fitted.pixels.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    const clamped = new Uint8ClampedArray(fitted.pixels.data);
    const image = typeof ImageData === 'function'
      ? new ImageData(clamped, canvas.width, canvas.height)
      : ({ data: clamped, width: canvas.width, height: canvas.height } as ImageData);
    context.putImageData(image, 0, 0);
    return canvas;
  }
  const file = await projectPhotoPreviewFile(ref);
  if (!file) return null;
  const scale = Math.min(1, targetEdge / Math.max(1, ref.width, ref.height));
  const bitmap = await createImageBitmap(file, {
    resizeWidth: Math.max(1, Math.ceil(ref.width * scale)),
    resizeHeight: Math.max(1, Math.ceil(ref.height * scale)),
    resizeQuality: 'high',
  });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}

function encodeBoundedFromCanvas(canvas: HTMLCanvasElement, qualities: readonly number[]): string | null {
  for (const quality of qualities) {
    const candidate = canvas.toDataURL('image/webp', quality);
    if (isBoundedLocalLibraryThumbnail(candidate) && fitsLibraryThumbnailBudget(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function renderGridThumbnail(ref: LibraryDocumentRef, edge: number): Promise<string | null> {
  const canvas = await renderThumbnailCanvas(ref, edge);
  if (!canvas) return null;
  // Compression changes before dimensions so texture detail does not force a blurry smaller tile.
  return encodeBoundedFromCanvas(canvas, [0.9, 0.8, 0.65, 0.45]);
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
  const canvas = await renderThumbnailCanvas(ref, edge);
  if (!canvas) return null;
  const renderedEdge = Math.max(canvas.width, canvas.height);
  const firstWebp = canvas.toDataURL('image/webp', 0.9);
  const displayUrl = LOCAL_DATA_IMAGE_URL.test(firstWebp) ? firstWebp : canvas.toDataURL('image/png');
  if (!LOCAL_DATA_IMAGE_URL.test(displayUrl)) return null;
  writeCachedProjectThumbnail(ref, renderedEdge, displayUrl);

  if (isBoundedLocalLibraryThumbnail(firstWebp) && fitsLibraryThumbnailBudget(firstWebp)) {
    return { displayUrl, durableUrl: firstWebp, renderedEdge };
  }
  let durableUrl = encodeBoundedFromCanvas(canvas, [0.8, 0.65, 0.45]);
  if (!durableUrl && renderedEdge > DURABLE_FALLBACK_EDGE) {
    const scale = DURABLE_FALLBACK_EDGE / renderedEdge;
    const smaller = document.createElement('canvas');
    smaller.width = Math.max(1, Math.round(canvas.width * scale));
    smaller.height = Math.max(1, Math.round(canvas.height * scale));
    const context = smaller.getContext('2d');
    if (context) {
      context.drawImage(canvas, 0, 0, smaller.width, smaller.height);
      durableUrl = encodeBoundedFromCanvas(smaller, [0.82, 0.68, 0.5]);
    }
  }
  return { displayUrl, durableUrl, renderedEdge };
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
