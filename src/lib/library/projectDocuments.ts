/**
 * Durable project document snapshots (IMP6 Home & Library). A snapshot captures
 * a full editor {@link Document} — its flattened composite plus every raster
 * layer's source (and mask) pixels — into the dedicated `gimpshop-library-tiles`
 * IndexedDB database so a Pro project can re-open a document that is not backed
 * by a re-grantable file handle.
 *
 * This reuses the content-addressed {@link IndexedDbTileStore} primitive that
 * `sessionRecovery.ts` uses for crash checkpoints, pointed at a second database
 * name. Unlike crash recovery — which keys by an ephemeral tab id and purges on
 * a clean save/close — these snapshots are keyed by a stable, generated tile
 * document id and persist until their project deletes them.
 *
 * Pixel bytes dominate a snapshot, so the two byte budgets mirror
 * `sessionRecovery.ts` exactly: 256 MiB per snapshot record, 512 MiB aggregate
 * across every stored snapshot.
 */

import type { Document } from '@/model/Document';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/encode';

import {
  DEFAULT_TILE_SIZE,
  IndexedDbTileStore,
  blitRgbaTiles,
  extractRgbaTiles,
  type RasterTile,
  type TileDocumentRecord,
  type TileDocumentResourceSave,
} from '@/lib/tileStore';

import type { LibraryDocumentRef } from './types';

/** The second, durable tile database — never purged by crash recovery. */
export const PROJECT_SNAPSHOT_TILE_DATABASE = 'gimpshop-library-tiles';

/** Copied from `sessionRecovery.ts`: per-snapshot and aggregate pixel budgets. */
export const MAX_PROJECT_SNAPSHOT_RECORD_BYTES = 256 * 1024 * 1024;
export const MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES = 512 * 1024 * 1024;

/** Reserved resource id for the flattened full-document raster. */
const COMPOSITE_RESOURCE_ID = '__composite__';

const snapshotStore = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE });

let snapshotMutationQueue: Promise<void> = Promise.resolve();

