import { checkedRgba16BufferByteLength, checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { ExportMetadata, NormalizedExportMetadata } from './metadata';
import { normalizeImageDpi } from './resolution';

export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'avif' | 'tiff' | 'bmp' | 'pdf';

export interface PixelBuffer {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface EncodeOptions {
  format: ExportFormat;
  /** Explicit authoring metadata. Empty fields emit no metadata container. */
  metadata?: ExportMetadata;
  quality?: number;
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

export function exportExtension(format: ExportFormat): string {
  if (format === 'jpeg') {
    return 'jpg';
  }

  if (format === 'tiff') {
    return 'tif';
  }

  return format;
}

/**
 * The only extension spelling used for reviewed export grants and browser
 * downloads. In particular, JPEG/TIFF use their conventional short forms.
 */
export function canonicalExportFileName(name: string, format: ExportFormat): string {
  const withoutExtension = name.trim().replace(/\.(?:png|jpe?g|webp|avif|tiff?|bmp|pdf)$/i, '');
  return `${withoutExtension}.${exportExtension(format)}`;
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

let avifExportSupportProbe: Promise<boolean> | null = null;

/**
 * Detect whether the browser can encode AVIF from a canvas. Canvases silently
 * fall back to PNG for unsupported MIME types, so we encode a 1x1 canvas and
 * inspect the returned blob's type rather than trusting the requested MIME.
 * The probe result is cached for the lifetime of the page.
 */
export async function isAvifExportSupported(): Promise<boolean> {
  if (avifExportSupportProbe) {
    return avifExportSupportProbe;
  }

  avifExportSupportProbe = (async () => {
    try {
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(1, 1);
        const context = canvas.getContext('2d');

        if (!context) {
          return false;
        }

        const blob = await canvas.convertToBlob({ type: 'image/avif' });
        return blob.type === 'image/avif';
      }

      if (typeof document === 'undefined') {
        return false;
      }

      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext('2d');

      if (!context) {
        return false;
      }

      return await new Promise<boolean>((resolve) => {
        canvas.toBlob(
          (blob) => resolve(blob?.type === 'image/avif'),
          'image/avif',
        );
      });
    } catch {
      return false;
    }
  })();

  return avifExportSupportProbe;
}

async function resolveExportMetadata(
  format: ExportFormat,
  metadata: ExportMetadata | undefined,
): Promise<NormalizedExportMetadata | null> {
  if (metadata === undefined) {
    return null;
  }

  const metadataModule = await import('./metadata');
  const normalized = metadataModule.normalizeExportMetadata(metadata);
  if (normalized && !metadataModule.formatCarriesExportMetadata(format)) {
    const label = format === 'jpeg' ? 'JPEG' : format.toUpperCase();
    throw new Error(label + ' export does not carry copyright metadata.');
  }
  return normalized;
}

/**
 * The editor's documented output boundary is sRGB, so every writer that can
 * carry a profile tags its output with the same generated one. Loaded lazily so
 * the builder stays off the eager entry path.
 */
async function exportColorProfile(): Promise<Uint8Array> {
  const { srgbIccProfile } = await import('./srgbProfile');
  return srgbIccProfile();
}

async function encodeTiffExport(
  pixels: PixelBuffer,
  metadata: NormalizedExportMetadata | null,
  resolution: number | undefined,
): Promise<Uint8Array> {
  // Loaded on demand so the TIFF writer stays out of the preloaded boot set
  // (IMP19 Lane F; the `./pdf` pattern below).
  const { encodeTiff } = await import('./tiff');
  const colorProfile = await exportColorProfile();

  if (!metadata) {
    return encodeTiff(pixels, { colorProfile, resolution });
  }

  const { exportMetadataXmp } = await import('./metadata');
  return encodeTiff(pixels, {
    colorProfile,
    metadata: {
      values: metadata,
      xmp: new TextEncoder().encode(exportMetadataXmp(metadata)),
    },
    resolution,
  });
}

/**
 * Stamp the density and any authoring metadata into a blob the browser encoder
 * produced. Density is written first so the metadata splice sees the final
 * container (in particular a JFIF APP0 this may have had to insert).
 */
async function finalizeBrowserExport(
  blob: Blob,
  format: ExportFormat,
  metadata: NormalizedExportMetadata | null,
  resolution: number | undefined,
): Promise<Blob> {
  const carriesDensity = format === 'png' || format === 'jpeg';
  const density = carriesDensity && normalizeImageDpi(resolution) !== null;

  if (!metadata && !density) {
    return blob;
  }
  if (!carriesDensity) {
    throw new Error('The selected export format cannot embed copyright metadata.');
  }

  const metadataModule = await import('./metadata');
  const source = new Uint8Array(await blob.arrayBuffer());
  const withDensity = format === 'png'
    ? metadataModule.embedPngPixelDensity(source, resolution)
    : metadataModule.embedJpegPixelDensity(source, resolution);
  const bytes = !metadata
    ? withDensity
    : format === 'png'
      ? metadataModule.embedPngExportMetadata(withDensity, metadata)
      : metadataModule.embedJpegExportMetadata(withDensity, metadata);
  return new Blob([uint8ArrayToArrayBuffer(bytes)], { type: exportMimeType(format) });
}

export async function encodePixelsToBlob(pixels: PixelBuffer, options: EncodeOptions): Promise<Blob> {
  const expectedLength = checkedRgba8BufferByteLength(pixels.width, pixels.height, 'Export image');

  if (pixels.data.byteLength !== expectedLength) {
    throw new Error('Pixel buffer size does not match export dimensions.');
  }

  const metadata = await resolveExportMetadata(options.format, options.metadata);

  const flatten = options.format === 'jpeg' || options.format === 'bmp' || options.flattenAlpha === true;
  const mimeType = exportMimeType(options.format);
  const quality = options.format === 'png' ? undefined : Math.min(1, Math.max(0, options.quality ?? 0.92));
  const alpha = options.format !== 'jpeg' && !flatten;
  const scale = options.scale && options.scale > 0 ? options.scale : 1;
  const targetWidth = Math.max(1, Math.round(pixels.width * scale));
  const targetHeight = Math.max(1, Math.round(pixels.height * scale));
  const scaling = targetWidth !== pixels.width || targetHeight !== pixels.height;

  if (options.format === 'pdf' && flatten) {
    // The browser JPEG encoder prepares the final scaled, opaque raster once;
    // the PDF writer embeds those exact returned bytes without re-encoding.
    // No `resolution` is passed: the PDF page box is the authoritative physical
    // size, and a JFIF density inside the embedded stream would be ignored.
    const jpeg = await encodePixelsToBlob(pixels, {
      flattenAlpha: true,
      format: 'jpeg',
      matte: options.matte,
      quality,
      scale,
    });

    if (!(await blobMatchesExportFormat(jpeg, 'jpeg'))) {
      throw new Error('The browser could not encode the PDF image as JPEG.');
    }

    const { encodePdf } = await import('./pdf');
    const bytes = await encodePdf({
      data: new Uint8Array(await jpeg.arrayBuffer()),
      height: targetHeight,
      kind: 'jpeg',
      width: targetWidth,
    }, { colorProfile: await exportColorProfile(), metadata, resolution: options.resolution });
    return new Blob([uint8ArrayToArrayBuffer(bytes)], { type: mimeType });
  }

  const sourceData = flatten
    ? flattenAlphaForOpaqueFormat(pixels.data, options.matte ?? [255, 255, 255])
    : pixels.data;

  if ((options.format === 'tiff' || options.format === 'bmp') && !scaling) {
    const writerPixels: PixelBuffer = {
      width: pixels.width,
      height: pixels.height,
      data: new Uint8Array(sourceData),
    };
    const bytes = options.format === 'bmp'
      ? (await import('./bmp')).encodeBmp(writerPixels, { resolution: options.resolution })
      : await encodeTiffExport(writerPixels, metadata, options.resolution);
    return new Blob([uint8ArrayToArrayBuffer(bytes)], { type: mimeType });
  }

  if (options.format === 'pdf' && !scaling) {
    const { encodePdf } = await import('./pdf');
    const bytes = await encodePdf({
      kind: 'rgba',
      pixels: {
        data: new Uint8Array(sourceData),
        height: pixels.height,
        width: pixels.width,
      },
    }, { colorProfile: await exportColorProfile(), metadata, resolution: options.resolution });
    return new Blob([uint8ArrayToArrayBuffer(bytes)], { type: mimeType });
  }

  if (options.format === 'png' && alpha && !scaling) {
    // Same seam as the project writers: a 2D canvas stores premultiplied 8-bit,
    // so round-tripping straight-alpha RGB through one quantizes it by alpha —
    // up to sixteen code values at alpha 8. Nothing is being resampled on this
    // path, so the canvas was pure loss. Scaled exports still go through the
    // canvas below, where the premultiplied step is intrinsic to the resample.
    const { encodeRgba8Png } = await import('./pngWriter');

    return finalizeBrowserExport(
      new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ data: new Uint8Array(sourceData), height: pixels.height, width: pixels.width }))], { type: mimeType }),
      options.format,
      metadata,
      options.resolution,
    );
  }

  const imageData = new ImageData(new Uint8ClampedArray(sourceData), pixels.width, pixels.height);

  if (options.format === 'tiff' || options.format === 'bmp') {
    // Canvases cannot encode TIFF or BMP, so emit the selected format from our own writer.
    // The source pixels (already flattened onto the matte when required) are
    // scaled through a canvas so we hand the writer the final target buffer.
    const writerPixels = rasterizeScaledRgba8(imageData, targetWidth, targetHeight, alpha);
    const bytes = options.format === 'bmp'
      ? (await import('./bmp')).encodeBmp(writerPixels, { resolution: options.resolution })
      : await encodeTiffExport(writerPixels, metadata, options.resolution);
    return new Blob([uint8ArrayToArrayBuffer(bytes)], { type: mimeType });
  }

  if (options.format === 'pdf') {
    const { encodePdf } = await import('./pdf');
    const writerPixels = rasterizeScaledRgba8(imageData, targetWidth, targetHeight, true);
    const bytes = await encodePdf(
      { kind: 'rgba', pixels: writerPixels },
      { colorProfile: await exportColorProfile(), metadata, resolution: options.resolution },
    );
    return new Blob([uint8ArrayToArrayBuffer(bytes)], { type: mimeType });
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    const source = new OffscreenCanvas(pixels.width, pixels.height);
    const sourceContext = source.getContext('2d', { alpha });

    if (!sourceContext) {
      throw new Error('Unable to encode image: 2D canvas context is unavailable.');
    }

    sourceContext.putImageData(imageData, 0, 0);

    if (!scaling) {
      return finalizeBrowserExport(
        await source.convertToBlob({ type: mimeType, quality }),
        options.format,
        metadata,
        options.resolution,
      );
    }

    const target = new OffscreenCanvas(targetWidth, targetHeight);
    const targetContext = target.getContext('2d', { alpha });

    if (!targetContext) {
      throw new Error('Unable to encode image: 2D canvas context is unavailable.');
    }

    targetContext.imageSmoothingEnabled = true;
    targetContext.imageSmoothingQuality = 'high';
    targetContext.drawImage(source, 0, 0, targetWidth, targetHeight);
    return finalizeBrowserExport(
      await target.convertToBlob({ type: mimeType, quality }),
      options.format,
      metadata,
      options.resolution,
    );
  }

  const source = document.createElement('canvas');
  source.width = pixels.width;
  source.height = pixels.height;
  const sourceContext = source.getContext('2d', { alpha });

  if (!sourceContext) {
    throw new Error('Unable to encode image: 2D canvas context is unavailable.');
  }

  sourceContext.putImageData(imageData, 0, 0);

  let encodeCanvas = source;

  if (scaling) {
    const target = document.createElement('canvas');
    target.width = targetWidth;
    target.height = targetHeight;
    const targetContext = target.getContext('2d', { alpha });

    if (!targetContext) {
      throw new Error('Unable to encode image: 2D canvas context is unavailable.');
    }

    targetContext.imageSmoothingEnabled = true;
    targetContext.imageSmoothingQuality = 'high';
    targetContext.drawImage(source, 0, 0, targetWidth, targetHeight);
    encodeCanvas = target;
  }

  const encoded = await new Promise<Blob>((resolve, reject) => {
    encodeCanvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('The browser could not encode the image.'));
        }
      },
      mimeType,
      quality,
    );
  });
  return finalizeBrowserExport(encoded, options.format, metadata, options.resolution);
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
  /** Flatten alpha onto the matte even though TIFF carries alpha. */
  flattenAlpha?: boolean;
  /** Output matte in the u16 domain (0–65535 per channel); defaults to white. */
  matte16?: readonly [number, number, number];
  /** Authoring density in dots per inch (`Document.dpi`). */
  resolution?: number;
}

