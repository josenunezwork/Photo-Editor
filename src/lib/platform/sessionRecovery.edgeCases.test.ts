import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';

import {
  autosaveProtectionForTab,
  autosaveUnprotectedTabsSnapshot,
  resetAutosaveProtection,
} from './autosaveStatus';
import { autosaveProtectionSnapshot } from './autosaveProtection';
import {
  cleanupRecoveryCheckpoint,
  clearRecoverySession,
  isTiledRecoverySession,
  loadRecoverySession,
  loadTiledRecoverySnapshot,
  noteRecoverySavepoint,
  readRecoveryInventory,
  recoverySavepointCovers,
  recoverySummary,
  saveTiledRecoverySession,
  type RecoveryLockManager,
} from './sessionRecovery';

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