function enqueueSnapshotMutation<T>(work: () => Promise<T>): Promise<T> {
  const pending = snapshotMutationQueue.then(work, work);
  snapshotMutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function layerSourceResourceId(layerId: string): string {
  return `layer:${layerId}:source`;
}

function layerMaskResourceId(layerId: string): string {
  return `layer:${layerId}:mask`;
}

/**
 * Structured-clonable payload stored alongside a snapshot's tiles. IndexedDB
 * structure-clones the whole {@link Document} (including its `embeddedColorProfile`
 * `Uint8Array` and any selection `Float32Array`), so — unlike the localStorage
 * MRU — no JSON round-trip or field stripping is required.
 */
export interface ProjectDocumentSnapshotPayload {
  version: 1;
  document: Document;
}

export interface ProjectDocumentSnapshotInput {
  document: Document;
  /**
   * Flattened full-document RGBA, `document.width × document.height × 4` bytes.
   * Used to export the snapshot to a file and to preview it without rehydrating
   * every layer.
   */
  composite: PixelBuffer;
  /**
   * Reads a raster layer's source pixels at its canonical source size. Return
   * `null` to persist the layer as metadata only (e.g. groups / adjustments).
   */
  readLayerPixels: (layer: Layer) => PixelBuffer | null;
  /** Reads a layer mask's pixels (source size) when the layer carries one. */
  readMaskPixels?: (layer: Layer) => PixelBuffer | null;
}

export interface LoadedProjectDocumentSnapshot {
  document: Document;
  composite: PixelBuffer;
  /** Rehydrated source pixels keyed by layer id (absent for metadata-only layers). */
  layerPixels: Map<string, PixelBuffer>;
  /** Rehydrated mask pixels keyed by layer id. */
  maskPixels: Map<string, PixelBuffer>;
}

/**
 * Assembles content-addressed tiles into a packed RGBA buffer. Pure and
 * exported so the tile→buffer reconstruction can be unit-tested without any
 * IndexedDB or canvas dependency.
 */
export function assembleSnapshotPixelBuffer(
  tiles: readonly RasterTile[],
  width: number,
  height: number,
  tileSize: number = DEFAULT_TILE_SIZE,
): PixelBuffer {
  return { width, height, data: blitRgbaTiles(tiles, width, height, tileSize) };
}

function assertPixelBuffer(pixels: PixelBuffer, width: number, height: number, label: string): void {
  if (pixels.width !== width || pixels.height !== height || pixels.data.byteLength !== width * height * 4) {
    throw new Error(`Snapshot ${label} pixels do not match the expected ${width}×${height} dimensions.`);
  }
}

function createResourceSave(
  documentId: string,
  resourceId: string,
  revision: number,
  savedAt: number,
  pixels: PixelBuffer,
): TileDocumentResourceSave {
  return {
    checkpoint: {
      documentId,
      height: pixels.height,
      layerId: resourceId,
      revision,
      savedAt,
      tileSize: DEFAULT_TILE_SIZE,
      width: pixels.width,
    },
    mode: 'replace',
    tiles: extractRgbaTiles(pixels.data, pixels.width, pixels.height, undefined, DEFAULT_TILE_SIZE),
  };
}

function resourcePixelBytes(resource: TileDocumentResourceSave): number {
  const { width, height } = resource.checkpoint;
  return width * height * 4;
}

/**
 * Rough JSON size of the document metadata for the byte budget. Typed arrays
 * (`embeddedColorProfile`, selection data) are represented by their byte length
 * rather than serialized, mirroring `sessionRecovery.ts`'s estimate.
 */
function metadataBytes(document: Document): number {
  const json = JSON.stringify(document, (_key, value) => (
    ArrayBuffer.isView(value) ? { byteLength: value.byteLength } : value
  ));
  const typedArrayBytes = (document.embeddedColorProfile?.byteLength ?? 0)
    + (document.selection ? document.selection.data.byteLength : 0);
  return new TextEncoder().encode(json ?? '').byteLength + typedArrayBytes;
}

/**
 * Pure byte-budget gate. Returns an error message when a snapshot of
 * `estimatedBytes`, added to the current `aggregateBytes` already stored, would
 * breach either the per-record or aggregate cap; otherwise `null`. Exported so
 * the budget policy can be unit-tested without allocating gigabytes of pixels.
 */
export function projectSnapshotBudgetError(estimatedBytes: number, aggregateBytes: number): string | null {
  if (!Number.isSafeInteger(estimatedBytes) || estimatedBytes < 0 || estimatedBytes > MAX_PROJECT_SNAPSHOT_RECORD_BYTES) {
    return 'Project document snapshot exceeds the per-record storage budget.';
  }

  if (aggregateBytes + estimatedBytes > MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES) {
    return 'Project document snapshots exceed the aggregate storage budget.';
  }

  return null;
}

async function aggregateSnapshotBytes(excludeId: string): Promise<number> {
  const records = await snapshotStore.loadDocuments();
  return records.reduce((total, record) => {
    if (record.documentId === excludeId) {
      return total;
    }

    const bytes = record.estimatedBytes;
    return total + (Number.isFinite(bytes) && bytes >= 0 ? bytes : 0);
  }, 0);
}

/**
 * Result of a detailed snapshot save: the generated tile document id plus the
 * `estimatedBytes` the tile store recorded for it. IMP7 callers persist the
 * bytes onto {@link LibraryDocumentRef.storageBytes} so the analytics strip can
 * report "Total size on this device" without re-querying the tile database.
 */
export interface SavedProjectDocumentSnapshot {
  tileDocumentId: string;
  estimatedBytes: number;
}

/**
 * Persists a document snapshot into the durable library tile database and
 * returns its generated tile document id together with the recorded
 * `estimatedBytes`. Throws when IndexedDB is unavailable, a supplied pixel
 * buffer is mis-sized, or a byte budget is exceeded. The legacy
 * {@link saveProjectDocumentSnapshot} delegates here and drops the byte count.
 */
export async function saveProjectDocumentSnapshotDetailed(
  input: ProjectDocumentSnapshotInput,
): Promise<SavedProjectDocumentSnapshot> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot persist a project document snapshot.');
  }

  const { document, composite, readLayerPixels, readMaskPixels } = input;
  assertPixelBuffer(composite, document.width, document.height, 'composite');

  const tileDocumentId = createId('library-doc');
  const savedAt = Date.now();
  const resources: TileDocumentResourceSave[] = [
    createResourceSave(tileDocumentId, COMPOSITE_RESOURCE_ID, document.revision, savedAt, composite),
  ];

  for (const layer of document.layers) {
    const sourceSize = layerSourceSize(layer);
    const sourcePixels = readLayerPixels(layer);

    if (sourcePixels) {
      assertPixelBuffer(sourcePixels, sourceSize.w, sourceSize.h, `layer "${layer.name}" source`);
      resources.push(createResourceSave(tileDocumentId, layerSourceResourceId(layer.id), document.revision, savedAt, sourcePixels));
    }

    if (layer.hasMask && readMaskPixels) {
      const maskPixels = readMaskPixels(layer);

      if (maskPixels) {
        assertPixelBuffer(maskPixels, sourceSize.w, sourceSize.h, `layer "${layer.name}" mask`);
        resources.push(createResourceSave(tileDocumentId, layerMaskResourceId(layer.id), document.revision, savedAt, maskPixels));
      }
    }
  }

  const pixelBytes = resources.reduce((total, resource) => total + resourcePixelBytes(resource), 0);
  const estimatedBytes = pixelBytes + metadataBytes(document);
  const recordError = projectSnapshotBudgetError(estimatedBytes, 0);

  if (recordError) {
    throw new Error(recordError);
  }

  return enqueueSnapshotMutation(async () => {
    const aggregate = await aggregateSnapshotBytes(tileDocumentId);
    const budgetError = projectSnapshotBudgetError(estimatedBytes, aggregate);

    if (budgetError) {
      throw new Error(budgetError);
    }

    const record: TileDocumentRecord<ProjectDocumentSnapshotPayload> = {
      documentId: tileDocumentId,
      estimatedBytes,
      payload: { version: 1, document },
      resourceIds: resources.map((resource) => resource.checkpoint.layerId),
      savedAt,
      sessionKey: tileDocumentId,
      version: 1,
    };

    await snapshotStore.saveDocument(record, resources);
    return { tileDocumentId, estimatedBytes };
  });
}