/**
 * Deep-color (16-bit) dispatch — TIFF only, native scale only (ADR 0017).
 * Deliberately separate from {@link encodePixelsToBlob}, whose contract is
 * 8-bit `Uint8Array` pixels: the deep path must never pass through canvas2d
 * or any 8-bit intermediate, so there is no scaling, no browser encoder, and
 * no quality knob here. The codec loads via `await import()` so its module
 * graph stays out of the eager entry chunk (fenced by
 * `ENTRY_FORBIDDEN_SOURCE_PREFIXES` in `scripts/check-bundle-budget.ts`).
 */
export async function encodeDeepPixelsToBlob(
  pixels: PixelBuffer16,
  options: DeepEncodeOptions = {},
): Promise<Blob> {
  const expectedLength = checkedRgba16BufferByteLength(pixels.width, pixels.height, 'Export image');

  if (pixels.data.byteLength !== expectedLength) {
    throw new Error('Pixel buffer size does not match export dimensions.');
  }

  const tiff16 = await import('./tiff16');
  const data = options.flattenAlpha === true
    ? tiff16.flattenU16AlphaForOpaqueMatte(pixels.data, options.matte16 ?? [65_535, 65_535, 65_535])
    : pixels.data;

  return tiff16.encodeDeepTiffToBlob(
    { width: pixels.width, height: pixels.height, data },
    {
      ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
      ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
    },
  );
}

