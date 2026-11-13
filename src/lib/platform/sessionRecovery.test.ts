import { IDBFactory, IDBKeyRange, IDBObjectStore, IDBTransaction } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createLutAsset } from '@/model/LutAsset';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { PROCESS_RESOURCE_NAMES, scopedResourceName } from './resourceScope';
import { IndexedDbTileStore } from './tileStore';
import { autosaveProtectionSnapshot, reportAutosaveOutcome, resetAutosaveProtection } from './autosaveStatus';

import {
  captureRecoveryCheckpointWitness,
  estimateTiledSessionBytes,
  cleanupRecoveryCheckpoint,
  clearRecoverySessionIfCurrent,
  clearRecoverySession,
  isTiledRecoverySession,
  loadRecoverySession,
  loadRecoverySessions,
  loadTiledRecoveryPixels,
  loadTiledRecoverySnapshot,
  recoveryAgeLabel,
  recoveryLayoutFrames,
  migrateRecoveryDocumentMetadata,
  onRecoveryInventoryChange,
  recoverySummary,
  saveRecoverySession,
  saveTiledRecoverySession,
  type RecoveryDocumentMetadata,
  type RecoveryLockManager,
} from './sessionRecovery';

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

  it('reads "just now" under 45s', () => {
    expect(recoveryAgeLabel(base, base + 10_000)).toBe('just now');
  });

  it('reads minutes', () => {
    expect(recoveryAgeLabel(base, base + 3 * 60_000)).toBe('3 min ago');
    expect(recoveryAgeLabel(base, base + 60_000)).toBe('1 min ago');
  });

  it('reads hours', () => {
    expect(recoveryAgeLabel(base, base + 2 * 3_600_000)).toBe('2 hr ago');
  });

  it('reads days', () => {
    expect(recoveryAgeLabel(base, base + 3 * 86_400_000)).toBe('3 days ago');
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
    await new IndexedDbTileStore().saveDocument({ documentId, estimatedBytes: 1, payload, resourceIds: [], savedAt: 1, sessionKey: tabId, version: 1 }, []);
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

    await expect(saveTiledRecoverySession({
      document,
      readLayerPixels,
      readMaskPixels,
      tabId: 'tab-tiled',
      viewport: { zoom: 1.5, panX: 12, panY: -4 },
    })).resolves.toMatchObject({ status: 'saved', writtenTiles: 3 });

    const stored = await loadRecoverySession('tab-tiled');
    expect(stored && isTiledRecoverySession(stored) ? stored : null).toMatchObject({
      kind: 'tiled-v2',
      name: 'Tile recovery',
      tabId: 'tab-tiled',
      viewport: { zoom: 1.5, panX: 12, panY: -4 },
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

  it('rejects an oversized recovery before reading GPU pixels', async () => {
    const layer = createRasterLayer({ name: 'Huge', width: 9000, height: 9000 });
    const document = createDocument({ name: 'Too large', width: 9000, height: 9000, layers: [layer] });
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
