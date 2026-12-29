import { restoreStoredAdjustmentAreas, storedAdjustmentAreas, type StoredAdjustmentAreas } from '@/model/AdjustmentArea';
import { adjustmentAreaBytesTotal, documentAdjustmentAreaRecords } from '@/model/adjustmentAreaRecords';
import { assertEmbeddedSourceBindings, cloneEmbeddedSources, embeddedSourceBytes } from '@/model/EmbeddedSource';
/**
 * Durable project document snapshots (IMP6 Home & Library). Every snapshot
 * stores a flattened composite; editable snapshots additionally store every
 * raster layer source and declared mask in the dedicated
 * `gimpshop-library-tiles` IndexedDB database.
 *
 * This reuses the content-addressed {@link IndexedDbTileStore} primitive that
 * `sessionRecovery.ts` uses for crash checkpoints, pointed at a second database
 * name. Unlike crash recovery — which keys by an ephemeral tab id and purges on
 * a clean save/close — these snapshots are keyed by a stable, generated tile
 * document id and persist until their project deletes them.
 *
 * Pixel bytes dominate a snapshot. Editable captures have a separate
 * transient budget; durable writes respect origin headroom or the fallback
 * aggregate limit when the browser cannot estimate quota.
 */

import type { Document } from '@/model/Document';
import { cloneLutAssets, documentLutAssetBytes, normalizeStoredLutDocument } from '@/model/LutAsset';
import { createId, createRasterLayer, layerSourceSize, normalizeLayerTextStyles, type AiMade, type Layer } from '@/model/Layer';
import { normalizeLayoutFrames } from '@/model/LayoutFrame';
import { formatBytes } from '@/lib/document/documentStats';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { exportAiMark } from '@/lib/layer/aiMark';
import { encodePixelsToBlob, type PixelBuffer } from '@/lib/export/exportFormats';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE } from './libraryRecordGuards';
import { deepCopiesBytes, eightBitDocument } from './deepHalfPixelPack';
import { editableSnapshotTransientLimitBytes, hasExpandedSnapshotRoom, projectSnapshotRecordLimitBytes } from './projectSnapshotLimits';
import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import {
  normalizeSnapshotSavedSelections,
  projectSnapshotLayerDeepResourceId,
  snapshotSavedSelectionsBytes,
  withoutDeepCopies,
} from './projectSnapshotExtras';
import type { SavedSelection } from '@/model/SavedSelection';
import {
  PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
  PROJECT_SNAPSHOT_TILE_DATABASE,
  loadSnapshotFittedComposite,
  type FittedCompositeResult,
  type ProjectSnapshotResourceCache,
} from './projectSnapshotCompositeRead';

import {
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
  expandMask8ToRgba8,
  type DecodedRecoveryPixelResource,
  type DecodeRecoveryPixelResourceInput,
  type EncodedRecoveryPixelResource,
  type EncodeRecoveryPixelResourceInput,
  type RecoveryPixelEncodeInputKind,
  type RecoveryPixelResourceFormat,
} from '@/lib/platform/recoveryResourceCodec';
import {
  decodeRecoveryPixelResourceAsync,
  encodeRecoveryPixelResourceAsync,
} from '@/lib/platform/recoveryResourceClient';
import { getRecoveryResourcePoolSize } from '@/lib/platform/recoveryResourcePoolSize';
import {
  DEFAULT_TILE_SIZE,
  IndexedDbTileStore,
  TILE_AGGREGATE_BUDGET_ERROR,
  blitRgbaTiles,
  type RasterTile,
  type StoredRecoveryResourceRecord,
  type TileDocumentRecord,
} from '@/lib/platform/tileStore';

import type { LibraryDocumentRef, SnapshotFidelity } from './types';
import { estimateBrowserStorage } from './storageUsage';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import {
  claimTileDeletion,
  completeTileDeletion,
  failTileDeletion,
  loadProjects,
  reconcileTileIntegrity,
  reserveTileProvisioning,
  reserveFreshTileProvisioningBatch,
  reserveFreshTileProvisioningV1,
  cancelFreshTileProvisioningV1,
  claimFreshTileDeletionV1,
  type TileIntegrityReconcileReport,
} from './libraryDb';
import { collectDocumentTileIds } from './tileIntegrity';
import { clearGridDerivatives, deleteGridDerivative } from './projectGridDerivativeStore';
// For the store's delete: an `import()` of that file itself would put all its names into the chunk the thumbnail worker carries.
export { clearGridDerivatives };

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Storage Constants and Snapshot Types   — The durable tile database, size ceilings, resource ids and snapshot shapes.
//   2. Capacity, Budgets and Headroom         — Size estimates, the typed capacity error, quota headroom and fidelity offers.
//   3. Saving Snapshots                       — Fresh and refreshed snapshot writes, discard of refused output, and receipts.
//   4. Reading Snapshots, Composites and Regions — Headers, full loads, fitted composites and bounded native regions.
//   5. Deletion, Integrity and Export         — Strict deletion, tile integrity reconciliation and file export.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Storage Constants and Snapshot Types ────────────────────────────────────────────────────────────────────────

/** The second, durable tile database — never purged by crash recovery. */
export { PROJECT_SNAPSHOT_TILE_DATABASE };

/** Fallback aggregate ceiling. */
export const MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES = 4 * 1024 * 1024 * 1024;
export { MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES, MAX_PROJECT_SNAPSHOT_RECORD_BYTES } from './projectSnapshotLimits';

/** Reserved resource id for the flattened full-document raster. */
export { PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID };

const snapshotStore = new IndexedDbTileStore({ databaseName: PROJECT_SNAPSHOT_TILE_DATABASE, reuseConnection: true });

let snapshotMutationQueue: Promise<void> = Promise.resolve();

function enqueueSnapshotMutation<T>(work: () => Promise<T>): Promise<T> {
  const pending = snapshotMutationQueue.then(work, work);
  snapshotMutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

/**
 * Runs one explicit project-deletion drain in the snapshot mutation queue and
 * supplies an unqueued physical delete for that queue slot.
 * Metadata claims are minted by the caller only after this slot is reached, so
 * their finite leases never age behind earlier snapshot work.
 */
export async function withProjectSnapshotDeletionQueue<T>(
  work: (deleteNow: (tileDocumentId: string) => Promise<void>) => Promise<T>,
): Promise<T> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot delete project document snapshots.');
  }
  return enqueueSnapshotMutation(() => work(
    (tileDocumentId) => deleteSnapshotAndGridDerivative(tileDocumentId),
  ));
}

export function projectSnapshotLayerSourceResourceId(layerId: string): string {
  return `layer:${layerId}:source`;
}

export function projectSnapshotLayerMaskResourceId(layerId: string): string {
  return `layer:${layerId}:mask`;
}

/**
 * Structured-clonable payload stored alongside a snapshot's tiles. IndexedDB
 * structure-clones the whole {@link Document} (including its `embeddedColorProfile`
 * `Uint8Array` and any selection `Float32Array`), so — unlike the localStorage
 * MRU — no JSON round-trip or field stripping is required.
 */
type SnapshotDefaultedDocumentField = 'annotations' | 'layoutFrames' | 'lutAssets' | 'originalEmbeddedSources';

type StoredProjectSnapshotDocument =
  Omit<Document, SnapshotDefaultedDocumentField>
  & Partial<Pick<Document, SnapshotDefaultedDocumentField>>
  & StoredAdjustmentAreas;

export interface ProjectDocumentSnapshotResourceRef {
  readonly contentHash: string;
  readonly format: RecoveryPixelResourceFormat;
  readonly width: number;
  readonly height: number;
  /** Stored (compressed) bytes of the shared raster, so space reports count it once. */
  readonly byteLength?: number;
}

export interface ProjectDocumentSnapshotPayload {
  version: 1;
  /** Additive fields may be absent from snapshots written by older builds. */
  document: StoredProjectSnapshotDocument;
  /** Additive saved selections carried with the document; absent on older snapshots. */
  savedSelections?: readonly SavedSelection[];
  /** Every pixel layer has its 16-bit copy. Absent on older snapshots, which hold 8 bits whatever `document` says. */
  storedDepth?: 16;
  /** Undefined only on snapshots written before fidelity classification existed. */
  fidelity?: SnapshotFidelity;
  /** Content-addressed resource table; absent on legacy tile-manifest snapshots. */
  resourceRefs?: Record<string, ProjectDocumentSnapshotResourceRef>;
}

export interface ProjectDocumentSnapshotInput {
  document: Document;
  /** Named selections owned by this document; omitted when empty so older callers stay unchanged. */
  savedSelections?: readonly SavedSelection[];
  /**
   * Requested fidelity. When omitted, compatibility writers are classified from
   * the resources they actually provide. Explicit `editable` saves fail closed
   * if any required raster source or mask is missing.
   */
  fidelity?: SnapshotFidelity;
  /**
   * Flattened full-document RGBA, `document.width × document.height × 4` bytes.
   * Used to export the snapshot to a file and to preview it without rehydrating
   * every layer.
   */
  composite: PixelBuffer;
  /**
   * Reads a raster layer's source pixels at its canonical source size. Return
   * `null` when a compatibility writer can only provide a flattened snapshot.
   */
  readLayerPixels: (layer: Layer) => PixelBuffer | null;
  /** Optional 16-bit half-float pixels packed as double-width RGBA8 (`packDeepHalfPixelsAsRgba8`). */
  readLayerDeepPixels?: (layer: Layer) => PixelBuffer | null;
  /** Reads a layer mask's pixels (source size) when the layer carries one. */
  readMaskPixels?: (layer: Layer) => PixelBuffer | null;
}

export interface LoadedProjectDocumentSnapshot {
  /** Undefined only on compatibility test doubles/callers; storage loads always populate it. */
  fidelity?: SnapshotFidelity;
  document: Document;
  savedSelections?: readonly SavedSelection[];
  composite: PixelBuffer;
  /** Rehydrated source pixels keyed by layer id (absent for metadata-only layers). */
  layerPixels: Map<string, PixelBuffer>;
  /** Rehydrated 16-bit deep pixels keyed by layer id (double-width RGBA8 packed half-floats). */
  layerDeepPixels?: Map<string, PixelBuffer>;
  /** Rehydrated mask pixels keyed by layer id. */
  maskPixels: Map<string, PixelBuffer>;
}

export type AuthoritativeLoadedProjectDocumentSnapshot = LoadedProjectDocumentSnapshot & {
  fidelity: SnapshotFidelity;
};