/**
 * Persists a document snapshot into the durable library tile database and
 * returns its generated tile document id (store it on a
 * {@link LibraryDocumentRef} snapshot source). Throws when IndexedDB is
 * unavailable, a supplied pixel buffer is mis-sized, or a byte budget is
 * exceeded. Thin wrapper over {@link saveProjectDocumentSnapshotDetailed} kept
 * for callers that do not need the byte count.
 */
export async function saveProjectDocumentSnapshot(input: ProjectDocumentSnapshotInput): Promise<string> {
  const { tileDocumentId } = await saveProjectDocumentSnapshotDetailed(input);
  return tileDocumentId;
}

/**
 * Sums the tile store's `estimatedBytes` across the snapshot-backed documents in
 * `refs`, loading every stored tile-document record once and indexing it by id.
 * Handle and placeholder sources contribute nothing (their bytes are not stored
 * on this device). Returns `null` when the tile database is unavailable — the
 * IMP7 analytics strip renders "Total size on this device" as unknown rather
 * than zero in that case. Feature-detects IndexedDB and never throws.
 */
export async function snapshotBytesForRefs(refs: readonly LibraryDocumentRef[]): Promise<number | null> {
  if (!idbAvailable()) {
    return null;
  }

  const snapshotIds = new Set<string>();
  for (const ref of refs) {
    if (ref.source.kind === 'snapshot') {
      snapshotIds.add(ref.source.tileDocumentId);
    }
  }

  if (snapshotIds.size === 0) {
    return 0;
  }

  let records: Array<TileDocumentRecord>;
  try {
    await snapshotMutationQueue;
    records = await snapshotStore.loadDocuments();
  } catch {
    return null;
  }

  const bytesById = new Map<string, number>();
  for (const record of records) {
    const bytes = record.estimatedBytes;
    bytesById.set(record.documentId, Number.isFinite(bytes) && bytes >= 0 ? bytes : 0);
  }

  let total = 0;
  for (const id of snapshotIds) {
    total += bytesById.get(id) ?? 0;
  }

  return total;
}

