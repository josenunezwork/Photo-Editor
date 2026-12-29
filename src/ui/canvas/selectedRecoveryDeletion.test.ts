import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import {
  isTiledRecoverySession,
  loadRecoverySession,
  saveRecoverySession,
  saveTiledRecoverySession,
  type StoredTiledSession,
} from '@/lib/platform/sessionRecovery';
import { IndexedDbTileStore } from '@/lib/platform/tileStore';
import { writeLegacyTileDocument } from '@/lib/platform/legacyTileStore.testFixture';
import { createDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import {
  canRetryRecoveryDeletion,
  deleteSelectedRecoveryCheckpoints,
  selectedRecoveryDeletionRow,
} from './selectedRecoveryDeletion';

async function saveOffer(tabId: string, document: Document): Promise<StoredTiledSession> {
  await expect(saveTiledRecoverySession({
    document, tabId, viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => null, readMaskPixels: () => null,
  })).resolves.toMatchObject({ status: 'saved' });
  const session = await loadRecoverySession(tabId);
  expect(session && isTiledRecoverySession(session)).toBe(true);
  if (!session || !isTiledRecoverySession(session)) throw new Error('Missing saved tiled offer');
  return session;
}

function rowFor(session: StoredTiledSession) {
  return selectedRecoveryDeletionRow(session, { key: session.tabId, summary: session.name, age: 'just now' });
}

describe('reviewed recovery deletion with actual storage', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    useDocumentTabsStore.getState().publish([], null);
  });
  afterEach(() => {
    useDocumentTabsStore.getState().publish([], null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not delete a same-tab and same-document-ID replacement of the offered checkpoint', async () => {
    const document = createDocument({ name: 'Offered', width: 2, height: 2 });
    const offered = await saveOffer('replaced', document);
    const row = rowFor(offered);
    const replacement = await saveOffer('replaced', { ...document, name: 'Replacement', revision: document.revision + 1 });
    expect(replacement.document.id).toBe(offered.document.id);
    expect(replacement.checkpointId).not.toBe(offered.checkpointId);

    const [result] = await deleteSelectedRecoveryCheckpoints([row]);
    expect(result).toEqual({ ...row, outcome: 'superseded' });
    expect(canRetryRecoveryDeletion(result!)).toBe(false);
    await expect(loadRecoverySession('replaced')).resolves.toEqual(replacement);
  });

  it('deletes only the modern offered record and preserves its legacy companion and unsupported older tiled row', async () => {
    const modern = await saveOffer('mixed', createDocument({ name: 'Modern', width: 2, height: 2 }));
    const legacy = { name: 'Legacy', width: 2, height: 2, layerCount: 0, savedAt: 1, tabId: 'mixed', archive: new Uint8Array([9, 8, 7]) };
    await saveRecoverySession(legacy.archive, legacy, legacy.tabId);
    const old = await saveOffer('old-tiled', createDocument({ name: 'Old tiled', width: 2, height: 2 }));
    const { checkpointId: _checkpointId, ...unsupportedTiled } = old;
    await writeLegacyTileDocument({
      documentId: old.tileDocumentId, estimatedBytes: 1, payload: unsupportedTiled,
      resourceIds: [], savedAt: old.savedAt, sessionKey: old.tabId, version: 1,
    }, []);
    const legacyRow = selectedRecoveryDeletionRow(legacy, { key: 'legacy', summary: legacy.name, age: 'just now' });
    const oldRow = rowFor(unsupportedTiled);
    expect(legacyRow).toMatchObject({ witness: null, outcome: 'unsupported' });
    expect(oldRow).toMatchObject({ witness: null, outcome: 'unsupported' });

    const results = await deleteSelectedRecoveryCheckpoints([rowFor(modern), legacyRow, oldRow]);
    expect(results.map((row) => row.outcome)).toEqual(['cleared', 'unsupported', 'unsupported']);
    expect(results[1]).toBe(legacyRow);
    expect(results[2]).toBe(oldRow);
    await expect(loadRecoverySession('mixed')).resolves.toEqual(legacy);
    await expect(loadRecoverySession('old-tiled')).resolves.toEqual(unsupportedTiled);
  });

  it('retries the original witness after a storage failure and leaves a newer checkpoint intact', async () => {
    const document = createDocument({ name: 'Original', width: 2, height: 2 });
    const offered = await saveOffer('retry-replaced', document);
    const row = rowFor(offered);
    const deletion = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocumentIf').mockRejectedValueOnce(new Error('Storage failure'));
    const [failed] = await deleteSelectedRecoveryCheckpoints([row]);
    expect(failed).toMatchObject({ outcome: 'failed' });
    expect(failed!.witness).toBe(row.witness);
    expect(canRetryRecoveryDeletion(failed!)).toBe(true);
    const replacement = await saveOffer(offered.tabId, { ...document, name: 'Newer', revision: document.revision + 1 });

    const [retried] = await deleteSelectedRecoveryCheckpoints([failed!]);
    expect(deletion).toHaveBeenCalledTimes(2);
    expect(retried).toMatchObject({ outcome: 'superseded' });
    expect(retried!.witness).toBe(row.witness);
    await expect(loadRecoverySession(offered.tabId)).resolves.toEqual(replacement);
    await deleteSelectedRecoveryCheckpoints([retried!]);
    expect(deletion).toHaveBeenCalledTimes(2);
  });

  it('allows an explicit retry of the same failed checkpoint to delete exactly that checkpoint', async () => {
    const offered = await saveOffer('retry-same', createDocument({ name: 'Same', width: 2, height: 2 }));
    const row = rowFor(offered);
    vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocumentIf').mockRejectedValueOnce(new Error('Storage failure'));
    const [failed] = await deleteSelectedRecoveryCheckpoints([row]);
    const [retried] = await deleteSelectedRecoveryCheckpoints([failed!]);
    expect(retried).toEqual({ ...row, outcome: 'cleared' });
    await expect(loadRecoverySession(offered.tabId)).resolves.toBeNull();
  });

  it('protects a tab opened while deletion is waiting, then permits an explicit retry after it closes', async () => {
    const offered = await saveOffer('opening-tab', createDocument({ name: 'Opening', width: 2, height: 2 }));
    const row = rowFor(offered);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const realDelete = IndexedDbTileStore.prototype.deleteDocumentIf;
    const deletion = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocumentIf').mockImplementationOnce(async function (this: IndexedDbTileStore, ...args) {
      await held;
      return realDelete.apply(this, args);
    });
    const pending = deleteSelectedRecoveryCheckpoints([row]);
    await vi.waitFor(() => expect(deletion).toHaveBeenCalledTimes(1));
    useDocumentTabsStore.getState().publish([createEmptyDocumentTab(offered.tabId)], offered.tabId);
    release();
    const [protectedRow] = await pending;
    expect(protectedRow).toEqual({ ...row, outcome: 'protected' });
    await expect(loadRecoverySession(offered.tabId)).resolves.toEqual(offered);
    useDocumentTabsStore.getState().publish([], null);
    const [retried] = await deleteSelectedRecoveryCheckpoints([protectedRow!]);
    expect(retried).toEqual({ ...row, outcome: 'cleared' });
    await expect(loadRecoverySession(offered.tabId)).resolves.toBeNull();
  });
});
