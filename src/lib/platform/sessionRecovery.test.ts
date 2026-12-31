import { storageRoom } from './storageRoom';
import { shortDateText, weekdayText } from '@/lib/shell/timeFormat';
import { IDBFactory, IDBKeyRange, IDBObjectStore, IDBTransaction } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createLutAsset } from '@/model/LutAsset';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from './resourceScope';
import {
  resetRecoveryResourceWorkerClient,
  setRecoveryResourceWorkerFactoryForTests,
  type RecoveryResourceWorkerLike,
} from './recoveryResourceClient';
import { whenResourceIntegrityChecksIdle } from './resourceIntegrityVerify';
import {
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
} from './recoveryResourceCodec';
import type {
  RecoveryResourceWorkerRequest,
  RecoveryResourceWorkerResponse,
} from './recoveryResourceWorkerProtocol';
import { writeLegacyTileDocument } from './legacyTileStore.testFixture';
import { IndexedDbTileStore, extractRgbaTiles, tileFingerprint, tileStorageKey, type PixelRect, type TileDocumentRecord } from './tileStore';
import {
  autosaveUnprotectedTabsSnapshot,
  reportAutosaveOutcome,
  resetAutosaveProtection, autosaveProtectionForTab,
} from './autosaveStatus';
import { autosaveProtectionSnapshot } from './autosaveProtection';

import {
  captureRecoveryCheckpointWitness,
  estimateTiledSessionBytes,
  cleanupRecoveryCheckpoint,
  clearRecoverySessionIfCurrent,
  clearRecoverySession,
  confirmUnchangedRecoveryCheckpoint,
  isTiledRecoverySession,
  loadRecoverySession,
  loadRecoverySessions,
  loadTiledRecoveryMaskFloat32,
  loadTiledRecoveryPixels,
  loadTiledRecoverySnapshot,
  recoveryAgeLabel,
  recoveryCheckpointIdsForDeparture,
  recoveryLayoutFrames,
  migrateRecoveryDocumentMetadata,
  onRecoveryInventoryChange,
  recoverySummary,
  saveRecoverySession,
  saveTiledRecoverySession,
  type RecoveryDocumentMetadata,
  type RecoveryLockManager, RECOVERY_CAS_TILE_SIZE, readRecoveryInventory, type RecoveryReadbackPixels, type StoredTiledSession, noteRecoverySavepoint, recoverySavepointCovers, recoveryCheckpointNewerThanSave, loadRecoveryLayerMasks, loadUnreadRecoveryMasks,
} from './sessionRecovery';
import { Compositor } from '@/engine/Compositor';
import { RECOVERY_STARTUP_NOTICE_COPY } from '@/ui/canvas/recoverySessionCopy';
import { holdRecoveryCopy, releaseRecoveryCopy } from './recoveryHold';

describe('recoverySummary', () => {
  it('migrates a literal pre-layout tiled-v2 document to an empty frame list', () => {
    const literal = { width: 1200, height: 628 } as unknown as Pick<Document, 'height' | 'layoutFrames' | 'width'>;
    expect(recoveryLayoutFrames(literal)).toEqual([]);
  });

  it('uses the migration builder for a literal old tiled document while retaining metadata', () => {
    const literal = { ...createDocument({ name: 'Legacy tiled', width: 2, height: 2 }), layoutFrames: undefined } as unknown as RecoveryDocumentMetadata;
    expect(migrateRecoveryDocumentMetadata(literal)).toMatchObject({ name: 'Legacy tiled', layoutFrames: [] });
  });

  it('formats name, size, and pluralized layer count', () => {
    expect(recoverySummary({ name: 'Poster', width: 1600, height: 1000, layerCount: 7, savedAt: 0 })).toBe(
      'Poster · 1600 × 1000 · 7 layers',
    );
  });

  it('singularizes one layer and falls back the name', () => {
    expect(recoverySummary({ name: '  ', width: 800, height: 600, layerCount: 1, savedAt: 0 })).toBe(
      'Untitled · 800 × 600 · 1 layer',
    );
  });
});

describe('recoveryAgeLabel', () => {
  const base = 1_000_000_000_000;

  it('reads "just now" under a minute', () => {
    expect(recoveryAgeLabel(base, base + 10_000)).toBe('just now');
  });

  it('reads minutes', () => {
    expect(recoveryAgeLabel(base, base + 3 * 60_000)).toBe('3 min ago');
    expect(recoveryAgeLabel(base, base + 60_000)).toBe('1 min ago');
  });

  it('reads hours', () => {
    expect(recoveryAgeLabel(base, base + 2 * 3_600_000)).toBe('2 hr ago');
  });

  it('reads yesterday, then the weekday, then the date', () => {
    expect(recoveryAgeLabel(base, base + 24 * 3_600_000)).toBe('yesterday');
    expect(recoveryAgeLabel(base, base + 3 * 86_400_000)).toBe(weekdayText(base));
    expect(recoveryAgeLabel(base, base + 30 * 86_400_000)).toBe(shortDateText(base, base + 30 * 86_400_000));
  });

  it('answers a stored time no date can hold with a dash', () => {
    expect(recoveryAgeLabel(9e15, base)).toBe('—');
  });

  it('never goes negative for a future timestamp', () => {
    expect(recoveryAgeLabel(base + 5000, base)).toBe('just now');
  });
});

describe('IndexedDB guards (no IDB in node test env)', () => {
  it('save/clear no-op and load returns null when IndexedDB is unavailable', async () => {
    await expect(saveRecoverySession(new Uint8Array([1, 2, 3]), { name: 'x', width: 1, height: 1, layerCount: 1, savedAt: 0 })).resolves.toBeUndefined();
    await expect(loadRecoverySession()).resolves.toBeNull();
    // No IndexedDB means nothing was ever stored, so the discard is complete.
    await expect(clearRecoverySession()).resolves.toBe(true);
  });
});

