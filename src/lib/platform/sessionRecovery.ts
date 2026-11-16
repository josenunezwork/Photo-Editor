import { assertEmbeddedSourceBindings, cloneEmbeddedSources, embeddedSourceBytes } from '@/model/EmbeddedSource';
/**
 * Dirty-tab crash recovery. Version 2 stores structured document metadata and
 * raw 8-bit source/mask/selection tiles in IndexedDB. It avoids repeatedly PNG
 * encoding and rewriting a complete `.gimpshop` ZIP while preserving read and
 * restore support for version-1 archive records.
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
import type { Viewport } from '@/model/EditorValueTypes';
import { isRecord } from '@/lib/guards';

import { forgetAutosaveTab, reportAutosaveOutcome } from './autosaveStatus';
import { isQuotaExceededError } from './errorLog';
import { createIndexedDbEnvelope, idbRequestResult } from './indexedDb';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from './resourceScope';
import {
  captureRecoverySavedSelections,
  recoverySavedSelectionsBytes,
  type RecoverySavedSelectionDescriptor,
} from './recoverySavedSelections';

import {
  DEFAULT_TILE_SIZE,
  IndexedDbTileStore,
  blitRgbaTiles,
  extractRgbaTiles,
  type TileDocumentRecord,
  type TileDocumentResourceSave,
  type TileDocumentSnapshot,
  type TileResourceReadSpec,
} from './tileStore';
import { countNoun } from '@/lib/shell/copyFormat';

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
  & { selection?: RecoverySelectionMetadata | null };

/** A stored recovery document with every `Document` field present, ready to restore. */
export type MigratedRecoveryDocumentMetadata = Omit<Document, 'selection'> & {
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

export interface RecoveryTileReference {
  height: number;
  resourceId: string;
  tileSize: number;
  width: number;
}

export interface RecoveryLayerTileReferences {
  layerId: string;
  mask: RecoveryTileReference | null;
  source: RecoveryTileReference | null;
}

export interface StoredTiledSession extends SessionRecoveryMeta {
  /** Opaque per-write identity used to fence delayed cleanup retries. */
  checkpointId?: string;
  kind: 'tiled-v2';
  document: RecoveryDocumentMetadata;
  layerResources: RecoveryLayerTileReferences[];
  /** Absent on older checkpoints; present payloads must restore as a complete set. */
  savedSelections?: readonly RecoverySavedSelectionDescriptor[];
  selectionResource: RecoveryTileReference | null;
  tabId: string;
  tileDocumentId: string;
  viewport: Viewport;
}

export type StoredSession = LegacyStoredSession | StoredTiledSession;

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
  readLayerPixels: (layer: Layer) => RecoveryReadbackPixels | null;
  readMaskPixels: (layer: Layer) => RecoveryReadbackPixels | null;
  /** Optional revision tokens letting unchanged GPU resources retain their stored tile manifests without readback. */
  readLayerPixelRevision?: (layer: Layer) => string | null;
  readMaskPixelRevision?: (layer: Layer) => string | null;
  tabId: string;
  viewport: Viewport;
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
  status: TiledRecoverySaveStatus;
  unchangedTiles: number;
  writtenTiles: number;
}

// ── 2. Storage ownership ─────────────────────────────────────────

export const MAX_RECOVERY_RECORD_BYTES = 1024 * 1024 * 1024;
export const MAX_RECOVERY_AGGREGATE_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_LEGACY_RECOVERY_RECORD_BYTES = 256 * 1024 * 1024;
/**
 * Recovery records retained across the session. Coupled to `MAX_DOCUMENT_TABS`: a tab with no
 * record gets no crash checkpoint and reports "Not protected", so this must never sit below the tab
 * cap. `MAX_RECOVERY_AGGREGATE_BYTES` is the real ceiling and binds independently of the count.
 * See the note on `MAX_DOCUMENT_TABS`; `documentTabs.capCoupling.test.ts` pins it.
 */
export const MAX_RECOVERY_SESSION_RECORDS = 24;
export const MAX_RECOVERY_METADATA_BYTES = 4 * 1024 * 1024;

interface SavedTabResourceState {
  checkpointId: string;
  document: Document;
  layerMaskRevisions: ReadonlyMap<string, string>;
  layerSourceRevisions: ReadonlyMap<string, string>;
  savedSelections: WeakRef<readonly SavedSelection[]>;
  selectionData: WeakRef<Float32Array> | null;
  selectionHeight: number;
  selectionWidth: number;
}