async function loadResourceBuffer(tileDocumentId: string, resourceId: string): Promise<PixelBuffer | null> {
  const loaded = await snapshotStore.loadLayer(tileDocumentId, resourceId);

  if (!loaded) {
    return null;
  }

  return assembleSnapshotPixelBuffer(loaded.tiles, loaded.manifest.width, loaded.manifest.height, loaded.manifest.tileSize);
}

/**
 * Rehydrates a stored snapshot: the document metadata plus the composite and
 * every persisted layer/mask pixel buffer. Returns `null` when the snapshot is
 * missing or its composite raster cannot be reconstructed.
 */
export async function loadProjectDocumentSnapshot(tileDocumentId: string): Promise<LoadedProjectDocumentSnapshot | null> {
  if (!idbAvailable()) {
    return null;
  }

  await snapshotMutationQueue;
  const record = await snapshotStore.loadDocument<ProjectDocumentSnapshotPayload>(tileDocumentId);
  const payload = record?.payload;

  if (!payload || payload.version !== 1 || !payload.document) {
    return null;
  }

  const composite = await loadResourceBuffer(tileDocumentId, COMPOSITE_RESOURCE_ID);

  if (!composite) {
    return null;
  }

  const layerPixels = new Map<string, PixelBuffer>();
  const maskPixels = new Map<string, PixelBuffer>();

  for (const layer of payload.document.layers) {
    const source = await loadResourceBuffer(tileDocumentId, layerSourceResourceId(layer.id));

    if (source) {
      layerPixels.set(layer.id, source);
    }

    if (layer.hasMask) {
      const mask = await loadResourceBuffer(tileDocumentId, layerMaskResourceId(layer.id));

      if (mask) {
        maskPixels.set(layer.id, mask);
      }
    }
  }

  return { document: payload.document, composite, layerPixels, maskPixels };
}

/**
 * Loads just the flattened composite raster of a stored snapshot (the reserved
 * {@link COMPOSITE_RESOURCE_ID} resource), skipping every per-layer rehydration.
 * This is the sanctioned GL-free preview path for the IMP9 cull overlay: the
 * caller draws the returned buffer via `putImageData` (decode/display IO, not GL
 * compositing). Returns `null` when IndexedDB is unavailable or the composite
 * cannot be reconstructed. Feature-detects IndexedDB and never throws.
 */
export async function loadProjectDocumentComposite(tileDocumentId: string): Promise<PixelBuffer | null> {
  if (!idbAvailable()) {
    return null;
  }

  try {
    await snapshotMutationQueue;
    return await loadResourceBuffer(tileDocumentId, COMPOSITE_RESOURCE_ID);
  } catch {
    return null;
  }
}

/** Deletes a snapshot and cascades its manifests + tiles from the tile database. */
export async function deleteProjectDocumentSnapshot(tileDocumentId: string): Promise<void> {
  if (!idbAvailable()) {
    return;
  }

  try {
    await enqueueSnapshotMutation(() => snapshotStore.deleteDocument(tileDocumentId));
  } catch {
    /* best-effort cleanup */
  }
}

function snapshotFileName(title: string): string {
  const base = title.trim().replace(/\.[^./\\]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim();
  return `${base.length > 0 ? base : 'document'}.png`;
}

/**
 * Reconstructs the flattened composite of a snapshot-backed document ref and
 * encodes it to a PNG {@link File}. Browser-only: PNG encoding goes through an
 * `OffscreenCanvas`/`<canvas>` (verified by build + e2e, not the node suite).
 * Returns `null` for non-snapshot refs (file-handle re-open is handled
 * elsewhere) or when the snapshot cannot be reconstructed.
 */
export async function projectDocumentToFile(ref: LibraryDocumentRef): Promise<File | null> {
  if (ref.source.kind !== 'snapshot' || !idbAvailable()) {
    return null;
  }

  const composite = await loadResourceBuffer(ref.source.tileDocumentId, COMPOSITE_RESOURCE_ID);

  if (!composite) {
    return null;
  }

  const blob = await encodePixelsToBlob(composite, { format: 'png' });
  return new File([blob], snapshotFileName(ref.title), { type: 'image/png' });
}
