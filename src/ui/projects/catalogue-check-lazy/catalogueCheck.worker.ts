import { downsamplePixelBuffer, loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { measureCataloguePhoto } from './catalogueMeasurement';
import type { CatalogueMeasurement } from './catalogueFindings';

const ANALYSIS_EDGE = 320;

export type CatalogueRequest =
  | { readonly kind: 'snapshot'; readonly tileId: string }
  | { readonly kind: 'file'; readonly file: File }
  | { readonly kind: 'snapshot-preview'; readonly tileId: string }
  | { readonly kind: 'preview'; readonly jobId: string; readonly ordinal: number; readonly linked?: File; readonly fileRevision?: string; readonly before?: true };
export type CatalogueResponse = CatalogueMeasurement | Blob | null;

async function measure(request: Extract<CatalogueRequest, { kind: 'snapshot' | 'file' }>): Promise<CatalogueMeasurement | null> {
  if (request.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(request.tileId, ANALYSIS_EDGE);
    if (!fitted || Math.min(fitted.pixels.width, fitted.pixels.height) < 3) return null;
    return measureCataloguePhoto(fitted.pixels, fitted.sourceWidth, fitted.sourceHeight);
  }
  const size = await probeImageDimensionsFast(request.file);
  if (!size || size.width * size.height > 64_000_000) return null;
  const bitmap = await createImageBitmap(request.file);
  try {
    const scale = Math.min(1, ANALYSIS_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
    if (Math.min(width, height) < 3) return null;
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return measureCataloguePhoto({ width, height, data: new Uint8Array(data.buffer) }, bitmap.width, bitmap.height);
  } finally { bitmap.close(); }
}

async function preview(request: Extract<CatalogueRequest, { kind: 'preview' }>): Promise<Blob | null> {
  const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
  const result = await automationJobsDatabase.readMethodCandidate(request.jobId, request.ordinal);
  if (!result) return null;
  if (request.fileRevision && (!request.linked || request.fileRevision !== `file:${request.linked.lastModified}:${request.linked.size}`)) return null;
  if (request.linked) {
    const { sha256Bytes } = await import('@/lib/automation/core/digest');
    if (await sha256Bytes(new Uint8Array(await request.linked.arrayBuffer())) !== result.candidate.source.originalByteDigest) return null;
  }
  const { width, height, rgba } = request.before ? result.candidate.source : result.candidate.preview;
  return previewBlob(downsamplePixelBuffer({ width, height, data: rgba }, ANALYSIS_EDGE));
}

async function previewBlob({ width, height, data }: { width: number; height: number; data: Uint8Array }): Promise<Blob | null> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
}

async function perform(request: CatalogueRequest): Promise<CatalogueResponse> {
  if (request.kind === 'preview') return preview(request);
  if (request.kind === 'snapshot-preview') {
    const fitted = await loadProjectDocumentFittedComposite(request.tileId, ANALYSIS_EDGE);
    return fitted ? previewBlob(fitted.pixels) : null;
  }
  return measure(request);
}

self.onmessage = ({ data }: MessageEvent<CatalogueRequest>) => {
  void perform(data)
    .then(value => self.postMessage(value), () => self.postMessage(null));
};