/** Metadata-only snapshot read used before allocating any full raster buffer. */
export interface ProjectDocumentSnapshotHeader {
  fidelity: SnapshotFidelity;
  document: Document;
  savedSelections?: readonly SavedSelection[];
  resourceIds: readonly string[];
  compositeResource?: ProjectDocumentSnapshotResourceRef;
  readonly resourceRefs?: Readonly<Record<string, ProjectDocumentSnapshotResourceRef>>;
  /** Layer id -> tile resource id. Flattened heads point here at `__composite__`. */
  layerSourceResourceIds: ReadonlyMap<string, string>;
  /** Layer id -> deep 16-bit half-float resource id (editable 16-bit heads only). */
  layerDeepResourceIds?: ReadonlyMap<string, string>;
  /** Layer id -> mask resource id (editable heads only). */
  layerMaskResourceIds: ReadonlyMap<string, string>;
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

/**
 * Rough JSON size of the document metadata for the byte budget. Typed arrays
 * (`embeddedColorProfile`, selection data) are represented by their byte length
 * rather than serialized, mirroring `sessionRecovery.ts`'s estimate.
 */
function metadataBytes(document: Document & StoredAdjustmentAreas, savedSelections?: readonly SavedSelection[]): number {
  const json = JSON.stringify(document, (_key, value) => (
    ArrayBuffer.isView(value) ? { byteLength: value.byteLength } : value
  ));
  const typedArrayBytes = (document.embeddedColorProfile?.byteLength ?? 0)
    + (document.selection ? document.selection.data.byteLength : 0)
    + documentLutAssetBytes(document.lutAssets) + embeddedSourceBytes(document.originalEmbeddedSources)
    + adjustmentAreaBytesTotal(document.adjustmentAreas ?? documentAdjustmentAreaRecords(document))
    + snapshotSavedSelectionsBytes(savedSelections);
  return new TextEncoder().encode(json ?? '').byteLength + typedArrayBytes;
}

function rgbaBytes(width: number, height: number): number {
  return width * height * 4;
}

/**
 * Estimates durable snapshot residency without reading or allocating pixels.
 * Both fidelities include the flattened composite and structured-cloned
 * document metadata. Editable captures additionally include every raster
 * source and every declared layer mask at canonical source dimensions.
 * The 16-bit copies are left out: a version without room for them keeps 8 bits.
 */
export function estimateProjectSnapshotBytes(document: Document, fidelity: SnapshotFidelity): number {
  let bytes = rgbaBytes(document.width, document.height) + metadataBytes(document);

  if (fidelity === 'editable') {
    for (const layer of document.layers) {
      const sourceSize = layerSourceSize(layer);
      if (layer.type === 'raster') {
        bytes += rgbaBytes(sourceSize.w, sourceSize.h);
      }
      if (layer.hasMask) {
        bytes += rgbaBytes(sourceSize.w, sourceSize.h);
      }
    }
  }

  return bytes;
}

/** Peak 8-bit logical bytes held during streaming editable capture (largest single plane plus metadata). */
export function estimateStreamingSnapshotTransientBytes(document: Document): number {
  const largest = document.layers.reduce((max, layer) => (
    layer.type !== 'raster' && !layer.hasMask ? max : Math.max(max, rgbaBytes(layerSourceSize(layer).w, layerSourceSize(layer).h))
  ), rgbaBytes(document.width, document.height));
  return largest + metadataBytes(document);
}

function requiredEditableResourceIds(document: Document): string[] {
  const required = [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID];
  for (const layer of document.layers) {
    if (layer.type === 'raster') {
      required.push(projectSnapshotLayerSourceResourceId(layer.id));
    }
    if (layer.hasMask) {
      required.push(projectSnapshotLayerMaskResourceId(layer.id));
    }
  }
  return required;
}

function hasCompleteEditableResources(document: Document, resourceIds: ReadonlySet<string>): boolean {
  return requiredEditableResourceIds(document).every((resourceId) => resourceIds.has(resourceId));
}

function isSnapshotFidelity(value: unknown): value is SnapshotFidelity {
  return value === 'editable' || value === 'flattened';
}

/** Restores fields added after snapshot v1 before any document reaches a caller. */
function migrateStoredProjectSnapshotDocument({ bitDepth: _bitDepth, ...document }: StoredProjectSnapshotDocument, holdsDepth: boolean): Document {
  // A version without 16-bit copies comes back as the 8-bit document its pixels are.
  return restoreStoredAdjustmentAreas({
    ...document,
    ...(holdsDepth ? { bitDepth: 16 as const } : {}),
    annotations: document.annotations ?? [],
    layoutFrames: document.layoutFrames ?? [],
    lutAssets: document.lutAssets ?? cloneLutAssets(null),
    originalEmbeddedSources: cloneEmbeddedSources(document.originalEmbeddedSources),
  });
}

function normalizedFlattenedDocument(document: Document): Document {
  const layer = createRasterLayer({
    id: `${document.id}:flattened-snapshot`,
    name: document.name,
    width: document.width,
    height: document.height,
    aiMade: aiMadeIn(document),
  });
  return {
    ...document,
    layers: [layer],
    activeLayerId: layer.id,
    // Flattened snapshots replace the complete layer graph, so every former
    // LUT reference is orphaned and must not remain as durable binary baggage.
    lutAssets: Object.freeze(Object.create(null)),
  };
}

/**
 * Pure byte-budget gate. Returns an error message when a snapshot of
 * `estimatedBytes`, added to the current `aggregateBytes` already stored, would
 * breach either the per-record or aggregate cap; otherwise `null`. Exported so
 * the budget policy can be unit-tested without allocating gigabytes of pixels.
 */
// ── 2. Capacity, Budgets and Headroom ──────────────────────────────────────────────────────────────────────────────

export function projectSnapshotBudgetError(
  estimatedBytes: number,
  aggregateBytes: number,
  recordLimitBytes = projectSnapshotRecordLimitBytes(readHostDeviceMemoryBytes()),
): string | null {
  if (!Number.isSafeInteger(estimatedBytes) || estimatedBytes < 0 || estimatedBytes > recordLimitBytes) {
    return PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE;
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
 * Safety headroom kept free on the origin so project metadata, recovery
 * checkpoints, and browser IndexedDB bookkeeping never starve at the quota edge.
 */
function originHeadroomBytes(quotaBytes: number): number {
  return Math.min(64 * 1024 * 1024, Math.floor(quotaBytes * 0.05));
}

async function inspectReclaimableLibraryBytes(): Promise<{ totalBytes: number; versionBytes: number }> {
  try {
    const [records, projects] = await Promise.all([
      snapshotStore.loadDocuments(),
      loadProjects(),
    ]);
    // Snapshots share identical rasters, so space is counted per stored raster,
    // never per snapshot: a raster a current photo still uses frees nothing.
    const bytesByKey = new Map<string, number>();
    const keysById = new Map<string, string[]>();
    for (const record of records) {
      const refs = (record.payload as Partial<ProjectDocumentSnapshotPayload> | undefined)?.resourceRefs;
      const keys: string[] = [];
      const shared = refs && typeof refs === 'object' ? Object.values(refs).filter(isValidSnapshotResourceRef) : null;
      if (shared && shared.every((ref) => Number.isSafeInteger(ref.byteLength) && (ref.byteLength ?? -1) >= 0)) {
        for (const ref of shared) {
          const key = `cas:${ref.contentHash}`;
          bytesByKey.set(key, Math.max(bytesByKey.get(key) ?? 0, ref.byteLength ?? 0));
          keys.push(key);
        }
      } else {
        // Older snapshots (and shared ones saved before sizes were recorded) count whole.
        const key = `doc:${record.documentId}`;
        bytesByKey.set(key, Number.isFinite(record.estimatedBytes) && record.estimatedBytes >= 0 ? record.estimatedBytes : 0);
        keys.push(key);
      }
      keysById.set(record.documentId, keys);
    }

    const headKeys = new Set<string>();
    const versionKeys = new Set<string>();
    for (const project of projects) {
      for (const ref of project.documents) {
        if (ref.source.kind === 'snapshot') {
          for (const key of keysById.get(ref.source.tileDocumentId) ?? []) headKeys.add(key);
        }
        for (const version of ref.versions ?? []) {
          for (const key of keysById.get(version.tileDocumentId) ?? []) versionKeys.add(key);
        }
      }
    }

    let totalBytes = 0;
    for (const bytes of bytesByKey.values()) totalBytes += bytes;
    let versionBytes = 0;
    for (const key of versionKeys) {
      if (!headKeys.has(key)) versionBytes += bytesByKey.get(key) ?? 0;
    }
    return { totalBytes, versionBytes };
  } catch {
    return { totalBytes: 0, versionBytes: 0 };
  }
}

/**
 * Thrown when a snapshot does not fit in the browser's storage or in this
 * app's snapshot budget. Its name, not its message, is what callers such as
 * an import test for: the message is a formatted sentence for the person.
 */
export class ProjectSnapshotCapacityError extends Error {
  override readonly name = 'ProjectSnapshotCapacityError';
}

export function formatSnapshotSpaceExhaustedMessage(
  requiredBytes: number,
  availableBytes: number,
  reclaimableBytes: number,
  versionReclaimableBytes = 0,
): string {
  const shortfallBytes = Math.max(1, requiredBytes - availableBytes);
  const what = `There isn’t room on this device to save this version (needs ${formatBytes(shortfallBytes)} more).`;
  const action = reclaimableBytes <= 0
    ? 'Free space on this device, or use Save Project As to keep it as a file.'
    : versionReclaimableBytes > 0
      ? `Remove older saved versions in Projects to free up to ${formatBytes(versionReclaimableBytes)}.`
      : `Remove photos you no longer need in Projects to free up to ${formatBytes(reclaimableBytes)}.`;
  return [what, action].join(' ');
}

export interface ProjectSnapshotFidelityCapacity {
  fidelity: SnapshotFidelity;
  estimatedBytes: number;
  transientLimitExceeded: boolean;
  recordLimitExceeded: boolean;
  aggregateLimitExceeded: boolean;
  canSave: boolean;
}

/**
 * Capacity decision returned to UI callers. `offer-flattened` is deliberately
 * not an automatic downgrade: the UI must ask the user before saving flattened.
 */
export interface ProjectSnapshotCapacityAssessment {
  decision: 'save-requested' | 'offer-flattened' | 'blocked' | 'storage-unavailable';
  aggregateBytes: number | null;
  availableBytes?: number | null;
  reclaimableBytes?: number;
  versionReclaimableBytes?: number;
  blockedMessage?: string;
  requested: ProjectSnapshotFidelityCapacity;
  flattenedAlternative: ProjectSnapshotFidelityCapacity | null;
}

function assessFidelityCapacity(
  document: Document, fidelity: SnapshotFidelity, aggregateBytes: number, originAvailableBytes: number | null = null,
): ProjectSnapshotFidelityCapacity {
  const estimatedBytes = estimateProjectSnapshotBytes(document, fidelity);
  const ramBytes = readHostDeviceMemoryBytes();
  // Desktop hosts with >= 16 GB RAM stream editable saves one plane at a time against `workingRoomBytes`; browsers and 8 GB keep 640 MiB / 1 GiB.
  const transientBytes = hasExpandedSnapshotRoom(ramBytes) ? estimateStreamingSnapshotTransientBytes(document) : estimatedBytes;
  const transientLimitExceeded = fidelity === 'editable' && transientBytes > editableSnapshotTransientLimitBytes(ramBytes);
  const recordLimitExceeded = !Number.isSafeInteger(estimatedBytes) || estimatedBytes < 0 || estimatedBytes > projectSnapshotRecordLimitBytes(ramBytes);
  const availableBytes = originAvailableBytes !== null ? originAvailableBytes : Math.max(0, MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES - aggregateBytes);
  const aggregateLimitExceeded = !recordLimitExceeded && estimatedBytes > availableBytes;
  return {
    fidelity, estimatedBytes, transientLimitExceeded, recordLimitExceeded, aggregateLimitExceeded,
    canSave: !transientLimitExceeded && !recordLimitExceeded && !aggregateLimitExceeded,
  };
}

/** Committed reads are advisory for an overlapping save, which checks space again before writing. */
export type ProjectSnapshotReadMode = 'include-pending' | 'committed-only';

/** Reads writable headroom without deleting or evicting a saved version. */
export async function projectSnapshotStorageHeadroom(mode: ProjectSnapshotReadMode = 'include-pending'): Promise<number | null> {
  if (!idbAvailable()) return null;
  try {
    if (mode === 'include-pending') await snapshotMutationQueue;
    const origin = await estimateBrowserStorage();
    if (origin && origin.quotaBytes > 0) {
      return Math.max(0, origin.quotaBytes - originHeadroomBytes(origin.quotaBytes) - origin.usageBytes);
    }
    return Math.max(0, MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES - await aggregateSnapshotBytes(''));
  } catch {
    return null;
  }
}

/** Reads origin storage quota + tile residency and returns an explicit save/offer/block decision. */
export async function assessProjectSnapshotCapacity(
  document: Document,
  fidelity: SnapshotFidelity,
): Promise<ProjectSnapshotCapacityAssessment> {
  const unavailableRequested = assessFidelityCapacity(document, fidelity, 0);
  const unavailableAlternative = fidelity === 'editable'
    ? assessFidelityCapacity(document, 'flattened', 0)
    : null;
  if (!idbAvailable()) {
    return {
      decision: 'storage-unavailable',
      aggregateBytes: null,
      availableBytes: null,
      requested: { ...unavailableRequested, canSave: false },
      flattenedAlternative: unavailableAlternative ? { ...unavailableAlternative, canSave: false } : null,
    };
  }

  let aggregateBytes: number;
  let originAvailableBytes: number | null = null;
  try {
    await snapshotMutationQueue;
    const [measuredAggregate, originEstimate] = await Promise.all([
      aggregateSnapshotBytes(''),
      estimateBrowserStorage(),
    ]);
    aggregateBytes = measuredAggregate;
    if (originEstimate && originEstimate.quotaBytes > 0) {
      const usableQuota = Math.max(0, originEstimate.quotaBytes - originHeadroomBytes(originEstimate.quotaBytes));
      originAvailableBytes = Math.max(0, usableQuota - originEstimate.usageBytes);
    }
  } catch {
    return {
      decision: 'storage-unavailable',
      aggregateBytes: null,
      availableBytes: null,
      requested: { ...unavailableRequested, canSave: false },
      flattenedAlternative: unavailableAlternative ? { ...unavailableAlternative, canSave: false } : null,
    };
  }
  const availableBytes = originAvailableBytes !== null
    ? originAvailableBytes
    : Math.max(0, MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES - aggregateBytes);
  const requested = assessFidelityCapacity(document, fidelity, aggregateBytes, originAvailableBytes);
  const flattenedAlternative = fidelity === 'editable'
    ? assessFidelityCapacity(document, 'flattened', aggregateBytes, originAvailableBytes)
    : null;
  const decision = requested.canSave
    ? 'save-requested'
    : flattenedAlternative?.canSave
      ? 'offer-flattened'
      : 'blocked';
  if (decision !== 'blocked') {
    return { decision, aggregateBytes, availableBytes, requested, flattenedAlternative };
  }
  const reclaimable = await inspectReclaimableLibraryBytes();
  const blockedMessage = requested.recordLimitExceeded
    ? PROJECT_SNAPSHOT_RECORD_BYTES_MESSAGE
    : formatSnapshotSpaceExhaustedMessage(
      requested.estimatedBytes,
      availableBytes,
      reclaimable.totalBytes,
      reclaimable.versionBytes,
    );
  return {
    decision,
    aggregateBytes,
    availableBytes,
    reclaimableBytes: reclaimable.totalBytes,
    versionReclaimableBytes: reclaimable.versionBytes,
    blockedMessage,
    requested,
    flattenedAlternative,
  };
}

/**
 * Result of a detailed snapshot save: the generated tile document id plus the
 * `estimatedBytes` the tile store recorded for it. IMP7 callers persist the
 * bytes onto {@link LibraryDocumentRef.storageBytes} so the analytics strip can
 * report "Total size on this device" without re-querying the tile database.
 */
// ── 3. Saving Snapshots ────────────────────────────────────────────────────────────────────────────────────────────

export interface SavedProjectDocumentSnapshot {
  tileDocumentId: string;
  estimatedBytes: number;
  /** Undefined only on compatibility test doubles/callers; storage saves always populate it. */
  fidelity?: SnapshotFidelity;
  /** Present when an editable 16-bit snapshot stored deep half-float rasters. */
  storedDepth?: 16;
}

export type AuthoritativeSavedProjectDocumentSnapshot = SavedProjectDocumentSnapshot & {
  fidelity: SnapshotFidelity;
};

const freshSnapshotReceipts = new WeakMap<AuthoritativeSavedProjectDocumentSnapshot, number>();

/** A delayed publisher can attach its fresh output only while it still owns provisioning. */
export function freshProjectSnapshotProvisioning(receipt: AuthoritativeSavedProjectDocumentSnapshot):
  { tileDocumentId: string; fence: number } | null {
  const fence = freshSnapshotReceipts.get(receipt);
  return fence === undefined ? null : { tileDocumentId: receipt.tileDocumentId, fence };
}

/** Discard a definite refused publication's fresh output; a saved/refreshed head is never a target. */
export async function discardFreshProjectDocumentSnapshotV1(receipt: AuthoritativeSavedProjectDocumentSnapshot): Promise<
  { status: 'deleted' } | { status: 'retained'; reason: 'not-owned' | 'referenced-or-moved' }
> {
  const fence = freshSnapshotReceipts.get(receipt);
  if (fence === undefined) return { status: 'retained', reason: 'not-owned' };
  return withProjectSnapshotDeletionQueue(async deleteNow => {
    const claim = await claimFreshTileDeletionV1(receipt.tileDocumentId, fence, createId('snapshot-discard'));
    if (!claim) return { status: 'retained', reason: 'referenced-or-moved' };
    try {
      await deleteNow(receipt.tileDocumentId);
      await completeTileDeletion(claim.tileDocumentId, claim.fence);
      freshSnapshotReceipts.delete(receipt);
      return { status: 'deleted' };
    } catch (error) {
      try { await failTileDeletion(claim.tileDocumentId, claim.fence); }
      catch (cleanupCause) { throw Object.assign(new Error('Fresh snapshot cleanup failed and needs reconciliation.'), { deletionCause: error, cleanupCause }); }
      throw error;
    }
  });
}

/**
 * Persists a document snapshot into the durable library tile database and
 * returns its generated tile document id together with the recorded
 * `estimatedBytes`. Throws when IndexedDB is unavailable, a supplied pixel
 * buffer is mis-sized, or a byte budget is exceeded. The legacy
 * {@link saveProjectDocumentSnapshot} delegates here and drops the byte count.
 */
export async function saveProjectDocumentSnapshotDetailed(input: ProjectDocumentSnapshotInput): Promise<SavedProjectDocumentSnapshot> {
  return saveProjectDocumentSnapshotWithIdentity(input, createId('library-doc'), false);
}

/** Final Keep staging only: the journal's preallocated identity is never replaced or overwritten. */
export async function saveProjectDocumentSnapshotAtIdV1(input: ProjectDocumentSnapshotInput,
  expectedNewTileDocumentId: string, hashScope?: ProjectSnapshotHashScope): Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  if (typeof expectedNewTileDocumentId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(expectedNewTileDocumentId)) throw new Error('The requested snapshot identity is invalid.');
  return saveProjectDocumentSnapshotWithIdentity(input, expectedNewTileDocumentId, true, hashScope);
}

/** Inputs for {@link saveStreamingProjectDocumentSnapshotAtIdV1}: each plane is read on demand and dropped once stored. */
export interface StreamingProjectDocumentSnapshotInput {
  readonly document: Document; readonly savedSelections?: readonly SavedSelection[]; readonly fidelity: SnapshotFidelity;
  readonly readComposite: () => Promise<PixelBuffer | null>; readonly readLayerPixels: (layer: Layer) => Promise<PixelBuffer | null>;
  readonly readLayerDeepPixels?: (layer: Layer) => Promise<PixelBuffer | null>; readonly readMaskPixels?: (layer: Layer) => Promise<PixelBuffer | null>;
  readonly assertStillValid?: () => void;
}

async function putOneLibraryCasResource(entry: StoredRecoveryResourceRecord): Promise<void> {
  const key = `__cas__:${entry.contentHash}`;
  const write = async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(PROJECT_SNAPSHOT_TILE_DATABASE, 2);
      req.onupgradeneeded = () => { for (const name of ['manifests', 'tiles', 'documents']) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Unable to open snapshot tile database.'));
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('tiles', 'readwrite'), store = tx.objectStore('tiles');
        let writeError: unknown;
        store.getKey(key).onsuccess = (event) => {
          if ((event.target as IDBRequest).result !== undefined) return;
          try { store.put(entry, key); } catch (error) { writeError = error; tx.abort(); }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = (event) => {
          const reqErr = (event?.target as { error?: unknown } | null)?.error;
          reject(writeError ?? tx.error ?? (reqErr instanceof DOMException ? reqErr : null) ?? new Error('Unable to store snapshot pixel resource.'));
        };
        tx.onabort = tx.onerror;
      });
    } finally { db.close(); }
  };
  try { await write(); } catch (error) { if (!isQuotaExceededError(error) || await clearGridDerivatives() === 0) throw error; await write(); }
}