const DB_NAME = 'gimpshop-recovery';
const DB_VERSION = 1;
const STORE = 'session';
const KEY = 'current';
const TILED_DOCUMENT_PREFIX = 'recovery-v2/';
const TILED_PAYLOAD_KIND = 'tiled-v2';
const tileStore = new IndexedDbTileStore();
const lastSavedDocumentByTab = new Map<string, SavedTabResourceState>();
let recoveryMutationQueue: Promise<void> = Promise.resolve();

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

function recoveryTileDocumentId(tabId: string): string {
  return TILED_DOCUMENT_PREFIX + encodeURIComponent(tabId);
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

function layerSourceResourceId(layerId: string): string {
  return `source/${layerId}`;
}

function layerMaskResourceId(layerId: string): string {
  return `mask/${layerId}`;
}

function selectionResourceId(): string {
  return 'selection/document';
}

export function isTiledRecoverySession(session: StoredSession): session is StoredTiledSession {
  return 'kind' in session && session.kind === TILED_PAYLOAD_KIND;
}

/** Legacy v1 writer retained for migration tests and backwards compatibility. */
// ── 3. Checkpoint writing ─────────────────────────────────────────

export async function saveRecoverySession(archive: Uint8Array, meta: SessionRecoveryMeta, tabId = KEY): Promise<void> {
  if (!idbAvailable() || archive.byteLength === 0 || archive.byteLength > MAX_LEGACY_RECOVERY_RECORD_BYTES) {
    return;
  }

  const record: LegacyStoredSession = tabId === KEY ? { ...meta, archive } : { ...meta, archive, tabId };

  try {
    await enqueueRecoveryMutation(async () => {
      const [legacyValues, tiledValues] = await Promise.all([
        loadLegacySessionsUnsafe(),
        tileStore.loadDocuments<unknown>(),
      ]);
      const records = legacyValues.filter(isLegacyStoredSession);
      const tiledRecords = tiledValues.filter((candidate) => {
        const session = tiledSessionFromRecord(candidate);
        return session && session.tabId !== tabId;
      });
      const replacingBytes = records.find((candidate) => (candidate.tabId ?? KEY) === tabId)?.archive.byteLength ?? 0;
      const otherCount = records.filter((candidate) => (candidate.tabId ?? KEY) !== tabId).length;
      const aggregateBytes = records.reduce((total, candidate) => total + candidate.archive.byteLength, 0)
        - replacingBytes
        + archive.byteLength
        + tiledRecords.reduce((total, candidate) => total + finiteStoredBytes(candidate.estimatedBytes), 0);

      if (otherCount + tiledRecords.length + 1 > MAX_RECOVERY_SESSION_RECORDS || aggregateBytes > MAX_RECOVERY_AGGREGATE_BYTES) {
        return;
      }

      await runStore('readwrite', (store) => store.put(record, tabId));
    });
  } catch {
    /* recovery is best-effort; never surface storage errors to the editing flow */
  }
}

/**
 * Saves one complete dirty-tab checkpoint. GPU readbacks are deferred until
 * after object-identity and storage-budget checks, then every tile/document mutation
 * commits atomically in the tile database.
 *
 * The outcome is published to `autosaveStatus` here rather than at the call
 * site: that caller's per-tab catch is deliberately empty so one tab's storage
 * failure cannot block the others, and reporting from inside keeps every future
 * caller covered without reopening that decision.
 */
export async function saveTiledRecoverySession(
  options: SaveTiledRecoverySessionOptions,
): Promise<TiledRecoverySaveResult> {
  const result = await runTiledRecoverySave(options);
  reportAutosaveOutcome(options.tabId, result.status);
  return result;
}

async function runTiledRecoverySave({
  document,
  savedSelections = EMPTY_SAVED_SELECTIONS,
  isCurrent,
  readLayerPixels,
  readMaskPixels,
  readLayerPixelRevision,
  readMaskPixelRevision,
  tabId,
  viewport,
}: SaveTiledRecoverySessionOptions): Promise<TiledRecoverySaveResult> {
  if (!idbAvailable()) {
    return emptySaveResult('unavailable');
  }

  try {
    return await enqueueRecoveryMutation(async () => {
      const tileDocumentId = recoveryTileDocumentId(tabId);
      const previousRecord = await tileStore.loadDocument<unknown>(tileDocumentId);

      if (isCurrent && !isCurrent()) {
        return emptySaveResult('superseded');
      }

      const previousSession = previousRecord ? tiledSessionFromRecord(previousRecord) : null;
      const previousCapture = lastSavedDocumentByTab.get(tabId);
      if (
        previousSession
        && previousCapture?.document === document
        && previousCapture.savedSelections.deref() === savedSelections
      ) {
        return {
          estimatedBytes: previousRecord?.estimatedBytes ?? 0,
          status: 'unchanged',
          unchangedTiles: 0,
          writtenTiles: 0,
        };
      }

      const documentMetadata = cloneDocumentMetadata(document);
      const layerResources = buildLayerReferences(document);
      const selectionResource = document.selection
        ? createTileReference(selectionResourceId(), document.selection.width, document.selection.height)
        : null;
      const savedAt = Date.now();
      const checkpointId = createRecoveryCheckpointId();
      const storedSession: StoredTiledSession = {
        checkpointId,
        kind: TILED_PAYLOAD_KIND,
        document: documentMetadata,
        layerResources,
        savedSelections: captureRecoverySavedSelections(savedSelections),
        selectionResource,
        tabId,
        tileDocumentId,
        viewport: cloneViewport(viewport),
        name: document.name,
        width: document.width,
        height: document.height,
        layerCount: document.layers.length,
        savedAt,
      };
      const estimatedBytes = estimateTiledSessionBytes(storedSession);

      if (!(await tiledSessionFitsBudget(tabId, tileDocumentId, estimatedBytes))) {
        return { ...emptySaveResult('limit'), estimatedBytes };
      }

      // Budget checks await IndexedDB and therefore permit UI edits to
      // interleave. Revalidate object identity at the last possible point;
      // readbacks and tile extraction below are synchronous.
      if (isCurrent && !isCurrent()) {
        return { ...emptySaveResult('superseded'), estimatedBytes };
      }

      const committedState = (
        previousSession
        && previousSession.checkpointId !== undefined
        && previousCapture?.checkpointId === previousSession.checkpointId
      )
        ? { previousSession, state: previousCapture }
        : null;

      const capturedResources = captureTileResources(
        document,
        tileDocumentId,
        savedAt,
        readLayerPixels,
        readMaskPixels,
        readLayerPixelRevision,
        readMaskPixelRevision,
        committedState,
      );
      const resources = capturedResources.resources;
      const resourceIds = resources.map(({ checkpoint }) => checkpoint.layerId);
      const record: TileDocumentRecord<StoredTiledSession> = {
        documentId: tileDocumentId,
        estimatedBytes,
        payload: storedSession,
        resourceIds,
        savedAt,
        sessionKey: tabId,
        version: 1,
      };
      const result = await tileStore.saveDocument(record, resources);
      lastSavedDocumentByTab.set(tabId, {
        checkpointId,
        document,
        layerMaskRevisions: capturedResources.layerMaskRevisions,
        layerSourceRevisions: capturedResources.layerSourceRevisions,
        savedSelections: new WeakRef(savedSelections),
        selectionData: document.selection ? new WeakRef(document.selection.data) : null,
        selectionHeight: document.selection?.height ?? 0,
        selectionWidth: document.selection?.width ?? 0,
      });
      // A checkpoint now exists and this context is the live editor of it, so
      // a second window must not be offered — or allowed to discard — the
      // record underneath us.
      holdRecoverySessionOwnerLock(tabId);

      // A successful v2 checkpoint supersedes only this tab's legacy record.
      await runStore('readwrite', (store) => store.delete(tabId)).catch(() => undefined);
      return {
        estimatedBytes,
        status: 'saved',
        unchangedTiles: result.unchanged,
        writtenTiles: result.written,
      };
    });
  } catch (error) {
    // Storage exhaustion is the one failure a user can act on, so it must not
    // collapse into the generic code alongside genuinely unknown faults.
    return emptySaveResult(isQuotaExceededError(error) ? 'quota' : 'failed');
  }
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
  | { status: 'read'; sessions: StoredSession[] }
  | { status: 'unavailable' | 'unconfirmed' };

/**
 * Recognized checkpoints not held in another live window. A successful read
 * does not validate every stored record or the checkpoints' pixel resources.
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

    for (const value of legacyValues) {
      if (isLegacyStoredSession(value)) {
        sessionsByTab.set(value.tabId ?? KEY, value);
      }
    }

    for (const record of tiledRecords) {
      const session = tiledSessionFromRecord(record);

      if (!session) {
        continue;
      }

      const existing = sessionsByTab.get(session.tabId);

      if (!existing || session.savedAt >= existing.savedAt) {
        try { sessionsByTab.set(session.tabId, await normalizeStoredTiledSession(session)); }
        catch { /* Retain any older readable legacy checkpoint for this tab. */ }
      }
    }

    const merged = [...sessionsByTab.values()].sort((a, b) => b.savedAt - a.savedAt);
    const locks = options.lockManager === undefined ? ambientRecoveryLockManager() : options.lockManager;

    // No manager at all — older Safari, a worker, an explicit refusal — lists
    // everything. Hiding a real crashed checkpoint is the only harm this
    // filter can do, so every uncertain case keeps the record.
    if (!locks) return { status: 'read', sessions: merged };

    // `?? KEY` matches the key the merge above stores a legacy record under.
    const heldElsewhere = await Promise.all(merged.map((session) => recoverySessionHeldElsewhere(session.tabId ?? KEY, locks)));

    return { status: 'read', sessions: merged.filter((_session, index) => !heldElsewhere[index]) };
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

