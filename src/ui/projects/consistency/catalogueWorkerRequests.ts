import { uprightImageSource } from '@/lib/image/uprightImageSource';
import { downsamplePixelBuffer, loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import { probeImageMetadataDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { sha256Blob } from '@/lib/automation/core/digest';
import type { ConsistencyMeasurement } from '@/lib/library/projectConsistencyStore';
import { measureCataloguePhoto } from './catalogueMeasurement';
import { measureConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';
import type { CatalogueMeasurement } from './catalogueFindings';

const ANALYSIS_EDGE = 320;

/** Edge sharpness needs more pixels than the rest; 640 px still decodes a photo at a fraction of its size. */
const SHARPNESS_EDGE = 640;

/** The analysis raster for a probed (orientation-applied) size: longest edge capped, never enlarged. */
export function catalogueRasterSize(size: { readonly width: number; readonly height: number }, edge = ANALYSIS_EDGE) {
  const scale = Math.min(1, edge / Math.max(size.width, size.height));
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
}

type PreviewPixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };

export type CatalogueRequest =
  | { readonly kind: 'snapshot'; readonly tileId: string }
  | { readonly kind: 'file'; readonly file: File }
  /** The same photo's measurements for Check Consistency. */
  | { readonly kind: 'consistency-snapshot'; readonly tileId: string }
  | { readonly kind: 'consistency-file'; readonly file: File }
  | { readonly kind: 'snapshot-preview'; readonly tileId: string }
  | { readonly kind: 'preview'; readonly pixels: PreviewPixels; readonly linked?: { readonly file: File; readonly originalDigest: string } };
export type CatalogueResponse = CatalogueMeasurement | ConsistencyMeasurement | Blob | null;

async function measure(request: Extract<CatalogueRequest, { kind: 'snapshot' | 'file' }>): Promise<CatalogueMeasurement | null> {
  if (request.kind === 'snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(request.tileId, ANALYSIS_EDGE);
    if (!fitted || Math.min(fitted.pixels.width, fitted.pixels.height) < 3) return null;
    return measureCataloguePhoto(fitted.pixels, fitted.sourceWidth, fitted.sourceHeight);
  }
  const decoded = await decodeFile(request.file, ANALYSIS_EDGE);
  return decoded && measureCataloguePhoto(decoded.pixels, decoded.size.width, decoded.size.height);
}

async function decodeFile(file: File, edge: number) {
  const source = await uprightImageSource(file), size = 'data' in source ? source : await probeImageMetadataDimensionsFast(source);
  if (!size || size.width * size.height > 64_000_000) return null;
  const target = catalogueRasterSize(size, edge);
  if (Math.min(target.width, target.height) < 3) return null;
  // Decode at analysis size: the probed size already has EXIF orientation applied, as the bitmap does.
  const bitmap = await createImageBitmap(source, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: 'high' });
  try {
    const { width, height } = target;
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return { size: { width: size.width, height: size.height }, pixels: { width, height, data: new Uint8Array(data.buffer) } };
  } finally { bitmap.close(); }
}

async function measureConsistency(request: Extract<CatalogueRequest, { kind: 'consistency-snapshot' | 'consistency-file' }>): Promise<ConsistencyMeasurement | null> {
  let fine: PreviewPixels, size: { readonly width: number; readonly height: number };
  if (request.kind === 'consistency-snapshot') {
    const fitted = await loadProjectDocumentFittedComposite(request.tileId, SHARPNESS_EDGE);
    if (!fitted) return null;
    fine = fitted.pixels; size = { width: fitted.sourceWidth, height: fitted.sourceHeight };
  } else {
    const decoded = await decodeFile(request.file, SHARPNESS_EDGE);
    if (!decoded) return null;
    fine = decoded.pixels; size = decoded.size;
  }
  if (Math.min(fine.width, fine.height) < 24) return null;
  return measureConsistencyPhoto(fine, downsamplePixelBuffer(fine, ANALYSIS_EDGE), size.width, size.height);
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
  if (request.kind === 'consistency-snapshot' || request.kind === 'consistency-file') return measureConsistency(request);
  return measure(request);
}