/** Streams one snapshot into `gimpshop-library-tiles` one plane at a time (read, encode, store, drop) then commits atomically. */
export async function saveStreamingProjectDocumentSnapshotAtIdV1(
  input: StreamingProjectDocumentSnapshotInput, expectedNewTileDocumentId: string,
): Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  if (!idbAvailable()) throw new Error('IndexedDB is unavailable; cannot persist a project document snapshot.');
  if (typeof expectedNewTileDocumentId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(expectedNewTileDocumentId)) throw new Error('The requested snapshot identity is invalid.');
  const { document, fidelity, assertStillValid } = input;
  const savedSelections = input.savedSelections !== undefined ? normalizeSnapshotSavedSelections(input.savedSelections) : undefined;
  const metaBytes = metadataBytes(document, savedSelections);
  const recordError = projectSnapshotBudgetError(estimateProjectSnapshotBytes(document, fidelity) + snapshotSavedSelectionsBytes(savedSelections), 0);
  if (recordError) throw new Error(recordError);

  const savedAt = Date.now();
  // Write-ahead reservation before plane 1 so a mid-save kill lets tile-integrity reconciliation sweep orphan CAS keys.
  const reservation = await reserveFreshTileProvisioningV1(expectedNewTileDocumentId, savedAt);
  const knownHashes = await listProjectSnapshotCasHashes();
  const resourceRefs: Record<string, ProjectDocumentSnapshotResourceRef> = {}, orderedResourceIds: string[] = [], releasePins: Array<() => void> = [];
  let wroteAnyCas = false, droppedDeep = false, committed = false, handoffToPersist = false, incrementalWriteBytes = metaBytes, logicalPixelBytes = 0;

  const streamOne = async (id: string, kind: RecoveryPixelEncodeInputKind, w: number, h: number, label: string,
    readFn: () => Promise<PixelBuffer | null>, required: boolean): Promise<boolean> => {
    assertStillValid?.();
    let pixels = await readFn();
    assertStillValid?.();
    if (!pixels) { if (required) throw new Error(`Editable project snapshot capture is incomplete: ${label} is unavailable.`); return false; }
    assertPixelBuffer(pixels, w, h, label);
    const encoded = await encodeSnapshotResourceOffThread({ kind, width: w, height: h, pixels: pixels.data, knownHashes, transferInput: true });
    pixels = null;
    releasePins.push(snapshotStore.pinInFlightResources([encoded.contentHash]));
    if (!encoded.alreadyStored && encoded.compressed) {
      const { contentHash, format, rawByteLength, byteLength, compression, compressedChecksum, compressed: data } = encoded;
      await putOneLibraryCasResource({ contentHash, format, width: encoded.width, height: encoded.height, rawByteLength, byteLength, compression, compressedChecksum, data, savedAt });
      wroteAnyCas = true; knownHashes.add(contentHash); incrementalWriteBytes += byteLength;
    }
    resourceRefs[id] = { contentHash: encoded.contentHash, format: encoded.format, width: encoded.width, height: encoded.height };
    orderedResourceIds.push(id);
    return true;
  };

  try {
    const planes: Array<readonly [string, RecoveryPixelEncodeInputKind, number, number, string, () => Promise<PixelBuffer | null>]> = [
      [PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, 'rgba8', document.width, document.height, 'composite', input.readComposite],
    ];
    if (fidelity === 'editable') {
      for (const layer of document.layers) {
        const { w, h } = layerSourceSize(layer);
        if (layer.type === 'raster') planes.push([projectSnapshotLayerSourceResourceId(layer.id), 'rgba8', w, h, `layer "${layer.name}" source`, () => input.readLayerPixels(layer)]);
        if (layer.hasMask) planes.push([projectSnapshotLayerMaskResourceId(layer.id), 'mask-rgba8', w, h, `layer "${layer.name}" mask`, () => input.readMaskPixels?.(layer) ?? Promise.resolve(null)]);
      }
    }
    for (const [id, kind, w, h, label, readFn] of planes) { await streamOne(id, kind, w, h, label, readFn, true); logicalPixelBytes += rgbaBytes(w, h); }
    let storedDepth: 16 | undefined;
    if (document.bitDepth === 16 && fidelity === 'editable' && input.readLayerDeepPixels && deepCopiesBytes(document.layers, logicalPixelBytes + metaBytes) !== null) {
      const deepIds: string[] = [];
      let completeDeep = true;
      for (const layer of document.layers) {
        if (layer.type !== 'raster') continue;
        const { w, h } = layerSourceSize(layer), deepId = projectSnapshotLayerDeepResourceId(layer.id);
        try {
          if (!await streamOne(deepId, 'rgba8', w * 2, h, `layer "${layer.name}" 16-bit source`, () => input.readLayerDeepPixels!(layer), false)) { completeDeep = false; break; }
          deepIds.push(deepId);
        } catch { assertStillValid?.(); completeDeep = false; break; }
      }
      if (completeDeep) storedDepth = 16;
      else if (deepIds.length > 0) {
        droppedDeep = true;
        const drop = new Set(deepIds);
        for (const id of drop) delete resourceRefs[id];
        for (let i = orderedResourceIds.length - 1; i >= 0; i -= 1) if (drop.has(orderedResourceIds[i]!)) orderedResourceIds.splice(i, 1);
      }
    }
    assertStillValid?.();
    const prepared: PreparedProjectDocumentSnapshot = {
      document: { ...document, ...storedAdjustmentAreas(document) }, ...(savedSelections !== undefined ? { savedSelections } : {}),
      ...(storedDepth === 16 ? { storedDepth: 16 as const } : {}), fidelity, casWrites: [], resourceRefs, orderedResourceIds,
    };
    handoffToPersist = true;
    const saved = await persistWithDepthIfItFits(prepared, expectedNewTileDocumentId, true, async () => reservation);
    committed = true;
    return saved;
  } catch (error) {
    const quota = isQuotaExceededError(error) ? new StorageFullError(STORAGE_FULL_OPERATION.savePhoto, incrementalWriteBytes) : null;
    if (!handoffToPersist) {
      try { await cancelFreshTileProvisioningV1(expectedNewTileDocumentId, reservation); }
      catch (cleanupCause) { throw Object.assign(quota ?? new Error('Snapshot creation failed and its provisioning cleanup needs a retry.'), { creationCause: error, cleanupCause }); }
    }
    throw quota ?? error;
  } finally {
    for (const release of releasePins) release();
    if ((!committed && wroteAnyCas) || droppedDeep) {
      await enqueueSnapshotMutation(() => snapshotStore.deleteDocument(committed ? `${expectedNewTileDocumentId}:deep-sweep` : expectedNewTileDocumentId)).catch(() => undefined);
    }
  }
}