describe('IndexedDB recovery persistence', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('persists, loads, and clears a binary recovery session', async () => {
    const archive = new Uint8Array([0x50, 0x4b, 3, 4, 9, 8, 7]);
    const meta = { name: 'Recovered poster', width: 1600, height: 1000, layerCount: 7, savedAt: 1234 };

    await saveRecoverySession(archive, meta);

    const stored = await loadRecoverySession();
    expect(stored).toEqual({ ...meta, archive });
    expect(stored && !isTiledRecoverySession(stored) ? stored.archive : null).not.toBe(archive);

    await clearRecoverySession();
    await expect(loadRecoverySession()).resolves.toBeNull();
  });

  it('loads a literal tiled-v2 record written before layout frames and migrates it publicly', async () => {
    const tabId = 'literal old'; const documentId = 'recovery-v2/' + encodeURIComponent(tabId);
    const document = createDocument({ name: 'Literal old', width: 2, height: 2 });
    const { layoutFrames: _legacyLayoutFrames, ...legacyDocument } = document;
    const payload = { kind: 'tiled-v2' as const, tabId, tileDocumentId: documentId, viewport: { zoom: 1, panX: 0, panY: 0 }, name: document.name, width: 2, height: 2, layerCount: 0, savedAt: 1, document: { ...legacyDocument, selection: null }, layerResources: [], selectionResource: null };
    await writeLegacyTileDocument({ documentId, estimatedBytes: 1, payload, resourceIds: [], savedAt: 1, sessionKey: tabId, version: 1 }, []);
    const loaded = await loadRecoverySession(tabId);
    expect(loaded && isTiledRecoverySession(loaded) ? migrateRecoveryDocumentMetadata(loaded.document).layoutFrames : null).toEqual([]);
    await expect(cleanupRecoveryCheckpoint(tabId)).resolves.toMatchObject({ outcome: 'failed', witness: null });
    await expect(loadRecoverySession(tabId)).resolves.toBeTruthy();
  });

  it('serializes rapid saves so the most recent invocation wins', async () => {
    const first = saveRecoverySession(new Uint8Array([1]), {
      name: 'first',
      width: 1,
      height: 1,
      layerCount: 1,
      savedAt: 1,
    });
    const second = saveRecoverySession(new Uint8Array([2]), {
      name: 'second',
      width: 2,
      height: 2,
      layerCount: 2,
      savedAt: 2,
    });

    await Promise.all([first, second]);

    await expect(loadRecoverySession()).resolves.toEqual({
      archive: new Uint8Array([2]),
      name: 'second',
      width: 2,
      height: 2,
      layerCount: 2,
      savedAt: 2,
    });
  });

  it('orders a clear after an in-flight save', async () => {
    const save = saveRecoverySession(new Uint8Array([1, 2, 3]), {
      name: 'stale',
      width: 10,
      height: 10,
      layerCount: 1,
      savedAt: 1,
    });
    const clear = clearRecoverySession();

    await Promise.all([save, clear]);

    await expect(loadRecoverySession()).resolves.toBeNull();
  });

  it('continues the recovery mutation queue when a synchronous write failure has no abort event', async () => {
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new Error('injected recovery write failure');
    });
    const abort = vi.spyOn(IDBTransaction.prototype, 'abort').mockImplementationOnce(() => undefined);
    await saveRecoverySession(new Uint8Array([1]), { name: 'failed', width: 1, height: 1, layerCount: 1, savedAt: 1 });
    put.mockRestore();
    abort.mockRestore();

    await saveRecoverySession(new Uint8Array([2]), { name: 'second', width: 2, height: 2, layerCount: 1, savedAt: 2 });
    await clearRecoverySession();
    await expect(loadRecoverySession()).resolves.toBeNull();
  });

  it('keeps independent dirty-tab records and clears only the saved tab', async () => {
    const meta = { width: 10, height: 10, layerCount: 1, savedAt: 1 };
    await saveRecoverySession(new Uint8Array([1]), { ...meta, name: 'First' }, 'tab-first');
    await saveRecoverySession(new Uint8Array([2]), { ...meta, name: 'Second', savedAt: 2 }, 'tab-second');

    await expect(loadRecoverySessions()).resolves.toEqual([
      expect.objectContaining({ tabId: 'tab-second', name: 'Second', archive: new Uint8Array([2]) }),
      expect.objectContaining({ tabId: 'tab-first', name: 'First', archive: new Uint8Array([1]) }),
    ]);

    await clearRecoverySession('tab-first');
    await expect(loadRecoverySession('tab-first')).resolves.toBeNull();
    await expect(loadRecoverySession('tab-second')).resolves.toEqual(
      expect.objectContaining({ tabId: 'tab-second', name: 'Second' }),
    );
  });

  it('stores structured metadata with tiled source, mask, and selection pixels', async () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 2, height: 2, hasMask: true });
    const source = new Uint8Array([
      255, 0, 0, 255, 0, 255, 0, 255,
      0, 0, 255, 255, 255, 255, 255, 128,
    ]);
    const mask = new Uint8Array([
      255, 255, 255, 255, 128, 128, 128, 255,
      64, 64, 64, 255, 0, 0, 0, 255,
    ]);
    const selection = createSelectionFromMask(2, 2, new Float32Array([1, 0.5, 0.25, 0]), 3);
    const document = {
      ...createDocument({ name: 'Tile recovery', width: 2, height: 2, layers: [layer], activeLayerId: layer.id }),
      selection,
    };
    const readLayerPixels = vi.fn(() => ({ width: 2, height: 2, data: source }));
    const readMaskPixels = vi.fn(() => ({ width: 2, height: 2, data: mask }));

    // Mask and selection carry identical 2×2 8-bit coverage [255, 128, 64, 0], so content-addressing writes 2 unique resources and reuses 1.
    await expect(saveTiledRecoverySession({
      document,
      readLayerPixels,
      readMaskPixels,
      tabId: 'tab-tiled',
      viewport: { zoom: 1.5, panX: 12, panY: -4, fit: true },
    })).resolves.toMatchObject({ status: 'saved', writtenTiles: 2, unchangedTiles: 1 });

    const stored = await loadRecoverySession('tab-tiled');
    expect(stored && isTiledRecoverySession(stored) ? stored : null).toMatchObject({
      kind: 'tiled-v2',
      name: 'Tile recovery',
      tabId: 'tab-tiled',
      viewport: { zoom: 1.5, panX: 12, panY: -4, fit: true },
      document: { selection: { width: 2, height: 2, feather: 3 } },
    });

    if (!stored || !isTiledRecoverySession(stored)) throw new Error('Expected tiled recovery session.');
    const snapshot = await loadTiledRecoverySnapshot(stored);
    if (!snapshot) throw new Error('Expected coherent recovery snapshot.');
    const sourceReference = snapshot.session.layerResources[0]?.source;
    const maskReference = snapshot.session.layerResources[0]?.mask;
    expect(sourceReference ? (await loadTiledRecoveryPixels(snapshot, sourceReference))?.data : null).toEqual(source);
    expect(maskReference ? (await loadTiledRecoveryPixels(snapshot, maskReference))?.data : null).toEqual(mask);
    const selectionPixels = snapshot.session.selectionResource
      ? await loadTiledRecoveryPixels(snapshot, snapshot.session.selectionResource)
      : null;
    expect(Array.from(selectionPixels?.data.filter((_, index) => index % 4 === 0) ?? [])).toEqual([255, 128, 64, 0]);
  });

  it('deep-clones text runs into the checkpoint and re-normalizes them on restore', async () => {
    const layer = createRasterLayer({ name: 'Headline', width: 2, height: 2 });
    layer.text = {
      align: 'left',
      bold: false,
      color: '#ffffff',
      content: 'Launch the thing now',
      fontFamily: 'Inter',
      fontSize: 16,
      italic: false,
      letterSpacing: 0,
      lineHeight: 1.25,
      runs: [{ start: 0, end: 6, style: { bold: true, fontSize: 48 } }],
      x: 0,
      y: 0,
    };
    const document = createDocument({ activeLayerId: layer.id, height: 2, layers: [layer], name: 'Runs', width: 2 });

    await expect(saveTiledRecoverySession({
      document,
      readLayerPixels: () => ({ data: new Uint8Array(16), height: 2, width: 2 }),
      readMaskPixels: () => null,
      tabId: 'tab-runs',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    })).resolves.toMatchObject({ status: 'saved' });

    // A post-checkpoint edit must not reach into the record that claims to
    // describe the moment before it.
    (layer.text.runs as unknown as Array<{ start: number }>)[0]!.start = 99;

    const stored = await loadRecoverySession('tab-runs');
    if (!stored || !isTiledRecoverySession(stored)) throw new Error('Expected tiled recovery session.');

    expect(stored.document.layers[0]?.text?.runs).toEqual([{ start: 0, end: 6, style: { bold: true, fontSize: 48 } }]);
    expect(migrateRecoveryDocumentMetadata(stored.document).layers[0]?.text?.runs)
      .toEqual([{ start: 0, end: 6, style: { bold: true, fontSize: 48 } }]);
  });

  it('repairs malformed restored runs without dropping the text sidecar', () => {
    const layer = createRasterLayer({ name: 'Headline', width: 2, height: 2 });
    layer.text = {
      align: 'left',
      bold: false,
      color: '#ffffff',
      content: 'Launch',
      fontFamily: 'Inter',
      fontSize: 16,
      italic: false,
      letterSpacing: 0,
      lineHeight: 1.25,
      runs: [{ start: 4, end: 900, style: { bold: true } }, { start: 0, end: 2, style: {} }],
      x: 0,
      y: 0,
    };
    const document = createDocument({ height: 2, layers: [layer], name: 'Runs', width: 2 });
    const migrated = migrateRecoveryDocumentMetadata({ ...document, selection: null });

    expect(migrated.layers[0]?.text?.content).toBe('Launch');
    expect(migrated.layers[0]?.text?.runs).toEqual([{ start: 4, end: 6, style: { bold: true } }]);
  });

  it('retains and counts an opaque source through tiled recovery', async () => {
    const layer = createRasterLayer({ name: 'Preview', width: 2, height: 2 });
    layer.smartObject = { version: 1, name: 'Preview', originalSourceId: 'embedded-recovery' };
    const document = createDocument({ name: 'Source', width: 2, height: 2, layers: [layer], originalEmbeddedSources: { 'embedded-recovery': new Blob([new Uint8Array([4, 5, 6])]) } });
    await saveTiledRecoverySession({ document, readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16) }), readMaskPixels: () => null, tabId: 'source-tab', viewport: { zoom: 1, panX: 0, panY: 0 } });
    const stored = await loadRecoverySession('source-tab');
    if (!stored || !isTiledRecoverySession(stored)) throw new Error('Expected tiled recovery session.');
    expect(stored.document.layers[0]!.smartObject?.originalSourceId).toBe('embedded-recovery');
    expect([...new Uint8Array(await stored.document.originalEmbeddedSources!['embedded-recovery']!.arrayBuffer())]).toEqual([4, 5, 6]);
    const larger = { ...stored, document: { ...stored.document, originalEmbeddedSources: { 'embedded-recovery': new Blob([new Uint8Array(10)]) } } };
    expect(estimateTiledSessionBytes(larger) - estimateTiledSessionBytes(stored)).toBe(7);
  });

  it('migrates a tiled checkpoint LUT map into an immutable null-prototype map', async () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 2, height: 2 });
    const asset = await createLutAsset('lut-recovery', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.4) });
    const document = createDocument({ name: 'LUT checkpoint', width: 2, height: 2, layers: [layer], lutAssets: { [asset.id]: asset } });
    await saveTiledRecoverySession({
      document, readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16) }), readMaskPixels: () => null,
      tabId: 'tab-lut', viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const stored = await loadRecoverySession('tab-lut');
    if (!stored || !isTiledRecoverySession(stored)) throw new Error('Expected tiled recovery session.');
    // `lutAssets` is optional on a stored record (a checkpoint older than LUT
    // assets has none), so assert the load path produced one before reading it.
    const { lutAssets } = stored.document;
    if (!lutAssets) throw new Error('Expected a normalized LUT map on the stored recovery document.');
    expect(Object.getPrototypeOf(lutAssets)).toBeNull();
    const leaked = lutAssets['lut-recovery']!.data;
    leaked[0] = 0;
    expect(lutAssets['lut-recovery']!.data[0]).toBeCloseTo(0.4, 6);
  });

  it('skips GPU readback for an unchanged document revision and fingerprints unchanged tiles after a new revision', async () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 2, height: 2 });
    const document = createDocument({ name: 'Checkpoint', width: 2, height: 2, layers: [layer] });
    const pixels = new Uint8Array(16).fill(42);
    const readLayerPixels = vi.fn(() => ({ width: 2, height: 2, data: pixels }));
    const options = {
      document,
      readLayerPixels,
      readMaskPixels: vi.fn(() => null),
      tabId: 'tab-checkpoint',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    };

    await expect(saveTiledRecoverySession(options)).resolves.toMatchObject({ status: 'saved', writtenTiles: 1 });
    readLayerPixels.mockClear();
    await expect(saveTiledRecoverySession(options)).resolves.toMatchObject({ status: 'unchanged', writtenTiles: 0 });
    expect(readLayerPixels).not.toHaveBeenCalled();

    await expect(saveTiledRecoverySession({ ...options, document: { ...document, revision: document.revision + 1 } })).resolves.toMatchObject({
      status: 'saved',
      unchangedTiles: 1,
      writtenTiles: 0,
    });
  });

  it.each([false, true])('names a matching in-flight checkpoint and checks whether it lands (commit fails: %s)', async (fails) => {
    const tabId = 'tab-departure';
    const before = createDocument({ name: 'Before edit', width: 2, height: 2 });
    const after = { ...before, name: 'After edit', revision: before.revision + 1 };
    const options = {
      document: before,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => null,
      readMaskPixels: () => null,
    };
    const leaving = (document: Document, selections = EMPTY_SAVED_SELECTIONS) =>
      recoveryCheckpointIdsForDeparture(tabId, (captured) => captured === document, selections);
    await expect(saveTiledRecoverySession(options)).resolves.toMatchObject({ status: 'saved' });
    const priorCopy = await loadRecoverySession(tabId);
    const [prior] = leaving(before);
    expect(priorCopy).toMatchObject({ checkpointId: prior });
    expect(prior).toBeDefined();
    expect(leaving(after)).toEqual([]);
    expect(leaving(before, [])).toEqual([]);

    let enteredCommit!: () => void;
    const hasEnteredCommit = new Promise<void>((resolve) => { enteredCommit = resolve; });
    let finishCommit!: () => void;
    const mayFinishCommit = new Promise<void>((resolve) => { finishCommit = resolve; });
    const commit = IndexedDbTileStore.prototype.commitResourceDocument;
    vi.spyOn(IndexedDbTileStore.prototype, 'commitResourceDocument').mockImplementationOnce(async function (this: IndexedDbTileStore, record, hashes) {
      enteredCommit();
      await mayFinishCommit;
      if (fails) throw new Error('Checkpoint transaction aborted.');
      return commit.call(this, record, hashes);
    });
    const saved = saveTiledRecoverySession({ ...options, document: after });
    await hasEnteredCommit;
    const [pending] = leaving(after);
    finishCommit();

    expect(pending).toBeDefined();
    expect(pending).not.toBe(prior);
    await expect(saved).resolves.toMatchObject({ status: fails ? 'failed' : 'saved' });
    expect(leaving(after)).toEqual(fails ? [] : [pending]);
    if (fails) await expect(loadRecoverySession(tabId)).resolves.toEqual(priorCopy);
    else await expect(loadRecoverySession(tabId)).resolves.toMatchObject({ checkpointId: pending, name: after.name });
  });

  it('updates a divergent undo branch whose document revision collides with the previous checkpoint', async () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
    const base = createDocument({ name: 'Branches', width: 1, height: 1, layers: [layer] });
    const firstBranch = { ...base, revision: 7 };
    const divergentBranch = { ...base, name: 'Divergent branch', revision: 7 };
    let pixels = new Uint8Array([10, 20, 30, 255]);
    const options = {
      document: firstBranch,
      readLayerPixels: () => ({ width: 1, height: 1, data: pixels }),
      readMaskPixels: () => null,
      tabId: 'tab-divergent',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    };
    await expect(saveTiledRecoverySession(options)).resolves.toMatchObject({ status: 'saved', writtenTiles: 1 });

    pixels = new Uint8Array([200, 100, 50, 255]);
    await expect(saveTiledRecoverySession({ ...options, document: divergentBranch })).resolves.toMatchObject({
      status: 'saved',
      writtenTiles: 1,
    });
    const stored = await loadRecoverySession('tab-divergent');
    expect(stored && isTiledRecoverySession(stored) ? stored.document.name : null).toBe('Divergent branch');

    if (!stored || !isTiledRecoverySession(stored)) throw new Error('Expected tiled recovery session.');
    const snapshot = await loadTiledRecoverySnapshot(stored);
    if (!snapshot) throw new Error('Expected coherent recovery snapshot.');
    const sourceReference = snapshot.session.layerResources[0]?.source;
    expect(sourceReference ? (await loadTiledRecoveryPixels(snapshot, sourceReference))?.data : null).toEqual(pixels);
  });

  it('keeps a newer checkpoint when a failed cleanup retry still holds the older witness', async () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
    const first = createDocument({ name: 'Before save', width: 1, height: 1, layers: [layer] });
    const tabId = 'tab-stale-cleanup';
    const options = {
      readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) }),
      readMaskPixels: () => null,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    };

    await expect(saveTiledRecoverySession({ ...options, document: first })).resolves.toMatchObject({ status: 'saved' });
    const staleWitness = await captureRecoveryCheckpointWitness(tabId);
    expect(staleWitness).not.toBeNull();

    const newer = { ...first, name: 'After edit', revision: first.revision + 1 };
    await expect(saveTiledRecoverySession({ ...options, document: newer })).resolves.toMatchObject({ status: 'saved' });
    await expect(clearRecoverySessionIfCurrent(staleWitness!)).resolves.toBe('superseded');

    const retained = await loadRecoverySession(tabId);
    expect(retained && isTiledRecoverySession(retained) ? retained.document.name : null).toBe('After edit');
  });

  it('preserves a retained legacy archive while cleaning its modern tiled companion', async () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
    const document = createDocument({ name: 'Mixed', width: 1, height: 1, layers: [layer] });
    const tabId = 'tab-mixed-cleanup';
    await saveTiledRecoverySession({
      document,
      readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    await saveRecoverySession(new Uint8Array([9, 8, 7]), { name: 'Legacy residue', width: 1, height: 1, layerCount: 1, savedAt: 2 }, tabId);
    await expect(cleanupRecoveryCheckpoint(tabId)).resolves.toMatchObject({ outcome: 'failed', witness: null });
    const retained = await loadRecoverySession(tabId);
    expect(retained && !isTiledRecoverySession(retained) ? retained.name : null).toBe('Legacy residue');
  });

  it('abandons a superseded document object before reading live GPU pixels', async () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
    const document = createDocument({ name: 'Superseded', width: 1, height: 1, layers: [layer] });
    const readLayerPixels = vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array(4) }));

    await expect(saveTiledRecoverySession({
      document,
      isCurrent: () => false,
      readLayerPixels,
      readMaskPixels: () => null,
      tabId: 'tab-superseded',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    })).resolves.toMatchObject({ status: 'superseded' });
    expect(readLayerPixels).not.toHaveBeenCalled();
    await expect(loadRecoverySession('tab-superseded')).resolves.toBeNull();
  });

  it('keeps the last recovery copy when the next one could not be opened again', async () => {
    const layer = createRasterLayer({ name: 'Photo', width: 2, height: 2 });
    const document = createDocument({ name: 'Kept', width: 2, height: 2, layers: [layer] });
    const save = (next: typeof document) => saveTiledRecoverySession({
      document: next,
      readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(9) }),
      readMaskPixels: () => null,
      tabId: 'tab-unopenable',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    await expect(save(document)).resolves.toMatchObject({ status: 'saved' });

    // Two documents loading refuses that nothing else in the save does: keys holding `undefined` count towards the
    // loader's 4 MB description limit but not the size estimate, and a selection must be the size of the document.
    const padded = { x: 1, y: 1, text: 'n', createdAt: 1, ['k'.repeat(200)]: undefined };
    const annotations = Array.from({ length: 24_000 }, (_, index) => ({ ...padded, id: `n${index.toString()}` }));
    await expect(save({ ...document, annotations, revision: document.revision + 1 })).resolves.toMatchObject({ status: 'limit' });
    await expect(save({ ...document, selection: createSelectionFromMask(1, 1, new Float32Array([1])), revision: document.revision + 2 })).resolves.toMatchObject({ status: 'failed' });

    const kept = await loadRecoverySession('tab-unopenable');
    expect(kept).toMatchObject({ document: { name: 'Kept', annotations: [] } });
  });

  it('rejects an oversized recovery before reading GPU pixels', async () => {
    const layer = createRasterLayer({ name: 'Huge', width: 18000, height: 18000 });
    const document = createDocument({ name: 'Too large', width: 18000, height: 18000, layers: [layer] });
    const readLayerPixels = vi.fn(() => null);

    await expect(saveTiledRecoverySession({
      document,
      readLayerPixels,
      readMaskPixels: () => null,
      tabId: 'tab-huge',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    })).resolves.toMatchObject({ status: 'limit' });
    expect(readLayerPixels).not.toHaveBeenCalled();
  });

  it('keeps a 50 MP photo with masks, adjustments, selection, and text layer recoverable and stores unchanged pixel resources once', async () => {
    resetAutosaveProtection();
    const width = 8660;
    const height = 5774; // 50,002,840 px (~50.0 MP)
    const photoLayer = { ...createRasterLayer({ name: 'Photo', width, height }), hasMask: true };
    const adjustmentLayer = createAdjustmentLayer({ name: 'Exposure', width, height, effects: [] });
    const textContent = { ...createTextContent(width, height), content: 'Summer Catalogue' };
    const textLayer = { ...createRasterLayer({ name: 'Headline', width, height }), text: textContent, hasMask: true };

    const photoPixels = new Uint8Array(width * height * 4);
    photoPixels.fill(180);
    // Stamp deterministic non-uniform photo detail into tile (0,0) so round-trip verifies exact pixels.
    for (let i = 0; i < 1024; i += 4) {
      photoPixels[i] = (i * 7) & 0xff;
      photoPixels[i + 1] = (i * 13) & 0xff;
      photoPixels[i + 2] = (i * 29) & 0xff;
      photoPixels[i + 3] = 255;
    }

    const maskPixels = new Uint8Array(width * height * 4).fill(255);
    for (let i = 0; i < 4096; i += 4) {
      const v = (i >> 2) & 0xff;
      maskPixels[i] = v;
      maskPixels[i + 1] = v;
      maskPixels[i + 2] = v;
      maskPixels[i + 3] = 255;
    }

    const textPixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < 2048; i += 4) {
      textPixels[i] = 250;
      textPixels[i + 1] = 240;
      textPixels[i + 2] = 220;
      textPixels[i + 3] = 255;
    }

    const selectionMask = new Float32Array(width * height);
    selectionMask[0] = 1;
    selectionMask[1] = 0.5;
    const selection = createSelectionFromMask(width, height, selectionMask);

    const firstDoc: Document = {
      ...createDocument({
        name: '50MP Studio',
        width,
        height,
        layers: [photoLayer, adjustmentLayer, textLayer],
      }),
      selection,
    };

    const photoToken = 'photo-rev-1';
    let photoMaskToken = 'photo-mask-rev-1';
    let textToken = 'text-rev-1';
    const textMaskToken = 'text-mask-rev-1';

    const readPhotoSpy = vi.fn(() => ({ width, height, data: photoPixels }));
    const readTextSpy = vi.fn(() => ({ width, height, data: textPixels }));
    const readMaskSpy = vi.fn((layer: { id: string }) => ({
      width,
      height,
      data: layer.id === photoLayer.id ? maskPixels : new Uint8Array(width * height * 4).fill(255),
    }));

    const saveForDoc = (doc: Document) => saveTiledRecoverySession({
      document: doc,
      readLayerPixels: (layer) => (layer.id === photoLayer.id ? readPhotoSpy() : readTextSpy()),
      readMaskPixels: (layer) => readMaskSpy(layer),
      readLayerPixelRevision: (layer) => (layer.id === photoLayer.id ? photoToken : textToken),
      readMaskPixelRevision: (layer) => (layer.id === photoLayer.id ? photoMaskToken : textMaskToken),
      tabId: 'tab-50mp',
      viewport: { zoom: 0.25, panX: 0, panY: 0 },
    });

    const firstResult = await saveForDoc(firstDoc);
    expect(firstResult.status).toBe('saved');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'protected', tabCount: 0 });
    expect(readPhotoSpy).toHaveBeenCalledTimes(1);
    expect(readTextSpy).toHaveBeenCalledTimes(1);

    // Checkpoint 2: adjustment/opacity metadata change + text edit. Unchanged 50 MP photo & masks must NOT be re-read!
    textToken = 'text-rev-2';
    const updatedTextLayer = {
      ...textLayer,
      opacity: 0.85,
      text: { ...textContent, content: 'Autumn Catalogue' },
    };
    const secondDoc: Document = {
      ...firstDoc,
      revision: firstDoc.revision + 1,
      layers: [photoLayer, { ...adjustmentLayer, opacity: 0.7 }, updatedTextLayer],
    };
    const secondResult = await saveForDoc(secondDoc);
    expect(secondResult.status).toBe('saved');
    expect(readPhotoSpy).toHaveBeenCalledTimes(1);
    expect(readMaskSpy).toHaveBeenCalledTimes(2); // Only from checkpoint 1 (2 masked layers); 0 calls on checkpoint 2!
    expect(readTextSpy).toHaveBeenCalledTimes(2);

    // Checkpoint 3: mask brush stroke on photo mask only -> photo pixels & text pixels are still NOT re-read!
    photoMaskToken = 'photo-mask-rev-2';
    maskPixels[0] = 42;
    maskPixels[1] = 42;
    maskPixels[2] = 42;
    const thirdDoc: Document = {
      ...secondDoc,
      revision: secondDoc.revision + 1,
    };
    const thirdResult = await saveForDoc(thirdDoc);
    expect(thirdResult.status).toBe('saved');
    expect(readPhotoSpy).toHaveBeenCalledTimes(1);
    expect(readTextSpy).toHaveBeenCalledTimes(2);
    expect(readMaskSpy).toHaveBeenCalledTimes(3); // Only photoLayer's mask read on checkpoint 3!

    // Restore the checkpoint and verify the 50 MP photo, updated mask, and updated text metadata round-trip intact.
    const offered = await loadRecoverySession('tab-50mp');
    expect(offered && isTiledRecoverySession(offered)).toBe(true);
    if (!offered || !isTiledRecoverySession(offered)) {
      throw new Error('Expected recoverable 50 MP tiled session.');
    }
    expect(offered.document.layers[2]?.text?.content).toBe('Autumn Catalogue');
    const snapshot = await loadTiledRecoverySnapshot(offered);
    expect(snapshot).not.toBeNull();
    const restoredPhoto = await loadTiledRecoveryPixels(snapshot!, offered.layerResources[0]!.source!);
    const restoredMask = await loadTiledRecoveryPixels(snapshot!, offered.layerResources[0]!.mask!);
    expect(restoredPhoto?.data.subarray(0, 1024)).toEqual(photoPixels.subarray(0, 1024));
    expect(restoredMask?.data[0]).toBe(42);
    snapshot?.release();
    // Hashes and stores 50 MP twice: 4 s alone, 10 s beside a few jobs, past
    // the 30 s default only when the whole unit run shares a busy machine.
  }, 120_000);

  it('reads both legacy v1 archive records and older uncompressed tiled-v2 records without checkpointId', async () => {
    // 1. Legacy v1 archive record in gimpshop-recovery.
    const legacyArchive = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
    await saveRecoverySession(
      legacyArchive,
      { name: 'Old V1 Session', width: 640, height: 480, layerCount: 2, savedAt: 1700000000000 },
      'tab-legacy-v1',
    );
    const loadedV1 = await loadRecoverySession('tab-legacy-v1');
    expect(loadedV1).not.toBeNull();
    expect(loadedV1 && !isTiledRecoverySession(loadedV1)).toBe(true);
    if (!loadedV1 || isTiledRecoverySession(loadedV1)) {
      throw new Error('Expected legacy v1 session.');
    }
    expect(loadedV1.name).toBe('Old V1 Session');
    expect(loadedV1.archive).toEqual(legacyArchive);

    // 2. Pre-checkpointId, pre-compression tiled-v2 record with omitted newer Document fields and raw StoredTiles.
    const oldLayer = createRasterLayer({ name: 'Old Layer', width: 16, height: 16 });
    const rawOldDoc: Record<string, unknown> = {
      ...createDocument({ name: 'Old Tiled V2', width: 16, height: 16, layers: [oldLayer] }),
      selection: null,
    };
    delete rawOldDoc.annotations;
    delete rawOldDoc.layoutFrames;
    delete rawOldDoc.lutAssets;
    delete rawOldDoc.originalEmbeddedSources;

    const oldTabId = 'tab-old-tiled-v2';
    const oldTileDocId = `recovery-v2/${encodeURIComponent(oldTabId)}`;
    const oldPixels = new Uint8Array(16 * 16 * 4).fill(99);
    const oldTiles = extractRgbaTiles(oldPixels, 16, 16, undefined, 256);

    await writeLegacyTileDocument(
      {
        documentId: oldTileDocId,
        estimatedBytes: oldPixels.byteLength,
        payload: {
          kind: 'tiled-v2',
          tabId: oldTabId,
          tileDocumentId: oldTileDocId,
          name: 'Old Tiled V2',
          width: 16,
          height: 16,
          layerCount: 1,
          savedAt: 1700000005000,
          viewport: { zoom: 1, panX: 0, panY: 0 },
          document: rawOldDoc,
          layerResources: [{
            layerId: oldLayer.id,
            source: { resourceId: `source/${oldLayer.id}`, width: 16, height: 16, tileSize: 256 },
            mask: null,
          }],
          selectionResource: null,
        },
        resourceIds: [`source/${oldLayer.id}`],
        savedAt: 1700000005000,
        sessionKey: oldTabId,
        version: 1,
      },
      [{
        checkpoint: {
          documentId: oldTileDocId,
          height: 16,
          layerId: `source/${oldLayer.id}`,
          revision: 1,
          savedAt: 1700000005000,
          tileSize: 256,
          width: 16,
        },
        tiles: oldTiles,
      }],
    );

    // Overwrite tile row in IndexedDB to strip `encoding`, matching pre-compression builds on disk.
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('gimpshop-tile-checkpoints');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('tiles', 'readwrite');
        tx.objectStore('tiles').put(
          {
            column: 0,
            row: 0,
            width: 16,
            height: 16,
            data: oldPixels.slice(),
            fingerprint: tileFingerprint(oldPixels),
          },
          tileStorageKey(oldTileDocId, `source/${oldLayer.id}`, { column: 0, row: 0 }),
        );
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });

    const loadedOldTiled = await loadRecoverySession(oldTabId);
    expect(loadedOldTiled && isTiledRecoverySession(loadedOldTiled)).toBe(true);
    if (!loadedOldTiled || !isTiledRecoverySession(loadedOldTiled)) {
      throw new Error('Expected old tiled-v2 session.');
    }
    expect(loadedOldTiled.checkpointId).toBeUndefined();
    const migratedDoc = migrateRecoveryDocumentMetadata(loadedOldTiled.document);
    expect(migratedDoc.annotations).toEqual([]);
    expect(migratedDoc.layoutFrames).toEqual([]);

    const oldSnapshot = await loadTiledRecoverySnapshot(loadedOldTiled);
    expect(oldSnapshot).not.toBeNull();
    const restoredOldPixels = await loadTiledRecoveryPixels(
      oldSnapshot!,
      loadedOldTiled.layerResources[0]!.source!,
    );
    expect(restoredOldPixels?.data).toEqual(oldPixels);
    oldSnapshot?.release();

    // 3. Compressed-tile tiled-v2 record with checkpointId and mask8-rle/solid-rgba8 tiles (no contentHash).
    const v2CompressedLayer = { ...createRasterLayer({ name: 'Compressed V2', width: 32, height: 32 }), hasMask: true };
    const v2CompressedDoc = createDocument({ name: 'Compressed Tiled V2', width: 32, height: 32, layers: [v2CompressedLayer] });
    const v2TabId = 'tab-compressed-tiled-v2';
    const v2TileDocId = `recovery-v2/${encodeURIComponent(v2TabId)}`;
    const v2SourcePixels = new Uint8Array(32 * 32 * 4).fill(210);
    const v2MaskPixels = new Uint8Array(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i += 1) {
      const v = i < 512 ? 255 : 0;
      v2MaskPixels[i * 4] = v;
      v2MaskPixels[i * 4 + 1] = v;
      v2MaskPixels[i * 4 + 2] = v;
      v2MaskPixels[i * 4 + 3] = 255;
    }
    await writeLegacyTileDocument(
      {
        documentId: v2TileDocId,
        estimatedBytes: 1024,
        payload: {
          checkpointId: 'legacy-cp-1',
          kind: 'tiled-v2',
          tabId: v2TabId,
          tileDocumentId: v2TileDocId,
          name: 'Compressed Tiled V2',
          width: 32,
          height: 32,
          layerCount: 1,
          savedAt: 1700000010000,
          viewport: { zoom: 1, panX: 0, panY: 0 },
          document: { ...v2CompressedDoc, selection: null },
          layerResources: [{
            layerId: v2CompressedLayer.id,
            source: { resourceId: `source/${v2CompressedLayer.id}`, width: 32, height: 32, tileSize: 256 },
            mask: { resourceId: `mask/${v2CompressedLayer.id}`, width: 32, height: 32, tileSize: 256 },
          }],
          selectionResource: null,
        },
        resourceIds: [`source/${v2CompressedLayer.id}`, `mask/${v2CompressedLayer.id}`],
        savedAt: 1700000010000,
        sessionKey: v2TabId,
        version: 1,
      },
      [
        {
          checkpoint: { documentId: v2TileDocId, height: 32, layerId: `source/${v2CompressedLayer.id}`, revision: 1, savedAt: 1700000010000, tileSize: 256, width: 32 },
          tiles: extractRgbaTiles(v2SourcePixels, 32, 32, undefined, 256),
        },
        {
          checkpoint: { documentId: v2TileDocId, height: 32, layerId: `mask/${v2CompressedLayer.id}`, revision: 1, savedAt: 1700000010000, tileSize: 256, width: 32 },
          tiles: extractRgbaTiles(v2MaskPixels, 32, 32, undefined, 256),
        },
      ],
    );

    const loadedCompressedV2 = await loadRecoverySession(v2TabId);
    if (!loadedCompressedV2 || !isTiledRecoverySession(loadedCompressedV2)) {
      throw new Error('Expected compressed tiled-v2 session.');
    }
    const compressedV2Snap = await loadTiledRecoverySnapshot(loadedCompressedV2);
    expect(compressedV2Snap).not.toBeNull();
    expect((await loadTiledRecoveryPixels(compressedV2Snap!, loadedCompressedV2.layerResources[0]!.source!))?.data).toEqual(v2SourcePixels);
    const restoredLegacyMaskFloat = await loadTiledRecoveryMaskFloat32(compressedV2Snap!, loadedCompressedV2.layerResources[0]!.mask!);
    expect(restoredLegacyMaskFloat?.data[0]).toBe(1);
    expect(restoredLegacyMaskFloat?.data[512]).toBe(0);
    compressedV2Snap?.release();
  });

  it('writes incrementally across duplicate, group, paint, merge, and 8-bit mask edits and garbage-collects unreferenced resources', async () => {
    const width = 64;
    const height = 48;
    const baseLayer = createRasterLayer({ name: 'Photo', width, height });
    const dupLayer = createRasterLayer({ name: 'Photo copy', width, height });
    const basePixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < basePixels.length; i += 4) {
      basePixels[i] = (i * 5) & 0xff;
      basePixels[i + 1] = (i * 11) & 0xff;
      basePixels[i + 2] = (i * 17) & 0xff;
      basePixels[i + 3] = 255;
    }
    const paintedPixels = basePixels.slice();
    for (let i = 0; i < 256; i += 4) {
      paintedPixels[i] = 255;
      paintedPixels[i + 1] = 30;
      paintedPixels[i + 2] = 10;
    }
    const mergedPixels = paintedPixels.slice();
    mergedPixels[512] = 99;
    const maskPixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      const v = i % 2 === 0 ? 255 : 64;
      maskPixels[i * 4] = v;
      maskPixels[i * 4 + 1] = v;
      maskPixels[i * 4 + 2] = v;
      maskPixels[i * 4 + 3] = 255;
    }

    let dupData = basePixels;
    const baseRev = 'rev-base-1';
    let dupRev = 'rev-dup-1';
    const mergedLayer = { ...createRasterLayer({ name: 'Merged', width, height }), hasMask: true };
    const mergedRev = 'rev-merged-1';
    let maskRev = 'rev-mask-1';

    const readBase = vi.fn(() => ({ width, height, data: basePixels }));
    const readDup = vi.fn(() => ({ width, height, data: dupData }));
    const readMerged = vi.fn(() => ({ width, height, data: mergedPixels }));
    const readMask = vi.fn(() => ({ width, height, data: maskPixels }));

    const save = (doc: Document) => saveTiledRecoverySession({
      document: doc,
      readLayerPixels: (layer) => {
        if (layer.id === baseLayer.id) return readBase();
        if (layer.id === dupLayer.id) return readDup();
        return readMerged();
      },
      readMaskPixels: () => readMask(),
      readLayerPixelRevision: (layer) => {
        if (layer.id === baseLayer.id) return baseRev;
        if (layer.id === dupLayer.id) return dupRev;
        return mergedRev;
      },
      readMaskPixelRevision: () => maskRev,
      tabId: 'tab-workflow',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });

    // 1. Duplicated photo: 2 layers share identical content hash -> written once!
    const docDuplicated = createDocument({
      name: 'Workflow',
      width,
      height,
      layers: [baseLayer, dupLayer],
    });
    const r1 = await save(docDuplicated);
    expect(r1).toMatchObject({ status: 'saved', writtenResources: 1, reusedResources: 1 });
    const store = new IndexedDbTileStore();
    expect((await store.listResourceKeys()).size).toBe(1);

    // Verify duplicated layers sharing one contentHash both restore intact.
    const dupOffer = await loadRecoverySession('tab-workflow');
    const dupSnap = await loadTiledRecoverySnapshot(dupOffer as Parameters<typeof loadTiledRecoverySnapshot>[0]);
    expect((await loadTiledRecoveryPixels(dupSnap!, (dupOffer as { layerResources: Array<{ source: NonNullable<Parameters<typeof loadTiledRecoveryPixels>[1]> }> }).layerResources[0]!.source))?.data).toEqual(basePixels);
    expect((await loadTiledRecoveryPixels(dupSnap!, (dupOffer as { layerResources: Array<{ source: NonNullable<Parameters<typeof loadTiledRecoveryPixels>[1]> }> }).layerResources[1]!.source))?.data).toEqual(basePixels);
    dupSnap?.release();

    // 2. Grouped: metadata-only change -> 0 readbacks, 0 resource writes!
    const group = createGroupLayer({ name: 'Subject Group', width, height });
    const docGrouped: Document = {
      ...docDuplicated,
      revision: docDuplicated.revision + 1,
      layers: [
        { ...baseLayer, parentId: group.id },
        { ...dupLayer, parentId: group.id },
        group,
      ],
    };
    const r2 = await save(docGrouped);
    expect(r2).toMatchObject({ status: 'saved', writtenResources: 0, reusedResources: 2 });
    expect(readBase).toHaveBeenCalledTimes(1);
    expect(readDup).toHaveBeenCalledTimes(1);

    // 3. Painted on dupLayer only -> baseLayer is NOT re-read, only dupLayer is written!
    dupData = paintedPixels;
    dupRev = 'rev-dup-2';
    const docPainted: Document = {
      ...docGrouped,
      revision: docGrouped.revision + 1,
    };
    const r3 = await save(docPainted);
    expect(r3).toMatchObject({ status: 'saved', writtenResources: 1, reusedResources: 1 });
    expect(readBase).toHaveBeenCalledTimes(1);
    expect(readDup).toHaveBeenCalledTimes(2);
    expect((await store.listResourceKeys()).size).toBe(2);

    // 4. Merged + Masked: old basePixels and paintedPixels resources become unreferenced and are garbage-collected!
    const docMergedAndMasked: Document = {
      ...docPainted,
      revision: docPainted.revision + 1,
      layers: [{ ...mergedLayer, parentId: group.id }, group],
    };
    const r4 = await save(docMergedAndMasked);
    expect(r4).toMatchObject({ status: 'saved', writtenResources: 2, collectedResources: 2 });
    const keysAfterMerge = await store.listResourceKeys();
    expect(keysAfterMerge.size).toBe(2);
    expect([...keysAfterMerge].some((key) => key.startsWith('mask8:'))).toBe(true);
    expect([...keysAfterMerge].some((key) => key.startsWith('rgba8:'))).toBe(true);

    // 5. Mask paint: merged raster layer is NOT re-read; old mask resource is garbage-collected!
    maskRev = 'rev-mask-2';
    maskPixels[0] = 17;
    maskPixels[1] = 17;
    maskPixels[2] = 17;
    const r5 = await save({ ...docMergedAndMasked, revision: docMergedAndMasked.revision + 1 });
    expect(r5).toMatchObject({ status: 'saved', writtenResources: 1, reusedResources: 1, collectedResources: 1 });
    expect(readMerged).toHaveBeenCalledTimes(1);
    expect((await store.listResourceKeys()).size).toBe(2);

    const finalOffer = await loadRecoverySession('tab-workflow');
    if (!finalOffer || !isTiledRecoverySession(finalOffer)) throw new Error('Expected final session.');
    const finalSnap = await loadTiledRecoverySnapshot(finalOffer);
    expect((await loadTiledRecoveryPixels(finalSnap!, finalOffer.layerResources[0]!.source!))?.data).toEqual(mergedPixels);
    const restoredMaskFloat = await loadTiledRecoveryMaskFloat32(finalSnap!, finalOffer.layerResources[0]!.mask!);
    expect(restoredMaskFloat?.data[0]).toBeCloseTo(17 / 255, 5);
    expect(restoredMaskFloat?.data[1]).toBeCloseTo(64 / 255, 5);
    finalSnap?.release();
  });

  it('restores the last complete checkpoint after a simulated crash mid-write, never a torn one', async () => {
    const width = 16;
    const height = 16;
    const layerA = createRasterLayer({ name: 'Layer A', width, height });
    const layerB = createRasterLayer({ name: 'Layer B', width, height });
    const docV1 = createDocument({ name: 'Complete V1', width, height, layers: [layerA, layerB] });

    const aV1 = new Uint8Array(width * height * 4).fill(11);
    const bV1 = new Uint8Array(width * height * 4).fill(22);
    const aV2 = new Uint8Array(width * height * 4).fill(111);
    const bV2 = new Uint8Array(width * height * 4).fill(222);

    let useV2 = false;
    const save = (doc: Document) => saveTiledRecoverySession({
      document: doc,
      readLayerPixels: (layer) => ({
        width,
        height,
        data: layer.id === layerA.id ? (useV2 ? aV2 : aV1) : (useV2 ? bV2 : bV1),
      }),
      readMaskPixels: () => null,
      tabId: 'tab-crash-guard',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });

    await expect(save(docV1)).resolves.toMatchObject({ status: 'saved', writtenResources: 2 });

    // Crash scenario 1: Layer A's v2 resource lands on disk, then crash hits before Layer B writes
    // AND process terminates before cleanup GC can run.
    useV2 = true;
    const docV2: Document = { ...docV1, name: 'Torn V2', revision: docV1.revision + 1 };
    const realPutResource = IndexedDbTileStore.prototype.putResource;
    const putSpy = vi.spyOn(IndexedDbTileStore.prototype, 'putResources').mockImplementation(async function (this: IndexedDbTileStore, records) {
      if (records.length > 0) {
        await realPutResource.call(this, records[0]!);
      }
      throw new Error('Simulated process crash mid-resource-write');
    });
    const gcSpy = vi.spyOn(IndexedDbTileStore.prototype, 'collectUnreferencedResources').mockRejectedValueOnce(
      new Error('Process terminated before cleanup'),
    );

    await expect(save(docV2)).resolves.toMatchObject({ status: 'failed' });
    putSpy.mockRestore();
    gcSpy.mockRestore();

    // Crash scenario 2: Layer A's v2 resource is already on disk, and a storage fault skips
    // persisting Layer B's v2 resource while commitResourceDocument attempts to write metadata.
    const skipSecondPut = vi.spyOn(IndexedDbTileStore.prototype, 'putResources').mockImplementation(async (records) => ({
      writtenResources: records.length,
      reusedResources: 0,
      writtenBytes: 64,
    }));
    await expect(save({ ...docV2, revision: docV2.revision + 1 })).resolves.toMatchObject({ status: 'failed' });
    skipSecondPut.mockRestore();

    // Simulate reload: restore MUST return Complete V1 with [aV1, bV1], never Torn V2 or missing pixels.
    const restoredOffer = await loadRecoverySession('tab-crash-guard');
    expect(restoredOffer && isTiledRecoverySession(restoredOffer)).toBe(true);
    if (!restoredOffer || !isTiledRecoverySession(restoredOffer)) {
      throw new Error('Expected Complete V1 checkpoint to survive mid-write crash.');
    }
    expect(restoredOffer.name).toBe('Complete V1');
    expect(restoredOffer.document.name).toBe('Complete V1');

    const snapshot = await loadTiledRecoverySnapshot(restoredOffer);
    expect(snapshot).not.toBeNull();
    const restoredA = await loadTiledRecoveryPixels(snapshot!, restoredOffer.layerResources[0]!.source!);
    const restoredB = await loadTiledRecoveryPixels(snapshot!, restoredOffer.layerResources[1]!.source!);
    expect(restoredA?.data).toEqual(aV1);
    expect(restoredB?.data).toEqual(bV1);
    snapshot?.release();
  });

  it('checks navigator.storage.estimate(), reclaims unreferenced resources first, and reports per-document quota exhaustion when truly out of space', async () => {
    resetAutosaveProtection();
    const width = 32;
    const height = 32;
    const layer = createRasterLayer({ name: 'Photo', width, height });
    const doc1 = createDocument({ name: 'Harbour Dawn', width, height, layers: [layer] });

    const pixels1 = new Uint8Array(width * height * 4);
    for (let i = 0; i < pixels1.length; i += 1) pixels1[i] = (i * 19) & 0xff;
    const pixels2 = new Uint8Array(width * height * 4);
    for (let i = 0; i < pixels2.length; i += 1) pixels2[i] = (i * 31 + 7) & 0xff;

    // Seed an unreferenced orphan resource in IndexedDB so GC can reclaim space.
    const store = new IndexedDbTileStore();
    await store.putResource({
      contentHash: 'rgba8:4x4:orphan',
      format: 'rgba8',
      width: 4,
      height: 4,
      rawByteLength: 64,
      byteLength: 64,
      compression: 'raw',
      compressedChecksum: 0x050c5d1f,
      data: new Uint8Array(64),
      savedAt: 1,
    }).catch(() => undefined);
    // Write a valid orphan via save + manual doc delete without GC.
    await saveTiledRecoverySession({
      document: createDocument({ name: 'Temp', width, height, layers: [layer] }),
      readLayerPixels: () => ({ width, height, data: pixels2 }),
      readMaskPixels: () => null,
      tabId: 'tab-orphan-seed',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('gimpshop-tile-checkpoints');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('documents', 'readwrite');
        tx.objectStore('documents').delete('recovery-v2/tab-orphan-seed');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
    expect((await store.listResourceKeys()).size).toBe(1);

    // 1. Estimate starts full until GC frees the orphan resource, then reports room: save succeeds!
    const estimateCalls: number[] = [];
    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn(async () => {
          const liveResources = (await store.listResourceKeys()).size;
          estimateCalls.push(liveResources);
          return {
            usage: liveResources > 0 ? 99_990 : 1_000,
            quota: 100_000,
          };
        }),
      },
    });

    const recoveredResult = await saveTiledRecoverySession({
      document: doc1,
      readLayerPixels: () => ({ width, height, data: pixels1 }),
      readMaskPixels: () => null,
      tabId: 'tab-quota-test',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    expect(recoveredResult.status).toBe('saved');
    expect(recoveredResult.collectedResources).toBeGreaterThanOrEqual(1);
    expect(estimateCalls.length).toBeGreaterThanOrEqual(2);
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'protected', tabCount: 0 });

    // 2. Truly out of space even after GC: returns 'quota', keeps doc1 intact, and names "Harbour Dawn".
    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn(async () => ({ usage: 100_000, quota: 100_000 })),
      },
    });

    const doc2: Document = { ...doc1, name: 'Harbour Dawn', revision: doc1.revision + 1 };
    const quotaResult = await saveTiledRecoverySession({
      document: doc2,
      readLayerPixels: () => ({ width, height, data: pixels2 }),
      readMaskPixels: () => null,
      tabId: 'tab-quota-test',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    expect(quotaResult.status).toBe('quota');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'quota', tabCount: 1 });
    expect(autosaveUnprotectedTabsSnapshot()).toEqual([
      { tabId: 'tab-quota-test', code: 'quota', documentName: 'Harbour Dawn', requiredBytes: expect.any(Number) },
    ]);

    // Prior complete checkpoint (doc1 / pixels1) remains intact on disk.
    const surviving = await loadRecoverySession('tab-quota-test');
    expect(surviving && isTiledRecoverySession(surviving) ? surviving.document.revision : null).toBe(doc1.revision);

    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 0, quota: 100_000 }) } });
    const beforeResources = await store.listResourceKeys();
    const put = IDBObjectStore.prototype.put;
    for (const storeName of ['resources', 'documents']) {
      const quota = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
        if (this.name === storeName) throw new DOMException('Injected quota refusal.', 'QuotaExceededError');
        return put.apply(this, args);
      });
      try {
        const refused = await saveTiledRecoverySession({
          document: doc2,
          readLayerPixels: () => ({ width, height, data: pixels2 }),
          readMaskPixels: () => null,
          tabId: 'tab-quota-test',
          viewport: { zoom: 1, panX: 0, panY: 0 },
        });
        expect(refused).toMatchObject({ status: 'quota', requiredBytes: expect.any(Number), writtenBytes: 0 });
      } finally { quota.mockRestore(); }
    }
    expect(await store.listResourceKeys()).toEqual(beforeResources);
    const afterRefusal = await loadRecoverySession('tab-quota-test');
    expect(afterRefusal && isTiledRecoverySession(afterRefusal) ? afterRefusal.document.revision : null).toBe(doc1.revision);
  });

  it('clears only the requested tiled tab and its tile document', async () => {
    const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
    const document = createDocument({ name: 'One', width: 1, height: 1, layers: [layer] });
    const save = (tabId: string) => saveTiledRecoverySession({
      document: { ...document, id: `doc-${tabId}`, name: tabId },
      readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    await save('tab-one');
    await save('tab-two');
    const first = await loadRecoverySession('tab-one');

    if (!first || !isTiledRecoverySession(first) || !first.layerResources[0]?.source) {
      throw new Error('Expected first tiled session.');
    }

    await clearRecoverySession('tab-one');
    await expect(loadRecoverySession('tab-one')).resolves.toBeNull();
    await expect(loadTiledRecoverySnapshot(first)).resolves.toBeNull();
    await expect(loadRecoverySession('tab-two')).resolves.toMatchObject({ kind: 'tiled-v2', tabId: 'tab-two' });
  });
});

