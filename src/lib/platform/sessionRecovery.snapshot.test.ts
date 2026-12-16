import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import {
  isTiledRecoverySession, loadRecoverySession, loadTiledRecoveryPixels, readRecoveryInventory,
  loadTiledRecoverySnapshot, saveTiledRecoverySession, saveRecoverySession, clearRecoverySession,
  type StoredTiledSession,
} from './sessionRecovery';
import { IndexedDbTileStore, type TileDocumentRecord } from './tileStore';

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

describe('a layer whose mask is gone', () => {
  const save = async (tabId: string, document: ReturnType<typeof createDocument>, mask: number | null, gone: boolean, revision = gone ? null : 'mask-1') => {
    const result = await saveTiledRecoverySession({
      document, tabId, viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: 2, height: 1, data: new Uint8Array(8).fill(9) }),
      readMaskPixels: () => mask === null ? null : { width: 2, height: 1, data: new Uint8Array(8).fill(mask) },
      readMaskPixelRevision: () => revision, maskIsGone: () => gone,
    });
    const offer = await loadRecoverySession(tabId);
    const snapshot = offer && isTiledRecoverySession(offer) ? await loadTiledRecoverySnapshot(offer) : null;
    const stored = snapshot?.consume(snapshot.session.layerResources[0]!.mask!)?.data[0];
    const name = snapshot?.session.name;
    snapshot?.release();
    return { status: result.status, name, stored };
  };
  const layer = { ...createRasterLayer({ name: 'Layer', width: 2, height: 1 }), hasMask: true };
  const photo = (name: string) => createDocument({ id: 'photo', name, width: 2, height: 1, layers: [layer] });

  it('does not stop the photo from being checkpointed', async () => {
    expect(await save('gone', photo('first'), 255, true)).toEqual({ status: 'saved', name: 'first', stored: 255 });
  });

  it('keeps the mask the last checkpoint stored', async () => {
    expect(await save('kept', photo('first'), 77, false)).toEqual({ status: 'saved', name: 'first', stored: 77 });
    expect(await save('kept', photo('later'), 255, true)).toEqual({ status: 'saved', name: 'later', stored: 77 });
  });

  it('leaves the last checkpoint alone when pixels cannot be read at all', async () => {
    expect(await save('lost', photo('first'), 77, false)).toMatchObject({ status: 'saved' });
    expect(await save('lost', photo('later'), null, false, null)).toEqual({ status: 'failed', name: 'first', stored: 77 });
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
