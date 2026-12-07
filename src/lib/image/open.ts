import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer, type RasterSourceImportMode, type RasterSourceProvenance } from '@/model/Layer';
import type { Point } from '@/model/types';

import type { ResourceManager } from '@/engine/ResourceManager';
import { createDocumentColorSettings, extractColorProfileFromBytes, type ColorProfileSummary } from './colorProfile';
import { extractImageDensityFromBytes } from './density';
import { createRasterSourceProvenance } from './sourceProvenance';
import { declaresNoColorTransform } from './srgbSource';
import { imageResizeWarning } from './imageOpenCopy';
import { TextureLimitError, textureLimitError } from '@/lib/platform/gpuTextureLimits';
import { PNG_SIGNATURE } from './encodedDimensions';
import { afterImagePaint } from './afterImagePaint';
import { decodeImageInWorker, unpackDecodedImageSurface, type DecodedImageSurface, type ImageDecodeRequest, type ImageWorkerDecoder } from './decodeWorkerClient';
import { isTiffSignature } from './openableImageFile';
import { probeImageDimensionsFast } from './fastHeaderProbe';
import { toBrowserDecodableImageFile } from './foreignImageFormat';

export interface OpenedImage {
  bitmap: TexImageSource;
  /** Exact straight RGBA when no browser normalization or resampling was needed. */
  pixels?: { width: number; height: number; data: Uint8Array };
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  name: string;
  resized: boolean;
  colorProfile: ColorProfileSummary;
  embeddedColorProfile: Uint8Array | null;
  /** Density the file declares, in dots per inch, or null when it declares none. */
  dpi: number | null;
  sourceProvenance: RasterSourceProvenance;
}

export type LayerUploader = (layerId: string, source: TexImageSource) => void;
export type ScaledLayerUploader = (
  layerId: string,
  source: TexImageSource,
  targetWidth: number,
  targetHeight: number,
) => void;

export interface OpenedFullResolutionImage {
  readonly layerId: string;
  readonly bitmap: TexImageSource;
  readonly width: number;
  readonly height: number;
  close(): void;
}

const PROGRESSIVE_PREVIEW_MAX_EDGE = 2_048;
const warmedOpens = new WeakMap<File, Promise<OpenedImage>>();

/**
 * The result of {@link probePlacedImageSourceSize}, bound to the exact `File`
 * it was measured from. `width`/`height` are the fitted source size admission
 * checks predict; `source` is the raw natural size the probe read, which is
 * what {@link openImageFile} needs (it drives `originalWidth`/`originalHeight`,
 * the resize warning, and the `resized` flag). Hand the whole token back to
 * `openImageFile` to let it skip its own duplicate `<img>` probe.
 */
export interface PlacedImageProbe {
  readonly file: File;
  readonly width: number;
  readonly height: number;
  readonly source: { readonly width: number; readonly height: number };
}

export interface OpenImageOptions {
  maxTextureSize?: number;
  /** Automated edits preserve source dimensions unless the person explicitly chooses a smaller version. */
  allowTextureLimitResize?: boolean;
  preserveExistingResources?: boolean;
  /** A sequential batch can reuse its own decoder without changing the image-open path. */
  decodeWorker?: ImageWorkerDecoder;
  /**
   * A probe already taken for this same `File` by {@link probePlacedImageSourceSize}.
   * Reused only when the `File` identity matches, and only for the natural
   * dimensions — the texture fit is always re-derived from `maxTextureSize`.
   */
  probe?: PlacedImageProbe;
  /**
   * Uploads a screen-resolution preview first for large JPEGs, WebPs and PNGs and resolves
   * `fullResolutionReady` after the next paint so the editor opens without blocking on full decode.
   */
  progressive?: boolean;
  uploadPreviewToLayer?: ScaledLayerUploader;
  /** Callers already rendering off-thread can decode in place using the bytes read for import. */
  decodeSurface?: (request: ImageDecodeRequest, bytes: Uint8Array) => Promise<DecodedImageSurface>;
}

export interface ImportedLayer {
  layer: Layer;
  warning: string | null;
}

export { isSupportedImageFile } from './imageFileSupport';

