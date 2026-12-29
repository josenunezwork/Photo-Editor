import { assertEmbeddedSourceBindings, cloneEmbeddedSources, embeddedSourceBytes } from '@/model/EmbeddedSource';
/**
 * Dirty-tab crash recovery. Version 2 stores structured document metadata and
 * raw 8-bit source/mask/selection tiles in IndexedDB. It avoids repeatedly PNG
 * encoding and rewriting a complete `.gimpshop` ZIP while preserving read and
 * restore support for version-1 archive records.
 *
 * Loads after the first screen: start-up code calls it through `lazySessionRecovery.ts`.
 */

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
// 1. Recovery contracts — metadata and supported legacy migration
// 2. Storage ownership — budgets, queues and live-window locks
// 3. Checkpoint writing — archives and tiled snapshots
// 4. Inventory and consumption — coherent one-use restoration snapshots
// 5. Exact cleanup — witnessed deletion and live-owner protection
// 6. Presentation and codecs — summaries, capture, validation and legacy reads
// Search for "── N." to jump. Readers that parse this file as text: none.

import type { Document } from '@/model/Document';
import { cloneLutAssets, documentLutAssetBytes, normalizeStoredLutDocument } from '@/model/LutAsset';
import { normalizeLayoutFrames } from '@/model/LayoutFrame';
import { cloneTextContent, layerSourceSize, normalizeLayerTextStyles, type Layer } from '@/model/Layer';
import type { SelectionBounds } from '@/model/Selection';
import { EMPTY_SAVED_SELECTIONS, type SavedSelection } from '@/model/SavedSelection';
import type { SavedViewport } from '@/model/EditorValueTypes';
import { isRecord } from '@/lib/guards';

import { forgetAutosaveTab, reportAutosaveOutcome } from './autosaveStatus';
import { isQuotaExceededError } from './errorLog';
import { createIndexedDbEnvelope, idbRequestResult } from './indexedDb';
import { recoveryCopyIsHeld } from './recoveryHold';
import { createRecoveryCaptureTurn } from './recoveryCaptureTurn';
import { carriedLayer, carryCapture, dropCarriedCapture } from './recoveryCarriedCapture';
import { erasedElsewhere, watchForErase } from './recoveryErase';
import { recoverySavepoint, recoverySavepointCovers, savepointHolds, savepointStored } from './recoverySavepoints';
import { DEEP_SOURCE_RESOURCE_PREFIX, layerDeepSourceResourceId, layerMaskResourceId, layerSourceResourceId, selectionResourceId } from './recoveryLayerResourceIds';
import { recoveryCheckpointWitnessFromOffer, recoveryTileDocumentId, TILED_PAYLOAD_KIND } from './recoverySessionOffer';
import { isNewerRecoveryRecord, readOnlyKnownLayers, storedCheckpointId, unreadableRecoveryCopy, withoutUnknownLayers, type UnreadableRecoveryCopy } from './recoveryUnknownContent';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from './resourceScope';
import {
  captureRecoverySavedSelections,
  recoverySavedSelectionsBytes,
  type RecoverySavedSelectionDescriptor,
} from './recoverySavedSelections';

import { encodeRecoveryPixelResourceAsync } from './recoveryResourceClient';
import {
  decodeVerifiedRecoveryResource,
  decodeVerifiedRecoveryResourceSync,
  RECOVERY_REPAIR_NEEDED_EVENT,
  scheduleReusedResourceVerification,
  type ResourceRepairPixelInput,
} from './resourceIntegrityVerify';
import { getRecoveryResourcePoolSize } from './recoveryResourcePoolSize';
export { hasRecoverySavepoint, noteRecoverySavepoint, recoverySavepointCovers } from './recoverySavepoints';
export { isTiledRecoverySession, recoveryCheckpointNewerThanSave, recoveryCheckpointWitnessFromOffer } from './recoverySessionOffer';
import {
  expandMask8ToRgba8,
  mask8ToFloat32,
  quantizeSelectionToMask8,
  rgba8MaskToFloat32,
  validRecoveryResourceDimensions,
  type RecoveryPixelResourceFormat,
} from './recoveryResourceHash';
import {
  DEFAULT_TILE_SIZE,
  IndexedDbTileStore,
  MissingRecoveryResourceError,
  blitRgbaTiles,
  extractRgbaTiles,
  tilesForRect,
  type PixelRect,
  type RasterTile,
  type RecoveryResourceDocumentSnapshot,
  type RecoveryResourceReadSpec,
  type RecoveryResourceTileReadSpec,
  type StoredRecoveryResourceRecord,
  type TileDocumentRecord,
  type TileDocumentSnapshot,
  type TileResourceReadSpec,
} from './tileStore';
import { countNoun } from '@/lib/shell/copyFormat';
import { whenFragment, whenText } from '@/lib/shell/timeFormat';

// ── 1. Recovery contracts ─────────────────────────────────────────

export interface SessionRecoveryMeta {
  name: string;
  width: number;
  height: number;
  layerCount: number;
  savedAt: number;
}

export interface LegacyStoredSession extends SessionRecoveryMeta {
  archive: Uint8Array;
  tabId?: string;
  projectLink?: RecoveryProjectLink; // Only on one that a safety copy brought.
}

export interface RecoverySelectionMetadata {
  bounds: SelectionBounds | null;
  feather: number;
  height: number;
  width: number;
}

/**
 * Every `Document` field a stored record is allowed to be missing.
 *
 * A tiled-v2 record is a structured clone of `Document` with no manifest and no
 * version to gate on (ADR 0039, ADR 0044), and `isStoredTiledSession` admits one
 * on identity, geometry and colour handling alone. So a checkpoint written by an
 * older build is admitted verbatim and every `Document` field added after the
 * format shipped arrives `undefined`. `annotations` is what that cost: the
 * writer learned it as a one-line change and this reader never did, so a
 * checkpoint older than that change restored a document whose `annotations` was
 * `undefined`, and Save Project, Image Size, Canvas Size, Rotate, Flip, Crop,
 * the annotation popover and the tab's own next checkpoint all read it
 * unguarded and threw — the user recovered their work and then could not keep it.
 *
 * The list is deliberately wider than "fields added since the format shipped":
 * defaulting a field that is always present costs nothing, and the next additive
 * field is only safe if it is listed here too. `recoveryDocumentMigration.test.ts`
 * fails when a `Document` field is neither defaulted here nor required by
 * `isStoredTiledSession`.
 */
type RecoveryDefaultedField =
  | 'activeLayerId'
  | 'annotations'
  | 'dpi'
  | 'embeddedColorProfile'
  | 'originalEmbeddedSources'
  | 'guides'
  | 'layoutFrames'
  | 'lutAssets'
  | 'name'
  | 'revision';

export type RecoveryDocumentMetadata =
  Omit<Document, 'selection' | RecoveryDefaultedField>
  & Partial<Pick<Document, RecoveryDefaultedField>>
  & { adjustmentAreas?: readonly SavedSelection[]; selection?: RecoverySelectionMetadata | null };

/** A stored recovery document with every `Document` field present, ready to restore. */
export type MigratedRecoveryDocumentMetadata = Omit<Document, 'selection'> & {
  adjustmentAreas?: readonly SavedSelection[];
  selection: RecoverySelectionMetadata | null;
};

/** `createDocument`'s own default; a record without one predates per-document DPI. */
const RECOVERY_DEFAULT_DPI = 72;
/** Matches `recoverySummary`'s fallback, so a nameless record restores as it was listed. */
const RECOVERY_DEFAULT_NAME = 'Untitled';

/**
 * Additive recovery-field migration. A literal tiled-v2 checkpoint written
 * before layout frames is still a valid recovery record and must restore with
 * an empty guide-layout list rather than relying on an undefined UI field.
 */
export function recoveryLayoutFrames(document: Pick<Document, 'height' | 'width'> & { layoutFrames?: Document['layoutFrames'] }): Document['layoutFrames'] {
  return normalizeLayoutFrames(document.layoutFrames ?? [], { w: document.width, h: document.height });
}

/**
 * The one place a stored recovery document becomes a complete `Document`.
 * `restoreTiledSession` spreads this result straight into the editor and never
 * calls `createDocument`, so none of that constructor's defaults ever apply:
 * every field an older record can omit has to be filled in here.
 */
export function migrateRecoveryDocumentMetadata(document: RecoveryDocumentMetadata): MigratedRecoveryDocumentMetadata {
  const sources = cloneEmbeddedSources(document.originalEmbeddedSources);
  assertEmbeddedSourceBindings(document.layers, sources);
  return {
    ...document,
    activeLayerId: document.activeLayerId ?? null,
    annotations: document.annotations ?? [],
    dpi: document.dpi ?? RECOVERY_DEFAULT_DPI,
    embeddedColorProfile: document.embeddedColorProfile ?? null,
    guides: document.guides ?? [],
    layers: normalizeLayerTextStyles(document.layers),
    layoutFrames: recoveryLayoutFrames(document),
    // Present assets are already admitted by `normalizeStoredLutDocument` on the
    // load path; this only covers a record written before LUT assets existed.
    lutAssets: document.lutAssets ?? cloneLutAssets(null),
    originalEmbeddedSources: sources,
    name: document.name ?? RECOVERY_DEFAULT_NAME,
    revision: document.revision ?? 1,
    selection: document.selection ?? null,
  };
}

/** Tile edge used for content-addressed tiled recovery of large raster layers (>= 4 MP). */
export const RECOVERY_CAS_TILE_SIZE = 512;
/** Minimum raster layer pixel count (width × height) to store recovery pixels as a 512×512 CAS tile grid. */
export const RECOVERY_TILED_CAS_MIN_PIXELS = 4_000_000;
const MAX_DIRECT_REGION_TILE_READS = 16;

export interface RecoveryCasTileEntry {
  readonly column: number;
  readonly row: number;
  readonly width: number;
  readonly height: number;
  readonly contentHash: string;
  readonly byteLength?: number;
}

export interface RecoveryTileReference {
  height: number;
  resourceId: string;
  tileSize: number;
  width: number;
  contentHash?: string;
  format?: RecoveryPixelResourceFormat;
  byteLength?: number;
  /** Content-addressed tile grid for large raster layers (>= 4 MP); each tile lives in `RESOURCE_STORE`. */
  tiles?: readonly RecoveryCasTileEntry[];
}

export interface RecoveryLayerTileReferences {
  layerId: string;
  /**
   * A 16-bit document's own layer values, beside the 8-bit `source` that every reader restores from: binary16 RGBA
   * bytes, little-endian and top down, stored as an RGBA8 grid twice as wide. Absent on 8-bit documents and older checkpoints.
   */
  deepSource?: RecoveryTileReference;
  mask: RecoveryTileReference | null;
  source: RecoveryTileReference | null;
}

/**
 * A mask the checkpoint could not read when it was written, kept by reference so a later read can bring it
 * back. The stored document has the layer as it was drawn, without the mask.
 */
export interface RecoveryUnreadMask {
  readonly layerId: string;
  readonly mask: RecoveryTileReference;
  /** The document revision the mask was captured at. */
  readonly documentRevision: number | undefined;
  readonly maskEnabled: boolean;
  readonly blendMode: Layer['blendMode'];
}

export interface StoredTiledSession extends SessionRecoveryMeta {
  /** Opaque per-write identity used to fence delayed cleanup retries. */
  checkpointId?: string;
  /** When this tab's document was last saved before the edits this checkpoint holds; absent when no save is known. */
  lastDocumentSaveAt?: number;
  kind: 'tiled-v2';
  document: RecoveryDocumentMetadata;
  layerResources: RecoveryLayerTileReferences[];
  unreadMasks?: readonly RecoveryUnreadMask[];
  /** Absent on older checkpoints; present payloads must restore as a complete set. */
  savedSelections?: readonly RecoverySavedSelectionDescriptor[];
  /** The project photo this tab was opened from; absent on older checkpoints and unlinked tabs. Re-checked on restore. */
  projectLink?: RecoveryProjectLink;
  /** The work as it looked, small, as an image data URL. Absent on older checkpoints and when there was no room for it. */
  picture?: string;
  /** Set when the copy is read, never stored: a newer version wrote it, and nothing of it can be restored here. */
  needsNewerVersion?: true;
  /** Set when the copy is read, never stored: how many layers of an unknown kind were left out of `document`. */
  layersLeftOut?: number;
  selectionResource: RecoveryTileReference | null;
  tabId: string;
  tileDocumentId: string;
  viewport: SavedViewport;
}

export type StoredSession = LegacyStoredSession | StoredTiledSession;

/** Plain, structured-clonable copy of a project photo link (mirrors `ProjectDocumentLink`). */
export interface RecoveryProjectLink {
  projectId: string;
  refId: string;
  projectName?: string;
  revisionAtOpen?: number;
  tileDocumentIdAtOpen?: string;
  head?: { tileDocumentId: string | null; revisionAtAdd: number | null };
  projectCreatedAt?: number;
}

function sameRecoveryProjectLink(a: RecoveryProjectLink | undefined, b: RecoveryProjectLink | undefined): boolean {
  if (!a || !b) return a === b;
  return a.projectId === b.projectId && a.refId === b.refId && a.projectName === b.projectName
    && a.revisionAtOpen === b.revisionAtOpen && a.tileDocumentIdAtOpen === b.tileDocumentIdAtOpen
    && a.projectCreatedAt === b.projectCreatedAt
    && (!a.head || !b.head ? a.head === b.head
      : a.head.tileDocumentId === b.head.tileDocumentId && a.head.revisionAtAdd === b.head.revisionAtAdd);
}

export interface RecoveryCheckpointWitness {
  readonly tabId: string;
  readonly checkpointId: string;
  readonly tileDocumentId: string;
}

export type RecoveryCheckpointCleanupResult = 'cleared' | 'failed' | 'superseded';

export type ReviewedRecoveryDeletionResult = RecoveryCheckpointCleanupResult | 'protected';

export interface RecoveryCheckpointCleanupAttempt {
  readonly outcome: RecoveryCheckpointCleanupResult;
  readonly witness: RecoveryCheckpointWitness | null;
}

export interface RecoveryReadbackPixels {
  data: Uint8Array;
  height: number;
  width: number;
}

export interface SaveTiledRecoverySessionOptions {
  document: Document;
  /** Exact document-keyed native array, including for parked tabs. */
  savedSelections?: readonly SavedSelection[];
  /** Revalidate both document and saved-selection array identity before capture/readback. */
  isCurrent?: () => boolean;
  /**
   * Asked instead of `isCurrent` once every pixel is read: the capture then holds one moment of the photo, so it is
   * stored even when the photo was changed or left meanwhile. An older copy is worth more than none.
   */
  isStillWanted?: () => boolean;
  /** Asked before each layer but the first: false ends the capture there, and the next one goes on from what this one read. */
  mayReadNextLayer?: () => boolean;
  /** Called once, when this write needs the renderer no more: every pixel is read, or the capture ended early. */
  onPixelsRead?: () => void;
  /** The last question: there was room for every pixel and they are stored, only the small record that names them is not. False ends the write. */
  mayLand?: () => boolean;
  readLayerPixels: (layer: Layer) => RecoveryReadbackPixels | null | Promise<RecoveryReadbackPixels | null>;
  /** Optional regional RGBA8 readback for dirty 512×512 tiles of large layers (>= 4 MP). */
  readLayerPixelsRegion?: (
    layer: Layer,
    rect: PixelRect,
  ) => RecoveryReadbackPixels | null | Promise<RecoveryReadbackPixels | null>;
  /** A 16-bit document's layer, or one rectangle of it, as `RecoveryLayerTileReferences.deepSource` stores it: `width` is twice the pixels'. */
  readLayerDeepPixels?: (layer: Layer, rect?: PixelRect) => Promise<RecoveryReadbackPixels | null>;
  readMaskPixels: (layer: Layer) => RecoveryReadbackPixels | null | Promise<RecoveryReadbackPixels | null>;
  /** Optional revision tokens letting unchanged GPU resources retain their stored tile manifests without readback. */
  readLayerPixelRevision?: (layer: Layer) => string | null;
  /** Optional top-down dirty-rect union since the previously committed revision token; null forces full readback. */
  readLayerDirtyRect?: (layer: Layer, previousRevision: string) => PixelRect | null;
  readMaskPixelRevision?: (layer: Layer) => string | null;
  /** What to write when it differs from `document`, which stays the identity the checkpoint answers for. */
  storedDocument?: Document;
  /** The coverage records its adjustments refer to by id; absent when none has an area. */
  adjustmentAreas?: readonly SavedSelection[];
  /** Layers of `document` whose stored mask could not be read: their mask stays in the checkpoint by reference. */
  unreadMaskLayers?: readonly Layer[];
  /** Changes whenever a layer's mask is moved to other pixels (flip, turn, crop, resize), not when it is painted. */
  readMaskGeometry?: (layer: Layer) => string;
  /** True when readback buffers are freshly allocated per call and may be transferred zero-copy to the compression worker. */
  transferReadbackBuffers?: boolean;
  /** Stored with the checkpoint so a restore can reconnect the tab to its project photo. */
  projectLink?: RecoveryProjectLink;
  tabId: string;
  viewport: SavedViewport;
}

export type TiledRecoverySaveStatus =
  | 'failed'
  | 'limit'
  | 'quota'
  | 'saved'
  | 'superseded'
  | 'unchanged'
  | 'unavailable';

export interface TiledRecoverySaveResult {
  estimatedBytes: number;
  requiredBytes?: number;
  status: TiledRecoverySaveStatus;
  unchangedTiles: number;
  writtenTiles: number;
  writtenBytes?: number;
  reusedResources?: number;
  writtenResources?: number;
  collectedResources?: number;
  elapsedMs?: number;
}

