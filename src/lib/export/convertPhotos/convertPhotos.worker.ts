import { encodePixelsToBlob } from '@/lib/export/exportEncoders';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { encodePdf } from '@/lib/export/pdf';
import { preloadExportResizeWasm, resizeExportPixels } from '@/lib/export/resize';
import { srgbIccProfile } from '@/lib/export/srgbProfile';
import { buildStoredZipBlob } from '@/lib/export/storedZip';
import { extractColorProfileFromBytes } from '@/lib/image/colorProfile';
import { extractImageDensityFromBytes } from '@/lib/image/density';
import { PNG_SIGNATURE } from '@/lib/image/encodedDimensions';
import { sniffForeignImageFile } from '@/lib/image/foreignImageFormat';
import { jpegFileWithXmpOrientation } from '@/lib/image/jpegXmpOrientation';
import { isTiffSignature } from '@/lib/image/openableImageFile';
import { canDecodePngWithoutColorConversion, decodePngPixels } from '@/lib/image/pngDecoder';
import { readSrgbExportBitmapPixels } from '@/lib/image/readSrgbExportBitmapPixels';

import { assembleCombinedPdfBlob, type CombinedPdfPageInput } from './combinedPdf';
import {
  combinedPdfPageBudgetBytes,
  computeTargetDimensions,
  CONVERT_KB_BYTES,
  fitConvertTargetSize,
  type ConvertSettings,
} from './convertPhotosModel';
import { embedExifInBlob, extractNormalizedExifDetailed, hasTiffMetadataTags } from './exifCarrier';

export type ConvertWorkerRequest =
  | {
    readonly task: 'convert';
    readonly id: number;
    readonly file: File;
    readonly settings: ConvertSettings;
    /** Total photos in the batch when building a single combined PDF under a max-KB cap. */
    readonly pdfPageCount?: number;
  }
  | {
    readonly task: 'preview-original';
    readonly id: number;
    readonly file: File;
  }
  | {
    readonly task: 'build-zip';
    readonly id: number;
    readonly entries: readonly { readonly name: string; readonly blob: Blob }[];
  }
  | {
    readonly task: 'build-pdf';
    readonly id: number;
    readonly pages: readonly CombinedPdfPageInput[];
  };

export type ConvertWorkerReply =
  | {
    readonly id: number;
    readonly task: 'convert';
    readonly ok: true;
    readonly blob: Blob;
    /** Displayable raster preview when `blob` is a PDF (or for PDF one-file page assembly). */
    readonly previewBlob?: Blob;
    /** For combined PDF: 'jpeg' when previewBlob is a JPEG stream, 'rgba' when transparent PNG. */
    readonly pdfPageKind?: 'jpeg' | 'rgba';
    readonly dpi: number | null;
    readonly thumbBlob: Blob | null;
    readonly sourceWidth: number;
    readonly sourceHeight: number;
    readonly outputWidth: number;
    readonly outputHeight: number;
    readonly hasTransparency: boolean;
    readonly flattenedTransparency: boolean;
    readonly fittedQuality: number | null;
    readonly resizedForCap: boolean;
    readonly overCap: boolean;
    readonly hadExif: boolean;
    readonly exifPreserved: boolean;
  }
  | {
    readonly id: number;
    readonly task: 'preview-original';
    readonly ok: true;
    readonly blob: Blob;
    readonly width: number;
    readonly height: number;
  }
  | {
    readonly id: number;
    readonly task: 'build-zip' | 'build-pdf';
    readonly progress: true;
    readonly done: number;
    readonly total: number;
  }
  | {
    readonly id: number;
    readonly task: 'build-zip' | 'build-pdf';
    readonly ok: true;
    readonly blob: Blob;
  }
  | {
    readonly id: number;
    readonly task: 'convert' | 'preview-original' | 'build-zip' | 'build-pdf';
    readonly ok: false;
    readonly error: string;
  };

const THUMB_MAX_EDGE = 96;

function hasTransparentPixel(data: Uint8Array): boolean {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 255) return true;
  }
  return false;
}

/**
 * Decodes a TIFF into 8-bit sRGB RGBA without double-converting embedded ICC profiles:
 * `decodeTiff` already applies matrix/TRC RGB and grey profiles (`colourProfile === 'applied'`),
 * so moxcms is invoked only when `decodeTiff` reported `'ignored'` (e.g., an unsupported LUT profile).
 */
