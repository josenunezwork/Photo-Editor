import type { PixelBuffer } from '@/lib/export/exportFormats';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { FOREIGN_IMAGE_SNIFF_BYTES, sniffForeignImageFile } from '@/lib/image/foreignImageFormat';
import { jpegFileWithXmpOrientation } from '@/lib/image/jpegXmpOrientation';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { hasProjectFileExtension } from '@/lib/project/projectFileKinds';
import { readGridDerivative, writeGridDerivative } from './projectGridDerivativeStore';
import type { SharpGridThumbnailResult } from './projectGridThumbnails';
import type { ProjectThumbnailRequest } from './projectThumbnailWorkerClient';
import {
  fitsLibraryThumbnailBudget,
  isBoundedLocalLibraryThumbnail,
  isLocalLibraryImageDataUrl,
  MAX_RENDERED_GRID_THUMBNAIL_EDGE,
} from './thumbnailBudget';

const OPEN_RASTER_MERGED_IMAGE_PATH = 'mergedimage.png';

interface ScaledFrame {
  readonly displayWidth: number;
  readonly displayHeight: number;
  /** EXIF orientation carried on the frame; `drawImage` applies both (verified in bulkIngestRead.ts). */
  readonly rotation?: number;
  readonly flip?: boolean;
  close(): void;
}

interface ScaledFrameDecoder {
  decode(): Promise<{ image: ScaledFrame }>;
  close(): void;
}

type ScaledFrameDecoderConstructor = new (init: {
  data: ReadableStream<Uint8Array>;
  type: 'image/jpeg';
  desiredWidth: number;
  desiredHeight: number;
  colorSpaceConversion: 'default';
  preferAnimation: false;
}) => ScaledFrameDecoder;

type DirectFileDecode =
  | { readonly handled: true; readonly canvas: OffscreenCanvas | null }
  | { readonly handled: false };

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
    canvas = await renderFileToCanvas(file, width, height, request.edge);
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
      context.imageSmoothingQuality = 'high';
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

function canvasFromPixelBuffer(pixels: PixelBuffer): OffscreenCanvas | null {
  const { width, height, data } = pixels;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas;
}

/** The stored composite fitted to the largest grid edge, through the alpha-weighted fitting math. */
async function fitStoredComposite(tileDocumentId: string): Promise<OffscreenCanvas | null> {
  const { loadSnapshotFittedComposite } = await import('./projectSnapshotCompositeRead');
  const fitted = await loadSnapshotFittedComposite(tileDocumentId, MAX_RENDERED_GRID_THUMBNAIL_EDGE);
  return fitted ? canvasFromPixelBuffer(fitted.pixels) : null;
}

async function readFileHead(file: File, maxBytes: number): Promise<Uint8Array> {
  if (typeof file.slice !== 'function') return new Uint8Array(0);
  return new Uint8Array(await file.slice(0, maxBytes).arrayBuffer());
}

/**
 * Decodes a linked file straight to an edge-fitted canvas inside the thumbnail worker:
 * non-browser formats (TIFF, HEIC, PSD/PSB, ORA, GIMPshop) decode and downsample directly without a
 * full-size PNG round-trip; JPEGs try DCT-scaled `ImageDecoder` before `createImageBitmap`.
 */
async function renderFileToCanvas(
  file: File,
  width: number,
  height: number,
  edge: number,
): Promise<OffscreenCanvas | null> {
  const targetEdge = Math.max(1, Math.ceil(edge));
  const head = await readFileHead(file, FOREIGN_IMAGE_SNIFF_BYTES);
  const direct = await decodeDirectFileToCanvas(file, head, targetEdge);
  if (direct.handled) return direct.canvas;

  const isJpeg = head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  // Browsers ignore XMP-only orientation; normalize header bytes so DCT decode and fallback match open.
  const browserFile = isJpeg ? await jpegFileWithXmpOrientation(file) : file;
  const scale = Math.min(1, edge / Math.max(1, width, height));
  const resizeWidth = Math.max(1, Math.ceil(width * scale));
  const resizeHeight = Math.max(1, Math.ceil(height * scale));
  if (isJpeg) {
    const scaled = await decodeScaledJpegCanvas(browserFile, width, height, resizeWidth, resizeHeight);
    if (scaled) return scaled;
  }
  const bitmap = await createImageBitmap(browserFile, {
    resizeWidth,
    resizeHeight,
    resizeQuality: 'high',
  });
  try {
    return canvasFromBitmap(bitmap);
  } finally {
    bitmap.close();
  }
}

/**
 * Decodes formats Chromium cannot open directly (`TIFF`, `HEIC`, camera RAW, `.psd`/`.psb`, `.gimpshop`, `.ora`)
 * via dynamic imports so their codecs load only when such a file is rendered, and downsamples straight
 * to `targetEdge` with `downsamplePixelBuffer`.
 */