describe('more recovery copies than one window can have tabs', () => {
  const MANY = 60;
  const viewport = { zoom: 1, panX: 0, panY: 0 };
  let estimate: () => Promise<{ quota: number; usage: number }>;

  beforeEach(() => {
    resetAutosaveProtection();
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    estimate = async () => ({ quota: 1e12, usage: 0 });
    vi.stubGlobal('navigator', { userAgent: 'recovery-many-copies-test', storage: { estimate: () => estimate() } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function save(tabId: string, name: string, shade: number, write: typeof saveTiledRecoverySession = saveTiledRecoverySession) {
    const layer = createRasterLayer({ name: 'Pixels', width: 2, height: 2 });
    return write({
      document: createDocument({ name, width: 2, height: 2, layers: [layer], activeLayerId: layer.id }),
      readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16).fill(shade) }),
      readMaskPixels: () => null,
      tabId,
      viewport,
    });
  }

  /** What earlier crashes left: one copy for each tab that was open, never restored and never deleted. */
  async function crashedCopies(count = MANY) {
    for (let index = 0; index < count; index++) await save(`crashed-${index.toString()}`, `Crashed ${index.toString()}`, index);
  }

  async function shadeOf(tabId: string) {
    const session = await loadRecoverySession(tabId);
    if (!session || !isTiledRecoverySession(session)) return null;
    const snapshot = await loadTiledRecoverySnapshot(session);
    const pixels = snapshot && await loadTiledRecoveryPixels(snapshot, session.layerResources[0]!.source!);
    snapshot?.release();
    return pixels?.data[0] ?? null;
  }

  it('stores the newest work and each later edit of it, and deletes none of the others', async () => {
    await crashedCopies();
    await expect(save('newest', 'Newest', 201)).resolves.toMatchObject({ status: 'saved' });
    await expect(save('newest', 'Newest, edited', 202)).resolves.toMatchObject({ status: 'saved' });
    expect(autosaveProtectionSnapshot().code).toBe('protected');
    expect(await shadeOf('newest')).toBe(202);

    const stored = await loadRecoverySessions({ lockManager: null });
    expect(stored).toHaveLength(MANY + 1);
    expect(stored.filter((session) => session.tabId === 'newest')).toHaveLength(1);
    for (const index of [0, 1, MANY - 1]) expect(await shadeOf(`crashed-${index.toString()}`)).toBe(index);
  });

  it('counts neither older-format copies nor the tabs of another window against it', async () => {
    for (let index = 0; index < 20; index++) {
      await saveRecoverySession(new Uint8Array([index + 1]), { name: 'Archive', width: 1, height: 1, layerCount: 1, savedAt: index + 1 }, `archive-${index.toString()}`);
    }
    vi.resetModules();
    const other = await import('./sessionRecovery');
    const tabs = Array.from({ length: 24 }, (_, index) => index);
    const results = await Promise.all(tabs.flatMap((index) => [
      save(`here-${index.toString()}`, 'Here', index + 1),
      save(`there-${index.toString()}`, 'There', index + 101, other.saveTiledRecoverySession),
    ]));
    expect(results.map((result) => result.status)).toEqual(results.map(() => 'saved'));
    for (const index of tabs) {
      expect(await shadeOf(`here-${index.toString()}`)).toBe(index + 1);
      expect(await shadeOf(`there-${index.toString()}`)).toBe(index + 101);
    }
    await saveRecoverySession(new Uint8Array([99]), { name: 'Archive', width: 1, height: 1, layerCount: 1, savedAt: 99 }, 'archive-late');
    expect(await loadRecoverySessions({ lockManager: null })).toHaveLength(69);
  });

  it('stores the pixels again when another window cleans them up before the copy names them', async () => {
    vi.resetModules();
    const other = new (await import('./tileStore')).IndexedDbTileStore();
    const put = IndexedDbTileStore.prototype.putResources;
    let cleanups = 0;
    const puts = vi.spyOn(IndexedDbTileStore.prototype, 'putResources').mockImplementation(async function (this: IndexedDbTileStore, records) {
      const result = await put.call(this, records);
      if (cleanups > 0) {
        cleanups -= 1;
        await other.collectUnreferencedResources();
      }
      return result;
    });
    cleanups = 1;
    await expect(save('newest', 'Newest', 201)).resolves.toMatchObject({ status: 'saved' });
    expect(puts).toHaveBeenCalledTimes(2);
    expect(await shadeOf('newest')).toBe(201);

    puts.mockClear();
    cleanups = Infinity;
    await expect(save('newest', 'Newest, edited', 202)).resolves.toMatchObject({ status: 'failed' });
    expect(puts).toHaveBeenCalledTimes(5);
    expect(await shadeOf('newest')).toBe(201);
  });

  it('says storage is full when it is, keeps every copy, and protects the work once there is room', async () => {
    await crashedCopies();
    await save('newest', 'Newest', 201);
    estimate = async () => ({ quota: 1000, usage: 1000 });
    await storageRoom({ fresh: true });
    await expect(save('newest', 'Newest, edited', 202)).resolves.toMatchObject({ status: 'quota' });
    expect(autosaveProtectionSnapshot().code).toBe('quota');
    expect(await shadeOf('newest')).toBe(201);
    expect(await loadRecoverySessions({ lockManager: null })).toHaveLength(MANY + 1);

    estimate = async () => ({ quota: 1e12, usage: 0 });
    await expect(save('newest', 'Newest, edited', 202)).resolves.toMatchObject({ status: 'saved' });
    expect(await shadeOf('newest')).toBe(202);
  });

  it('does not read every stored copy just to save one', async () => {
    await crashedCopies(3);
    const readAll = vi.spyOn(IndexedDbTileStore.prototype, 'loadDocuments');
    await expect(save('newest', 'Newest', 201)).resolves.toMatchObject({ status: 'saved' });
    expect(readAll).not.toHaveBeenCalled();
  });
});

describe('recovery session ownership', () => {
  /**
   * A hand-rolled `RecoveryLockManager`. `held` models locks other contexts own;
   * an `ifAvailable` probe of one of them hands the callback `null`, which is
   * how the Web Locks API reports "someone else has it".
   */
  interface LockDouble extends RecoveryLockManager {
    readonly acquired: string[];
    readonly probed: string[];
    readonly released: string[];
  }

  function lockDouble(heldByOthers: string[] = []): LockDouble {
    const acquired: string[] = [];
    const probed: string[] = [];
    const released: string[] = [];
    const held = new Set(heldByOthers);

    return {
      acquired,
      probed,
      released,
      request: async <T,>(
        name: string,
        options: { ifAvailable?: boolean; mode?: 'exclusive' },
        callback: (lock: unknown) => Promise<T> | T,
      ): Promise<T> => {
        if (options.ifAvailable) {
          probed.push(name);
          return callback(held.has(name) ? null : {});
        }

        acquired.push(name);
        held.add(name);
        const result = callback({});
        // The exclusive request settles only when the holder lets go, which is
        // how the release reaches this double.
        void Promise.resolve(result).then(() => { released.push(name); held.delete(name); }, () => undefined);
        return result;
      },
    };
  }

  const ownerLock = (tabId: string): string =>
    scopedResourceName(PROCESS_RESOURCE_NAMES.recoverySessionOwner) + ':' + tabId;

  async function writeCheckpoint(tabId: string, name = 'Live edit'): Promise<void> {
    const layer = createRasterLayer({ name: 'Pixels', width: 2, height: 2 });
    await saveTiledRecoverySession({
      document: createDocument({ name, width: 2, height: 2, layers: [layer], activeLayerId: layer.id }),
      readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16) }),
      readMaskPixels: () => null,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  }

  const tabIds = ['tab-owned', 'tab-open', 'tab-throws', 'tab-rejects', 'tab-self', 'tab-crashed', 'tab-cleared', 'tab-mixed-retained'];

  beforeEach(() => {
    resetAutosaveProtection();
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    // Default to a context with no ambient lock manager, so a checkpoint
    // written here models the record another window left behind rather than
    // one this module holds. The two self-ownership cases stub over this.
    vi.stubGlobal('navigator', { userAgent: 'recovery-ownership-test' });
  });

  afterEach(async () => {
    // `ownerLockReleases` is module state; a test that acquired must let go or
    // the next test's self-held check reads the wrong answer.
    for (const tabId of tabIds) await clearRecoverySession(tabId);
    resetAutosaveProtection();
    vi.unstubAllGlobals();
  });

  it('hides a checkpoint whose owner lock is held by another context', async () => {
    await writeCheckpoint('tab-owned');
    const manager = lockDouble([ownerLock('tab-owned')]);

    await expect(loadRecoverySessions({ lockManager: manager })).resolves.toEqual([]);
    expect(manager.probed).toEqual([ownerLock('tab-owned')]);
  });

  it('offers a checkpoint to every overlapping read in this context', async () => {
    await writeCheckpoint('tab-crashed');
    // A real `ifAvailable` probe holds the lock until its request settles, and
    // the request settles only after the release, so an overlapping probe of
    // the same name is handed `null`.
    const probing = new Set<string>();
    const manager: RecoveryLockManager = {
      request: async <T,>(name: string, _options: { ifAvailable?: boolean }, callback: (lock: unknown) => Promise<T> | T): Promise<T> => {
        if (probing.has(name)) return callback(null);
        probing.add(name);
        const result = await callback({});
        await new Promise((resolve) => setTimeout(resolve, 0));
        probing.delete(name);
        return result;
      },
    };

    const reads = await Promise.all([1, 2, 3].map(() => loadRecoverySessions({ lockManager: manager })));
    expect(reads.map((sessions) => sessions.map((session) => session.tabId))).toEqual([['tab-crashed'], ['tab-crashed'], ['tab-crashed']]);
  });

  it('reports each settled save and deletion to inventory listeners until they unsubscribe', async () => {
    const listener = vi.fn();
    const stop = onRecoveryInventoryChange(listener);
    await writeCheckpoint('tab-cleared');
    expect(listener).toHaveBeenCalledTimes(1);
    await clearRecoverySession('tab-cleared');
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    await writeCheckpoint('tab-cleared');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('offers every checkpoint when no lock manager exists', async () => {
    await writeCheckpoint('tab-open');

    await expect(loadRecoverySessions({ lockManager: null })).resolves.toMatchObject([{ tabId: 'tab-open' }]);
  });

  it('offers every checkpoint when the lock manager throws', async () => {
    await writeCheckpoint('tab-throws');
    const manager: RecoveryLockManager = {
      request: () => { throw new TypeError('locks unavailable in this context'); },
    };

    await expect(loadRecoverySessions({ lockManager: manager })).resolves.toMatchObject([{ tabId: 'tab-throws' }]);
  });

  it('offers every checkpoint when the lock manager rejects', async () => {
    await writeCheckpoint('tab-rejects');
    const manager: RecoveryLockManager = {
      request: () => Promise.reject(new DOMException('aborted', 'AbortError')),
    };

    await expect(loadRecoverySessions({ lockManager: manager })).resolves.toMatchObject([{ tabId: 'tab-rejects' }]);
  });

  it('offers a checkpoint whose owner lock this module itself holds', async () => {
    const ambient = lockDouble();
    vi.stubGlobal('navigator', { locks: ambient });
    await writeCheckpoint('tab-self');
    expect(ambient.acquired).toEqual([ownerLock('tab-self')]);

    // `ifAvailable` reports a self-held lock as unavailable, so a probe here
    // would hide this window's own crashed record.
    const probe = lockDouble([ownerLock('tab-self')]);
    await expect(loadRecoverySessions({ lockManager: probe })).resolves.toMatchObject([{ tabId: 'tab-self' }]);
    expect(probe.probed).toEqual([]);
  });

  it('does not suppress an older record for a tab that never wrote a checkpoint', async () => {
    // The record a now-crashed window left behind; that window took the lock
    // and its process is gone, so nothing holds it any more.
    await writeCheckpoint('tab-crashed', 'Crashed edit');

    const ambient = lockDouble();
    vi.stubGlobal('navigator', { locks: ambient });
    // This window's autosave is superseded before `tileStore.saveDocument`, so
    // no checkpoint of its own landed and it claims no ownership.
    await expect(saveTiledRecoverySession({
      document: createDocument({ name: 'Superseded', width: 2, height: 2 }),
      isCurrent: () => false,
      readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(16) }),
      readMaskPixels: () => null,
      tabId: 'tab-crashed',
      viewport: { zoom: 1, panX: 0, panY: 0 },
    })).resolves.toMatchObject({ status: 'superseded' });
    expect(ambient.acquired).toEqual([]);

    await expect(loadRecoverySessions()).resolves.toMatchObject([{ tabId: 'tab-crashed' }]);
  });

  it('releases the owner lock when the session is cleared', async () => {
    const ambient = lockDouble();
    vi.stubGlobal('navigator', { locks: ambient });
    await writeCheckpoint('tab-cleared');
    expect(ambient.released).toEqual([]);

    await clearRecoverySession('tab-cleared');
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });

    expect(ambient.released).toEqual([ownerLock('tab-cleared')]);
  });

  it('releases tiled protection when a retained legacy archive leaves no tiled checkpoint', async () => {
    const tabId = 'tab-mixed-retained';
    const ambient = lockDouble();
    vi.stubGlobal('navigator', { locks: ambient });
    await writeCheckpoint(tabId);
    await saveRecoverySession(
      new Uint8Array([9, 8, 7]),
      { name: 'Legacy residue', width: 2, height: 2, layerCount: 1, savedAt: 2 },
      tabId,
    );

    reportAutosaveOutcome(tabId, 'failed');
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'failed', tabCount: 1 });
    await expect(cleanupRecoveryCheckpoint(tabId)).resolves.toMatchObject({ outcome: 'failed', witness: null });
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });

    expect(ambient.released).toEqual([ownerLock(tabId)]);
    expect(autosaveProtectionSnapshot()).toEqual({ code: 'protected', tabCount: 0 });
    const retained = await loadRecoverySession(tabId);
    expect(retained && !isTiledRecoverySession(retained) ? retained.name : null).toBe('Legacy residue');
  });
});

