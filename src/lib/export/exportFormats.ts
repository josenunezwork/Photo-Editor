import type { AiMade } from '@/lib/aiMadeType';
import { checkedRgba16BufferByteLength, checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { Document } from '@/model/Document';

import type { ExportMetadata } from './metadata';
import type { ExportMetadataPolicy } from './exportFlowSettings';
import type { ExportPreset, ExportResize } from './exportOptions';

export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'avif' | 'tiff' | 'bmp' | 'pdf';

/** Opened-file MIME types an Export can write back in kind. AVIF stays out: its encoder is optional per browser. */
const SOURCE_TYPE_EXPORT_FORMATS: Readonly<Record<string, ExportFormat>> = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/tiff': 'tiff',
  'image/bmp': 'bmp',
};

/**
 * The format of the photo this document was opened from, or null for a canvas with no
 * recorded source. Export As in GIMP and Photoshop offers the opened file's type first: a shop
 * owner who opens a JPEG product shot expects a JPEG back, not a lossless PNG several times
 * its size. The source is the first raster layer that records one (the opened photo itself;
 * placed images come later in the stack). It lives beside `exportFileNameDraft` so the menu bar
 * reaches it without adding a module edge to the boot graph.
 */
export function sourcePhotoExportFormat(document: Pick<Document, 'layers'>): ExportFormat | null {
  for (const layer of document.layers) {
    if (layer.type !== 'raster' || !layer.sourceProvenance) continue;
    return SOURCE_TYPE_EXPORT_FORMATS[layer.sourceProvenance.original.type.toLowerCase()] ?? null;
  }
  return null;
}

/** What the export of this photo starts from: its own format, or PNG where a cutout would lose its transparency. */
export function offeredExportFormat(document: Pick<Document, 'layers'>): ExportFormat {
  const format = sourcePhotoExportFormat(document) ?? 'png';
  if (format !== 'jpeg' && format !== 'bmp') return format;
  return document.layers.some((layer) => layer.visible && (layer.blendMode === 'erase'
    || layer.effects.some((effect) => effect.enabled && effect.type === 'color-fill' && effect.params.transparent === true))) ? 'png' : format;
}

export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface EncodeOptions {
  format: ExportFormat;
  resize?: ExportResize;
  /** Fit the scaled image inside a square, preserving all content on the chosen matte. */
  squareSize?: number;
  /** Center the prepared pixels on a square canvas without resampling them. */
  padToSquare?: number;
  /** As `padToSquare`, on a canvas of exactly this size. */
  padToCanvas?: { readonly width: number; readonly height: number };
  /** Internal nested streams use their enclosing container’s profile. */
  omitColorProfile?: boolean;
  preset?: ExportPreset;
  metadataPolicy?: ExportMetadataPolicy;
  /** Explicit authoring metadata. Empty fields emit no metadata container. */
  metadata?: ExportMetadata;
  /** The picture holds pixels of an image model, and its file is to say so. Not one of the fields `metadataPolicy` rules. */
  aiMade?: AiMade;
  quality?: number;
  /**
   * Optional high-compression JPEG encoder mode (`'mozjpeg'` progressive + trellis, or
   * `'mozjpeg-baseline'` non-progressive single-scan baseline + trellis). Defaults to `'standard'`
   * so interactive exports and existing callers keep their exact bytes and latency.
   */
  jpegCompression?: 'standard' | 'mozjpeg' | 'mozjpeg-baseline';
  matte?: readonly [number, number, number];
  /** Output scale factor relative to the source pixels (1 = native). */
  scale?: number;
  /** Flatten alpha onto the matte color even for alpha-capable formats. JPEG/BMP always flatten. */
  flattenAlpha?: boolean;
  /**
   * Authoring density in dots per inch (`Document.dpi`), written into every
   * container that can carry one and used for PDF page geometry.
   *
   * `scale` resamples the pixel grid without touching the density, matching how
   * resampling works elsewhere in the editor: a 2550x3300 px document at 300 dpi
   * exported at 50% becomes 1275x1650 px on a 4.25x5.5 in page.
   */
  resolution?: number;
}

/** 16-bit-per-channel export pixels (deep color, ADR 0017). */
export interface PixelBuffer16 {
  width: number;
  height: number;
  data: Uint16Array;
}