async function decodeDirectFileToCanvas(
  file: File,
  head: Uint8Array,
  targetEdge: number,
): Promise<DirectFileDecode> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.psd') || lower.endsWith('.psb')) {
    const [{ loadPhotoshop }, { initializeCanvas }] = await Promise.all([
      import('@/lib/project/photoshopLoader'),
      import('ag-psd'),
    ]);
    // ag-psd only auto-initializes when `document` exists; inside a Web Worker, register OffscreenCanvas / ImageData.
    if (typeof document === 'undefined') {
      initializeCanvas(
        (w, h) => new OffscreenCanvas(w, h) as unknown as HTMLCanvasElement,
        (w, h) => new ImageData(new Uint8ClampedArray(w * h * 4), w, h),
      );
    }
    const { readPhotoshopHandleSummary } = await loadPhotoshop();
    const summary = await readPhotoshopHandleSummary(file);
    const composite = summary.composite;
    return {
      handled: true,
      canvas: composite ? canvasFromPixelBuffer(downsamplePixelBuffer(composite, targetEdge)) : null,
    };
  }
  if (hasProjectFileExtension(lower)) {
    const { parseGimpshopProject } = await import('@/lib/project/gimpshop');
    const parsed = await parseGimpshopProject(file);
    const compositeBytes = parsed.compositeAsset ? parsed.files[parsed.compositeAsset] : undefined;
    if (!compositeBytes) return { handled: true, canvas: null };
    const { decodeRgba8Png } = await import('@/lib/image/pngDecoder');
    const pixels = await decodeRgba8Png(compositeBytes);
    return { handled: true, canvas: canvasFromPixelBuffer(downsamplePixelBuffer(pixels, targetEdge)) };
  }
  if (lower.endsWith('.ora')) {
    const { parseOpenRasterFile } = await import('@/lib/project/openRaster');
    const parsed = await parseOpenRasterFile(file);
    const mergedBytes = parsed.files[OPEN_RASTER_MERGED_IMAGE_PATH];
    if (!mergedBytes) return { handled: true, canvas: null };
    return { handled: true, canvas: await decodeInterchangePngToCanvas(mergedBytes, targetEdge) };
  }
  const foreign = await sniffForeignImageFile(file);
  if (foreign === 'raw' || foreign === 'turned-webp') {
    const { decodeForeignImageToSrgbPixels } = await import('@/lib/image/foreignImageDecode');
    return { handled: true, canvas: canvasFromPixelBuffer(downsamplePixelBuffer(await decodeForeignImageToSrgbPixels(file), targetEdge)) };
  }
  if (isTiffSignature(head)) {
    const { decodeTiff } = await import('@/lib/image/tiffDecoder');
    const { width, height, data } = decodeTiff(new Uint8Array(await file.arrayBuffer()));
    return { handled: true, canvas: canvasFromPixelBuffer(downsamplePixelBuffer({ width, height, data }, targetEdge)) };
  }
  if (foreign === 'heic') {
    return { handled: true, canvas: await decodeHeicToCanvas(file, targetEdge) };
  }
  return { handled: false };
}

async function decodeInterchangePngToCanvas(bytes: Uint8Array, targetEdge: number): Promise<OffscreenCanvas | null> {
  const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('@/lib/image/pngDecoder');
  if (canDecodePngWithoutColorConversion(bytes)) {
    const pixels = await decodePngPixels(bytes);
    return canvasFromPixelBuffer(downsamplePixelBuffer(pixels, targetEdge));
  }
  if (typeof createImageBitmap !== 'function') return null;
  const blob = new Blob([bytes.slice()], { type: 'image/png' });
  const natural = await probeImageDimensionsFast(blob);
  const options = natural && Math.max(natural.width, natural.height) > targetEdge
    ? (() => {
      const scale = targetEdge / Math.max(natural.width, natural.height);
      return {
        resizeWidth: Math.max(1, Math.round(natural.width * scale)),
        resizeHeight: Math.max(1, Math.round(natural.height * scale)),
        resizeQuality: 'high' as const,
      };
    })()
    : undefined;
  const bitmap = await createImageBitmap(blob, options);
  let canvas = null as OffscreenCanvas | null;
  try {
    canvas = canvasFromBitmap(bitmap);
  } finally {
    bitmap.close();
  }
  return canvas ? resizedToEdge(canvas, targetEdge) : null;
}