/** Copy an image blob to the system clipboard. Throws if the browser lacks async-clipboard image support. */
export async function copyImageBlobToClipboard(blob: Blob): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error('Copying images to the clipboard is not supported in this browser.');
  }

  await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  let revoked = false;
  const revoke = () => {
    if (revoked) {
      return;
    }

    revoked = true;
    URL.revokeObjectURL(url);
    pendingDownloadUrls.delete(url);
  };

  registerDownloadUrl(url);
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(revoke, DOWNLOAD_URL_REVOKE_DELAY_MS);
}

export function saveTextFile(fileName: string, text: string, type = 'text/plain;charset=utf-8'): void {
  downloadBlob(new Blob([text], { type }), fileName);
}

export async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

export function uint8ArrayToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

export async function decodeBlobToImageData(blob: Blob): Promise<ImageData> {
  const source = typeof createImageBitmap === 'function'
    ? await createImageBitmap(blob, {
        colorSpaceConversion: 'none',
        imageOrientation: 'from-image',
        premultiplyAlpha: 'none',
      })
    : await loadImageElement(blob);

  try {
    const width = getImageSourceWidth(source);
    const height = getImageSourceHeight(source);
    checkedRgba8BufferByteLength(width, height, 'Decoded image');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { alpha: true });

    if (!context) {
      throw new Error('Unable to decode image data: 2D canvas context is unavailable.');
    }

    context.drawImage(source, 0, 0);
    return context.getImageData(0, 0, width, height);
  } finally {
    if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
      source.close();
    }
  }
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

