import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { EXPORT_DELIVERY_COPY } from './exportDeliveryCopy';
import type { NormalizedExportMetadata } from './metadata';
import { exportOutputDimensions, resolveExportOptions } from './exportOptions';
import type { EncodePdfOptions } from './pdf';
import { MAX_WEBP_DIMENSION, normalizeImageDpi } from './resolution';
import {
  blobMatchesExportFormat,
  exportMimeType,
  type DeepEncodeOptions,
  type EncodeOptions,
  type ExportFormat,
  type PixelBuffer,
  type PixelBuffer16,
} from './exportFormats';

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

/** A typed field the format cannot carry is refused; the AI mark is left out there, and Export says so beforehand. */
async function resolveExportMetadata(
  { aiMade, format, metadata }: EncodeOptions,
): Promise<NormalizedExportMetadata | null> {
  if (metadata === undefined && aiMade === undefined) {
    return null;
  }

  const metadataModule = await import('./metadata');
  if (metadataModule.exportMetadataHasValues(metadata) && !metadataModule.formatCarriesExportMetadata(format)) {
    const label = format === 'jpeg' ? 'JPEG' : format.toUpperCase();
    throw new Error(label + ' export does not carry copyright metadata.');
  }
  return metadataModule.fileMetadata(metadata, metadataModule.formatCarriesAiMark(format) ? aiMade : undefined);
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

/** What a PDF says of itself. Its information dictionary has no field for the AI mark: with one, the same facts also stand in an XMP packet. */
async function pdfExportOptions(metadata: NormalizedExportMetadata | null, resolution: number | undefined): Promise<EncodePdfOptions> {
  const xmp = metadata?.aiMade ? new TextEncoder().encode((await import('./metadata')).exportMetadataXmp(metadata)) : null;
  return { colorProfile: await exportColorProfile(), metadata, resolution, xmp };
}

/**
 * Stamp the density and any authoring metadata into the encoded raster.
 * Density is written first so the metadata splice sees the final
 * container (in particular a JFIF APP0 this may have had to insert).
 */
async function finalizeRasterExport(
  blob: Blob,
  format: ExportFormat,
  metadata: NormalizedExportMetadata | null,
  resolution: number | undefined,
  omitColorProfile = false,
): Promise<Blob> {
  const carriesDensity = format === 'png' || format === 'jpeg';
  const density = carriesDensity && normalizeImageDpi(resolution) !== null;

  const profile = !omitColorProfile && (format === 'jpeg' || format === 'png' || format === 'webp');
  if (!metadata && !density && !profile) {
    return blob;
  }
  if (!carriesDensity && format !== 'webp' && metadata) {
    throw new Error('The selected export format cannot embed copyright metadata.');
  }

  const metadataModule = await import('./metadata');
  const tag = async (source: Uint8Array): Promise<Uint8Array> => {
    const withDensity = !carriesDensity ? source : format === 'png'
      ? metadataModule.embedPngPixelDensity(source, resolution)
      : metadataModule.embedJpegPixelDensity(source, resolution);
    const bytes = !metadata
      ? withDensity
      : format === 'png'
        ? metadataModule.embedPngExportMetadata(withDensity, metadata)
        : metadataModule.embedJpegExportMetadata(withDensity, metadata);
    return profile ? await metadataModule.embedExportSrgbProfile(bytes, format as 'jpeg' | 'png' | 'webp') : bytes;
  };
  if (format === 'jpeg') {
    const spliced = await metadataModule.spliceJpegHeader(blob, exportMimeType(format), tag);
    if (spliced) return spliced;
  }
  const source = new Uint8Array(await blob.arrayBuffer());
  if (format === 'webp') {
    const { srgbIccProfile } = await import('./srgbProfile');
    return new Blob(metadataModule.webpSrgbProfileParts(source, srgbIccProfile(), metadata) as BlobPart[], { type: exportMimeType(format) });
  }
  return new Blob([await tag(source) as BlobPart], { type: exportMimeType(format) });
}

/**
 * The writer's own PNG bytes with density, metadata and profile spliced in a single pass: the Blob
 * is the only copy of the finished file. Any other shape takes the chained embeds, same bytes.
 */
async function finalizePngExport(
  bytes: Uint8Array,
  metadata: NormalizedExportMetadata | null,
  resolution: number | undefined,
  omitColorProfile = false,
): Promise<Blob> {
  const type = exportMimeType('png');
  const profile = !omitColorProfile;
  if (!metadata && !profile && normalizeImageDpi(resolution) === null) return new Blob([bytes as BlobPart], { type });
  const metadataModule = await import('./metadata');
  const parts = await metadataModule.pngExportBlobParts(bytes, { resolution, metadata, profile });
  if (parts) return new Blob(parts as BlobPart[], { type });
  return finalizeRasterExport(new Blob([bytes as BlobPart], { type }), 'png', metadata, resolution, omitColorProfile);
}

type MozjpegEncoderFn = (
  data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number, mode: 'progressive' | 'baseline',
) => Promise<Uint8Array | null>;
let mozjpegEncoder = null as MozjpegEncoderFn | null;
/** Called once by `mozjpegRegister.ts`; passing null restores the standard-encoder-only path. */
export function setMozjpegEncoder(encoder: MozjpegEncoderFn | null): void { mozjpegEncoder = encoder; }

type WebpEncoderFn = (data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number) => Promise<Uint8Array>;
let webpEncoder = null as WebpEncoderFn | null;
/** Called once by the export worker, whose own import of `webpEncode.ts` waits until this is first used; null leaves WebP to the canvas alone. */
export function setWebpEncoder(encoder: WebpEncoderFn | null): void { webpEncoder = encoder; }

let canvasWebp = null as Promise<boolean> | null;
/**
 * False in Safari, whose canvas hands back a PNG when asked for a WebP. One pixel is asked once, so that a large photo is
 * not first written as a PNG for nothing. Without an encoder of its own to turn to, a caller just tries the canvas.
 */
function canvasWritesWebp(): Promise<boolean> {
  if (!webpEncoder) return Promise.resolve(true);
  return canvasWebp ??= encodeBrowserRaster({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) }, 'image/webp', 0.8, false)
    .then((blob) => blobMatchesExportFormat(blob, 'webp'), () => false);
}