/**
 * One batch's list of the stored pixel-resource hashes, shared by every save in the batch. Without it
 * each save lists every stored hash again, which makes a large import quadratic in the photos stored.
 * Start each batch with an empty object; the saves fill it. The list is only a hint: a save whose
 * listed hash has since been deleted (a discarded photo, a peer tab) lists again and prepares anew.
 */
export interface ProjectSnapshotHashScope {
  stored?: Promise<Set<string>>;
}

function scopedStoredHashes(scope: ProjectSnapshotHashScope, relist = false): Promise<Set<string>> {
  if (relist || !scope.stored) {
    const listing = listProjectSnapshotCasHashes();
    scope.stored = listing;
    // A failed listing is not kept, so the next save in the batch lists again.
    listing.catch(() => { if (scope.stored === listing) scope.stored = undefined; });
  }
  return scope.stored;
}

/** The 16-bit copies are never why a version cannot be stored: where there is no room for them, it holds 8 bits. */
async function persistWithDepthIfItFits(prepared: PreparedProjectDocumentSnapshot,
  tileDocumentId: string, createOnly: boolean,
  reserveFresh = reserveFreshTileProvisioningV1): Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  try {
    return await persistPreparedProjectDocumentSnapshot(prepared, tileDocumentId, createOnly, false, reserveFresh);
  } catch (error) {
    if (prepared.storedDepth !== 16 || !(error instanceof ProjectSnapshotCapacityError || error instanceof StorageFullError)) throw error;
    return persistPreparedProjectDocumentSnapshot(withoutDeepCopies(prepared), tileDocumentId, createOnly);
  }
}

async function saveProjectDocumentSnapshotWithIdentity(input: ProjectDocumentSnapshotInput,
  tileDocumentId: string, createOnly: boolean, hashScope?: ProjectSnapshotHashScope): Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot persist a project document snapshot.');
  }
  if (!hashScope) {
    const knownHashes = await listProjectSnapshotCasHashes();
    return persistWithDepthIfItFits(await prepareProjectDocumentSnapshotOffThread(input, knownHashes), tileDocumentId, createOnly);
  }
  let prepared = await prepareProjectDocumentSnapshotOffThread(input, await scopedStoredHashes(hashScope));
  const written = new Set(prepared.casWrites.map(entry => entry.contentHash));
  const reused = [...new Set(Object.values(prepared.resourceRefs).map(ref => ref.contentHash))].filter(hash => !written.has(hash));
  if (reused.length > 0) {
    const present = await snapshotStore.casResourceByteLengths(reused);
    if (reused.some(hash => !present.has(hash))) {
      prepared = await prepareProjectDocumentSnapshotOffThread(input, await scopedStoredHashes(hashScope, true));
    }
  }
  const saved = await persistWithDepthIfItFits(prepared, tileDocumentId, createOnly);
  const stored = await hashScope.stored?.catch(() => undefined);
  if (stored) for (const ref of Object.values(prepared.resourceRefs)) stored.add(ref.contentHash);
  return saved;
}

export interface PreparedProjectDocumentSnapshot {
  /** Carries its adjustment areas, which a worker's document cannot look up once it reaches the editor thread. */
  readonly document: Document & StoredAdjustmentAreas;
  readonly savedSelections?: readonly SavedSelection[];
  readonly storedDepth?: 16;
  readonly fidelity: SnapshotFidelity;
  readonly casWrites: readonly StoredRecoveryResourceRecord[];
  readonly resourceRefs: Readonly<Record<string, ProjectDocumentSnapshotResourceRef>>;
  readonly orderedResourceIds: readonly string[];
}

export function listProjectSnapshotCasHashes(): Promise<Set<string>> {
  return snapshotStore.listCasResourceHashes();
}

/**
 * Hashes and deflates one resource off the main thread. The worker runs the same codec, so the stored
 * bytes are identical; if the worker is lost the codec runs here so a save never fails for that reason.
 */
async function encodeSnapshotResourceOffThread(
  request: EncodeRecoveryPixelResourceInput & { readonly transferInput?: boolean },
): Promise<EncodedRecoveryPixelResource> {
  try {
    return await encodeRecoveryPixelResourceAsync(request);
  } catch (error) {
    if (request.transferInput && request.pixels.byteLength === 0 && request.width * request.height > 0) throw error;
    return encodeRecoveryPixelResource(request);
  }
}

/**
 * Inflates and verifies one stored resource off the main thread. The async client reports a lost worker
 * and a corrupt row alike as null, so a null is checked again here: an intact old row always reads.
 */
async function decodeSnapshotResourceOffThread(stored: DecodeRecoveryPixelResourceInput): Promise<DecodedRecoveryPixelResource | null> {
  return await decodeRecoveryPixelResourceAsync(stored) ?? decodeRecoveryPixelResource(stored);
}

type ProjectSnapshotPrepareTask =
  | {
      readonly kind: 'encode';
      readonly resourceId: string;
      readonly encodeKind: RecoveryPixelEncodeInputKind;
      readonly pixels: PixelBuffer;
    }
  | {
      readonly kind: 'alias-composite';
      readonly resourceId: string;
    };

