import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  cleanupRecoveryCheckpoint,
  isTiledRecoverySession,
  loadRecoverySession,
  recoveryCheckpointWitnessFromOffer,
  saveTiledRecoverySession,
  type RecoveryCheckpointWitness,
  type StoredTiledSession,
} from '@/lib/platform/sessionRecovery';
import { IndexedDbTileStore } from '@/lib/platform/tileStore';
import { createDocument, type Document } from '@/model/Document';
import { clearRecoveryCheckpointAfterCompletedAction } from './recoveryCheckpointCleanup';

async function saveOffer(tabId: string, document: Document): Promise<StoredTiledSession> {
  await expect(saveTiledRecoverySession({
    document, tabId, viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => null, readMaskPixels: () => null,
  })).resolves.toMatchObject({ status: 'saved' });
  const session = await loadRecoverySession(tabId);
  if (!session || !isTiledRecoverySession(session)) throw new Error('Missing saved tiled offer');
  return session;
}

describe('completed restoration cleanup with actual storage', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('does not adopt a same-ID replacement before the initial cleanup', async () => {
    const document = createDocument({ name: 'Offered', width: 2, height: 2 });
    const offer = await saveOffer('initial-replaced', document);
    const witness = recoveryCheckpointWitnessFromOffer(offer);
    expect(witness).not.toBeNull();
    const replacement = await saveOffer(offer.tabId, { ...document, name: 'Replacement', revision: document.revision + 1 });
    expect(replacement.document.id).toBe(offer.document.id);
    const cleanup = vi.fn(cleanupRecoveryCheckpoint);
    const reportFailure = vi.fn();

    await expect(clearRecoveryCheckpointAfterCompletedAction(offer.tabId, cleanup, reportFailure, witness)).resolves.toBe('superseded');
    expect(cleanup).toHaveBeenCalledExactlyOnceWith(offer.tabId, witness);
    expect(reportFailure).not.toHaveBeenCalled();
    await expect(loadRecoverySession(offer.tabId)).resolves.toEqual(replacement);
  });

  it('preserves the exact offered witness on explicit retry after a real storage failure', async () => {
    const document = createDocument({ name: 'Offered', width: 2, height: 2 });
    const offer = await saveOffer('retry-replaced', document);
    const witness = recoveryCheckpointWitnessFromOffer(offer);
    const deletion = vi.spyOn(IndexedDbTileStore.prototype, 'deleteDocumentIf').mockRejectedValueOnce(new Error('Storage failure'));
    const cleanup = vi.fn(cleanupRecoveryCheckpoint);
    let retry: (() => void) | null = null;
    const reportFailure = vi.fn((next: (() => void) | null) => { retry = next; });
    await expect(clearRecoveryCheckpointAfterCompletedAction(offer.tabId, cleanup, reportFailure, witness)).resolves.toBe('failed');
    expect(retry).toBeTypeOf('function');
    const replacement = await saveOffer(offer.tabId, { ...document, name: 'Newer', revision: document.revision + 1 });
    expect(cleanup).toHaveBeenCalledTimes(1);
    (retry as (() => void) | null)?.();
    expect(cleanup).toHaveBeenCalledTimes(2);
    await expect(cleanup.mock.results[1]!.value).resolves.toMatchObject({ outcome: 'superseded' });
    expect(cleanup.mock.calls).toEqual([[offer.tabId, witness], [offer.tabId, witness]]);
    expect(deletion).toHaveBeenCalledTimes(2);
    expect(reportFailure).toHaveBeenCalledTimes(1);
    await expect(loadRecoverySession(offer.tabId)).resolves.toEqual(replacement);
  });

  it('retries a thrown cleanup with the reviewed witness rather than capturing current storage', async () => {
    const document = createDocument({ name: 'Offered', width: 2, height: 2 });
    const offer = await saveOffer('throw-retry', document);
    const witness = recoveryCheckpointWitnessFromOffer(offer);
    const cleanup = vi.fn(cleanupRecoveryCheckpoint).mockRejectedValueOnce(new Error('Unexpected cleanup failure'));
    let retry: (() => void) | null = null;
    await expect(clearRecoveryCheckpointAfterCompletedAction(offer.tabId, cleanup, (next) => { retry = next; }, witness)).resolves.toBe('failed');
    expect(retry).toBeTypeOf('function');
    (retry as (() => void) | null)?.();
    await expect(cleanup.mock.results[1]!.value).resolves.toMatchObject({ outcome: 'cleared' });
    expect(cleanup.mock.calls).toEqual([[offer.tabId, witness], [offer.tabId, witness]]);
    await expect(loadRecoverySession(offer.tabId)).resolves.toBeNull();
  });

  it('never widens an explicit offer to a different witness returned by cleanup', async () => {
    const offered: RecoveryCheckpointWitness = { tabId: 'tab', tileDocumentId: 'recovery-v2/tab', checkpointId: 'offered' };
    const replacement = { ...offered, checkpointId: 'replacement' };
    const cleanup = vi.fn<typeof cleanupRecoveryCheckpoint>()
      .mockResolvedValueOnce({ outcome: 'failed', witness: replacement })
      .mockResolvedValueOnce({ outcome: 'superseded', witness: null });
    let retry: (() => void) | null = null;
    await clearRecoveryCheckpointAfterCompletedAction('tab', cleanup, (next) => { retry = next; }, offered);
    (retry as (() => void) | null)?.();
    await cleanup.mock.results[1]!.value;
    expect(cleanup.mock.calls).toEqual([['tab', offered], ['tab', offered]]);
  });
});
