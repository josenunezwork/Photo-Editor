// The plan for tabs that no checkpoint covers. Apart from `contextRestorePlan.ts`, which start-up loads: only
// `contextRestoreApply.ts` asks for this one, after a lost display.
import type { HistoryState } from '@/state/history';

import { checkpointHistoryStillReplayable, type ContextRestoreCheckpoint, type ContextRestoreTab } from './contextRestorePlan';

/**
 * A document as the re-open plan reads it: the revision tells a clean tab (the
 * revision its source was recorded at) from one that took any change since.
 */
export interface ContextReopenDocument {
  readonly id: string;
  readonly revision?: number;
}

export interface ContextReopenInput<Tab extends ContextRestoreTab> {
  readonly checkpoint: ContextRestoreCheckpoint<Tab> | null;
  readonly hasResourceOwner: boolean;
  readonly currentPagedSignature: string | null;
  readonly currentTabs: readonly Tab[];
  readonly currentActiveTabId: string;
  /** The store's live active document and history; the tab list can lag them by a render. */
  readonly currentActiveDocument: ContextReopenDocument | null;
  readonly currentActiveHistory: HistoryState | null;
  readonly currentSavedSelections?: unknown;
  /** The revision a document's re-open source was recorded at, or null with no source. */
  readonly reopenSourceRevision: (documentId: string) => number | null;
}

export type ContextReopenRefusal =
  | 'no-resource-owner'
  | 'nothing-to-reopen'
  | 'tab-not-reopenable'
  | 'tabs-changed'
  | 'paged-tabs-changed'
  | 'active-tab-changed'
  | 'document-replaced'
  | 'saved-selections-changed';

export interface ContextReopenEntry {
  readonly tabId: string;
  /** The live document the source is uploaded under; it keeps its id and layer ids. */
  readonly document: ContextReopenDocument;
}

export type ContextReopenPlan<Tab extends ContextRestoreTab> =
  | {
    readonly kind: 'reopen';
    readonly reopen: readonly ContextReopenEntry[];
    /** True when some tab is covered by the checkpoint, so its snapshot goes back first. */
    readonly restoreSnapshot: boolean;
    /** True when a covered tab moved past the checkpoint, so the tab list must be republished. */
    readonly publish: boolean;
    /** Covered tabs as checkpointed, re-opened and empty tabs as they are now, in the current order. */
    readonly tabs: readonly Tab[];
    /** The tabs the checkpoint restores (every covered tab), whether or not they moved since. */
    readonly coveredTabIds: readonly string[];
    readonly activeTabId: string;
    readonly freshHistoryTabIds: readonly string[];
  }
  | { readonly kind: 'none'; readonly reason: ContextReopenRefusal };

function historyIsEmpty(history: HistoryState | null | undefined): boolean {
  return !history || (history.undoStack.length === 0 && history.redoStack.length === 0);
}

function savedSelectionsFor(map: unknown, documentId: string): unknown {
  return map && typeof map === 'object' ? (map as Record<string, unknown>)[documentId] : undefined;
}

/**
 * The fallback when the checkpoint alone cannot resume every tab: a tab no
 * checkpoint covers is rebuilt from what it was opened from, but only when it
 * is exactly as opened (no undo or redo step, the revision its source was
 * recorded at). A tab with edits and no checkpoint, or no source, refuses the
 * whole plan: never guess. Covered tabs resume from the checkpoint as the
 * checkpoint plan would.
 */
export function planContextReopen<Tab extends ContextRestoreTab>(input: ContextReopenInput<Tab>): ContextReopenPlan<Tab> {
  if (!input.hasResourceOwner || input.currentPagedSignature === null) return { kind: 'none', reason: 'no-resource-owner' };
  const { checkpoint } = input;
  const capturedById = new Map((checkpoint?.tabs ?? []).map((tab) => [tab.id, tab]));

  const reopen: ContextReopenEntry[] = [];
  const covered: { readonly current: Tab; readonly captured: Tab }[] = [];
  let replacedCapturedTab = false;
  for (const current of input.currentTabs) {
    const isActive = current.id === input.currentActiveTabId;
    const document = (isActive ? input.currentActiveDocument : current.session?.document ?? null) as ContextReopenDocument | null;
    const history = isActive ? input.currentActiveHistory ?? current.session?.history : current.session?.history;
    const captured = capturedById.get(current.id);
    const capturedDocumentId = captured?.session?.document?.id ?? null;
    if (!document) {
      // A captured photo whose tab is now empty was closed or cleared: its
      // resources would come back with the snapshot under no live document.
      if (capturedDocumentId !== null) replacedCapturedTab = true;
      continue;
    }
    if (captured && capturedDocumentId === document.id) {
      covered.push({ current, captured });
      continue;
    }
    if (captured && capturedDocumentId !== null) replacedCapturedTab = true;
    const sourceRevision = input.reopenSourceRevision(document.id);
    if (sourceRevision === null || document.revision !== sourceRevision || !historyIsEmpty(history)) {
      return { kind: 'none', reason: 'tab-not-reopenable' };
    }
    reopen.push({ tabId: current.id, document });
  }
  if (reopen.length === 0) return { kind: 'none', reason: 'nothing-to-reopen' };

  const restoreSnapshot = covered.length > 0;
  const freshHistoryTabIds: string[] = [];
  let publish = false;
  if (restoreSnapshot && checkpoint) {
    // The snapshot holds every captured tab's resources; it can go back only when
    // each of those tabs is still open and still holds the captured photo.
    const currentIds = new Set(input.currentTabs.map((tab) => tab.id));
    if ([...capturedById.keys()].some((id) => !currentIds.has(id))) return { kind: 'none', reason: 'tabs-changed' };
    if (replacedCapturedTab) return { kind: 'none', reason: 'document-replaced' };
    if (checkpoint.pagedSignature !== input.currentPagedSignature) return { kind: 'none', reason: 'paged-tabs-changed' };
    const activeIsReopened = reopen.some((entry) => entry.tabId === input.currentActiveTabId);
    if (!activeIsReopened && checkpoint.activeTabId !== input.currentActiveTabId) return { kind: 'none', reason: 'active-tab-changed' };
    for (const { current, captured } of covered) {
      const isActive = current.id === input.currentActiveTabId;
      const currentHistory = isActive ? input.currentActiveHistory ?? current.session?.history : current.session?.history;
      const capturedHistory = captured.session?.history;
      const unchanged = isActive
        ? captured.session?.document === input.currentActiveDocument && capturedHistory === currentHistory
        : captured.session === current.session;
      if (unchanged) continue;
      publish = true;
      if (capturedHistory && (!currentHistory || !checkpointHistoryStillReplayable(capturedHistory, currentHistory))) {
        freshHistoryTabIds.push(current.id);
      }
    }
    if (publish && checkpoint.savedSelections !== undefined) {
      for (const { captured } of covered) {
        const id = captured.session?.document?.id;
        if (id && savedSelectionsFor(checkpoint.savedSelections, id) !== savedSelectionsFor(input.currentSavedSelections, id)) {
          return { kind: 'none', reason: 'saved-selections-changed' };
        }
      }
    }
  }

  const capturedFor = new Map(covered.map(({ current, captured }) => [current.id, captured]));
  const tabs = input.currentTabs.map((tab) => capturedFor.get(tab.id) ?? tab);
  return {
    kind: 'reopen', reopen, restoreSnapshot, publish, tabs,
    coveredTabIds: covered.map(({ current }) => current.id),
    activeTabId: input.currentActiveTabId, freshHistoryTabIds,
  };
}
