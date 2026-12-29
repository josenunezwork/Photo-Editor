/**
 * What the editor does with its last raw GPU checkpoint when the WebGL context
 * comes back.
 *
 * The checkpoint is taken a few seconds after the last edit. If the display is
 * lost inside that window, the live tabs have moved past the checkpoint and the
 * exact restore refuses it. Before this plan existed that was a dead end: the
 * pixels were gone, the checkpoint was refused, and the person had to reload.
 *
 * The checkpoint still holds a complete, consistent picture of every tab as it
 * was when it was captured, so the editor can go back to that moment instead:
 * restore the snapshot and republish the tab sessions it was captured under.
 * The edits made since are undone by the display reset, and the person is told.
 *
 * Undo after the fallback has to be honest. History states are immutable (each
 * push returns a new object), but the commands inside them are not owned by the
 * old state: a later push clears the redo branch and disposes it, trimming
 * disposes the oldest steps, and coalescing replaces the top step. A command
 * that was disposed after the checkpoint cannot be replayed, so a tab keeps
 * its checkpointed history only when the live history still holds every one of
 * those commands in the same place (the checkpointed undo stack is a prefix of
 * the live one and its redo branch is untouched). Otherwise that tab resumes
 * at the checkpoint with an empty history.
 */

import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { createHistoryState, type Command, type HistoryState } from '@/state/history';

/** The minimum of a tab the plan reads. `DocumentTabSession` satisfies it. */
export interface ContextRestoreTab {
  readonly id: string;
  readonly session: {
    readonly document: { readonly id: string } | null;
    readonly history: HistoryState;
  } | null;
}

export interface ContextRestoreCheckpoint<Tab extends ContextRestoreTab> {
  readonly signature: string;
  readonly pagedSignature: string;
  /** The tab list the snapshot was captured under, in its order at capture. */
  readonly tabs: readonly Tab[];
  readonly activeTabId: string;
  /**
   * The editor's saved-selection map at capture. Saved selections live outside
   * the tab session, so a window that changed them cannot be resumed by
   * republishing sessions alone (its Undo would lose its replay boundary).
   */
  readonly savedSelections?: unknown;
}

export interface ContextRestoreInput<Tab extends ContextRestoreTab> {
  readonly checkpoint: ContextRestoreCheckpoint<Tab> | null;
  /** False when the lost context left no resource manager to take paged tabs from. */
  readonly hasResourceOwner: boolean;
  readonly currentSignature: string;
  readonly currentPagedSignature: string | null;
  readonly currentTabs: readonly Tab[];
  readonly currentActiveTabId: string;
  /** The store's live history for the active tab; the tab list can lag it by a render. */
  readonly currentActiveHistory: HistoryState | null;
  /** The store's live active document; like the history, the tab list can lag it. */
  readonly currentActiveDocument?: { readonly id: string } | null;
  readonly currentSavedSelections?: unknown;
}

export type ContextRestorePlan<Tab extends ContextRestoreTab> =
  | { readonly kind: 'exact' }
  | {
    readonly kind: 'checkpoint';
    /** The tabs to publish, in the current tab order, each as it was at the checkpoint. */
    readonly tabs: readonly Tab[];
    readonly activeTabId: string;
    /** Tabs whose checkpointed history lost a command since, so they resume with an empty one. */
    readonly freshHistoryTabIds: readonly string[];
  }
  | { readonly kind: 'none'; readonly reason: ContextRestoreRefusal };

export type ContextRestoreRefusal =
  | 'no-checkpoint'
  | 'no-resource-owner'
  | 'paged-tabs-changed'
  | 'tabs-changed'
  | 'active-tab-changed'
  | 'document-replaced'
  | 'saved-selections-changed';

function sameStackPrefix(prefix: readonly Command[], stack: readonly Command[]): boolean {
  if (prefix.length > stack.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (prefix[index] !== stack[index]) return false;
  }
  return true;
}

