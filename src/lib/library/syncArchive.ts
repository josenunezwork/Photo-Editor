/**
 * Cloud-backup artifact codec (IMP7 Projects Round 2). Converts a durable
 * library tile snapshot into the backup artifact that the sync engine uploads,
 * and back again on download. The artifact is exactly the existing `.gimpshop`
 * ZIP format extended with an optional flattened `composite.png` entry, so a
 * backup archive is a superset of a saved project — a document restored from
 * the cloud is the same shape {@link saveProjectDocumentSnapshot} consumes.
 *
 * Everything here is CPU-only: no WebGL, no compositor. Writing packs the
 * snapshot's already-rehydrated layer/mask/composite pixel buffers straight into
 * the archive; reading decodes each referenced PNG asset back to raw RGBA via an
 * exact PNG path (see {@link decodePngToPixels}) for the writer's RGBA8 format.
 * Both directions retain injectable seams for corruption and admission tests;
 * the production round-trip also runs in node without any canvas.
 */

import type { ReadbackPixels } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import { layerSourceSize } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { packDeepHalfPixelsAsRgba8, unpackDeepHalfPixelsFromRgba8 } from './deepHalfPixelPack';
import { readProjectDeepRasterAsset } from '@/lib/project/deepRasterArchive';
import {
  createGimpshopArchive,
  documentWithProjectSelection,
  parseGimpshopProject,
  type ParsedGimpshopProject,
} from '@/lib/project/gimpshop';
import { readOpenRasterPngInfo } from '@/lib/project/openRasterPngInfo';

import type { LoadedProjectDocumentSnapshot } from './projectDocuments';
import { dimensionText } from '@/lib/shell/copyFormat';
import { byteSizeText } from '@/lib/shell/byteFormat';

/**
 * Per-object cloud storage cap: the Supabase Storage bucket's `file_size_limit`.
 * Documents whose backup archive exceeds this are skipped with a visible notice
 * rather than uploaded.
 */
export const MAX_SYNC_OBJECT_BYTES = 50 * 1024 * 1024;

/** Typed refusal for a completed archive that exceeds the Cloud object cap. */
export class SyncArchiveTooLargeError extends Error {
  readonly code = 'sync-archive-too-large' as const;

  constructor(
    readonly actualBytes: number,
    readonly maxBytes: number,
  ) {
    super(
      `This document is too large to back up (${actualBytes.toString()} bytes; `
      + `the cloud backup cap is ${maxBytes.toString()} bytes per document).`,
    );
    this.name = 'SyncArchiveTooLargeError';
  }
}

/**
 * Selection restore needs one decoded RGBA buffer and one Float32 coverage
 * mask. Keep that transient working set well below the broader image limit so
 * a tiny, highly-compressible PNG cannot exhaust a tab during archive import.
 * It does not apply to a selection the size of the picture already decoded from
 * the same archive: the writer makes those for every selected large photo.
 */
export const MAX_SYNC_SELECTION_WORKING_BYTES = 64 * 1024 * 1024;

/**
 * Neutral fit-to-window viewport stamped into the artifact. A backup restores a
 * document, not a session — the editor recomputes the fit on open — so the value
 * only needs to be valid, not meaningful. Mirrors `editorStore`'s reset default.
 */
const DEFAULT_SYNC_VIEWPORT = { zoom: 1, panX: 0, panY: 0 } as const;

/** Encode seam (defaults to the production PNG encoder via createGimpshopArchive). */
export interface SnapshotToSyncArchiveOptions {
  /** Test/host seam; browser callers rely on the default PNG encoder. */
  encodePixels?: (pixels: ReadbackPixels) => Promise<Uint8Array>;
  /**
   * Per-object size ceiling. Defaults to {@link MAX_SYNC_OBJECT_BYTES}, the
   * cloud Storage bucket's `file_size_limit`. The portable `.gimpshoproj` export
   * (IMP9 pillar 5) is a purely local file with no cloud cap, so it passes
   * `Number.POSITIVE_INFINITY` to disable the ceiling — the 50 MiB cap is
   * cloud-only and must never gate a local export.
   */
  maxObjectBytes?: number;
  /** See `createGimpshopArchive`. */
  sameBytesEachTime?: boolean;
}