/** Starts decoding a hub sample or hovered file once so clicking consumes the ready bitmap. */
export function warmImageOpen(file: File): void {
  if (typeof createImageBitmap !== 'function' || warmedOpens.has(file)) return;
  const pending = openImageFileInternal(file, {}, 'open');
  warmedOpens.set(file, pending);
  void pending.catch(() => {
    if (warmedOpens.get(file) === pending) {
      warmedOpens.delete(file);
    }
  });
}

export async function openImageFile(
  file: File,
  options: OpenImageOptions = {},
  sourceImportMode: RasterSourceImportMode = 'open',
): Promise<OpenedImage> {
  if (sourceImportMode === 'open' && !options.probe) {
    const cached = warmedOpens.get(file);
    if (cached) {
      warmedOpens.delete(file);
      const warmed = await cached;
      if (!options.maxTextureSize || (warmed.originalWidth <= options.maxTextureSize && warmed.originalHeight <= options.maxTextureSize)) {
        return warmed;
      }
      closeBitmap(warmed.bitmap);
    }
  }
  return openImageFileInternal(file, options, sourceImportMode);
}

async function probeDimensionsForImport(
  file: File,
  sourceImportMode: RasterSourceImportMode,
): Promise<{ width: number; height: number }> {
  if (sourceImportMode === 'open') {
    const fast = await probeImageDimensionsFast(file);
    if (fast) return fast;
  }
  return probeImageDimensions(file);
}

async function openImageFileInternal(
  pickedFile: File,
  options: OpenImageOptions = {},
  sourceImportMode: RasterSourceImportMode = 'open',
): Promise<OpenedImage> {
  // HEIC arrives here as a lossless PNG of the same name; every other file (TIFF included) is unchanged.
  const file = await toBrowserDecodableImageFile(pickedFile);
  // An admission probe for this exact File already read the natural size through
  // the same `<img>` path, so re-loading it would decode the header twice for one
  // gesture. The identity check is on the File object itself: dimensions from any
  // other source could silently mis-scale the layer.
  const probedDimensions = options.probe?.file === pickedFile ? options.probe.source : null;
  const [dimensions, content] = await Promise.all([
    probedDimensions ?? probeDimensionsForImport(file, sourceImportMode),
    file.arrayBuffer(),
  ]);
  const sourceBytes = new Uint8Array(content);
  const extractedProfile = extractColorProfileFromBytes(sourceBytes);
  // The declared density is kept as authored even when the pixels are downscaled
  // to fit the GPU texture limit: the file's stated dpi is what the user set, and
  // the resize is already surfaced as its own warning.
  const dpi = extractImageDensityFromBytes(sourceBytes);
  // Provenance names the file the person chose (HEIC), not the PNG it was converted to.
  const sourceProvenancePromise = pickedFile === file
    ? createRasterSourceProvenance(file, sourceImportMode, content)
    : pickedFile.arrayBuffer().then(original => createRasterSourceProvenance(pickedFile, sourceImportMode, original));
  const target = fitWithinTextureLimit(dimensions.width, dimensions.height, options.maxTextureSize, options.allowTextureLimitResize);

  const request = { file, ...target, preview: false };
  const workerSurface = await (options.decodeSurface
    ? options.decodeSurface(request, sourceBytes)
    : (options.decodeWorker ?? decodeImageInWorker)(request))
    // TIFF has no browser decoder below, so without a worker it decodes on this thread.
    ?? (isTiffSignature(sourceBytes) ? await decodeTiffOnThisThread(request, sourceBytes) : null);
  if (workerSurface) {
    return {
      ...workerSurface, width: target.width, height: target.height,
      originalWidth: dimensions.width, originalHeight: dimensions.height,
      name: file.name.replace(/\.[^.]+$/, '') || 'Imported image', resized: target.resized,
      colorProfile: extractedProfile.summary, embeddedColorProfile: extractedProfile.data,
      dpi, sourceProvenance: await sourceProvenancePromise,
    };
  }

  if (!target.resized && PNG_SIGNATURE.every((byte, index) => sourceBytes[index] === byte)) {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('./pngDecoder');
    if (canDecodePngWithoutColorConversion(sourceBytes)) {
      const pixels = await decodePngPixels(sourceBytes);
      // ImageData is a straight-alpha TexImageSource. Do not draw it into a
      // canvas before either GPU upload or Library snapshot persistence.
      const bitmap = new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height, { colorSpace: 'srgb' });
      return {
        bitmap, pixels,
        width: pixels.width, height: pixels.height,
        originalWidth: dimensions.width, originalHeight: dimensions.height,
        name: file.name.replace(/\.[^.]+$/, '') || 'Imported image',
        resized: false,
        colorProfile: extractedProfile.summary, embeddedColorProfile: extractedProfile.data,
        dpi, sourceProvenance: await sourceProvenancePromise,
      };
    }
  }

  if (typeof createImageBitmap === 'function') {
    const [bitmap, sourceProvenance] = await Promise.all([
      decodeFullResolutionBitmap(file, target, sourceBytes),
      sourceProvenancePromise,
    ]);

    return {
      bitmap,
      width: target.width,
      height: target.height,
      originalWidth: dimensions.width,
      originalHeight: dimensions.height,
      name: file.name.replace(/\.[^.]+$/, '') || 'Imported image',
      resized: target.resized,
      colorProfile: extractedProfile.summary,
      embeddedColorProfile: extractedProfile.data,
      dpi,
      sourceProvenance,
    };
  }

  return loadWithImageElement(file, target, extractedProfile, dpi, await sourceProvenancePromise);
}

