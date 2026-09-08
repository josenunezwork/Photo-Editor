/**
 * Dirty-tab crash recovery. Version 2 stores structured document metadata and
 * raw 8-bit source/mask/selection tiles in IndexedDB. It avoids repeatedly PNG
 * encoding and rewriting a complete `.gimpshop` ZIP while preserving read and
 * restore support for version-1 archive records.
 */

import type { Document } from '@/model/Document';
import { cloneLutAssets, documentLutAssetBytes, normalizeStoredLutDocument } from '@/model/LutAsset';
import { normalizeLayoutFrames } from '@/model/LayoutFrame';
import { cloneTextContent, layerSourceSize, normalizeLayerTextStyles, type Layer } from '@/model/Layer';
import type { SelectionBounds } from '@/model/Selection';
import type { Viewport } from '@/model/EditorValueTypes';

import { forgetAutosaveTab, reportAutosaveOutcome } from './autosaveStatus';
import { isQuotaExceededError } from './errorLog';

import {
  DEFAULT_TILE_SIZE,
  IndexedDbTileStore,
  blitRgbaTiles,
  extractRgbaTiles,
  type TileDocumentRecord,
  type TileDocumentResourceSave,
} from './tileStore';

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

export type RecoveryDocumentMetadata = Omit<Document, 'selection' | 'layoutFrames'> & {
  /** Absent on literal tiled-v2 records created before layout frames shipped. */
  layoutFrames?: Document['layoutFrames'];
  selection: RecoverySelectionMetadata | null;
};

/**
 * Additive recovery-field migration. A literal tiled-v2 checkpoint written
 * before layout frames is still a valid recovery record and must restore with
 * an empty guide-layout list rather than relying on an undefined UI field.
 */
export function recoveryLayoutFrames(document: Pick<Document, 'height' | 'width'> & { layoutFrames?: Document['layoutFrames'] }): Document['layoutFrames'] {
  return normalizeLayoutFrames(document.layoutFrames ?? [], { w: document.width, h: document.height });
}

/** One pure migration path for literal pre-layout tiled-v2 payloads. */
export function migrateRecoveryDocumentMetadata(document: RecoveryDocumentMetadata): RecoveryDocumentMetadata & { layoutFrames: Document['layoutFrames'] } {
  return {
    ...document,
    layers: normalizeLayerTextStyles(document.layers),
    layoutFrames: recoveryLayoutFrames(document),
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
  kind: 'tiled-v2';
  document: RecoveryDocumentMetadata;
  layerResources: RecoveryLayerTileReferences[];
  selectionResource: RecoveryTileReference | null;
  tabId: string;
  tileDocumentId: string;
  viewport: Viewport;
}

export type StoredSession = LegacyStoredSession | StoredTiledSession;

export interface RecoveryReadbackPixels {
  data: Uint8Array;
  height: number;
  width: number;
}

export interface SaveTiledRecoverySessionOptions {
  document: Document;
  /** Revalidated immediately before synchronous GPU readbacks. */
  isCurrent?: () => boolean;
  readLayerPixels: (layer: Layer) => RecoveryReadbackPixels | null;
  readMaskPixels: (layer: Layer) => RecoveryReadbackPixels | null;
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

export const MAX_RECOVERY_RECORD_BYTES = 256 * 1024 * 1024;
export const MAX_RECOVERY_AGGREGATE_BYTES = 512 * 1024 * 1024;
/**
 * Recovery records retained across the session. Coupled to `MAX_DOCUMENT_TABS`: a tab with no
 * record gets no crash checkpoint and reports "Not protected", so this must never sit below the tab
 * cap. `MAX_RECOVERY_AGGREGATE_BYTES` is the real ceiling and binds independently of the count.
 * See the note on `MAX_DOCUMENT_TABS`; `documentTabs.capCoupling.test.ts` pins it.
 */
export const MAX_RECOVERY_SESSION_RECORDS = 24;
export const MAX_RECOVERY_METADATA_BYTES = 4 * 1024 * 1024;

const DB_NAME = 'gimpshop-recovery';
const DB_VERSION = 1;
const STORE = 'session';
const KEY = 'current';
const TILED_DOCUMENT_PREFIX = 'recovery-v2/';
const TILED_PAYLOAD_KIND = 'tiled-v2';
const tileStore = new IndexedDbTileStore();
const lastSavedDocumentByTab = new Map<string, Document>();
let recoveryMutationQueue: Promise<void> = Promise.resolve();

function idbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

const RECOVERY_DB_OPEN_TIMEOUT_MS = 8000;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const finish = (): void => {
      settled = true;
      if (timeout !== undefined) {
        clearTimeout(timeout);
        timeout = undefined;
      }
    };

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };

    request.onsuccess = () => {
      if (settled) {
        // Arrived after we already timed out/rejected; close it so the stray
        // connection cannot block a later version upgrade.
        request.result.close();
        return;
      }
      finish();
      resolve(request.result);
    };
    request.onerror = () => {
      if (settled) {
        return;
      }
      finish();
      reject(request.error ?? new Error('Failed to open recovery database.'));
    };
    request.onblocked = () => {
      if (settled) {
        return;
      }
      finish();
      reject(new Error('Recovery database upgrade blocked by another open connection.'));
    };
    timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      finish();
      reject(new Error('Timed out opening recovery database.'));
    }, RECOVERY_DB_OPEN_TIMEOUT_MS);
  });
}

