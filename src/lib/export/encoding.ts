import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import type { ExportMetadata, NormalizedExportMetadata } from './metadata';
import { normalizeImageDpi } from './resolution';
import {
  blobMatchesExportFormat,
  exportMimeType,
  uint8ArrayToArrayBuffer,
  type DeepEncodeOptions,
  type EncodeOptions,
  type ExportFormat,
  type PixelBuffer,
  type PixelBuffer16,
} from './encode';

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
      ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
      ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
    },
  );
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
