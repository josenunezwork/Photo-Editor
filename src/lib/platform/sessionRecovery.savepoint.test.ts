import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { RECOVERY_STARTUP_NOTICE_COPY } from '@/ui/canvas/recoverySessionCopy';

import { holdRecoveryCopy, releaseRecoveryCopy } from './recoveryHold';
import {
  clearRecoverySession,
  isTiledRecoverySession,
  loadRecoverySession,
  noteRecoverySavepoint,
  recoveryCheckpointNewerThanSave,
  cleanupRecoveryCheckpoint,
  recoverySavepointCovers,
  saveTiledRecoverySession,
} from './sessionRecovery';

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
      .toBe('Unsaved work on “Poster after save” from 2 min ago. Restore opens it in the editor; undo history starts empty. Has edits made after your last save.');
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
      .toBe('Unsaved work on “Poster” from a moment ago. Restore opens it in the editor; undo history starts empty.');
    expect(RECOVERY_STARTUP_NOTICE_COPY.waiting(3)).toBe('Unsaved work on 3 documents from an earlier session.');
  });
});