export async function encodePixelsToBlob(pixels: PixelBuffer, options: EncodeOptions): Promise<Blob> {
  options = resolveExportOptions(pixels, options);
  const dimensions = exportOutputDimensions(pixels.width, pixels.height, options);
  if (dimensions.width !== pixels.width || dimensions.height !== pixels.height) {
    const { preloadExportResizeWasm, resizeExportPixels } = await import('./resize');
    await preloadExportResizeWasm();
    pixels = resizeExportPixels(pixels, dimensions.width, dimensions.height);
    options = { ...options, resize: undefined, scale: 1 };
  }
  const flatten = options.format === 'jpeg' || options.format === 'bmp' || options.flattenAlpha === true;
  if (options.squareSize !== undefined) {
    // Formats that keep alpha get transparent bars; flattening formats get matte bars.
    const { preloadExportResizeWasm, squareExportPixels } = await import('./resize');
    if (Number.isSafeInteger(options.squareSize) && options.squareSize >= 1 && options.squareSize <= 32768
      && Math.max(pixels.width, pixels.height) !== options.squareSize) {
      await preloadExportResizeWasm();
    }
    pixels = squareExportPixels(pixels, options.squareSize, flatten ? options.matte ?? [255, 255, 255] : undefined);
  }
  if (options.padToSquare !== undefined) {
    const { padExportPixelsToSquare } = await import('./resize');
    pixels = padExportPixelsToSquare(pixels, options.padToSquare, flatten ? options.matte ?? [255, 255, 255] : undefined);
  }
  if (options.padToCanvas !== undefined) {
    const { padExportPixelsToCanvas } = await import('./resize');
    pixels = padExportPixelsToCanvas(pixels, options.padToCanvas, flatten ? options.matte ?? [255, 255, 255] : undefined);
  }
  const metadata = await resolveExportMetadata(options);
  const mimeType = exportMimeType(options.format);
  const quality = options.format === 'png' ? undefined : Math.min(1, Math.max(0, options.quality ?? 0.92));
  const alpha = options.format !== 'jpeg' && !flatten;
  const sourceData = flatten
    ? flattenAlphaForOpaqueFormat(pixels.data, options.matte ?? [255, 255, 255])
    : pixels.data;

  if (options.format === 'pdf' && flatten) {
    // The PDF page box owns physical size. Embed the browser's JPEG stream
    // directly so the standalone JPEG export policy cannot change PDF bytes.
    const jpeg = await encodeBrowserRaster({ ...pixels, data: sourceData }, 'image/jpeg', quality, false);

    if (!(await blobMatchesExportFormat(jpeg, 'jpeg'))) {
      throw new Error('The browser could not encode the PDF image as JPEG.');
    }

    const { encodePdf } = await import('./pdf');
    const bytes = await encodePdf({
      data: new Uint8Array(await jpeg.arrayBuffer()),
      height: pixels.height,
      kind: 'jpeg',
      width: pixels.width,
    }, await pdfExportOptions(metadata, options.resolution));
    return new Blob([bytes as BlobPart], { type: mimeType });
  }

  if (options.format === 'tiff' || options.format === 'bmp') {
    const writerPixels: PixelBuffer = {
      width: pixels.width,
      height: pixels.height,
      data: sourceData,
    };
    const bytes = options.format === 'bmp'
      ? (await import('./bmp')).encodeBmp(writerPixels, { resolution: options.resolution })
      : await encodeTiffExport(writerPixels, metadata, options.resolution);
    return new Blob([bytes as BlobPart], { type: mimeType });
  }

  if (options.format === 'pdf') {
    const { encodePdf } = await import('./pdf');
    const bytes = await encodePdf({
      kind: 'rgba',
      pixels: {
        data: sourceData,
        height: pixels.height,
        width: pixels.width,
      },
    }, await pdfExportOptions(metadata, options.resolution));
    return new Blob([bytes as BlobPart], { type: mimeType });
  }

  if (options.format === 'png') {
    // Same seam as the project writers: a 2D canvas stores premultiplied 8-bit,
    // so round-tripping straight-alpha RGB through one quantizes it by alpha —
    // up to sixteen code values at alpha 8. Nothing is being resampled on this
    // path, so the canvas was pure loss. Resizing uses a linear-light,
    // alpha-aware resampler before this native-size writer.
    const { encodeRgba8PngFastBytes } = await import('./pngWriter');
    // The pinned png-wasm encoder writes the same pixels faster and smaller; any failure keeps the JS writer.
    const { encodePngWasm, PNG_WASM_CLIPBOARD_MODE, PNG_WASM_EXPORT_MODE } = await import('./pngWasmEncode');
    const wasmBytes = await encodePngWasm(sourceData, pixels.width, pixels.height, options.quickPng ? PNG_WASM_CLIPBOARD_MODE : PNG_WASM_EXPORT_MODE);
    return finalizePngExport(
      wasmBytes ?? encodeRgba8PngFastBytes({ data: sourceData, height: pixels.height, width: pixels.width }),
      metadata, options.resolution, options.omitColorProfile,
    );
  }

  const raster = { ...pixels, data: sourceData };
  let encoded: Blob;
  const useMozjpeg = options.format === 'jpeg'
    && (options.jpegCompression === 'mozjpeg' || options.jpegCompression === 'mozjpeg-baseline');
  let mozjpegBytes = null as Uint8Array | null;
  if (useMozjpeg && quality !== undefined) {
    // The encoder is registered by the one caller that ships it (see mozjpegRegister.ts), never imported here:
    // a dynamic import in this file would inline the glue into every IIFE worker that reaches exportEncoders.ts.
    // No registration, a load failure, a digest mismatch or a trap return null, so the standard encoders below stay the fallback.
    const mozMode = options.jpegCompression === 'mozjpeg-baseline' ? 'baseline' : 'progressive';
    mozjpegBytes = await mozjpegEncoder?.(raster.data, raster.width, raster.height, Math.round(quality * 100), mozMode) ?? null;
  }
  if (mozjpegBytes) {
    encoded = new Blob([mozjpegBytes as BlobPart], { type: mimeType });
  } else if (options.format === 'jpeg' && quality !== undefined && quality >= 0.90) {
    // Browser JPEG quality does not control chroma sampling. The full-chroma
    // writer preserves colored detail at high quality; lower settings favor size.
    // The pinned WASM encoder (the CLI's, same mode) writes it about 2x faster; jpeg-js
    // writes it when the module is unavailable, fails to load, or traps.
    const jpegQuality = Math.round(quality * 100);
    const { encodeJpegWasm } = await import('./jpegWasmEncode');
    const fast = await encodeJpegWasm(raster.data, raster.width, raster.height, jpegQuality);
    if (fast) {
      encoded = new Blob([fast as BlobPart], { type: mimeType });
    } else {
      const { default: encodeJpeg } = await import('jpeg-js/lib/encoder.js');
      const { data } = encodeJpeg(raster, jpegQuality);
      encoded = new Blob([data as BlobPart], { type: mimeType });
    }
  } else if (options.format === 'webp' && quality === 1) {
    encoded = await encodeFullQualityWebp(raster, alpha);
  } else if (options.format === 'webp' && quality !== undefined && webpEncoder && !await canvasWritesWebp()) {
    assertWebpSize(raster);
    encoded = new Blob([await webpEncoder(raster.data, raster.width, raster.height, Math.round(quality * 100)) as BlobPart], { type: mimeType });
  } else {
    encoded = await encodeBrowserRaster(raster, mimeType, quality, alpha);
    // A canvas that cannot write the format silently hands back PNG; never ship those bytes under this name.
    if (!(await blobMatchesExportFormat(encoded, options.format))) {
      throw new Error(`This browser cannot save as ${options.format.toUpperCase()}. Choose ${options.format === 'jpeg' ? 'PNG' : 'PNG or JPEG'}.`);
    }
  }
  return finalizeRasterExport(encoded, options.format, metadata, options.resolution, options.omitColorProfile);
}