describe('recovery database open stall protection', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('times out a stalled open so the mutation queue keeps advancing', async () => {
    vi.useFakeTimers();
    // A fake IndexedDB whose open() request never fires success/error/blocked,
    // simulating a version upgrade wedged by an old tab.
    const open = vi.fn(() => ({
      onupgradeneeded: null,
      onsuccess: null,
      onerror: null,
      onblocked: null,
      result: null,
    }));
    vi.stubGlobal('indexedDB', { open });

    const meta = { name: 'x', width: 1, height: 1, layerCount: 1, savedAt: 0 };
    const first = saveRecoverySession(new Uint8Array([1]), meta);
    // Best-effort save must settle via the timeout instead of hanging forever.
    await vi.advanceTimersByTimeAsync(8000);
    await expect(first).resolves.toBeUndefined();
    expect(open).toHaveBeenCalled();

    // The serialized recovery queue is not wedged: a follow-up mutation still runs.
    const openCallsAfterFirst = open.mock.calls.length;
    const second = saveRecoverySession(new Uint8Array([2]), { ...meta, savedAt: 1 });
    await vi.advanceTimersByTimeAsync(8000);
    await expect(second).resolves.toBeUndefined();
    expect(open.mock.calls.length).toBeGreaterThan(openCallsAfterFirst);
  });
});

function executeRecoveryWorkerRequest(
  message: RecoveryResourceWorkerRequest,
): { response: RecoveryResourceWorkerResponse; transfer: Transferable[] } {
  if (message.type === 'encode') {
    const pixels = new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
    const encoded = encodeRecoveryPixelResource({
      kind: message.kind,
      width: message.width,
      height: message.height,
      pixels,
      knownHashes: message.knownHashes.length > 0 ? new Set(message.knownHashes) : undefined,
    });
    const buffer = encoded.compressed ? (encoded.compressed.buffer as ArrayBuffer) : null;
    return {
      response: {
        type: 'encoded',
        requestId: message.requestId,
        contentHash: encoded.contentHash,
        format: encoded.format,
        width: encoded.width,
        height: encoded.height,
        rawByteLength: encoded.rawByteLength,
        alreadyStored: encoded.alreadyStored,
        compression: encoded.compression,
        byteLength: encoded.byteLength,
        compressedChecksum: encoded.compressedChecksum,
        buffer,
      },
      transfer: buffer ? [buffer] : [],
    };
  }
  const compressed = new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
  const decoded = decodeRecoveryPixelResource({
    contentHash: message.contentHash,
    format: message.format,
    width: message.width,
    height: message.height,
    rawByteLength: message.rawByteLength,
    compression: message.compression,
    compressedChecksum: message.compressedChecksum,
    compressed,
  });
  if (!decoded) {
    return { response: { type: 'decoded', requestId: message.requestId, ok: false }, transfer: [] };
  }
  const rawBuffer = decoded.data.buffer as ArrayBuffer;
  return {
    response: {
      type: 'decoded',
      requestId: message.requestId,
      ok: true,
      format: decoded.format,
      width: decoded.width,
      height: decoded.height,
      buffer: rawBuffer,
      byteLength: decoded.data.byteLength,
      byteOffset: decoded.data.byteOffset,
    },
    transfer: [rawBuffer],
  };
}