export interface TiledRecoverySnapshot {
  readonly [tiledRecoverySnapshotBrand]: true;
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

/**
 * Count escaped UTF-8 metadata incrementally, without serializing the graph.
 * Binary values charge their complete backing storage separately. Undefined
 * object fields conservatively cost a null field, so traversal stays bounded
 * even when JSON would omit every field. Unsupported structures fail closed.
 */
function recoverySnapshotBytes(session: StoredTiledSession): number {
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
        if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_RECOVERY_RECORD_BYTES - binaryBytes) {
          throw new Error('Recovery binary metadata exceeds the record budget.');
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
    let total = metadataBytes;
    const addRecord = (bytes: number) => {
      if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_RECOVERY_RECORD_BYTES - total) {
        throw new Error('Recovery snapshot exceeds the record budget.');
      }
      total += bytes;
    };
    addRecord(binaryBytes);
    addRecord(tileReferenceBytes(session.selectionResource, { singleChannel: true }));
    for (let index = 0; index < session.layerResources.length; index += 1) {
      const refs = session.layerResources[index]!;
      const layer = Array.isArray(session.document.layers) ? session.document.layers[index] : undefined;
      const sparseProcedural = Boolean(layer && (layer.text !== undefined || layer.vector !== undefined));
      addRecord(tileReferenceBytes(refs.source, { sparseProcedural }));
      addRecord(tileReferenceBytes(refs.mask, { singleChannel: true }));
    }
    return total;
  } catch { return Number.POSITIVE_INFINITY; }
}

