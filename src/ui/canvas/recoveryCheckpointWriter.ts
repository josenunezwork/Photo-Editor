import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { clearRecoverySession, saveTiledRecoverySession, type SaveTiledRecoverySessionOptions } from '@/lib/platform/sessionRecovery';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';

type Pixels = Pick<
  SaveTiledRecoverySessionOptions,
  'readLayerPixels' | 'readMaskPixels' | 'readLayerPixelRevision' | 'readMaskPixelRevision' | 'transferReadbackBuffers'
> & {
  prepareDocument?: (document: NonNullable<DocumentTabSession['session']>['document']) => Promise<void>;
  releaseDocument?: (document: NonNullable<DocumentTabSession['session']>['document']) => Promise<void>;
};
type ReadSession = (id: string) => DocumentTabSession['session'];

/**
 * Offered checkpoints whose restored tab has no checkpoint of its own yet, keyed by that tab.
 * Restoring opens the document under a new tab id, and that tab's first checkpoint is written
 * seconds later. Deleting the offered one at restore time left that gap with no stored copy at
 * all, so a second crash in it (the likely moment, when a heavy document caused the first) lost
 * the recovered work for good.
 */
const offeredCheckpointCleanups = new Map<string, () => void>();

/**
 * Keeps the checkpoint a tab was restored from until that tab is protected on its own: its first
 * checkpoint is stored, it stopped holding unsaved work, or it was closed. `clearOffered` then
 * runs once. Until then a crash offers the same checkpoint again.
 */
export function keepOfferedCheckpointUntilTabIsProtected(restoredTabId: string, clearOffered: () => void): void {
  offeredCheckpointCleanups.set(restoredTabId, clearOffered);
}

/** A tab is protected only while its document and saved selections still match the stored write. */
async function writeTab(tab: DocumentTabSession, readSession: ReadSession, pixels: Pixels) {
  const session = tab.session;
  // Project Keep can expose a tentative document while its Library write is pending.
  if (useEditorStore.getState().automationDocumentIsolationActive) return { tab, saved: false, current: () => false };
  if (!session?.document || !session.dirty) {
    void clearRecoverySession(tab.id);
    return { tab, saved: false, clean: true, current: () => !readSession(tab.id)?.dirty };
  }
  const document = session.document;
  const selections = () => useEditorStore.getState().savedSelections[document.id] ?? EMPTY_SAVED_SELECTIONS;
  const savedSelections = selections();
  const current = () => {
    const latest = readSession(tab.id);
    return !useEditorStore.getState().automationDocumentIsolationActive
      && latest?.dirty === true && latest.document === document && selections() === savedSelections;
  };
  try {
    await pixels.prepareDocument?.(document);
    const result = await saveTiledRecoverySession({
      document, savedSelections, isCurrent: current, tabId: tab.id, viewport: session.viewport, ...pixels,
    });
    if (result.status === 'superseded' && !readSession(tab.id)?.dirty) void clearRecoverySession(tab.id);
    return { tab, saved: result.status === 'saved' || result.status === 'unchanged', current };
  } catch {
    return { tab, saved: false, current };
  } finally {
    try { await pixels.releaseDocument?.(document); } catch { /* A failed resource release remains charged to the next visit. */ }
  }
}

export async function writeRecoveryCheckpointTabs(readTabs: () => readonly DocumentTabSession[], readSession: ReadSession, pixels: Pixels): Promise<RecoveryCheckpointResult> {
  const results = [];
  for (const tab of readTabs()) results.push(await writeTab(tab, readSession, pixels));
  const failed: string[] = [];
  let saved = 0;
  for (const tab of readTabs()) {
    if (!tab.session?.dirty) continue;
    const result = results.find((entry) => entry.tab.id === tab.id);
    if (result?.saved && result.current()) saved += 1;
    else failed.push(tab.title);
  }
  if (offeredCheckpointCleanups.size > 0) {
    const liveTabIds = new Set(readTabs().map((tab) => tab.id));
    for (const [tabId, clearOffered] of [...offeredCheckpointCleanups]) {
      const result = results.find((entry) => entry.tab.id === tabId);
      const protectedNow = !liveTabIds.has(tabId)
        || (result !== undefined && ('clean' in result ? result.current() : result.saved && result.current()));
      if (!protectedNow) continue;
      offeredCheckpointCleanups.delete(tabId);
      try { clearOffered(); } catch { /* The offered checkpoint stays; it is offered again, never lost. */ }
    }
  }
  return { ok: failed.length === 0, saved, failed };
}