describe('pooled recovery capture, batched writes, and concurrent decode guards', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    resetAutosaveProtection();
  });

  afterEach(() => {
    resetRecoveryResourceWorkerClient();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('pipelines multi-layer capture across the worker pool in deterministic order with knownHashes dedup and one batched putResources call', async () => {
    let activeWorkers = 0;
    let maxActiveWorkers = 0;
    let requestCounter = 0;

    setRecoveryResourceWorkerFactoryForTests(() => {
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          const seq = requestCounter;
          requestCounter += 1;
          activeWorkers += 1;
          maxActiveWorkers = Math.max(maxActiveWorkers, activeWorkers);
          const cloned = structuredClone(request, { transfer });
          // Reverse-stagger delays so later layers finish before earlier layers.
          const delayMs = Math.max(1, 20 - seq * 3);
          setTimeout(() => {
            activeWorkers -= 1;
            const { response, transfer: resTransfer } = executeRecoveryWorkerRequest(cloned);
            worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
          }, delayMs);
        },
        terminate: vi.fn(),
      };
      return worker;
    });

    const W = 16;
    const H = 16;
    const layers = Array.from({ length: 6 }, (_, i) => createRasterLayer({
      name: `Layer ${i}`,
      width: W,
      height: H,
      hasMask: i === 2,
    }));
    const pixelsByLayerId = new Map<string, Uint8Array>();
    for (let i = 0; i < layers.length; i += 1) {
      // Layers 0 and 3 share identical pixels; Layers 1 and 4 share identical pixels.
      const seed = i % 3;
      const data = new Uint8Array(W * H * 4);
      for (let p = 0; p < data.length; p += 4) {
        data[p] = (seed * 60 + (p >> 2)) & 0xff;
        data[p + 1] = (seed * 40) & 0xff;
        data[p + 2] = 90;
        data[p + 3] = 255;
      }
      pixelsByLayerId.set(layers[i]!.id, data);
    }
    const maskData = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      const v = (i * 11) & 0xff;
      maskData.set([v, v, v, 255], i * 4);
    }

    const doc = createDocument({ name: 'Pooled 6-layer', width: W, height: H, layers });
    const putResourcesSpy = vi.spyOn(IndexedDbTileStore.prototype, 'putResources');
    const putResourceSpy = vi.spyOn(IndexedDbTileStore.prototype, 'putResource');

    const res = await saveTiledRecoverySession({
      document: doc,
      tabId: 'tab-pooled-save',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: (layer) => ({ width: W, height: H, data: pixelsByLayerId.get(layer.id)!.slice() }),
      readMaskPixels: () => ({ width: W, height: H, data: maskData.slice() }),
      transferReadbackBuffers: true,
    });

    expect(res.status).toBe('saved');
    // Actual parallel worker execution bounded to poolSize (4).
    expect(maxActiveWorkers).toBeGreaterThan(1);
    expect(maxActiveWorkers).toBeLessThanOrEqual(4);
    // One batched putResources call; zero per-item putResource calls.
    expect(putResourcesSpy).toHaveBeenCalledTimes(1);
    expect(putResourceSpy).not.toHaveBeenCalled();
    // 3 unique layer rasters + 1 mask = 4 written; 3 duplicate layer rasters reused.
    expect(res.writtenResources).toBe(4);
    expect(res.reusedResources).toBe(3);

    const offer = await loadRecoverySession('tab-pooled-save');
    expect(offer && isTiledRecoverySession(offer)).toBe(true);
    if (!offer || !isTiledRecoverySession(offer)) throw new Error('Expected tiled offer');
    // Deterministic layerResources order matches document.layers.
    expect(offer.layerResources.map((entry) => entry.layerId)).toEqual(layers.map((layer) => layer.id));
    expect(offer.layerResources[0]!.source!.contentHash).toBe(offer.layerResources[3]!.source!.contentHash);
    expect(offer.layerResources[1]!.source!.contentHash).toBe(offer.layerResources[4]!.source!.contentHash);

    const snapshot = await loadTiledRecoverySnapshot(offer);
    expect(snapshot).not.toBeNull();
    const decodedAll = await Promise.all(
      offer.layerResources.map((entry) => loadTiledRecoveryPixels(snapshot!, entry.source!)),
    );
    decodedAll.forEach((decoded, idx) => {
      expect(decoded?.data).toEqual(pixelsByLayerId.get(layers[idx]!.id));
    });
    const decodedMask = await loadTiledRecoveryMaskFloat32(snapshot!, offer.layerResources[2]!.mask!);
    expect(decodedMask).not.toBeNull();
    for (let i = 0; i < W * H; i += 1) {
      expect(Math.round(decodedMask!.data[i]! * 255)).toBe((i * 11) & 0xff);
    }
    snapshot?.release();
  });

  it('guard: a later pipelined encode rejecting while an earlier one is pending raises no unhandled rejection', async () => {
    let seq = 0;
    setRecoveryResourceWorkerFactoryForTests(() => {
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          const mine = seq;
          seq += 1;
          const cloned = structuredClone(request, { transfer });
          setTimeout(() => {
            if (mine === 1) {
              worker.onmessage?.({ data: { type: 'error', requestId: cloned.requestId, message: 'boom' } } as MessageEvent<RecoveryResourceWorkerResponse>);
              return;
            }
            const { response, transfer: resTransfer } = executeRecoveryWorkerRequest(cloned);
            worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
          }, mine === 1 ? 1 : 40);
        },
        terminate: vi.fn(),
      };
      return worker;
    });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const W = 16;
      const H = 16;
      const layers = Array.from({ length: 3 }, (_, i) => createRasterLayer({ name: `L${i}`, width: W, height: H }));
      const doc = createDocument({ name: 'Unhandled rejection', width: W, height: H, layers });
      const outcome = await saveTiledRecoverySession({
        document: doc,
        tabId: 'tab-unhandled-rejection',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: (layer) => {
          const data = new Uint8Array(W * H * 4);
          data.fill(layers.indexOf(layer) * 50 + 7);
          return { width: W, height: H, data };
        },
        readMaskPixels: () => ({ width: W, height: H, data: new Uint8Array(W * H * 4) }),
        transferReadbackBuffers: true,
      }).then((result) => result.status, () => 'rejected');
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(outcome).not.toBe('saved'); // failed save keeps the previous checkpoint
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('guard: a fast-failing selection encode while a layer encode is pending raises no unhandled rejection', async () => {
    let seq = 0;
    setRecoveryResourceWorkerFactoryForTests(() => {
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          const mine = seq;
          seq += 1;
          const cloned = structuredClone(request, { transfer });
          setTimeout(() => {
            if (mine === 1) {
              worker.onmessage?.({ data: { type: 'error', requestId: cloned.requestId, message: 'selection boom' } } as MessageEvent<RecoveryResourceWorkerResponse>);
              return;
            }
            const { response, transfer: resTransfer } = executeRecoveryWorkerRequest(cloned);
            worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
          }, mine === 1 ? 1 : 40);
        },
        terminate: vi.fn(),
      };
      return worker;
    });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const W = 16;
      const H = 16;
      const layer = createRasterLayer({ name: 'L0', width: W, height: H });
      const doc = createDocument({ name: 'Selection unhandled', width: W, height: H, layers: [layer] });
      doc.selection = { width: W, height: H, data: new Float32Array(W * H).fill(1) } as typeof doc.selection;
      const outcome = await saveTiledRecoverySession({
        document: doc,
        tabId: 'tab-selection-unhandled',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: new Uint8Array(W * H * 4).fill(9) }),
        readMaskPixels: () => ({ width: W, height: H, data: new Uint8Array(W * H * 4) }),
        transferReadbackBuffers: true,
      }).then((result) => result.status, () => 'rejected');
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(outcome).not.toBe('saved');
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('guard: concurrent decode of layers sharing one contentHash never detaches the shared buffer under a sibling', async () => {
    // 2050x2050 RGBA8 = 16.81 MiB > 16 MiB EAGER_SNAPSHOT_DECODE_MAX_RAW_BYTES so lazy worker decode runs.
    // 2050x2050 >= 4 MP is stored as a 512x512 tiled CAS grid; distinct tile content ensures uniqueRawBytes > 16 MiB.
    const W = 2050;
    const H = 2050;
    const shared = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      const tileRow = y >> 9;
      const rowOff = y * W * 4;
      for (let x = 0; x < W; x += 1) {
        const off = rowOff + x * 4;
        shared[off] = ((x + tileRow * 37) & 0x7f) + 64;
        shared[off + 1] = ((y + (x >> 9) * 53) & 0xff);
        shared[off + 2] = 200;
        shared[off + 3] = 255;
      }
    }

    const layerA = createRasterLayer({ name: 'Shared A', width: W, height: H });
    const layerB = createRasterLayer({ name: 'Shared B', width: W, height: H });
    const doc = createDocument({ name: 'Shared hash concurrent decode', width: W, height: H, layers: [layerA, layerB] });

    const saved = await saveTiledRecoverySession({
      document: doc,
      tabId: 'tab-shared-hash-guard',
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: W, height: H, data: shared.slice() }),
      readMaskPixels: () => null,
      transferReadbackBuffers: true,
    });
    expect(saved.status).toBe('saved');
    // 2050x2050 at 512x512 = 5x5 = 25 unique tiles for layerA, all 25 reused by layerB.
    expect(saved.writtenResources).toBe(25);
    expect(saved.reusedResources).toBe(25);

    const offer = await loadRecoverySession('tab-shared-hash-guard');
    if (!offer || !isTiledRecoverySession(offer)) throw new Error('Expected tiled offer');
    expect(offer.layerResources[0]!.source!.tiles).toEqual(offer.layerResources[1]!.source!.tiles);

    const snapshot = await loadTiledRecoverySnapshot(offer);
    expect(snapshot).not.toBeNull();

    // Install a worker pool where worker 0's init yields until worker 1 has processed a shared tile first.
    let workerCalls = 0;
    let releaseWorker0: (() => void) | null = null;
    let worker0Released = false;
    const transfersOnShared: number[] = [];
    setRecoveryResourceWorkerFactoryForTests(async () => {
      const idx = workerCalls;
      workerCalls += 1;
      if (idx === 0) {
        await new Promise<void>((resolve) => {
          if (worker0Released) resolve();
          else releaseWorker0 = resolve;
        });
      }
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          transfersOnShared.push(request.byteLength);
          const cloned = structuredClone(request, { transfer });
          const { response, transfer: resTransfer } = executeRecoveryWorkerRequest(cloned);
          if (idx > 0 && !worker0Released) {
            worker0Released = true;
            releaseWorker0?.();
          }
          queueMicrotask(() => {
            worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
          });
        },
        terminate: vi.fn(),
      };
      return worker;
    });

    const [decoded0, decoded1] = await Promise.all([
      loadTiledRecoveryPixels(snapshot!, offer.layerResources[0]!.source!),
      loadTiledRecoveryPixels(snapshot!, offer.layerResources[1]!.source!),
    ]);

    expect(transfersOnShared.length).toBe(50);
    expect(decoded0).not.toBeNull();
    expect(decoded1).not.toBeNull();
    expect(decoded0!.data[0]).toBe(shared[0]);
    expect(decoded0!.data[shared.length - 4]).toBe(shared[shared.length - 4]);
    expect(decoded1!.data[0]).toBe(shared[0]);
    expect(decoded1!.data[shared.length - 4]).toBe(shared[shared.length - 4]);
    expect(decoded0!.data.byteLength).toBe(shared.byteLength);
    expect(decoded1!.data.byteLength).toBe(shared.byteLength);
    snapshot?.release();
  });

  it('rolls back putResources atomically when an invalid record or transaction abort interrupts a batch', async () => {
    const store = new IndexedDbTileStore({ reuseConnection: true });
    const encA = encodeRecoveryPixelResource({ kind: 'rgba8', width: 4, height: 4, pixels: new Uint8Array(64).fill(11) });
    const encB = encodeRecoveryPixelResource({ kind: 'rgba8', width: 4, height: 4, pixels: new Uint8Array(64).fill(22) });

    const recA = {
      contentHash: encA.contentHash,
      format: encA.format,
      width: 4,
      height: 4,
      rawByteLength: encA.rawByteLength,
      byteLength: encA.byteLength,
      compression: encA.compression,
      compressedChecksum: encA.compressedChecksum,
      data: new Blob([encA.compressed! as Uint8Array<ArrayBuffer>]),
      savedAt: 100,
    };
    const invalidB = {
      ...recA,
      contentHash: encB.contentHash,
      byteLength: 0, // Invalid record must fail admission before any write.
    };

    await expect(store.putResources([recA, invalidB])).rejects.toThrow(/Invalid recovery pixel resource record/u);
    expect((await store.listResourceKeys()).size).toBe(0);

    // Valid batch deduplicates within itself and skips keys already on disk.
    const recB = {
      contentHash: encB.contentHash,
      format: encB.format,
      width: 4,
      height: 4,
      rawByteLength: encB.rawByteLength,
      byteLength: encB.byteLength,
      compression: encB.compression,
      compressedChecksum: encB.compressedChecksum,
      data: new Blob([encB.compressed! as Uint8Array<ArrayBuffer>]),
      savedAt: 100,
    };
    await expect(store.putResources([recA, recB, recA])).resolves.toEqual({
      writtenResources: 2,
      reusedResources: 1,
      writtenBytes: recA.byteLength + recB.byteLength,
    });
    await expect(store.putResources([recA, recB])).resolves.toEqual({
      writtenResources: 0,
      reusedResources: 2,
      writtenBytes: 0,
    });
  });

  it('reads an old-shape recovery checkpoint written via singular putResource through the pooled worker decoder', async () => {
    // Write a checkpoint using the exact pre-change storage calls (singular putResource + commitResourceDocument).
    const store = new IndexedDbTileStore({ reuseConnection: false });
    // 1600x1400 x 2 layers = 17.92 MiB > 16 MiB eager decode threshold so both layers decode on the worker pool.
    const W = 1600;
    const H = 1400;
    const rawA = new Uint8Array(W * H * 4);
    const rawB = new Uint8Array(W * H * 4);
    for (let i = 0; i < rawA.length; i += 4) {
      rawA[i] = 10;
      rawA[i + 1] = 20;
      rawA[i + 2] = 30;
      rawA[i + 3] = 255;
      rawB[i] = (i * 13) & 0xff;
      rawB[i + 1] = (i * 29) & 0xff;
      rawB[i + 2] = (i * 47) & 0xff;
      rawB[i + 3] = 255;
    }
    const encA = encodeRecoveryPixelResource({ kind: 'rgba8', width: W, height: H, pixels: rawA });
    const encB = encodeRecoveryPixelResource({ kind: 'rgba8', width: W, height: H, pixels: rawB });
    await store.putResource({
      contentHash: encA.contentHash,
      format: encA.format,
      width: W,
      height: H,
      rawByteLength: encA.rawByteLength,
      byteLength: encA.byteLength,
      compression: encA.compression,
      compressedChecksum: encA.compressedChecksum,
      data: new Blob([encA.compressed! as Uint8Array<ArrayBuffer>]),
      savedAt: 500,
    });
    await store.putResource({
      contentHash: encB.contentHash,
      format: encB.format,
      width: W,
      height: H,
      rawByteLength: encB.rawByteLength,
      byteLength: encB.byteLength,
      compression: encB.compression,
      compressedChecksum: encB.compressedChecksum,
      data: new Blob([encB.compressed! as Uint8Array<ArrayBuffer>]),
      savedAt: 500,
    });

    const layerA = createRasterLayer({ name: 'Old A', width: W, height: H });
    const layerB = createRasterLayer({ name: 'Old B', width: W, height: H });
    const doc = createDocument({ name: 'Old shape checkpoint', width: W, height: H, layers: [layerA, layerB] });
    const tabId = 'tab-old-shape';
    const tileDocumentId = `recovery-v2/${tabId}`;
    const sourceIdA = `source/${layerA.id}`;
    const sourceIdB = `source/${layerB.id}`;
    const payload = {
      kind: 'tiled-v2' as const,
      version: 2 as const,
      checkpointId: 'old-shape-ckpt',
      tabId,
      tileDocumentId,
      name: doc.name,
      width: W,
      height: H,
      layerCount: 2,
      savedAt: 500,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      document: doc,
      layerResources: [
        {
          layerId: layerA.id,
          source: { resourceId: sourceIdA, width: W, height: H, tileSize: 256, contentHash: encA.contentHash, format: encA.format, byteLength: encA.byteLength },
          mask: null,
        },
        {
          layerId: layerB.id,
          source: { resourceId: sourceIdB, width: W, height: H, tileSize: 256, contentHash: encB.contentHash, format: encB.format, byteLength: encB.byteLength },
          mask: null,
        },
      ],
      selectionResource: null,
    };
    await store.commitResourceDocument({
      documentId: tileDocumentId,
      estimatedBytes: encA.byteLength + encB.byteLength + 2048,
      payload,
      resourceIds: [sourceIdA, sourceIdB],
      resourceHashes: [encA.contentHash, encB.contentHash],
      savedAt: 500,
      sessionKey: tabId,
      version: 1,
    }, [encA.contentHash, encB.contentHash]);

    let workerCalls = 0;
    setRecoveryResourceWorkerFactoryForTests(() => {
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          workerCalls += 1;
          const cloned = structuredClone(request, { transfer });
          const { response, transfer: resTransfer } = executeRecoveryWorkerRequest(cloned);
          queueMicrotask(() => {
            worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
          });
        },
        terminate: vi.fn(),
      };
      return worker;
    });

    const offer = await loadRecoverySession(tabId);
    expect(offer && isTiledRecoverySession(offer)).toBe(true);
    if (!offer || !isTiledRecoverySession(offer)) throw new Error('Expected old-shape offer');
    const snapshot = await loadTiledRecoverySnapshot(offer);
    expect(snapshot).not.toBeNull();
    const [decA, decB] = await Promise.all([
      loadTiledRecoveryPixels(snapshot!, offer.layerResources[0]!.source!),
      loadTiledRecoveryPixels(snapshot!, offer.layerResources[1]!.source!),
    ]);
    expect(decA?.data).toEqual(rawA);
    expect(decB?.data).toEqual(rawB);
    expect(workerCalls).toBe(2);
    snapshot?.release();
  });
});