async function hasLosslessWebpFrame(blob: Blob, width: number, height: number): Promise<boolean> {
  if (blob.type !== 'image/webp' || blob.size < 20) return false;
  const decoder = new TextDecoder();
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (decoder.decode(header.subarray(0, 4)) !== 'RIFF' || decoder.decode(header.subarray(8)) !== 'WEBP') return false;
  if (new DataView(header.buffer).getUint32(4, true) + 8 !== blob.size) return false;
  for (let offset = 12; offset + 8 <= blob.size;) {
    const chunk = new Uint8Array(await blob.slice(offset, offset + 13).arrayBuffer());
    const view = new DataView(chunk.buffer);
    const length = view.getUint32(4, true);
    offset += 8 + length + length % 2;
    if (offset > blob.size) return false;
    const type = decoder.decode(chunk.subarray(0, 4));
    if (type === 'VP8L') {
      if (length < 5 || chunk[8] !== 0x2f) return false;
      const fields = view.getUint32(9, true);
      return fields >>> 29 === 0 && (fields & 0x3fff) + 1 === width && ((fields >>> 14) & 0x3fff) + 1 === height;
    }
    if (type === 'VP8 ' || type === 'ANIM') return false;
  }
  return false;
}

async function encodeFullQualityWebp(pixels: PixelBuffer, alpha: boolean): Promise<Blob> {
  const mimeType = 'image/webp';
  let hasAlpha = false;
  if (alpha) {
    for (let at = 3; at < pixels.data.length; at += 4) {
      if (pixels.data[at] === 255) continue;
      hasAlpha = true;
      break;
    }
  }
  if (!hasAlpha && await canvasWritesWebp()) {
    // Native encoders can be smaller on photos, but canvas quality 1 does not require VP8L.
    const browser = await encodeBrowserRaster(pixels, mimeType, 1, alpha).catch(() => null);
    if (browser && await hasLosslessWebpFrame(browser, pixels.width, pixels.height)) return browser;
  }
  const { encodeWebpLossless } = await import('./webpLossless');
  return new Blob([encodeWebpLossless(pixels)], { type: mimeType });
}

