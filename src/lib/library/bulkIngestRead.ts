/**
 * CPU-only file readers for bulk ingest: which files ingest recognises, the cheap metadata a linked
 * photo needs, and the full per-layer pixels a stored snapshot needs. Nothing here writes to storage,
 * and nothing imports the live GL compositor (see {@link ./bulkIngest}).
 */

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer, type AiMade, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { readBlobAiMark } from '@/lib/export/metadata';
import { aiMadeIn } from '@/lib/layer/aiMade';
import type { ImageWorkerDecoder } from '@/lib/image/decodeWorkerClient';
import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { hasForeignImageExtension } from '@/lib/image/foreignImageFormat';
import { jpegFileWithXmpOrientation } from '@/lib/image/jpegXmpOrientation';
import { isRasterImageFileName, isTiffSignature } from '@/lib/image/openableImageFile';
import type { TiffLayeredImage } from '@/lib/image/tiffLayers';
import { MAX_ARCHIVE_COMPRESSED_BYTES, assertArchiveCompressedSize } from '@/lib/platform/archiveLimits';
import type { ParsedPhotoshopDocument } from '@/lib/project/photoshop';
import { loadPhotoshop } from '@/lib/project/photoshopLoader';
import { ADJUSTMENT_AREA_PROJECT_VERSION, documentWithProjectSelection, parseGimpshopProject, readGimpshopManifest } from '@/lib/project/gimpshop';
import { ARCHIVE_LABEL, MANIFEST_PATH, MAX_PROJECT_MANIFEST_BYTES } from '@/lib/project/projectArchiveLayout';

import { readCaptureMetadata } from './captureMetadata';
import { decodeInterchangePngToPixels, decodePngToPixels } from './syncArchive';
import { LIBRARY_THUMBNAIL_MAX_EDGE } from './thumbnailSizing';
import type { LibraryCaptureMetadata } from './types';

/** The openable file kinds, mirroring `isOpenableFileName` (CanvasView). */
export type IngestKind = 'raster' | 'photoshop' | 'gimpshop' | 'openraster';

/**
 * Rejects oversized container files before bulk ingest allocates their bytes (including for source hashing),
 * without statically pulling the lazy Photoshop decoder chunk onto this path.
 */
export function assertIngestFileSizeWithinLimit(file: File, kind: IngestKind): void {
  if (!Number.isFinite(file.size) || file.size <= 0) return;
  if (kind === 'openraster') {
    assertArchiveCompressedSize(file.size, 'OpenRaster ZIP archive');
  } else if (kind === 'gimpshop') {
    assertArchiveCompressedSize(file.size, '.gimpshop ZIP archive');
  } else if (kind === 'photoshop' && file.size > MAX_ARCHIVE_COMPRESSED_BYTES) {
    throw Object.assign(new Error('PSD file is above the 512 MB import limit.'), { name: 'PhotoshopLimitError', code: 'file-size' });
  }
}

/** ORA baseline flattened preview asset (see `MERGED_IMAGE_PATH` in openRaster.ts). */
const OPEN_RASTER_MERGED_IMAGE_PATH = 'mergedimage.png';

/**
 * Reads EXIF capture facts for the flat-raster kinds only. PSD/`.ora`/`.gimpshop`
 * are project containers, not camera files — probing them would spend a bounded
 * read per file for a guaranteed miss. The parser itself never throws, so this is
 * additive metadata that can only be absent, never a reason to skip a file.
 *
 * This is the INPUT side of the app's EXIF posture: the values stay on this
 * device for Library display and capture-time sort. The OUTPUT side lives
 * elsewhere — `referenceImages/encodedImage.ts` strips EXIF from outbound
 * artifacts, and `export/metadata.ts` writes only what the user opted into.
 */
export async function readCaptureForKind(file: File, kind: IngestKind): Promise<LibraryCaptureMetadata | null> {
  return kind === 'raster' ? readCaptureMetadata(file) : null;
}