async function decodeFullResolutionBitmap(
  file: File,
  target: { width: number; height: number; resized: boolean },
  sourceBytes: Uint8Array,
  previewPaint?: Promise<void>,
): Promise<TexImageSource> {
  const workerDecode = decodeImageInWorker({ file, ...target, preview: false });
  // The worker can decode while the preview presents. Even a fast worker must
  // leave time for that preview before handing over the full bitmap or falling
  // back to decoding and normalizing on the main thread.
  const workerSurface = await (previewPaint ? workerDecode.finally(() => previewPaint) : workerDecode);
  if (workerSurface) return workerSurface.bitmap;
  if (!target.resized && PNG_SIGNATURE.every((byte, index) => sourceBytes[index] === byte)) {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('./pngDecoder');
    if (canDecodePngWithoutColorConversion(sourceBytes)) {
      const pixels = await decodePngPixels(sourceBytes);
      return new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height, { colorSpace: 'srgb' });
    }
  }
  const decodedBitmap = await createImageBitmap(file, {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
    ...(target.resized
      ? {
          resizeHeight: target.height,
          resizeQuality: 'high' as const,
          resizeWidth: target.width,
        }
      : {}),
  });
  // An unscaled source that declares no colour transform was decoded without
  // one, so the Canvas2D normalization below would change nothing but the
  // backing storage — to premultiplied 8-bit, which destroys RGB beneath
  // zero alpha. Upload the straight-alpha bitmap instead. A resized source
  // has already been resampled by `createImageBitmap` and stays on the
  // existing path: resampling loss is a separate, acknowledged case.
  const exactAlpha = !target.resized && declaresNoColorTransform(sourceBytes);
  return exactAlpha ? decodedBitmap : normalizeBitmapToSrgbSurface(decodedBitmap, target.width, target.height);
}

/**
 * Header-level probe of the layer source size a `decodeToLayer` call for this
 * file would allocate (after the texture-limit fit), for byte-admission checks
 * that must run before any raster decode upload or texture exists. Reuses the
 * exact probe and fit arithmetic `openImageFile` runs, so the prediction
 * cannot drift from the eventual allocation, and the returned token can be
 * handed back to `openImageFile` as `options.probe` so the prediction *is* the
 * allocation rather than a second identical measurement. Performs no GPU work.
 */
export async function probePlacedImageSourceSize(
  file: File,
  maxTextureSize: number | undefined,
): Promise<PlacedImageProbe> {
  const dimensions = await probeImageDimensions(await toBrowserDecodableImageFile(file));
  const target = fitWithinTextureLimit(dimensions.width, dimensions.height, maxTextureSize);

  return { file, width: target.width, height: target.height, source: dimensions };
}