/**
 * Scale an ImageData through a 2D canvas and read the result back as a packed
 * RGBA8 buffer. Used by the TIFF path, which has no canvas encoder of its own
 * to lean on for resampling.
 */
function rasterizeScaledRgba8(
  imageData: ImageData,
  targetWidth: number,
  targetHeight: number,
  alpha: boolean,
): PixelBuffer {
  if (typeof OffscreenCanvas !== 'undefined') {
    const source = new OffscreenCanvas(imageData.width, imageData.height);
    const sourceContext = source.getContext('2d', { alpha });

    if (!sourceContext) {
      throw new Error('Unable to encode image: 2D canvas context is unavailable.');
    }

    sourceContext.putImageData(imageData, 0, 0);

    const target = new OffscreenCanvas(targetWidth, targetHeight);
    const targetContext = target.getContext('2d', { alpha });

    if (!targetContext) {
      throw new Error('Unable to encode image: 2D canvas context is unavailable.');
    }

    targetContext.imageSmoothingEnabled = true;
    targetContext.imageSmoothingQuality = 'high';
    targetContext.drawImage(source, 0, 0, targetWidth, targetHeight);
    const scaled = targetContext.getImageData(0, 0, targetWidth, targetHeight);
    return { width: targetWidth, height: targetHeight, data: new Uint8Array(scaled.data) };
  }

  const source = document.createElement('canvas');
  source.width = imageData.width;
  source.height = imageData.height;
  const sourceContext = source.getContext('2d', { alpha });

  if (!sourceContext) {
    throw new Error('Unable to encode image: 2D canvas context is unavailable.');
  }

  sourceContext.putImageData(imageData, 0, 0);

  const target = document.createElement('canvas');
  target.width = targetWidth;
  target.height = targetHeight;
  const targetContext = target.getContext('2d', { alpha });

  if (!targetContext) {
    throw new Error('Unable to encode image: 2D canvas context is unavailable.');
  }

  targetContext.imageSmoothingEnabled = true;
  targetContext.imageSmoothingQuality = 'high';
  targetContext.drawImage(source, 0, 0, targetWidth, targetHeight);
  const scaled = targetContext.getImageData(0, 0, targetWidth, targetHeight);
  return { width: targetWidth, height: targetHeight, data: new Uint8Array(scaled.data) };
}

