import { createDocument } from '@/model/Document';
import { createRasterLayer, type AiMade, type Layer, type RasterSourceImportMode, type RasterSourceProvenance } from '@/model/Layer';
import type { Point } from '@/model/types';

import type { ResourceManager } from '@/engine/ResourceManager';
import { readFileAiMark } from '@/lib/export/fileAiMark';
import { createDocumentColorSettings, extractColorProfileFromBytes, TIFF_PROFILE_NOT_APPLIED, type ColorProfileSummary } from './colorProfile';
import { extractImageDensityFromBytes } from './density';
import { createRasterSourceProvenance } from './sourceProvenance';
import { declaresNoColorTransform } from './srgbSource';
import { imageImportNoteCopy, imageResizeWarning } from './imageOpenCopy';
import { TextureLimitError, textureLimitError } from '@/lib/platform/gpuTextureLimits';
import { PNG_SIGNATURE } from './encodedDimensions';
import { afterImagePaint } from './afterImagePaint';
import { createImageDecodeSession, decodeImageInWorker, unpackDecodedImageSurface, type DecodedImageSurface, type DeepDecodedPixels, type ImageDecodeRequest, type ImageWorkerDecoder } from './decodeWorkerClient';
import { isTiffSignature } from './openableImageFile';
import { probeImageDimensionsFast } from './fastHeaderProbe';
import { uprightWebpSource } from './webpTurn';
import { decodeForeignImageSurface, toBrowserDecodableImageFile, type ForeignImageSurface } from './foreignImageFormat';
import type { Rgba8Pixels } from '@/lib/export/pngWriter';
import type { JpegWithoutEnd } from './jpegWithoutEnd';

export interface OpenedImage {
  bitmap: TexImageSource;
  /**
   * Straight RGBA when the decode produced it: exact source values for a full-size plain PNG or TIFF, and the
   * browser's colour-converted or resized result for other sources that may carry alpha. Absent when
   * only `bitmap` is available (JPEG, untagged browser decodes, or a readback too large to allocate).
   */
  pixels?: { width: number; height: number; data: Uint8Array };
  /** The file's 16 bits per channel, when `deepSource` asked for them and they could be read. `bitmap` is the same image in 8. */
  deepPixels?: DeepDecodedPixels;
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
  /** AI mark read from the opened file's XMP metadata, if present. */
  aiMade?: AiMade;
  /** What the 8-bit sRGB open dropped or approximated (see {@link imageImportNotes}); absent when nothing. */
  importNotes?: readonly string[];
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
  /** Upload these instead of `bitmap` when present: the preview's document says it holds 16 bits. */
  readonly deepPixels?: DeepDecodedPixels;
  readonly width: number;
  readonly height: number;
  close(): void;
}

const PROGRESSIVE_PREVIEW_MAX_EDGE = 2_048;
/** Two gigabytes of pixels, where Chromium itself refuses. A header of a few bytes can ask for eight times that. */
const MAX_BROWSER_DECODE_PIXELS = 2 ** 29;
/** The browser applies the embedded profile and EXIF orientation and hands back straight alpha. */
const BROWSER_DECODE = { colorSpaceConversion: 'default', imageOrientation: 'from-image', premultiplyAlpha: 'none' } as const;

/** What the file says about itself, apart from the decoded pixels. */
type OpenedImageDetails = Omit<OpenedImage, 'bitmap' | 'pixels' | 'deepPixels'>;
type OpenedSurface = Pick<OpenedImage, 'bitmap' | 'pixels' | 'deepPixels'>;
interface FittedTarget { width: number; height: number; resized: boolean }
interface DecodedDocument {
  document: ReturnType<typeof createDocument>;
  warning: string | null;
  /** The device limit reduced the document's editing dimensions. */
  resized?: true;
  fullResolutionReady?: Promise<OpenedFullResolutionImage | null>;
}
const warmedOpens = new WeakMap<File, Promise<OpenedImage>>();
/**
 * JPEGs without their end that a person opened and was told about. Revert and a lost graphics context read the
 * same `File` again and must get the same picture; a batch reads its own `File` and still gets the refusal.
 */
const openedWithoutEnd = new WeakMap<File, JpegWithoutEnd>();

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
  /** A HEIC or camera RAW measured with `keepPixels`: its size is only known once decoded, so the decode waits here. */
  readonly kept?: KeptForeignPixels;
}

/** Decoded pixels with one owner: `take` hands them over once, `release` frees them unused. Afterwards nothing here refers to them. */
export interface KeptForeignPixels {
  take(): ForeignImageSurface | null;
  release(): void;
}

