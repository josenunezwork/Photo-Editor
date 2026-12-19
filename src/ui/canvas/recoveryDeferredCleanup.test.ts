import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSession } from '@/lib/document/documentTabs';
import {
  cleanupRecoveryCheckpoint,
  loadRecoverySession,
  recoveryCheckpointWitnessFromOffer,
  saveTiledRecoverySession,
  type RecoveryCheckpointWitness,
} from '@/lib/platform/sessionRecovery';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';
import { clearRecoveryCheckpointAfterCompletedAction } from './recoveryCheckpointCleanup';
import { writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';
import { createRecoveryDeferredCleanup, type DeferredRecoveryCleanupEntry } from './recoveryDeferredCleanup';

function witness(tabId: string, checkpointId: string): RecoveryCheckpointWitness {
  return {
    tabId,
    checkpointId,
    tileDocumentId: `recovery-v2/${tabId}`,
  };
}

describe('createRecoveryDeferredCleanup', () => {
  it('keeps the old witness until the restored tab autosave reports saved', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const layer = createRasterLayer({ id: 'layer-1', name: 'Photo', width: 4, height: 4 });
      const doc = createDocument({ id: 'doc-1', name: 'Recovered photo', width: 4, height: 4, layers: [layer] });
      const pixels = new Uint8Array(4 * 4 * 4).fill(128);
      await expect(saveTiledRecoverySession({
        document: doc,
        savedSelections: EMPTY_SAVED_SELECTIONS,
        readLayerPixels: () => ({ width: 4, height: 4, data: pixels }),
        readMaskPixels: () => null,
        tabId: 'old-tab',
        viewport: { zoom: 1, panX: 0, panY: 0 },
      })).resolves.toMatchObject({ status: 'saved' });

      const offered = await loadRecoverySession('old-tab');
      expect(offered).not.toBeNull();
      const cleanupWitness = recoveryCheckpointWitnessFromOffer(offered!);
      expect(cleanupWitness).not.toBeNull();

      const coordinator = createRecoveryDeferredCleanup();
      const cleanups: Promise<unknown>[] = [];
      const runCleanup = (entry: DeferredRecoveryCleanupEntry) => {
        cleanups.push(clearRecoveryCheckpointAfterCompletedAction(
          entry.tabId,
          cleanupRecoveryCheckpoint,
          () => {},
          entry.witness,
        ));
      };

      // Restoring into a new tab defers deletion instead of clearing immediately.
      coordinator.enqueue('restored-tab', { tabId: 'old-tab', witness: cleanupWitness! });
      expect(coordinator.pendingCount('restored-tab')).toBe(1);
      await expect(loadRecoverySession('old-tab')).resolves.not.toBeNull();

      // Write the restored tab's own checkpoint via writeRecoveryCheckpointTabs.
      useEditorStore.getState().setDocument(doc, { dirty: true });
      const restoredSession = useEditorStore.getState().captureDocumentSession();
      const tabs: DocumentTabSession[] = [{
        id: 'restored-tab',
        title: doc.name,
        kind: 'document',
        dirty: true,
        memoryBytes: 0,
        session: restoredSession,
      }];
      const savedTabs: string[] = [];
      const writeResult = await writeRecoveryCheckpointTabs(
        () => tabs,
        (id) => tabs.find((tab) => tab.id === id)?.session ?? null,
        {
          readLayerPixels: () => ({ width: 4, height: 4, data: pixels }),
          readMaskPixels: () => null,
          onLostMasks: () => {},
          onTabSaved: (tabId) => { savedTabs.push(tabId); },
          masks: { maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0' },
        },
      );

      expect(writeResult).toEqual({ ok: true, saved: 1, failed: [] });
      expect(savedTabs).toEqual(['restored-tab']);

      // Now draining clears the old checkpoint while the restored tab's own checkpoint remains.
      expect(coordinator.drainTabs(savedTabs, runCleanup)).toBe(1);
      await Promise.all(cleanups);
      expect(coordinator.pendingCount()).toBe(0);
      await expect(loadRecoverySession('old-tab')).resolves.toBeNull();
      await expect(loadRecoverySession('restored-tab')).resolves.not.toBeNull();

      // A later write that finds the tab's own copy already stored ('unchanged') still confirms it,
      // so a witness queued after a first write that could not drain is not stranded.
      coordinator.enqueue('restored-tab', { tabId: 'old-tab', witness: cleanupWitness! });
      const again: string[] = [];
      await expect(writeRecoveryCheckpointTabs(
        () => tabs,
        (id) => tabs.find((tab) => tab.id === id)?.session ?? null,
        {
          readLayerPixels: () => ({ width: 4, height: 4, data: pixels }),
          readMaskPixels: () => null,
          onLostMasks: () => {},
          onTabSaved: (tabId) => { again.push(tabId); },
          masks: { maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0' },
        },
      )).resolves.toEqual({ ok: true, saved: 1, failed: [] });
      expect(again).toEqual(['restored-tab']);
      expect(coordinator.drainTabs(again, () => {})).toBe(1);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it('keeps the old witness intact when the restored tab autosave fails or hits quota', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const coordinator = createRecoveryDeferredCleanup();
      const oldWitness = witness('old-tab', 'cp-old');
      coordinator.enqueue('restored-tab', { tabId: 'old-tab', witness: oldWitness });

      // Simulate an oversized/quota/unavailable autosave by failing readLayerPixels -> status 'failed'.
      const layer = createRasterLayer({ id: 'layer-1', name: 'Photo', width: 4, height: 4 });
      const doc = createDocument({ id: 'doc-1', name: 'Quota photo', width: 4, height: 4, layers: [layer] });
      useEditorStore.getState().setDocument(doc, { dirty: true });
      const tabs: DocumentTabSession[] = [{
        id: 'restored-tab',
        title: doc.name,
        kind: 'document',
        dirty: true,
        memoryBytes: 0,
        session: useEditorStore.getState().captureDocumentSession(),
      }];
      const savedTabs: string[] = [];
      const writeResult = await writeRecoveryCheckpointTabs(
        () => tabs,
        (id) => tabs.find((tab) => tab.id === id)?.session ?? null,
        {
          readLayerPixels: () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); },
          readMaskPixels: () => null,
          onLostMasks: () => {},
          onTabSaved: (tabId) => { savedTabs.push(tabId); },
          masks: { maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0' },
        },
      );

      expect(writeResult.ok).toBe(false);
      expect(savedTabs).toEqual([]);

      const run = vi.fn();
      expect(coordinator.drainTabs(savedTabs, run)).toBe(0);
      expect(run).not.toHaveBeenCalled();
      expect(coordinator.peek('restored-tab')).toEqual([{ tabId: 'old-tab', witness: oldWitness }]);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it('queues multiple restores into reused or separate tabs without overwriting earlier witnesses', () => {
    const coordinator = createRecoveryDeferredCleanup();
    const w1 = witness('old-1', 'cp-1');
    const w2 = witness('old-2', 'cp-2');
    const w3 = witness('old-3', 'cp-3');

    coordinator.enqueue('tab-a', { tabId: 'old-1', witness: w1 });
    coordinator.enqueue('tab-a', { tabId: 'old-2', witness: w2 });
    // Duplicate of an already queued entry is ignored without dropping others.
    coordinator.enqueue('tab-a', { tabId: 'old-1', witness: w1 });
    coordinator.enqueue('tab-b', { tabId: 'old-3', witness: w3 });

    expect(coordinator.pendingCount('tab-a')).toBe(2);
    expect(coordinator.pendingCount('tab-b')).toBe(1);
    expect(coordinator.pendingCount()).toBe(3);

    const ran: DeferredRecoveryCleanupEntry[] = [];
    expect(coordinator.drain('tab-a', (entry) => ran.push(entry))).toBe(2);
    expect(ran).toEqual([
      { tabId: 'old-1', witness: w1 },
      { tabId: 'old-2', witness: w2 },
    ]);
    // Draining tab-a leaves tab-b untouched.
    expect(coordinator.peek('tab-b')).toEqual([{ tabId: 'old-3', witness: w3 }]);
  });

  it('drains on explicit save or clean close, but keeps waiting while dirty and unsaved', () => {
    const coordinator = createRecoveryDeferredCleanup();
    const wDisk = witness('old-disk', 'cp-disk');
    const wLibrary = witness('old-lib', 'cp-lib');
    const wClosed = witness('old-closed', 'cp-closed');
    const wDirty = witness('old-dirty', 'cp-dirty');

    coordinator.enqueue('tab-disk', { tabId: 'old-disk', witness: wDisk });
    coordinator.enqueue('tab-lib', { tabId: 'old-lib', witness: wLibrary });
    coordinator.enqueue('tab-closed', { tabId: 'old-closed', witness: wClosed });
    coordinator.enqueue('tab-dirty', { tabId: 'old-dirty', witness: wDirty });

    const ran: DeferredRecoveryCleanupEntry[] = [];
    const drained = coordinator.reconcileTabs(
      [
        { id: 'tab-disk', kind: 'document', dirty: false },
        { id: 'tab-lib', kind: 'document', dirty: true },
        { id: 'tab-dirty', kind: 'document', dirty: true },
      ],
      (tabId) => tabId === 'tab-lib',
      (entry) => ran.push(entry),
    );

    expect(drained).toBe(3);
    expect(ran).toEqual([
      { tabId: 'old-disk', witness: wDisk },
      { tabId: 'old-lib', witness: wLibrary },
      { tabId: 'old-closed', witness: wClosed },
    ]);
    // Dirty tab without confirmed save (e.g. unconfirmed download) keeps its old witness.
    expect(coordinator.peek('tab-dirty')).toEqual([{ tabId: 'old-dirty', witness: wDirty }]);
  });
});

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  vi.restoreAllMocks();
});