function recoverySnapshotReferences(session: StoredTiledSession): TileResourceReadSpec[] | null {
  const layers = session.document.layers;
  if (session.width !== session.document.width || session.height !== session.document.height
    || !Number.isSafeInteger(session.width) || !Number.isSafeInteger(session.height)
    || session.layerCount !== layers.length || session.layerResources.length !== layers.length
    || new Set(layers.map((layer) => layer.id)).size !== layers.length) return null;
  const expected = buildLayerReferences(session.document as Document);
  const result: TileResourceReadSpec[] = [];
  const sameReference = (actual: RecoveryTileReference | null, wanted: RecoveryTileReference | null) => {
    if (!actual || !wanted) return actual === wanted;
    if (actual.resourceId !== wanted.resourceId || actual.width !== wanted.width
      || actual.height !== wanted.height || actual.tileSize !== wanted.tileSize) return false;
    result.push({ ...actual });
    return true;
  };
  for (let index = 0; index < expected.length; index += 1) {
    const actual = session.layerResources[index]!;
    const wanted = expected[index]!;
    if (actual.layerId !== wanted.layerId || !sameReference(actual.source, wanted.source)
      || !sameReference(actual.mask, wanted.mask)) return null;
  }
  const selection = session.document.selection;
  if (selection && (!validDimension(selection.width) || !validDimension(selection.height)
    || selection.width !== session.document.width || selection.height !== session.document.height)) return null;
  if (!sameReference(session.selectionResource, selection
    ? createTileReference(selectionResourceId(), selection.width, selection.height) : null)) return null;
  return result;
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

/**
 * Capture offered identity before yielding; admit selected metadata/budgets
 * before tile reads. Global inventory remains unassessed; writer budgets are
 * independent of this read. No-ID records prove one coherent capture plus
 * normalized description, not historical pixel identity the writer never kept.
 */
export async function loadTiledRecoverySnapshot(offered: StoredTiledSession): Promise<TiledRecoverySnapshot | null> {
  let captured: TileDocumentSnapshot | null = null;
  try {
    if (!idbAvailable() || !isStoredTiledSession(offered)
      || offered.tileDocumentId !== recoveryTileDocumentId(offered.tabId)
      || (offered.checkpointId !== undefined && !recoveryCheckpointWitnessFromOffer(offered))
      || recoverySnapshotBytes(offered) > MAX_RECOVERY_RECORD_BYTES
      || !recoverySnapshotReferences(offered)) return null;
    const witness = recoveryCheckpointWitnessFromOffer(offered);
    const tabId = offered.tabId;
    const tileDocumentId = offered.tileDocumentId;
    const legacyOffer = witness ? null : structuredClone(offered);
    await recoveryMutationQueue;
    captured = await tileStore.loadDocumentSnapshotIf(tileDocumentId, (record) => {
      const session = tiledSessionFromRecord(record);
      if (!session || record.version !== 1 || record.savedAt !== session.savedAt
        || session.tabId !== tabId || session.tileDocumentId !== tileDocumentId
        || (witness ? session.checkpointId !== witness.checkpointId : session.checkpointId !== undefined)) return null;
      if (recoverySnapshotBytes(session) > MAX_RECOVERY_RECORD_BYTES) return null;
      return recoverySnapshotReferences(session);
    });
    if (!captured) return null;
    const session = await normalizeStoredTiledSession(captured.record.payload as StoredTiledSession);
    if (recoverySnapshotBytes(session) > MAX_RECOVERY_RECORD_BYTES) {
      releaseTileSnapshot(captured);
      return null;
    }
    if (legacyOffer) {
      const normalizedOffer = await normalizeStoredTiledSession(legacyOffer);
      const blobs: Array<readonly [Blob, Blob]> = [];
      if (recoverySnapshotBytes(normalizedOffer) > MAX_RECOVERY_RECORD_BYTES
        || !sameRecoveryMetadata(normalizedOffer, session, blobs)) {
        releaseTileSnapshot(captured);
        return null;
      }
      for (const [left, right] of blobs) {
        if (!sameRecoveryBytes(new Uint8Array(await left.arrayBuffer()), new Uint8Array(await right.arrayBuffer()))) {
          releaseTileSnapshot(captured);
          return null;
        }
      }
    }
    captured.record.payload = null;
    const resources = captured.resources;
    return Object.freeze({
      [tiledRecoverySnapshotBrand]: true as const,
      session,
      globalInventoryBudget: 'unassessed' as const,
      consume(reference: RecoveryTileReference): RecoveryReadbackPixels | null {
        const loaded = resources.get(reference.resourceId);
        if (!loaded || loaded.manifest.width !== reference.width || loaded.manifest.height !== reference.height
          || loaded.manifest.tileSize !== reference.tileSize) return null;
        resources.delete(reference.resourceId);
        try {
          return { data: blitRgbaTiles(loaded.tiles, reference.width, reference.height, reference.tileSize),
            height: reference.height, width: reference.width };
        } finally { loaded.tiles.length = 0; }
      },
      release() {
        for (const resource of resources.values()) resource.tiles.length = 0;
        resources.clear();
      },
    });
  } catch {
    if (captured) releaseTileSnapshot(captured);
    return null;
  }
}

/** Consumes detached admitted bytes once; this accessor never rereads storage. */
export async function loadTiledRecoveryPixels(
  snapshot: TiledRecoverySnapshot,
  reference: RecoveryTileReference,
): Promise<RecoveryReadbackPixels | null> {
  if (snapshot?.[tiledRecoverySnapshotBrand] !== true) return null;
  try { return snapshot.consume(reference); }
  catch { return null; }
}

/**
 * One attempt, then one retry. A discard is the user asking for their own pixels
 * to be gone and nothing in the app ever revisits one — this is the single
 * deletion path and every caller fires it as `void` — so without the retry a
 * single aborted IndexedDB transaction is final. An abort raised by a concurrent
 * transaction is the common transient and clears on the next try; a second
 * failure is reported rather than retried further, because the queue this runs
 * on is shared with every other tab's checkpoint.
 */
// ── 5. Exact cleanup ─────────────────────────────────────────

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

/** Reads only the offered identity; this never adopts a checkpoint from storage. */
export function recoveryCheckpointWitnessFromOffer(session: StoredSession): RecoveryCheckpointWitness | null {
  if (!isTiledRecoverySession(session) || typeof session.checkpointId !== 'string'
    || session.checkpointId.length === 0) return null;
  try {
    if (session.tileDocumentId !== recoveryTileDocumentId(session.tabId)) return null;
  } catch {
    return null;
  }
  return { tabId: session.tabId, checkpointId: session.checkpointId, tileDocumentId: session.tileDocumentId };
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
): Promise<RecoveryCheckpointCleanupAttempt> {
  if (!idbAvailable()) return { outcome: 'cleared', witness: null };

  try {
    return await enqueueRecoveryMutation(async () => {
      let witness = previousWitness;
      const tileDocumentId = recoveryTileDocumentId(tabId);
      const initialRecord = witness ? null : await tileStore.loadDocument<unknown>(tileDocumentId);
      const initialSession = initialRecord ? tiledSessionFromRecord(initialRecord) : null;
      const legacyRetained = await hasRetainedLegacyRecovery(tabId);
      if (!witness && initialSession?.checkpointId) {
        witness = { checkpointId: initialSession.checkpointId, tabId, tileDocumentId };
      }
      let cleared = false;
      try {
        if (witness) {
          cleared = await tileStore.deleteDocumentIf(witness.tileDocumentId, (record) => {
            const session = tiledSessionFromRecord(record);
            return session?.checkpointId === witness!.checkpointId
              && session.tabId === witness!.tabId
              && session.tileDocumentId === witness!.tileDocumentId;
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
      // The tiled checkpoint is gone, so its live protection state must not
      // linger merely because a separately retained compatibility archive needs
      // an explicit recovery-dialog decision.
      lastSavedDocumentByTab.delete(tabId);
      forgetAutosaveTab(tabId);
      releaseRecoverySessionOwnerLock(tabId);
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
  // A clean or closed tab has nothing left to protect, so its last checkpoint
  // outcome stops describing anything the user needs to see.
  forgetAutosaveTab(tabId);
  // Ahead of the IndexedDB early return: a browser with no IndexedDB still
  // released the lock it never took, and a tab that clears its checkpoint stops
  // owning a record that no longer exists.
  releaseRecoverySessionOwnerLock(tabId);

  if (!idbAvailable()) {
    // No IndexedDB means nothing was ever stored, so nothing survives.
    return true;
  }

  try {
    return await enqueueRecoveryMutation(async () => {
      lastSavedDocumentByTab.delete(tabId);
      const [legacyCleared, tilesCleared] = await Promise.all([
        deleteWithOneRetry(() => runStore('readwrite', (store) => store.delete(tabId))),
        deleteWithOneRetry(() => tileStore.deleteDocument(recoveryTileDocumentId(tabId))),
      ]);
      return legacyCleared && tilesCleared;
    });
  } catch {
    /* best-effort cleanup: never surface storage errors to the editing flow */
    return false;
  }
}

/** Human summary of a recoverable session, e.g. "Untitled · 1600 × 1000 · 7 layers". */
// ── 6. Presentation and codecs ─────────────────────────────────────────

export function recoverySummary(meta: SessionRecoveryMeta): string {
  const name = meta.name.trim() || 'Untitled';
  const layers = countNoun(meta.layerCount, 'layer');

  return name + ' · ' + meta.width.toString() + ' × ' + meta.height.toString() + ' · ' + layers;
}

/** Relative age label for a saved session, e.g. "just now", "3 min ago", "2 hr ago". */
export function recoveryAgeLabel(savedAt: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - savedAt) / 1000));

  if (seconds < 45) {
    return 'just now';
  }

  const minutes = Math.round(seconds / 60);

  if (minutes < 60) {
    return minutes <= 1 ? '1 min ago' : minutes.toString() + ' min ago';
  }

  const hours = Math.round(minutes / 60);

  if (hours < 24) {
    return hours <= 1 ? '1 hr ago' : hours.toString() + ' hr ago';
  }

  const days = Math.round(hours / 24);

  return days <= 1 ? '1 day ago' : days.toString() + ' days ago';
}

function emptySaveResult(status: TiledRecoverySaveStatus): TiledRecoverySaveResult {
  return { estimatedBytes: 0, status, unchangedTiles: 0, writtenTiles: 0 };
}

function cloneViewport(viewport: Viewport): Viewport {
  return { panX: viewport.panX, panY: viewport.panY, zoom: viewport.zoom };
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
            fingerprint: { ...layer.sourceProvenance.original.fingerprint },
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

function createTileReference(resourceId: string, width: number, height: number): RecoveryTileReference {
  return { height, resourceId, tileSize: DEFAULT_TILE_SIZE, width };
}

function hasMatchingCommittedReference(
  reference: RecoveryTileReference | null | undefined,
  resourceId: string,
  width: number,
  height: number,
): boolean {
  return Boolean(
    reference
    && reference.resourceId === resourceId
    && reference.width === width
    && reference.height === height
    && reference.tileSize === DEFAULT_TILE_SIZE,
  );
}

function createRetainedResourceSave(
  documentId: string,
  resourceId: string,
  width: number,
  height: number,
  revision: number,
  savedAt: number,
): TileDocumentResourceSave {
  return {
    checkpoint: {
      documentId,
      height,
      layerId: resourceId,
      revision,
      savedAt,
      tileSize: DEFAULT_TILE_SIZE,
      width,
    },
  };
}

function captureTileResources(
  document: Document,
  tileDocumentId: string,
  savedAt: number,
  readLayerPixels: (layer: Layer) => RecoveryReadbackPixels | null,
  readMaskPixels: (layer: Layer) => RecoveryReadbackPixels | null,
  readLayerPixelRevision?: (layer: Layer) => string | null,
  readMaskPixelRevision?: (layer: Layer) => string | null,
  committedState?: { previousSession: StoredTiledSession; state: SavedTabResourceState } | null,
): {
  layerMaskRevisions: Map<string, string>;
  layerSourceRevisions: Map<string, string>;
  resources: TileDocumentResourceSave[];
} {
  const resources: TileDocumentResourceSave[] = [];
  const layerSourceRevisions = new Map<string, string>();
  const layerMaskRevisions = new Map<string, string>();
  const previousByLayerId = new Map<string, RecoveryLayerTileReferences>(
    committedState
      ? committedState.previousSession.layerResources.map((refs) => [refs.layerId, refs])
      : [],
  );

  for (const layer of document.layers) {
    const sourceSize = layerSourceSize(layer);
    const previousRefs = previousByLayerId.get(layer.id);

    if (layer.type === 'raster') {
      const resourceId = layerSourceResourceId(layer.id);
      const sourceRevision = readLayerPixelRevision?.(layer) ?? null;
      if (
        sourceRevision !== null
        && committedState?.state.layerSourceRevisions.get(layer.id) === sourceRevision
        && hasMatchingCommittedReference(previousRefs?.source, resourceId, sourceSize.w, sourceSize.h)
      ) {
        layerSourceRevisions.set(layer.id, sourceRevision);
        resources.push(createRetainedResourceSave(
          tileDocumentId,
          resourceId,
          sourceSize.w,
          sourceSize.h,
          document.revision,
          savedAt,
        ));
      } else {
        const pixels = readLayerPixels(layer);
        assertReadbackMatches(pixels, sourceSize.w, sourceSize.h, `layer "${layer.name}"`);
        if (sourceRevision !== null) {
          layerSourceRevisions.set(layer.id, sourceRevision);
        }
        resources.push(createResourceSave(
          tileDocumentId,
          resourceId,
          sourceSize.w,
          sourceSize.h,
          document.revision,
          savedAt,
          pixels.data,
        ));
      }
    }

    if (layer.hasMask) {
      const resourceId = layerMaskResourceId(layer.id);
      const maskRevision = readMaskPixelRevision?.(layer) ?? null;
      if (
        maskRevision !== null
        && committedState?.state.layerMaskRevisions.get(layer.id) === maskRevision
        && hasMatchingCommittedReference(previousRefs?.mask, resourceId, sourceSize.w, sourceSize.h)
      ) {
        layerMaskRevisions.set(layer.id, maskRevision);
        resources.push(createRetainedResourceSave(
          tileDocumentId,
          resourceId,
          sourceSize.w,
          sourceSize.h,
          document.revision,
          savedAt,
        ));
      } else {
        const pixels = readMaskPixels(layer);
        assertReadbackMatches(pixels, sourceSize.w, sourceSize.h, `mask "${layer.name}"`);
        if (maskRevision !== null) {
          layerMaskRevisions.set(layer.id, maskRevision);
        }
        resources.push(createResourceSave(
          tileDocumentId,
          resourceId,
          sourceSize.w,
          sourceSize.h,
          document.revision,
          savedAt,
          pixels.data,
        ));
      }
    }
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
      && hasMatchingCommittedReference(committedState.previousSession.selectionResource, resourceId, selWidth, selHeight)
    ) {
      resources.push(createRetainedResourceSave(
        tileDocumentId,
        resourceId,
        selWidth,
        selHeight,
        document.revision,
        savedAt,
      ));
    } else {
      const rgba = maskToRgba8(selWidth, selHeight, document.selection.data);
      resources.push(createResourceSave(
        tileDocumentId,
        resourceId,
        selWidth,
        selHeight,
        document.revision,
        savedAt,
        rgba,
      ));
    }
  }

  return {
    layerMaskRevisions,
    layerSourceRevisions,
    resources,
  };
}

function createResourceSave(
  documentId: string,
  resourceId: string,
  width: number,
  height: number,
  revision: number,
  savedAt: number,
  pixels: Uint8Array,
): TileDocumentResourceSave {
  return {
    checkpoint: {
      documentId,
      height,
      layerId: resourceId,
      revision,
      savedAt,
      tileSize: DEFAULT_TILE_SIZE,
      width,
    },
    mode: 'replace',
    tiles: extractRgbaTiles(pixels, width, height, undefined, DEFAULT_TILE_SIZE),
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

function maskToRgba8(width: number, height: number, data: Float32Array): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);

  for (let index = 0; index < data.length; index += 1) {
    const value = Math.round(Math.min(1, Math.max(0, data[index] ?? 0)) * 255);
    const offset = index * 4;
    pixels[offset] = value;
    pixels[offset + 1] = value;
    pixels[offset + 2] = value;
    pixels[offset + 3] = 255;
  }

  return pixels;
}

export function estimateTiledSessionBytes(session: StoredTiledSession): number {
  let pixelBytes = 0;

  for (let index = 0; index < session.layerResources.length; index += 1) {
    const refs = session.layerResources[index]!;
    const layer = Array.isArray(session.document.layers) ? session.document.layers[index] : undefined;
    const sparseProcedural = Boolean(layer && (layer.text !== undefined || layer.vector !== undefined));
    pixelBytes += tileReferenceBytes(refs.source, { sparseProcedural });
    pixelBytes += tileReferenceBytes(refs.mask, { singleChannel: true });
  }

  pixelBytes += tileReferenceBytes(session.selectionResource, { singleChannel: true });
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
  const total = pixelBytes + metadataBytes + embeddedProfileBytes + lutBytes + embeddedSourceBytes(session.document.originalEmbeddedSources) + savedSelectionBytes;
  return Number.isSafeInteger(total) ? total : Number.POSITIVE_INFINITY;
}

function tileReferenceBytes(
  reference: RecoveryTileReference | null,
  options: { singleChannel?: boolean; sparseProcedural?: boolean } = {},
): number {
  if (!reference || !validDimension(reference.width) || !validDimension(reference.height)) {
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

async function tiledSessionFitsBudget(tabId: string, tileDocumentId: string, estimatedBytes: number): Promise<boolean> {
  if (!Number.isFinite(estimatedBytes) || estimatedBytes <= 0 || estimatedBytes > MAX_RECOVERY_RECORD_BYTES) {
    return false;
  }

  const [tiledRecords, legacyValues] = await Promise.all([
    tileStore.loadDocuments<unknown>(),
    loadLegacySessionsUnsafe(),
  ]);
  const otherTiled = tiledRecords.filter((record) => record.documentId !== tileDocumentId && tiledSessionFromRecord(record));
  const otherLegacy = legacyValues.filter((value) => (
    isLegacyStoredSession(value) && (value.tabId ?? KEY) !== tabId
  )) as LegacyStoredSession[];
  const recordCount = otherTiled.length + otherLegacy.length + 1;
  const aggregateBytes = estimatedBytes
    + otherTiled.reduce((total, record) => total + finiteStoredBytes(record.estimatedBytes), 0)
    + otherLegacy.reduce((total, session) => total + session.archive.byteLength, 0);

  return recordCount <= MAX_RECOVERY_SESSION_RECORDS && aggregateBytes <= MAX_RECOVERY_AGGREGATE_BYTES;
}

function finiteStoredBytes(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : MAX_RECOVERY_RECORD_BYTES + 1;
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
  return typeof reference.resourceId === 'string'
    && reference.resourceId.length > 0
    && validDimension(reference.width)
    && validDimension(reference.height)
    && reference.tileSize === DEFAULT_TILE_SIZE;
}

function validViewport(value: unknown): value is Viewport {
  if (!value || typeof value !== 'object') return false;
  const viewport = value as Partial<Viewport>;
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