export interface DeepEncodeOptions {
  /** Explicit authoring metadata. Empty fields emit no metadata container. */
  metadata?: ExportMetadata;
  /** As in {@link EncodeOptions}. */
  aiMade?: AiMade;
  /** Flatten alpha onto the matte even though TIFF carries alpha. */
  flattenAlpha?: boolean;
  /** Output matte in the u16 domain (0–65535 per channel); defaults to white. */
  matte16?: readonly [number, number, number];
  /** Authoring density in dots per inch (`Document.dpi`). */
  resolution?: number;
}

const DOWNLOAD_URL_REVOKE_DELAY_MS = 60_000;
const pendingDownloadUrls = new Set<string>();
let downloadUnloadHandlerRegistered = false;

export function exportMimeType(format: ExportFormat): string {
  if (format === 'jpeg') {
    return 'image/jpeg';
  }

  if (format === 'webp') {
    return 'image/webp';
  }

  if (format === 'avif') {
    return 'image/avif';
  }

  if (format === 'tiff') {
    return 'image/tiff';
  }

  if (format === 'bmp') {
    return 'image/bmp';
  }

  if (format === 'pdf') {
    return 'application/pdf';
  }

  return 'image/png';
}

/**
 * Formats an image element can render from an object URL in the browsers we
 * support. PDF and TIFF need a source-pixel fallback; treating either as an
 * image preview would show an empty frame while claiming it is the export.
 */
export function isBrowserDisplayableExportFormat(format: ExportFormat): boolean {
  return format === 'png' || format === 'jpeg' || format === 'webp' || format === 'avif' || format === 'bmp';
}

export function exportExtension(format: ExportFormat): string {
  if (format === 'jpeg') {
    return 'jpg';
  }

  if (format === 'tiff') {
    return 'tif';
  }

  return format;
}

/** Every spelling of an `ExportFormat` extension, so a typed name never ends up `photo.png.jpg`. */
const EXPORT_EXTENSION_PATTERN = /\.(?:png|jpe?g|webp|avif|tiff?|bmp|pdf)$/i;

/** The trimmed name without a trailing export-format extension. */
export function stripExportExtension(name: string): string {
  return name.trim().replace(EXPORT_EXTENSION_PATTERN, '');
}

const MAX_EXPORT_FILENAME_BYTES = 255;
/** Characters a file system cannot hold in a file name (POSIX/Windows reserved and control characters). */
const UNSAFE_EXPORT_NAME_CHARS = /[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]/g;
const EXPORT_NAME_ENCODER = new TextEncoder();

function trimExportStemToUtf8Bytes(stem: string, maxBytes: number): string {
  if (EXPORT_NAME_ENCODER.encode(stem).length <= maxBytes) return stem;
  let bytes = 0;
  let end = 0;
  for (const char of stem) {
    const next = EXPORT_NAME_ENCODER.encode(char).length;
    if (bytes + next > maxBytes) break;
    bytes += next;
    end += char.length;
  }
  return stem.slice(0, end).trimEnd();
}

/**
 * The only extension spelling used for reviewed export grants and browser
 * downloads. In particular, JPEG/TIFF use their conventional short forms.
 * Replaces characters file systems forbid and trims to the 255-byte UTF-8 limit
 * on code-point boundaries (reserving any `suffix` bytes inside the budget)
 * so long names with emoji, slashes or quotes save cleanly.
 */
export function canonicalExportFileName(name: string, format: ExportFormat, suffix = ''): string {
  const ext = `.${exportExtension(format)}`;
  const rawStem = stripExportExtension(name).replace(UNSAFE_EXPORT_NAME_CHARS, '_').replace(/\s+/g, ' ').trim() || 'Untitled';
  const cleanSuffix = suffix.replace(UNSAFE_EXPORT_NAME_CHARS, '_').replace(/\s+/g, ' ').trimEnd();
  const budget = MAX_EXPORT_FILENAME_BYTES - EXPORT_NAME_ENCODER.encode(ext).length;
  const suffixBytes = EXPORT_NAME_ENCODER.encode(cleanSuffix).length;
  const fitted = suffixBytes < budget
    ? `${trimExportStemToUtf8Bytes(rawStem, budget - suffixBytes)}${cleanSuffix}`
    : trimExportStemToUtf8Bytes(cleanSuffix, budget);
  const base = fitted.trim() || 'Untitled';
  return `${base}${ext}`;
}