function collectProjectDocumentSnapshotTasks(input: ProjectDocumentSnapshotInput): {
  readonly tasks: readonly ProjectSnapshotPrepareTask[];
  readonly logicalPixelBytes: number;
  readonly storedDepth?: 16;
} {
  const { document, composite, readLayerPixels, readLayerDeepPixels, readMaskPixels } = input;
  assertPixelBuffer(composite, document.width, document.height, 'composite');

  // Every readback happens here, in one turn before the first encode is awaited: the editor's callbacks read
  // live layers, and a save must capture all of them at the same moment, not between worker round trips.
  const captured: { layer: Layer; sourcePixels: PixelBuffer | null; deepPixels: PixelBuffer | null; maskPixels: PixelBuffer | null }[] = [];
  if (input.fidelity !== 'flattened') {
    for (const layer of document.layers) {
      const sourceSize = layerSourceSize(layer);
      const sourcePixels = layer.type === 'raster' ? readLayerPixels(layer) : null;
      if (sourcePixels) assertPixelBuffer(sourcePixels, sourceSize.w, sourceSize.h, `layer "${layer.name}" source`);
      const deepPixels = document.bitDepth === 16 && layer.type === 'raster' ? readLayerDeepPixels?.(layer) ?? null : null;
      if (deepPixels) assertPixelBuffer(deepPixels, sourceSize.w * 2, sourceSize.h, `layer "${layer.name}" 16-bit source`);
      const maskPixels = layer.hasMask && readMaskPixels ? readMaskPixels(layer) : null;
      if (maskPixels) assertPixelBuffer(maskPixels, sourceSize.w, sourceSize.h, `layer "${layer.name}" mask`);
      captured.push({ layer, sourcePixels, deepPixels, maskPixels });
    }
  }

  const tasks: ProjectSnapshotPrepareTask[] = [
    { kind: 'encode', resourceId: PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, encodeKind: 'rgba8', pixels: composite },
  ];
  let logicalPixelBytes = composite.width * composite.height * 4;

  if (input.fidelity !== 'flattened') {
    for (const { layer, sourcePixels, maskPixels } of captured) {
      if (sourcePixels) {
        const sourceResourceId = projectSnapshotLayerSourceResourceId(layer.id);
        logicalPixelBytes += sourcePixels.width * sourcePixels.height * 4;
        if (
          sourcePixels === composite
          || (sourcePixels.width === composite.width
            && sourcePixels.height === composite.height
            && sourcePixels.data === composite.data)
        ) {
          tasks.push({ kind: 'alias-composite', resourceId: sourceResourceId });
        } else {
          tasks.push({ kind: 'encode', resourceId: sourceResourceId, encodeKind: 'rgba8', pixels: sourcePixels });
        }
      }

      if (maskPixels) {
        logicalPixelBytes += maskPixels.width * maskPixels.height * 4;
        tasks.push({ kind: 'encode', resourceId: projectSnapshotLayerMaskResourceId(layer.id), encodeKind: 'mask-rgba8', pixels: maskPixels });
      }
    }
  }

  // The 16-bit copies are stored for every pixel layer or for none, and only beside what a version always needs: they
  // are never the reason a photo cannot be saved.
  const isDeep = document.bitDepth === 16 && input.fidelity !== 'flattened'
    && captured.every(({ layer, deepPixels }) => layer.type !== 'raster' || deepPixels);
  const deepBytes = isDeep ? deepCopiesBytes(document.layers, logicalPixelBytes + metadataBytes(document, input.savedSelections)) : null;
  if (deepBytes === null) return { tasks, logicalPixelBytes };
  for (const { layer, deepPixels } of captured) {
    if (deepPixels) tasks.push({ kind: 'encode', resourceId: projectSnapshotLayerDeepResourceId(layer.id), encodeKind: 'rgba8', pixels: deepPixels });
  }
  return { tasks, logicalPixelBytes: logicalPixelBytes + deepBytes, storedDepth: 16 };
}

function createProjectSnapshotAccumulator(
  input: ProjectDocumentSnapshotInput,
  storedHashes: ReadonlySet<string>,
  logicalPixelBytes: number,
  storedDepth?: 16,
) {
  const savedAt = Date.now();
  const knownHashes = new Set(storedHashes);
  const casWrites = new Map<string, StoredRecoveryResourceRecord>();
  const resourceRefs: Record<string, ProjectDocumentSnapshotResourceRef> = {};
  const orderedResourceIds: string[] = [];
  let compositeRef = null as ProjectDocumentSnapshotResourceRef | null;

  const commitEncoded = (resourceId: string, encoded: EncodedRecoveryPixelResource): void => {
    if (!encoded.alreadyStored && !casWrites.has(encoded.contentHash) && encoded.compressed) {
      knownHashes.add(encoded.contentHash);
      casWrites.set(encoded.contentHash, {
        contentHash: encoded.contentHash,
        format: encoded.format,
        width: encoded.width,
        height: encoded.height,
        rawByteLength: encoded.rawByteLength,
        byteLength: encoded.byteLength,
        compression: encoded.compression,
        compressedChecksum: encoded.compressedChecksum,
        data: encoded.compressed,
        savedAt,
      });
    }
    const ref: ProjectDocumentSnapshotResourceRef = {
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
    };
    if (resourceId === PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID) {
      compositeRef = ref;
    }
    resourceRefs[resourceId] = ref;
    orderedResourceIds.push(resourceId);
  };

  const commitAliasComposite = (resourceId: string): void => {
    if (!compositeRef) {
      throw new Error('Composite resource must be encoded before aliased layers.');
    }
    resourceRefs[resourceId] = compositeRef;
    orderedResourceIds.push(resourceId);
  };

  const finalize = (): PreparedProjectDocumentSnapshot => {
    const { document } = input;
    const resourceIds = new Set(orderedResourceIds);
    const completeEditable = hasCompleteEditableResources(document, resourceIds);
    if (input.fidelity === 'editable' && !completeEditable) {
      throw new Error('Editable project snapshot capture is incomplete; every raster source and declared mask is required.');
    }
    const fidelity: SnapshotFidelity = input.fidelity ?? (completeEditable ? 'editable' : 'flattened');

    const savedSelections = input.savedSelections !== undefined
      ? normalizeSnapshotSavedSelections(input.savedSelections)
      : undefined;
    const metaBytes = metadataBytes(document, savedSelections);
    const logicalEstimatedBytes = logicalPixelBytes + metaBytes;
    const recordError = projectSnapshotBudgetError(logicalEstimatedBytes, 0);

    if (recordError) {
      throw new Error(recordError);
    }

    return {
      document: { ...document, ...storedAdjustmentAreas(document) },
      ...(savedSelections !== undefined ? { savedSelections } : {}),
      ...(fidelity === 'editable' && storedDepth === 16 ? { storedDepth: 16 as const } : {}),
      fidelity,
      casWrites: [...casWrites.values()],
      resourceRefs,
      orderedResourceIds,
    };
  };

  return { knownHashes, commitEncoded, commitAliasComposite, finalize };
}

/** Builds the same detached CAS payload on either thread. It grants no authority to write a snapshot. */
export function prepareProjectDocumentSnapshot(input: ProjectDocumentSnapshotInput,
  storedHashes: ReadonlySet<string>): PreparedProjectDocumentSnapshot {
  const { tasks, logicalPixelBytes, storedDepth } = collectProjectDocumentSnapshotTasks(input);
  const acc = createProjectSnapshotAccumulator(input, storedHashes, logicalPixelBytes, storedDepth);
  for (const task of tasks) {
    if (task.kind === 'alias-composite') {
      acc.commitAliasComposite(task.resourceId);
      continue;
    }
    const encoded = encodeRecoveryPixelResource({
      kind: task.encodeKind,
      width: task.pixels.width,
      height: task.pixels.height,
      pixels: task.pixels.data,
      knownHashes: acc.knownHashes,
    });
    acc.commitEncoded(task.resourceId, encoded);
  }
  return acc.finalize();
}

/** {@link prepareProjectDocumentSnapshot} pipelined across the worker pool while committing in deterministic order. */
async function prepareProjectDocumentSnapshotOffThread(input: ProjectDocumentSnapshotInput,
  storedHashes: ReadonlySet<string>): Promise<PreparedProjectDocumentSnapshot> {
  const { tasks, logicalPixelBytes, storedDepth } = collectProjectDocumentSnapshotTasks(input);
  const acc = createProjectSnapshotAccumulator(input, storedHashes, logicalPixelBytes, storedDepth);
  const maxInFlight = getRecoveryResourcePoolSize();
  type PendingTask =
    | { readonly kind: 'alias-composite'; readonly resourceId: string }
    | { readonly kind: 'encode'; readonly resourceId: string; readonly promise: Promise<EncodedRecoveryPixelResource> };
  const pending: PendingTask[] = [];
  let inFlightEncodes = 0;

  const silencePending = (): void => {
    for (const item of pending) {
      if (item.kind === 'encode') {
        void item.promise.catch(() => undefined);
      }
    }
    pending.length = 0;
    inFlightEncodes = 0;
  };

  const commitNext = async (): Promise<PendingTask['kind'] | null> => {
    const item = pending.shift();
    if (!item) return null;
    if (item.kind === 'alias-composite') {
      acc.commitAliasComposite(item.resourceId);
      return 'alias-composite';
    }
    inFlightEncodes -= 1;
    const encoded = await item.promise;
    acc.commitEncoded(item.resourceId, encoded);
    return 'encode';
  };

  try {
    for (const task of tasks) {
      if (task.kind === 'alias-composite') {
        pending.push(task);
        continue;
      }
      while (inFlightEncodes >= maxInFlight) {
        const committed = await commitNext();
        if (committed === null) break;
      }
      const promise = encodeSnapshotResourceOffThread({
        kind: task.encodeKind,
        width: task.pixels.width,
        height: task.pixels.height,
        pixels: task.pixels.data,
        knownHashes: new Set(acc.knownHashes),
      });
      // Rejections surface in order at commit; mark handled now so an early failure is not unhandled.
      promise.catch(() => undefined);
      inFlightEncodes += 1;
      pending.push({ kind: 'encode', resourceId: task.resourceId, promise });
    }
    while (pending.length > 0) {
      await commitNext();
    }
  } catch (error) {
    silencePending();
    throw error;
  }

  return acc.finalize();
}

/** Only the Keep publisher can provision and attach these prepared resources. */
export function savePreparedProjectDocumentSnapshot(snapshot: PreparedProjectDocumentSnapshot):
  Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  return persistPreparedProjectDocumentSnapshot(snapshot, createId('library-doc'), true, true);
}