// ── 2. Storage ownership ─────────────────────────────────────────

const MAX_LEGACY_RECOVERY_RECORD_BYTES = 256 * 1024 * 1024;
// No limit on how many checkpoints are stored. Every crash, other window and unanswered recovery notice leaves some
// behind, and only a person may delete those, so a count would end up refusing the newest work. Free storage is the limit.
const RECOVERY_COLLECTED_RETRIES = 4;
export const MAX_RECOVERY_METADATA_BYTES = 4 * 1024 * 1024;
const MAX_BINARY_METADATA_BYTES = 256 * 1024 * 1024;
const EAGER_SNAPSHOT_DECODE_MAX_RAW_BYTES = 16 * 1024 * 1024;

interface RecoveryCaptureIdentity {
  checkpointId: string;
  document: Document;
  savedSelections: WeakRef<readonly SavedSelection[]>;
  projectLink?: RecoveryProjectLink;
}

interface SavedTabResourceState extends RecoveryCaptureIdentity {
  layerMaskRevisions: ReadonlyMap<string, string>;
  layerSourceRevisions: ReadonlyMap<string, string>;
  maskGeometry: ReadonlyMap<string, string>;
  selectionData: WeakRef<Float32Array> | null;
  selectionHeight: number;
  selectionWidth: number;
  /** False when a 16-bit photo has only its 8-bit values in the copy. */
  whole: boolean;
}

const DB_NAME = 'gimpshop-recovery';
const DB_VERSION = 1;
const STORE = 'session';
const KEY = 'current';
const tileStore = new IndexedDbTileStore({ reuseConnection: true });
const lastSavedDocumentByTab = new Map<string, SavedTabResourceState>();
// Erase deletes the copies too, also when another window ran it.
globalThis.addEventListener?.('gimpshop:workspace-erase', () => { lastSavedDocumentByTab.clear(); });
const clearGenerationByTab = new Map<string, number>();
let pendingRecoveryCapture: (RecoveryCaptureIdentity & { tabId: string }) | null = null;
let recoveryMutationQueue: Promise<void> = Promise.resolve();

function tabClearGeneration(tabId: string): number {
  return clearGenerationByTab.get(tabId) ?? 0;
}

/** Startup must verify which of these matching captures actually landed on disk. */
export function recoveryCheckpointIdsForDeparture(
  tabId: string,
  matchesDocument: (captured: Document) => boolean,
  savedSelections: readonly SavedSelection[],
): string[] {
  const pending = pendingRecoveryCapture?.tabId === tabId ? pendingRecoveryCapture : null;
  const saved = lastSavedDocumentByTab.get(tabId);
  const ids = new Set<string>();
  for (const capture of [saved, pending]) {
    if (capture && capture.savedSelections.deref() === savedSelections && matchesDocument(capture.document)) {
      ids.add(capture.checkpointId);
    }
  }
  return [...ids];
}

/** Whether a copy that landed on this device holds this tab's photo as it is now, or a save does; one still being written does not count. */
export function recoveryCopyIsStored(
  tabId: string,
  document: Document,
  matchesDocument: (captured: Document) => boolean,
  savedSelections: readonly SavedSelection[],
  projectLink?: RecoveryProjectLink,
): boolean {
  const saved = lastSavedDocumentByTab.get(tabId);
  return (saved !== undefined && !erasedElsewhere() && saved.savedSelections.deref() === savedSelections && matchesDocument(saved.document)
    && sameRecoveryProjectLink(saved.projectLink, projectLink)) || recoverySavepointCovers(tabId, document, savedSelections);
}

/** Whether the tab's copy holds the photo in its full depth, once `recoveryCopyIsStored` said that it holds the photo. */
export const recoveryCopyIsWhole = (tabId: string): boolean => lastSavedDocumentByTab.get(tabId)?.whole !== false;

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

const recoveryDb = createIndexedDbEnvelope({
  databaseName: DB_NAME,
  version: DB_VERSION,
  upgrade: (db) => {
    if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
  },
  messages: {
    unavailable: 'IndexedDB is unavailable.',
    openFailed: 'Failed to open recovery database.',
    blocked: 'Recovery database upgrade blocked by another open connection.',
    timeout: 'Timed out opening recovery database.',
    transactionAborted: 'Recovery transaction aborted.',
    transactionFailed: 'Recovery transaction failed.',
  },
});

async function runStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return recoveryDb.transact(STORE, mode, (tx) =>
    idbRequestResult(work(tx.objectStore(STORE)), 'Recovery store operation failed.'));
}

const recoveryInventoryListeners = new Set<() => void>();

/**
 * Calls `listener` after each checkpoint save or deletion in this context settles, whatever its
 * outcome, so a reader can re-read the inventory. Another window's changes are not reported here.
 */
export function onRecoveryInventoryChange(listener: () => void): () => void {
  recoveryInventoryListeners.add(listener);
  return () => { recoveryInventoryListeners.delete(listener); };
}

function enqueueRecoveryMutation<T>(work: () => Promise<T>): Promise<T> {
  const pending = recoveryMutationQueue.then(work, work);
  const settled = (): void => recoveryInventoryListeners.forEach((listener) => listener());
  recoveryMutationQueue = pending.then(settled, settled);
  return pending;
}

let recoveryCheckpointSequence = 0;

