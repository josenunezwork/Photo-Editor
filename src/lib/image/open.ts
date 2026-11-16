import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer, type RasterSourceImportMode, type RasterSourceProvenance } from '@/model/Layer';
import type { Point } from '@/model/types';

import type { ResourceManager } from '@/engine/ResourceManager';
import { createDocumentColorSettings, extractColorProfileFromBytes, type ColorProfileSummary } from './colorProfile';
import { extractImageDensityFromBytes } from './density';
import { createRasterSourceProvenance } from './sourceProvenance';
import { declaresNoColorTransform } from './srgbSource';
import { dimensionText } from '@/lib/shell/copyFormat';
import { PNG_SIGNATURE } from './encodedDimensions';
import { decodeImageInWorker } from './decodeWorkerClient';
import { probeImageDimensionsFast } from './fastHeaderProbe';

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

interface BrowserImageDecoderInstance {
  decode(): Promise<{ image: VideoFrame }>;
  close(): void;
}

interface BrowserImageDecoderConstructor {
  new (init: {
    data: ReadableStream<Uint8Array>;
    type: string;
    desiredWidth: number;
    desiredHeight: number;
    colorSpaceConversion?: 'default' | 'none';
    preferAnimation?: boolean;
  }): BrowserImageDecoderInstance;
  isTypeSupported?(type: string): Promise<boolean>;
}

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
  preserveExistingResources?: boolean;
  /**
   * A probe already taken for this same `File` by {@link probePlacedImageSourceSize}.
   * Reused only when the `File` identity matches, and only for the natural
   * dimensions — the texture fit is always re-derived from `maxTextureSize`.
   */
  probe?: PlacedImageProbe;
  /**
   * Uploads a screen-resolution preview first for large JPEGs/WebPs and resolves
   * `fullResolutionReady` after the next paint so the editor opens without blocking on full decode.
   */
  progressive?: boolean;
  uploadPreviewToLayer?: ScaledLayerUploader;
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
  file: File,
  options: OpenImageOptions = {},
  sourceImportMode: RasterSourceImportMode = 'open',
): Promise<OpenedImage> {
  // An admission probe for this exact File already read the natural size through
  // the same `<img>` path, so re-loading it would decode the header twice for one
  // gesture. The identity check is on the File object itself: dimensions from any
  // other source could silently mis-scale the layer.
  const probedDimensions = options.probe?.file === file ? options.probe.source : null;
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
  const sourceProvenancePromise = createRasterSourceProvenance(file, sourceImportMode, content);
  const target = fitWithinTextureLimit(dimensions.width, dimensions.height, options.maxTextureSize);

  const workerSurface = await decodeImageInWorker({ file, ...target, preview: false });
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
): Promise<TexImageSource> {
  const workerSurface = await decodeImageInWorker({ file, ...target, preview: false });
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
  const dimensions = await probeImageDimensions(file);
  const target = fitWithinTextureLimit(dimensions.width, dimensions.height, maxTextureSize);

  return { file, width: target.width, height: target.height, source: dimensions };
}

/**
 * Decode an archive-owned image through the same browser-managed color path as
 * a directly opened raster, then freeze the normalized sRGB surface into an
 * ImageBitmap that can be retained and explicitly closed by project importers.
 */
export async function decodeBlobToSrgbBitmap(blob: Blob): Promise<ImageBitmap> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('This browser cannot decode archived image layers.');
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  // JPEG and WebP use the browser decoder; only a PNG needs the exact-alpha codec chunk.
  if (PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('./pngDecoder');
    if (canDecodePngWithoutColorConversion(bytes)) {
      const pixels = await decodePngPixels(bytes);
      return createImageBitmap(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height, { colorSpace: 'srgb' }), {
        colorSpaceConversion: 'none', imageOrientation: 'from-image', premultiplyAlpha: 'none',
      });
    }
  }

  const decoded = await createImageBitmap(blob, {
    colorSpaceConversion: 'default',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
  });

  // Archive images are never resampled here, so the same rule as `openImageFile`
  // applies: an untagged source needs no sRGB normalization pass, and skipping
  // it keeps the alpha straight all the way to the texture upload.
  if (declaresNoColorTransform(bytes)) {
    return decoded;
  }

  const normalized = normalizeBitmapToSrgbSurface(decoded, decoded.width, decoded.height);

  if (typeof ImageBitmap !== 'undefined' && normalized instanceof ImageBitmap) {
    return normalized;
  }

  return createImageBitmap(normalized, {
    colorSpaceConversion: 'none',
    imageOrientation: 'from-image',
    premultiplyAlpha: 'none',
  });
}

/**
 * `createImageBitmap(..., { colorSpaceConversion: 'default' })` applies the
 * embedded profile, but its destination space is browser-defined. Drawing the
 * result once into an explicitly sRGB 2D surface normalizes the bytes that the
 * WebGL upload consumes with UNPACK_COLORSPACE_CONVERSION_WEBGL disabled. The
 * Node test seam has no DOM and keeps the synthetic bitmap unchanged.
 */
function normalizeBitmapToSrgbSurface(bitmap: ImageBitmap, width: number, height: number): TexImageSource {
  if (typeof document === 'undefined') {
    return bitmap;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });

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

function drawCanvasSourceToSrgbSurface(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });
  if (!context) {
    throw new Error('An sRGB decode surface is unavailable in this browser.');
  }
  context.drawImage(source, 0, 0, width, height);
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
  const Decoder = (globalThis as { ImageDecoder?: BrowserImageDecoderConstructor }).ImageDecoder;
  const mime = progressiveDecoderMime(file);
  if (typeof Decoder === 'function' && typeof document !== 'undefined' && typeof file.stream === 'function' && mime) {
    try {
      const supported = typeof Decoder.isTypeSupported === 'function'
        ? await Decoder.isTypeSupported(mime)
        : true;
      if (supported) {
        const decoder = new Decoder({
          data: file.stream(),
          type: mime,
          desiredWidth: width,
          desiredHeight: height,
          colorSpaceConversion: 'default',
          preferAnimation: false,
        });
        try {
          const { image } = await decoder.decode();
          try {
            return drawCanvasSourceToSrgbSurface(image, width, height);
          } finally {
            image.close();
          }
        } finally {
          decoder.close();
        }
      }
    } catch {
      // Fall back to createImageBitmap when a stream cannot be DCT-scaled by ImageDecoder.
    }
  }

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

function yieldUntilAfterNextPaint(): Promise<void> {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.setTimeout(resolve, 0);
    };
    window.requestAnimationFrame(finish);
    window.setTimeout(finish, 50);
  });
}

export async function decodeToDocument(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  options: OpenImageOptions = {},
): Promise<{
  document: ReturnType<typeof createDocument>;
  warning: string | null;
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
    const target = fitWithinTextureLimit(dimensions.width, dimensions.height, options.maxTextureSize);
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
          await yieldUntilAfterNextPaint();
          const fullBitmap = await decodeFullResolutionBitmap(file, target, sourceBytes);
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

async function probeImageDimensions(file: File): Promise<{ width: number; height: number }> {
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
): { width: number; height: number; resized: boolean } {
  if (!maxTextureSize || width <= maxTextureSize && height <= maxTextureSize) {
    return { width, height, resized: false };
  }

  const scale = Math.min(maxTextureSize / width, maxTextureSize / height);
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    resized: true,
  };
}

function imageResizeWarning(name: string, originalWidth: number, originalHeight: number, width: number, height: number): string {
  return `${name} was resized from ${dimensionText(originalWidth, originalHeight)} to ${dimensionText(width, height)} to fit the GPU texture limit.`;
}