/** Decode seam (defaults to {@link decodePngToPixels}). */
export interface SyncArchiveToSnapshotOptions {
  /** Test/host seam; browser callers rely on the default PNG decoder. */
  decodePng?: (bytes: Uint8Array) => Promise<PixelBuffer>;
}

/**
 * The rehydrated document plus every raw RGBA buffer a backup archive carries —
 * exactly the tuple {@link saveProjectDocumentSnapshot}'s input is assembled
 * from, so a downloaded backup can be re-persisted as a local snapshot.
 */
export interface SyncArchiveSnapshot {
  document: Document;
  savedSelections?: readonly SavedSelection[];
  composite: PixelBuffer;
  layerPixels: Map<string, PixelBuffer>;
  layerDeepPixels?: Map<string, PixelBuffer>;
  maskPixels: Map<string, PixelBuffer>;
}

/**
 * `PixelBuffer` (library IO) and `ReadbackPixels` (engine readback) are the same
 * `{ width, height, data }` shape but nominally distinct interfaces; adapt
 * explicitly rather than relying on structural assignability so the intent — a
 * CPU-side buffer handed to the archive writer — stays obvious.
 */
function toReadbackPixels(pixels: PixelBuffer): ReadbackPixels {
  return { width: pixels.width, height: pixels.height, data: pixels.data };
}

/**
 * Packs a rehydrated snapshot into a backup `.gimpshop` archive with a
 * `composite.png` entry. Throws a descriptive error when the resulting archive
 * exceeds {@link MAX_SYNC_OBJECT_BYTES} so the caller can skip the document with
 * a visible notice. The 16-bit copies, then the saved selections, are left out
 * first, whether they are too large or cannot be packed: a photo is never
 * refused for what earlier backups did not hold.
 */
export async function snapshotToSyncArchive(
  snapshot: LoadedProjectDocumentSnapshot,
  options: SnapshotToSyncArchiveOptions = {},
): Promise<Uint8Array> {
  const { document, composite, layerPixels, maskPixels } = snapshot;

  const pack = ({ layerDeepPixels, savedSelections }: Pick<LoadedProjectDocumentSnapshot, 'layerDeepPixels' | 'savedSelections'>) => (
    createGimpshopArchive({
      document,
      viewport: { ...DEFAULT_SYNC_VIEWPORT },
      ...(savedSelections?.length ? { savedSelections } : {}),
      readLayerPixels: (layer) => {
        const pixels = layerPixels.get(layer.id);
        return pixels ? toReadbackPixels(pixels) : null;
      },
      readLayerDeepPixels: (layer) => {
        const packed = layerDeepPixels?.get(layer.id);
        const { w, h } = layerSourceSize(layer);
        const half = packed ? unpackDeepHalfPixelsFromRgba8(packed, w, h) : null;
        return half && { ...half, format: 'rgba16f-half' };
      },
      readMaskPixels: (layer) => {
        const pixels = maskPixels.get(layer.id);
        return pixels ? toReadbackPixels(pixels) : null;
      },
      compositePixels: toReadbackPixels(composite),
      ...(options.encodePixels ? { encodePixels: options.encodePixels } : {}),
      ...(options.sameBytesEachTime ? { sameBytesEachTime: true } : {}),
    }));

  const maxObjectBytes = options.maxObjectBytes ?? MAX_SYNC_OBJECT_BYTES;
  const { layerDeepPixels, savedSelections } = snapshot;
  for (const extras of [...(layerDeepPixels ? [snapshot] : []), ...(savedSelections?.length ? [{ savedSelections }] : [])]) {
    const archive = await pack(extras).catch(() => null);
    if (archive && archive.byteLength <= maxObjectBytes) return archive;
  }
  const archive = await pack({});

  if (archive.byteLength > maxObjectBytes) {
    throw new SyncArchiveTooLargeError(archive.byteLength, maxObjectBytes);
  }

  return archive;
}