function createRecoveryCheckpointId(): string {
  recoveryCheckpointSequence += 1;
  return `${Date.now().toString(36)}-${recoveryCheckpointSequence.toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * The Web Locks surface this module uses. Declared locally: `src/lib/platform`
 * must not import automation, and the full `LockManager` type is wider than
 * anything here needs.
 */
export interface RecoveryLockManager {
  request<T>(
    name: string,
    options: { ifAvailable?: boolean; mode?: 'exclusive' },
    callback: (lock: unknown) => Promise<T> | T,
  ): Promise<T>;
}

/** Release functions for the owner locks this context currently holds, by tab. */
const ownerLockReleases = new Map<string, () => void>();

function ambientRecoveryLockManager(): RecoveryLockManager | null {
  try {
    if (typeof navigator === 'undefined' || !('locks' in navigator)) return null;
    const locks: unknown = navigator.locks;
    return locks && typeof (locks as RecoveryLockManager).request === 'function'
      ? (locks as RecoveryLockManager)
      : null;
  } catch {
    // Some privacy modes throw on the property access itself.
    return null;
  }
}

function ownerLockName(tabId: string): string {
  return scopedResourceName(PROCESS_RESOURCE_NAMES.recoverySessionOwner) + ':' + tabId;
}

/**
 * Claim this context as the live owner of a tab's checkpoint.
 *
 * Acquired only after a checkpoint has actually landed, never before: a lock
 * taken on intent would suppress the tab's own older, genuinely crashed record.
 * The request promise never settles while the lock is held, so it is
 * deliberately not awaited; `held` resolves from `clearRecoverySession`.
 */
function holdRecoverySessionOwnerLock(tabId: string): void {
  if (ownerLockReleases.has(tabId)) return;

  const locks = ambientRecoveryLockManager();

  if (!locks) return;

  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });

  try {
    void Promise.resolve(locks.request(ownerLockName(tabId), { mode: 'exclusive' }, () => held)).catch(() => undefined);
    ownerLockReleases.set(tabId, release);
  } catch {
    // No lock means every window keeps listing the record: the failure
    // direction that can only show a checkpoint, never hide one.
    release();
  }
}

function releaseRecoverySessionOwnerLock(tabId: string): void {
  const release = ownerLockReleases.get(tabId);

  if (!release) return;

  ownerLockReleases.delete(tabId);
  release();
}

let recoveryProbeQueue: Promise<boolean> = Promise.resolve(false);

/**
 * True only when another context provably holds this tab's owner lock.
 *
 * Every uncertain answer is `false`, because the only way this filter can hurt
 * a user is by hiding a real crashed checkpoint.
 *
 * Probes run one at a time: an `ifAvailable` probe holds the owner lock until
 * its request settles, so two overlapping probes in this context (the hub's
 * read and the startup review's read after a reload) would each see the other
 * as a live owner and hide the checkpoint from both.
 */
function recoverySessionHeldElsewhere(tabId: string, locks: RecoveryLockManager): Promise<boolean> {
  const probe = recoveryProbeQueue.then(async () => {
    // `ifAvailable` reports a self-held lock as unavailable, which would hide
    // this window's own record. Ask before probing.
    if (ownerLockReleases.has(tabId)) return false;

    try {
      return await locks.request(ownerLockName(tabId), { ifAvailable: true, mode: 'exclusive' }, (lock) => lock === null) === true;
    } catch {
      return false;
    }
  });
  recoveryProbeQueue = probe;
  return probe;
}

/** The stored grid of a deep layer (two RGBA8 texels per pixel), or null when it is over what one resource may be. */
function deepSourceSize(layer: Layer): { w: number; h: number } | null {
  if (layer.type !== 'raster') return null;
  const { w, h } = layerSourceSize(layer);
  return validRecoveryResourceDimensions(w * 2, h) ? { w: w * 2, h } : null;
}

// ── 3. Checkpoint writing ─────────────────────────────────────────

/** Stores a whole project file as a recovery copy: what safety copies bring from another computer. */
export async function saveRecoverySession(archive: Uint8Array, meta: Omit<LegacyStoredSession, 'archive' | 'tabId'>, tabId = KEY): Promise<void> {
  if (!idbAvailable() || archive.byteLength === 0 || archive.byteLength > MAX_LEGACY_RECOVERY_RECORD_BYTES) {
    return;
  }

  const record: LegacyStoredSession = tabId === KEY ? { ...meta, archive } : { ...meta, archive, tabId };
  try {
    await enqueueRecoveryMutation(() => runStore('readwrite', (store) => store.put(record, tabId)));
  } catch {
    /* recovery is best-effort; never surface storage errors to the editing flow */
  }
}

/**
 * Saves one complete dirty-tab checkpoint. GPU readbacks are deferred until
 * after object-identity and storage-budget checks, then every pixel resource is
 * written as a content-addressed compressed record before the checkpoint
 * metadata record commits atomically.
 *
 * The outcome is published to `autosaveStatus` here rather than at the call
 * site: that caller's per-tab catch is deliberately empty so one tab's storage
 * failure cannot block the others, and reporting from inside keeps every future
 * caller covered without reopening that decision.
 */
export async function saveTiledRecoverySession(
  given: SaveTiledRecoverySessionOptions,
): Promise<TiledRecoverySaveResult> {
  const clearGeneration = tabClearGeneration(given.tabId), outlivesErase = watchForErase();
  const options = { ...given, isCurrent: () => outlivesErase() && (given.isCurrent?.() ?? true),
    isStillWanted: () => outlivesErase() && ((given.isStillWanted ?? given.isCurrent)?.() ?? true) };
  let result = await runCollectedRecoverySave(options, clearGeneration);
  // The 8-bit pixels are what every restore needs, so a 16-bit copy that does not fit gives way to them.
  if (options.readLayerDeepPixels && options.document.bitDepth === 16
    && (result.status === 'quota' || result.status === 'limit' || result.status === 'failed')) {
    result = await runCollectedRecoverySave({ ...options, readLayerDeepPixels: undefined }, clearGeneration);
  }
  if (!outlivesErase()) {
    lastSavedDocumentByTab.delete(options.tabId);
    result = emptySaveResult('failed');
  }
  // A tab cleared while this write was in flight is already clean or closed; a late failure must not linger.
  if (tabClearGeneration(options.tabId) === clearGeneration) {
    reportAutosaveOutcome(options.tabId, result.status, options.document.name, result.requiredBytes);
  }
  return result;
}

async function runCollectedRecoverySave(options: SaveTiledRecoverySessionOptions, clearGeneration: number): Promise<TiledRecoverySaveResult> {
  let result = await runTiledRecoverySave(options);
  // Another window saving at the same moment can clean up pixels stored here before this checkpoint names them. The
  // next autosave comes only with the next edit, so store them again now.
  for (let attempt = 0; result === 'resources-collected' && attempt < RECOVERY_COLLECTED_RETRIES; attempt++) {
    if (tabClearGeneration(options.tabId) !== clearGeneration) {
      result = emptySaveResult('superseded');
      break;
    }
    result = await runTiledRecoverySave(options);
  }
  return result === 'resources-collected' ? emptySaveResult('failed') : result;
}

function nowMilliseconds(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function elapsedMilliseconds(startedAt: number): number {
  return Math.max(0, Math.round((nowMilliseconds() - startedAt) * 100) / 100);
}

async function readOriginStorageHeadroomBytes(): Promise<number | null> {
  if (typeof navigator === 'undefined') return null;
  const storage = navigator.storage;
  if (!storage || typeof storage.estimate !== 'function') return null;
  try {
    const estimate = await storage.estimate();
    const quota = estimate?.quota;
    const usage = estimate?.usage ?? 0;
    if (typeof quota !== 'number' || !Number.isFinite(quota) || quota <= 0) {
      return null;
    }
    const safeUsage = typeof usage === 'number' && Number.isFinite(usage) && usage >= 0 ? usage : 0;
    return Math.max(0, Math.floor(quota - safeUsage));
  } catch {
    return null;
  }
}

/**
 * The outcome of a checkpoint that needs no pixels: the tab changed under the write, a save holds the live
 * document, or the stored copy already is this document. Null when pixels must be read. Runs inside the
 * recovery mutation queue, against the record just loaded.
 */
async function checkpointWithoutPixels(
  tileDocumentId: string,
  previousRecord: TileDocumentRecord<unknown> | null,
  { document, savedSelections = EMPTY_SAVED_SELECTIONS, isCurrent, projectLink, tabId }: CheckpointIdentity,
  startedAt: number,
): Promise<TiledRecoverySaveResult | null> {
  if (isCurrent && !isCurrent()) {
    return { ...emptySaveResult('superseded'), elapsedMs: elapsedMilliseconds(startedAt) };
  }

  // The live document is the one this tab last saved (Library saves keep the
  // tab dirty). The save holds it, so no checkpoint is written, and any stored
  // one holds only states the user has since moved past. The delete re-checks
  // both conditions at its own decision point.
  if (recoverySavepointCovers(tabId, document, savedSelections)) {
    if (previousRecord) {
      const removed = await tileStore.deleteDocumentIf(tileDocumentId, () =>
        recoverySavepointCovers(tabId, document, savedSelections) && (!isCurrent || isCurrent()));
      if (removed) {
        lastSavedDocumentByTab.delete(tabId);
        releaseRecoverySessionOwnerLock(tabId);
      }
    }
    return { ...emptySaveResult('unchanged'), elapsedMs: elapsedMilliseconds(startedAt) };
  }

  const previousSession = previousRecord ? tiledSessionFromRecord(previousRecord) : null;
  const previousCapture = lastSavedDocumentByTab.get(tabId);
  if (
    previousSession
    && previousCapture?.document === document
    && previousCapture.savedSelections.deref() === savedSelections
    // A link added, moved to a new head or forgotten without a document change still needs writing.
    && sameRecoveryProjectLink(previousSession.projectLink, projectLink)
    && !sessionHasCorruptResource(previousSession)
  ) {
    return { ...emptySaveResult('unchanged'), estimatedBytes: previousRecord?.estimatedBytes ?? 0, elapsedMs: elapsedMilliseconds(startedAt) };
  }
  return null;
}

type CheckpointIdentity = Pick<SaveTiledRecoverySessionOptions, 'document' | 'savedSelections' | 'isCurrent' | 'projectLink' | 'tabId'>;

/**
 * Answers, without reading any pixels, whether this tab's stored recovery copy already holds `document` (or a
 * save holds it), so a paged-out background tab need not be brought back to the GPU just to learn that. Null
 * means a full `saveTiledRecoverySession` is needed; any storage error answers null too.
 */
export async function confirmUnchangedRecoveryCheckpoint(identity: CheckpointIdentity): Promise<TiledRecoverySaveResult | null> {
  if (!idbAvailable()) return null;
  const startedAt = nowMilliseconds();
  const clearGeneration = tabClearGeneration(identity.tabId);
  let result: TiledRecoverySaveResult | null;
  try {
    result = await enqueueRecoveryMutation(async () => {
      const tileDocumentId = recoveryTileDocumentId(identity.tabId);
      return checkpointWithoutPixels(tileDocumentId, await tileStore.loadDocument<unknown>(tileDocumentId), identity, startedAt);
    });
  } catch {
    return null;
  }
  if (result && tabClearGeneration(identity.tabId) === clearGeneration) {
    reportAutosaveOutcome(identity.tabId, result.status, identity.document.name, result.requiredBytes);
  }
  return result;
}

async function runTiledRecoverySave({
  document,
  storedDocument = document,
  adjustmentAreas,
  unreadMaskLayers = [],
  readMaskGeometry,
  savedSelections = EMPTY_SAVED_SELECTIONS,
  isCurrent,
  isStillWanted = isCurrent,
  mayReadNextLayer,
  onPixelsRead,
  mayLand,
  readLayerPixels,
  readLayerPixelsRegion,
  readLayerDeepPixels,
  readMaskPixels,
  readLayerPixelRevision,
  readLayerDirtyRect,
  readMaskPixelRevision,
  transferReadbackBuffers = false,
  projectLink,
  tabId,
  viewport,
}: SaveTiledRecoverySessionOptions): Promise<TiledRecoverySaveResult | 'resources-collected'> {
  const startedAt = nowMilliseconds();
  if (!idbAvailable()) {
    return { ...emptySaveResult('unavailable'), elapsedMs: elapsedMilliseconds(startedAt) };
  }

  let requiredBytes: number | undefined;
  let departureCandidate: typeof pendingRecoveryCapture = null;
  try {
    return await enqueueRecoveryMutation(async () => {
      const tileDocumentId = recoveryTileDocumentId(tabId);
      const previousRecord = await tileStore.loadDocument<unknown>(tileDocumentId);

      const settled = await checkpointWithoutPixels(tileDocumentId, previousRecord, { document, savedSelections, isCurrent, projectLink, tabId }, startedAt);
      if (settled) return settled;

      const previousSession = previousRecord ? tiledSessionFromRecord(previousRecord) : null;
      const previousCapture = lastSavedDocumentByTab.get(tabId);
      if (!documentDimensionsHoldable(document)) {
        return { ...emptySaveResult('limit'), elapsedMs: elapsedMilliseconds(startedAt) };
      }
      const unreadMasks: RecoveryUnreadMask[] = [];
      for (const layer of unreadMaskLayers) {
        const kept = previousSession?.document.id === document.id ? storedMaskOf(previousSession, layer.id) : null;
        // Without its reference this checkpoint would delete the only copy, so the previous one stays.
        if (!kept?.mask.contentHash) return { ...emptySaveResult('failed'), elapsedMs: elapsedMilliseconds(startedAt) };
        unreadMasks.push({ ...kept, layerId: layer.id, maskEnabled: layer.maskEnabled, blendMode: layer.blendMode });
      }
      const maskGeometry = new Map<string, string>();
      for (const layer of document.layers) {
        // A mask kept by reference has the geometry it was captured with, not the layer's present one.
        const geometry = unreadMaskLayers.includes(layer) ? previousCapture?.maskGeometry.get(layer.id) : readMaskGeometry?.(layer);
        if (layer.hasMask && geometry !== undefined) maskGeometry.set(layer.id, geometry);
      }
      // A parked inactive tab (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md) decodes its selection on
      // read and caches the copy weakly. Holding it for the whole write makes every read below, across the awaits,
      // see that one copy instead of decoding again.
      const heldSelection = document.selection;

      const documentMetadata = { ...cloneDocumentMetadata(storedDocument), ...(adjustmentAreas ? { adjustmentAreas } : {}) };
      const placeholderLayerResources = buildLayerReferences(storedDocument);
      const placeholderSelectionResource = document.selection
        ? createTileReference(selectionResourceId(), document.selection.width, document.selection.height)
        : null;
      const savedAt = Date.now();
      const checkpointId = createRecoveryCheckpointId();
      const savedSelectionsRef = new WeakRef(savedSelections);
      // A capture can finish during departure. Its identity lets the next page check what landed.
      departureCandidate = { tabId, checkpointId, document, savedSelections: savedSelectionsRef };
      pendingRecoveryCapture = departureCandidate;
      const capturedSavedSelections = captureRecoverySavedSelections(savedSelections);
      const savepoint = recoverySavepoint(tabId);
      // A copy made while a Save dialog is open can be the saved document itself; it holds no edits newer than the save.
      const lastDocumentSaveAt = savepointHolds(savepoint) && savepoint.savedAt <= savedAt
        && !savepointStored(savepoint, document, savedSelections) ? savepoint.savedAt : undefined;
      const initialSession: StoredTiledSession = {
        checkpointId,
        ...(lastDocumentSaveAt !== undefined ? { lastDocumentSaveAt } : {}),
        kind: TILED_PAYLOAD_KIND,
        document: documentMetadata,
        layerResources: placeholderLayerResources,
        ...(unreadMasks.length > 0 ? { unreadMasks } : {}),
        savedSelections: capturedSavedSelections,
        ...(projectLink ? { projectLink } : {}),
        selectionResource: placeholderSelectionResource,
        tabId,
        tileDocumentId,
        viewport: cloneViewport(viewport),
        name: document.name,
        width: document.width,
        height: document.height,
        layerCount: document.layers.length,
        savedAt,
      };
      const initialEstimatedBytes = estimateTiledSessionBytes(initialSession);

      if (!Number.isFinite(initialEstimatedBytes)) {
        return { ...emptySaveResult('limit'), estimatedBytes: initialEstimatedBytes, elapsedMs: elapsedMilliseconds(startedAt) };
      }

      if (isCurrent && !isCurrent()) {
        return { ...emptySaveResult('superseded'), estimatedBytes: initialEstimatedBytes, elapsedMs: elapsedMilliseconds(startedAt) };
      }

      const knownHashes = await tileStore.listResourceKeys();
      if (isCurrent && !isCurrent()) {
        return { ...emptySaveResult('superseded'), estimatedBytes: initialEstimatedBytes, elapsedMs: elapsedMilliseconds(startedAt) };
      }

      const committedState = (
        previousSession
        && previousSession.checkpointId !== undefined
        && previousCapture?.checkpointId === previousSession.checkpointId
      )
        ? { previousSession, state: previousCapture }
        : null;

      const captured = await captureContentAddressedResources({
        document: storedDocument,
        savedAt,
        tabId,
        turn: { isCurrent, isStillWanted, mayReadNextLayer, onPixelsRead },
        readLayerPixels,
        readLayerPixelsRegion,
        ...(storedDocument.bitDepth === 16 ? { readLayerDeepPixels } : {}),
        readMaskPixels,
        readLayerPixelRevision,
        readLayerDirtyRect,
        readMaskPixelRevision,
        transferReadbackBuffers,
        committedState,
        knownHashes,
      });

      if (captured.superseded) {
        return { ...emptySaveResult('superseded'), estimatedBytes: initialEstimatedBytes, elapsedMs: elapsedMilliseconds(startedAt) };
      }

      const storedSession: StoredTiledSession = {
        ...initialSession,
        layerResources: captured.layerResources,
        selectionResource: captured.selectionResource,
      };
      const estimatedBytes = estimateTiledSessionBytes(storedSession);
      if (!Number.isFinite(estimatedBytes)) {
        return { ...emptySaveResult('limit'), estimatedBytes, elapsedMs: elapsedMilliseconds(startedAt) };
      }
      // What loading a checkpoint would refuse is refused here, so it never replaces the last one that opens.
      const metadataRecordBytes = checkpointMetadataRecordBytes(storedSession);
      if (!Number.isFinite(metadataRecordBytes)) {
        return { ...emptySaveResult('limit'), estimatedBytes, elapsedMs: elapsedMilliseconds(startedAt) };
      }
      if (!isStoredTiledSession(storedSession) || recoverySnapshotReferences(storedSession) === null) {
        return { ...emptySaveResult('failed'), estimatedBytes, elapsedMs: elapsedMilliseconds(startedAt) };
      }
      const newResourceBytes = [...captured.pendingWrites.values()].reduce(
        (sum, item) => sum + item.byteLength,
        0,
      );
      const requiredNewBytes = newResourceBytes + metadataRecordBytes;
      requiredBytes = requiredNewBytes;

      let collectedResources = 0;
      const initialHeadroom = await readOriginStorageHeadroomBytes();
      if (initialHeadroom !== null && initialHeadroom < requiredNewBytes) {
        const gcBeforeQuota = await tileStore.collectUnreferencedResources().catch(() => ({ deletedCount: 0 }));
        collectedResources += gcBeforeQuota.deletedCount;
        const headroomAfterGc = await readOriginStorageHeadroomBytes();
        if (headroomAfterGc !== null && headroomAfterGc < requiredNewBytes) {
          return { ...emptySaveResult('quota'), estimatedBytes, requiredBytes, collectedResources, elapsedMs: elapsedMilliseconds(startedAt) };
        }
      }

      if (isStillWanted && !isStillWanted()) {
        return { ...emptySaveResult('superseded'), estimatedBytes, collectedResources, elapsedMs: elapsedMilliseconds(startedAt) };
      }

      const requiredHashes = collectSessionResourceHashes(storedSession);
      const deepHashes = collectDeepResourceHashes(storedSession);
      const unpin = tileStore.pinInFlightResources([...requiredHashes, ...deepHashes, ...unreadMasks.map(({ mask }) => mask.contentHash!)]);
      let writtenResources = 0;
      let reusedResources = captured.reusedResources;
      let writtenBytes = 0;
      let committed = false;

      try {
        const pendingList = [...captured.pendingWrites.values()];
        if (pendingList.length > 0) {
          const batchResult = await tileStore.putResources(pendingList);
          writtenResources += batchResult.writtenResources;
          reusedResources += batchResult.reusedResources;
          writtenBytes += batchResult.writtenBytes;
        }

        if ((isStillWanted && !isStillWanted()) || mayLand?.() === false) {
          return {
            ...emptySaveResult('superseded'),
            estimatedBytes,
            writtenBytes,
            reusedResources,
            writtenResources,
            collectedResources,
            elapsedMs: elapsedMilliseconds(startedAt),
          };
        }

        const record: TileDocumentRecord<StoredTiledSession> = {
          documentId: tileDocumentId,
          estimatedBytes,
          payload: storedSession,
          resourceIds: captured.resourceIds.filter((id) => !id.startsWith(DEEP_SOURCE_RESOURCE_PREFIX)),
          resourceHashes: requiredHashes,
          savedAt,
          sessionKey: tabId,
          version: 1,
        };
        await tileStore.commitResourceDocument(record, requiredHashes, deepHashes);
        committed = true;
        dropCarriedCapture(tabId);
        writtenBytes += metadataRecordBytes;
      } finally {
        unpin();
        if (!committed && writtenResources > 0) {
          await tileStore.collectUnreferencedResources().catch(() => undefined);
        }
      }

      const gcAfterCommit = await tileStore.collectUnreferencedResources().catch(() => ({ deletedCount: 0 }));
      collectedResources += gcAfterCommit.deletedCount;

      lastSavedDocumentByTab.set(tabId, {
        checkpointId,
        document,
        layerMaskRevisions: captured.layerMaskRevisions,
        layerSourceRevisions: captured.layerSourceRevisions,
        maskGeometry,
        savedSelections: savedSelectionsRef,
        ...(projectLink ? { projectLink } : {}),
        selectionData: heldSelection ? new WeakRef(heldSelection.data) : null,
        selectionHeight: heldSelection?.height ?? 0,
        selectionWidth: heldSelection?.width ?? 0,
        whole: document.bitDepth !== 16 || storedDocument.layers.every((layer, at) => layer.type !== 'raster' || !!captured.layerResources[at]?.deepSource),
      });
      // A checkpoint now exists and this context is the live editor of it, so
      // a second window must not be offered — or allowed to discard — the
      // record underneath us.
      holdRecoverySessionOwnerLock(tabId);

      // A successful v2 checkpoint supersedes only this tab's legacy record.
      await runStore('readwrite', (store) => store.delete(tabId)).catch(() => undefined);
      const reusedAfterCommit = [...new Set([...requiredHashes, ...deepHashes])].filter((hash) => !captured.pendingWrites.has(hash));
      if (reusedAfterCommit.length > 0) {
        scheduleReusedResourceVerification({
          store: tileStore, storage: 'recovery', reusedHashes: reusedAfterCommit, repairSources: captured.reusedRepairSources, savedAt,
          onUnrepairedCorrupt: () => { lastSavedDocumentByTab.delete(tabId); globalThis.dispatchEvent?.(new Event(RECOVERY_REPAIR_NEEDED_EVENT)); },
        });
      }
      return {
        estimatedBytes,
        status: 'saved',
        unchangedTiles: reusedResources,
        writtenTiles: writtenResources,
        writtenBytes,
        reusedResources,
        writtenResources,
        collectedResources,
        elapsedMs: elapsedMilliseconds(startedAt),
      };
    });
  } catch (error) {
    if (error instanceof MissingRecoveryResourceError) return 'resources-collected';
    // Storage exhaustion is the one failure a user can act on, so it must not
    // collapse into the generic code alongside genuinely unknown faults.
    const quota = isQuotaExceededError(error);
    return {
      ...emptySaveResult(quota ? 'quota' : 'failed'),
      ...(quota && requiredBytes !== undefined ? { requiredBytes } : {}),
      elapsedMs: elapsedMilliseconds(startedAt),
    };
  } finally {
    if (pendingRecoveryCapture === departureCandidate) pendingRecoveryCapture = null;
  }
}

/** A checkpoint with larger metadata (many saved selections) is not written a second time for its picture. */
const MAX_PICTURED_RECORD_BYTES = 8 * 1024 * 1024;

/**
 * Adds a small picture to the checkpoint that holds exactly `document`. It is a write of its own, after the checkpoint
 * is safe, so a picture that does not fit costs nothing but itself: a refused write leaves the stored checkpoint whole.
 */
export async function keepRecoveryPicture(tabId: string, document: Document, picture: string): Promise<void> {
  if (!idbAvailable()) return;
  try {
    await enqueueRecoveryMutation(async () => {
      const saved = lastSavedDocumentByTab.get(tabId);
      if (saved?.document !== document) return;
      const record = await tileStore.loadDocument<unknown>(recoveryTileDocumentId(tabId));
      const session = record ? tiledSessionFromRecord(record) : null;
      if (!record?.resourceHashes || session?.checkpointId !== saved.checkpointId) return;
      const pictured: StoredTiledSession = { ...session, picture };
      const bytes = checkpointMetadataRecordBytes(pictured);
      if (bytes > MAX_PICTURED_RECORD_BYTES) return;
      const headroom = await readOriginStorageHeadroomBytes();
      if (headroom !== null && headroom < bytes) return;
      await tileStore.commitResourceDocument({ ...record, payload: pictured }, record.resourceHashes, collectDeepResourceHashes(pictured));
    });
  } catch { /* The card then shows the last saved picture. */ }
}

// ── 4. Inventory and consumption ─────────────────────────────────────────

export async function loadRecoverySession(tabId = KEY): Promise<StoredSession | null> {
  if (!idbAvailable()) {
    return null;
  }

  try {
    await recoveryMutationQueue;
    const tiledRecord = await tileStore.loadDocument<unknown>(recoveryTileDocumentId(tabId));
    const tiled = tiledRecord ? tiledSessionFromRecord(tiledRecord) : null;
    const legacyValue = await runStore<unknown>('readonly', (store) => store.get(tabId));
    const legacy = isLegacyStoredSession(legacyValue) ? legacyValue : null;

    if (!tiled || (legacy && legacy.savedAt > tiled.savedAt)) return legacy;
    try { return await normalizeStoredTiledSession(tiled); }
    catch { return legacy; }
  } catch {
    return null;
  }
}

export type RecoveryInventoryReadResult =
  /** `unreadable` is absent when every stored copy could be read. */
  | { status: 'read'; sessions: StoredSession[]; unreadable?: UnreadableRecoveryCopy[] }
  | { status: 'unavailable' | 'unconfirmed' };

/**
 * Checkpoints not held in another live window; those this version cannot read are
 * named apart. A successful read does not validate the checkpoints' pixel resources.
 *
 * `options.lockManager` is `undefined` for the ambient manager and explicit
 * `null` for "no manager"; the parameter exists so a test can inject a double,
 * and the production call site passes nothing.
 */
export async function readRecoveryInventory(
  options: { lockManager?: RecoveryLockManager | null } = {},
): Promise<RecoveryInventoryReadResult> {
  if (!idbAvailable()) return { status: 'unavailable' };

  try {
    await recoveryMutationQueue;
    const [tiledRecords, legacyValues] = await Promise.all([
      tileStore.loadDocuments<unknown>(),
      loadLegacySessionsUnsafe(),
    ]);
    const sessionsByTab = new Map<string, StoredSession>();
    const unreadable: UnreadableRecoveryCopy[] = [];

    for (const value of legacyValues) {
      if (isLegacyStoredSession(value)) {
        sessionsByTab.set(value.tabId ?? KEY, value);
      }
    }

    for (const record of tiledRecords) {
      const session = tiledSessionFromRecord(record);

      if (session) {
        const existing = sessionsByTab.get(session.tabId);
        if (existing && session.savedAt < existing.savedAt) continue;
        try {
          const readable = withoutUnknownLayers(await normalizeStoredTiledSession(session));
          sessionsByTab.set(session.tabId, isNewerRecoveryRecord(record) ? { ...readable, needsNewerVersion: true } : readable);
          continue;
        } catch { /* Retain any older readable legacy checkpoint for this tab. */ }
      }
      const copy = unreadableRecoveryCopy(record);
      if (copy) unreadable.push(copy);
    }

    const merged = [...sessionsByTab.values()].sort((a, b) => b.savedAt - a.savedAt);
    const locks = options.lockManager === undefined ? ambientRecoveryLockManager() : options.lockManager;

    // No manager at all — older Safari, a worker, an explicit refusal — lists
    // everything. Hiding a real crashed checkpoint is the only harm this
    // filter can do, so every uncertain case keeps the record.
    if (!locks) return { status: 'read', sessions: merged, ...(unreadable.length > 0 ? { unreadable } : {}) };

    // `?? KEY` matches the key the merge above stores a legacy record under.
    const heldElsewhere = await Promise.all(merged.map((session) => recoverySessionHeldElsewhere(session.tabId ?? KEY, locks)));
    const unreadableElsewhere = await Promise.all(unreadable.map((copy) => recoverySessionHeldElsewhere(copy.witness.tabId, locks)));
    const unreadableHere = unreadable.filter((_copy, index) => !unreadableElsewhere[index]);

    return { status: 'read', sessions: merged.filter((_session, index) => !heldElsewhere[index]), ...(unreadableHere.length > 0 ? { unreadable: unreadableHere } : {}) };
  } catch {
    return { status: 'unconfirmed' };
  }
}

/** Compatibility array API; recovery review uses `readRecoveryInventory` for read certainty. */
export async function loadRecoverySessions(
  options: { lockManager?: RecoveryLockManager | null } = {},
): Promise<StoredSession[]> {
  const result = await readRecoveryInventory(options);
  return result.status === 'read' ? result.sessions : [];
}

const tiledRecoverySnapshotBrand = Symbol('tiled-recovery-snapshot');
const consumeRecoveryPixelsAsyncBrand = Symbol('consume-recovery-pixels-async');
const consumeRecoveryMaskFloat32Brand = Symbol('consume-recovery-mask-float32');

export interface RecoveryMaskFloat32Pixels {
  data: Float32Array;
  height: number;
  width: number;
}

export interface TiledRecoverySnapshot {
  readonly [tiledRecoverySnapshotBrand]: true;
  readonly [consumeRecoveryPixelsAsyncBrand]: (reference: RecoveryTileReference) => Promise<RecoveryReadbackPixels | null>;
  readonly [consumeRecoveryMaskFloat32Brand]: (reference: RecoveryTileReference) => Promise<RecoveryMaskFloat32Pixels | null>;
  readonly session: StoredTiledSession;
  /** Selected-record admission does not assess global stored bytes or record count. */
  readonly globalInventoryBudget: 'unassessed';
  consume(reference: RecoveryTileReference): RecoveryReadbackPixels | null;
  release(): void;
}

function releaseTileSnapshot(snapshot: TileDocumentSnapshot): void {
  for (const resource of snapshot.resources.values()) resource.tiles.length = 0;
  snapshot.resources.clear();
  snapshot.record.payload = null;
}

function releaseResourceSnapshot(snapshot: RecoveryResourceDocumentSnapshot): void {
  snapshot.resourcesByHash.clear();
  snapshot.record.payload = null;
}

/**
 * Count escaped UTF-8 metadata incrementally, without serializing the graph.
 * Binary values charge their complete backing storage separately. Undefined
 * object fields conservatively cost a null field, so traversal stays bounded
 * even when JSON would omit every field. Unsupported structures fail closed.
 */
function checkpointMetadataRecordBytes(session: StoredTiledSession): number {
  try {
    let metadataBytes = 0;
    let binaryBytes = 0;
    const ancestors = new WeakSet<object>();
    const addMetadata = (bytes: number) => {
      if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_RECOVERY_METADATA_BYTES - metadataBytes) {
        throw new Error('Recovery metadata exceeds the metadata budget.');
      }
      metadataBytes += bytes;
    };
    const countString = (value: string) => {
      addMetadata(2);
      if (value.length > MAX_RECOVERY_METADATA_BYTES - metadataBytes) {
        throw new Error('Recovery metadata exceeds the metadata budget.');
      }
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code === 0x22 || code === 0x5c) addMetadata(2);
        else if (code < 0x20) addMetadata(code === 8 || code === 9 || code === 10 || code === 12 || code === 13 ? 2 : 6);
        else if (code < 0x80) addMetadata(1);
        else if (code < 0x800) addMetadata(2);
        else if (code >= 0xd800 && code <= 0xdfff) {
          const next = value.charCodeAt(index + 1);
          if (code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
            addMetadata(4);
            index += 1;
          } else addMetadata(6);
        } else addMetadata(3);
      }
    };
    const visit = (value: unknown): void => {
      if (value === null || value === undefined) { addMetadata(4); return; }
      if (typeof value === 'string') { countString(value); return; }
      if (typeof value === 'boolean') { addMetadata(value ? 4 : 5); return; }
      if (typeof value === 'number') { addMetadata(Number.isFinite(value) ? String(value).length : 4); return; }
      const bytes = ArrayBuffer.isView(value) ? value.buffer.byteLength
        : value instanceof ArrayBuffer ? value.byteLength
          : value instanceof Blob ? value.size : null;
      if (bytes !== null) {
        if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_BINARY_METADATA_BYTES - binaryBytes) {
          throw new Error('Recovery binary metadata exceeds the metadata budget.');
        }
        binaryBytes += bytes;
        addMetadata(15 + String(bytes).length);
        return;
      }
      if (!isRecord(value) && !Array.isArray(value)) {
        throw new Error('Recovery metadata contains an unsupported structured value.');
      }
      if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
        throw new Error('Recovery metadata contains an unsupported structured value.');
      }
      if (ancestors.has(value)) throw new Error('Recovery metadata contains a cycle.');
      ancestors.add(value);
      addMetadata(2);
      if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
          if (index > 0) addMetadata(1);
          visit(value[index]);
        }
        for (const key in value) {
          if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
          const index = Number(key);
          if (!Number.isInteger(index) || index < 0 || index >= value.length || String(index) !== key) {
            throw new Error('Recovery metadata contains an unsupported array property.');
          }
        }
      } else {
        let first = true;
        for (const key in value) {
          if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
          if (!first) addMetadata(1);
          first = false;
          countString(key);
          addMetadata(1);
          visit(value[key]);
        }
      }
      ancestors.delete(value);
    };
    visit(session);
    if (!validRecoveryResourceDimensions(session.width, session.height)) {
      throw new Error('Recovery document dimensions exceed supported editor bounds.');
    }
    if (session.selectionResource && !validRecoveryResourceDimensions(session.selectionResource.width, session.selectionResource.height)) {
      throw new Error('Recovery selection dimensions exceed supported editor bounds.');
    }
    for (const refs of session.layerResources) {
      if (refs.source && !validRecoveryResourceDimensions(refs.source.width, refs.source.height)) {
        throw new Error('Recovery layer source dimensions exceed supported editor bounds.');
      }
      if (refs.mask && !validRecoveryResourceDimensions(refs.mask.width, refs.mask.height)) {
        throw new Error('Recovery layer mask dimensions exceed supported editor bounds.');
      }
    }
    const total = metadataBytes + binaryBytes;
    return Number.isSafeInteger(total) ? total : Number.POSITIVE_INFINITY;
  } catch { return Number.POSITIVE_INFINITY; }
}

type AdmittedSnapshotReferences =
  | { readonly mode: 'empty' }
  | { readonly mode: 'resource-records'; readonly specs: readonly RecoveryResourceReadSpec[] }
  | { readonly mode: 'legacy-tiles'; readonly specs: readonly TileResourceReadSpec[] };

function isTiledCasReference(
  reference: RecoveryTileReference | null | undefined,
): reference is RecoveryTileReference & { tiles: readonly RecoveryCasTileEntry[]; format: RecoveryPixelResourceFormat } {
  return Boolean(
    reference
    && Array.isArray(reference.tiles)
    && reference.tiles.length > 0
    && reference.contentHash === undefined
    && (reference.format === 'rgba8' || reference.format === 'mask8'),
  );
}

function hasValidTiledCasGrid(
  width: number,
  height: number,
  tileSize: number,
  tiles: readonly RecoveryCasTileEntry[],
): boolean {
  // Validate everything before allocating: one corrupt stored row must not OOM recovery.
  if (!validRecoveryResourceDimensions(width, height) || tileSize !== RECOVERY_CAS_TILE_SIZE
    || !Array.isArray(tiles)) {
    return false;
  }
  const columns = Math.ceil(width / tileSize);
  const rows = Math.ceil(height / tileSize);
  if (tiles.length !== columns * rows) {
    return false;
  }
  const expected = tilesForRect(width, height, { x: 0, y: 0, w: width, h: height }, tileSize);
  for (let index = 0; index < expected.length; index += 1) {
    const addr = expected[index]!;
    const entry = tiles[index];
    if (!entry || typeof entry !== 'object') return false;
    const expectedWidth = Math.min(tileSize, width - addr.column * tileSize);
    const expectedHeight = Math.min(tileSize, height - addr.row * tileSize);
    if (
      entry.column !== addr.column
      || entry.row !== addr.row
      || entry.width !== expectedWidth
      || entry.height !== expectedHeight
      || typeof entry.contentHash !== 'string'
      || entry.contentHash.length === 0
    ) {
      return false;
    }
    if (entry.byteLength !== undefined && (!Number.isSafeInteger(entry.byteLength) || entry.byteLength <= 0)) {
      return false;
    }
  }
  return true;
}

function recoverySnapshotReferences(session: StoredTiledSession, withDepth = false): AdmittedSnapshotReferences | null {
  const layers = session.document.layers;
  if (session.width !== session.document.width || session.height !== session.document.height
    || !Number.isSafeInteger(session.width) || !Number.isSafeInteger(session.height)
    || session.layerCount !== layers.length || session.layerResources.length !== layers.length
    || new Set(layers.map((layer) => layer.id)).size !== layers.length) return null;
  const expected = buildLayerReferences(session.document as Document);
  const collected: RecoveryTileReference[] = [];
  const sameReference = (actual: RecoveryTileReference | null, wanted: RecoveryTileReference | null) => {
    if (!actual || !wanted) return actual === wanted;
    if (actual.resourceId !== wanted.resourceId || actual.width !== wanted.width || actual.height !== wanted.height) {
      return false;
    }
    if (actual.tiles !== undefined) {
      if (!isTiledCasReference(actual) || !hasValidTiledCasGrid(actual.width, actual.height, actual.tileSize, actual.tiles)) {
        return false;
      }
    } else if (actual.tileSize !== wanted.tileSize) {
      return false;
    }
    collected.push(actual);
    return true;
  };
  for (let index = 0; index < expected.length; index += 1) {
    const actual = session.layerResources[index]!;
    const wanted = expected[index]!;
    if (actual.layerId !== wanted.layerId || !sameReference(actual.source, wanted.source)
      || !sameReference(actual.mask, wanted.mask)) return null;
    if (withDepth && actual.deepSource !== undefined) {
      const size = deepSourceSize(layers[index] as Layer);
      if (!size || !isTileReference(actual.deepSource)
        || !sameReference(actual.deepSource, createTileReference(layerDeepSourceResourceId(actual.layerId), size.w, size.h))) return null;
    }
  }
  const selection = session.document.selection;
  if (selection && (!validDimension(selection.width) || !validDimension(selection.height)
    || selection.width !== session.document.width || selection.height !== session.document.height)) return null;
  if (!sameReference(session.selectionResource, selection
    ? createTileReference(selectionResourceId(), selection.width, selection.height) : null)) return null;

  if (collected.length === 0) {
    return { mode: 'empty' };
  }
  const casCount = collected.filter((ref) => (
    (typeof ref.contentHash === 'string' && ref.contentHash.length > 0 && ref.tiles === undefined)
    || isTiledCasReference(ref)
  )).length;
  const legacyCount = collected.filter((ref) => ref.contentHash === undefined && ref.tiles === undefined).length;
  if (casCount === collected.length) {
    const specs: RecoveryResourceReadSpec[] = [];
    for (const ref of collected) {
      if (ref.format !== 'rgba8' && ref.format !== 'mask8') return null;
      const supplement = ref.resourceId.startsWith(DEEP_SOURCE_RESOURCE_PREFIX) ? { supplement: true } : {};
      if (isTiledCasReference(ref)) {
        specs.push({
          resourceId: ref.resourceId,
          tiles: ref.tiles.map((tile) => ({
            column: tile.column,
            row: tile.row,
            width: tile.width,
            height: tile.height,
            contentHash: tile.contentHash,
          })),
          tileSize: ref.tileSize,
          format: ref.format,
          width: ref.width,
          height: ref.height,
          ...supplement,
        });
      } else if (ref.contentHash) {
        specs.push({
          resourceId: ref.resourceId,
          contentHash: ref.contentHash,
          format: ref.format,
          width: ref.width,
          height: ref.height,
          ...supplement,
        });
      } else {
        return null;
      }
    }
    return { mode: 'resource-records', specs };
  }
  if (legacyCount === collected.length) {
    return {
      mode: 'legacy-tiles',
      specs: collected.map((ref) => ({
        resourceId: ref.resourceId,
        width: ref.width,
        height: ref.height,
        tileSize: ref.tileSize,
      })),
    };
  }
  return null;
}

function sameRecoveryBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

function sameRecoveryMetadata(left: unknown, right: unknown, blobs: Array<readonly [Blob, Blob]>): boolean {
  if (Object.is(left, right)) return true;
  if (left instanceof Blob || right instanceof Blob) {
    if (!(left instanceof Blob) || !(right instanceof Blob) || left.size !== right.size || left.type !== right.type) return false;
    blobs.push([left, right]);
    return true;
  }
  if (ArrayBuffer.isView(left) || ArrayBuffer.isView(right)) {
    return ArrayBuffer.isView(left) && ArrayBuffer.isView(right)
      && left.constructor === right.constructor
      && sameRecoveryBytes(new Uint8Array(left.buffer, left.byteOffset, left.byteLength),
        new Uint8Array(right.buffer, right.byteOffset, right.byteLength));
  }
  if (left instanceof ArrayBuffer || right instanceof ArrayBuffer) {
    return left instanceof ArrayBuffer && right instanceof ArrayBuffer
      && sameRecoveryBytes(new Uint8Array(left), new Uint8Array(right));
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value: unknown, index) => sameRecoveryMetadata(value, right[index], blobs));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => (
    Object.prototype.hasOwnProperty.call(right, key) && sameRecoveryMetadata(left[key], right[key], blobs)
  ));
}

async function verifyLegacyOfferMatch(
  legacyOffer: StoredTiledSession | null,
  session: StoredTiledSession,
): Promise<boolean> {
  if (!legacyOffer) return true;
  const normalizedOffer = await normalizeStoredTiledSession(legacyOffer);
  const blobs: Array<readonly [Blob, Blob]> = [];
  if (!Number.isFinite(checkpointMetadataRecordBytes(normalizedOffer))
    || !sameRecoveryMetadata(normalizedOffer, session, blobs)) {
    return false;
  }
  for (const [left, right] of blobs) {
    if (!sameRecoveryBytes(new Uint8Array(await left.arrayBuffer()), new Uint8Array(await right.arrayBuffer()))) {
      return false;
    }
  }
  return true;
}

/**
 * Capture offered identity before yielding; admit selected metadata/budgets
 * before resource reads. Supports both content-addressed resource records and
 * older tile-manifest checkpoints on disk.
 */
export async function loadTiledRecoverySnapshot(offered: StoredTiledSession): Promise<TiledRecoverySnapshot | null> {
  const holdsDepth = Array.isArray(offered?.layerResources) && offered.layerResources.some((refs) => refs?.deepSource !== undefined);
  // The 8-bit pixels are a complete copy by themselves, so damaged 16-bit ones cost the depth and never the photo.
  return (holdsDepth ? await captureTiledRecoverySnapshot(offered, true) : null) ?? captureTiledRecoverySnapshot(offered, false);
}

async function captureTiledRecoverySnapshot(offered: StoredTiledSession, withDepth: boolean): Promise<TiledRecoverySnapshot | null> {
  let capturedTiles: TileDocumentSnapshot | null = null;
  let capturedResources: RecoveryResourceDocumentSnapshot | null = null;
  try {
    const offeredRefs = isStoredTiledSession(offered) ? recoverySnapshotReferences(offered, withDepth) : null;
    if (!idbAvailable() || !offeredRefs || offered.needsNewerVersion
      || offered.tileDocumentId !== recoveryTileDocumentId(offered.tabId)
      || (offered.checkpointId !== undefined && !recoveryCheckpointWitnessFromOffer(offered))
      || !Number.isFinite(checkpointMetadataRecordBytes(offered))) return null;
    const witness = recoveryCheckpointWitnessFromOffer(offered);
    const tabId = offered.tabId;
    const tileDocumentId = offered.tileDocumentId;
    const legacyOffer = witness ? null : structuredClone(offered);
    await recoveryMutationQueue;

    if (offeredRefs.mode === 'legacy-tiles') {
      capturedTiles = await tileStore.loadDocumentSnapshotIf(tileDocumentId, (record) => {
        const session = tiledSessionFromRecord(record);
        if (!session || record.version !== 1 || record.savedAt !== session.savedAt
          || session.tabId !== tabId || session.tileDocumentId !== tileDocumentId
          || (witness ? session.checkpointId !== witness.checkpointId : session.checkpointId !== undefined)) return null;
        if (!Number.isFinite(checkpointMetadataRecordBytes(session))) return null;
        const admitted = recoverySnapshotReferences(readOnlyKnownLayers(record, session));
        return admitted?.mode === 'legacy-tiles' ? admitted.specs : null;
      });
      if (!capturedTiles) return null;
      const session = withoutUnknownLayers(await normalizeStoredTiledSession(capturedTiles.record.payload as StoredTiledSession));
      if (!Number.isFinite(checkpointMetadataRecordBytes(session)) || !(await verifyLegacyOfferMatch(legacyOffer, session))) {
        releaseTileSnapshot(capturedTiles);
        return null;
      }
      capturedTiles.record.payload = null;
      const resources = capturedTiles.resources;
      const consumeLegacy = (reference: RecoveryTileReference): RecoveryReadbackPixels | null => {
        const loaded = resources.get(reference.resourceId);
        if (!loaded || loaded.manifest.width !== reference.width || loaded.manifest.height !== reference.height
          || loaded.manifest.tileSize !== reference.tileSize) return null;
        resources.delete(reference.resourceId);
        try {
          return { data: blitRgbaTiles(loaded.tiles, reference.width, reference.height, reference.tileSize),
            height: reference.height, width: reference.width };
        } finally { loaded.tiles.length = 0; }
      };
      return Object.freeze({
        [tiledRecoverySnapshotBrand]: true as const,
        [consumeRecoveryPixelsAsyncBrand]: async (reference: RecoveryTileReference) => consumeLegacy(reference),
        [consumeRecoveryMaskFloat32Brand]: async (reference: RecoveryTileReference) => {
          const pixels = consumeLegacy(reference);
          if (!pixels) return null;
          return {
            data: rgba8MaskToFloat32(pixels.data, pixels.width, pixels.height),
            height: pixels.height,
            width: pixels.width,
          };
        },
        session,
        globalInventoryBudget: 'unassessed' as const,
        consume: consumeLegacy,
        release() {
          for (const resource of resources.values()) resource.tiles.length = 0;
          resources.clear();
        },
      });
    }

    capturedResources = await tileStore.loadResourceDocumentSnapshotIf(tileDocumentId, (record) => {
      const session = tiledSessionFromRecord(record);
      if (!session || record.version !== 1 || record.savedAt !== session.savedAt
        || session.tabId !== tabId || session.tileDocumentId !== tileDocumentId
        || (witness ? session.checkpointId !== witness.checkpointId : session.checkpointId !== undefined)) return null;
      if (!Number.isFinite(checkpointMetadataRecordBytes(session))) return null;
      const admitted = recoverySnapshotReferences(readOnlyKnownLayers(record, session), withDepth);
      if (!admitted || admitted.mode === 'legacy-tiles') return null;
      return admitted.mode === 'empty' ? [] : admitted.specs;
    });
    if (!capturedResources) return null;
    const session = withoutUnknownLayers(await normalizeStoredTiledSession(capturedResources.record.payload as StoredTiledSession));
    if (!Number.isFinite(checkpointMetadataRecordBytes(session)) || !(await verifyLegacyOfferMatch(legacyOffer, session))) {
      releaseResourceSnapshot(capturedResources);
      return null;
    }
    capturedResources.record.payload = null;

    const specsByResourceId = new Map<string, RecoveryResourceReadSpec>();
    const refCountByHash = new Map<string, number>();
    const initialRefCountByHash = new Map<string, number>();
    const addHashOccurrence = (hash: string) => {
      const nextCount = (refCountByHash.get(hash) ?? 0) + 1;
      refCountByHash.set(hash, nextCount);
      initialRefCountByHash.set(hash, nextCount);
    };
    for (const spec of capturedResources.specs) {
      specsByResourceId.set(spec.resourceId, spec);
      if (spec.contentHash !== undefined) {
        addHashOccurrence(spec.contentHash);
      } else if (spec.tiles !== undefined) {
        for (const tile of spec.tiles) {
          addHashOccurrence(tile.contentHash);
        }
      }
    }

    const resourcesByHash = capturedResources.resourcesByHash;
    const eagerDecodedByHash = new Map<string, { format: RecoveryPixelResourceFormat; width: number; height: number; data: Uint8Array }>();

    let uniqueRawBytes = 0;
    for (const stored of resourcesByHash.values()) {
      uniqueRawBytes += stored.rawByteLength;
    }
    if (uniqueRawBytes > 0 && uniqueRawBytes <= EAGER_SNAPSHOT_DECODE_MAX_RAW_BYTES) {
      for (const [hash, stored] of resourcesByHash) {
        const decoded = decodeVerifiedRecoveryResourceSync(tileStore, stored);
        if (!decoded) {
          eagerDecodedByHash.clear();
          resourcesByHash.clear();
          return null;
        }
        eagerDecodedByHash.set(hash, decoded);
      }
      resourcesByHash.clear();
    }

    const decrementHashCount = (hash: string, count = 1): number => {
      const nextCount = (refCountByHash.get(hash) ?? count) - count;
      if (nextCount <= 0) {
        refCountByHash.delete(hash);
        return 0;
      }
      refCountByHash.set(hash, nextCount);
      return nextCount;
    };

    const matchSpec = (reference: RecoveryTileReference): RecoveryResourceReadSpec | null => {
      const spec = specsByResourceId.get(reference.resourceId);
      if (!spec || reference.width !== spec.width || reference.height !== spec.height) {
        return null;
      }
      if (spec.tiles !== undefined) {
        if (
          reference.contentHash !== undefined
          || !Array.isArray(reference.tiles)
          || reference.tileSize !== spec.tileSize
          || reference.tiles.length !== spec.tiles.length
        ) {
          return null;
        }
        for (let index = 0; index < spec.tiles.length; index += 1) {
          const wanted = spec.tiles[index]!;
          const actual = reference.tiles[index]!;
          if (
            actual.column !== wanted.column
            || actual.row !== wanted.row
            || actual.width !== wanted.width
            || actual.height !== wanted.height
            || actual.contentHash !== wanted.contentHash
          ) {
            return null;
          }
        }
      } else if (
        reference.tiles !== undefined
        || reference.tileSize !== DEFAULT_TILE_SIZE
        || (reference.contentHash !== undefined && reference.contentHash !== spec.contentHash)
      ) {
        return null;
      }
      specsByResourceId.delete(reference.resourceId);
      return spec;
    };

    const takeHashSync = (
      hash: string,
      occurrences: number,
      cloneShared: boolean,
    ): { format: RecoveryPixelResourceFormat; width: number; height: number; data: Uint8Array } | null => {
      const remainingAfter = decrementHashCount(hash, occurrences);
      const eager = eagerDecodedByHash.get(hash);
      if (eager) {
        if (remainingAfter === 0) {
          eagerDecodedByHash.delete(hash);
          return eager;
        }
        return cloneShared ? { ...eager, data: eager.data.slice() } : eager;
      }
      const stored = resourcesByHash.get(hash);
      if (!stored) return null;
      if (remainingAfter === 0) resourcesByHash.delete(hash);
      return decodeVerifiedRecoveryResourceSync(tileStore, stored);
    };

    const takeHashAsync = async (
      hash: string,
      occurrences: number,
      cloneShared: boolean,
    ): Promise<{ format: RecoveryPixelResourceFormat; width: number; height: number; data: Uint8Array } | null> => {
      const remainingAfter = decrementHashCount(hash, occurrences);
      const eager = eagerDecodedByHash.get(hash);
      if (eager) {
        if (remainingAfter === 0) {
          eagerDecodedByHash.delete(hash);
          return eager;
        }
        return cloneShared ? { ...eager, data: eager.data.slice() } : eager;
      }
      const stored = resourcesByHash.get(hash);
      if (!stored) return null;
      if (remainingAfter === 0) {
        resourcesByHash.delete(hash);
      }
      // Only transfer ownership when no sibling spec in the snapshot shares this hash:
      // concurrent decodes of shared hashes must never detach a sibling's backing buffer.
      const soleOwner = (initialRefCountByHash.get(hash) ?? 0) === occurrences;
      return decodeVerifiedRecoveryResource(tileStore, stored, remainingAfter === 0 && soleOwner);
    };

    const groupTilesByHash = (
      tiles: readonly RecoveryResourceTileReadSpec[],
    ): Array<{ hash: string; tiles: RecoveryResourceTileReadSpec[] }> => {
      const byHash = new Map<string, RecoveryResourceTileReadSpec[]>();
      for (const tile of tiles) {
        let group = byHash.get(tile.contentHash);
        if (!group) {
          group = [];
          byHash.set(tile.contentHash, group);
        }
        group.push(tile);
      }
      return [...byHash.entries()].map(([hash, groupedTiles]) => ({ hash, tiles: groupedTiles }));
    };

    const takeRawSync = (reference: RecoveryTileReference): { format: RecoveryPixelResourceFormat; width: number; height: number; data: Uint8Array } | null => {
      const spec = matchSpec(reference);
      if (!spec) return null;
      if (spec.contentHash !== undefined) {
        return takeHashSync(spec.contentHash, 1, true);
      }
      if (!spec.tiles || !spec.tileSize || spec.format !== 'rgba8') return null;
      const target = new Uint8Array(spec.width * spec.height * 4);
      const groups = groupTilesByHash(spec.tiles);
      for (const group of groups) {
        const decoded = takeHashSync(group.hash, group.tiles.length, false);
        if (!decoded || decoded.format !== 'rgba8') return null;
        for (const tile of group.tiles) {
          if (decoded.width !== tile.width || decoded.height !== tile.height) return null;
          blitRgbaTiles(
            [{ column: tile.column, row: tile.row, width: tile.width, height: tile.height, data: decoded.data }],
            spec.width,
            spec.height,
            spec.tileSize,
            target,
          );
        }
      }
      return { format: 'rgba8', width: spec.width, height: spec.height, data: target };
    };

    const takeRawAsync = async (reference: RecoveryTileReference): Promise<{ format: RecoveryPixelResourceFormat; width: number; height: number; data: Uint8Array } | null> => {
      const spec = matchSpec(reference);
      if (!spec) return null;
      if (spec.contentHash !== undefined) {
        return takeHashAsync(spec.contentHash, 1, true);
      }
      if (!spec.tiles || !spec.tileSize || spec.format !== 'rgba8') return null;
      const target = new Uint8Array(spec.width * spec.height * 4);
      const groups = groupTilesByHash(spec.tiles);
      const concurrency = Math.min(getRecoveryResourcePoolSize(), groups.length);
      let nextIndex = 0;
      let failed = false;
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (!failed && nextIndex < groups.length) {
            const group = groups[nextIndex]!;
            nextIndex += 1;
            const decoded = await takeHashAsync(group.hash, group.tiles.length, false);
            if (!decoded || decoded.format !== 'rgba8') {
              failed = true;
              return;
            }
            for (const tile of group.tiles) {
              if (decoded.width !== tile.width || decoded.height !== tile.height) {
                failed = true;
                return;
              }
              blitRgbaTiles(
                [{ column: tile.column, row: tile.row, width: tile.width, height: tile.height, data: decoded.data }],
                spec.width,
                spec.height,
                spec.tileSize!,
                target,
              );
            }
          }
        }),
      );
      if (failed) return null;
      return { format: 'rgba8', width: spec.width, height: spec.height, data: target };
    };

    return Object.freeze({
      [tiledRecoverySnapshotBrand]: true as const,
      [consumeRecoveryPixelsAsyncBrand]: async (reference: RecoveryTileReference): Promise<RecoveryReadbackPixels | null> => {
        const raw = await takeRawAsync(reference);
        if (!raw) return null;
        return {
          data: raw.format === 'mask8' ? expandMask8ToRgba8(raw.data) : raw.data,
          height: raw.height,
          width: raw.width,
        };
      },
      [consumeRecoveryMaskFloat32Brand]: async (reference: RecoveryTileReference): Promise<RecoveryMaskFloat32Pixels | null> => {
        const raw = await takeRawAsync(reference);
        if (!raw) return null;
        return {
          data: raw.format === 'mask8'
            ? mask8ToFloat32(raw.data)
            : rgba8MaskToFloat32(raw.data, raw.width, raw.height),
          height: raw.height,
          width: raw.width,
        };
      },
      session,
      globalInventoryBudget: 'unassessed' as const,
      consume(reference: RecoveryTileReference): RecoveryReadbackPixels | null {
        const raw = takeRawSync(reference);
        if (!raw) return null;
        return {
          data: raw.format === 'mask8' ? expandMask8ToRgba8(raw.data) : raw.data,
          height: raw.height,
          width: raw.width,
        };
      },
      release() {
        specsByResourceId.clear();
        refCountByHash.clear();
        eagerDecodedByHash.clear();
        resourcesByHash.clear();
      },
    });
  } catch {
    if (capturedTiles) releaseTileSnapshot(capturedTiles);
    if (capturedResources) releaseResourceSnapshot(capturedResources);
    return null;
  }
}

/** Consumes detached admitted bytes once; this accessor never rereads storage. */
export async function loadTiledRecoveryPixels(
  snapshot: TiledRecoverySnapshot,
  reference: RecoveryTileReference,
): Promise<RecoveryReadbackPixels | null> {
  if (snapshot?.[tiledRecoverySnapshotBrand] !== true) return null;
  try { return await snapshot[consumeRecoveryPixelsAsyncBrand](reference); }
  catch { return null; }
}

/** A layer's stored 16-bit values as the renderer takes them, or null when they cannot be read. */
export async function loadTiledRecoveryDepth(
  snapshot: TiledRecoverySnapshot,
  reference: RecoveryTileReference,
): Promise<{ readonly format: 'rgba16f-linear'; readonly width: number; readonly height: number; readonly data: Uint16Array } | null> {
  const stored = await loadTiledRecoveryPixels(snapshot, reference);
  if (!stored || stored.width % 2 !== 0) return null;
  const bytes = stored.data.byteOffset % 2 === 0 ? stored.data : stored.data.slice();
  return { format: 'rgba16f-linear', width: stored.width / 2, height: stored.height, data: new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2) };
}

/** Consumes an 8-bit or legacy RGBA8 mask resource directly into Float32 coverage. */
export async function loadTiledRecoveryMaskFloat32(
  snapshot: TiledRecoverySnapshot,
  reference: RecoveryTileReference,
): Promise<RecoveryMaskFloat32Pixels | null> {
  if (snapshot?.[tiledRecoverySnapshotBrand] !== true) return null;
  try { return await snapshot[consumeRecoveryMaskFloat32Brand](reference); }
  catch { return null; }
}

/** What is stored for one mask. A failed or damaged read is `unreadable`, never taken for a mask that is not there. */
export type RecoveryMaskAnswer = {
  readonly documentRevision: number | undefined;
  /** `readMaskGeometry` when the mask was captured; undefined when this page did not capture it. */
  readonly geometry: string | undefined;
} & ({ readonly kind: 'recovered'; readonly mask: RecoveryMaskFloat32Pixels } | { readonly kind: 'unreadable' });

function storedMaskOf(session: StoredTiledSession, layerId: string): Pick<RecoveryUnreadMask, 'mask' | 'documentRevision'> | null {
  const unread = unreadMasksOf(session).find(entry => entry.layerId === layerId);
  if (unread) return unread;
  const mask = session.layerResources.find(entry => entry.layerId === layerId)?.mask;
  return mask ? { mask, documentRevision: session.document.revision } : null;
}

function unreadMasksOf(session: StoredTiledSession): readonly RecoveryUnreadMask[] {
  return Array.isArray(session.unreadMasks) ? session.unreadMasks.filter(entry => isTileReference(entry?.mask)) : [];
}

async function readStoredMask({ contentHash, width, height }: RecoveryTileReference): Promise<RecoveryMaskFloat32Pixels | 'missing' | null> {
  if (!contentHash) return null;
  try {
    const stored = await tileStore.loadRecoveryResource(contentHash);
    if (stored === 'missing') return stored;
    const raw = stored && await decodeVerifiedRecoveryResource(tileStore, stored, true);
    if (!raw || raw.width !== width || raw.height !== height) return null;
    return { width, height, data: raw.format === 'mask8' ? mask8ToFloat32(raw.data) : rgba8MaskToFloat32(raw.data, width, height) };
  } catch { return null; }
}

/**
 * One answer per layer whose mask the tab's checkpoint names, at the size the layer still has. A layer is
 * absent from the result only when the checkpoint is known not to hold its mask. Throws when the checkpoint
 * itself cannot be read. Runs in the mutation queue, so no save can replace the checkpoint halfway.
 */
export async function loadRecoveryLayerMasks(
  tabId: string,
  documentId: string,
  layers: readonly Layer[],
): Promise<ReadonlyMap<string, RecoveryMaskAnswer>> {
  const answers = new Map<string, RecoveryMaskAnswer>();
  if (!idbAvailable()) return answers;
  return enqueueRecoveryMutation(async () => {
    const record = await tileStore.loadDocument<unknown>(recoveryTileDocumentId(tabId));
    const session = record ? tiledSessionFromRecord(record) : null;
    if (!session || session.document.id !== documentId) return answers;
    const capture = lastSavedDocumentByTab.get(tabId);
    for (const layer of layers) {
      const stored = storedMaskOf(session, layer.id);
      const size = layerSourceSize(layer);
      if (!stored || stored.mask.width !== size.w || stored.mask.height !== size.h) continue;
      const facts = {
        documentRevision: stored.documentRevision,
        geometry: capture && capture.checkpointId === session.checkpointId ? capture.maskGeometry.get(layer.id) : undefined,
      };
      const mask = await readStoredMask(stored.mask);
      if (mask === 'missing') continue;
      answers.set(layer.id, mask ? { kind: 'recovered', mask, ...facts } : { kind: 'unreadable', ...facts });
    }
    return answers;
  });
}

/** Tries the masks a checkpoint kept by reference once more, for a restore. Null when one still cannot be read. */
export async function loadUnreadRecoveryMasks(
  session: StoredTiledSession,
): Promise<ReadonlyArray<RecoveryUnreadMask & { readonly pixels: RecoveryMaskFloat32Pixels | 'missing' | null }>> {
  const masks = [];
  for (const entry of unreadMasksOf(session)) masks.push({ ...entry, pixels: await readStoredMask(entry.mask) });
  return masks;
}

// ── 5. Exact cleanup ─────────────────────────────────────────

/**
 * One attempt, then one retry. A discard is the user asking for their own pixels
 * to be gone and nothing in the app ever revisits one — this is the single
 * deletion path and every caller fires it as `void` — so without the retry a
 * single aborted IndexedDB transaction is final. An abort raised by a concurrent
 * transaction is the common transient and clears on the next try; a second
 * failure is reported rather than retried further, because the queue this runs
 * on is shared with every other tab's checkpoint.
 */
async function deleteWithOneRetry(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch {
    try {
      await work();
      return true;
    } catch {
      return false;
    }
  }
}

async function hasRetainedLegacyRecovery(tabId: string): Promise<boolean> {
  const value = await runStore<unknown>('readonly', (store) => store.get(tabId));
  return isLegacyStoredSession(value);
}

/** Captures the exact tiled checkpoint a completed action is allowed to remove. */
export async function captureRecoveryCheckpointWitness(tabId = KEY): Promise<RecoveryCheckpointWitness | null> {
  if (!idbAvailable()) return null;

  try {
    await recoveryMutationQueue;
    const tileDocumentId = recoveryTileDocumentId(tabId);
    const record = await tileStore.loadDocument<unknown>(tileDocumentId);
    const session = record ? tiledSessionFromRecord(record) : null;
    if (!session?.checkpointId || session.tabId !== tabId || session.tileDocumentId !== tileDocumentId) return null;
    return { checkpointId: session.checkpointId, tabId, tileDocumentId };
  } catch {
    return null;
  }
}

/**
 * Deletes only the checkpoint named by a previously captured witness. Reviewed
 * deletion also checks admission inside the transaction; neither path adopts a newer autosave.
 */
export function clearRecoverySessionIfCurrent(
  witness: RecoveryCheckpointWitness,
): Promise<RecoveryCheckpointCleanupResult>;
export function clearRecoverySessionIfCurrent(
  witness: RecoveryCheckpointWitness,
  admit: () => boolean,
): Promise<ReviewedRecoveryDeletionResult>;
export async function clearRecoverySessionIfCurrent(
  witness: RecoveryCheckpointWitness,
  admit?: () => boolean,
): Promise<ReviewedRecoveryDeletionResult> {
  if (!idbAvailable()) return admit ? 'failed' : 'cleared';

  try {
    return await enqueueRecoveryMutation(async () => {
      if (admit) {
        if (!witness.checkpointId || witness.tileDocumentId !== recoveryTileDocumentId(witness.tabId)) return 'failed';
        if (!admit()) return 'protected';
        const locks = ambientRecoveryLockManager();
        if (locks && await recoverySessionHeldElsewhere(witness.tabId, locks)) return 'protected';
      }
      let cleared = false;
      let protectedAtDecision = false;
      try {
        cleared = await tileStore.deleteDocumentIf(witness.tileDocumentId, (record) => {
          // The queue and transaction reads yield; admission belongs at the synchronous decision.
          if (admit && !admit()) {
            protectedAtDecision = true;
            return false;
          }
          if (admit) return record.documentId === witness.tileDocumentId && storedCheckpointId(record) === witness.checkpointId;
          const session = tiledSessionFromRecord(record);
          return session?.checkpointId === witness.checkpointId
            && session.tabId === witness.tabId
            && session.tileDocumentId === witness.tileDocumentId;
        });
      } catch {
        return 'failed';
      }
      if (admit) {
        if (protectedAtDecision) return 'protected';
        if (!cleared) return 'superseded';
        // Transaction completion proves this exact deletion even if the bookkeeping read fails.
        try {
          const remains = await tileStore.loadDocument<unknown>(witness.tileDocumentId) !== null;
          if (!remains && admit()) {
            lastSavedDocumentByTab.delete(witness.tabId);
            forgetAutosaveTab(witness.tabId);
            releaseRecoverySessionOwnerLock(witness.tabId);
          }
        } catch { /* Keep ownership metadata when its current storage state is unknown. */ }
        return 'cleared';
      }
      const tiledRemains = await tileStore.loadDocument<unknown>(recoveryTileDocumentId(witness.tabId)) !== null;
      if (tiledRemains) return 'superseded';
      lastSavedDocumentByTab.delete(witness.tabId);
      forgetAutosaveTab(witness.tabId);
      releaseRecoverySessionOwnerLock(witness.tabId);
      return cleared ? 'cleared' : 'superseded';
    });
  } catch {
    return 'failed';
  }
}

/**
 * Captures and clears a checkpoint under one recovery-mutation turn. Callers
 * retain the returned witness only for a retry; a retry never recaptures a
 * newer checkpoint.
 */
export async function cleanupRecoveryCheckpoint(
  tabId = KEY,
  previousWitness: RecoveryCheckpointWitness | null = null,
  /** Checked at the delete's own decision point; false keeps the checkpoint (`superseded`). */
  admit?: () => boolean,
): Promise<RecoveryCheckpointCleanupAttempt> {
  if (recoveryCopyIsHeld(tabId)) return { outcome: 'superseded', witness: previousWitness };
  if (!idbAvailable()) return { outcome: 'cleared', witness: null };

  try {
    return await enqueueRecoveryMutation(async () => {
      if (recoveryCopyIsHeld(tabId)) return { outcome: 'superseded', witness: previousWitness };
      let witness = previousWitness;
      const tileDocumentId = recoveryTileDocumentId(tabId);
      const initialRecord = witness ? null : await tileStore.loadDocument<unknown>(tileDocumentId);
      const initialSession = initialRecord ? tiledSessionFromRecord(initialRecord) : null;
      const legacyRetained = await hasRetainedLegacyRecovery(tabId);
      // Asked again at the delete itself: the tab's file may have been lost during the reads above.
      const admitted = () => !recoveryCopyIsHeld(tabId) && (!admit || admit());
      if (!witness && initialSession?.checkpointId) {
        witness = { checkpointId: initialSession.checkpointId, tabId, tileDocumentId };
      }
      if (!admitted()) return { outcome: 'superseded', witness };
      let cleared = false;
      try {
        if (witness) {
          cleared = await tileStore.deleteDocumentIf(witness.tileDocumentId, (record) => {
            const session = tiledSessionFromRecord(record);
            return session?.checkpointId === witness!.checkpointId
              && session.tabId === witness!.tabId
              && session.tileDocumentId === witness!.tileDocumentId
              // What this version could not bring back exists only here, so no restore, save or close may take it along.
              && !isNewerRecoveryRecord(record) && withoutUnknownLayers(session) === session
              && admitted();
          });
        }
      } catch {
        return { outcome: 'failed', witness };
      }
      let tiledRemains: boolean;
      try {
        tiledRemains = (await tileStore.loadDocument<unknown>(tileDocumentId)) !== null;
      } catch {
        return { outcome: 'failed', witness: null };
      }
      if (tiledRemains) return { outcome: witness && !cleared ? 'superseded' : 'failed', witness: witness && !cleared ? witness : null };
      if (admitted()) {
        // The tiled checkpoint is gone, so its live protection state must not
        // linger merely because a separately retained compatibility archive needs
        // an explicit recovery-dialog decision.
        lastSavedDocumentByTab.delete(tabId);
        forgetAutosaveTab(tabId);
        releaseRecoverySessionOwnerLock(tabId);
      }
      if (legacyRetained || (!cleared && initialSession)) return { outcome: 'failed', witness: null };
      if (!cleared && !initialSession) return { outcome: 'superseded', witness: null };
      return { outcome: 'cleared', witness: null };
    });
  } catch {
    return { outcome: 'failed', witness: previousWitness };
  }
}

/**
 * Deletes a tab's crash checkpoint — both the legacy archive record and the
 * tiled document with every layer's source pixels.
 *
 * Returns `false` when stored checkpoint data may still exist — the result is the
 * point. Swallow the settled rejections instead and a failed tile-store delete
 * leaves a complete checkpoint on disk while the caller, and the recovery list
 * the user has just discarded from, report it gone. Callers may ignore the
 * result (recovery must never block the editing flow); it must still be knowable.
 */
export async function clearRecoverySession(tabId = KEY): Promise<boolean> {
  if (recoveryCopyIsHeld(tabId)) return false;
  clearGenerationByTab.set(tabId, tabClearGeneration(tabId) + 1);
  dropCarriedCapture(tabId);
  // A clean or closed tab has nothing left to protect, so its last checkpoint
  // outcome stops describing anything the user needs to see.
  forgetAutosaveTab(tabId);

  if (!idbAvailable()) {
    // No IndexedDB means nothing was ever stored, so nothing survives.
    releaseRecoverySessionOwnerLock(tabId);
    return true;
  }

  try {
    return await enqueueRecoveryMutation(async () => {
      if (recoveryCopyIsHeld(tabId)) return false;
      lastSavedDocumentByTab.delete(tabId);
      const [legacyCleared, tilesCleared] = await Promise.all([
        deleteWithOneRetry(() => runStore('readwrite', (store) => store.delete(tabId))),
        deleteWithOneRetry(() => tileStore.deleteDocument(recoveryTileDocumentId(tabId))),
      ]);
      // Release only after the queued delete has really run; if a hold kept the copy, the lock stays held.
      // A failed unheld delete still releases so a closed tab does not hold its lock forever.
      if ((legacyCleared && tilesCleared) || !recoveryCopyIsHeld(tabId)) {
        releaseRecoverySessionOwnerLock(tabId);
      }
      return legacyCleared && tilesCleared;
    });
  } catch {
    /* best-effort cleanup: never surface storage errors to the editing flow */
    if (!recoveryCopyIsHeld(tabId)) releaseRecoverySessionOwnerLock(tabId);
    return false;
  }
}

// ── 6. Presentation and codecs ─────────────────────────────────────────

/** Human summary of a recoverable session, e.g. "Untitled · 1600 × 1000 · 7 layers". */
export function recoverySummary(meta: SessionRecoveryMeta): string {
  const name = meta.name.trim() || 'Untitled';
  const layers = countNoun(meta.layerCount, 'layer');

  return name + ' · ' + meta.width.toString() + ' × ' + meta.height.toString() + ' · ' + layers;
}

/** How long ago a copy was saved, as it reads inside a sentence: "just now", "3 min ago", "yesterday", "Dec 3". */
export function recoveryAgeLabel(savedAt: number, now: number): string {
  return whenFragment(whenText(savedAt, now));
}

function emptySaveResult(status: TiledRecoverySaveStatus): TiledRecoverySaveResult {
  return {
    estimatedBytes: 0,
    status,
    unchangedTiles: 0,
    writtenTiles: 0,
    writtenBytes: 0,
    reusedResources: 0,
    writtenResources: 0,
    collectedResources: 0,
  };
}

function cloneViewport(viewport: SavedViewport): SavedViewport {
  return { panX: viewport.panX, panY: viewport.panY, zoom: viewport.zoom, ...(viewport.fit === true ? { fit: true } : {}) };
}

function cloneDocumentMetadata(document: Document): RecoveryDocumentMetadata {
  return {
    ...document,
    colorSettings: {
      ...document.colorSettings,
      sourceProfile: { ...document.colorSettings.sourceProfile },
    },
    embeddedColorProfile: document.embeddedColorProfile?.slice() ?? null,
    guides: document.guides.map((guide) => ({ ...guide })),
    annotations: document.annotations.map((annotation) => ({ ...annotation })),
    layers: document.layers.map((layer) => ({
      ...layer,
      offset: { ...layer.offset },
      sourceSize: { ...layer.sourceSize },
      size: { ...layer.size },
      effects: layer.effects.map((effect) => ({ ...effect, params: { ...effect.params } })),
      styles: layer.styles.map((style) => ({ ...style, params: { ...style.params } })),
      // Deep-clone, not a shallow spread: `runs` is an array, and sharing it
      // with the live document would let post-checkpoint edits mutate the
      // "saved" state, so the record would stop describing the moment it claims.
      ...(layer.text ? { text: cloneTextContent(layer.text) } : {}),
      ...(layer.sourceProvenance ? {
        sourceProvenance: {
          ...layer.sourceProvenance,
          original: {
            ...layer.sourceProvenance.original,
            fingerprint: layer.sourceProvenance.original.fingerprint
              ? { ...layer.sourceProvenance.original.fingerprint }
              : null,
          },
          capabilities: { ...layer.sourceProvenance.capabilities },
        },
      } : {}),
    })),
    lutAssets: cloneLutAssets(document.lutAssets),
    originalEmbeddedSources: cloneEmbeddedSources(document.originalEmbeddedSources),
    selection: document.selection
      ? {
          bounds: document.selection.bounds ? { ...document.selection.bounds } : null,
          feather: document.selection.feather,
          height: document.selection.height,
          width: document.selection.width,
        }
      : null,
  };
}

function buildLayerReferences(document: Document): RecoveryLayerTileReferences[] {
  return document.layers.map((layer) => {
    const size = layerSourceSize(layer);
    return {
      layerId: layer.id,
      source: layer.type === 'raster'
        ? createTileReference(layerSourceResourceId(layer.id), size.w, size.h)
        : null,
      mask: layer.hasMask
        ? createTileReference(layerMaskResourceId(layer.id), size.w, size.h)
        : null,
    };
  });
}

function createTileReference(
  resourceId: string,
  width: number,
  height: number,
  resourceMeta?: { contentHash: string; format: RecoveryPixelResourceFormat; byteLength?: number },
): RecoveryTileReference {
  if (!resourceMeta) {
    return { height, resourceId, tileSize: DEFAULT_TILE_SIZE, width };
  }
  return {
    height,
    resourceId,
    tileSize: DEFAULT_TILE_SIZE,
    width,
    contentHash: resourceMeta.contentHash,
    format: resourceMeta.format,
    ...(resourceMeta.byteLength !== undefined ? { byteLength: resourceMeta.byteLength } : {}),
  };
}

function cloneRetainedReference(reference: RecoveryTileReference): RecoveryTileReference {
  return reference.tiles
    ? { ...reference, tiles: reference.tiles.map((tile) => ({ ...tile })) }
    : { ...reference };
}

function hasRetainableCommittedResource(
  reference: RecoveryTileReference | null | undefined,
  resourceId: string,
  width: number,
  height: number,
  knownHashes: ReadonlySet<string>,
): reference is RecoveryTileReference & { format: RecoveryPixelResourceFormat } {
  if (!reference || reference.resourceId !== resourceId || reference.width !== width || reference.height !== height) {
    return false;
  }
  if (isTiledCasReference(reference)) {
    return hasValidTiledCasGrid(width, height, reference.tileSize, reference.tiles)
      && reference.tiles.every((tile) => knownHashes.has(tile.contentHash));
  }
  return Boolean(
    reference.tiles === undefined
    && reference.tileSize === DEFAULT_TILE_SIZE
    && typeof reference.contentHash === 'string'
    && reference.contentHash.length > 0
    && (reference.format === 'rgba8' || reference.format === 'mask8')
    && knownHashes.has(reference.contentHash),
  );
}

function documentDimensionsHoldable(document: Document): boolean {
  if (!validRecoveryResourceDimensions(document.width, document.height)) {
    return false;
  }
  for (const layer of document.layers) {
    if (layer.type === 'raster' || layer.hasMask) {
      const size = layerSourceSize(layer);
      if (!validRecoveryResourceDimensions(size.w, size.h)) {
        return false;
      }
    }
  }
  if (document.selection && !validRecoveryResourceDimensions(document.selection.width, document.selection.height)) {
    return false;
  }
  return true;
}

function addReferenceHashes(reference: RecoveryTileReference | null | undefined, hashes: Set<string>): void {
  if (!reference) return;
  if (reference.contentHash) hashes.add(reference.contentHash);
  if (reference.tiles) {
    for (const tile of reference.tiles) {
      if (tile.contentHash) hashes.add(tile.contentHash);
    }
  }
}

function collectDeepResourceHashes(session: StoredTiledSession): string[] {
  const hashes = new Set<string>();
  for (const entry of session.layerResources) addReferenceHashes(entry.deepSource, hashes);
  return [...hashes];
}

/** What the record lists, and every reader checks it by. The 16-bit copies are left out: a reader that expects no such list refuses the photo. */
function collectSessionResourceHashes(session: StoredTiledSession): string[] {
  const hashes = new Set<string>();
  for (const entry of session.layerResources) {
    addReferenceHashes(entry.source, hashes);
    addReferenceHashes(entry.mask, hashes);
  }
  addReferenceHashes(session.selectionResource, hashes);
  return [...hashes];
}

function sessionHasCorruptResource(session: StoredTiledSession): boolean {
  for (const hash of collectSessionResourceHashes(session)) if (tileStore.isResourceCorrupt(hash)) return true;
  for (const hash of collectDeepResourceHashes(session)) if (tileStore.isResourceCorrupt(hash)) return true;
  return unreadMasksOf(session).some(({ mask }) => Boolean(mask.contentHash && tileStore.isResourceCorrupt(mask.contentHash)));
}

async function captureContentAddressedResources({
  document,
  savedAt,
  tabId,
  turn,
  readLayerPixels,
  readLayerPixelsRegion,
  readLayerDeepPixels,
  readMaskPixels,
  readLayerPixelRevision,
  readLayerDirtyRect,
  readMaskPixelRevision,
  transferReadbackBuffers,
  committedState,
  knownHashes,
}: {
  document: Document;
  savedAt: number;
  tabId: string;
  turn: Pick<SaveTiledRecoverySessionOptions, 'isCurrent' | 'isStillWanted' | 'mayReadNextLayer' | 'onPixelsRead'>;
  readLayerPixels: (layer: Layer) => RecoveryReadbackPixels | null | Promise<RecoveryReadbackPixels | null>;
  readLayerPixelsRegion?: (
    layer: Layer,
    rect: PixelRect,
  ) => RecoveryReadbackPixels | null | Promise<RecoveryReadbackPixels | null>;
  readLayerDeepPixels?: SaveTiledRecoverySessionOptions['readLayerDeepPixels'];
  readMaskPixels: (layer: Layer) => RecoveryReadbackPixels | null | Promise<RecoveryReadbackPixels | null>;
  readLayerPixelRevision?: (layer: Layer) => string | null;
  readLayerDirtyRect?: (layer: Layer, previousRevision: string) => PixelRect | null;
  readMaskPixelRevision?: (layer: Layer) => string | null;
  transferReadbackBuffers: boolean;
  committedState: { previousSession: StoredTiledSession; state: SavedTabResourceState } | null;
  knownHashes: Set<string>;
}): Promise<{
  superseded: boolean;
  layerResources: RecoveryLayerTileReferences[];
  selectionResource: RecoveryTileReference | null;
  resourceIds: string[];
  pendingWrites: Map<string, StoredRecoveryResourceRecord>;
  reusedRepairSources: Map<string, ResourceRepairPixelInput>;
  reusedResources: number;
  layerSourceRevisions: Map<string, string>;
  layerMaskRevisions: Map<string, string>;
}> {
  const layerResources: RecoveryLayerTileReferences[] = [];
  const resourceIds: string[] = [];
  const pendingWrites = new Map<string, StoredRecoveryResourceRecord>();
  const reusedRepairSources = new Map<string, ResourceRepairPixelInput>();
  const layerSourceRevisions = new Map<string, string>();
  const layerMaskRevisions = new Map<string, string>();
  let reusedResources = 0;

  const previousByLayerId = new Map<string, RecoveryLayerTileReferences>(
    committedState
      ? committedState.previousSession.layerResources.map((refs) => [refs.layerId, refs])
      : [],
  );
  const previousTileByteLengths = new Map<string, number>();
  if (committedState) {
    for (const refs of committedState.previousSession.layerResources) {
      for (const tile of [...refs.source?.tiles ?? [], ...refs.deepSource?.tiles ?? []]) {
        if (tile.byteLength !== undefined) previousTileByteLengths.set(tile.contentHash, tile.byteLength);
      }
    }
  }

  const aborted = () => ({
    superseded: true,
    layerResources: [],
    selectionResource: null,
    resourceIds: [],
    pendingWrites: new Map<string, StoredRecoveryResourceRecord>(),
    reusedRepairSources: new Map<string, ResourceRepairPixelInput>(),
    reusedResources: 0,
    layerSourceRevisions: new Map<string, string>(),
    layerMaskRevisions: new Map<string, string>(),
  });

  const storeEncodedBlob = (
    width: number,
    height: number,
    encoded: Awaited<ReturnType<typeof encodeRecoveryPixelResourceAsync>>,
    repairInput?: ResourceRepairPixelInput,
  ): { reused: boolean; byteLength?: number } => {
    if (encoded.alreadyStored || pendingWrites.has(encoded.contentHash)) {
      reusedResources += 1;
      if (repairInput && encoded.alreadyStored && !pendingWrites.has(encoded.contentHash) && !reusedRepairSources.has(encoded.contentHash)) {
        reusedRepairSources.set(encoded.contentHash, repairInput);
      }
      const existingPending = pendingWrites.get(encoded.contentHash);
      const byteLength = existingPending?.byteLength ?? previousTileByteLengths.get(encoded.contentHash);
      return byteLength !== undefined ? { reused: true, byteLength } : { reused: true };
    }
    const compressedBytes = encoded.compressed!;
    const blob = new Blob([
      new Uint8Array(compressedBytes.buffer as ArrayBuffer, compressedBytes.byteOffset, compressedBytes.byteLength),
    ]);
    pendingWrites.set(encoded.contentHash, {
      contentHash: encoded.contentHash,
      format: encoded.format,
      ...(encoded.recordVersion !== undefined ? { recordVersion: encoded.recordVersion } : {}),
      width,
      height,
      rawByteLength: encoded.rawByteLength,
      byteLength: encoded.byteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      data: blob,
      savedAt,
    });
    knownHashes.add(encoded.contentHash);
    return { reused: false, byteLength: encoded.byteLength };
  };

  const recordEncodedResource = (
    resourceId: string,
    width: number,
    height: number,
    encoded: Awaited<ReturnType<typeof encodeRecoveryPixelResourceAsync>>,
    repairInput?: ResourceRepairPixelInput,
  ): RecoveryTileReference => {
    resourceIds.push(resourceId);
    const { byteLength } = storeEncodedBlob(width, height, encoded, repairInput);
    return createTileReference(resourceId, width, height, {
      contentHash: encoded.contentHash,
      format: encoded.format,
      ...(byteLength !== undefined ? { byteLength } : {}),
    });
  };

  const maxInFlight = getRecoveryResourcePoolSize();
  type PendingCaptureSlot =
    | {
        readonly kind: 'reused';
        readonly resourceId: string;
        readonly apply: () => void;
      }
    | {
        readonly kind: 'encode';
        readonly resourceId: string;
        readonly width: number;
        readonly height: number;
        readonly repairInput?: ResourceRepairPixelInput;
        readonly promise: Promise<Awaited<ReturnType<typeof encodeRecoveryPixelResourceAsync>>>;
        readonly apply: (ref: RecoveryTileReference) => void;
      }
    | {
        readonly kind: 'tile-encode';
        readonly column: number;
        readonly row: number;
        readonly width: number;
        readonly height: number;
        readonly repairInput?: ResourceRepairPixelInput;
        readonly promise: Promise<Awaited<ReturnType<typeof encodeRecoveryPixelResourceAsync>>>;
        readonly apply: (entry: RecoveryCasTileEntry) => void;
      }
    | {
        readonly kind: 'finalize-tiled';
        readonly resourceId: string;
        readonly unchangedTileCount: number;
        readonly apply: () => void;
      };
  const pendingSlots: PendingCaptureSlot[] = [];
  let uncommittedEncodes = 0;

  const silencePendingSlots = (): void => {
    for (const slot of pendingSlots) {
      if (slot.kind === 'encode' || slot.kind === 'tile-encode') {
        void slot.promise.catch(() => undefined);
      }
    }
    pendingSlots.length = 0;
    uncommittedEncodes = 0;
  };

  // Every layer's own pixels, their 16-bit values and its mask are one read each.
  const { beginLayer, goesOn, noteRead, release: releaseRenderer } = createRecoveryCaptureTurn({ ...turn,
    reads: document.layers.reduce((count, layer) => count + (layer.type === 'raster' ? (readLayerDeepPixels && deepSourceSize(layer) ? 2 : 1) : 0) + (layer.hasMask ? 1 : 0), 0) });
  const layersRead = new Set<string>();
  /** One layer at least is read each time, so that a capture which is always interrupted still ends one day. */
  let readHere = false;

  const abortCapture = async () => {
    releaseRenderer();
    // What was read is compressed to the end and kept for the next try.
    if (layersRead.size > 0) {
      await drainAllSlots();
      carryCapture({ tabId, writes: pendingWrites, layers: new Map([...layersRead].map((id) => [id, {
        refs: layerResources.find((refs) => refs.layerId === id)!, deep: readLayerDeepPixels !== undefined,
        sourceRevision: layerSourceRevisions.get(id) ?? null, maskRevision: layerMaskRevisions.get(id) ?? null,
      }] as const)) });
    }
    silencePendingSlots();
    return aborted();
  };

  const takeCarried = (layer: Layer, entry: RecoveryLayerTileReferences, sourceRevision: string | null): boolean => {
    const maskRevision = layer.hasMask ? readMaskPixelRevision?.(layer) ?? null : null;
    const kept = carriedLayer(tabId, layer, { deep: readLayerDeepPixels !== undefined, sourceRevision, maskRevision }, knownHashes);
    if (!kept) return false;
    for (const [hash, write] of kept.writes) { pendingWrites.set(hash, write); knownHashes.add(hash); }
    Object.assign(entry, kept.refs);
    for (const reference of kept.references) { resourceIds.push(reference.resourceId); reusedResources += 1; }
    if (sourceRevision !== null) layerSourceRevisions.set(layer.id, sourceRevision);
    if (maskRevision !== null) layerMaskRevisions.set(layer.id, maskRevision);
    return true;
  };

  const commitSlot = async (slot: PendingCaptureSlot): Promise<void> => {
    if (slot.kind === 'reused') {
      resourceIds.push(slot.resourceId);
      reusedResources += 1;
      slot.apply();
      return;
    }
    if (slot.kind === 'finalize-tiled') {
      resourceIds.push(slot.resourceId);
      reusedResources += slot.unchangedTileCount;
      slot.apply();
      return;
    }
    uncommittedEncodes -= 1;
    const encoded = await slot.promise;
    if (slot.kind === 'tile-encode') {
      const { byteLength } = storeEncodedBlob(slot.width, slot.height, encoded, slot.repairInput);
      slot.apply({
        column: slot.column,
        row: slot.row,
        width: slot.width,
        height: slot.height,
        contentHash: encoded.contentHash,
        ...(byteLength !== undefined ? { byteLength } : {}),
      });
      return;
    }
    slot.apply(recordEncodedResource(slot.resourceId, slot.width, slot.height, encoded, slot.repairInput));
  };

  const drainOneEncodeSlot = async (): Promise<void> => {
    while (pendingSlots.length > 0) {
      const slot = pendingSlots.shift()!;
      await commitSlot(slot);
      if (slot.kind === 'encode' || slot.kind === 'tile-encode') return;
    }
  };

  const drainAllSlots = async (): Promise<void> => {
    while (pendingSlots.length > 0) {
      const slot = pendingSlots.shift()!;
      await commitSlot(slot);
    }
  };

  const buildTiledSourceReference = (
    resourceId: string,
    width: number,
    height: number,
    tileSize: number,
    tiles: readonly RecoveryCasTileEntry[],
  ): RecoveryTileReference => {
    let totalBytes = 0;
    let allKnown = true;
    for (const tile of tiles) {
      if (tile.byteLength === undefined) {
        allKnown = false;
        break;
      }
      totalBytes += tile.byteLength;
    }
    return {
      height,
      resourceId,
      tileSize,
      width,
      format: 'rgba8',
      tiles,
      ...(allKnown && totalBytes > 0 ? { byteLength: totalBytes } : {}),
    };
  };

  /**
   * The pixel grids stored for one layer: its 8-bit pixels, and a 16-bit document's own values as a second grid of the
   * same rows with two RGBA8 texels per pixel. Both go through the same tiles, hashes and dirty-rectangle reuse.
   */
  const rasterPlanes = (layer: Layer, entry: RecoveryLayerTileReferences, previousRefs: RecoveryLayerTileReferences | undefined) => {
    if (layer.type !== 'raster') return [];
    const planes = [{
      resourceId: layerSourceResourceId(layer.id),
      size: layerSourceSize(layer),
      previous: previousRefs?.source,
      label: `layer "${layer.name}"`,
      read: () => readLayerPixels(layer),
      readRegion: readLayerPixelsRegion && ((rect: PixelRect) => readLayerPixelsRegion(layer, rect)),
      dirtyRect: (rect: PixelRect | null) => rect,
      store: (reference: RecoveryTileReference): void => { entry.source = reference; },
    }];
    const deepSize = readLayerDeepPixels ? deepSourceSize(layer) : null;
    if (readLayerDeepPixels && deepSize) {
      planes.push({
        resourceId: layerDeepSourceResourceId(layer.id),
        size: deepSize,
        previous: previousRefs?.deepSource,
        label: `16-bit layer "${layer.name}"`,
        read: () => readLayerDeepPixels(layer),
        // Tiles are an even number of texels wide, so every tile starts and ends on a whole pixel.
        readRegion: (rect) => readLayerDeepPixels(layer, { x: rect.x / 2, y: rect.y, w: rect.w / 2, h: rect.h }),
        dirtyRect: (rect) => rect && { x: rect.x * 2, y: rect.y, w: rect.w * 2, h: rect.h },
        store: (reference) => { entry.deepSource = reference; },
      });
    }
    return planes;
  };

  let selectionResource: RecoveryTileReference | null = null;
  try {
    for (const layer of document.layers) {
      const sourceSize = layerSourceSize(layer);
      const previousRefs = previousByLayerId.get(layer.id);
      const layerEntry: RecoveryLayerTileReferences = {
        layerId: layer.id,
        source: null,
        mask: null,
      };
      layerResources.push(layerEntry);

      // Read once, before either grid's pixels, so a later paint can never pass for one both grids already hold.
      const sourceRevision = layer.type === 'raster' ? readLayerPixelRevision?.(layer) ?? null : null;
      const previousSourceRevision = committedState?.state.layerSourceRevisions.get(layer.id);
      const planes = rasterPlanes(layer, layerEntry, previousRefs);
      beginLayer(() => `${readLayerPixelRevision?.(layer)} ${readMaskPixelRevision?.(layer)}`);
      if (takeCarried(layer, layerEntry, sourceRevision)) {
        noteRead(planes.length + (layer.hasMask ? 1 : 0));
        layersRead.add(layer.id);
        continue;
      }
      if (readHere && turn.mayReadNextLayer?.() === false) return abortCapture();
      readHere = true;
      for (const plane of planes) {
        const { resourceId, size: planeSize, previous: previousSource } = plane;
        if (
          sourceRevision !== null
          && previousSourceRevision === sourceRevision
          && hasRetainableCommittedResource(previousSource, resourceId, planeSize.w, planeSize.h, knownHashes)
        ) {
          layerSourceRevisions.set(layer.id, sourceRevision);
          const retained = cloneRetainedReference(previousSource);
          pendingSlots.push({
            kind: 'reused',
            resourceId,
            apply: () => { plane.store(retained); },
          });
          noteRead();
        } else if (planeSize.w * planeSize.h >= RECOVERY_TILED_CAS_MIN_PIXELS) {
          const tileSize = RECOVERY_CAS_TILE_SIZE;
          const allAddresses = tilesForRect(planeSize.w, planeSize.h, { x: 0, y: 0, w: planeSize.w, h: planeSize.h }, tileSize);
          const gridColumns = Math.ceil(planeSize.w / tileSize);
          const canReuseTiledGrid = Boolean(
            previousSource
            && isTiledCasReference(previousSource)
            && previousSource.format === 'rgba8'
            && previousSource.tileSize === tileSize
            && hasRetainableCommittedResource(previousSource, resourceId, planeSize.w, planeSize.h, knownHashes),
          );
          const dirtyRect = canReuseTiledGrid && previousSourceRevision && readLayerDirtyRect
            ? plane.dirtyRect(readLayerDirtyRect(layer, previousSourceRevision))
            : null;

          if (canReuseTiledGrid && dirtyRect !== null) {
            const dirtyAddresses = tilesForRect(planeSize.w, planeSize.h, dirtyRect, tileSize);
            if (dirtyAddresses.length === 0) {
              if (sourceRevision !== null) layerSourceRevisions.set(layer.id, sourceRevision);
              const retained = cloneRetainedReference(previousSource!);
              pendingSlots.push({
                kind: 'reused',
                resourceId,
                apply: () => { plane.store(retained); },
              });
              noteRead();
            } else {
              const nextTiles: RecoveryCasTileEntry[] = previousSource!.tiles!.map((tile) => ({ ...tile }));
              let dirtyRasterTiles = null as RasterTile[] | null;
              let transferTileInput = false;

              if (
                plane.readRegion
                && dirtyAddresses.length <= Math.min(MAX_DIRECT_REGION_TILE_READS, Math.floor(allAddresses.length / 2))
              ) {
                const readTiles: RasterTile[] = [];
                let regionOk = true;
                for (const address of dirtyAddresses) {
                  if (!goesOn()) return abortCapture();
                  const originX = address.column * tileSize;
                  const originY = address.row * tileSize;
                  const tileWidth = Math.min(tileSize, planeSize.w - originX);
                  const tileHeight = Math.min(tileSize, planeSize.h - originY);
                  const regionPixels = await plane.readRegion({
                    x: originX,
                    y: originY,
                    w: tileWidth,
                    h: tileHeight,
                  });
                  if (!goesOn()) return abortCapture();
                  if (
                    !regionPixels
                    || regionPixels.width !== tileWidth
                    || regionPixels.height !== tileHeight
                    || regionPixels.data.byteLength !== tileWidth * tileHeight * 4
                  ) {
                    regionOk = false;
                    break;
                  }
                  readTiles.push({
                    column: address.column,
                    row: address.row,
                    width: tileWidth,
                    height: tileHeight,
                    data: regionPixels.data,
                  });
                }
                if (regionOk) {
                  dirtyRasterTiles = readTiles;
                  transferTileInput = transferReadbackBuffers;
                }
              }

              if (dirtyRasterTiles === null) {
                while (uncommittedEncodes >= maxInFlight) {
                  await drainOneEncodeSlot();
                  if (!goesOn()) return abortCapture();
                }
                if (!goesOn()) return abortCapture();
                const fullPixels = await plane.read();
                if (!goesOn()) return abortCapture();
                assertReadbackMatches(fullPixels, planeSize.w, planeSize.h, plane.label);
                dirtyRasterTiles = extractRgbaTiles(fullPixels.data, planeSize.w, planeSize.h, dirtyAddresses, tileSize);
                transferTileInput = true;
              }

              if (sourceRevision !== null) {
                layerSourceRevisions.set(layer.id, sourceRevision);
              }
              noteRead();
              for (const tile of dirtyRasterTiles) {
                while (uncommittedEncodes >= maxInFlight) {
                  await drainOneEncodeSlot();
                  if (!goesOn()) return abortCapture();
                }
                if (!goesOn()) return abortCapture();
                const gridIndex = tile.row * gridColumns + tile.column;
                const promise = encodeRecoveryPixelResourceAsync({
                  kind: 'rgba8',
                  width: tile.width,
                  height: tile.height,
                  pixels: tile.data,
                  knownHashes,
                  transferInput: transferTileInput,
                });
                promise.catch(() => undefined);
                uncommittedEncodes += 1;
                pendingSlots.push({
                  kind: 'tile-encode',
                  column: tile.column,
                  row: tile.row,
                  width: tile.width,
                  height: tile.height,
                  ...(!transferTileInput ? { repairInput: { kind: 'rgba8', width: tile.width, height: tile.height, pixels: tile.data } } : {}),
                  promise,
                  apply: (entry) => { nextTiles[gridIndex] = entry; },
                });
              }
              pendingSlots.push({
                kind: 'finalize-tiled',
                resourceId,
                unchangedTileCount: allAddresses.length - dirtyAddresses.length,
                apply: () => {
                  plane.store(buildTiledSourceReference(resourceId, planeSize.w, planeSize.h, tileSize, nextTiles));
                },
              });
            }
          } else {
            while (uncommittedEncodes >= maxInFlight) {
              await drainOneEncodeSlot();
              if (!goesOn()) return abortCapture();
            }
            if (!goesOn()) return abortCapture();
            const fullPixels = await plane.read();
            if (!goesOn()) return abortCapture();
            assertReadbackMatches(fullPixels, planeSize.w, planeSize.h, plane.label);
            noteRead();
            if (sourceRevision !== null) {
              layerSourceRevisions.set(layer.id, sourceRevision);
            }
            const extractedTiles = extractRgbaTiles(fullPixels.data, planeSize.w, planeSize.h, allAddresses, tileSize);
            const nextTiles = new Array<RecoveryCasTileEntry>(extractedTiles.length);
            for (let tileIndex = 0; tileIndex < extractedTiles.length; tileIndex += 1) {
              const tile = extractedTiles[tileIndex]!;
              while (uncommittedEncodes >= maxInFlight) {
                await drainOneEncodeSlot();
                if (!goesOn()) return abortCapture();
              }
              if (!goesOn()) return abortCapture();
              const promise = encodeRecoveryPixelResourceAsync({
                kind: 'rgba8',
                width: tile.width,
                height: tile.height,
                pixels: tile.data,
                knownHashes,
                transferInput: true,
              });
              promise.catch(() => undefined);
              uncommittedEncodes += 1;
              pendingSlots.push({
                kind: 'tile-encode',
                column: tile.column,
                row: tile.row,
                width: tile.width,
                height: tile.height,
                promise,
                apply: (entry) => { nextTiles[tileIndex] = entry; },
              });
            }
            pendingSlots.push({
              kind: 'finalize-tiled',
              resourceId,
              unchangedTileCount: 0,
              apply: () => {
                plane.store(buildTiledSourceReference(resourceId, planeSize.w, planeSize.h, tileSize, nextTiles));
              },
            });
          }
        } else {
          while (uncommittedEncodes >= maxInFlight) {
            await drainOneEncodeSlot();
            if (!goesOn()) return abortCapture();
          }
          if (!goesOn()) return abortCapture();
          const pixels = await plane.read();
          if (!goesOn()) return abortCapture();
          assertReadbackMatches(pixels, planeSize.w, planeSize.h, plane.label);
          noteRead();
          if (sourceRevision !== null) {
            layerSourceRevisions.set(layer.id, sourceRevision);
          }
          const promise = encodeRecoveryPixelResourceAsync({
            kind: 'rgba8',
            width: planeSize.w,
            height: planeSize.h,
            pixels: pixels.data,
            knownHashes,
            transferInput: transferReadbackBuffers,
          });
          // Rejections surface in order when the slot is drained; mark handled now so a
          // later encode failing first is not an unhandled rejection.
          promise.catch(() => undefined);
          uncommittedEncodes += 1;
          pendingSlots.push({
            kind: 'encode',
            resourceId,
            width: planeSize.w,
            height: planeSize.h,
            ...(!transferReadbackBuffers ? { repairInput: { kind: 'rgba8', width: planeSize.w, height: planeSize.h, pixels: pixels.data } } : {}),
            promise,
            apply: (ref) => { plane.store(ref); },
          });
        }
      }

      if (layer.hasMask) {
        const resourceId = layerMaskResourceId(layer.id);
        const maskRevision = readMaskPixelRevision?.(layer) ?? null;
        if (
          maskRevision !== null
          && committedState?.state.layerMaskRevisions.get(layer.id) === maskRevision
          && hasRetainableCommittedResource(previousRefs?.mask, resourceId, sourceSize.w, sourceSize.h, knownHashes)
        ) {
          layerMaskRevisions.set(layer.id, maskRevision);
          const retained = { ...previousRefs!.mask! };
          pendingSlots.push({
            kind: 'reused',
            resourceId,
            apply: () => { layerEntry.mask = retained; },
          });
          noteRead();
        } else {
          while (uncommittedEncodes >= maxInFlight) {
            await drainOneEncodeSlot();
            if (!goesOn()) return abortCapture();
          }
          if (!goesOn()) return abortCapture();
          const pixels = await readMaskPixels(layer);
          if (!goesOn()) return abortCapture();
          assertReadbackMatches(pixels, sourceSize.w, sourceSize.h, `mask "${layer.name}"`);
          noteRead();
          if (maskRevision !== null) {
            layerMaskRevisions.set(layer.id, maskRevision);
          }
          const promise = encodeRecoveryPixelResourceAsync({
            kind: 'mask-rgba8',
            width: sourceSize.w,
            height: sourceSize.h,
            pixels: pixels.data,
            knownHashes,
            transferInput: transferReadbackBuffers,
          });
          // Rejections surface in order when the slot is drained; mark handled now so a
          // later encode failing first is not an unhandled rejection.
          promise.catch(() => undefined);
          uncommittedEncodes += 1;
          pendingSlots.push({
            kind: 'encode',
            resourceId,
            width: sourceSize.w,
            height: sourceSize.h,
            ...(!transferReadbackBuffers ? { repairInput: { kind: 'mask-rgba8', width: sourceSize.w, height: sourceSize.h, pixels: pixels.data } } : {}),
            promise,
            apply: (ref) => { layerEntry.mask = ref; },
          });
        }
      }
      layersRead.add(layer.id);
    }

    if (document.selection) {
      const resourceId = selectionResourceId();
      const selWidth = document.selection.width;
      const selHeight = document.selection.height;
      if (
        committedState
        && committedState.state.selectionData?.deref() === document.selection.data
        && committedState.state.selectionWidth === selWidth
        && committedState.state.selectionHeight === selHeight
        && hasRetainableCommittedResource(committedState.previousSession.selectionResource, resourceId, selWidth, selHeight, knownHashes)
      ) {
        const retained = { ...committedState.previousSession.selectionResource };
        pendingSlots.push({
          kind: 'reused',
          resourceId,
          apply: () => { selectionResource = retained; },
        });
      } else {
        while (uncommittedEncodes >= maxInFlight) {
          await drainOneEncodeSlot();
          if (!goesOn()) return abortCapture();
        }
        if (!goesOn()) return abortCapture();
        const mask8 = quantizeSelectionToMask8(selWidth, selHeight, document.selection.data);
        const promise = encodeRecoveryPixelResourceAsync({
          kind: 'mask8',
          width: selWidth,
          height: selHeight,
          pixels: mask8,
          knownHashes,
          transferInput: true,
        });
        // Rejections surface in order when the slot is drained; mark handled now so a
        // later encode failing first is not an unhandled rejection.
        promise.catch(() => undefined);
        uncommittedEncodes += 1;
        pendingSlots.push({
          kind: 'encode',
          resourceId,
          width: selWidth,
          height: selHeight,
          promise,
          apply: (ref) => { selectionResource = ref; },
        });
      }
    }

    await drainAllSlots();
  } catch (error) {
    silencePendingSlots();
    throw error;
  }

  return {
    superseded: false,
    layerResources,
    selectionResource,
    resourceIds,
    pendingWrites,
    reusedRepairSources,
    reusedResources,
    layerSourceRevisions,
    layerMaskRevisions,
  };
}

function assertReadbackMatches(
  pixels: RecoveryReadbackPixels | null,
  width: number,
  height: number,
  label: string,
): asserts pixels is RecoveryReadbackPixels {
  if (!pixels || pixels.width !== width || pixels.height !== height || pixels.data.byteLength !== width * height * 4) {
    throw new Error(`Unable to capture recovery pixels for ${label}.`);
  }
}

export function estimateTiledSessionBytes(session: StoredTiledSession): number {
  let pixelBytes = 0;
  const countedHashes = new Set<string>();

  const countReference = (
    reference: RecoveryTileReference | null,
    options: { singleChannel?: boolean; sparseProcedural?: boolean } = {},
  ): number => {
    if (!reference) return 0;
    if (!validRecoveryResourceDimensions(reference.width, reference.height)) {
      return Number.POSITIVE_INFINITY;
    }
    if (isTiledCasReference(reference)) {
      let bytes = 0;
      const bytesPerPixel = reference.format === 'mask8' || options.singleChannel || options.sparseProcedural ? 1 : 4;
      for (const tile of reference.tiles) {
        if (countedHashes.has(tile.contentHash)) continue;
        countedHashes.add(tile.contentHash);
        bytes += tile.byteLength !== undefined
          ? tile.byteLength
          : tile.width * tile.height * bytesPerPixel;
      }
      return Number.isSafeInteger(bytes) ? bytes : Number.POSITIVE_INFINITY;
    }
    if (reference.contentHash !== undefined) {
      if (countedHashes.has(reference.contentHash)) {
        return 0;
      }
      countedHashes.add(reference.contentHash);
      if (reference.byteLength !== undefined) {
        return reference.byteLength;
      }
      return tileReferenceBytes(reference, {
        singleChannel: reference.format === 'mask8' || options.singleChannel,
        sparseProcedural: options.sparseProcedural,
      });
    }
    return tileReferenceBytes(reference, options);
  };

  for (let index = 0; index < session.layerResources.length; index += 1) {
    const refs = session.layerResources[index]!;
    const layer = Array.isArray(session.document.layers) ? session.document.layers[index] : undefined;
    const sparseProcedural = Boolean(layer && (layer.text !== undefined || layer.vector !== undefined));
    pixelBytes += countReference(refs.source, { sparseProcedural });
    pixelBytes += countReference(refs.deepSource ?? null);
    pixelBytes += countReference(refs.mask, { singleChannel: true });
  }

  for (const { mask } of session.unreadMasks ?? []) pixelBytes += countReference(mask, { singleChannel: true });
  pixelBytes += countReference(session.selectionResource, { singleChannel: true });
  const embeddedProfileBytes = session.document.embeddedColorProfile?.byteLength ?? 0;
  // A record written before LUT assets existed carries no map and no LUT bytes.
  const lutBytes = session.document.lutAssets ? documentLutAssetBytes(session.document.lutAssets) : 0;
  const jsonDocument = { ...session.document, embeddedColorProfile: null };
  const metadataBytes = new TextEncoder().encode(JSON.stringify(
    { ...session, document: jsonDocument },
    (_key, value) => ArrayBuffer.isView(value) ? { byteLength: value.byteLength } : value,
  )).byteLength;

  if (metadataBytes > MAX_RECOVERY_METADATA_BYTES) {
    return Number.POSITIVE_INFINITY;
  }

  const savedSelectionBytes = recoverySavedSelectionsBytes(session.savedSelections ?? []);
  const total = pixelBytes + metadataBytes + embeddedProfileBytes + lutBytes + embeddedSourceBytes(session.document.originalEmbeddedSources) + savedSelectionBytes
    + (session.document.adjustmentAreas ?? []).reduce((sum, area) => sum + area.data.byteLength, 0);
  return Number.isSafeInteger(total) ? total : Number.POSITIVE_INFINITY;
}

function tileReferenceBytes(
  reference: RecoveryTileReference | null,
  options: { singleChannel?: boolean; sparseProcedural?: boolean } = {},
): number {
  if (!reference || !validRecoveryResourceDimensions(reference.width, reference.height)) {
    return reference ? Number.POSITIVE_INFINITY : 0;
  }

  const pixels = reference.width * reference.height;
  if (!Number.isSafeInteger(pixels)) {
    return Number.POSITIVE_INFINITY;
  }

  const bytesPerPixel = options.singleChannel || options.sparseProcedural ? 1 : 4;
  const bytes = pixels * bytesPerPixel;
  return Number.isSafeInteger(bytes) ? bytes : Number.POSITIVE_INFINITY;
}

function tiledSessionFromRecord(record: TileDocumentRecord<unknown>): StoredTiledSession | null {
  const payload = record.payload;

  if (!isStoredTiledSession(payload) || payload.tileDocumentId !== record.documentId || payload.tabId !== record.sessionKey) {
    return null;
  }

  return payload;
}

async function normalizeStoredTiledSession(session: StoredTiledSession): Promise<StoredTiledSession> {
  const originalEmbeddedSources = cloneEmbeddedSources(session.document.originalEmbeddedSources);
  assertEmbeddedSourceBindings(session.document.layers, originalEmbeddedSources);
  return { ...session, document: await normalizeStoredLutDocument({ ...session.document, originalEmbeddedSources }) };
}

function isStoredTiledSession(value: unknown): value is StoredTiledSession {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const record = value as Partial<StoredTiledSession>;
  const document = record.document;
  return record.kind === TILED_PAYLOAD_KIND
    && typeof record.tabId === 'string'
    && record.tabId.length > 0
    && typeof record.tileDocumentId === 'string'
    && typeof record.name === 'string'
    && validDimension(record.width)
    && validDimension(record.height)
    && Number.isInteger(record.layerCount)
    && typeof record.savedAt === 'number'
    && Number.isFinite(record.savedAt)
    && Boolean(document)
    && typeof document?.id === 'string'
    && validDimension(document?.width)
    && validDimension(document?.height)
    && Array.isArray(document?.layers)
    && isRecoveryColorSettings(document?.colorSettings)
    && Array.isArray(record.layerResources)
    && validViewport(record.viewport)
    && record.layerResources.every(isLayerReferences)
    && (record.selectionResource === null || isTileReference(record.selectionResource));
}

/**
 * `colorSettings` predates the tiled-v2 format, so no build has ever written a
 * record without one: its absence means a corrupt clone, and admitting that
 * record would restore a document with undefined colour handling whose own next
 * checkpoint (`cloneDocumentMetadata` spreads `colorSettings.sourceProfile`)
 * throws. Requiring it is only correct *because* it predates the format —
 * a field added after the format shipped must be defaulted by
 * `migrateRecoveryDocumentMetadata` instead, since rejecting one of those would
 * silently destroy every checkpoint written before it existed.
 */
function isRecoveryColorSettings(value: unknown): value is Document['colorSettings'] {
  if (!value || typeof value !== 'object') return false;
  const settings = value as Partial<Document['colorSettings']>;
  return Boolean(settings.sourceProfile) && typeof settings.sourceProfile === 'object';
}

function isLayerReferences(value: unknown): value is RecoveryLayerTileReferences {
  if (!value || typeof value !== 'object') return false;
  const refs = value as Partial<RecoveryLayerTileReferences>;
  return typeof refs.layerId === 'string'
    && (refs.source === null || isTileReference(refs.source))
    && (refs.mask === null || isTileReference(refs.mask));
}

function isTileReference(value: unknown): value is RecoveryTileReference {
  if (!value || typeof value !== 'object') return false;
  const reference = value as Partial<RecoveryTileReference>;
  if (
    typeof reference.resourceId !== 'string'
    || reference.resourceId.length === 0
    || !validDimension(reference.width)
    || !validDimension(reference.height)
  ) {
    return false;
  }
  if (reference.tiles !== undefined) {
    if (reference.contentHash !== undefined) return false;
    if (reference.format !== 'rgba8' && reference.format !== 'mask8') return false;
    if (reference.byteLength !== undefined && (!Number.isSafeInteger(reference.byteLength) || reference.byteLength <= 0)) {
      return false;
    }
    return Array.isArray(reference.tiles)
      && validDimension(reference.tileSize)
      && hasValidTiledCasGrid(reference.width, reference.height, reference.tileSize, reference.tiles);
  }
  if (reference.tileSize !== DEFAULT_TILE_SIZE) {
    return false;
  }
  if (reference.contentHash !== undefined) {
    if (typeof reference.contentHash !== 'string' || reference.contentHash.length === 0) return false;
    if (reference.format !== 'rgba8' && reference.format !== 'mask8') return false;
    if (reference.byteLength !== undefined && (!Number.isSafeInteger(reference.byteLength) || reference.byteLength <= 0)) {
      return false;
    }
  }
  return true;
}

function validViewport(value: unknown): value is SavedViewport {
  if (!value || typeof value !== 'object') return false;
  const viewport = value as Partial<SavedViewport>;
  return typeof viewport.zoom === 'number'
    && Number.isFinite(viewport.zoom)
    && typeof viewport.panX === 'number'
    && Number.isFinite(viewport.panX)
    && typeof viewport.panY === 'number'
    && Number.isFinite(viewport.panY);
}

function validDimension(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isLegacyStoredSession(value: unknown): value is LegacyStoredSession {
  if (!value || typeof value !== 'object') return false;
  const session = value as Partial<LegacyStoredSession>;
  return session.archive instanceof Uint8Array
    && session.archive.byteLength > 0
    && typeof session.name === 'string'
    && validDimension(session.width)
    && validDimension(session.height)
    && Number.isInteger(session.layerCount)
    && typeof session.savedAt === 'number'
    && Number.isFinite(session.savedAt)
    && (session.tabId === undefined || typeof session.tabId === 'string');
}

async function loadLegacySessionsUnsafe(): Promise<unknown[]> {
  return runStore<unknown[]>('readonly', (store) => store.getAll());
}
