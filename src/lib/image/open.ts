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
}

export interface ImportedLayer {
  layer: Layer;
  warning: string | null;
}

export function isSupportedImageFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return (
    file.type.startsWith('image/') ||
    name.endsWith('.png') ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.webp')
  );
}

export async function openImageFile(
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
    probedDimensions ?? probeImageDimensions(file),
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
    const [decodedBitmap, sourceProvenance] = await Promise.all([
      createImageBitmap(file, {
        colorSpaceConversion: 'default',
        imageOrientation: 'from-image',
        premultiplyAlpha: 'none',
        resizeHeight: target.height,
        resizeQuality: 'high',
        resizeWidth: target.width,
      }),
      sourceProvenancePromise,
    ]);
    // An unscaled source that declares no colour transform was decoded without
    // one, so the Canvas2D normalization below would change nothing but the
    // backing storage — to premultiplied 8-bit, which destroys RGB beneath
    // zero alpha. Upload the straight-alpha bitmap instead. A resized source
    // has already been resampled by `createImageBitmap` and stays on the
    // existing path: resampling loss is a separate, acknowledged case.
    const exactAlpha = !target.resized && declaresNoColorTransform(sourceBytes);
    const bitmap = exactAlpha ? decodedBitmap : normalizeBitmapToSrgbSurface(decodedBitmap, target.width, target.height);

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

export async function decodeToDocument(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  options: OpenImageOptions = {},
) {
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