/** Saves two linked-photo snapshots in dependency order under one reservation scan. */
export async function savePreparedLinkedProjectDocumentSnapshots(original: PreparedProjectDocumentSnapshot,
  result: PreparedProjectDocumentSnapshot, canContinue: () => boolean): Promise<{
    original: AuthoritativeSavedProjectDocumentSnapshot;
    result: AuthoritativeSavedProjectDocumentSnapshot;
  } | null> {
  const originalId = createId('library-doc');
  const resultId = createId('library-doc');
  let resultFence: number | undefined;
  let savedOriginal: AuthoritativeSavedProjectDocumentSnapshot | undefined;
  let savedResult: AuthoritativeSavedProjectDocumentSnapshot | undefined;
  try {
    if (!canContinue()) return null;
    // The result can reuse CAS resources written by its original.
    savedOriginal = await persistPreparedProjectDocumentSnapshot(original, originalId, true, true, async (id, now) => {
      const [archiveFence, editedFence] = await reserveFreshTileProvisioningBatch([id, resultId], now);
      resultFence = editedFence!;
      return archiveFence!;
    });
    if (!canContinue()) return null;
    savedResult = await persistPreparedProjectDocumentSnapshot(result, resultId, true, true, async () => resultFence!);
    return { original: savedOriginal, result: savedResult };
  } finally {
    if (!savedResult) {
      // The snapshot store and Library are separate transactions. Release only this pair's unclaimed reservations.
      if (savedOriginal) await discardFreshProjectDocumentSnapshotV1(savedOriginal).catch(() => undefined);
      if (resultFence !== undefined) await cancelFreshTileProvisioningV1(resultId, resultFence).catch(() => undefined);
    }
  }
}