/**
 * Reverses {@link snapshotToSyncArchive}: parses the archive and decodes every
 * referenced PNG asset back to raw RGBA. Requires a `composite.png` entry —
 * plain saved projects (which omit it) are rejected with a clear message so a
 * caller never mistakes a saved project for a backup artifact.
 */
export async function syncArchiveToSnapshot(
  bytes: Uint8Array,
  options: SyncArchiveToSnapshotOptions = {},
): Promise<SyncArchiveSnapshot> {
  const decode = options.decodePng ?? decodePngToPixels;
  // parseGimpshopProject only reads `size` and `arrayBuffer()`; a real File
  // satisfies both and keeps the archive-size guard active.
  const file = new File([uint8ArrayToArrayBuffer(bytes)], 'backup.gimpshop', {
    type: 'application/x-gimpshop',
  });
  const parsed = await parseGimpshopProject(file);

  const composite = await decodeRequiredComposite(parsed, decode);

  const layerPixels = new Map<string, PixelBuffer>();
  const layerDeepPixels = new Map<string, PixelBuffer>();
  const maskPixels = new Map<string, PixelBuffer>();

  for (const layer of parsed.manifest.layers) {
    const rasterBytes = layer.rasterAsset ? parsed.files[layer.rasterAsset] : undefined;

    if (rasterBytes) {
      layerPixels.set(layer.id, await decode(rasterBytes));
    }

    if (layer.deepRasterAsset) {
      const deep = readProjectDeepRasterAsset(parsed, layer.deepRasterAsset);
      if (deep.format === 'rgba16f-half') {
        layerDeepPixels.set(layer.id, packDeepHalfPixelsAsRgba8(deep));
      }
    }

    const maskBytes = layer.maskAsset ? parsed.files[layer.maskAsset] : undefined;

    if (maskBytes) {
      maskPixels.set(layer.id, await decode(maskBytes));
    }
  }

  const selection = await decodeSelection(parsed, decode, composite);

  return {
    document: documentWithProjectSelection(parsed.document, parsed.manifest, selection),
    ...(parsed.savedSelections.length > 0 ? { savedSelections: parsed.savedSelections } : {}),
    composite,
    layerPixels,
    ...(layerDeepPixels.size > 0 ? { layerDeepPixels } : {}),
    maskPixels,
  };
}

async function decodeRequiredComposite(
  parsed: ParsedGimpshopProject,
  decode: (bytes: Uint8Array) => Promise<PixelBuffer>,
): Promise<PixelBuffer> {
  const compositeAsset = parsed.compositeAsset;
  const compositeBytes = compositeAsset ? parsed.files[compositeAsset] : undefined;

  if (!compositeBytes) {
    throw new Error('This archive is not a backup-enabled archive (it has no composite.png entry).');
  }

  return decode(compositeBytes);
}

/**
 * Restores the optional document selection from its grayscale RGBA PNG asset.
 * The project parser deliberately leaves selections detached from the model
 * because normal project opening has a different image-decode path; cloud
 * snapshots must instead rehydrate it here before handing the document back to
 * the tile store. Treat any inconsistent asset as a corrupt archive rather
 * than returning a document that appears to have preserved its selection.
 */