function assertWebpSize({ width, height }: PixelBuffer): void {
  if (Math.max(width, height) > MAX_WEBP_DIMENSION) throw new Error(EXPORT_DELIVERY_COPY.webpTooLarge);
}

async function encodeBrowserRaster(
  { data, width, height }: PixelBuffer,
  mimeType: string,
  quality: number | undefined,
  alpha: boolean,
): Promise<Blob> {
  // The browser would write a cropped picture and report success.
  if (mimeType === 'image/webp') assertWebpSize({ data, width, height });
  // putImageData consumes the bytes synchronously. A clamped view of an ordinary
  // buffer preserves the same RGBA bytes without allocating another full raster.
  const imageBytes = data.buffer instanceof ArrayBuffer
    ? new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8ClampedArray(data);
  const imageData = new ImageData(imageBytes, width, height);

  if (typeof OffscreenCanvas !== 'undefined') {
    const source = new OffscreenCanvas(width, height);
    const sourceContext = source.getContext('2d', { alpha });

    if (!sourceContext) {
      throw new Error('Unable to encode image: 2D canvas context is unavailable.');
    }

    sourceContext.putImageData(imageData, 0, 0);

    return source.convertToBlob({ type: mimeType, quality });
  }

  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  const sourceContext = source.getContext('2d', { alpha });

  if (!sourceContext) {
    throw new Error('Unable to encode image: 2D canvas context is unavailable.');
  }

  sourceContext.putImageData(imageData, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    source.toBlob(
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
}

export async function encodeDeepPixelsToBlob(
  pixels: PixelBuffer16,
  options: DeepEncodeOptions = {},
): Promise<Blob> {
  const tiff16 = await import('./tiff16');
  const data = options.flattenAlpha === true
    ? tiff16.flattenU16AlphaForOpaqueMatte(pixels.data, options.matte16 ?? [65_535, 65_535, 65_535])
    : pixels.data;

  return tiff16.encodeDeepTiffToBlob(
    { width: pixels.width, height: pixels.height, data },
    {
      ...(options.aiMade !== undefined ? { aiMade: options.aiMade } : {}),
      ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
      ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
    },
  );
}

export async function decodeBlobToImageData(blob: Blob, options?: Pick<ImageBitmapOptions, 'colorSpaceConversion'>): Promise<ImageData> {
  const source = typeof createImageBitmap === 'function'
    ? await createImageBitmap(blob, {
        colorSpaceConversion: options?.colorSpaceConversion ?? 'none',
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

const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));

function flattenAlphaForOpaqueFormat(
  source: Uint8Array,
  matte: readonly [number, number, number],
): Uint8Array {
  const matteLinear = matte.map(code => srgbToLinearChannel(code / 255));
  let flattened: Uint8Array | undefined;

  for (let index = 0; index < source.length; index += 4) {
    const coverage = source[index + 3]!;
    if (coverage === 255) continue;
    // Most photo exports are already opaque. Clone only when a pixel actually
    // needs a matte, since the caller may still own and reuse the source.
    flattened ??= new Uint8Array(source);
    const alpha = coverage / 255;
    for (let channel = 0; channel < 3; channel += 1) {
      // Mixing encoded sRGB values leaves a dark fringe on translucent edges.
      flattened[index + channel] = coverage === 0 ? matte[channel]! : Math.round(255 * linearToSrgbChannel(
        SRGB8_TO_LINEAR[source[index + channel]!]! * alpha + matteLinear[channel]! * (1 - alpha),
      ));
    }
    flattened[index + 3] = 255;
  }

  return flattened ?? source;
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