export function exportFileNameDraft(documentName: string, format: ExportFormat): string {
  return canonicalExportFileName(documentName.trim() || 'Untitled', format);
}

function bytesStartWith(bytes: Uint8Array, expected: readonly number[]): boolean {
  return expected.every((value, index) => bytes[index] === value);
}

/**
 * Confirms both the MIME declaration and the container signature. Browser
 * canvas APIs may silently fall back to PNG, so checking only the requested
 * MIME (or filename) would make an incorrect receipt possible.
 */
export async function blobMatchesExportFormat(blob: Blob, format: ExportFormat): Promise<boolean> {
  if (blob.type.toLowerCase() !== exportMimeType(format)) return false;
  const bytes = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  if (format === 'png') return bytesStartWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (format === 'jpeg') return bytesStartWith(bytes, [0xff, 0xd8, 0xff]);
  if (format === 'webp') return bytesStartWith(bytes, [0x52, 0x49, 0x46, 0x46]) && bytesStartWith(bytes.slice(8), [0x57, 0x45, 0x42, 0x50]);
  if (format === 'bmp') return bytesStartWith(bytes, [0x42, 0x4d]);
  if (format === 'pdf') return bytesStartWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]);
  if (format === 'tiff') {
    return bytesStartWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || bytesStartWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])
      || bytesStartWith(bytes, [0x49, 0x49, 0x2b, 0x00]) || bytesStartWith(bytes, [0x4d, 0x4d, 0x00, 0x2b]);
  }
  // ISO BMFF: locate a compatible AVIF brand in the initial ftyp box.
  if (!bytesStartWith(bytes.slice(4), [0x66, 0x74, 0x79, 0x70])) return false;
  for (let offset = 8; offset + 3 < bytes.length; offset += 4) {
    const brand = String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
    if (brand === 'avif' || brand === 'avis') return true;
  }
  return false;
}

/** Detect whether the browser can encode AVIF from a canvas. */
export async function isAvifExportSupported(): Promise<boolean> {
  try {
    const encoders = await import('./exportEncoders');
    return await encoders.isAvifExportSupported();
  } catch {
    return false;
  }
}

/** Owned readback buffers may transfer; borrowed pixels remain available to their caller. */
export async function encodePixelsToBlob(pixels: PixelBuffer, options: EncodeOptions, transferOwnedPixels = false, signal?: AbortSignal): Promise<Blob> {
  const width = pixels.width;
  const height = pixels.height;
  const data = pixels.data;
  const expectedLength = checkedRgba8BufferByteLength(width, height, 'Export image');

  if (data.byteLength !== expectedLength) {
    throw new Error('Pixel buffer size does not match export dimensions.');
  }

  const matte = options.matte;
  const capturedOptions: EncodeOptions = {
    format: options.format,
    resize: options.resize,
    squareSize: options.squareSize,
    padToSquare: options.padToSquare,
    padToCanvas: options.padToCanvas ? { width: options.padToCanvas.width, height: options.padToCanvas.height } : undefined,
    omitColorProfile: options.omitColorProfile,
    preset: options.preset,
    metadataPolicy: options.metadataPolicy,
    metadata: options.metadata,
    aiMade: options.aiMade,
    flattenAlpha: options.flattenAlpha,
    quality: options.quality,
    jpegCompression: options.jpegCompression,
    matte: matte ? [matte[0], matte[1], matte[2]] : undefined,
    scale: options.scale,
    resolution: options.resolution,
  };
  if (typeof Worker !== 'undefined' && typeof window !== 'undefined') {
    const { encodeInWorker, encodeCancelableInWorker } = await import('./encoderWorker');
    return signal ? encodeCancelableInWorker({ width, height, data }, capturedOptions, signal, transferOwnedPixels)
      : encodeInWorker({ width, height, data }, capturedOptions, transferOwnedPixels);
  }
  const encoders = await import('./exportEncoders');
  // No MozJPEG here: high-compression JPEG runs in exportEncode.worker.ts, which registers it (mozjpegRegister.ts).
  // Importing it from this shared file would inline the glue into every IIFE worker that reaches encode.ts.
  return encoders.encodePixelsToBlob({ width, height, data }, capturedOptions);
}

