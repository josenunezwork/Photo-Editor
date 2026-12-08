import { readGridDerivative, writeGridDerivative } from './projectGridDerivativeStore';
import { loadProjectDocumentFittedComposite } from './projectDocuments';
import { MAX_RENDERED_GRID_THUMBNAIL_EDGE } from './projectThumbnailCache';
import type { SharpGridThumbnailResult } from './projectGridThumbnails';
import type { ProjectThumbnailRequest } from './projectThumbnailWorkerClient';
import { fitsLibraryThumbnailBudget, isBoundedLocalLibraryThumbnail, isLocalLibraryImageDataUrl } from './thumbnailSizing';

async function dataUrl(canvas: OffscreenCanvas, quality: number): Promise<string> {
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return `data:${blob.type};base64,${btoa(binary)}`;
}

async function bounded(canvas: OffscreenCanvas, qualities: readonly number[]): Promise<string | null> {
  for (const quality of qualities) {
    const candidate = await dataUrl(canvas, quality);
    if (isBoundedLocalLibraryThumbnail(candidate) && fitsLibraryThumbnailBudget(candidate)) return candidate;
  }
  return null;
}

/**
 * Decode/display IO only: saved composites retain the existing alpha-weighted fitting math. A stored
 * photo is fitted once to the largest grid edge and that preview is kept (projectGridDerivativeStore),
 * so its full-size composite is inflated once; each tile is then given an image of its own size,
 * resampled from the kept preview, so a grid of small tiles holds small images.
 */
export async function renderProjectThumbnail(request: ProjectThumbnailRequest): Promise<SharpGridThumbnailResult | null> {
  let canvas: OffscreenCanvas | null;
  if (request.source.kind === 'snapshot') {
    const { tileDocumentId } = request.source;
    const kept = await readGridDerivative(tileDocumentId);
    const keptCanvas = kept && kept.edge >= request.edge && isLocalLibraryImageDataUrl(kept.displayUrl)
      ? await canvasFromDataUrl(kept.displayUrl)
      : null;
    canvas = keptCanvas ?? await fitStoredComposite(tileDocumentId);
    if (!canvas) return null;
    if (!keptCanvas) {
      const keptUrl = await dataUrl(canvas, 0.9);
      if (isLocalLibraryImageDataUrl(keptUrl)) {
        await writeGridDerivative(tileDocumentId, { edge: Math.max(canvas.width, canvas.height), displayUrl: keptUrl });
      }
    }
    canvas = await resizedToEdge(canvas, request.edge);
  } else {
    const { file, width, height } = request.source;
    const scale = Math.min(1, request.edge / Math.max(1, width, height));
    const bitmap = await createImageBitmap(file, {
      resizeWidth: Math.max(1, Math.ceil(width * scale)),
      resizeHeight: Math.max(1, Math.ceil(height * scale)),
      resizeQuality: 'high',
    });
    try {
      canvas = canvasFromBitmap(bitmap);
    } finally {
      bitmap.close();
    }
  }
  if (!canvas) return null;
  const renderedEdge = Math.max(canvas.width, canvas.height);
  const displayUrl = await dataUrl(canvas, 0.9);
  if (!isLocalLibraryImageDataUrl(displayUrl)) return null;
  let durableUrl = isBoundedLocalLibraryThumbnail(displayUrl) ? displayUrl : await bounded(canvas, [0.8, 0.65, 0.45]);
  if (!durableUrl && renderedEdge > 320) {
    const scale = 320 / renderedEdge;
    const smaller = new OffscreenCanvas(Math.max(1, Math.round(canvas.width * scale)), Math.max(1, Math.round(canvas.height * scale)));
    const context = smaller.getContext('2d');
    if (context) {
      context.drawImage(canvas, 0, 0, smaller.width, smaller.height);
      durableUrl = await bounded(smaller, [0.82, 0.68, 0.5]);
    }
  }
  return { displayUrl, durableUrl, renderedEdge };
}

function canvasFromBitmap(bitmap: ImageBitmap): OffscreenCanvas | null {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(bitmap, 0, 0);
  return canvas;
}

/** The stored composite fitted to the largest grid edge, through the alpha-weighted fitting math. */
async function fitStoredComposite(tileDocumentId: string): Promise<OffscreenCanvas | null> {
  const fitted = await loadProjectDocumentFittedComposite(tileDocumentId, MAX_RENDERED_GRID_THUMBNAIL_EDGE);
  if (!fitted) return null;
  const { width, height, data } = fitted.pixels;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas;
}

async function canvasFromDataUrl(url: string): Promise<OffscreenCanvas | null> {
  try {
    const comma = url.indexOf(',');
    const binary = atob(url.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const bitmap = await createImageBitmap(new Blob([bytes], { type: url.slice(5, url.indexOf(';')) }));
    try {
      return canvasFromBitmap(bitmap);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

/** The canvas itself when it already fits `edge`, else a high-quality resample to fit it. */
async function resizedToEdge(canvas: OffscreenCanvas, edge: number): Promise<OffscreenCanvas | null> {
  const longEdge = Math.max(canvas.width, canvas.height);
  if (longEdge <= edge) return canvas;
  const scale = edge / longEdge;
  const bitmap = await createImageBitmap(canvas, {
    resizeWidth: Math.max(1, Math.round(canvas.width * scale)),
    resizeHeight: Math.max(1, Math.round(canvas.height * scale)),
    resizeQuality: 'high',
  });
  try {
    return canvasFromBitmap(bitmap);
  } finally {
    bitmap.close();
  }
}