function keepForeignPixels(surface: ForeignImageSurface): KeptForeignPixels {
  let held = surface as ForeignImageSurface | null;
  const take = (): ForeignImageSurface | null => {
    const taken = held;
    held = null;
    return taken;
  };
  return {
    take,
    release: () => {
      const unused = take();
      if (unused && 'bitmap' in unused) unused.bitmap.close();
    },
  };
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
   * Only a person opening a photo on the screen asks for this, so it also opens a JPEG whose end is missing,
   * with a warning that says so. Batches leave it out and get the refusal.
   */
  progressive?: boolean;
  uploadPreviewToLayer?: ScaledLayerUploader;
  /** Read a 16-bit source's own values as well (see {@link sourceKeepsDepth}). `decodeToDocument` asks by itself. */
  deepSource?: boolean;
  /** Given only by a renderer that stores layers in 16 bits; a 16-bit source then opens as a 16-bit document. */
  uploadDeepToLayer?: (layerId: string, pixels: DeepDecodedPixels) => void;
  /**
   * SHA-256 (lowercase hex) of the picked file's bytes when the caller has already hashed them, as bulk
   * ingest does to find duplicates. The source provenance reuses it instead of hashing the file again.
   */
  sourceSha256?: string;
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
  const pending = openImageFileInternal(file, { deepSource: true }, 'open');
  warmedOpens.set(file, pending);
  void pending.catch(() => {
    if (warmedOpens.get(file) === pending) {
      warmedOpens.delete(file);
    }
  });
}