export async function decodeTiffToSrgbPixels(bytes: Uint8Array): Promise<PixelBuffer> {
  const { decodeTiff } = await import('@/lib/image/tiffDecoder');
  const decoded = decodeTiff(bytes);
  if (decoded.colourProfile === 'ignored') {
    const profile = extractColorProfileFromBytes(bytes);
    if (profile.data && profile.summary.source === 'embedded' && !/\bsRGB\b/i.test(profile.summary.name)) {
      try {
        const { transformIccRgba8Wasm } = await import('@/lib/image/iccTransformWasm');
        await transformIccRgba8Wasm(profile.data, decoded.data);
      } catch {
        // Keep decoded pixels when an exotic profile cannot be transformed by moxcms.
      }
    }
  }
  return { width: decoded.width, height: decoded.height, data: decoded.data };
}

function isBrowserNativeHead(head: Uint8Array): 'jpeg' | 'other' | null {
  if (head.length >= 2 && head[0] === 0xff && head[1] === 0xd8) return 'jpeg';
  if (head.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, idx) => head[idx] === b)) return 'other';
  // WebP: RIFF....WEBP
  if (
    head.length >= 12
    && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46
    && head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
  ) {
    return 'other';
  }
  // GIF87a / GIF89a
  if (head.length >= 6 && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x38) {
    return 'other';
  }
  // BMP
  if (head.length >= 2 && head[0] === 0x42 && head[1] === 0x4d) return 'other';
  return null;
}

async function decodeAnyPhotoToSrgb(
  file: File,
  wantExif: boolean,
): Promise<{
  readonly pixels: PixelBuffer;
  readonly exif: Uint8Array | null;
  readonly hadMetadata: boolean;
  readonly dpi: number | null;
}> {
  const foreign = await sniffForeignImageFile(file);
  if (foreign) {
    let exif: Uint8Array | null = null;
    let hadMetadata = false;
    if (wantExif && foreign === 'heic') {
      const extracted = extractNormalizedExifDetailed(new Uint8Array(await file.arrayBuffer()));
      exif = extracted.exif;
      hadMetadata = extracted.hadMetadata;
    } else if (wantExif && foreign === 'raw') {
      // Camera RAW files carry camera metadata that this converter does not re-embed yet.
      hadMetadata = true;
    }
    const { decodeForeignImageToSrgbPixels } = await import('@/lib/image/foreignImageDecode');
    const pixels = await decodeForeignImageToSrgbPixels(file);
    return { pixels, exif, hadMetadata, dpi: null };
  }

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (isTiffSignature(head)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dpi = extractImageDensityFromBytes(bytes);
    const hadMetadata = wantExif ? hasTiffMetadataTags(bytes) : false;
    const pixels = await decodeTiffToSrgbPixels(bytes);
    return { pixels, exif: null, hadMetadata, dpi };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const extracted = wantExif ? extractNormalizedExifDetailed(bytes) : { exif: null, hadMetadata: false };
  const dpi = extractImageDensityFromBytes(bytes);

  const isPng = bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, idx) => bytes[idx] === b);
  // `canDecodePngWithoutColorConversion` already rejects PNGs with `eXIf`, `iCCP`, `cICP`, `gAMA`, `cHRM`, or `acTL`.
  if (isPng && canDecodePngWithoutColorConversion(bytes)) {
    const pixels = await decodePngPixels(bytes);
    return { pixels, exif: extracted.exif, hadMetadata: extracted.hadMetadata, dpi };
  }

  // Browser decode handles JPEG (including XMP-promoted orientation), WebP, AVIF, GIF, BMP, and profiled/rotated PNG.
  const isJpeg = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
  const sourceFile = isJpeg ? await jpegFileWithXmpOrientation(file) : file;
  const bitmap = await createImageBitmap(sourceFile, {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
  });
  try {
    const pixels = readSrgbExportBitmapPixels(bitmap);
    return { pixels, exif: extracted.exif, hadMetadata: extracted.hadMetadata, dpi };
  } finally {
    bitmap.close();
  }
}

