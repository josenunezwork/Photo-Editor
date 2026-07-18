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
 * incidental image-decode path (see {@link decodePngToPixels}). Both directions
 * accept injectable encode/decode seams so the round-trip is unit-testable in
 * node without any canvas.
 */

import type { ReadbackPixels } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { PixelBuffer } from '@/lib/export/encode';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import {
  createGimpshopArchive,
  parseGimpshopProject,
  type ParsedGimpshopProject,
} from '@/lib/project/gimpshop';

import type { LoadedProjectDocumentSnapshot } from './projectDocuments';

/**
 * Per-object cloud storage cap: the Supabase Storage bucket's `file_size_limit`.
 * Documents whose backup archive exceeds this are skipped with a visible notice
 * rather than uploaded.
 */
export const MAX_SYNC_OBJECT_BYTES = 50 * 1024 * 1024;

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
  composite: PixelBuffer;
  layerPixels: Map<string, PixelBuffer>;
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
 * a visible notice.
 */
export async function snapshotToSyncArchive(
  snapshot: LoadedProjectDocumentSnapshot,
  options: SnapshotToSyncArchiveOptions = {},
): Promise<Uint8Array> {
  const { document, composite, layerPixels, maskPixels } = snapshot;

  const archive = await createGimpshopArchive({
    document,
    viewport: { ...DEFAULT_SYNC_VIEWPORT },
    readLayerPixels: (layer) => {
      const pixels = layerPixels.get(layer.id);
      return pixels ? toReadbackPixels(pixels) : null;
    },
    readMaskPixels: (layer) => {
      const pixels = maskPixels.get(layer.id);
      return pixels ? toReadbackPixels(pixels) : null;
    },
    compositePixels: toReadbackPixels(composite),
    ...(options.encodePixels ? { encodePixels: options.encodePixels } : {}),
  });

  const maxObjectBytes = options.maxObjectBytes ?? MAX_SYNC_OBJECT_BYTES;

  if (archive.byteLength > maxObjectBytes) {
    throw new Error(
      `This document is too large to back up (${archive.byteLength.toString()} bytes; the cloud backup cap is ${MAX_SYNC_OBJECT_BYTES.toString()} bytes per document).`,
    );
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
  const maskPixels = new Map<string, PixelBuffer>();

  for (const layer of parsed.manifest.layers) {
    const rasterBytes = layer.rasterAsset ? parsed.files[layer.rasterAsset] : undefined;

    if (rasterBytes) {
      layerPixels.set(layer.id, await decode(rasterBytes));
    }

    const maskBytes = layer.maskAsset ? parsed.files[layer.maskAsset] : undefined;

    if (maskBytes) {
      maskPixels.set(layer.id, await decode(maskBytes));
    }
  }

  return { document: parsed.document, composite, layerPixels, maskPixels };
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
 * Decodes PNG bytes to a raw RGBA {@link PixelBuffer}. This is incidental image
 * *decode* IO, not canvas2d compositing — the AGENTS.md "no canvas2d
 * compositing" rule bans building composites on a 2D context; reading pixels off
 * a decoded bitmap is the sanctioned way to get raw bytes and mirrors
 * `src/lib/image/open.ts`. Feature-detects OffscreenCanvas, falling back to an
 * `HTMLCanvasElement`; throws when neither is available (node tests inject a
 * fake decoder instead).
 */
export async function decodePngToPixels(bytes: Uint8Array): Promise<PixelBuffer> {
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