/** Drops an unconsumed warmed open and closes its decoded surface once ready. */
export function releaseWarmedImageOpen(file: File): void {
  const cached = warmedOpens.get(file);
  if (!cached) return;
  warmedOpens.delete(file);
  void cached.then(
    warmed => { closeBitmap(warmed.bitmap); },
    () => undefined,
  );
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

async function probeDimensionsWithoutWholeFileRead(
  file: File,
  sourceImportMode: RasterSourceImportMode,
): Promise<{ width: number; height: number } | null> {
  if (sourceImportMode === 'open') {
    return probeImageDimensionsFast(file);
  }
  if (await isTiffFile(file)) {
    return probeImageDimensionsFast(file);
  }
  return withLoadedImageElement(file, image => ({
    width: image.naturalWidth,
    height: image.naturalHeight,
  }));
}

async function openImageFileInternal(
  pickedFile: File,
  options: OpenImageOptions = {},
  sourceImportMode: RasterSourceImportMode = 'open',
): Promise<OpenedImage> {
  // On the page a HEIC is decoded and colour-converted in a worker. A caller decoding in place keeps the PNG route below.
  const foreign = options.decodeSurface ? null : keptSurfaceFor(pickedFile, options) ?? await decodeForeignImageSurface(pickedFile, options.maxTextureSize);
  if (foreign) return openedForeignImage(pickedFile, foreign, sourceImportMode);
  // Otherwise HEIC arrives here as a lossless PNG of the same name; every other file (TIFF included) is unchanged.
  const file = openedWithoutEnd.get(pickedFile)?.closed ?? await toBrowserDecodableImageFile(pickedFile);
  // An admission probe for this exact File already read the natural size through
  // the same `<img>` path, so re-loading it would decode the header twice for one
  // gesture. The identity check is on the File object itself: dimensions from any
  // other source could silently mis-scale the layer.
  const probedDimensions = options.probe?.file === pickedFile ? options.probe.source : null;
  const [probed, content] = await Promise.all([
    probedDimensions ?? probeDimensionsWithoutWholeFileRead(file, sourceImportMode),
    file.arrayBuffer(),
  ]);
  const sourceBytes = new Uint8Array(content);
  // A TIFF whose IFD falls outside the bounded header probe reuses the single full-file read above.
  const dimensions = probed ?? (isTiffSignature(sourceBytes)
    ? await readTiffDimensionsFromBytes(sourceBytes)
    : await probeImageDimensions(file));
  const extractedProfile = extractColorProfileFromBytes(sourceBytes);
  // The declared density is kept as authored even when the pixels are downscaled
  // to fit the GPU texture limit: the file's stated dpi is what the user set, and
  // the resize is already surfaced as its own warning.
  const dpi = extractImageDensityFromBytes(sourceBytes);
  // Read here: the worker decode below takes the bytes over and leaves this view empty.
  const importNotes = imageImportNotes(sourceBytes, documentNameFromFile(file));
  const aiMade = readFileAiMark(sourceBytes);
  // Provenance names the file the person chose (HEIC), not the PNG it was converted to.
  const sourceProvenancePromise = pickedFile === file || options.sourceSha256
    ? createRasterSourceProvenance(pickedFile, sourceImportMode, pickedFile === file ? content : undefined, options.sourceSha256)
    : pickedFile.arrayBuffer().then(original => createRasterSourceProvenance(pickedFile, sourceImportMode, original));
  // Observed below; this keeps an early decode failure from leaving it unhandled.
  sourceProvenancePromise.catch(() => undefined);
  const target = fitWithinTextureLimit(dimensions.width, dimensions.height, options.maxTextureSize, options.allowTextureLimitResize);

  const deepSource = options.deepSource === true && await sourceKeepsDepth(sourceBytes, target);
  const request = { file, ...target, preview: false, ...(deepSource ? { deepSource } : {}) };
  // A worker decode takes over the bytes read above (transferred, not copied) instead of reading the file
  // again; everything this thread needs from them was taken already, and the fallbacks below run only
  // when there is no worker, in which case nothing was handed over.
  // Ordering: provenance (above) starts its digest before the bytes are handed to the worker here.
  const workerSurface = await (options.decodeSurface
    ? options.decodeSurface(request, sourceBytes)
    : (options.decodeWorker ?? decodeImageInWorker)({ ...request, bytes: sourceBytes }))
    // Neither TIFF nor 16-bit values come from the browser decoders below, so without a worker they decode on this thread.
    ?? (deepSource || isTiffSignature(sourceBytes) ? await decodeOnThisThread(request, sourceBytes) : null);
  // Without a worker: exact PNG pixels, then the browser decoder, then an `<img>` drawn to a canvas.
  const surface: OpenedSurface | null = workerSurface
    ?? await decodeExactPng(target, sourceBytes)
    ?? (typeof createImageBitmap === 'function' ? { bitmap: await decodeWithBrowser(file, target, sourceBytes) } : null);
  if (!surface) return { ...await loadWithImageElement(file, target, extractedProfile, dpi, await sourceProvenancePromise), ...(aiMade ? { aiMade } : {}), importNotes };
  let sourceProvenance = null as Awaited<typeof sourceProvenancePromise> | null;
  try {
    sourceProvenance = await sourceProvenancePromise;
  } catch (error) {
    // The decoded bitmap is not yet owned by a caller; release it.
    closeBitmap(surface.bitmap);
    throw error;
  }
  return {
    ...surface, width: target.width, height: target.height,
    originalWidth: dimensions.width, originalHeight: dimensions.height,
    name: documentNameFromFile(file), resized: target.resized,
    colorProfile: extractedProfile.summary, embeddedColorProfile: extractedProfile.data,
    dpi, sourceProvenance, ...(aiMade ? { aiMade } : {}), importNotes,
  };
}

/** The pixels the size check for this exact `File` already decoded, unless they no longer fit the live texture limit. */
function keptSurfaceFor(file: File, { probe, maxTextureSize }: OpenImageOptions): ForeignImageSurface | null {
  if (probe?.file !== file || !probe.kept) return null;
  const { width, height } = probe.source;
  if (!maxTextureSize || (width <= maxTextureSize && height <= maxTextureSize)) return probe.kept.take();
  probe.kept.release();
  return null;
}

/** The same `OpenedImage` the PNG route gives for a HEIC that fits the texture limit; the worker did that route's decode. */
async function openedForeignImage(pickedFile: File, foreign: ForeignImageSurface, sourceImportMode: RasterSourceImportMode): Promise<OpenedImage> {
  const { foreign: details, ...payload } = foreign;
  const surface = unpackDecodedImageSurface(payload);
  try {
    const header = await (await import('./foreignImageDecode')).standInPngHeader(details.iccProfile);
    const extractedProfile = extractColorProfileFromBytes(header);
    const pickedBytes = await pickedFile.arrayBuffer();
    const sourceProvenance = await createRasterSourceProvenance(pickedFile, sourceImportMode, pickedBytes);
    const aiMade = readFileAiMark(new Uint8Array(pickedBytes));
    return {
      ...surface, width: details.width, height: details.height,
      originalWidth: details.width, originalHeight: details.height,
      name: documentNameFromFile(pickedFile), resized: false,
      colorProfile: extractedProfile.summary, embeddedColorProfile: extractedProfile.data,
      dpi: extractImageDensityFromBytes(header), sourceProvenance, ...(aiMade ? { aiMade } : {}),
    };
  } catch (error) {
    closeBitmap(surface.bitmap);
    throw error;
  }
}

async function decodeFullResolutionSurface(
  file: File,
  target: FittedTarget,
  sourceBytes: Uint8Array,
  previewPaint: Promise<void>,
  decode: ImageWorkerDecoder,
  deepSource: boolean,
): Promise<OpenedSurface> {
  // The worker can decode while the preview presents. Even a fast worker must
  // leave time for that preview before handing over the full bitmap or falling
  // back to decoding and normalizing on the main thread. It takes over the bytes
  // already read for the preview's details rather than reading the file again.
  const request = { file, ...target, preview: false, ...(deepSource ? { deepSource } : {}) };
  const surface = await decode({ ...request, bytes: sourceBytes }).finally(() => previewPaint)
    ?? (deepSource ? await decodeOnThisThread(request, sourceBytes) : null);
  // The document already says 16 bits, so an 8-bit answer must not land in it quietly.
  if (deepSource && !surface?.deepPixels) throw new Error('The image’s 16-bit pixels could not be read.');
  return surface ?? await decodeExactPng(target, sourceBytes) ?? { bitmap: await decodeWithBrowser(file, target, sourceBytes) };
}

/** Exact straight pixels for an unscaled PNG that declares no colour transform; null for anything else. */
async function decodeExactPng(target: FittedTarget, sourceBytes: Uint8Array): Promise<OpenedSurface | null> {
  const pixels = target.resized ? null : await decodeUntransformedPng(sourceBytes);
  return pixels ? { bitmap: straightImageData(pixels), pixels } : null;
}

async function decodeWithBrowser(file: File, target: FittedTarget, sourceBytes: Uint8Array): Promise<TexImageSource> {
  const decodedBitmap = await createImageBitmap(file, {
    ...BROWSER_DECODE,
    ...(target.resized ? { resizeHeight: target.height, resizeQuality: 'high' as const, resizeWidth: target.width } : {}),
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
 *
 * A caller that goes on to open the file passes `keepPixels`: measuring a HEIC or camera RAW decodes all of
 * it, and the open then uses those pixels. That caller must call `kept?.release()` on every way out.
 */
export async function probePlacedImageSourceSize(
  file: File,
  maxTextureSize: number | undefined,
  { keepPixels = false }: { keepPixels?: boolean } = {},
): Promise<PlacedImageProbe> {
  const surface = keepPixels ? await decodeForeignImageSurface(file, maxTextureSize, { browserColour: true }) : null;
  if (surface) {
    const { width, height } = surface.foreign;
    return { file, width, height, source: { width, height }, kept: keepForeignPixels(surface) };
  }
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

  const source = await uprightWebpSource(blob);
  if ('data' in source) return createImageBitmap(source, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const bytes = content ?? new Uint8Array(await blob.arrayBuffer());
  // JPEG and WebP use the browser decoder; only a PNG needs the exact-alpha codec chunk.
  const pixels = await decodeUntransformedPng(bytes).catch(async (error: unknown) => {
    const { PngDecodeError } = await import('./pngDecoder');
    if (error instanceof PngDecodeError) throw new ImageDecodeError(error.message, { cause: error });
    throw error;
  });
  if (pixels) {
    return createImageBitmap(straightImageData(pixels), {
      colorSpaceConversion: 'none', imageOrientation: 'from-image', premultiplyAlpha: 'none',
    });
  }

  const decoded = await createImageBitmap(source, BROWSER_DECODE).catch((error: unknown) => {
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

async function decodePreviewSurface(file: File, width: number, height: number, decode: ImageWorkerDecoder): Promise<TexImageSource> {
  const workerSurface = await decode({ file, width, height, resized: true, preview: true });
  if (workerSurface) return workerSurface.bitmap;
  const decoded = await createImageBitmap(file, { ...BROWSER_DECODE, resizeWidth: width, resizeHeight: height, resizeQuality: 'low' });
  return normalizeBitmapToSrgbSurface(decoded, width, height);
}

export async function decodeToDocument(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  options: OpenImageOptions = {},
): Promise<DecodedDocument> {
  let withoutEnd = openedWithoutEnd.get(file) ?? null;
  if (!withoutEnd) {
    try {
      return await decodeWholeFileToDocument(file, resources, uploadToLayer, options);
    } catch (error) {
      withoutEnd = options.progressive
        ? await import('./jpegWithoutEnd').then(({ readJpegWithoutEnd }) => readJpegWithoutEnd(file)).catch(() => null)
        : null;
      if (!withoutEnd) throw error;
    }
  }
  openedWithoutEnd.set(file, withoutEnd);
  try {
    // At full size at once: the preview's own reader would meet the file without its end again.
    const decoded = await decodeWholeFileToDocument(file, resources, uploadToLayer, { ...options, progressive: false });
    return { ...decoded, warning: [withoutEnd.note, decoded.warning].filter(Boolean).join(' ') };
  } catch (error) {
    openedWithoutEnd.delete(file);
    throw error;
  }
}

async function decodeWholeFileToDocument(
  file: File,
  resources: ResourceManager,
  uploadToLayer: LayerUploader,
  options: OpenImageOptions,
): Promise<DecodedDocument> {
  const uploadPreview = options.uploadPreviewToLayer;
  if (
    options.progressive &&
    uploadPreview &&
    !warmedOpens.has(file) &&
    progressiveDecoderMime(file) !== null &&
    typeof createImageBitmap === 'function' &&
    // A HEIC photo under a .jpg name is not what the preview decoders read: it opens converted, below.
    await toBrowserDecodableImageFile(file) === file
  ) {
    const probedDimensions = options.probe?.file === file ? options.probe.source : null;
    const dimensions = probedDimensions ?? await probeDimensionsForImport(file, 'open');
    const target = fitWithinTextureLimit(dimensions.width, dimensions.height, options.maxTextureSize, options.allowTextureLimitResize);
    if (Math.max(target.width, target.height) > PROGRESSIVE_PREVIEW_MAX_EDGE) {
      return openWithPreview(file, resources, uploadPreview, dimensions, target, options);
    }
    // A WebP with an axis-swapping EXIF tag can need a browser probe. Reuse
    // this file's measured size when it goes straight to the full decode.
    options = { ...options, probe: { file, width: target.width, height: target.height, source: dimensions } };
  }

  const uploadDeep = options.uploadDeepToLayer;
  const opened = await openImageFile(file, { ...options, deepSource: uploadDeep !== undefined }, 'open');
  const deepPixels = uploadDeep ? opened.deepPixels : undefined;
  const { layer, document } = documentForImage(opened, deepPixels !== undefined);
  uploadLayerSource(resources, layer.id, opened.bitmap, () => {
    if (!options.preserveExistingResources) {
      resources.disposeAll();
    }
    resources.createLayerSourceTexture(layer);
    if (uploadDeep && deepPixels) uploadDeep(layer.id, deepPixels);
    else uploadToLayer(layer.id, opened.bitmap);
  });

  return {
    document,
    ...(opened.resized ? { resized: true } : {}),
    warning: joinedImageWarnings(opened, deepPixels !== undefined),
  };
}

/** Shows a screen-resolution preview now; the full decode follows on `fullResolutionReady`. */
async function openWithPreview(
  file: File,
  resources: ResourceManager,
  uploadPreview: ScaledLayerUploader,
  dimensions: { width: number; height: number },
  target: FittedTarget,
  options: OpenImageOptions,
): Promise<DecodedDocument> {
  const scale = PROGRESSIVE_PREVIEW_MAX_EDGE / Math.max(target.width, target.height);
  const previewWidth = Math.max(1, Math.round(target.width * scale));
  const previewHeight = Math.max(1, Math.round(target.height * scale));
  // One worker serves the preview and then the full-size decode.
  const session = createImageDecodeSession();
  try {
    return await openWithPreviewSession(file, resources, uploadPreview, dimensions, target, options, {
      session, previewWidth, previewHeight,
    });
  } catch (error) {
    session.dispose();
    throw error;
  }
}

async function openWithPreviewSession(
  file: File,
  resources: ResourceManager,
  uploadPreview: ScaledLayerUploader,
  dimensions: { width: number; height: number },
  target: FittedTarget,
  options: OpenImageOptions,
  { session, previewWidth, previewHeight }: {
    session: ReturnType<typeof createImageDecodeSession>;
    previewWidth: number;
    previewHeight: number;
  },
): Promise<DecodedDocument> {
  const [preview, read] = await Promise.allSettled([
    decodePreviewSurface(file, previewWidth, previewHeight, session.decode),
    file.arrayBuffer(),
  ]);
  if (preview.status === 'rejected') throw preview.reason;
  if (read.status === 'rejected') {
    // The preview decoded but the file can no longer be read: nothing will upload it, so release it here.
    closeBitmap(preview.value);
    throw read.reason;
  }
  const previewBitmap = preview.value;
  const sourceBytes = new Uint8Array(read.value);
  const extractedProfile = extractColorProfileFromBytes(sourceBytes);
  const details: OpenedImageDetails = {
    width: target.width,
    height: target.height,
    originalWidth: dimensions.width,
    originalHeight: dimensions.height,
    name: documentNameFromFile(file),
    resized: target.resized,
    colorProfile: extractedProfile.summary,
    embeddedColorProfile: extractedProfile.data,
    dpi: extractImageDensityFromBytes(sourceBytes),
    sourceProvenance: await createRasterSourceProvenance(file, 'open', read.value),
    aiMade: readFileAiMark(sourceBytes),
    importNotes: imageImportNotes(sourceBytes, documentNameFromFile(file)),
  };
  const deepSource = options.uploadDeepToLayer !== undefined && await sourceKeepsDepth(sourceBytes, target);
  const { layer, document } = documentForImage(details, deepSource);
  uploadLayerSource(resources, layer.id, previewBitmap, () => {
    if (!options.preserveExistingResources) {
      resources.disposeAll();
    }
    uploadPreview(layer.id, previewBitmap, target.width, target.height);
  });

  const fullResolutionReady: Promise<OpenedFullResolutionImage | null> = (async () => {
    try {
      const { bitmap: fullBitmap, deepPixels } = await decodeFullResolutionSurface(file, target, sourceBytes, afterImagePaint(), session.decode, deepSource);
      return {
        layerId: layer.id,
        bitmap: fullBitmap,
        ...(deepPixels ? { deepPixels } : {}),
        width: target.width,
        height: target.height,
        close: () => closeBitmap(fullBitmap),
      };
    } catch {
      return null;
    } finally {
      session.dispose();
    }
  })();

  return {
    document,
    ...(target.resized ? { resized: true } : {}),
    warning: joinedImageWarnings(details, deepSource),
    fullResolutionReady,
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
    aiMade: opened.aiMade,
    sourceProvenance: opened.sourceProvenance,
  });
  uploadLayerSource(resources, layer.id, opened.bitmap, () => {
    resources.createLayerSourceTexture(layer);
    uploadToLayer(layer.id, opened.bitmap);
  });

  return {
    layer,
    warning: joinedImageWarnings(opened),
  };
}

/** The single-layer document an opened image becomes: its size, density and colour settings come from the file. */
function documentForImage(image: OpenedImageDetails, deep: boolean): { layer: Layer; document: ReturnType<typeof createDocument> } {
  const layer = createRasterLayer({
    name: image.name,
    width: image.width,
    height: image.height,
    aiMade: image.aiMade,
    sourceProvenance: image.sourceProvenance,
  });
  const document = createDocument({
    name: image.name,
    width: image.width,
    height: image.height,
    dpi: image.dpi ?? undefined,
    colorSettings: createDocumentColorSettings(image.colorProfile),
    ...(deep ? { bitDepth: 16 as const } : {}),
    embeddedColorProfile: image.embeddedColorProfile,
    layers: [layer],
    activeLayerId: layer.id,
  });
  return { layer, document };
}

/** Runs one layer's texture upload. A failure releases that layer's resources; the decoded source is closed either way. */
function uploadLayerSource(resources: ResourceManager, layerId: string, source: TexImageSource, upload: () => void): void {
  try {
    upload();
  } catch (error) {
    resources.dispose(layerId);
    throw error;
  } finally {
    closeBitmap(source);
  }
}

function closeBitmap(source: TexImageSource): void {
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    source.close();
  } else if (
    (typeof HTMLCanvasElement !== 'undefined' && source instanceof HTMLCanvasElement)
    || (typeof OffscreenCanvas !== 'undefined' && source instanceof OffscreenCanvas)
  ) {
    source.width = 0;
    source.height = 0;
  }
}

function documentNameFromFile(file: File): string {
  return file.name.replace(/\.[^.]+$/, '') || 'Imported image';
}

/**
 * Exact straight RGBA for a PNG that declares no colour transform, or null for any other file
 * (which keeps the browser decode path). Callers skip it for a resized target: resampling is the browser's.
 */
async function decodeUntransformedPng(bytes: Uint8Array): Promise<Rgba8Pixels | null> {
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return null;
  const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('./pngDecoder');
  return canDecodePngWithoutColorConversion(bytes) ? decodePngPixels(bytes) : null;
}

/**
 * ImageData is a straight-alpha TexImageSource. Do not draw it into a canvas before either GPU
 * upload or Library snapshot persistence: that premultiplies and loses RGB beneath zero alpha.
 */
function straightImageData(pixels: Rgba8Pixels): ImageData {
  // A view, not a copy: the decoded pixels are read-only from here on, as on the worker path.
  const { data } = pixels;
  return new ImageData(new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength), pixels.width, pixels.height, { colorSpace: 'srgb' });
}

async function decodeOnThisThread(request: ImageDecodeRequest, bytes: Uint8Array): Promise<DecodedImageSurface> {
  const { decodeImageSurface } = await import('./decodeImageSurface');
  return unpackDecodedImageSurface(await decodeImageSurface(request, bytes));
}

async function isTiffFile(file: File): Promise<boolean> {
  if (typeof file.slice !== 'function' || file.size < 8) return false;
  try {
    return isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()));
  } catch {
    return false;
  }
}

async function readTiffDimensionsFromBytes(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const { readTiffDimensions } = await import('./tiffDecoder');
  return readTiffDimensions(bytes);
}

async function probeImageDimensions(file: File): Promise<{ width: number; height: number }> {
  // `<img>` cannot decode TIFF; its header gives the displayed size (Orientation applied).
  if (await isTiffFile(file)) {
    const fast = await probeImageDimensionsFast(file);
    if (fast) return fast;
    return readTiffDimensionsFromBytes(new Uint8Array(await file.arrayBuffer()));
  }
  return withLoadedImageElement(file, image => ({
    width: image.naturalWidth,
    height: image.naturalHeight,
  }));
}

/** Loads `file` through an `<img>` and hands it to `read` before the object URL is revoked. */
async function withLoadedImageElement<T>(file: File, read: (image: HTMLImageElement) => T): Promise<T> {
  const url = URL.createObjectURL(file);

  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Unable to decode image "${file.name}".`));
      img.src = url;
    });
    return read(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadWithImageElement(
  file: File,
  target: FittedTarget,
  extractedProfile: ReturnType<typeof extractColorProfileFromBytes>,
  dpi: number | null,
  sourceProvenance: RasterSourceProvenance,
): Promise<OpenedImage> {
  return withLoadedImageElement(file, (image) => {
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
      name: documentNameFromFile(file),
      resized: target.resized,
      colorProfile: extractedProfile.summary,
      embeddedColorProfile: extractedProfile.data,
      dpi,
      sourceProvenance,
    };
  });
}

/**
 * An sRGB photo opens into an sRGB editor: nothing a person would notice changed, so nothing is announced
 * (the status bar still names the profile). A wider-gamut source is worth one plain sentence.
 */
export function imageColorProfileWarning(profile: Readonly<{ source: string; name: string; version?: string | null }>): string | null {
  // An embedded profile without a version is damaged (`summarizeIccProfile`): the browser leaves it out, so nothing was converted.
  if (profile.name === TIFF_PROFILE_NOT_APPLIED || (profile.source === 'embedded' && profile.version === null)) {
    return 'This photo’s embedded color profile could not be applied; its colors are shown as sRGB.';
  }
  if (profile.source !== 'embedded' || /\bsRGB\b/i.test(profile.name)) return null;
  return `This photo’s colors (${profile.name}) were converted to sRGB for editing.`;
}

const PNG_IHDR_BIT_DEPTH_AT = 24;
const DEEP_BYTES_PER_PIXEL = 8;
/** One project archive entry with its header (`DEFAULT_ARCHIVE_LIMITS.maxEntryExpandedBytes`). */
const MAX_DEEP_LAYER_BYTES = 512 * 1024 * 1024 - 16;
const TIFF_TAG = { newSubfileType: 254, bitsPerSample: 258, photometric: 262, sampleFormat: 339, iccProfile: 34675 } as const;
/** NewSubfileType bits for a reduced-resolution copy (1) and a transparency mask (4): neither is a page. */
const TIFF_NOT_A_PAGE = 0b101;
const TIFF_MAX_IFDS = 1024;

/**
 * Plain sentences for what the editor's 8-bit sRGB open cannot keep: pages after the first of a TIFF,
 * the colors of a CMYK TIFF with no profile (an ICC profile is converted, or warned about as not
 * applied, elsewhere), and samples deeper than 8 bits. Reads headers only; any malformed or truncated
 * header reads as nothing to say, never as an error.
 */
export function imageImportNotes(bytes: Uint8Array, name: string): string[] {
  if (bytes.length > PNG_IHDR_BIT_DEPTH_AT && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    const bits = bytes[PNG_IHDR_BIT_DEPTH_AT]!;
    return bits > 8 ? [imageImportNoteCopy.reducedTo8Bit(bits, false)] : [];
  }
  if (!isTiffSignature(bytes) || bytes.length < 8) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = bytes[0] === 0x49;
  const ifds: Map<number, number>[] = [];
  const seen = new Set<number>();
  for (let at = view.getUint32(4, little); at >= 8 && at + 2 <= bytes.length && !seen.has(at) && ifds.length < TIFF_MAX_IFDS;) {
    seen.add(at);
    const count = view.getUint16(at, little);
    const tags = new Map<number, number>();
    for (let index = 0; index < count && at + 2 + index * 12 + 12 <= bytes.length; index += 1) {
      const entry = at + 2 + index * 12;
      const type = view.getUint16(entry + 2, little);
      // The first value of a SHORT or LONG entry, inline or at its offset; a value outside the bytes reads as 0.
      const size = type === 3 ? 2 : type === 4 ? 4 : 0;
      const inline = size * view.getUint32(entry + 4, little) <= 4;
      const valueAt = inline ? entry + 8 : view.getUint32(entry + 8, little);
      const value = size === 0 || valueAt + size > bytes.length ? 0 : size === 2 ? view.getUint16(valueAt, little) : view.getUint32(valueAt, little);
      tags.set(view.getUint16(entry, little), value);
    }
    ifds.push(tags);
    const next = at + 2 + count * 12;
    at = next + 4 <= bytes.length ? view.getUint32(next, little) : 0;
  }
  const first = ifds[0];
  if (!first) return [];
  const notes: string[] = [];
  const pages = 1 + ifds.slice(1).filter(tags => ((tags.get(TIFF_TAG.newSubfileType) ?? 0) & TIFF_NOT_A_PAGE) === 0).length;
  if (pages > 1) notes.push(imageImportNoteCopy.firstPageOnly(name, pages));
  if (first.get(TIFF_TAG.photometric) === 5 && !first.has(TIFF_TAG.iccProfile)) notes.push(imageImportNoteCopy.cmykApproximated);
  const bits = first.get(TIFF_TAG.bitsPerSample) ?? 1;
  if (bits > 8) notes.push(imageImportNoteCopy.reducedTo8Bit(bits, first.get(TIFF_TAG.sampleFormat) === 3));
  return notes;
}

/**
 * Whether a full-size open can keep this file's own 16-bit whole-number values: a PNG that declares no colour
 * transform, or a TIFF. Floating-point (HDR) TIFFs still open in 8 bits, and so does a layer no project file could hold
 * in 16 bits. One just under that size may still not fit beside its 8-bit pixels; Save then says it kept 8.
 */
async function sourceKeepsDepth(bytes: Uint8Array, target: FittedTarget): Promise<boolean> {
  if (target.resized || DEEP_BYTES_PER_PIXEL * target.width * target.height > MAX_DEEP_LAYER_BYTES) return false;
  if (isTiffSignature(bytes)) {
    const { isSixteenBitIntegerTiff } = await import('./tiffDecoder');
    return isSixteenBitIntegerTiff(bytes);
  }
  if (bytes[PNG_IHDR_BIT_DEPTH_AT] !== 16 || !PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) return false;
  const { canDecodePng16WithoutColorConversion } = await import('./pngDecoder');
  return canDecodePng16WithoutColorConversion(bytes);
}

function joinedImageWarnings(opened: OpenedImageDetails, deep = false): string | null {
  const warnings: string[] = [];

  if (opened.resized) {
    warnings.push(imageResizeWarning(opened.name, opened.originalWidth, opened.originalHeight, opened.width, opened.height));
  }

  const profile = imageColorProfileWarning(opened.colorProfile);
  if (profile) warnings.push(profile);
  const reduced = imageImportNoteCopy.reducedTo8Bit(16, false);
  for (const note of opened.importNotes ?? []) warnings.push(deep && note === reduced ? imageImportNoteCopy.keptAt16Bit : note);

  return warnings.length > 0 ? warnings.join(' ') : null;
}

function fitWithinTextureLimit(
  width: number,
  height: number,
  maxTextureSize: number | undefined,
  allowResize = true,
): FittedTarget {
  if (width * height > MAX_BROWSER_DECODE_PIXELS) throw new Error('This image has more pixels than a browser can decode.');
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
