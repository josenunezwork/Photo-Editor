import { downsamplePixelBuffer, loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { sha256Blob } from '@/lib/automation/core/digest';
import { measureCataloguePhoto } from './catalogueMeasurement';
import type { CatalogueMeasurement } from './catalogueFindings';

const ANALYSIS_EDGE = 320;

/** The analysis raster for a probed (orientation-applied) size: longest edge capped at ANALYSIS_EDGE, never enlarged. */
export function catalogueRasterSize(size: { readonly width: number; readonly height: number }) {
  const scale = Math.min(1, ANALYSIS_EDGE / Math.max(size.width, size.height));
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
}

type PreviewPixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };

export type CatalogueRequest =
  | { readonly kind: 'snapshot'; readonly tileId: string }
  | { readonly kind: 'file'; readonly file: File }
  | { readonly kind: 'snapshot-preview'; readonly tileId: string }
  | { readonly kind: 'preview'; readonly pixels: PreviewPixels; readonly linked?: { readonly file: File; readonly originalDigest: string } };
export type CatalogueResponse = CatalogueMeasurement | Blob | null;

async function measure(request: Extract<CatalogueRequest, { kind: 'snapshot' | 'file' }>): Promise<CatalogueMeasurement | null> {
  if (request.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(request.tileId, ANALYSIS_EDGE);
    if (!fitted || Math.min(fitted.pixels.width, fitted.pixels.height) < 3) return null;
    return measureCataloguePhoto(fitted.pixels, fitted.sourceWidth, fitted.sourceHeight);
  }
  const size = await probeImageMetadataDimensionsFast(request.file);
  if (!size || size.width * size.height > 64_000_000) return null;
  const target = catalogueRasterSize(size);
  if (Math.min(target.width, target.height) < 3) return null;
  // Decode at analysis size: the probed size already has EXIF orientation applied, as the bitmap does.
  const bitmap = await createImageBitmap(request.file, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' });
  try {
    const { width, height } = target;
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return measureCataloguePhoto({ width, height, data: new Uint8Array(data.buffer) }, size.width, size.height);
  } finally { bitmap.close(); }
}

async function previewBlob({ width, height, data }: PreviewPixels): Promise<Blob | null> {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
}

export async function runCatalogueRequest(request: CatalogueRequest): Promise<CatalogueResponse> {
  if (request.kind === 'preview') {
    const { linked, pixels } = request;
    if (linked && await sha256Blob(linked.file) !== linked.originalDigest) return null;
    return previewBlob(downsamplePixelBuffer(pixels, ANALYSIS_EDGE));
  }
  if (request.kind === 'snapshot-preview') {
    const fitted = await loadProjectDocumentFittedComposite(request.tileId, ANALYSIS_EDGE);
    return fitted ? previewBlob(fitted.pixels) : null;
  }
  return measure(request);
}