/**
 * Decode an archive-owned image through the same browser-managed color path as
 * a directly opened raster, then freeze the normalized sRGB surface into an
 * ImageBitmap that can be retained and explicitly closed by project importers.
 */
export async function decodeBlobToSrgbBitmap(blob: Blob, content?: Uint8Array): Promise<ImageBitmap> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('This browser cannot decode archived image layers.');
  }

  const bytes = content ?? new Uint8Array(await blob.arrayBuffer());
  // JPEG and WebP use the browser decoder; only a PNG needs the exact-alpha codec chunk.
  if (PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    const { canDecodePngWithoutColorConversion, decodePngPixels, PngDecodeError } = await import('./pngDecoder');
    if (canDecodePngWithoutColorConversion(bytes)) {
      const pixels = await decodePngPixels(bytes).catch((error: unknown) => {
        if (error instanceof PngDecodeError) throw new ImageDecodeError(error.message, { cause: error });
        throw error;
      });
      return createImageBitmap(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height, { colorSpace: 'srgb' }), {
        colorSpaceConversion: 'none', imageOrientation: 'from-image', premultiplyAlpha: 'none',
      });
    }
  }

  const decoded = await createImageBitmap(blob, {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'InvalidStateError') {
      throw new ImageDecodeError(error.message, { cause: error });
    }
    throw error;
  });

  // Archive images are never resampled here, so the same rule as `openImageFile`
  // applies: an untagged source needs no sRGB normalization pass, and skipping
  // it keeps the alpha straight all the way to the texture upload.
  if (declaresNoColorTransform(bytes)) {
    return decoded;
  }

  const normalized = normalizeBitmapToSrgbSurface(decoded, decoded.width, decoded.height);

  if (!('getContext' in normalized)) {
    return normalized;
  }

  try {
    return await createImageBitmap(normalized, {
      colorSpaceConversion: 'none',
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
    });
  } finally {
    normalized.width = 0;
  }
}

export class ImageDecodeError extends Error {}

/**
 * `createImageBitmap(..., { colorSpaceConversion: 'default' })` applies the
 * embedded profile, but its destination space is browser-defined. Drawing the
 * result once into an explicitly sRGB 2D surface normalizes the bytes that the
 * WebGL upload consumes with UNPACK_COLORSPACE_CONVERSION_WEBGL disabled. The
 * Node test seam has no DOM and keeps the synthetic bitmap unchanged.
 */
function normalizeBitmapToSrgbSurface(bitmap: ImageBitmap, width: number, height: number): HTMLCanvasElement | OffscreenCanvas | ImageBitmap {
  if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') return bitmap;

  const canvas = typeof document === 'undefined' ? new OffscreenCanvas(width, height) : document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;

  if (!context) {
    bitmap.close();
    throw new Error('An sRGB decode surface is unavailable in this browser.');
  }

  try {
    context.drawImage(bitmap, 0, 0, width, height);
  } finally {
    bitmap.close();
  }

  return canvas;
}

