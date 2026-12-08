import { readGridDerivative, writeGridDerivative } from './projectGridDerivativeStore';
import { loadProjectDocumentFittedComposite } from './projectDocuments';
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
 * photo's preview is kept after its first render, so its full-size composite is inflated once.
 */
export async function renderProjectThumbnail(request: ProjectThumbnailRequest): Promise<SharpGridThumbnailResult | null> {
  if (request.source.kind !== 'snapshot') return renderFromSource(request);
  const { tileDocumentId } = request.source;
  const kept = await readGridDerivative(tileDocumentId);
  if (kept && kept.edge >= request.edge && isLocalLibraryImageDataUrl(kept.displayUrl)) {
    return { displayUrl: kept.displayUrl, durableUrl: kept.durableUrl, renderedEdge: kept.edge };
  }
  const rendered = await renderFromSource(request);
  if (rendered) await writeGridDerivative(tileDocumentId, { edge: rendered.renderedEdge, displayUrl: rendered.displayUrl, durableUrl: rendered.durableUrl });
  return rendered;
}

async function renderFromSource(request: ProjectThumbnailRequest): Promise<SharpGridThumbnailResult | null> {
  let canvas: OffscreenCanvas;
  if (request.source.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(request.source.tileDocumentId, request.edge);
    if (!fitted) return null;
    const { width, height, data } = fitted.pixels;
    canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  } else {
    const { file, width, height } = request.source;
    const scale = Math.min(1, request.edge / Math.max(1, width, height));
    const bitmap = await createImageBitmap(file, {
      resizeWidth: Math.max(1, Math.ceil(width * scale)),
      resizeHeight: Math.max(1, Math.ceil(height * scale)),
      resizeQuality: 'high',
    });
    try {
      canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }
  }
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