/**
 * Deep-color (16-bit) dispatch — TIFF only, native scale only (ADR 0017).
 * Deliberately separate from {@link encodePixelsToBlob}, whose contract is
 * 8-bit `Uint8Array` pixels: the deep path must never pass through canvas2d
 * or any 8-bit intermediate, so there is no scaling, no browser encoder, and
 * no quality knob here. The implementation loads on first use so its module
 * graph stays out of the eager entry chunk.
 */
export async function encodeDeepPixelsToBlob(
  pixels: PixelBuffer16,
  options: DeepEncodeOptions = {},
  signal?: AbortSignal,
): Promise<Blob> {
  const width = pixels.width;
  const height = pixels.height;
  const data = pixels.data;
  const expectedLength = checkedRgba16BufferByteLength(width, height, 'Export image');

  if (data.byteLength !== expectedLength) {
    throw new Error('Pixel buffer size does not match export dimensions.');
  }

  const matte16 = options.matte16;
  const capturedOptions: DeepEncodeOptions = {
    flattenAlpha: options.flattenAlpha,
    matte16: matte16 ? [matte16[0], matte16[1], matte16[2]] : undefined,
    metadata: options.metadata,
    aiMade: options.aiMade,
    resolution: options.resolution,
  };
  if (typeof Worker !== 'undefined' && typeof window !== 'undefined') {
    const { encodeDeepInWorker } = await import('./encoderWorker');
    return encodeDeepInWorker({ width, height, data }, capturedOptions, signal);
  }
  const encoders = await import('./exportEncoders');
  return encoders.encodeDeepPixelsToBlob(
    { width, height, data },
    capturedOptions,
  );
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const anchor = document.createElement('a');
  const url = URL.createObjectURL(blob);
  let revoked = false;
  const revoke = () => {
    if (revoked) {
      return;
    }

    revoked = true;
    URL.revokeObjectURL(url);
    pendingDownloadUrls.delete(url);
  };

  try {
    registerDownloadUrl(url);
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    document.body.append(anchor);
    anchor.click();
  } catch (error) {
    revoke();
    throw error;
  } finally {
    anchor.remove();
  }
  window.setTimeout(revoke, DOWNLOAD_URL_REVOKE_DELAY_MS);
}

export function saveTextFile(fileName: string, text: string, type = 'text/plain;charset=utf-8'): void {
  downloadBlob(new Blob([text], { type }), fileName);
}

export function uint8ArrayToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

export async function decodeBlobToImageData(blob: Blob, options?: Pick<ImageBitmapOptions, 'colorSpaceConversion'>): Promise<ImageData> {
  const encoders = await import('./exportEncoders');
  return encoders.decodeBlobToImageData(blob, options);
}

export function maskDataToPixels(width: number, height: number, data: Float32Array): PixelBuffer {
  const byteLength = checkedRgba8BufferByteLength(width, height, 'Mask image');
  const pixels = new Uint8Array(byteLength);

  for (let index = 0; index < data.length; index += 1) {
    const value = Math.round(Math.min(1, Math.max(0, data[index] ?? 0)) * 255);
    const offset = index * 4;
    pixels[offset] = value;
    pixels[offset + 1] = value;
    pixels[offset + 2] = value;
    pixels[offset + 3] = 255;
  }

  return { width, height, data: pixels };
}

function registerDownloadUrl(url: string): void {
  pendingDownloadUrls.add(url);

  if (downloadUnloadHandlerRegistered) {
    return;
  }

  downloadUnloadHandlerRegistered = true;
  window.addEventListener('beforeunload', revokePendingDownloadUrls);
}

function revokePendingDownloadUrls(): void {
  for (const url of pendingDownloadUrls) {
    URL.revokeObjectURL(url);
  }

  pendingDownloadUrls.clear();
}

export function imageDataToMask(imageData: ImageData): Float32Array {
  const mask = new Float32Array(imageData.width * imageData.height);

  for (let index = 0; index < mask.length; index += 1) {
    const offset = index * 4;
    mask[index] = (imageData.data[offset] ?? 0) / 255;
  }

  return mask;
}