/** True when every command of `captured` is still live and in the same place in `current`. */
export function checkpointHistoryStillReplayable(captured: HistoryState, current: HistoryState): boolean {
  if (captured === current) return true;
  if (!sameStackPrefix(captured.undoStack, current.undoStack)) return false;
  // A non-empty redo branch survives only when nothing was pushed or undone since.
  if (captured.redoStack.length === 0) return true;
  return captured.undoStack.length === current.undoStack.length
    && captured.redoStack.length === current.redoStack.length
    && sameStackPrefix(captured.redoStack, current.redoStack);
}

export function planContextRestore<Tab extends ContextRestoreTab>(input: ContextRestoreInput<Tab>): ContextRestorePlan<Tab> {
  const { checkpoint } = input;
  if (!checkpoint) return { kind: 'none', reason: 'no-checkpoint' };
  if (!input.hasResourceOwner || input.currentPagedSignature === null) return { kind: 'none', reason: 'no-resource-owner' };
  // Cold tabs live in the old resource manager's paging store, not in the
  // snapshot. They can move across only when the set that was cold is unchanged.
  if (checkpoint.pagedSignature !== input.currentPagedSignature) return { kind: 'none', reason: 'paged-tabs-changed' };
  // The signature is computed from the tab list, which lags the store by a
  // render and is not synced at all during a tab change. Exact also needs the
  // store's live active document and history to be the checkpointed ones.
  const capturedActive = checkpoint.tabs.find((tab) => tab.id === checkpoint.activeTabId)?.session ?? null;
  const liveActiveMatches = checkpoint.activeTabId === input.currentActiveTabId
    && (input.currentActiveDocument === undefined || input.currentActiveDocument === (capturedActive?.document ?? null))
    // An empty tab's store history carries no steps the snapshot could disagree with.
    && (!capturedActive?.document || input.currentActiveHistory === null || input.currentActiveHistory === capturedActive.history);
  if (checkpoint.signature === input.currentSignature && liveActiveMatches) return { kind: 'exact' };
  if (checkpoint.savedSelections !== undefined && checkpoint.savedSelections !== input.currentSavedSelections) {
    return { kind: 'none', reason: 'saved-selections-changed' };
  }

  const capturedById = new Map(checkpoint.tabs.map((tab) => [tab.id, tab]));
  if (capturedById.size !== input.currentTabs.length || input.currentTabs.some((tab) => !capturedById.has(tab.id))) {
    return { kind: 'none', reason: 'tabs-changed' };
  }
  if (checkpoint.activeTabId !== input.currentActiveTabId) return { kind: 'none', reason: 'active-tab-changed' };

  const tabs: Tab[] = [];
  const freshHistoryTabIds: string[] = [];
  for (const current of input.currentTabs) {
    const captured = capturedById.get(current.id)!;
    const capturedDocument = captured.session?.document ?? null;
    const currentDocument = current.id === input.currentActiveTabId && input.currentActiveDocument !== undefined
      ? input.currentActiveDocument
      : current.session?.document ?? null;
    // A different document in the tab is a newer open, not a newer edit. Putting
    // the older one back would silently swap the photo the person is looking at.
    if ((capturedDocument?.id ?? null) !== (currentDocument?.id ?? null)) {
      return { kind: 'none', reason: 'document-replaced' };
    }
    tabs.push(captured);
    const capturedHistory = captured.session?.history;
    const currentHistory = current.id === input.currentActiveTabId
      ? input.currentActiveHistory ?? current.session?.history
      : current.session?.history;
    if (capturedHistory && (!currentHistory || !checkpointHistoryStillReplayable(capturedHistory, currentHistory))) {
      freshHistoryTabIds.push(current.id);
    }
  }
  return { kind: 'checkpoint', tabs, activeTabId: checkpoint.activeTabId, freshHistoryTabIds };
}

/** The tab's checkpointed session, with an empty history when the plan says its steps cannot be replayed. */
export function contextRestoreTabSession<Session extends { readonly history: HistoryState }>(
  session: Session,
  freshHistory: boolean,
): Session {
  if (!freshHistory) return session;
  return { ...session, history: createHistoryState(session.history.maxDepth, session.history.maxMemoryBytes) };
}