/** Reads the AI mark from any openable project file, including ZIP-based `.ora` and `.gimpshop` archives without decompressing layer pixels. */
export async function readProjectFileAiMark(file: File): Promise<AiMade | undefined> {
  const flat = await readBlobAiMark(file);
  if (flat) return flat;
  const sig = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (sig[0] !== 0x50 || sig[1] !== 0x4b || sig[2] !== 0x03 || sig[3] !== 0x04) return undefined;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.ora')) {
    try {
      const [{ openOversizedArchive }, { OPEN_RASTER_ARCHIVE_LABEL, OPEN_RASTER_MIMETYPE_PATH, OPEN_RASTER_STACK_PATH, readOpenRasterStructure }] = await Promise.all([
        import('@/lib/project/oversizedArchive'),
        import('@/lib/project/openRaster'),
      ]);
      const archive = await openOversizedArchive(file, OPEN_RASTER_ARCHIVE_LABEL);
      const mimetype = await archive.read(OPEN_RASTER_MIMETYPE_PATH, 64);
      const stack = await archive.read(OPEN_RASTER_STACK_PATH, 16 * 1024 * 1024);
      if (!mimetype || !stack) return undefined;
      const files = Object.create(null) as Record<string, Uint8Array>;
      files[OPEN_RASTER_MIMETYPE_PATH] = mimetype;
      files[OPEN_RASTER_STACK_PATH] = stack;
      for (const name of archive.entries.keys()) {
        if (name === OPEN_RASTER_MIMETYPE_PATH || name === OPEN_RASTER_STACK_PATH) continue;
        if (name === OPEN_RASTER_MERGED_IMAGE_PATH || name.toLowerCase().endsWith('.png')) {
          files[name] = await archive.readHead(name, name === 'Thumbnails/thumbnail.png' ? 64 : 65_536);
        }
      }
      const head = new Uint8Array(await file.slice(0, 30 + 2 * 0xffff).arrayBuffer());
      return aiMadeIn(readOpenRasterStructure(head, files).document);
    } catch {
      return undefined;
    }
  }
  if (lower.endsWith('.gimpshop')) {
    try {
      const { openOversizedArchive } = await import('@/lib/project/oversizedArchive');
      const archive = await openOversizedArchive(file, ARCHIVE_LABEL);
      const manifest = readGimpshopManifest(await archive.read(MANIFEST_PATH, MAX_PROJECT_MANIFEST_BYTES));
      return aiMadeIn(createDocument({
        name: manifest.document.name,
        width: manifest.document.width,
        height: manifest.document.height,
        layers: manifest.layers,
      }));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** Cheap metadata + optional preview pixels for the handle path (no per-layer decode). */
export interface HandleMeta {
  title: string;
  width: number;
  height: number;
  layerCount: number;
  /** ≤256px-ish preview pixels for the stored thumbnail, or `null` when none is cheap. */
  thumbnailSource: PixelBuffer | null;
}

/** `sourceSha256` is the file's byte hash when the caller already has it, so the open does not hash again. */
export async function readHandleMeta(
  file: File,
  kind: IngestKind,
  decodeWorker?: ImageWorkerDecoder,
  sourceSha256?: string,
): Promise<HandleMeta> {
  const title = baseName(file.name);

  switch (kind) {
    case 'raster': {
      // A layered TIFF the editor opens as layers records its layer count, as a linked PSD does, so the
      // project row and the opened document agree. Its size and thumbnail are the flat path's, unchanged.
      // Only the count is kept: the decoded layers are released before the thumbnail decode.
      const layerCount = (await readLayeredTiff(file, title))?.parsed.document.layers.length ?? 1;
      const scaled = await decodeScaledJpegThumbnail(file);
      if (scaled) return { title, width: scaled.width, height: scaled.height, layerCount, thumbnailSource: scaled.pixels };
      // Decode straight to the thumbnail edge — the handle keeps the full pixels.
      const opened = await (await import('@/lib/image/open')).openImageFile(file, {
        maxTextureSize: LIBRARY_THUMBNAIL_MAX_EDGE,
        ...(decodeWorker ? { decodeWorker } : {}),
        ...(sourceSha256 ? { sourceSha256 } : {}),
      });
      try {
        return {
          title,
          width: opened.originalWidth,
          height: opened.originalHeight,
          layerCount,
          thumbnailSource: opened.pixels ?? canvasToPixelBuffer(opened.bitmap, opened.width, opened.height),
        };
      } finally {
        closeDecodedBitmap(opened.bitmap);
      }
    }
    case 'photoshop': {
      const { readPhotoshopHandleSummary } = await loadPhotoshop();
      const summary = await readPhotoshopHandleSummary(file);
      const composite = summary.composite;
      return {
        title,
        width: summary.width,
        height: summary.height,
        layerCount: summary.layerCount,
        thumbnailSource: composite ? { width: composite.width, height: composite.height, data: composite.data } : null,
      };
    }
    case 'gimpshop': {
      const parsed = await parseGimpshopProject(file);
      const compositeBytes = parsed.compositeAsset ? parsed.files[parsed.compositeAsset] : undefined;
      return {
        title,
        width: parsed.document.width,
        height: parsed.document.height,
        layerCount: parsed.document.layers.length,
        thumbnailSource: compositeBytes ? await decodePngToPixels(compositeBytes) : null,
      };
    }
    case 'openraster': {
      const parsed = await (await import('@/lib/project/openRaster')).parseOpenRasterFile(file);
      const mergedBytes = parsed.files[OPEN_RASTER_MERGED_IMAGE_PATH];
      return {
        title,
        width: parsed.document.width,
        height: parsed.document.height,
        layerCount: parsed.document.layers.length,
        thumbnailSource: mergedBytes ? await decodeInterchangePngToPixels(mergedBytes) : null,
      };
    }
  }
}

interface ScaledFrame {
  readonly displayWidth: number;
  readonly displayHeight: number;
  /** The EXIF orientation as the frame carries it; `drawImage` applies both (checked for all 8 orientations). */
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

/**
 * A linked JPEG's thumbnail pixels from a reduced decode: the browser's image decoder decodes the
 * JPEG at a fraction of its size (1/2 to 1/8, about 60x fewer pixels for a 24-50 MP photo), and that
 * small frame is resampled to the thumbnail edge with the same high-quality resize the full decode
 * used. The result differs from a full decode only in fine detail (mean 1-7 levels of 255 on the
 * measured photos). Null when the file is not a JPEG, needs no reduction, or the browser cannot do
 * it, so the caller decodes the photo as before.
 */
async function decodeScaledJpegThumbnail(file: File): Promise<{ width: number; height: number; pixels: PixelBuffer } | null> {
  const Decoder = (globalThis as { ImageDecoder?: ScaledFrameDecoderConstructor }).ImageDecoder;
  if (!Decoder || typeof document === 'undefined' || typeof createImageBitmap !== 'function' || typeof file.stream !== 'function') return null;
  const head = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  if (head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) return null;
  // Browsers ignore XMP-only orientation; decode the same bytes the open path does so size and pixels agree.
  file = await jpegFileWithXmpOrientation(file);
  const natural = await probeImageDimensionsFast(file);
  if (!natural || Math.max(natural.width, natural.height) <= LIBRARY_THUMBNAIL_MAX_EDGE) return null;
  // The same fit the full decode uses (open.ts `fitWithinTextureLimit`).
  const scale = Math.min(LIBRARY_THUMBNAIL_MAX_EDGE / natural.width, LIBRARY_THUMBNAIL_MAX_EDGE / natural.height);
  const width = Math.max(1, Math.floor(natural.width * scale));
  const height = Math.max(1, Math.floor(natural.height * scale));

  let decoder: ScaledFrameDecoder | null = null;
  let bitmap: ImageBitmap | null = null;
  const frameCanvas = document.createElement('canvas');
  try {
    decoder = new Decoder({
      data: file.stream(), type: 'image/jpeg', desiredWidth: width, desiredHeight: height,
      colorSpaceConversion: 'default', preferAnimation: false,
    });
    const { image } = await decoder.decode();
    try {
      // A frame that is not the probed shape (an orientation the probe read differently) is not used.
      // A browser whose frames do not say how they are oriented may draw a flipped or 180-degree photo as stored.
      if (typeof image.rotation !== 'number' || typeof image.flip !== 'boolean') return null;
      const aspect = natural.width / natural.height;
      if (Math.abs(image.displayWidth / image.displayHeight - aspect) > aspect * 0.05) return null;
      if (image.displayWidth < width || image.displayHeight < height) return null;
      frameCanvas.width = image.displayWidth;
      frameCanvas.height = image.displayHeight;
      const context = frameCanvas.getContext('2d');
      if (!context) return null;
      context.drawImage(image as unknown as CanvasImageSource, 0, 0, image.displayWidth, image.displayHeight);
    } finally {
      image.close();
    }
    bitmap = await createImageBitmap(frameCanvas, { premultiplyAlpha: 'none', resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
    const pixels = canvasToPixelBuffer(bitmap, width, height);
    return pixels ? { width: natural.width, height: natural.height, pixels } : null;
  } catch {
    return null;
  } finally {
    bitmap?.close();
    decoder?.close();
    frameCanvas.width = 0;
  }
}

/** Everything the snapshot save needs: a document, a composite, and pixel readers. */
export interface SnapshotDecode {
  title: string;
  document: Document;
  /** Full-resolution flattened composite; `null` when no preview is recoverable. */
  composite: PixelBuffer | null;
  readLayerPixels: (layer: Layer) => PixelBuffer | null;
  readMaskPixels: (layer: Layer) => PixelBuffer | null;
}

export async function readSnapshot(
  file: File,
  kind: IngestKind,
  decodeWorker?: ImageWorkerDecoder,
  sourceSha256?: string,
): Promise<SnapshotDecode> {
  const title = baseName(file.name);

  switch (kind) {
    case 'raster':
      return readRasterSnapshot(file, title, decodeWorker, sourceSha256);
    case 'photoshop':
      return readPhotoshopSnapshot(file, title);
    case 'gimpshop':
      return readGimpshopSnapshot(file);
    case 'openraster':
      return readOpenRasterSnapshot(file);
  }
}

/**
 * A TIFF that carries Photoshop layers (tag 37724) as its layers, or `null` for every other file and
 * for any layered TIFF the layer reader doubts, which then opens flat as before.
 * Layers are an extra: a file whose signature or layers cannot be read (a Blob without `arrayBuffer`,
 * a short read, a layer block the reader throws on) also gets `null` and ingests as a flat raster,
 * so this probe never fails a row the flat decode would have kept.
 */
async function readLayeredTiff(file: File, title: string): Promise<TiffLayeredImage | null> {
  try {
    // The 4-byte signature check stays here so a non-TIFF never loads the layer reader's chunk.
    if (!isTiffSignature(new Uint8Array(await file.slice(0, 4).arrayBuffer()))) return null;
    const { readTiffPhotoshopLayersFromFile } = await import('@/lib/image/tiffLayers');
    return await readTiffPhotoshopLayersFromFile(file, title);
  } catch {
    return null;
  }
}

async function readRasterSnapshot(
  file: File,
  title: string,
  decodeWorker?: ImageWorkerDecoder,
  sourceSha256?: string,
): Promise<SnapshotDecode> {
  const layered = await readLayeredTiff(file, title);
  if (layered) return photoshopSnapshot(layered.parsed, title);
  const opened = await (await import('@/lib/image/open')).openImageFile(file, {
    ...(decodeWorker ? { decodeWorker } : {}),
    ...(sourceSha256 ? { sourceSha256 } : {}),
  });
  let composite: PixelBuffer | null;
  try {
    composite = opened.pixels ?? canvasToPixelBuffer(opened.bitmap, opened.width, opened.height);
  } finally {
    // The pixels are copied out; a full-size bitmap left open is held until collection, per photo.
    closeDecodedBitmap(opened.bitmap);
  }
  const layer = createRasterLayer({ name: title, width: opened.width, height: opened.height, aiMade: opened.aiMade });
  const document = createDocument({ name: title, width: opened.width, height: opened.height, layers: [layer], activeLayerId: layer.id });

  return {
    title,
    document,
    composite,
    // The single flattened layer IS the composite.
    readLayerPixels: (candidate) => (candidate.id === layer.id ? composite : null),
    readMaskPixels: () => null,
  };
}

async function readPhotoshopSnapshot(file: File, title: string): Promise<SnapshotDecode> {
  const { parsePhotoshopFile } = await loadPhotoshop();
  return photoshopSnapshot(await parsePhotoshopFile(file), title);
}

function photoshopSnapshot(parsed: ParsedPhotoshopDocument, title: string): SnapshotDecode {
  const composite = parsed.compositeAsset
    ? { width: parsed.compositeAsset.width, height: parsed.compositeAsset.height, data: parsed.compositeAsset.data }
    : null;

  return {
    title,
    document: parsed.document,
    composite,
    readLayerPixels: (layer) => {
      const asset = parsed.layerAssets[layer.id];
      return asset ? { width: asset.width, height: asset.height, data: asset.data } : null;
    },
    // PSD masks are single-channel coverage; expand to the RGBA the snapshot store expects.
    readMaskPixels: (layer) => {
      const mask = parsed.maskAssets[layer.id];
      return mask ? coverageToRgba(mask.width, mask.height, mask.data) : null;
    },
  };
}

async function readGimpshopSnapshot(file: File): Promise<SnapshotDecode> {
  const parsed = await parseGimpshopProject(file);
  // `readLayerPixels` is synchronous, so pre-decode every layer/mask PNG here.
  const layerPixels = new Map<string, PixelBuffer>();
  const maskPixels = new Map<string, PixelBuffer>();

  for (const layer of parsed.manifest.layers) {
    const rasterBytes = layer.rasterAsset ? parsed.files[layer.rasterAsset] : undefined;

    if (rasterBytes) {
      layerPixels.set(layer.id, await decodePngToPixels(rasterBytes));
    }

    const maskBytes = layer.maskAsset ? parsed.files[layer.maskAsset] : undefined;

    if (maskBytes) {
      maskPixels.set(layer.id, await decodePngToPixels(maskBytes));
    }
  }

  const compositeBytes = parsed.compositeAsset ? parsed.files[parsed.compositeAsset] : undefined;
  // The import keeps no selection, but an older file's selection is also where its adjustments apply. A damaged one
  // switches those off instead of refusing the file.
  const stored = parsed.manifest.version < ADJUSTMENT_AREA_PROJECT_VERSION ? parsed.manifest.document.selection : null;
  const pixels = stored ? await decodePngToPixels(parsed.files[stored.asset]!).catch(() => null) : null;
  const selection = stored && pixels && pixels.width === stored.width && pixels.height === stored.height
    ? createSelectionFromMask(stored.width, stored.height, Float32Array.from({ length: pixels.width * pixels.height }, (_, index) => pixels.data[index * 4]! / 255), stored.feather)
    : null;

  return {
    title: parsed.document.name,
    document: { ...documentWithProjectSelection(parsed.document, parsed.manifest, selection, stored !== null && !selection), selection: null },
    composite: compositeBytes ? await decodePngToPixels(compositeBytes) : null,
    readLayerPixels: (layer) => layerPixels.get(layer.id) ?? null,
    readMaskPixels: (layer) => maskPixels.get(layer.id) ?? null,
  };
}

async function readOpenRasterSnapshot(file: File): Promise<SnapshotDecode> {
  const parsed = await (await import('@/lib/project/openRaster')).parseOpenRasterFile(file);
  const layerPixels = new Map<string, PixelBuffer>();

  for (const [layerId, assetPath] of Object.entries(parsed.layerAssets)) {
    const rasterBytes = parsed.files[assetPath];

    if (rasterBytes) {
      layerPixels.set(layerId, await decodeInterchangePngToPixels(rasterBytes));
    }
  }

  const mergedBytes = parsed.files[OPEN_RASTER_MERGED_IMAGE_PATH];

  return {
    title: parsed.document.name,
    document: parsed.document,
    composite: mergedBytes ? await decodeInterchangePngToPixels(mergedBytes) : null,
    readLayerPixels: (layer) => layerPixels.get(layer.id) ?? null,
    // The openRaster parser exposes raster assets only; masks are folded into them.
    readMaskPixels: () => null,
  };
}

/** The ingest kind a file name decodes as, or `null` when ingest does not recognise it. */
export function classifyFileName(name: string): IngestKind | null {
  const lower = name.toLowerCase();

  if (lower.endsWith('.gimpshop')) {
    return 'gimpshop';
  }

  if (lower.endsWith('.ora')) {
    return 'openraster';
  }

  if (lower.endsWith('.psd') || lower.endsWith('.psb')) {
    return 'photoshop';
  }

  // The shared single-image list (openableImageFile.ts): browser formats plus TIFF.
  // HEIC/HEIF and camera RAW join them: `openImageFile` converts them through the lazy decoder (foreignImageDecode.ts).
  if (isRasterImageFileName(lower) || hasForeignImageExtension(lower)) {
    return 'raster';
  }

  return null;
}

/** Filename without its extension, falling back to a stable label. */
export function baseName(name: string): string {
  const stripped = name.replace(/\.[^.]+$/, '').trim();
  return stripped.length > 0 ? stripped : 'Untitled';
}

function closeDecodedBitmap(bitmap: unknown): void {
  if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) bitmap.close();
}

/**
 * Reads a decoded {@link TexImageSource} back to straight-alpha RGBA via
 * `getImageData` — the sanctioned GL-free pixel path (mirrors `decodeCompositePixels`
 * in addCurrentDocument.ts). Returns `null` in a DOM-less environment (the node
 * test seam), where the caller degrades to no thumbnail / a skipped composite.
 */
function canvasToPixelBuffer(source: TexImageSource, width: number, height: number): PixelBuffer | null {
  if (typeof document === 'undefined') {
    return null;
  }

  const canvas = typeof OffscreenCanvas === 'undefined'
    ? Object.assign(document.createElement('canvas'), { height, width })
    : new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;

  if (!context) {
    return null;
  }

  // `openImageFile` always yields a drawable canvas/bitmap, never the `ImageData`
  // arm of `TexImageSource`, so narrowing to `CanvasImageSource` here is sound.
  context.drawImage(source as CanvasImageSource, 0, 0, width, height);
  // `getImageData` returns a fresh buffer this call alone holds, so it is viewed, not copied again.
  const { data } = context.getImageData(0, 0, width, height);
  return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/**
 * Expands single-channel coverage (`0..1`) into the grayscale RGBA the snapshot
 * store persists, matching `sessionRecovery`'s `maskToRgba8` mapping so a snapshot
 * mask round-trips back to coverage on reopen.
 */
function coverageToRgba(width: number, height: number, coverage: Float32Array): PixelBuffer {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < coverage.length; index += 1) {
    const value = Math.round(Math.min(1, Math.max(0, coverage[index] ?? 0)) * 255);
    const offset = index * 4;
    data[offset] = value;
    data[offset + 1] = value;
    data[offset + 2] = value;
    data[offset + 3] = 255;
  }

  return { width, height, data };
}