/** Composites RGBA8 pixels over opaque white so flattened-output thumbnails match the saved JPEG/PDF. */
export function compositeRgbaOnWhite(data: Uint8Array): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(data.length));
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]! / 255;
    const inv = 255 * (1 - a);
    out[i] = Math.round(data[i]! * a + inv);
    out[i + 1] = Math.round(data[i + 1]! * a + inv);
    out[i + 2] = Math.round(data[i + 2]! * a + inv);
    out[i + 3] = 255;
  }
  return out;
}

/**
 * Generates a small <=96 px thumbnail by resizing straight from `PixelBuffer` via `resizeExportPixels`,
 * avoiding a full-resolution OffscreenCanvas allocation (96 MB per 24 MP image).
 */
async function makeThumbBlob(
  pixels: PixelBuffer,
  transparent: boolean,
  flattenOnWhite: boolean,
): Promise<Blob | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const longEdge = Math.max(pixels.width, pixels.height);
  const scale = Math.min(1, THUMB_MAX_EDGE / Math.max(1, longEdge));
  const w = Math.max(1, Math.round(pixels.width * scale));
  const h = Math.max(1, Math.round(pixels.height * scale));
  let thumbPixels = pixels;
  if (w !== pixels.width || h !== pixels.height) {
    await preloadExportResizeWasm();
    thumbPixels = resizeExportPixels(pixels, w, h);
  }
  const keepAlpha = transparent && !flattenOnWhite;
  const thumb = new OffscreenCanvas(w, h);
  try {
    const tCtx = thumb.getContext('2d', { alpha: keepAlpha });
    if (!tCtx) return null;
    const clamped = flattenOnWhite
      ? compositeRgbaOnWhite(thumbPixels.data)
      : thumbPixels.data.buffer instanceof ArrayBuffer
        ? new Uint8ClampedArray(thumbPixels.data.buffer, thumbPixels.data.byteOffset, thumbPixels.data.byteLength)
        : new Uint8ClampedArray(thumbPixels.data);
    tCtx.putImageData(new ImageData(clamped, w, h), 0, 0);
    return await thumb.convertToBlob({ type: keepAlpha ? 'image/png' : 'image/jpeg', quality: 0.78 });
  } catch {
    return null;
  } finally {
    thumb.width = 0;
    thumb.height = 0;
  }
}

function friendlyError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'HeicDecoderUnavailableError') {
      return 'HEIC support needs a connection the first time.';
    }
    if (error.message.includes('cannot save as AVIF')) {
      return 'This browser cannot save as AVIF. Choose JPEG, PNG, or WebP.';
    }
    if (error.message.includes('WebP')) {
      return error.message;
    }
  }
  return 'Could not read or convert this file.';
}

async function encodeSingleStep(
  pixels: PixelBuffer,
  width: number,
  height: number,
  quality: number,
  settings: ConvertSettings,
  hasTransparency: boolean,
  dpi: number | null,
  exif: Uint8Array | null,
): Promise<{
  readonly blob: Blob;
  readonly previewBlob?: Blob;
  readonly pdfPageKind?: 'jpeg' | 'rgba';
  readonly flattenedTransparency: boolean;
  readonly exifPreserved: boolean;
}> {
  let targetPixels = pixels;
  if (width !== pixels.width || height !== pixels.height) {
    await preloadExportResizeWasm();
    targetPixels = resizeExportPixels(pixels, width, height);
  }

  const resolution = dpi ?? undefined;
  const format = settings.format;

  if (format === 'pdf') {
    // Keep alpha in PDF when transparent and no tight size cap requires JPEG flattening.
    const keepPdfAlpha = hasTransparency && settings.qualityMode === 'quality' && quality >= 95;
    if (keepPdfAlpha) {
      if (settings.pdfMode === 'one-file') {
        const pngBlob = await encodePixelsToBlob(targetPixels, { format: 'png', resolution });
        return {
          blob: pngBlob,
          previewBlob: pngBlob,
          pdfPageKind: 'rgba',
          flattenedTransparency: false,
          exifPreserved: false,
        };
      }
      const pdfBytes = await encodePdf(
        { kind: 'rgba', pixels: targetPixels },
        { colorProfile: srgbIccProfile(), resolution },
      );
      const previewBlob = await encodePixelsToBlob(targetPixels, { format: 'png', resolution });
      return {
        blob: new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }),
        previewBlob,
        pdfPageKind: 'rgba',
        flattenedTransparency: false,
        exifPreserved: false,
      };
    }

    const jpegBlob = await encodePixelsToBlob(targetPixels, {
      format: 'jpeg',
      quality: quality / 100,
      matte: [255, 255, 255],
      flattenAlpha: true,
      resolution,
    });
    if (settings.pdfMode === 'one-file') {
      return {
        blob: jpegBlob,
        previewBlob: jpegBlob,
        pdfPageKind: 'jpeg',
        flattenedTransparency: hasTransparency,
        exifPreserved: false,
      };
    }
    const pdfBytes = await encodePdf(
      {
        kind: 'jpeg',
        data: new Uint8Array(await jpegBlob.arrayBuffer()),
        width: targetPixels.width,
        height: targetPixels.height,
      },
      { colorProfile: srgbIccProfile(), resolution },
    );
    return {
      blob: new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }),
      previewBlob: jpegBlob,
      pdfPageKind: 'jpeg',
      flattenedTransparency: hasTransparency,
      exifPreserved: false,
    };
  }

  const flattenedTransparency = format === 'jpeg' && hasTransparency;
  const encoded = await encodePixelsToBlob(targetPixels, {
    format,
    ...(format === 'png' ? {} : { quality: quality / 100 }),
    ...(flattenedTransparency ? { matte: [255, 255, 255] as const, flattenAlpha: true } : {}),
    resolution,
  });

  if (settings.metadata === 'keep' && exif) {
    const withExif = await embedExifInBlob(encoded, format, exif);
    return {
      blob: withExif.blob,
      flattenedTransparency,
      exifPreserved: withExif.embedded,
    };
  }

  return {
    blob: encoded,
    flattenedTransparency,
    exifPreserved: false,
  };
}