function progressiveDecoderMime(file: File): string | null {
  const lower = file.name.toLowerCase();
  if (file.type === 'image/jpeg' || lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (file.type === 'image/png' || lower.endsWith('.png')) return 'image/png';
  if (file.type === 'image/webp' || lower.endsWith('.webp')) return 'image/webp';
  return null;
}

async function decodePreviewSurface(file: File, width: number, height: number): Promise<TexImageSource> {
  const workerSurface = await decodeImageInWorker({ file, width, height, resized: true, preview: true });
  if (workerSurface) return workerSurface.bitmap;
  const decoded = await createImageBitmap(file, {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: 'low',
  });
  return normalizeBitmapToSrgbSurface(decoded, width, height);
}

export async function decodeToDocument(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  options: OpenImageOptions = {},
): Promise<{
  document: ReturnType<typeof createDocument>;
  warning: string | null;
  /** The device limit reduced the document's editing dimensions. */
  resized?: true;
  fullResolutionReady?: Promise<OpenedFullResolutionImage | null>;
}> {
  const decoderMime = progressiveDecoderMime(file);
  if (
    options.progressive &&
    options.uploadPreviewToLayer &&
    !warmedOpens.has(file) &&
    decoderMime !== null &&
    typeof createImageBitmap === 'function'
  ) {
    const probedDimensions = options.probe?.file === file ? options.probe.source : null;
    const dimensions = probedDimensions ?? await probeDimensionsForImport(file, 'open');
    const target = fitWithinTextureLimit(dimensions.width, dimensions.height, options.maxTextureSize, options.allowTextureLimitResize);
    const maxEdge = Math.max(target.width, target.height);

    if (maxEdge > PROGRESSIVE_PREVIEW_MAX_EDGE) {
      const scale = PROGRESSIVE_PREVIEW_MAX_EDGE / maxEdge;
      const previewWidth = Math.max(1, Math.round(target.width * scale));
      const previewHeight = Math.max(1, Math.round(target.height * scale));
      const [previewBitmap, content] = await Promise.all([
        decodePreviewSurface(file, previewWidth, previewHeight),
        file.arrayBuffer(),
      ]);
      const sourceBytes = new Uint8Array(content);
      const extractedProfile = extractColorProfileFromBytes(sourceBytes);
      const dpi = extractImageDensityFromBytes(sourceBytes);
      const sourceProvenance = await createRasterSourceProvenance(file, 'open', content);
      const name = file.name.replace(/\.[^.]+$/, '') || 'Imported image';
      const layer = createRasterLayer({
        name,
        width: target.width,
        height: target.height,
        sourceProvenance,
      });
      const document = createDocument({
        name,
        width: target.width,
        height: target.height,
        dpi: dpi ?? undefined,
        colorSettings: createDocumentColorSettings(extractedProfile.summary),
        embeddedColorProfile: extractedProfile.data,
        layers: [layer],
        activeLayerId: layer.id,
      });

      try {
        if (!options.preserveExistingResources) {
          resources.disposeAll();
        }
        options.uploadPreviewToLayer(layer.id, previewBitmap, target.width, target.height);
      } catch (error) {
        resources.dispose(layer.id);
        throw error;
      } finally {
        closeBitmap(previewBitmap);
      }

      const fullResolutionReady: Promise<OpenedFullResolutionImage | null> = (async () => {
        try {
          const fullBitmap = await decodeFullResolutionBitmap(file, target, sourceBytes, afterImagePaint());
          return {
            layerId: layer.id,
            bitmap: fullBitmap,
            width: target.width,
            height: target.height,
            close: () => closeBitmap(fullBitmap),
          };
        } catch {
          return null;
        }
      })();

      return {
        document,
        ...(target.resized ? { resized: true } : {}),
        warning: joinedImageWarnings({
          bitmap: previewBitmap,
          width: target.width,
          height: target.height,
          originalWidth: dimensions.width,
          originalHeight: dimensions.height,
          name,
          resized: target.resized,
          colorProfile: extractedProfile.summary,
          embeddedColorProfile: extractedProfile.data,
          dpi,
          sourceProvenance,
        }),
        fullResolutionReady,
      };
    }
    // A WebP with an axis-swapping EXIF tag can need a browser probe. Reuse
    // this file's measured size when it goes straight to the full decode.
    options = { ...options, probe: { file, width: target.width, height: target.height, source: dimensions } };
  }

  const opened = await openImageFile(file, options, 'open');
  const layer = createRasterLayer({
    name: opened.name,
    width: opened.width,
    height: opened.height,
    sourceProvenance: opened.sourceProvenance,
  });
  const document = createDocument({
    name: opened.name,
    width: opened.width,
    height: opened.height,
    dpi: opened.dpi ?? undefined,
    colorSettings: createDocumentColorSettings(opened.colorProfile),
    embeddedColorProfile: opened.embeddedColorProfile,
    layers: [layer],
    activeLayerId: layer.id,
  });

  try {
    if (!options.preserveExistingResources) {
      resources.disposeAll();
    }
    resources.createLayerSourceTexture(layer);
    uploadToLayer(layer.id, opened.bitmap);
  } catch (error) {
    resources.dispose(layer.id);
    throw error;
  } finally {
    closeBitmap(opened.bitmap);
  }

  return {
    document,
    ...(opened.resized ? { resized: true } : {}),
    warning: joinedImageWarnings(opened),
  };
}

export async function decodeToLayer(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  offset: Point,
  options: OpenImageOptions = {},
): Promise<ImportedLayer> {
  const opened = await openImageFile(file, options, 'place');
  const layer = createRasterLayer({
    name: opened.name,
    width: opened.width,
    height: opened.height,
    offset,
    sourceProvenance: opened.sourceProvenance,
  });

  try {
    resources.createLayerSourceTexture(layer);
    uploadToLayer(layer.id, opened.bitmap);
  } catch (error) {
    resources.dispose(layer.id);
    throw error;
  } finally {
    closeBitmap(opened.bitmap);
  }

  return {
    layer,
    warning: joinedImageWarnings(opened),
  };
}

function closeBitmap(source: TexImageSource): void {
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    source.close();
  }
}