/**
 * Debounce before the next autosave. A document that no raw checkpoint covers
 * yet has nothing to fall back to if the display is lost, so its first
 * checkpoint is taken soon after it lands instead of after the edit debounce.
 * A checkpoint resumes only with the photo in front that it was taken with:
 * the others rest in the page store, and coming forward takes them out of it.
 */
export const CONTEXT_CHECKPOINT_FIRST_DELAY_MS = 600;
export const CONTEXT_CHECKPOINT_EDIT_DELAY_MS = 2500;

export function contextCheckpointDelayMs(
  checkpoint: Pick<ContextRestoreCheckpoint<ContextRestoreTab>, 'tabs' | 'activeTabId'> | null | undefined,
  documentId: string,
): number {
  const covered = checkpoint?.tabs.some((tab) => tab.id === checkpoint.activeTabId && tab.session?.document?.id === documentId) ?? false;
  return covered ? CONTEXT_CHECKPOINT_EDIT_DELAY_MS : CONTEXT_CHECKPOINT_FIRST_DELAY_MS;
}

/**
 * How long after the last viewport gesture a checkpoint waits, so the
 * synchronous GPU readback never lands in the middle of a pan or zoom.
 */
export const CONTEXT_CHECKPOINT_VIEWPORT_QUIET_MS = 1200;
/** Re-check interval while a pan, pinch or edit gesture is still held. */
export const CONTEXT_CHECKPOINT_GESTURE_POLL_MS = 250;

/**
 * Milliseconds to wait before trying the checkpoint again, or 0 to take it now.
 * A held gesture is polled; a recent viewport gesture waits only for what is
 * left of its quiet window, not a flat second, so the first checkpoint of a
 * newly opened document is not pushed out to several seconds.
 */
export function contextCheckpointDeferMs(input: {
  readonly now: number;
  readonly lastViewportActivityAt: number;
  readonly gestureActive: boolean;
}): number {
  if (input.gestureActive) return CONTEXT_CHECKPOINT_GESTURE_POLL_MS;
  const quietFor = input.now - input.lastViewportActivityAt;
  if (!(quietFor < CONTEXT_CHECKPOINT_VIEWPORT_QUIET_MS)) return 0;
  return Math.max(1, Math.ceil(CONTEXT_CHECKPOINT_VIEWPORT_QUIET_MS - quietFor));
}

export interface ContextViewportSample {
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
  /** The document the viewport belongs to; null with no document. */
  readonly documentId: string | null;
}

/**
 * True when a viewport change is the person moving the view (pan, wheel or
 * pinch zoom, a zoom command), which is what a checkpoint must not interrupt.
 * The fit a newly opened or switched-to document gets, and the re-fit of a
 * view that still follows the canvas box, are the editor's own moves: counting
 * them held the first checkpoint back by seconds after every open.
 */
export function viewportChangeIsUserActivity(
  previous: ContextViewportSample | null,
  next: ContextViewportSample,
  followsCanvas: boolean,
): boolean {
  if (!previous) return false;
  if (previous.panX === next.panX && previous.panY === next.panY && previous.zoom === next.zoom) return false;
  if (previous.documentId !== next.documentId) return false;
  return !followsCanvas;
}

/** The editor-store fields that say something else owns the live session. */
export interface ContextRestoreEditorBusyState {
  readonly opacityDraft: unknown;
  readonly effectDraft: unknown;
  readonly automationDocumentIsolationActive: boolean;
  /** Set while a failed studio publication waits for recovery. */
  readonly studioPublicationTransitionQuarantine?: unknown;
  /** Set while a failed automation isolation waits for recovery. */
  readonly automationIsolationQuarantine?: unknown;
  /** Throws while a document-transition token is held (a save or a transient open in flight). */
  readonly assertDocumentTransitionIdle?: () => void;
  /**
   * Throws while the active document may not be edited: a held transition, a
   * pending or failed full-resolution upgrade (the GPU holds only a preview),
   * or an isolation that is not running.
   */
  readonly assertDocumentMutationAuthority?: () => void;
}