async function handleConvert(request: Extract<ConvertWorkerRequest, { task: 'convert' }>): Promise<ConvertWorkerReply> {
  const { id, file, settings, pdfPageCount } = request;
  const wantExif = settings.metadata === 'keep';
  const decoded = await decodeAnyPhotoToSrgb(file, wantExif);
  const sourceWidth = decoded.pixels.width;
  const sourceHeight = decoded.pixels.height;
  const hasTransparency = hasTransparentPixel(decoded.pixels.data);

  const planned = computeTargetDimensions(sourceWidth, sourceHeight, settings);
  let workPixels: PixelBuffer = decoded.pixels;
  if (planned.resized) {
    await preloadExportResizeWasm();
    workPixels = resizeExportPixels(decoded.pixels, planned.width, planned.height);
  }
  const thumbSource = Math.max(workPixels.width, workPixels.height) >= THUMB_MAX_EDGE ? workPixels : decoded.pixels;

  const lossy = settings.format !== 'png';
  if (settings.qualityMode === 'max-kb') {
    const rawCapBytes = Math.round(settings.maxKb * CONVERT_KB_BYTES);
    const isOnePdf = settings.format === 'pdf' && settings.pdfMode === 'one-file';
    const capBytes = isOnePdf ? combinedPdfPageBudgetBytes(rawCapBytes, pdfPageCount ?? 1) : rawCapBytes;
    const fit = await fitConvertTargetSize({
      capBytes,
      width: workPixels.width,
      height: workPixels.height,
      lossy,
      encode: async ({ quality, width, height }) => {
        const encoded = await encodeSingleStep(
          workPixels,
          width,
          height,
          quality,
          settings,
          hasTransparency,
          decoded.dpi,
          decoded.exif,
        );
        return { bytes: encoded.blob.size, result: encoded };
      },
    });
    const thumbBlob = await makeThumbBlob(thumbSource, hasTransparency, fit.result.flattenedTransparency);
    return {
      id,
      task: 'convert',
      ok: true,
      blob: fit.result.blob,
      ...(fit.result.previewBlob ? { previewBlob: fit.result.previewBlob } : {}),
      ...(fit.result.pdfPageKind ? { pdfPageKind: fit.result.pdfPageKind } : {}),
      dpi: decoded.dpi,
      thumbBlob,
      sourceWidth,
      sourceHeight,
      outputWidth: fit.width,
      outputHeight: fit.height,
      hasTransparency,
      flattenedTransparency: fit.result.flattenedTransparency,
      fittedQuality: lossy ? fit.quality : null,
      resizedForCap: fit.resizedForCap,
      overCap: fit.overCap,
      hadExif: decoded.hadMetadata,
      exifPreserved: fit.result.exifPreserved,
    };
  }

  const encoded = await encodeSingleStep(
    workPixels,
    workPixels.width,
    workPixels.height,
    settings.quality,
    settings,
    hasTransparency,
    decoded.dpi,
    decoded.exif,
  );
  const thumbBlob = await makeThumbBlob(thumbSource, hasTransparency, encoded.flattenedTransparency);
  return {
    id,
    task: 'convert',
    ok: true,
    blob: encoded.blob,
    ...(encoded.previewBlob ? { previewBlob: encoded.previewBlob } : {}),
    ...(encoded.pdfPageKind ? { pdfPageKind: encoded.pdfPageKind } : {}),
    dpi: decoded.dpi,
    thumbBlob,
    sourceWidth,
    sourceHeight,
    outputWidth: workPixels.width,
    outputHeight: workPixels.height,
    hasTransparency,
    flattenedTransparency: encoded.flattenedTransparency,
    fittedQuality: lossy ? settings.quality : null,
    resizedForCap: false,
    overCap: false,
    hadExif: decoded.hadMetadata,
    exifPreserved: encoded.exifPreserved,
  };
}

