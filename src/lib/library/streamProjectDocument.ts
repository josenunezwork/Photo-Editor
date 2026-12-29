import type { PixelBuffer } from '@/lib/export/exportFormats';
import { isQuotaExceededError } from '@/lib/platform/errorLog';
import type { RecoveryPixelEncodeInputKind } from '@/lib/platform/recoveryResourceCodec';
import { STORAGE_FULL_OPERATION, StorageFullError } from '@/lib/platform/storageFullCopy';
import type { StoredRecoveryResourceRecord } from '@/lib/platform/tileStore';
import { storedAdjustmentAreas } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';

import { deepCopiesBytes } from './deepHalfPixelPack';
import { cancelFreshTileProvisioningV1, reserveFreshTileProvisioningV1 } from './libraryDb';
import {
  assertPixelBuffer, encodeSnapshotResourceOffThread, enqueueSnapshotMutation, estimateProjectSnapshotBytes, idbAvailable, knownSnapshotHashes,
  metadataBytes, persistWithDepthIfItFits, projectSnapshotBudgetError, projectSnapshotLayerMaskResourceId, projectSnapshotLayerSourceResourceId,
  rgbaBytes, snapshotStore,
  type AuthoritativeSavedProjectDocumentSnapshot, type PreparedProjectDocumentSnapshot, type ProjectDocumentSnapshotResourceRef,
} from './projectDocuments';
import { clearGridDerivatives } from './projectGridDerivativeStore';
import { PROJECT_SNAPSHOT_COMPOSITE_RESOURCE_ID, PROJECT_SNAPSHOT_TILE_DATABASE } from './projectSnapshotCompositeRead';
import {
  normalizeSnapshotSavedSelections, projectSnapshotLayerDeepResourceId, snapshotSavedSelectionsBytes,
} from './projectSnapshotExtras';
import type { SnapshotFidelity } from './types';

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
  const knownHashes = await knownSnapshotHashes();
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
    const isStored = encoded.alreadyStored || (await snapshotStore.storedCasHashes([encoded.contentHash])).size > 0;
    if (!isStored && encoded.compressed) {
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
    const saved = await persistWithDepthIfItFits(prepared, expectedNewTileDocumentId, true, undefined, async () => reservation);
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