async function persistPreparedProjectDocumentSnapshot(snapshot: PreparedProjectDocumentSnapshot,
  tileDocumentId: string, createOnly: boolean, reuseConcurrentWrites = false,
  reserveFresh = reserveFreshTileProvisioningV1): Promise<AuthoritativeSavedProjectDocumentSnapshot> {
  const { document, fidelity, orderedResourceIds, savedSelections, storedDepth } = snapshot;
  const resourceRefs = { ...snapshot.resourceRefs };
  const savedAt = Date.now();
  const metaBytes = metadataBytes(document, savedSelections);
  const uniqueHashes = [...new Set(Object.values(resourceRefs).map(ref => ref.contentHash))];
  // Another Keep may already have saved a raster prepared concurrently by this worker.
  const casWrites = new Map(snapshot.casWrites.map(entry => [entry.contentHash, entry]));
  const reused = reuseConcurrentWrites ? uniqueHashes : uniqueHashes.filter(hash => !casWrites.has(hash));
  const byteLengthByHash = await snapshotStore.casResourceByteLengths(reused);
  for (const [hash, entry] of casWrites) {
    if (byteLengthByHash.has(hash)) casWrites.delete(hash);
    else byteLengthByHash.set(hash, entry.byteLength);
  }
  for (const [resourceId, ref] of Object.entries(resourceRefs)) {
    const byteLength = byteLengthByHash.get(ref.contentHash);
    if (byteLength !== undefined) resourceRefs[resourceId] = { ...ref, byteLength };
  }
  const compressedPixelBytes = uniqueHashes.reduce((sum, hash) => sum + (byteLengthByHash.get(hash) ?? 0), 0);
  const estimatedBytes = compressedPixelBytes + metaBytes;
  const incrementalWriteBytes = [...casWrites.values()].reduce((sum, entry) => sum + entry.byteLength, 0) + metaBytes;
  const releasePin = snapshotStore.pinInFlightResources(uniqueHashes);

  let reservation: number | null = null;
  try {
    // Cross-database write-ahead reservation: if the browser crashes after the
    // tile write but before a project ref is attached, repair can reclaim the
    // leaked tile after the provisioning grace. Attaching the ref clears this row
    // atomically with metadata via the integrity-aware libraryDb operations.
    reservation = createOnly ? await reserveFresh(tileDocumentId, savedAt) : null;
    if (!createOnly) await reserveTileProvisioning(tileDocumentId, savedAt);

    return await enqueueSnapshotMutation(async () => {
      let originEstimate = await estimateBrowserStorage();

      const hasOriginQuota = Boolean(originEstimate && originEstimate.quotaBytes > 0);
      if (hasOriginQuota && originEstimate) {
        const available = (estimate: NonNullable<typeof originEstimate>) => Math.max(0,
          Math.max(0, estimate.quotaBytes - originHeadroomBytes(estimate.quotaBytes)) - estimate.usageBytes);
        let availableBytes = available(originEstimate);
        // Kept grid previews are a cache: their space goes back to photos before a save is refused.
        if (incrementalWriteBytes > availableBytes && await clearGridDerivatives() > 0) {
          originEstimate = await estimateBrowserStorage() ?? originEstimate;
          availableBytes = available(originEstimate);
        }
        if (incrementalWriteBytes > availableBytes) {
          const reclaimable = await inspectReclaimableLibraryBytes();
          throw new ProjectSnapshotCapacityError(formatSnapshotSpaceExhaustedMessage(
            incrementalWriteBytes,
            availableBytes,
            reclaimable.totalBytes,
            reclaimable.versionBytes,
          ));
        }
      } else {
        const aggregate = await aggregateSnapshotBytes(tileDocumentId);
        const budgetError = projectSnapshotBudgetError(estimatedBytes, aggregate);
        if (budgetError) {
          const availableBytes = Math.max(0, MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES - aggregate);
          const reclaimable = await inspectReclaimableLibraryBytes();
          throw new ProjectSnapshotCapacityError(formatSnapshotSpaceExhaustedMessage(
            estimatedBytes,
            availableBytes,
            reclaimable.totalBytes,
            reclaimable.versionBytes,
          ));
        }
      }

      const record: TileDocumentRecord<ProjectDocumentSnapshotPayload> = {
        documentId: tileDocumentId,
        estimatedBytes,
        payload: {
          version: 1,
          document,
          ...(savedSelections !== undefined ? { savedSelections } : {}),
          ...(storedDepth === 16 ? { storedDepth } : {}),
          fidelity,
          resourceRefs,
        },
        resourceIds: [...orderedResourceIds],
        resourceHashes: uniqueHashes,
        savedAt,
        sessionKey: tileDocumentId,
        version: 1,
      };

      const save = () => snapshotStore.saveCasDocument(
        record,
        [...casWrites.values()],
        uniqueHashes,
        createOnly
          ? {
              mode: 'create-only',
              ...(hasOriginQuota ? {} : { maxAggregateBytes: MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES }),
            }
          : undefined,
      );
      try {
        try {
          await save();
        } catch (error) {
          // The browser refused for space: free the kept grid previews and try once more.
          if (!isQuotaExceededError(error) || await clearGridDerivatives() === 0) throw error;
          await save();
        }
      } catch (error) {
        // Another tab can fill the budget between the check above and this commit.
        if (error instanceof Error && error.name === TILE_AGGREGATE_BUDGET_ERROR) {
          const reclaimable = await inspectReclaimableLibraryBytes();
          throw new ProjectSnapshotCapacityError(formatSnapshotSpaceExhaustedMessage(
            estimatedBytes,
            Math.max(0, MAX_PROJECT_SNAPSHOT_AGGREGATE_BYTES - await aggregateSnapshotBytes(tileDocumentId)),
            reclaimable.totalBytes,
            reclaimable.versionBytes,
          ));
        }
        throw error;
      }
      const receipt = { tileDocumentId, estimatedBytes, fidelity, ...(storedDepth === 16 ? { storedDepth: 16 as const } : {}) };
      if (reservation !== null) { Object.freeze(receipt); freshSnapshotReceipts.set(receipt, reservation); }
      return receipt;
    });
  } catch (error) {
    const quota = isQuotaExceededError(error) ? new StorageFullError(STORAGE_FULL_OPERATION.savePhoto, incrementalWriteBytes) : null;
    if (reservation !== null) {
      try { await cancelFreshTileProvisioningV1(tileDocumentId, reservation); }
      catch (cleanupCause) {
        throw Object.assign(quota ?? new Error('Snapshot creation failed and its provisioning cleanup needs a retry.'), { creationCause: error, cleanupCause });
      }
    }
    throw quota ?? error;
  } finally {
    releasePin();
  }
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
 * Handle and placeholder heads contribute nothing (their bytes are not stored
 * on this device), while any retained local snapshot versions still count.
 * Returns `null` when the tile database is unavailable — the
 * IMP7 analytics strip renders "Total size on this device" as unknown rather
 * than zero in that case. Feature-detects IndexedDB and never throws.
 */
// ── 4. Reading Snapshots, Composites and Regions ───────────────────────────────────────────────────────────────────

export async function snapshotBytesForRefs(refs: readonly LibraryDocumentRef[]): Promise<number | null> {
  if (!idbAvailable()) {
    return null;
  }

  const snapshotIds = collectDocumentTileIds(refs);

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

function isValidSnapshotResourceRef(value: unknown): value is ProjectDocumentSnapshotResourceRef {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ProjectDocumentSnapshotResourceRef>;
  return typeof candidate.contentHash === 'string'
    && candidate.contentHash.length > 0
    && (candidate.format === 'rgba8' || candidate.format === 'mask8')
    && typeof candidate.width === 'number'
    && Number.isSafeInteger(candidate.width)
    && candidate.width > 0
    && typeof candidate.height === 'number'
    && Number.isSafeInteger(candidate.height)
    && candidate.height > 0;
}

export type { ProjectSnapshotResourceCache };

async function loadResourceBuffer(
  tileDocumentId: string,
  resourceId: string,
  knownRecord?: TileDocumentRecord<ProjectDocumentSnapshotPayload> | null,
  maxPixels = Infinity,
  cache?: ProjectSnapshotResourceCache,
): Promise<PixelBuffer | null> {
  const record = knownRecord === undefined
    ? await snapshotStore.loadDocument<ProjectDocumentSnapshotPayload>(tileDocumentId)
    : knownRecord;
  const resourceRefs = record?.payload?.resourceRefs;
  if (resourceRefs !== undefined) {
    const ref = resourceRefs[resourceId];
    if (!isValidSnapshotResourceRef(ref) || ref.width * ref.height > maxPixels) {
      return null;
    }
    // Resolve the live manifest even on a cache hit; a tile ID by itself can refer to a refreshed snapshot.
    const cached = cache?.take(ref.contentHash);
    if (cached?.width === ref.width && cached.height === ref.height) return cached;
    const loaded = await snapshotStore.loadCasResource(ref.contentHash);
    if (!loaded || loaded.format !== ref.format || loaded.width !== ref.width || loaded.height !== ref.height) {
      return null;
    }
    const decoded = await decodeSnapshotResourceOffThread(loaded);
    if (!decoded) {
      return null;
    }
    const rgba = decoded.format === 'mask8' ? expandMask8ToRgba8(decoded.data) : decoded.data;
    const pixels = { width: decoded.width, height: decoded.height, data: rgba };
    cache?.remember(ref.contentHash, pixels);
    return pixels;
  }

  const loaded = await snapshotStore.loadLayer(tileDocumentId, resourceId);

  if (!loaded || loaded.manifest.width * loaded.manifest.height > maxPixels) {
    return null;
  }

  return assembleSnapshotPixelBuffer(loaded.tiles, loaded.manifest.width, loaded.manifest.height, loaded.manifest.tileSize);
}

/**
 * Loads exactly one named snapshot resource. This avoids allocating unrelated
 * layer buffers and is the primitive future Canvas reopen code should use after
 * {@link loadProjectDocumentSnapshotHeader}.
 */
export async function loadProjectDocumentSnapshotResource(
  tileDocumentId: string,
  resourceId: string,
  maxPixels?: number,
  cache?: ProjectSnapshotResourceCache,
): Promise<PixelBuffer | null> {
  if (!idbAvailable()) return null;
  await snapshotMutationQueue;
  return loadResourceBuffer(tileDocumentId, resourceId, undefined, maxPixels, cache);
}

/**
 * Reads and classifies snapshot metadata without allocating pixel buffers.
 * Legacy payloads are editable only when their resource-id inventory is
 * complete; otherwise they normalize to one flattened raster. Explicit modern
 * editable payloads fail closed instead of silently discarding structure.
 */
export async function loadProjectDocumentSnapshotHeader(
  tileDocumentId: string,
  mode: ProjectSnapshotReadMode = 'include-pending',
): Promise<ProjectDocumentSnapshotHeader | null> {
  if (!idbAvailable()) return null;
  if (mode === 'include-pending') await snapshotMutationQueue;
  return decodeProjectDocumentSnapshotHeader(tileDocumentId,
    await snapshotStore.loadDocument<ProjectDocumentSnapshotPayload>(tileDocumentId));
}

/**
 * Many {@link loadProjectDocumentSnapshotHeader} reads in one readonly transaction, for capacity estimates over a
 * whole review. Each id gets the single read's header or `null`; a header the single read would refuse by throwing
 * is `null` for that id only, so one corrupt snapshot never hides the others.
 */
export async function loadProjectDocumentSnapshotHeaders(
  tileDocumentIds: readonly string[],
  mode: ProjectSnapshotReadMode = 'include-pending',
): Promise<Map<string, ProjectDocumentSnapshotHeader | null>> {
  const ids = [...new Set(tileDocumentIds)];
  const headers = new Map<string, ProjectDocumentSnapshotHeader | null>(ids.map(id => [id, null]));
  if (ids.length === 0 || !idbAvailable()) return headers;
  if (mode === 'include-pending') await snapshotMutationQueue;
  const records = await snapshotStore.loadDocumentsById<ProjectDocumentSnapshotPayload>(ids);
  for (const id of ids) {
    headers.set(id, await decodeProjectDocumentSnapshotHeader(id, records.get(id) ?? null).catch(() => null));
  }
  return headers;
}

async function decodeProjectDocumentSnapshotHeader(
  tileDocumentId: string,
  record: TileDocumentRecord<ProjectDocumentSnapshotPayload> | null,
): Promise<ProjectDocumentSnapshotHeader | null> {
  const payload = record?.payload;
  if (!record || !payload || payload.version !== 1 || !payload.document || !Array.isArray(record.resourceIds)) {
    return null;
  }

  if (payload.fidelity !== undefined && !isSnapshotFidelity(payload.fidelity)) {
    throw new Error(`Project snapshot "${tileDocumentId}" has an invalid fidelity marker.`);
  }

  if (payload.resourceRefs !== undefined) {
    if (!payload.resourceRefs || typeof payload.resourceRefs !== 'object' || Array.isArray(payload.resourceRefs)) {
      throw new Error(`Project snapshot "${tileDocumentId}" has an invalid resource table.`);
    }
    for (const id of record.resourceIds) {
      if (!isValidSnapshotResourceRef(payload.resourceRefs[id])) {
        throw new Error(`Project snapshot "${tileDocumentId}" is corrupt: resource reference "${id}" is invalid.`);
      }
    }
  }

  const resourceIds = new Set(record.resourceIds);
  const hasComposite = resourceIds.has(PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  if (!hasComposite) {
    if (payload.fidelity !== undefined) {
      throw new Error(`Project snapshot "${tileDocumentId}" is corrupt: its composite resource is missing.`);
    }
    return null;
  }

  const completeEditable = hasCompleteEditableResources(payload.document as Document, resourceIds);
  if (payload.fidelity === 'editable' && !completeEditable) {
    throw new Error(`Editable project snapshot "${tileDocumentId}" is corrupt: required layer resources are missing.`);
  }

  const fidelity: SnapshotFidelity = payload.fidelity ?? (completeEditable ? 'editable' : 'flattened');
  const holdsDepth = payload.storedDepth === 16 && fidelity === 'editable' && payload.document.layers.every((layer) => (
    layer.type !== 'raster' || resourceIds.has(projectSnapshotLayerDeepResourceId(layer.id))));
  const storedDocument = migrateStoredProjectSnapshotDocument(payload.document, holdsDepth);
  const rawDocument = fidelity === 'flattened'
    ? normalizedFlattenedDocument(storedDocument)
    : { ...storedDocument, lutAssets: cloneLutAssets(storedDocument.lutAssets) };
  assertEmbeddedSourceBindings(rawDocument.layers, rawDocument.originalEmbeddedSources);
  const document = await normalizeStoredLutDocument({
    ...rawDocument,
    // Library snapshots are structured-cloned with no manifest and no version,
    // so this is the only gate a stored text run passes through on reopen.
    layers: normalizeLayerTextStyles(rawDocument.layers),
    layoutFrames: normalizeLayoutFrames(rawDocument.layoutFrames, {
      w: rawDocument.width,
      h: rawDocument.height,
    }),
  });
  // Refuse a version larger than this device's record limit (e.g. a 2 GB Mac version opened in a browser) before reading rasters.
  if (estimateProjectSnapshotBytes(document, fidelity) > projectSnapshotRecordLimitBytes(readHostDeviceMemoryBytes())) {
    throw new ProjectSnapshotCapacityError(getPlatformHost().memory === null
      ? 'This saved version is too large to open in a browser. The saved copy is unchanged.'
      : 'This saved version is too large for this device’s memory. The saved copy is unchanged.');
  }
  const savedSelections = payload.savedSelections !== undefined
    ? normalizeSnapshotSavedSelections(payload.savedSelections)
    : undefined;
  const layerSourceResourceIds = new Map<string, string>();
  const layerDeepResourceIds = new Map<string, string>();
  const layerMaskResourceIds = new Map<string, string>();

  if (fidelity === 'flattened') {
    const flatLayer = document.layers[0];
    if (flatLayer) layerSourceResourceIds.set(flatLayer.id, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  } else {
    for (const layer of document.layers) {
      if (layer.type === 'raster') {
        layerSourceResourceIds.set(layer.id, projectSnapshotLayerSourceResourceId(layer.id));
        if (holdsDepth) layerDeepResourceIds.set(layer.id, projectSnapshotLayerDeepResourceId(layer.id));
      }
      if (layer.hasMask) {
        layerMaskResourceIds.set(layer.id, projectSnapshotLayerMaskResourceId(layer.id));
      }
    }
  }

  return {
    fidelity,
    document,
    ...(savedSelections !== undefined ? { savedSelections } : {}),
    resourceIds: [...record.resourceIds],
    compositeResource: payload.resourceRefs?.[PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID],
    resourceRefs: payload.resourceRefs,
    layerSourceResourceIds,
    ...(layerDeepResourceIds.size > 0 ? { layerDeepResourceIds } : {}),
    layerMaskResourceIds,
  };
}

/**
 * Rehydrates a stored snapshot: the document metadata plus the composite and
 * every persisted layer/mask pixel buffer. Returns `null` when the snapshot is
 * missing or its composite raster cannot be reconstructed.
 *
 * The 16-bit copies are large, so they are read only when they take at most
 * `maxDeepBytes` together. Without them, or when one is damaged, the photo comes
 * back as the 8-bit document its other pixels are.
 */
export async function loadProjectDocumentSnapshot(
  tileDocumentId: string,
  maxDeepBytes = 0,
): Promise<AuthoritativeLoadedProjectDocumentSnapshot | null> {
  if (!idbAvailable()) return null;
  await snapshotMutationQueue;
  const record = await snapshotStore.loadDocument<ProjectDocumentSnapshotPayload>(tileDocumentId);
  const header = await decodeProjectDocumentSnapshotHeader(tileDocumentId, record);
  if (!header) return null;
  const readsDeep = header.document.bitDepth === 16 && (deepCopiesBytes(header.document.layers, 0) ?? Infinity) <= maxDeepBytes;

  const uniqueResourceIds: string[] = [];
  const seenResourceIds = new Set<string>();
  const enqueueResourceId = (resourceId: string): void => {
    if (seenResourceIds.has(resourceId)) return;
    seenResourceIds.add(resourceId);
    uniqueResourceIds.push(resourceId);
  };

  enqueueResourceId(PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  for (const layer of header.document.layers) {
    const sourceResourceId = header.layerSourceResourceIds.get(layer.id);
    if (sourceResourceId) enqueueResourceId(sourceResourceId);
    const deepResourceId = header.layerDeepResourceIds?.get(layer.id);
    if (readsDeep && deepResourceId) enqueueResourceId(deepResourceId);
    const maskResourceId = header.layerMaskResourceIds.get(layer.id);
    if (maskResourceId) enqueueResourceId(maskResourceId);
  }

  const loadedById = new Map<string, PixelBuffer | null>();
  const errorById = new Map<string, unknown>();
  const concurrency = Math.min(getRecoveryResourcePoolSize(), uniqueResourceIds.length);
  let nextIndex = 0;

  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (nextIndex < uniqueResourceIds.length) {
        const resourceId = uniqueResourceIds[nextIndex]!;
        nextIndex += 1;
        try {
          loadedById.set(resourceId, await loadResourceBuffer(tileDocumentId, resourceId, record));
        } catch (error) {
          errorById.set(resourceId, error);
        }
      }
    }),
  );

  const requireLoadedResource = (resourceId: string): PixelBuffer => {
    if (errorById.has(resourceId)) {
      throw errorById.get(resourceId);
    }
    const pixels = loadedById.get(resourceId);
    if (!pixels) {
      throw new Error(`Project snapshot "${tileDocumentId}" is corrupt: resource "${resourceId}" cannot be read.`);
    }
    return pixels;
  };

  const composite = requireLoadedResource(PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  assertPixelBuffer(composite, header.document.width, header.document.height, 'composite');

  const layerPixels = new Map<string, PixelBuffer>();
  const layerDeepPixels = new Map<string, PixelBuffer>();
  const maskPixels = new Map<string, PixelBuffer>();

  for (const layer of header.document.layers) {
    const sourceResourceId = header.layerSourceResourceIds.get(layer.id);
    if (sourceResourceId) {
      const source = requireLoadedResource(sourceResourceId);
      const sourceSize = layerSourceSize(layer);
      assertPixelBuffer(source, sourceSize.w, sourceSize.h, `layer "${layer.name}" source`);
      layerPixels.set(layer.id, source);
    }
    const deep = loadedById.get(header.layerDeepResourceIds?.get(layer.id) ?? '');
    if (deep) layerDeepPixels.set(layer.id, deep);
    const maskResourceId = header.layerMaskResourceIds.get(layer.id);
    if (maskResourceId) {
      const mask = requireLoadedResource(maskResourceId);
      const sourceSize = layerSourceSize(layer);
      assertPixelBuffer(mask, sourceSize.w, sourceSize.h, `layer "${layer.name}" mask`);
      maskPixels.set(layer.id, mask);
    }
  }

  const holdsDeep = readsDeep && layerDeepPixels.size === (header.layerDeepResourceIds?.size ?? 0);
  return {
    fidelity: header.fidelity,
    document: holdsDeep ? header.document : eightBitDocument(header.document),
    ...(header.savedSelections !== undefined ? { savedSelections: header.savedSelections } : {}),
    composite,
    layerPixels,
    ...(holdsDeep && layerDeepPixels.size > 0 ? { layerDeepPixels } : {}),
    maskPixels,
  };
}

/**
 * Loads just the flattened composite raster of a stored snapshot (the reserved
 * {@link PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID} resource), skipping every per-layer rehydration.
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
    return await loadResourceBuffer(tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID);
  } catch {
    return null;
  }
}

export type { FittedCompositeResult };

export { downsamplePixelBuffer };

/**
 * Streams a snapshot's saved composite into a display-resolution buffer (`<= maxEdge`
 * on the long side) without allocating a full-resolution RGBA8 buffer for large
 * 24–50+ MP photographs.
 */
export async function loadProjectDocumentFittedComposite(
  tileDocumentId: string,
  maxEdge: number,
  cache?: ProjectSnapshotResourceCache,
): Promise<FittedCompositeResult | null> {
  if (!idbAvailable()) {
    return null;
  }

  try {
    await snapshotMutationQueue;
    return await loadSnapshotFittedComposite(tileDocumentId, maxEdge, {
      store: snapshotStore,
      cache,
      decodeResource: decodeSnapshotResourceOffThread,
    });
  } catch {
    return null;
  }
}

export interface CompositeRegionRequest {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CompositeRegionResult {
  readonly pixels: PixelBuffer;
  readonly x: number;
  readonly y: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
}

const MAX_COMPOSITE_REGION_EDGE = 1600;

/**
 * Reads a bounded native-resolution RGBA8 crop (`<= 1600×1600`) from a stored
 * snapshot composite so 100% version comparison can inspect full-resolution
 * detail without keeping full 24–50+ MP RGBA8 buffers resident in both panes.
 */
export async function loadProjectDocumentCompositeRegion(
  tileDocumentId: string,
  region: CompositeRegionRequest,
): Promise<CompositeRegionResult | null> {
  if (!idbAvailable()) {
    return null;
  }

  try {
    await snapshotMutationQueue;
    // A non-finite request field becomes the smallest safe value, never NaN geometry.
    const finite = (value: number): number => (Number.isFinite(value) ? Math.round(value) : 0);
    const clampCrop = (sourceWidth: number, sourceHeight: number) => {
      const w = Math.max(1, Math.min(sourceWidth, MAX_COMPOSITE_REGION_EDGE, finite(region.width)));
      const h = Math.max(1, Math.min(sourceHeight, MAX_COMPOSITE_REGION_EDGE, finite(region.height)));
      const x = Math.max(0, Math.min(sourceWidth - w, finite(region.x)));
      const y = Math.max(0, Math.min(sourceHeight - h, finite(region.y)));
      return { x, y, width: w, height: h };
    };

    const record = await snapshotStore.loadDocument<ProjectDocumentSnapshotPayload>(tileDocumentId);
    if (record?.payload?.resourceRefs !== undefined) {
      const composite = await loadResourceBuffer(tileDocumentId, PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, record);
      if (!composite) return null;
      const crop = clampCrop(composite.width, composite.height);
      const out = new Uint8Array(crop.width * crop.height * 4);
      for (let row = 0; row < crop.height; row += 1) {
        const srcStart = ((crop.y + row) * composite.width + crop.x) * 4;
        const dstStart = row * crop.width * 4;
        out.set(composite.data.subarray(srcStart, srcStart + crop.width * 4), dstStart);
      }
      return {
        pixels: { width: crop.width, height: crop.height, data: out },
        x: crop.x,
        y: crop.y,
        sourceWidth: composite.width,
        sourceHeight: composite.height,
      };
    }

    let crop = { x: 0, y: 0, width: 1, height: 1 };
    let out: Uint8Array | null = null;
    const meta = await snapshotStore.scanLayerTiles(
      tileDocumentId,
      PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
      ({ width, height, tileSize }) => {
        const safeTileSize = Math.max(1, Math.floor(tileSize));
        crop = clampCrop(width, height);
        out = new Uint8Array(crop.width * crop.height * 4);
        return (tile) => {
          const tileX = tile.column * safeTileSize;
          const tileY = tile.row * safeTileSize;
          const overlapX0 = Math.max(crop.x, tileX);
          const overlapY0 = Math.max(crop.y, tileY);
          const overlapX1 = Math.min(crop.x + crop.width, tileX + tile.width, width);
          const overlapY1 = Math.min(crop.y + crop.height, tileY + tile.height, height);
          if (overlapX1 <= overlapX0 || overlapY1 <= overlapY0) return;
          const copyPixels = overlapX1 - overlapX0;
          for (let sy = overlapY0; sy < overlapY1; sy += 1) {
            const srcStart = ((sy - tileY) * tile.width + (overlapX0 - tileX)) * 4;
            const dstStart = ((sy - crop.y) * crop.width + (overlapX0 - crop.x)) * 4;
            out!.set(tile.data.subarray(srcStart, srcStart + copyPixels * 4), dstStart);
          }
        };
      },
    );

    if (!meta || !out) return null;
    return {
      pixels: { width: crop.width, height: crop.height, data: out },
      x: crop.x,
      y: crop.y,
      sourceWidth: meta.width,
      sourceHeight: meta.height,
    };
  } catch {
    return null;
  }
}

// ── 5. Deletion, Integrity and Export ──────────────────────────────────────────────────────────────────────────────

/** Strict physical delete used only after a fenced metadata-store claim. */
export async function deleteProjectDocumentSnapshotStrict(tileDocumentId: string): Promise<void> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot delete a project document snapshot.');
  }
  await enqueueSnapshotMutation(() => deleteSnapshotAndGridDerivative(tileDocumentId));
}

/** A deleted snapshot's kept grid preview goes with it. */
async function deleteSnapshotAndGridDerivative(tileDocumentId: string): Promise<void> {
  await snapshotStore.deleteDocument(tileDocumentId);
  await deleteGridDerivative(tileDocumentId);
}

/** Legacy best-effort wrapper. Integrity maintenance uses the strict variant. */
export async function deleteProjectDocumentSnapshot(tileDocumentId: string): Promise<void> {
  if (!idbAvailable()) {
    return;
  }

  try {
    await deleteProjectDocumentSnapshotStrict(tileDocumentId);
  } catch {
    /* best-effort cleanup */
  }
}

export interface ProjectDocumentTileIntegrityResult {
  report: TileIntegrityReconcileReport;
  deletedTileIds: string[];
}

/**
 * Inventories the tile DB, repairs legacy orphan state, and drains every due
 * fenced deletion. A physical delete failure is recorded with backoff and then
 * propagated so callers never mistake a failed cleanup for success.
 */
export async function reconcileProjectDocumentTileIntegrity(
  now = Date.now(),
): Promise<ProjectDocumentTileIntegrityResult> {
  if (!idbAvailable()) {
    throw new Error('IndexedDB is unavailable; cannot reconcile project document snapshots.');
  }
  await snapshotMutationQueue;
  const records = await snapshotStore.loadDocuments();
  const report = await reconcileTileIntegrity(records.map((record) => record.documentId), now);
  const leaseOwner = createId('tile-integrity-worker');
  const deletedTileIds: string[] = [];
  // Bound a pathological/corrupt inventory while still draining ordinary
  // libraries fully. Further hydration/maintenance passes resume the FIFO.
  for (let index = 0; index < 1_000; index += 1) {
    const claim = await claimTileDeletion(leaseOwner, Date.now());
    if (!claim) break;
    try {
      await deleteProjectDocumentSnapshotStrict(claim.tileDocumentId);
      await completeTileDeletion(claim.tileDocumentId, claim.fence);
      deletedTileIds.push(claim.tileDocumentId);
    } catch (error) {
      await failTileDeletion(claim.tileDocumentId, claim.fence, Date.now());
      throw error;
    }
  }
  return { report, deletedTileIds };
}

function snapshotFileName(title: string): string {
  const base = title.trim().replace(/\.[^./\\]+$/, '').replace(/[\\/:*?"<>|]+/g, '_').trim();
  return `${base.length > 0 ? base : 'document'}.png`;
}

/** What a file of a saved photo says about AI. Its layers know; the finished picture stored beside them does not. */
export async function projectDocumentAiMark(tileDocumentId: string): Promise<AiMade | undefined> {
  // A photo whose layers cannot be read is still exported from its finished picture.
  const header = await loadProjectDocumentSnapshotHeader(tileDocumentId).catch(() => null);
  return header ? exportAiMark(header.document) : undefined;
}

/** Which saved photos in a batch were painted with AI, ignoring the on/off switch so Export Photos can still show it. */
export async function projectDocumentsAiMade(tileDocumentIds: readonly string[]): Promise<Map<string, AiMade>> {
  const result = new Map<string, AiMade>();
  if (tileDocumentIds.length === 0) return result;
  const headers = await loadProjectDocumentSnapshotHeaders(tileDocumentIds).catch(() => new Map());
  for (const [id, header] of headers) {
    const mark = header ? aiMadeIn(header.document) : undefined;
    if (mark) result.set(id, mark);
  }
  return result;
}

/**
 * Flattened export/materialization only: reconstructs the rendered composite of
 * a snapshot-backed document ref and encodes it to a PNG {@link File}. It does
 * not preserve editable layers. Browser-only: PNG encoding goes through an
 * `OffscreenCanvas`/`<canvas>` (verified by build + e2e, not the node suite).
 * Returns `null` for non-snapshot refs (file-handle re-open is handled
 * elsewhere) or when the snapshot cannot be reconstructed.
 */
export async function projectDocumentToFile(ref: LibraryDocumentRef): Promise<File | null> {
  if (ref.source.kind !== 'snapshot' || !idbAvailable()) {
    return null;
  }

  const composite = await loadResourceBuffer(
    ref.source.tileDocumentId,
    PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID,
  );

  if (!composite) {
    return null;
  }

  const aiMade = await projectDocumentAiMark(ref.source.tileDocumentId);
  const blob = await encodePixelsToBlob(composite, { format: 'png', ...(aiMade ? { aiMade } : {}) });
  return new File([blob], snapshotFileName(ref.title), { type: 'image/png' });
}