/**
 * Prepares a lossless "Before" preview for side-by-side 100% comparison:
 * - Browser-native formats (JPEG with XMP orientation promotion, PNG, WebP, GIF, BMP) pass
 *   through untouched without re-encoding.
 * - Foreign/TIFF formats (HEIC, TIFF, RAW) decode accurately to sRGB and encode losslessly as quick PNG.
 */
async function handlePreviewOriginal(
  request: Extract<ConvertWorkerRequest, { task: 'preview-original' }>,
): Promise<ConvertWorkerReply> {
  const foreign = await sniffForeignImageFile(request.file);
  if (!foreign) {
    const head = new Uint8Array(await request.file.slice(0, 16).arrayBuffer());
    if (!isTiffSignature(head)) {
      const nativeKind = isBrowserNativeHead(head);
      if (nativeKind === 'jpeg') {
        const uprightFile = await jpegFileWithXmpOrientation(request.file);
        return {
          id: request.id,
          task: 'preview-original',
          ok: true,
          blob: uprightFile,
          width: 0,
          height: 0,
        };
      }
      if (nativeKind === 'other') {
        return {
          id: request.id,
          task: 'preview-original',
          ok: true,
          blob: request.file,
          width: 0,
          height: 0,
        };
      }
    }
  }
  const decoded = await decodeAnyPhotoToSrgb(request.file, false);
  const blob = await encodePixelsToBlob(decoded.pixels, {
    format: 'png',
    quickPng: true,
    omitColorProfile: true,
  });
  return {
    id: request.id,
    task: 'preview-original',
    ok: true,
    blob,
    width: decoded.pixels.width,
    height: decoded.pixels.height,
  };
}

export function installConvertPhotosWorker(): void {
  const scope = globalThis as unknown as {
    onmessage: ((event: MessageEvent<ConvertWorkerRequest>) => void) | null;
    postMessage: (reply: ConvertWorkerReply) => void;
  };
  scope.onmessage = (event: MessageEvent<ConvertWorkerRequest>) => {
    const request = event.data;
    void (async () => {
      try {
        if (request.task === 'build-zip') {
          const blob = await buildStoredZipBlob(request.entries, {
            onProgress: (done, total) => {
              scope.postMessage({ id: request.id, task: 'build-zip', progress: true, done, total });
            },
          });
          scope.postMessage({ id: request.id, task: 'build-zip', ok: true, blob });
          return;
        }
        if (request.task === 'build-pdf') {
          const blob = await assembleCombinedPdfBlob(request.pages, {
            onProgress: (done, total) => {
              scope.postMessage({ id: request.id, task: 'build-pdf', progress: true, done, total });
            },
          });
          scope.postMessage({ id: request.id, task: 'build-pdf', ok: true, blob });
          return;
        }
        const reply = request.task === 'preview-original'
          ? await handlePreviewOriginal(request)
          : await handleConvert(request);
        scope.postMessage(reply);
      } catch (error) {
        scope.postMessage({
          id: request.id,
          task: request.task,
          ok: false,
          error: friendlyError(error),
        });
      }
    })();
  };
}