/** The tab-store fields that say a tab operation owns the tab list. */
export interface ContextRestoreTabsBusyState {
  readonly busy: boolean;
  readonly transitioning: boolean;
  readonly automationLease: unknown;
  readonly automationIsolation: unknown;
  /** Open tabs; any whose photo is still only a preview makes the store busy. */
  readonly tabs?: readonly { readonly session: { readonly document: { readonly id: string } | null } | null }[];
}

/**
 * True while the editor or the tab list is owned by something a fallback must
 * not publish under: an unsettled opacity or effect draft, a held isolation
 * lease or transition token, a quarantine waiting for recovery, or a busy or
 * leased tab list. Also keeps such a state out of a checkpoint.
 */
export function contextRestoreStoreBusy(
  state: ContextRestoreEditorBusyState,
  tabs?: ContextRestoreTabsBusyState | null,
): boolean {
  if (state.opacityDraft != null || state.effectDraft != null || state.automationDocumentIsolationActive) return true;
  if (state.studioPublicationTransitionQuarantine != null || state.automationIsolationQuarantine != null) return true;
  if (state.assertDocumentTransitionIdle) {
    try { state.assertDocumentTransitionIdle(); } catch { return true; }
  }
  if (state.assertDocumentMutationAuthority) {
    try { state.assertDocumentMutationAuthority(); } catch { return true; }
  }
  if (tabs && (tabs.busy || tabs.transitioning || tabs.automationLease != null || tabs.automationIsolation != null)) return true;
  // A progressive open shows a scaled preview until its full decode lands; a
  // checkpoint or restore of that preview would stand in for the original.
  if (tabs?.tabs?.some((tab) => fullResolutionBlockReason(tab.session?.document?.id) !== null)) return true;
  return false;
}

/**
 * True when autosave may go on after an await: the context it reads from is
 * still the live, healthy one, nothing owns the store, and (once known) the
 * tab list is the one it started from. Checked after every await and right
 * before the recovery copy is written, so a halted or degraded context never
 * overwrites the stored copy.
 */
export function contextAutosaveStillAllowed(input: {
  readonly compositorLive: boolean;
  readonly halted: boolean;
  readonly tabTransitionActive: boolean;
  readonly isolationActive: boolean;
  readonly storeBusy: boolean;
  readonly signatureAtStart: string | null;
  readonly signatureNow: string;
}): boolean {
  if (!input.compositorLive || input.halted || input.tabTransitionActive || input.isolationActive || input.storeBusy) return false;
  return input.signatureAtStart === null || input.signatureAtStart === input.signatureNow;
}

/** What a raw checkpoint capture was started against. */
export interface ContextCheckpointCaptureBasis {
  readonly signature: string;
  readonly pagedSignature: string;
  readonly activeTabId: string;
  readonly savedSelections: unknown;
  /** The store's live active document and history, not the tab list, which lags them by a render. */
  readonly document: unknown;
  readonly history: unknown;
}

export interface ContextCheckpointCaptureNow extends ContextCheckpointCaptureBasis {
  /** The compositor captured from is still the live one and its context is not lost. */
  readonly compositorLive: boolean;
  /** Rendering is halted (a lost or degraded context) or a context restore is pending. */
  readonly halted: boolean;
  readonly tabTransitionActive: boolean;
  /** A stroke or other source edit is in flight. */
  readonly sourceEditActive: boolean;
  readonly storeBusy: boolean;
}

/**
 * True when a raw checkpoint may be (or, after its awaits, still be) recorded:
 * the context is live and healthy, nothing owns the store, and the live tabs,
 * active document, history, cold pages and saved selections are those the
 * capture started against. Anything else would pair one moment's tab list with
 * another moment's pixels, which the fallback would then resume.
 */
export function contextCheckpointCaptureStillCurrent(
  basis: ContextCheckpointCaptureBasis,
  now: ContextCheckpointCaptureNow,
): boolean {
  if (!now.compositorLive || now.halted || now.tabTransitionActive || now.sourceEditActive || now.storeBusy) return false;
  return basis.signature === now.signature
    && basis.pagedSignature === now.pagedSignature
    && basis.activeTabId === now.activeTabId
    && basis.savedSelections === now.savedSelections
    && basis.document === now.document
    && basis.history === now.history;
}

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
