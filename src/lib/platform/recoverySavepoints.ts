/** Which tabs were just saved, and exactly what each save holds. Asked at once on every edit, so it loads with the page. */
import { recoveryCopyIsHeld } from './recoveryHold';
import type { SaveTiledRecoverySessionOptions } from './sessionRecovery';

type Document = SaveTiledRecoverySessionOptions['document'];
type SavedSelection = NonNullable<SaveTiledRecoverySessionOptions['savedSelections']>[number];

export interface RecoverySavepoint {
  readonly document: Document;
  /** The named selections saved with the document, when the save captured them. */
  readonly savedSelections?: readonly SavedSelection[];
  /**
   * False when the destination keeps no named selections (a Library editable
   * snapshot stores the document and its pixels only). Such a save covers a
   * checkpoint only while the tab has no named selections to lose.
   */
  readonly storesSavedSelections: boolean;
  readonly savedAt: number;
  /** Re-checked at every decision: a Library save can stop counting when its photo changes. */
  readonly stillSaved: () => boolean;
}

/** The last confirmed save each tab completed (on-disk file handle or Library project; never an unconfirmed browser download). */
const savepointByTab = new Map<string, RecoverySavepoint>();

export function savepointHolds(savepoint: RecoverySavepoint | undefined): savepoint is RecoverySavepoint {
  if (!savepoint) return false;
  try {
    return savepoint.stillSaved();
  } catch {
    return false;
  }
}

/** Whether the save stored exactly this document and these named selections, whatever has happened to it since. */
export function savepointStored(savepoint: RecoverySavepoint, document: Document, savedSelections?: readonly SavedSelection[]): boolean {
  if (savepoint.document !== document) return false;
  // The checkpoint is the only copy of named selections the save did not store.
  if (!savepoint.storesSavedSelections && (!savedSelections || savedSelections.length > 0)) return false;
  return !savepoint.savedSelections || !savedSelections || savepoint.savedSelections === savedSelections;
}

/**
 * True only while `document` (and its named selections) is exactly what this tab
 * last saved and that save still stands. Pass it as `cleanupRecoveryCheckpoint`'s
 * `admit` to remove a checkpoint after a save without touching later edits.
 */
export function recoverySavepointCovers(
  tabId: string,
  document: Document | null | undefined,
  savedSelections?: readonly SavedSelection[],
): boolean {
  const savepoint = savepointByTab.get(tabId);
  if (!document || !savepoint || recoveryCopyIsHeld(tabId)) return false;
  return savepointStored(savepoint, document, savedSelections) && savepointHolds(savepoint);
}

/**
 * Records that `document` was just saved for `tabId`. From now on a checkpoint
 * of that exact document is not written (the save holds it), and a checkpoint of
 * a later document records that it is newer than this save.
 */
export function noteRecoverySavepoint(
  tabId: string,
  document: Document,
  options: {
    readonly savedSelections?: readonly SavedSelection[];
    readonly storesSavedSelections?: boolean;
    readonly stillSaved?: () => boolean;
    readonly savedAt?: number;
  } = {},
): void {
  const storesSavedSelections = options.storesSavedSelections ?? true;
  savepointByTab.set(tabId, {
    document,
    savedSelections: storesSavedSelections ? options.savedSelections : undefined,
    storesSavedSelections,
    savedAt: options.savedAt ?? Date.now(),
    stillSaved: options.stillSaved ?? (() => true),
  });
}

/** Whether the tab already has this exact savepoint, so a repeated notice can be ignored. */
export function hasRecoverySavepoint(tabId: string, document: Document): boolean {
  return savepointByTab.get(tabId)?.document === document;
}

export function recoverySavepoint(tabId: string): RecoverySavepoint | undefined {
  return savepointByTab.get(tabId);
}