describe('sessionRecovery.delta', () => {
  function makeSyntheticRaster(width: number, height: number, seed: number): Uint8Array {
    const buf = new Uint8Array(width * height * 4);
    let s = seed | 0;
    for (let y = 0; y < height; y += 1) {
      const rowOff = y * width * 4;
      const tileRow = y >> 9;
      for (let x = 0; x < width; x += 1) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        const off = rowOff + x * 4;
        buf[off] = ((x + tileRow * 29 + (s >>> 28)) & 0xff);
        buf[off + 1] = ((y + (x >> 9) * 41) & 0xff);
        buf[off + 2] = ((x ^ y ^ seed) & 0xff);
        buf[off + 3] = 255;
      }
    }
    return buf;
  }

  function paintRect(buf: Uint8Array, width: number, rect: PixelRect, delta: number): void {
    for (let y = rect.y; y < rect.y + rect.h; y += 1) {
      const rowOff = y * width * 4;
      for (let x = rect.x; x < rect.x + rect.w; x += 1) {
        const off = rowOff + x * 4;
        buf[off] = (buf[off]! + delta) & 0xff;
        buf[off + 1] = (buf[off + 1]! ^ 0x55) & 0xff;
        buf[off + 2] = (buf[off + 2]! + delta * 3) & 0xff;
        buf[off + 3] = 255;
      }
    }
  }

  function readRegion(buf: Uint8Array, width: number, rect: PixelRect): RecoveryReadbackPixels {
    const data = new Uint8Array(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row += 1) {
      const srcStart = ((rect.y + row) * width + rect.x) * 4;
      data.set(buf.subarray(srcStart, srcStart + rect.w * 4), row * rect.w * 4);
    }
    return { width: rect.w, height: rect.h, data };
  }

  function assertPixelsBitIdentical(actual: Uint8Array, expected: Uint8Array): void {
    expect(actual.byteLength).toBe(expected.byteLength);
    for (let i = 0; i < expected.byteLength; i += 1) {
      if (actual[i] !== expected[i]) {
        throw new Error(`Pixel mismatch at byte ${i}: got ${actual[i]}, expected ${expected[i]}`);
      }
    }
  }

  async function rewriteDocumentRecord(
    documentId: string,
    mutate: (record: TileDocumentRecord<StoredTiledSession>) => void,
  ): Promise<void> {
    const store = new IndexedDbTileStore();
    const record = await store.loadDocument<StoredTiledSession>(documentId);
    if (!record) throw new Error(`Missing document record ${documentId}`);
    mutate(record);
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('gimpshop-tile-checkpoints');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction('documents', 'readwrite');
        tx.objectStore('documents').put(record, record.documentId);
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    });
  }

  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('512x512 tiled CAS delta recovery checkpoints (>= 4 MP)', () => {
    const W = 2000;
    const H = 2000; // Exactly 4,000,000 px (4x4 grid of 512x512 tiles, 464px right/bottom edges)

    it('stores 512x512 tile grid, reads only dirty tiles via readLayerPixelsRegion, and restores bit-identically', async () => {
      const layer0 = createRasterLayer({ name: 'Photo', width: W, height: H });
      const layer1 = createRasterLayer({ name: 'Overlay', width: W, height: H });
      const pixels0 = makeSyntheticRaster(W, H, 17);
      const pixels1 = makeSyntheticRaster(W, H, 99);
      const doc1 = createDocument({ name: 'Delta photo', width: W, height: H, layers: [layer0, layer1] });

      let rev0 = 1;
      const rev1 = 1;
      let fullReadCount = 0;
      const regionCalls: PixelRect[] = [];

      const first = await saveTiledRecoverySession({
        document: doc1,
        tabId: 'tab-delta-1',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: (layer) => {
          fullReadCount += 1;
          return { width: W, height: H, data: (layer.id === layer0.id ? pixels0 : pixels1).slice() };
        },
        readMaskPixels: () => null,
        readLayerPixelRevision: (layer) => `1:${W}x${H}:1:${layer.id === layer0.id ? rev0 : rev1}`,
        transferReadbackBuffers: true,
      });
      expect(first.status).toBe('saved');
      expect(fullReadCount).toBe(2);
      expect(first.writtenResources).toBe(32); // 16 tiles * 2 layers

      const offer1 = await loadRecoverySession('tab-delta-1');
      if (!offer1 || !isTiledRecoverySession(offer1)) throw new Error('Expected tiled offer');
      const tiles1 = offer1.layerResources[0]!.source!.tiles!;
      expect(offer1.layerResources[0]!.source!.tileSize).toBe(RECOVERY_CAS_TILE_SIZE);
      expect(offer1.layerResources[0]!.source!.contentHash).toBeUndefined();
      expect(tiles1.length).toBe(16);
      expect(tiles1[3]!.width).toBe(464); // right edge 2000 - 3*512
      expect(tiles1[15]!.height).toBe(464); // corner tile

      // Edit a 64x64 stroke strictly inside tile (1, 1): x=600..664, y=600..664
      const stroke1: PixelRect = { x: 600, y: 600, w: 64, h: 64 };
      paintRect(pixels0, W, stroke1, 23);
      rev0 = 2;
      fullReadCount = 0;
      regionCalls.length = 0;

      const second = await saveTiledRecoverySession({
        document: { ...doc1, revision: 2 },
        tabId: 'tab-delta-1',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: (layer) => {
          fullReadCount += 1;
          return { width: W, height: H, data: (layer.id === layer0.id ? pixels0 : pixels1).slice() };
        },
        readLayerPixelsRegion: (layer, rect) => {
          regionCalls.push(rect);
          return readRegion(layer.id === layer0.id ? pixels0 : pixels1, W, rect);
        },
        readMaskPixels: () => null,
        readLayerPixelRevision: (layer) => `1:${W}x${H}:1:${layer.id === layer0.id ? rev0 : rev1}`,
        readLayerDirtyRect: (layer, prevRev) => (
          layer.id === layer0.id && prevRev === `1:${W}x${H}:1:1` ? stroke1 : null
        ),
        transferReadbackBuffers: true,
      });
      expect(second.status).toBe('saved');
      expect(fullReadCount).toBe(0);
      expect(regionCalls).toEqual([{ x: 512, y: 512, w: 512, h: 512 }]);
      expect(second.writtenResources).toBe(1);
      expect(second.reusedResources).toBe(16); // 15 unchanged tiles on layer0 + 1 unchanged layer1
      expect(second.collectedResources).toBe(1); // replaced tile (1, 1) GC'd

      const offer2 = await loadRecoverySession('tab-delta-1');
      if (!offer2 || !isTiledRecoverySession(offer2)) throw new Error('Expected tiled offer 2');
      const tiles2 = offer2.layerResources[0]!.source!.tiles!;
      let changedTiles = 0;
      for (let i = 0; i < 16; i += 1) {
        if (tiles2[i]!.contentHash !== tiles1[i]!.contentHash) {
          changedTiles += 1;
          expect([tiles2[i]!.column, tiles2[i]!.row]).toEqual([1, 1]);
        }
      }
      expect(changedTiles).toBe(1);
      expect(Number.isFinite(estimateTiledSessionBytes(offer2))).toBe(true);

      // Async restore parity
      const snapAsync = await loadTiledRecoverySnapshot(offer2);
      expect(snapAsync).not.toBeNull();
      const restored0 = await loadTiledRecoveryPixels(snapAsync!, offer2.layerResources[0]!.source!);
      const restored1 = await loadTiledRecoveryPixels(snapAsync!, offer2.layerResources[1]!.source!);
      expect(restored0).not.toBeNull();
      expect(restored1).not.toBeNull();
      assertPixelsBitIdentical(restored0!.data, pixels0);
      assertPixelsBitIdentical(restored1!.data, pixels1);
      snapAsync!.release();

      // Sync consume() parity
      const snapSync = await loadTiledRecoverySnapshot(offer2);
      expect(snapSync).not.toBeNull();
      const sync0 = snapSync!.consume(offer2.layerResources[0]!.source!);
      expect(sync0).not.toBeNull();
      assertPixelsBitIdentical(sync0!.data, pixels0);
      snapSync!.release();
    });

    it('handles boundary-straddling rects, corner edge tiles, empty rects, and large-rect / null-region fallbacks', async () => {
      const layer = createRasterLayer({ name: 'Canvas', width: W, height: H });
      const pixels = makeSyntheticRaster(W, H, 51);
      const doc = createDocument({ name: 'Edges', width: W, height: H, layers: [layer] });
      let rev = 1;

      await saveTiledRecoverySession({
        document: doc,
        tabId: 'tab-edges',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: pixels.slice() }),
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
      });

      // 1. Straddling the (512, 512) 4-tile corner
      const cornerStroke: PixelRect = { x: 480, y: 480, w: 64, h: 64 };
      paintRect(pixels, W, cornerStroke, 11);
      rev = 2;
      let regionReads: PixelRect[] = [];
      let fullReads = 0;

      let res = await saveTiledRecoverySession({
        document: { ...doc, revision: 2 },
        tabId: 'tab-edges',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
        readLayerPixelsRegion: (_l, rect) => { regionReads.push(rect); return readRegion(pixels, W, rect); },
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
        readLayerDirtyRect: (_l, prev) => (prev === `1:${W}x${H}:1:1` ? cornerStroke : null),
      });
      expect(res.status).toBe('saved');
      expect(fullReads).toBe(0);
      expect(regionReads.length).toBe(4);
      expect(res.writtenResources).toBe(4);

      // 2. Corner edge tile (3, 3): 464x464
      const edgeStroke: PixelRect = { x: 1900, y: 1900, w: 64, h: 64 };
      paintRect(pixels, W, edgeStroke, 19);
      rev = 3;
      regionReads = [];
      res = await saveTiledRecoverySession({
        document: { ...doc, revision: 3 },
        tabId: 'tab-edges',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
        readLayerPixelsRegion: (_l, rect) => { regionReads.push(rect); return readRegion(pixels, W, rect); },
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
        readLayerDirtyRect: (_l, prev) => (prev === `1:${W}x${H}:1:2` ? edgeStroke : null),
      });
      expect(res.status).toBe('saved');
      expect(fullReads).toBe(0);
      expect(regionReads).toEqual([{ x: 1536, y: 1536, w: 464, h: 464 }]);

      // 3. Empty dirty rect (e.g. mask-only regional edit) -> 0 reads, 0 writes
      rev = 4;
      regionReads = [];
      res = await saveTiledRecoverySession({
        document: { ...doc, revision: 4 },
        tabId: 'tab-edges',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
        readLayerPixelsRegion: (_l, rect) => { regionReads.push(rect); return readRegion(pixels, W, rect); },
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
        readLayerDirtyRect: () => ({ x: 0, y: 0, w: 0, h: 0 }),
      });
      expect(res.status).toBe('saved');
      expect(fullReads).toBe(0);
      expect(regionReads.length).toBe(0);
      expect(res.writtenResources).toBe(0);

      // 4. Large dirty rect (> half of tiles) -> single full-layer readback, still reuses untouched tiles
      const largeRect: PixelRect = { x: 0, y: 0, w: 1600, h: 1500 }; // 12 of 16 tiles
      paintRect(pixels, W, largeRect, 7);
      rev = 5;
      regionReads = [];
      res = await saveTiledRecoverySession({
        document: { ...doc, revision: 5 },
        tabId: 'tab-edges',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
        readLayerPixelsRegion: (_l, rect) => { regionReads.push(rect); return readRegion(pixels, W, rect); },
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
        readLayerDirtyRect: () => largeRect,
      });
      expect(res.status).toBe('saved');
      expect(fullReads).toBe(1);
      expect(regionReads.length).toBe(0);
      expect(res.writtenResources).toBe(12);
      expect(res.reusedResources).toBe(4);

      // 5. Region readback returning null -> falls back to full readback cleanly
      const tinyRect: PixelRect = { x: 10, y: 10, w: 32, h: 32 };
      paintRect(pixels, W, tinyRect, 5);
      rev = 6;
      fullReads = 0;
      res = await saveTiledRecoverySession({
        document: { ...doc, revision: 6 },
        tabId: 'tab-edges',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => { fullReads += 1; return { width: W, height: H, data: pixels.slice() }; },
        readLayerPixelsRegion: () => null,
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:${rev}`,
        readLayerDirtyRect: () => tinyRect,
      });
      expect(res.status).toBe('saved');
      expect(fullReads).toBe(1);
      expect(res.writtenResources).toBe(1);

      const stored = await loadRecoverySession('tab-edges');
      if (!stored || !isTiledRecoverySession(stored)) throw new Error('Expected stored');
      const snap = await loadTiledRecoverySnapshot(stored);
      const restored = await loadTiledRecoveryPixels(snap!, stored.layerResources[0]!.source!);
      assertPixelsBitIdentical(restored!.data, pixels);
      snap!.release();
    });

    it('reads an old-shape monolithic 4 MP CAS checkpoint unchanged and upgrades cleanly on next edit', async () => {
      const store = new IndexedDbTileStore({ reuseConnection: true });
      const layer = createRasterLayer({ name: 'Legacy Monolithic 4MP', width: W, height: H });
      const original = makeSyntheticRaster(W, H, 123);
      const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width: W, height: H, pixels: original });
      const tabId = 'tab-old-mono-4mp';
      const tileDocumentId = `recovery-v2/${tabId}`;
      const sourceId = `source/${layer.id}`;
      const doc = createDocument({ name: 'Old 4MP', width: W, height: H, layers: [layer] });

      await store.putResources([{
        contentHash: encoded.contentHash,
        format: encoded.format,
        width: W,
        height: H,
        rawByteLength: encoded.rawByteLength,
        byteLength: encoded.byteLength,
        compression: encoded.compression,
        compressedChecksum: encoded.compressedChecksum,
        data: new Blob([encoded.compressed! as unknown as BlobPart]),
        savedAt: 100,
      }]);
      await store.commitResourceDocument({
        documentId: tileDocumentId,
        estimatedBytes: encoded.byteLength + 1024,
        payload: {
          kind: 'tiled-v2',
          checkpointId: 'old-mono-ckpt',
          tabId,
          tileDocumentId,
          name: doc.name,
          width: W,
          height: H,
          layerCount: 1,
          savedAt: 100,
          viewport: { zoom: 1, panX: 0, panY: 0 },
          document: doc,
          layerResources: [{
            layerId: layer.id,
            source: {
              resourceId: sourceId,
              width: W,
              height: H,
              tileSize: 256,
              contentHash: encoded.contentHash,
              format: encoded.format,
              byteLength: encoded.byteLength,
            },
            mask: null,
          }],
          selectionResource: null,
        },
        resourceIds: [sourceId],
        resourceHashes: [encoded.contentHash],
        savedAt: 100,
        sessionKey: tabId,
        version: 1,
      }, [encoded.contentHash]);

      // Old monolithic 4 MP row reads unchanged through new code
      const oldOffer = await loadRecoverySession(tabId);
      if (!oldOffer || !isTiledRecoverySession(oldOffer)) throw new Error('Expected old monolithic offer');
      const oldSnap = await loadTiledRecoverySnapshot(oldOffer);
      expect(oldSnap).not.toBeNull();
      const oldPixels = await loadTiledRecoveryPixels(oldSnap!, oldOffer.layerResources[0]!.source!);
      assertPixelsBitIdentical(oldPixels!.data, original);
      oldSnap!.release();

      // Next edit upgrades seamlessly to 512x512 tiled CAS and reclaims old monolithic blob
      const edited = original.slice();
      paintRect(edited, W, { x: 20, y: 20, w: 64, h: 64 }, 41);
      const upgraded = await saveTiledRecoverySession({
        document: { ...doc, revision: 2 },
        tabId,
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: edited.slice() }),
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:2`,
      });
      expect(upgraded.status).toBe('saved');
      expect(upgraded.collectedResources).toBe(1); // old monolithic blob GC'd
      expect(await store.loadRecoveryResource(encoded.contentHash)).toBe('missing');

      const newOffer = await loadRecoverySession(tabId);
      if (!newOffer || !isTiledRecoverySession(newOffer)) throw new Error('Expected upgraded offer');
      expect(newOffer.layerResources[0]!.source!.tiles?.length).toBe(16);
      const newSnap = await loadTiledRecoverySnapshot(newOffer);
      const newPixels = await loadTiledRecoveryPixels(newSnap!, newOffer.layerResources[0]!.source!);
      assertPixelsBitIdentical(newPixels!.data, edited);
      newSnap!.release();
    });

    it('recovers prior checkpoint intact after an interrupted write between putResources and commitResourceDocument', async () => {
      const layer = createRasterLayer({ name: 'Crash', width: W, height: H });
      const v1 = makeSyntheticRaster(W, H, 7);
      const doc1 = createDocument({ name: 'V1', width: W, height: H, layers: [layer] });
      const tabId = 'tab-crash-mid';

      const saved1 = await saveTiledRecoverySession({
        document: doc1,
        tabId,
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: v1.slice() }),
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:1`,
      });
      expect(saved1.status).toBe('saved');

      const v2 = v1.slice();
      const stroke: PixelRect = { x: 600, y: 600, w: 64, h: 64 };
      paintRect(v2, W, stroke, 77);

      // Crash right after putResources succeeds, before commitResourceDocument commits metadata
      const commitSpy = vi.spyOn(IndexedDbTileStore.prototype, 'commitResourceDocument')
        .mockRejectedValueOnce(new Error('Simulated tab close before commit'));

      const failed2 = await saveTiledRecoverySession({
        document: { ...doc1, name: 'V2', revision: 2 },
        tabId,
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: v2.slice() }),
        readLayerPixelsRegion: (_l, rect) => readRegion(v2, W, rect),
        readMaskPixels: () => null,
        readLayerPixelRevision: () => `1:${W}x${H}:1:2`,
        readLayerDirtyRect: () => stroke,
      });
      commitSpy.mockRestore();
      expect(failed2.status).toBe('failed');

      // Prior V1 checkpoint must still recover bit-identically and orphaned V2 tile must be cleaned up
      const keysAfterCrash = await new IndexedDbTileStore().listResourceKeys();
      expect(keysAfterCrash.size).toBe(16);

      const recovered = await loadRecoverySession(tabId);
      if (!recovered || !isTiledRecoverySession(recovered)) throw new Error('Expected V1 checkpoint');
      expect(recovered.name).toBe('V1');
      const snap = await loadTiledRecoverySnapshot(recovered);
      expect(snap).not.toBeNull();
      const restored = await loadTiledRecoveryPixels(snap!, recovered.layerResources[0]!.source!);
      assertPixelsBitIdentical(restored!.data, v1);
      snap!.release();
    });

    it('guard: collectReferencedResourceHashes retains shared tiles across tabs and GC sweeps only orphaned tiles', async () => {
      const layer = createRasterLayer({ name: 'Shared Grid', width: W, height: H });
      const basePixels = makeSyntheticRaster(W, H, 313);
      const editedPixels = basePixels.slice();
      const stroke: PixelRect = { x: 600, y: 600, w: 64, h: 64 };
      paintRect(editedPixels, W, stroke, 91);

      const docA = createDocument({ name: 'Tab A', width: W, height: H, layers: [layer] });
      const docB = createDocument({ name: 'Tab B', width: W, height: H, layers: [layer] });

      expect((await saveTiledRecoverySession({
        document: docA,
        tabId: 'tab-gc-a',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: basePixels.slice() }),
        readMaskPixels: () => null,
      })).status).toBe('saved');

      expect((await saveTiledRecoverySession({
        document: docB,
        tabId: 'tab-gc-b',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: editedPixels.slice() }),
        readMaskPixels: () => null,
      })).status).toBe('saved');

      const offerA = await loadRecoverySession('tab-gc-a') as StoredTiledSession;
      const offerB = await loadRecoverySession('tab-gc-b') as StoredTiledSession;
      const sharedHashes = offerA.layerResources[0]!.source!.tiles!.map((t) => t.contentHash);
      const uniqueTileB = offerB.layerResources[0]!.source!.tiles!.find(
        (t) => !sharedHashes.includes(t.contentHash),
      )!;
      expect(uniqueTileB).toBeDefined();

      // Strip record.resourceHashes on tab A so GC MUST traverse payload.layerResources[0].source.tiles!
      await rewriteDocumentRecord(offerA.tileDocumentId, (record) => {
        delete record.resourceHashes;
      });

      const store = new IndexedDbTileStore();
      const gc1 = await store.collectUnreferencedResources();
      expect(gc1.deletedCount).toBe(0);

      // Clearing tab B must delete ONLY tab B's unique edited tile while keeping all 16 tiles of tab A intact!
      expect(await clearRecoverySession('tab-gc-b')).toBe(true);
      const remainingKeys = await store.listResourceKeys();
      expect(remainingKeys.has(uniqueTileB.contentHash)).toBe(false);
      for (const hash of sharedHashes) {
        expect(remainingKeys.has(hash)).toBe(true);
      }

      const snapA = await loadTiledRecoverySnapshot(offerA);
      expect(snapA).not.toBeNull();
      const restoredA = await loadTiledRecoveryPixels(snapA!, offerA.layerResources[0]!.source!);
      assertPixelsBitIdentical(restoredA!.data, basePixels);
      snapA!.release();
    });

    it('refuses a tiled checkpoint when any single tile is missing or corrupted on disk', async () => {
      const layer = createRasterLayer({ name: 'Corrupt Check', width: W, height: H });
      const pixels = makeSyntheticRaster(W, H, 88);
      const doc = createDocument({ name: 'Integrity', width: W, height: H, layers: [layer] });
      await saveTiledRecoverySession({
        document: doc,
        tabId: 'tab-corrupt-tile',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: pixels.slice() }),
        readMaskPixels: () => null,
      });
      const offer = await loadRecoverySession('tab-corrupt-tile') as StoredTiledSession;
      const targetHash = offer.layerResources[0]!.source!.tiles![5]!.contentHash;

      // Corrupt tile 5 payload bytes in RESOURCE_STORE
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('gimpshop-tile-checkpoints');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('resources', 'readwrite');
          const store = tx.objectStore('resources');
          const getReq = store.get(targetHash);
          getReq.onsuccess = async () => {
            const rec = getReq.result as { data: Blob; byteLength: number };
            const bytes = new Uint8Array(await rec.data.arrayBuffer());
            bytes[bytes.length >> 1]! ^= 0xff;
            // Write corrupted bytes back in a new transaction since arrayBuffer() yielded
            const tx2 = db.transaction('resources', 'readwrite');
            tx2.objectStore('resources').put({ ...rec, data: new Blob([bytes]) }, targetHash);
            tx2.oncomplete = () => { db.close(); resolve(); };
            tx2.onabort = () => { db.close(); reject(tx2.error); };
          };
        };
      });

      // Eager decode (15.26 MiB <= 16 MiB) refuses corrupted tile immediately at snapshot admission
      await expect(loadTiledRecoverySnapshot(offer)).resolves.toBeNull();
    });

    it('skips one corrupt stored tiled row (tileSize 1, 32768x32768) without allocating or blocking healthy tabs', async () => {
      const healthyLayer = createRasterLayer({ name: 'Healthy', width: 64, height: 64 });
      const healthyDoc = createDocument({ name: 'Healthy', width: 64, height: 64, layers: [healthyLayer] });
      const bigLayer = createRasterLayer({ name: 'Big', width: W, height: H });
      const bigDoc = createDocument({ name: 'Big', width: W, height: H, layers: [bigLayer] });
      const pixels = makeSyntheticRaster(W, H, 7);
      expect((await saveTiledRecoverySession({
        document: healthyDoc,
        tabId: 'tab-healthy',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(9) }),
        readMaskPixels: () => null,
      })).status).toBe('saved');
      expect((await saveTiledRecoverySession({
        document: bigDoc,
        tabId: 'tab-corrupt-grid',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: pixels.slice() }),
        readMaskPixels: () => null,
      })).status).toBe('saved');
      const big = await loadRecoverySession('tab-corrupt-grid') as StoredTiledSession;
      await rewriteDocumentRecord(big.tileDocumentId, (record) => {
        const source = record.payload.layerResources[0]!.source!;
        source.width = 32768;
        source.height = 32768;
        source.tileSize = 1;
      });

      const inventory = await readRecoveryInventory({ lockManager: null });
      expect(inventory.status).toBe('read');
      if (inventory.status !== 'read') return;
      const tabs = inventory.sessions.map((session) => session.tabId);
      expect(tabs).toContain('tab-healthy');
      expect(tabs).not.toContain('tab-corrupt-grid');
      await expect(loadRecoverySession('tab-corrupt-grid')).resolves.toBeNull();
    });
  });

  describe('Compositor per-layer recovery dirty-rect tracking', () => {
    function createMockCompositor() {
      interface MockCompositorHarness {
        disposed: boolean;
        isContextLost: () => boolean;
        resources: { getTexture: (id: string) => unknown };
        textureIdentityIds: WeakMap<object, number>;
        nextTextureIdentityId: number;
        sourceRevisions: Map<string, number>;
        recoveryRegionRuns: Map<string, unknown>;
        ops: { markLayerStale: () => void };
        isRenderedLayerId: () => boolean;
        invalidate: () => void;
        contentGeneration: number;
        pendingDirty: unknown;
        getLayerPixelRevisionToken: Compositor['getLayerPixelRevisionToken'];
        getLayerDirtyRectSince: Compositor['getLayerDirtyRectSince'];
        bumpLayerSourceRevisionRegion: (id: string, kind: 'layer' | 'mask', rect: PixelRect) => void;
        bumpLayerSourceRevision: (id: string) => void;
      }
      const compositor = Object.create(Compositor.prototype) as MockCompositorHarness;
      const tex = { width: 6000, height: 4000, storageMutationGeneration: 1 };
      compositor.disposed = false;
      compositor.isContextLost = () => false;
      compositor.resources = { getTexture: (id: string) => (id === 'L1' ? tex : null) };
      compositor.textureIdentityIds = new WeakMap();
      compositor.nextTextureIdentityId = 1;
      compositor.sourceRevisions = new Map([['L1', 1]]);
      compositor.recoveryRegionRuns = new Map();
      compositor.ops = { markLayerStale: () => {} };
      compositor.isRenderedLayerId = () => false;
      compositor.invalidate = () => {};
      compositor.contentGeneration = 0;
      compositor.pendingDirty = null;
      return { compositor, tex };
    }

    it('tracks dirty-rect unions across consecutive checkpoints, preserves superseded unions, and invalidates on non-regional edits', () => {
      const { compositor, tex } = createMockCompositor();
      const token1 = compositor.getLayerPixelRevisionToken('L1')!;
      expect(compositor.getLayerDirtyRectSince('L1', token1)).toEqual({ x: 0, y: 0, w: 0, h: 0 });

      // Two regional dabs before checkpoint 2 coalesce into their union
      compositor.bumpLayerSourceRevisionRegion('L1', 'layer', { x: 100, y: 200, w: 64, h: 64 });
      compositor.bumpLayerSourceRevisionRegion('L1', 'layer', { x: 150, y: 220, w: 50, h: 80 });
      const token2 = compositor.getLayerPixelRevisionToken('L1')!;
      expect(compositor.getLayerDirtyRectSince('L1', token1)).toEqual({ x: 100, y: 200, w: 100, h: 100 });

      // A new regional dab after token2 starts a fresh step
      compositor.bumpLayerSourceRevisionRegion('L1', 'layer', { x: 2000, y: 1500, w: 32, h: 32 });
      const token3 = compositor.getLayerPixelRevisionToken('L1')!;
      // Querying against committed token2 returns ONLY the new dab
      expect(compositor.getLayerDirtyRectSince('L1', token2)).toEqual({ x: 2000, y: 1500, w: 32, h: 32 });
      // Querying against older token1 (as if checkpoint 2 was superseded!) returns union of ALL dabs
      expect(compositor.getLayerDirtyRectSince('L1', token1)).toEqual({ x: 100, y: 200, w: 1932, h: 1332 });

      // Mask-only regional edit leaves color dirty rect empty
      compositor.bumpLayerSourceRevisionRegion('L1', 'mask', { x: 50, y: 50, w: 100, h: 100 });
      expect(compositor.getLayerDirtyRectSince('L1', token3)).toEqual({ x: 0, y: 0, w: 0, h: 0 });

      // Non-regional edit forces full-layer readback (null)
      compositor.bumpLayerSourceRevision('L1');
      expect(compositor.getLayerDirtyRectSince('L1', token3)).toBeNull();

      // New regional edit after full revision works against the new token
      const token4 = compositor.getLayerPixelRevisionToken('L1')!;
      compositor.bumpLayerSourceRevisionRegion('L1', 'layer', { x: 10, y: 10, w: 20, h: 20 });
      expect(compositor.getLayerDirtyRectSince('L1', token4)).toEqual({ x: 10, y: 10, w: 20, h: 20 });

      // Storage mutation invalidates dirty rect -> null
      tex.storageMutationGeneration = 2;
      expect(compositor.getLayerDirtyRectSince('L1', token4)).toBeNull();
    });
  });
});

describe('sessionRecovery.edgeCases', () => {
  /** Minimal exclusive lock manager tracking live held locks across simulated tabs. */
  function createExclusiveLockManager() {
    const held = new Map<string, Promise<void>>();
    const manager: RecoveryLockManager = {
      async request<T>(
        name: string,
        options: { ifAvailable?: boolean; mode?: 'exclusive' },
        callback: (lock: unknown) => Promise<T> | T,
      ): Promise<T> {
        if (held.has(name)) {
          if (options.ifAvailable) return callback(null);
          await held.get(name);
        }
        let release = () => {};
        const gate = new Promise<void>((resolve) => { release = resolve; });
        held.set(name, gate);
        try {
          return await callback({ name, mode: options.mode ?? 'exclusive' });
        } finally {
          if (held.get(name) === gate) held.delete(name);
          release();
        }
      },
    };
    return {
      manager,
      heldNames: () => [...held.keys()],
    };
  }

  function makeDoc(name: string, width = 2, height = 2, withRaster = true): Document {
    const layers = withRaster ? [createRasterLayer({ name: 'Layer 1', width, height })] : [];
    return createDocument({ name, width, height, layers });
  }

  function solidPixels(width: number, height: number, r: number, g: number, b: number, a = 255) {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      data[i * 4] = r;
      data[i * 4 + 1] = g;
      data[i * 4 + 2] = b;
      data[i * 4 + 3] = a;
    }
    return { width, height, data };
  }

  describe('sessionRecovery edge cases and race conditions', () => {
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      vi.stubGlobal('IDBKeyRange', IDBKeyRange);
      resetAutosaveProtection();
    });

    afterEach(() => {
      resetAutosaveProtection();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    // DEFECT D1: clearRecoverySession() calls forgetAutosaveTab(tabId) synchronously BEFORE
    // enqueueRecoveryMutation, while saveTiledRecoverySession() calls reportAutosaveOutcome()
    // AFTER runTiledRecoverySave settles. When a tab becomes clean (e.g. Undo back to clean or
    // transient tab disposal) while its autosave is in flight and fails (e.g. quota or readback
    // failure), the failed autosave reports its error AFTER forgetAutosaveTab ran, leaving
    // autosaveStatus permanently stuck in an unprotected state for a tab that was already cleared.
    it('does not leave a ghost autosave failure when clearRecoverySession races an in-flight failing save', async () => {
      const tabId = 'tab-race-ghost-autosave';
      const doc = makeDoc('Poster');
      let rejectReadback = null as ((error: Error) => void) | null;
      let readbackStarted = null as (() => void) | null;
      const started = new Promise<void>((resolve) => { readbackStarted = resolve; });

      const inFlightSave = saveTiledRecoverySession({
        document: doc,
        savedSelections: EMPTY_SAVED_SELECTIONS,
        readLayerPixels: () => new Promise((_, reject) => {
          rejectReadback = reject;
          readbackStarted?.();
        }),
        readMaskPixels: () => null,
        tabId,
        viewport: { zoom: 1, panX: 0, panY: 0 },
      });

      await started;

      // User closes/clears the tab while its autosave is still awaiting pixel readback.
      const clearing = clearRecoverySession(tabId);

      // The in-flight autosave fails with QuotaExceededError.
      rejectReadback?.(Object.assign(new Error('disk full'), { name: 'QuotaExceededError' }));

      const [saveResult, cleared] = await Promise.all([inFlightSave, clearing]);
      expect(saveResult.status).toBe('quota');
      expect(cleared).toBe(true);

      // The tab was already closed and cleared; it must not linger as unprotected in autosaveStatus.
      expect(autosaveProtectionSnapshot()).toEqual({ code: 'protected', tabCount: 0 });
      expect(autosaveUnprotectedTabsSnapshot()).toEqual([]);
    });

    // DEFECT D2: clearRecoverySession() calls releaseRecoverySessionOwnerLock(tabId) synchronously
    // BEFORE enqueueRecoveryMutation. When saveTiledRecoverySession() is in flight and has not yet
    // committed, it acquires the exclusive owner Web Lock at commit time AFTER clearRecoverySession's
    // early release ran. The queued deletion then removes the IDB record without releasing the
    // newly-acquired owner lock, leaking the lock forever.
    it('releases the owner Web Lock when clearRecoverySession races an in-flight succeeding save', async () => {
      const locks = createExclusiveLockManager();
      vi.stubGlobal('navigator', { locks: locks.manager });

      const tabId = 'tab-race-leaked-lock';
      const doc = makeDoc('Locked Photo');
      let resolveReadback = null as ((pixels: ReturnType<typeof solidPixels>) => void) | null;
      let readbackStarted = null as (() => void) | null;
      const started = new Promise<void>((resolve) => { readbackStarted = resolve; });

      const inFlightSave = saveTiledRecoverySession({
        document: doc,
        savedSelections: EMPTY_SAVED_SELECTIONS,
        readLayerPixels: () => new Promise((resolve) => {
          resolveReadback = resolve;
          readbackStarted?.();
        }),
        readMaskPixels: () => null,
        tabId,
        viewport: { zoom: 1, panX: 0, panY: 0 },
      });

      await started;

      // User closes the tab while its first autosave is in flight.
      const clearing = clearRecoverySession(tabId);

      // Readback completes, save commits and acquires the owner lock, then queued clear deletes IDB.
      resolveReadback?.(solidPixels(2, 2, 10, 20, 30));

      const [saveResult, cleared] = await Promise.all([inFlightSave, clearing]);
      expect(saveResult.status).toBe('saved');
      expect(cleared).toBe(true);
      await expect(loadRecoverySession(tabId)).resolves.toBeNull();

      // No recovery checkpoint remains for this tab, so its owner Web Lock must have been released.
      expect(locks.heldNames()).toEqual([]);
    });

    // DEFECT D3: cleanupRecoveryCheckpoint(tabId, null, admit) skips calling `admit()` whenever no
    // tiled record exists in IDB (witness === null), yet still unconditionally calls
    // forgetAutosaveTab(tabId) at sessionRecovery.ts:1962. If a tab's autosave failed with quota
    // (leaving no IDB record), a save triggers cleanupRecoveryCheckpoint(..., admit), and the user
    // makes a new edit before cleanup runs (so admit() returns false), the late cleanup silently
    // wipes the tab's live quota/limit error from autosaveStatus!
    it('does not erase a live autosave failure when cleanupRecoveryCheckpoint is refused by admit() with no stored checkpoint', async () => {
      const tabId = 'tab-cleanup-erases-quota';
      const doc1 = makeDoc('Saved Version');
      const doc2 = { ...doc1, name: 'Unsaved Edit After Save', revision: doc1.revision + 1 };

      // Storage is full: autosave fails with quota, so no tiled checkpoint exists in IndexedDB.
      vi.stubGlobal('navigator', {
        storage: { estimate: async () => ({ quota: 100, usage: 100 }) },
      });
      const failedSave = await saveTiledRecoverySession({
        document: doc1,
        savedSelections: EMPTY_SAVED_SELECTIONS,
        readLayerPixels: () => solidPixels(2, 2, 1, 2, 3),
        readMaskPixels: () => null,
        tabId,
        viewport: { zoom: 1, panX: 0, panY: 0 },
      });
      expect(failedSave.status).toBe('quota');
      expect(autosaveProtectionForTab(tabId).code).toBe('quota');

      // User saves doc1, then immediately edits to doc2 before cleanupRecoveryCheckpoint runs.
      noteRecoverySavepoint(tabId, doc1, { savedSelections: EMPTY_SAVED_SELECTIONS });
      const admit = vi.fn(() => recoverySavepointCovers(tabId, doc2, EMPTY_SAVED_SELECTIONS));
      await cleanupRecoveryCheckpoint(tabId, null, admit);

      // Because the tab holds unsaved edits (doc2) whose recovery failed with quota, autosaveStatus
      // must NOT be cleared to 'protected'.
      expect(autosaveProtectionForTab(tabId).code).toBe('quota');
      expect(autosaveProtectionSnapshot()).toEqual({ code: 'quota', tabCount: 1 });
    });

    it('round-trips a zero-layer document with odd characters in tabId and document name', async () => {
      const tabId = 'tab/weird:id;with%20spaces&emoji=🎨';
      const oddName = '  "Café / 日本語" — [draft] \u200f🎨  ';
      const doc = makeDoc(oddName, 4, 4, false);

      const saved = await saveTiledRecoverySession({
        document: doc,
        savedSelections: EMPTY_SAVED_SELECTIONS,
        readLayerPixels: () => null,
        readMaskPixels: () => null,
        tabId,
        viewport: { zoom: 1.5, panX: -12, panY: 24 },
      });
      expect(saved.status).toBe('saved');
      expect(saved.writtenResources).toBe(0);

      const inventory = await readRecoveryInventory({ lockManager: null });
      expect(inventory.status).toBe('read');
      if (inventory.status !== 'read') throw new Error('expected read');
      expect(inventory.sessions).toHaveLength(1);
      const offered = inventory.sessions[0]!;
      expect(isTiledRecoverySession(offered)).toBe(true);
      if (!isTiledRecoverySession(offered)) throw new Error('expected tiled');
      expect(offered.tabId).toBe(tabId);
      expect(offered.layerCount).toBe(0);
      expect(recoverySummary(offered)).toBe(`${oddName.trim()} · 4 × 4 · 0 layers`);

      const snapshot = await loadTiledRecoverySnapshot(offered);
      expect(snapshot).not.toBeNull();
      expect(snapshot?.session.document.layers).toEqual([]);
      snapshot?.release();
    });

    it('rejects zero-sized dimensions cleanly with limit status before reading pixels', async () => {
      const readLayerPixels = vi.fn(() => solidPixels(1, 1, 0, 0, 0));
      const doc = makeDoc('Zero Canvas', 1, 1);
      const brokenDoc: Document = { ...doc, width: 0, height: 0 };

      const result = await saveTiledRecoverySession({
        document: brokenDoc,
        savedSelections: EMPTY_SAVED_SELECTIONS,
        readLayerPixels,
        readMaskPixels: () => null,
        tabId: 'tab-zero-size',
        viewport: { zoom: 1, panX: 0, panY: 0 },
      });

      expect(result.status).toBe('limit');
      expect(readLayerPixels).not.toHaveBeenCalled();
      expect(autosaveProtectionForTab('tab-zero-size').code).toBe('limit');
    });
  });
});

describe('sessionRecovery.savepoint', () => {
  // A save marks the exact document it wrote. A checkpoint of that document is
  // removed (and not re-written by a still-dirty Library tab); a checkpoint of
  // later edits is kept and says it is newer than the save.
  describe('recovery checkpoints after a save', () => {
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
    const base = createDocument({ name: 'Poster', width: 1, height: 1, layers: [layer] });
    const edited = (from: Document, name: string): Document => ({ ...from, name, revision: from.revision + 1 });
    const writeCheckpoint = (tabId: string, document: Document) => saveTiledRecoverySession({
      document,
      savedSelections: EMPTY_SAVED_SELECTIONS,
      readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) }),
      readMaskPixels: () => null,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    // What useDocumentIO passes after a save: remove only while the tab shows the saved document.
    const settleRecoveryCheckpointAfterSave = (tabId: string, liveDocument: () => Document) =>
      cleanupRecoveryCheckpoint(tabId, null, () => recoverySavepointCovers(tabId, liveDocument(), EMPTY_SAVED_SELECTIONS));
    const live = (document: Document) => () => document;

    it('save then quit: the saved document leaves nothing to offer, even while its tab stays dirty', async () => {
      const tabId = 'tab-save-quit';
      await expect(writeCheckpoint(tabId, base)).resolves.toMatchObject({ status: 'saved' });

      noteRecoverySavepoint(tabId, base, { savedSelections: EMPTY_SAVED_SELECTIONS });
      await expect(settleRecoveryCheckpointAfterSave(tabId, live(base))).resolves.toMatchObject({ outcome: 'cleared' });
      // A Library save keeps the tab dirty, so the writer runs again at departure.
      await expect(writeCheckpoint(tabId, base)).resolves.toMatchObject({ status: 'unchanged', writtenTiles: 0 });

      await expect(loadRecoverySession(tabId)).resolves.toBeNull();
    });

    it('a held tab keeps its copy through every cleanup, and is copied even while its save stands', async () => {
      const tabId = 'tab-held';
      noteRecoverySavepoint(tabId, base, { savedSelections: EMPTY_SAVED_SELECTIONS });
      holdRecoveryCopy(tabId, 'file-lost');
      try {
        await expect(writeCheckpoint(tabId, base)).resolves.toMatchObject({ status: 'saved' });
        await expect(settleRecoveryCheckpointAfterSave(tabId, live(base))).resolves.toMatchObject({ outcome: 'superseded' });
        // The copy is the saved document itself, so it must not claim edits made after the save.
        expect(recoveryCheckpointNewerThanSave((await loadRecoverySession(tabId))!)).toBe(false);
        // Closing the tab.
        await expect(cleanupRecoveryCheckpoint(tabId)).resolves.toMatchObject({ outcome: 'superseded' });
        await expect(clearRecoverySession(tabId)).resolves.toBe(false);
        await expect(loadRecoverySession(tabId)).resolves.not.toBeNull();
      } finally { releaseRecoveryCopy(tabId, 'file-lost'); }
      await expect(cleanupRecoveryCheckpoint(tabId)).resolves.toMatchObject({ outcome: 'cleared' });
      await expect(loadRecoverySession(tabId)).resolves.toBeNull();
    });

    it('keeps the copy when the file is lost while a cleanup is already running, for as long as any reason holds', async () => {
      const tabId = 'tab-held-late';
      await expect(writeCheckpoint(tabId, base)).resolves.toMatchObject({ status: 'saved' });
      const dialog = Symbol('dialog');
      const admit = () => { holdRecoveryCopy(tabId, 'file-lost'); holdRecoveryCopy(tabId, dialog); return true; };
      try {
        await cleanupRecoveryCheckpoint(tabId, null, admit);
        releaseRecoveryCopy(tabId, dialog);
        await expect(cleanupRecoveryCheckpoint(tabId)).resolves.toMatchObject({ outcome: 'superseded' });
        await expect(loadRecoverySession(tabId)).resolves.not.toBeNull();
      } finally { releaseRecoveryCopy(tabId, dialog); releaseRecoveryCopy(tabId, 'file-lost'); }
    });

    it('keeps the owner Web Lock when a hold arrives before a queued clearRecoverySession runs, and releases it on real or failed unheld deletes', async () => {
      const heldLocks = new Set<string>();
      const locks: RecoveryLockManager = {
        async request<T>(
          name: string,
          options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean },
          callback: (lock: { name: string; mode: string } | null) => T | Promise<T>,
        ): Promise<T> {
          if (heldLocks.has(name)) {
            if (options.ifAvailable) return await callback(null);
            throw new Error('unexpected lock wait');
          }
          heldLocks.add(name);
          try { return await callback({ name, mode: options.mode ?? 'exclusive' }); }
          finally { heldLocks.delete(name); }
        },
      };
      vi.stubGlobal('navigator', { locks });
      const ownerLock = (id: string) => scopedResourceName(PROCESS_RESOURCE_NAMES.recoverySessionOwner) + ':' + id;
      const tabId = 'tab-queued-clear-lock';
      const otherTab = 'tab-queued-clear-blocker';
      const pixels = { width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) };

      try {
        await expect(writeCheckpoint(tabId, base)).resolves.toMatchObject({ status: 'saved' });
        expect([...heldLocks]).toContain(ownerLock(tabId));

        // Occupy the mutation queue so clearRecoverySession waits behind another save.
        let unblockOther!: () => void;
        let otherStarted!: () => void;
        const started = new Promise<void>((resolve) => { otherStarted = resolve; });
        const blockingSave = saveTiledRecoverySession({
          document: edited(base, 'Blocker'),
          savedSelections: EMPTY_SAVED_SELECTIONS,
          readLayerPixels: () => new Promise((resolve) => { otherStarted(); unblockOther = () => resolve(pixels); }),
          readMaskPixels: () => null,
          tabId: otherTab,
          viewport: { zoom: 1, panX: 0, panY: 0 },
        });
        await started;

        const clearing = clearRecoverySession(tabId);
        holdRecoveryCopy(tabId, 'file-lost');
        unblockOther();
        await blockingSave;
        await expect(clearing).resolves.toBe(false);
        await expect(loadRecoverySession(tabId)).resolves.not.toBeNull();
        // Copy is kept, so the owner Web Lock must stay held too.
        expect([...heldLocks]).toContain(ownerLock(tabId));
        const confirmed = await confirmUnchangedRecoveryCheckpoint({
          document: base,
          savedSelections: EMPTY_SAVED_SELECTIONS,
          tabId,
        });
        expect(confirmed?.status).toBe('unchanged');
        expect([...heldLocks]).toContain(ownerLock(tabId));

        // Once unheld, a failed delete must not leave the lock held forever.
        releaseRecoveryCopy(tabId, 'file-lost');
        const origOpen = indexedDB.open.bind(indexedDB);
        const brokenOpen = vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new Error('idb broken'); });
        await expect(clearRecoverySession(tabId)).resolves.toBe(false);
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
        expect([...heldLocks]).not.toContain(ownerLock(tabId));
        brokenOpen.mockImplementation(origOpen);
        brokenOpen.mockRestore();

        // A tab that closes for good releases its lock after the real delete.
        await expect(clearRecoverySession(otherTab)).resolves.toBe(true);
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
        expect([...heldLocks]).not.toContain(ownerLock(otherTab));
      } finally {
        releaseRecoveryCopy(tabId, 'file-lost');
        await clearRecoverySession(tabId);
        await clearRecoverySession(otherTab);
      }
    });

    it('save then quit before the save-time cleanup ran: the departure write removes the stale checkpoint', async () => {
      const tabId = 'tab-save-quit-writer';
      await writeCheckpoint(tabId, base);
      noteRecoverySavepoint(tabId, base, { savedSelections: EMPTY_SAVED_SELECTIONS });

      await expect(writeCheckpoint(tabId, base)).resolves.toMatchObject({ status: 'unchanged' });
      await expect(loadRecoverySession(tabId)).resolves.toBeNull();
    });

    it('save, edit, quit: the checkpoint of the later edits is offered and says it is newer', async () => {
      const tabId = 'tab-save-edit-quit';
      await writeCheckpoint(tabId, base);
      noteRecoverySavepoint(tabId, base, { savedSelections: EMPTY_SAVED_SELECTIONS, savedAt: Date.now() - 1000 });
      await settleRecoveryCheckpointAfterSave(tabId, live(base));

      const after = edited(base, 'Poster after save');
      await expect(writeCheckpoint(tabId, after)).resolves.toMatchObject({ status: 'saved' });

      const offered = await loadRecoverySession(tabId);
      expect(offered && isTiledRecoverySession(offered) ? offered.document.name : null).toBe('Poster after save');
      expect(offered ? recoveryCheckpointNewerThanSave(offered) : null).toBe(true);
      expect(RECOVERY_STARTUP_NOTICE_COPY.single(offered!.name, '2 min ago', recoveryCheckpointNewerThanSave(offered!)))
        .toBe('Unsaved work on “Poster after save” from 2 min ago. Restore brings back the photo, not its Undo steps. Has edits made after your last save.');
    });

    it('keeps a checkpoint written after the save when cleanup runs late', async () => {
      const tabId = 'tab-save-race';
      noteRecoverySavepoint(tabId, base, { savedSelections: EMPTY_SAVED_SELECTIONS });
      const after = edited(base, 'Edited before cleanup');
      await expect(writeCheckpoint(tabId, after)).resolves.toMatchObject({ status: 'saved' });

      // The tab now shows the edited document, so the save no longer covers it.
      await expect(settleRecoveryCheckpointAfterSave(tabId, live(after))).resolves.toMatchObject({ outcome: 'superseded' });
      const kept = await loadRecoverySession(tabId);
      expect(kept && isTiledRecoverySession(kept) ? kept.document.name : null).toBe('Edited before cleanup');
    });

    it('protects the document again once its save stops counting', async () => {
      const tabId = 'tab-save-invalidated';
      let saved = true;
      noteRecoverySavepoint(tabId, base, { savedSelections: EMPTY_SAVED_SELECTIONS, stillSaved: () => saved });
      await expect(writeCheckpoint(tabId, base)).resolves.toMatchObject({ status: 'unchanged' });

      saved = false;
      await expect(writeCheckpoint(tabId, base)).resolves.toMatchObject({ status: 'saved' });
      const protectedCopy = await loadRecoverySession(tabId);
      expect(protectedCopy && isTiledRecoverySession(protectedCopy) ? protectedCopy.document.name : null).toBe('Poster');
      expect(protectedCopy ? recoveryCheckpointNewerThanSave(protectedCopy) : null).toBe(false);
    });

    it('does not say newer when no save is known', () => {
      expect(RECOVERY_STARTUP_NOTICE_COPY.single('Poster', 'just now'))
        .toBe('Unsaved work on “Poster” from a moment ago. Restore brings back the photo, not its Undo steps.');
    });
  });
});

describe('sessionRecovery.snapshot', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  async function fixture(tabId: string, empty = false) {
    const layer = { ...createRasterLayer({ name: 'Layer', width: 2, height: 1 }), hasMask: true };
    const document = createDocument({ name: 'A', width: 2, height: 1, layers: empty ? [] : [layer] });
    if (!empty) document.selection = createSelectionFromMask(2, 1, new Float32Array([1, 0]), 0);
    const save = async (value: number) => {
      const result = await saveTiledRecoverySession({
        document: { ...document, name: String(value), revision: value }, tabId,
        viewport: { zoom: value, panX: value, panY: -value },
        readLayerPixels: () => ({ width: 2, height: 1, data: new Uint8Array(8).fill(value) }),
        readMaskPixels: () => ({ width: 2, height: 1, data: new Uint8Array(8).fill(value + 1) }),
      });
      expect(result.status).toBe('saved');
      const offer = await loadRecoverySession(tabId);
      if (!offer || !isTiledRecoverySession(offer)) throw new Error('Expected tiled offer.');
      return offer;
    };
    return { offer: await save(1), save };
  }

  async function rewrite(offer: StoredTiledSession, change: (record: TileDocumentRecord<StoredTiledSession>) => void) {
    const store = new IndexedDbTileStore();
    const record = await store.loadDocument<StoredTiledSession>(offer.tileDocumentId);
    if (!record) throw new Error('Expected stored record.');
    change(record);
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-tile-checkpoints');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('documents', 'readwrite');
        transaction.objectStore('documents').put(record, record.documentId);
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      };
    });
  }

  describe('recovery inventory with corrupt original sources', () => {
    it('falls back to an older legacy checkpoint for the same tab when tiled metadata is corrupt', async () => {
      const { offer } = await fixture('same-tab');
      await saveRecoverySession(new Uint8Array([1, 2, 3]), { name: 'Legacy', width: 2, height: 1, layerCount: 1, savedAt: 1 }, 'same-tab');
      await rewrite(offer, record => { record.payload.document.originalEmbeddedSources = { 'embedded-broken': 'not-a-blob' } as unknown as NonNullable<StoredTiledSession['document']['originalEmbeddedSources']>; });
      const single = await loadRecoverySession('same-tab');
      const inventory = await readRecoveryInventory({ lockManager: null });
      expect.soft(single?.name).toBe('Legacy');
      expect.soft(inventory.status === 'read' ? inventory.sessions.find(session => session.tabId === 'same-tab')?.name : null).toBe('Legacy');
    });
    it('keeps healthy offers available when one record has a corrupt source registry', async () => {
      await fixture('healthy');
      const { offer } = await fixture('corrupt');
      await rewrite(offer, record => { record.payload.document.originalEmbeddedSources = { 'embedded-broken': 'not-a-blob' } as unknown as NonNullable<StoredTiledSession['document']['originalEmbeddedSources']>; });
      const inventory = await readRecoveryInventory({ lockManager: null });
      expect(inventory.status).toBe('read');
      if (inventory.status === 'read') expect(inventory.sessions.map(session => session.tabId)).toContain('healthy');
    });
  });

  describe('a copy that holds more than this version knows', () => {
    const stored = async () => (await new IndexedDbTileStore().loadDocuments()).map((record) => record.sessionKey);
    const read = async () => {
      const result = await readRecoveryInventory({ lockManager: null });
      if (result.status !== 'read') throw new Error('Expected a read inventory.');
      return result;
    };

    it('is named newer or empty, is never restored, and goes only by a reviewed Delete', async () => {
      const newer = (await fixture('newer')).offer, empty = (await fixture('empty')).offer, future = (await fixture('future')).offer;
      await rewrite(newer, (record) => { Object.assign(record, { version: 2 }); });
      await rewrite(empty, (record) => { delete (record as Partial<typeof record>).payload; });
      await rewrite(future, (record) => { Object.assign(record.payload, { kind: 'tiled-v3' }); });
      const { sessions, unreadable = [] } = await read();
      expect(sessions).toMatchObject([{ tabId: 'newer', needsNewerVersion: true }]);
      expect(await loadTiledRecoverySnapshot(sessions[0] as StoredTiledSession)).toBeNull();
      expect(new Map(unreadable.map(({ witness, reason }) => [witness.tabId, reason]))).toEqual(new Map([['empty', 'empty'], ['future', 'newer']]));
      const { witness } = unreadable.find(({ reason }) => reason === 'empty')!;
      expect((await cleanupRecoveryCheckpoint('newer', { tabId: 'newer', tileDocumentId: newer.tileDocumentId, checkpointId: newer.checkpointId! })).outcome).toBe('superseded');
      expect(await clearRecoverySessionIfCurrent({ ...witness, checkpointId: 'another' }, () => true)).toBe('superseded');
      expect((await stored()).sort()).toEqual(['empty', 'future', 'newer']);
      expect(await clearRecoverySessionIfCurrent(witness, () => true)).toBe('cleared');
      expect((await stored()).sort()).toEqual(['future', 'newer']);
    });

    it('restores the layers it knows and keeps the copy with the others', async () => {
      const [photo, unknown, inside] = ['photo', 'unknown', 'inside'].map((id) => ({ ...createRasterLayer({ id, name: id, width: 2, height: 1 }), parentId: id === 'inside' ? 'unknown' : null }));
      const saved = await saveTiledRecoverySession({
        document: createDocument({ name: 'Mixed', width: 2, height: 1, layers: [photo!, unknown!, inside!], activeLayerId: 'unknown' }), tabId: 'mixed',
        viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: ({ id }) => ({ width: 2, height: 1, data: new Uint8Array(8).fill(id.length) }), readMaskPixels: () => null,
      });
      expect(saved.status).toBe('saved');
      const whole = (await read()).sessions[0] as StoredTiledSession;
      expect(whole.layersLeftOut).toBeUndefined();
      await rewrite(whole, (record) => { Object.assign(record.payload.document.layers[1]!, { type: 'future-kind' }); });
      const offer = (await read()).sessions[0] as StoredTiledSession;
      expect(offer).toMatchObject({ layersLeftOut: 1, layerCount: 2 });
      const snapshot = await loadTiledRecoverySnapshot(offer);
      expect(snapshot?.session.document.layers.map(({ id, parentId }) => [id, parentId])).toEqual([['photo', null], ['inside', null]]);
      expect(snapshot?.session.document.activeLayerId).toBe('inside');
      expect((await loadTiledRecoveryPixels(snapshot!, snapshot!.session.layerResources[1]!.source!))?.data[0]).toBe('inside'.length);
      snapshot?.release();
      // What the app runs once the restored photo has a copy of its own.
      expect((await cleanupRecoveryCheckpoint('mixed', { tabId: 'mixed', tileDocumentId: offer.tileDocumentId, checkpointId: offer.checkpointId! })).outcome).toBe('superseded');
      expect(await stored()).toEqual(['mixed']);
    });
  });

  describe('a layer whose mask is gone', () => {
    const layer = { ...createRasterLayer({ name: 'Layer', width: 2, height: 1 }), hasMask: true };
    const photo = (name: string) => createDocument({ id: 'photo', name, width: 2, height: 1, layers: [layer] });
    const save = (tabId: string, document: ReturnType<typeof photo>, mask: number | null, storedDocument?: ReturnType<typeof photo>) => saveTiledRecoverySession({
      document, storedDocument, tabId, viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: 2, height: 1, data: new Uint8Array(8).fill(9) }),
      readMaskPixels: () => mask === null ? null : { width: 2, height: 1, data: new Uint8Array(8).fill(mask) },
    });

    it('is written as the caller prepared it, and the checkpoint still answers for the live document', async () => {
      const live = photo('first');
      expect(await save('gone', live, null, { ...live, layers: [{ ...layer, hasMask: false }] })).toMatchObject({ status: 'saved' });
      const stored = await loadRecoverySession('gone');
      expect(stored && isTiledRecoverySession(stored) && [stored.document.layers[0]!.hasMask, stored.layerResources[0]!.mask]).toEqual([false, null]);
      expect(await save('gone', live, null)).toMatchObject({ status: 'unchanged' });
    });

    const answer = async (tabId: string, documentId = 'photo', asked = layer) => {
      const found = (await loadRecoveryLayerMasks(tabId, documentId, [asked])).get(asked.id);
      return found?.kind === 'recovered' ? Math.round(found.mask.data[1]! * 255) : found?.kind;
    };
    const unreadable = (run: () => Promise<unknown>) => {
      const spy = vi.spyOn(IndexedDbTileStore.prototype, 'loadRecoveryResource').mockRejectedValue(new Error('busy'));
      return run().finally(() => { spy.mockRestore(); });
    };

    it('finds its last mask in the checkpoint of the same document, at the same size', async () => {
      await save('kept', photo('first'), 51);
      expect(await answer('kept')).toBe(51);
      expect(await answer('kept', 'another photo')).toBeUndefined();
      expect(await answer('kept', 'photo', { ...layer, sourceSize: { w: 1, h: 2 } })).toBeUndefined();
      expect(await answer('another tab')).toBeUndefined();
    });

    it('leaves the last checkpoint alone when its mask cannot be read at all', async () => {
      await save('lost', photo('first'), 77);
      expect(await save('lost', photo('later'), null)).toMatchObject({ status: 'failed' });
      expect((await loadRecoverySession('lost'))?.name).toBe('first');
      expect(await answer('lost')).toBe(77);
    });

    it('keeps an unreadable mask through any number of later checkpoints, and drops it once it is left out', async () => {
      await save('unread', photo('first'), 88);
      const group = { ...layer, maskEnabled: false, blendMode: 'multiply' as const };
      for (const name of ['second', 'third', 'fourth', 'fifth']) {
        const live = createDocument({ id: 'photo', name, width: 2, height: 1, layers: [group] });
        expect((await saveTiledRecoverySession({
          document: live, storedDocument: { ...live, layers: [{ ...group, hasMask: false }] }, unreadMaskLayers: [group],
          tabId: 'unread', viewport: { zoom: 1, panX: 0, panY: 0 },
          readLayerPixels: () => ({ width: 2, height: 1, data: new Uint8Array(8).fill(9) }), readMaskPixels: () => null,
        })).status).toBe('saved');
        await unreadable(async () => { expect(await answer('unread')).toBe('unreadable'); });
        expect(await answer('unread')).toBe(88);
      }
      const stored = await loadRecoverySession('unread') as StoredTiledSession;
      expect([stored.name, stored.document.layers[0]!.hasMask, stored.layerResources[0]!.mask]).toEqual(['fifth', false, null]);
      // The photo restores whatever the mask does, and the mask is offered with what the layer needs to take it back.
      expect(await loadTiledRecoverySnapshot(stored)).not.toBeNull();
      expect(await loadUnreadRecoveryMasks(stored)).toMatchObject([{ layerId: layer.id, maskEnabled: false, blendMode: 'multiply', pixels: { width: 2, height: 1 } }]);
      await unreadable(async () => { expect(await loadUnreadRecoveryMasks(stored)).toMatchObject([{ pixels: null }]); });
      const damaged = vi.spyOn(IndexedDbTileStore.prototype, 'loadRecoveryResource').mockResolvedValue(null);
      expect(await answer('unread')).toBe('unreadable');
      damaged.mockRestore();
      const live = photo('mask removed');
      await save('unread', live, null, { ...live, layers: [{ ...layer, hasMask: false }] });
      expect(await loadUnreadRecoveryMasks(stored)).toMatchObject([{ pixels: 'missing' }]);
    });

    it('writes nothing over a checkpoint that does not hold the mask it was told to keep', async () => {
      const live = photo('later');
      await save('never', { ...photo('first'), layers: [{ ...layer, hasMask: false }] }, null);
      expect(await saveTiledRecoverySession({ document: live, storedDocument: { ...live, layers: [{ ...layer, hasMask: false }] }, unreadMaskLayers: [layer],
        tabId: 'never', viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: 2, height: 1, data: new Uint8Array(8) }), readMaskPixels: () => null })).toMatchObject({ status: 'failed' });
      expect((await loadRecoverySession('never'))?.name).toBe('first');
    });
  });

  describe('coherent consuming recovery snapshots', () => {
    it('refuses an older offered checkpoint after replacement even when resource keys are reused', async () => {
      const { offer, save } = await fixture('replaced');
      const replacement = await save(7);
      await expect(loadTiledRecoverySnapshot(offer)).resolves.toBeNull();
      const snapshot = await loadTiledRecoverySnapshot(replacement);
      expect(snapshot?.session.name).toBe('7');
      expect(snapshot?.consume(replacement.layerResources[0]!.source!)?.data).toEqual(new Uint8Array(8).fill(7));
      snapshot?.release();
    });

    it('keeps source, mask, selection and metadata detached across replacement and deletion', async () => {
      const { offer, save } = await fixture('detached');
      const snapshot = await loadTiledRecoverySnapshot(offer);
      if (!snapshot) throw new Error('Expected snapshot.');
      expect(snapshot.globalInventoryBudget).toBe('unassessed');
      await save(7);
      await clearRecoverySession(offer.tabId);
      expect(snapshot.session.viewport).toEqual({ zoom: 1, panX: 1, panY: -1 });
      const refs = snapshot.session.layerResources[0]!;
      await expect(loadTiledRecoveryPixels(snapshot, refs.source!)).resolves.toMatchObject({ data: new Uint8Array(8).fill(1) });
      await expect(loadTiledRecoveryPixels(snapshot, refs.mask!)).resolves.toMatchObject({ data: new Uint8Array(8).fill(2) });
      expect(snapshot.consume(snapshot.session.selectionResource!)?.data).toEqual(new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]));
      expect(snapshot.consume(refs.source!)).toBeNull();
      snapshot.release();
    });

    it('does not consume on mismatched dimensions and permanently releases unread resources', async () => {
      const { offer } = await fixture('retire');
      const snapshot = await loadTiledRecoverySnapshot(offer);
      if (!snapshot) throw new Error('Expected snapshot.');
      const refs = snapshot.session.layerResources[0]!;
      expect(snapshot.consume({ ...refs.source!, width: 3 })).toBeNull();
      expect(snapshot.consume(refs.source!)?.data).toEqual(new Uint8Array(8).fill(1));
      snapshot.release();
      snapshot.release();
      expect(snapshot.consume(refs.mask!)).toBeNull();
      expect(snapshot.consume(snapshot.session.selectionResource!)).toBeNull();
    });

    it('admits empty resource documents but still requires the exact checkpoint identity', async () => {
      const { offer, save } = await fixture('empty', true);
      const snapshot = await loadTiledRecoverySnapshot(offer);
      expect(snapshot?.session.layerResources).toEqual([]);
      snapshot?.release();
      await save(7);
      await expect(loadTiledRecoverySnapshot(offer)).resolves.toBeNull();
    });

    it('compares normalized legacy metadata and refuses a modern replacement', async () => {
      const { offer, save } = await fixture('legacy', true);
      await rewrite(offer, record => { delete record.payload.checkpointId; delete record.payload.document.lutAssets; });
      const legacy = { ...offer };
      delete legacy.checkpointId;
      const snapshot = await loadTiledRecoverySnapshot(legacy);
      expect(snapshot?.session.document.layoutFrames).toEqual([]);
      snapshot?.release();
      await expect(loadTiledRecoverySnapshot({ ...legacy, name: 'Different offer' })).resolves.toBeNull();
      await save(7);
      await expect(loadTiledRecoverySnapshot(legacy)).resolves.toBeNull();
    });

    it.each(['namespace', 'resources', 'metadata', 'array-property'] as const)('refuses malformed %s before returning a snapshot', async kind => {
      const { offer } = await fixture('invalid-' + kind, true);
      if (kind === 'namespace') offer.tileDocumentId = 'different-namespace';
      else if (kind === 'resources') await rewrite(offer, record => { record.resourceIds = ['unexpected']; });
      else if (kind === 'metadata') offer.name = 'x'.repeat(4 * 1024 * 1024);
      else Object.assign(offer.document.layers, { unexpected: new Uint8Array(1) });
      await expect(loadTiledRecoverySnapshot(offer)).resolves.toBeNull();
    });
  });

  describe('corrupt resource repair and dead-worker recovery', () => {
    beforeEach(() => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    });

    afterEach(() => {
      setRecoveryResourceWorkerFactoryForTests(null);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    async function flipRecoveryResourceBit(contentHash: string): Promise<void> {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('gimpshop-tile-checkpoints');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const row = await new Promise<{ data: Blob | Uint8Array; [k: string]: unknown }>((resolve, reject) => {
          const req = db.transaction('resources', 'readonly').objectStore('resources').get(contentHash);
          req.onsuccess = () => resolve(req.result as { data: Blob | Uint8Array; [k: string]: unknown });
          req.onerror = () => reject(req.error);
        });
        const bytes = row.data instanceof Uint8Array
          ? row.data.slice()
          : new Uint8Array(await row.data.arrayBuffer());
        bytes[bytes.byteLength >> 1]! ^= 0x01;
        const mutatedData = row.data instanceof Uint8Array ? bytes : new Blob([bytes]);
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('resources', 'readwrite');
          tx.objectStore('resources').put({ ...row, data: mutatedData }, contentHash);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    }

    it('rewrites a damaged recovery layer on save in the same tab, in another tab, and on silent bit flip', async () => {
      const W = 16;
      const H = 16;
      const pixels = new Uint8Array(W * H * 4);
      for (let i = 0; i < pixels.length; i += 4) {
        pixels[i] = (i * 7) & 0xff;
        pixels[i + 1] = 140;
        pixels[i + 2] = 210;
        pixels[i + 3] = 255;
      }
      const layer = createRasterLayer({ name: 'Photo', width: W, height: H });
      const doc = createDocument({ name: 'Recovery Repair', width: W, height: H, layers: [layer] });
      const opts = (tabId: string, d = doc) => ({
        document: d,
        tabId,
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: pixels }),
        readMaskPixels: () => null,
      });

      expect((await saveTiledRecoverySession(opts('tab-same'))).status).toBe('saved');
      const offer1 = await loadRecoverySession('tab-same');
      if (!offer1 || !isTiledRecoverySession(offer1)) throw new Error('Expected tiled offer');
      const hash = offer1.layerResources[0]!.source!.contentHash!;

      // Corrupt the stored row -> open refuses, then saving again in the SAME tab rewrites it.
      await flipRecoveryResourceBit(hash);
      expect(await loadTiledRecoverySnapshot(offer1)).toBeNull();

      expect((await saveTiledRecoverySession(opts('tab-same'))).status).toBe('saved');
      const offer2 = await loadRecoverySession('tab-same');
      if (!offer2 || !isTiledRecoverySession(offer2)) throw new Error('Expected repaired offer');
      const snap2 = await loadTiledRecoverySnapshot(offer2);
      expect((await loadTiledRecoveryPixels(snap2!, offer2.layerResources[0]!.source!))?.data).toEqual(pixels);
      snap2?.release();

      // Corrupt again -> open refuses, then saving in ANOTHER tab rewrites it.
      await flipRecoveryResourceBit(hash);
      expect(await loadTiledRecoverySnapshot(offer2)).toBeNull();

      expect((await saveTiledRecoverySession(opts('tab-other', { ...doc, id: 'doc-other' }))).status).toBe('saved');
      const offerOther = await loadRecoverySession('tab-other');
      if (!offerOther || !isTiledRecoverySession(offerOther)) throw new Error('Expected other-tab offer');
      const snapOther = await loadTiledRecoverySnapshot(offerOther);
      expect((await loadTiledRecoveryPixels(snapOther!, offerOther.layerResources[0]!.source!))?.data).toEqual(pixels);
      snapOther?.release();

      // Silent bit flip with no prior read: post-save worker verification repairs the reused row.
      vi.stubGlobal('indexedDB', new IDBFactory());
      expect((await saveTiledRecoverySession(opts('tab-silent-a'))).status).toBe('saved');
      await flipRecoveryResourceBit(hash);
      expect((await saveTiledRecoverySession(opts('tab-silent-b', { ...doc, id: 'doc-silent-b' }))).status).toBe('saved');
      await whenResourceIntegrityChecksIdle();
      const offerSilent = await loadRecoverySession('tab-silent-b');
      if (!offerSilent || !isTiledRecoverySession(offerSilent)) throw new Error('Expected silent offer');
      const snapSilent = await loadTiledRecoverySnapshot(offerSilent);
      expect((await loadTiledRecoveryPixels(snapSilent!, offerSilent.layerResources[0]!.source!))?.data).toEqual(pixels);
      snapSilent?.release();
    });

    it('re-reads and decodes intact recovery layers and masks when the decode worker dies', async () => {
      vi.stubGlobal('navigator', { hardwareConcurrency: 4 });
      const W = 2050;
      const H = 2050; // > 16 MiB so lazy off-thread worker decode runs with transferInput: true
      const pixels = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y += 1) {
        const tileRow = y >> 9;
        const rowOff = y * W * 4;
        for (let x = 0; x < W; x += 1) {
          const off = rowOff + x * 4;
          pixels[off] = ((x + tileRow * 37) & 0x7f) + 64;
          pixels[off + 1] = ((y + (x >> 9) * 53) & 0xff);
          pixels[off + 2] = 180;
          pixels[off + 3] = 255;
        }
      }
      const maskPixels = new Uint8Array(W * H * 4);
      maskPixels.fill(255);
      const layer = { ...createRasterLayer({ name: 'Big', width: W, height: H }), hasMask: true };
      const doc = createDocument({ name: 'Worker Death', width: W, height: H, layers: [layer] });

      expect((await saveTiledRecoverySession({
        document: doc,
        tabId: 'tab-worker-death',
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => ({ width: W, height: H, data: pixels }),
        readMaskPixels: () => ({ width: W, height: H, data: maskPixels }),
      })).status).toBe('saved');

      // Install a worker that dies on every decode request after taking the transferred buffer.
      let decodeDeaths = 0;
      setRecoveryResourceWorkerFactoryForTests(() => {
        const worker: RecoveryResourceWorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage(request, transfer = []) {
            structuredClone(request, { transfer });
            decodeDeaths += 1;
            queueMicrotask(() => worker.onerror?.({ message: 'worker OOM' } as ErrorEvent));
          },
          terminate: vi.fn(),
        };
        return worker;
      });

      const offer = await loadRecoverySession('tab-worker-death');
      if (!offer || !isTiledRecoverySession(offer)) throw new Error('Expected tiled offer');
      const snap = await loadTiledRecoverySnapshot(offer);
      expect(snap).not.toBeNull();
      const restored = await loadTiledRecoveryPixels(snap!, offer.layerResources[0]!.source!);
      expect(decodeDeaths).toBeGreaterThan(0);
      expect(restored?.data[0]).toBe(pixels[0]);
      expect(restored?.data[pixels.length - 4]).toBe(pixels[pixels.length - 4]);
      expect(restored?.data.byteLength).toBe(pixels.byteLength);
      snap?.release();

      // Stored mask read also survives a dying worker without reporting unreadable.
      const masks = await loadRecoveryLayerMasks('tab-worker-death', doc.id, doc.layers);
      expect(masks.get(layer.id)?.kind).toBe('recovered');
    });
  });
});