async function decodeHeicToCanvas(file: File, targetEdge: number): Promise<OffscreenCanvas | null> {
  const { decodeHeic } = await import('@/lib/image/foreignImageDecode');
  const decoded = await decodeHeic(new Uint8Array(await file.arrayBuffer()));
  const pixels: PixelBuffer = { width: decoded.width, height: decoded.height, data: decoded.data };
  if (decoded.iccProfile) {
    const { createSrgbConverter, resolveTiffProfile } = await import('@/lib/image/tiffIcc');
    const resolved = resolveTiffProfile(decoded.iccProfile, 'rgb');
    if (resolved.status === 'applied' && resolved.profile) {
      createSrgbConverter(resolved.profile, 255, false).convertRgba8(
        pixels.data,
        0,
        4,
        pixels.width * pixels.height,
        pixels.data,
        0,
      );
    } else if (resolved.status === 'ignored') {
      // Non-matrix/TRC (e.g. LUT-based) ICC profile: downsample first so any browser PNG
      // colour-conversion round-trip only touches <= targetEdge pixels, never full size.
      const fitted = downsamplePixelBuffer(pixels, targetEdge);
      return await convertSmallTaggedPixelsToCanvas(fitted, decoded.iccProfile) ?? canvasFromPixelBuffer(fitted);
    }
  }
  return canvasFromPixelBuffer(downsamplePixelBuffer(pixels, targetEdge));
}

async function convertSmallTaggedPixelsToCanvas(
  pixels: PixelBuffer,
  iccProfile: Uint8Array,
): Promise<OffscreenCanvas | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const [{ encodeRgba8Png }, { embedPngIccProfile }] = await Promise.all([
      import('@/lib/export/pngWriter'),
      import('@/lib/export/metadata'),
    ]);
    const tagged = await embedPngIccProfile(encodeRgba8Png(pixels, { level: 1 }), iccProfile, 'Source ICC');
    const bitmap = await createImageBitmap(new Blob([tagged as Uint8Array<ArrayBuffer>], { type: 'image/png' }), {
      colorSpaceConversion: 'default',
      premultiplyAlpha: 'none',
    });
    try {
      const canvas = new OffscreenCanvas(pixels.width, pixels.height);
      const context = canvas.getContext('2d', { colorSpace: 'srgb', alpha: true });
      if (!context) return null;
      context.drawImage(bitmap, 0, 0, pixels.width, pixels.height);
      return canvas;
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

/**
 * DCT-scaled JPEG decode via `ImageDecoder` (1/2 to 1/8 resolution), mirroring `bulkIngestRead.ts`.
 * Returns `null` whenever the browser lacks `ImageDecoder`, the photo does not need reduction, or the
 * decoded frame lacks orientation metadata or disagrees with the probed aspect/size.
 */
async function decodeScaledJpegCanvas(
  file: File,
  width: number,
  height: number,
  targetWidth: number,
  targetHeight: number,
): Promise<OffscreenCanvas | null> {
  const Decoder = (globalThis as { ImageDecoder?: ScaledFrameDecoderConstructor }).ImageDecoder;
  if (!Decoder || typeof file.stream !== 'function') return null;
  const natural = await probeImageDimensionsFast(file);
  if (!natural || Math.max(natural.width, natural.height) <= Math.max(targetWidth, targetHeight)) return null;
  const aspect = natural.width / natural.height;
  if (Math.abs(width / height - aspect) > aspect * 0.05) return null;

  let decoder = null as ScaledFrameDecoder | null;
  let bitmap = null as ImageBitmap | null;
  let frameCanvas = null as OffscreenCanvas | null;
  try {
    decoder = new Decoder({
      data: file.stream(),
      type: 'image/jpeg',
      desiredWidth: targetWidth,
      desiredHeight: targetHeight,
      colorSpaceConversion: 'default',
      preferAnimation: false,
    });
    const { image } = await decoder.decode();
    try {
      // Reject frames whose browser omits orientation metadata (risk of drawing a flipped/rotated photo as stored)
      // or whose decoded shape disagrees with the probed JPEG header (same guard as `decodeScaledJpegThumbnail` in bulkIngestRead.ts).
      if (typeof image.rotation !== 'number' || typeof image.flip !== 'boolean') return null;
      if (!(image.displayWidth > 0 && image.displayHeight > 0)) return null;
      if (Math.abs(image.displayWidth / image.displayHeight - aspect) > aspect * 0.05) return null;
      if (image.displayWidth < targetWidth || image.displayHeight < targetHeight) return null;
      frameCanvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      const context = frameCanvas.getContext('2d');
      if (!context) return null;
      context.drawImage(image as unknown as CanvasImageSource, 0, 0, image.displayWidth, image.displayHeight);
    } finally {
      image.close();
    }
    if (frameCanvas.width === targetWidth && frameCanvas.height === targetHeight) {
      const exact = frameCanvas;
      frameCanvas = null;
      return exact;
    }
    bitmap = await createImageBitmap(frameCanvas, {
      premultiplyAlpha: 'none',
      resizeWidth: targetWidth,
      resizeHeight: targetHeight,
      resizeQuality: 'high',
    });
    return canvasFromBitmap(bitmap);
  } catch {
    return null;
  } finally {
    bitmap?.close();
    decoder?.close();
    if (frameCanvas) frameCanvas.width = 0;
  }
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