async function decodeSelection(
  parsed: ParsedGimpshopProject,
  decode: (bytes: Uint8Array) => Promise<PixelBuffer>,
  composite: PixelBuffer,
): Promise<Selection | null> {
  const manifestSelection = parsed.manifest.document.selection;

  if (!manifestSelection) {
    return null;
  }

  const { width, height, feather, asset } = manifestSelection;
  const { document } = parsed;

  if (width !== document.width || height !== document.height) {
    throw new Error('Selection manifest dimensions do not match the document dimensions.');
  }

  const assetBytes = parsed.files[asset];

  if (!assetBytes) {
    throw new Error(`Selection asset "${asset}" is missing.`);
  }

  const png = readOpenRasterPngInfo(assetBytes, 'Selection asset');
  // A backup of a photo over about 8 megapixels with a selection is an ordinary file. Its picture has just been decoded
  // at this size, so the selection may be too; the tighter cap stays for a size nothing in the file has borne out.
  const pictureSized = png.width === composite.width && png.height === composite.height;
  const expectedByteLength = checkedSelectionWorkingSet(png.width, png.height, pictureSized);

  if (png.width !== width || png.height !== height) {
    throw new Error('Selection asset dimensions do not match the selection manifest and document.');
  }

  const pixels = await decode(assetBytes);

  if (
    pixels.width !== width
    || pixels.height !== height
    || pixels.width !== document.width
    || pixels.height !== document.height
    || pixels.data.byteLength !== expectedByteLength
  ) {
    throw new Error('Selection asset dimensions do not match the selection manifest and document.');
  }

  const mask = new Float32Array(width * height);

  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = (pixels.data[index * 4] ?? 0) / 255;
  }

  return createSelectionFromNormalizedMask(width, height, mask, feather);
}

function checkedSelectionWorkingSet(width: number, height: number, pictureSized: boolean): number {
  const rgbaBytes = checkedRgba8BufferByteLength(width, height, 'Selection asset');
  const maskBytes = rgbaBytes;
  const workingBytes = rgbaBytes + maskBytes;

  if (!Number.isSafeInteger(workingBytes) || (!pictureSized && workingBytes > MAX_SYNC_SELECTION_WORKING_BYTES)) {
    throw new Error(
      `Selection asset dimensions (${dimensionText(width, height, '')}) require ${byteSizeText(workingBytes)} `
      + `of decoded selection memory. Maximum supported is ${byteSizeText(MAX_SYNC_SELECTION_WORKING_BYTES)}.`,
    );
  }

  return rgbaBytes;
}

/**
 * Decodes already-normalized native PNG samples exactly, with no bitmap or
 * Canvas2D round trip. A native asset outside the writer's format is rejected,
 * never silently retried through premultiplied browser storage.
 */
export async function decodePngToPixels(bytes: Uint8Array): Promise<PixelBuffer> {
  const { decodeRgba8Png } = await import('@/lib/image/pngDecoder');
  return decodeRgba8Png(bytes);
}

/**
 * Third-party OpenRaster PNGs may use palettes, greyscale, 16-bit, or interlace.
 * The exact decoder now covers every one of those except 16-bit samples, which
 * an 8-bit destination cannot represent without a reduction rule this codebase
 * will not invent; a colour-managed PNG is likewise not the exact decoder's to
 * interpret. Both keep the premultiplied Canvas2D fallback below, and that
 * remaining loss is deliberate and documented rather than silent.
 */
export async function decodeInterchangePngToPixels(bytes: Uint8Array): Promise<PixelBuffer> {
  const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('@/lib/image/pngDecoder');
  if (canDecodePngWithoutColorConversion(bytes)) return decodePngPixels(bytes);

  if (typeof createImageBitmap !== 'function') {
    throw new Error('Image decoding is unavailable in this environment.');
  }

  const blob = new Blob([uint8ArrayToArrayBuffer(bytes)], { type: 'image/png' });
  const bitmap = await createImageBitmap(blob);

  try {
    const { width, height } = bitmap;
    const context = createDecodeContext(width, height);
    context.drawImage(bitmap, 0, 0);
    const imageData = context.getImageData(0, 0, width, height);
    return { width, height, data: new Uint8Array(imageData.data.buffer.slice(0)) };
  } finally {
    bitmap.close();
  }
}

type DecodeContext = Pick<
  CanvasRenderingContext2D,
  'drawImage' | 'getImageData'
>;

function createDecodeContext(width: number, height: number): DecodeContext {
  if (typeof OffscreenCanvas === 'function') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });

    if (context) {
      return context;
    }
  }

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });

    if (context) {
      return context;
    }
  }

  throw new Error('A 2D decode surface is unavailable in this environment.');
}