async function decodeTiffOnThisThread(request: ImageDecodeRequest, bytes: Uint8Array): Promise<DecodedImageSurface> {
  const { decodeImageSurface } = await import('./decodeImageSurface');
  return unpackDecodedImageSurface(await decodeImageSurface(request, bytes));
}

async function probeImageDimensions(file: File): Promise<{ width: number; height: number }> {
  // `<img>` cannot decode TIFF; its header gives the displayed size (Orientation applied).
  if (typeof file.slice === 'function' && file.size >= 8 && isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) {
    const { readTiffDimensions } = await import('./tiffDecoder');
    return readTiffDimensions(new Uint8Array(await file.arrayBuffer()));
  }
  const url = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      img.src = url;
    });

    return {
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadWithImageElement(
  file: File,
  target: { width: number; height: number; resized: boolean },
  extractedProfile: ReturnType<typeof extractColorProfileFromBytes>,
  dpi: number | null,
  sourceProvenance: RasterSourceProvenance,
): Promise<OpenedImage> {
  const url = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });

    if (!context) {
      throw new Error('Canvas 2D is unavailable for image decode fallback.');
    }

    context.drawImage(image, 0, 0, target.width, target.height);

    return {
      bitmap: canvas,
      width: canvas.width,
      height: canvas.height,
      originalWidth: image.naturalWidth,
      originalHeight: image.naturalHeight,
      name: file.name.replace(/\.[^.]+$/, '') || 'Imported image',
      resized: target.resized,
      colorProfile: extractedProfile.summary,
      embeddedColorProfile: extractedProfile.data,
      dpi,
      sourceProvenance,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * An sRGB photo opens into an sRGB editor: nothing a person would notice changed, so nothing is announced
 * (the status bar still names the profile). A wider-gamut source is worth one plain sentence.
 */
export function imageColorProfileWarning(profile: Readonly<{ source: string; name: string }>): string | null {
  if (profile.source !== 'embedded' || /\bsRGB\b/i.test(profile.name)) return null;
  return `This photo’s colours (${profile.name}) were converted to sRGB for editing.`;
}

function joinedImageWarnings(opened: OpenedImage): string | null {
  const warnings: string[] = [];

  if (opened.resized) {
    warnings.push(imageResizeWarning(opened.name, opened.originalWidth, opened.originalHeight, opened.width, opened.height));
  }

  const profile = imageColorProfileWarning(opened.colorProfile);
  if (profile) warnings.push(profile);

  return warnings.length > 0 ? warnings.join(' ') : null;
}

function fitWithinTextureLimit(
  width: number,
  height: number,
  maxTextureSize: number | undefined,
  allowResize = true,
): { width: number; height: number; resized: boolean } {
  if (!maxTextureSize || width <= maxTextureSize && height <= maxTextureSize) {
    return { width, height, resized: false };
  }

  if (!allowResize) throw new TextureLimitError(textureLimitError({ width, height }, maxTextureSize)!);

  const scale = Math.min(maxTextureSize / width, maxTextureSize / height);
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    resized: true,
  };
}