function flattenAlphaForOpaqueFormat(
  source: Uint8Array,
  matte: readonly [number, number, number],
): Uint8Array {
  const flattened = new Uint8Array(source.length);

  for (let index = 0; index < source.length; index += 4) {
    const alpha = (source[index + 3] ?? 255) / 255;
    flattened[index] = Math.round((source[index] ?? 0) * alpha + matte[0] * (1 - alpha));
    flattened[index + 1] = Math.round((source[index + 1] ?? 0) * alpha + matte[1] * (1 - alpha));
    flattened[index + 2] = Math.round((source[index + 2] ?? 0) * alpha + matte[2] * (1 - alpha));
    flattened[index + 3] = 255;
  }

  return flattened;
}

function getImageSourceWidth(source: CanvasImageSource): number {
  if (source instanceof HTMLImageElement) {
    return source.naturalWidth;
  }

  if (source instanceof HTMLVideoElement) {
    return source.videoWidth;
  }

  if ('width' in source && typeof source.width === 'number') {
    return source.width;
  }

  throw new Error('Unable to determine image width.');
}

function getImageSourceHeight(source: CanvasImageSource): number {
  if (source instanceof HTMLImageElement) {
    return source.naturalHeight;
  }

  if (source instanceof HTMLVideoElement) {
    return source.videoHeight;
  }

  if ('height' in source && typeof source.height === 'number') {
    return source.height;
  }

  throw new Error('Unable to determine image height.');
}

async function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);

  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Unable to decode image blob.'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