async function runStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE, mode);
    const completion = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('Recovery transaction aborted.'));
      tx.onerror = () => reject(tx.error ?? new Error('Recovery transaction failed.'));
    });
    try {
      const request = work(tx.objectStore(STORE));
      const result = await new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('Recovery store operation failed.'));
      });
      await completion;
      return result;
    } catch (error) {
      // Do not wait for abort completion: recovery's mutation queue must keep
      // progressing even when a faulty transaction never dispatches it.
      void completion.catch(() => undefined);
      try {
        tx.abort();
      } catch {
        // A transaction can already be terminal when work rejects.
      }
      throw error;
    }
  } finally {
    db.close();
  }
}

function enqueueRecoveryMutation<T>(work: () => Promise<T>): Promise<T> {
  const pending = recoveryMutationQueue.then(work, work);
  recoveryMutationQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function recoveryTileDocumentId(tabId: string): string {
  return TILED_DOCUMENT_PREFIX + encodeURIComponent(tabId);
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
export async function saveRecoverySession(archive: Uint8Array, meta: SessionRecoveryMeta, tabId = KEY): Promise<void> {
  if (!idbAvailable() || archive.byteLength === 0 || archive.byteLength > MAX_RECOVERY_RECORD_BYTES) {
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
  isCurrent,
  readLayerPixels,
  readMaskPixels,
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

      if (
        previousRecord
        && tiledSessionFromRecord(previousRecord)
        && lastSavedDocumentByTab.get(tabId) === document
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
      const storedSession: StoredTiledSession = {
        kind: TILED_PAYLOAD_KIND,
        document: documentMetadata,
        layerResources,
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

      const resources = captureTileResources(
        document,
        tileDocumentId,
        savedAt,
        readLayerPixels,
        readMaskPixels,
      );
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
      lastSavedDocumentByTab.set(tabId, document);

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

    if (tiled && legacy) {
      return tiled.savedAt >= legacy.savedAt ? normalizeStoredTiledSession(tiled) : legacy;
    }

    return tiled ? normalizeStoredTiledSession(tiled) : legacy;
  } catch {
    return null;
  }
}

export async function loadRecoverySessions(): Promise<StoredSession[]> {
  if (!idbAvailable()) return [];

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
        sessionsByTab.set(session.tabId, session);
      }
    }

    return (await Promise.all([...sessionsByTab.values()].map(async (session) => isTiledRecoverySession(session) ? normalizeStoredTiledSession(session) : session)))
      .sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function loadTiledRecoveryPixels(
  session: StoredTiledSession,
  reference: RecoveryTileReference,
): Promise<RecoveryReadbackPixels | null> {
  if (!idbAvailable() || session.tileDocumentId !== recoveryTileDocumentId(session.tabId)) {
    return null;
  }

  try {
    await recoveryMutationQueue;
    const loaded = await tileStore.loadLayer(session.tileDocumentId, reference.resourceId);

    if (
      !loaded
      || loaded.manifest.width !== reference.width
      || loaded.manifest.height !== reference.height
      || loaded.manifest.tileSize !== reference.tileSize
    ) {
      return null;
    }

    return {
      data: blitRgbaTiles(loaded.tiles, reference.width, reference.height, reference.tileSize),
      height: reference.height,
      width: reference.width,
    };
  } catch {
    return null;
  }
}

export async function clearRecoverySession(tabId = KEY): Promise<void> {
  // A clean or closed tab has nothing left to protect, so its last checkpoint
  // outcome stops describing anything the user needs to see.
  forgetAutosaveTab(tabId);

  if (!idbAvailable()) {
    return;
  }

  try {
    await enqueueRecoveryMutation(async () => {
      lastSavedDocumentByTab.delete(tabId);
      await Promise.allSettled([
        runStore('readwrite', (store) => store.delete(tabId)),
        tileStore.deleteDocument(recoveryTileDocumentId(tabId)),
      ]);
    });
  } catch {
    /* ignore best-effort cleanup failures */
  }
}

/** Human summary of a recoverable session, e.g. "Untitled · 1600 × 1000 · 7 layers". */
export function recoverySummary(meta: SessionRecoveryMeta): string {
  const name = meta.name.trim() || 'Untitled';
  const layers = meta.layerCount === 1 ? '1 layer' : meta.layerCount.toString() + ' layers';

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

function captureTileResources(
  document: Document,
  tileDocumentId: string,
  savedAt: number,
  readLayerPixels: (layer: Layer) => RecoveryReadbackPixels | null,
  readMaskPixels: (layer: Layer) => RecoveryReadbackPixels | null,
): TileDocumentResourceSave[] {
  const resources: TileDocumentResourceSave[] = [];

  for (const layer of document.layers) {
    const sourceSize = layerSourceSize(layer);

    if (layer.type === 'raster') {
      const pixels = readLayerPixels(layer);
      assertReadbackMatches(pixels, sourceSize.w, sourceSize.h, `layer "${layer.name}"`);
      resources.push(createResourceSave(
        tileDocumentId,
        layerSourceResourceId(layer.id),
        sourceSize.w,
        sourceSize.h,
        document.revision,
        savedAt,
        pixels.data,
      ));
    }

    if (layer.hasMask) {
      const pixels = readMaskPixels(layer);
      assertReadbackMatches(pixels, sourceSize.w, sourceSize.h, `mask "${layer.name}"`);
      resources.push(createResourceSave(
        tileDocumentId,
        layerMaskResourceId(layer.id),
        sourceSize.w,
        sourceSize.h,
        document.revision,
        savedAt,
        pixels.data,
      ));
    }
  }

  if (document.selection) {
    const rgba = maskToRgba8(document.selection.width, document.selection.height, document.selection.data);
    resources.push(createResourceSave(
      tileDocumentId,
      selectionResourceId(),
      document.selection.width,
      document.selection.height,
      document.revision,
      savedAt,
      rgba,
    ));
  }

  return resources;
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

function estimateTiledSessionBytes(session: StoredTiledSession): number {
  let pixelBytes = 0;

  for (const refs of session.layerResources) {
    pixelBytes += tileReferenceBytes(refs.source);
    pixelBytes += tileReferenceBytes(refs.mask);
  }

  pixelBytes += tileReferenceBytes(session.selectionResource);
  const embeddedProfileBytes = session.document.embeddedColorProfile?.byteLength ?? 0;
  const lutBytes = documentLutAssetBytes(session.document.lutAssets);
  const jsonDocument = { ...session.document, embeddedColorProfile: null };
  const metadataBytes = new TextEncoder().encode(JSON.stringify(
    { ...session, document: jsonDocument },
    (_key, value) => ArrayBuffer.isView(value) ? { byteLength: value.byteLength } : value,
  )).byteLength;

  if (metadataBytes > MAX_RECOVERY_METADATA_BYTES) {
    return Number.POSITIVE_INFINITY;
  }

  const total = pixelBytes + metadataBytes + embeddedProfileBytes + lutBytes;
  return Number.isSafeInteger(total) ? total : Number.POSITIVE_INFINITY;
}

function tileReferenceBytes(reference: RecoveryTileReference | null): number {
  if (!reference || !validDimension(reference.width) || !validDimension(reference.height)) {
    return reference ? Number.POSITIVE_INFINITY : 0;
  }

  const bytes = reference.width * reference.height * 4;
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
  return { ...session, document: await normalizeStoredLutDocument(session.document) };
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
    && Array.isArray(record.layerResources)
    && validViewport(record.viewport)
    && record.layerResources.every(isLayerReferences)
    && (record.selectionResource === null || isTileReference(record.selectionResource));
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
