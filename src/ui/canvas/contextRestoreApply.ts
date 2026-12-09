/**
 * Carries out {@link planContextRestore} on a freshly created compositor.
 *
 * Kept out of CanvasView so the order of the steps can be tested with fakes:
 * the snapshot goes back first (it is the step most likely to refuse), cold
 * tabs move across second, and the sessions are republished last, so a refusal
 * anywhere before publication leaves the live tabs exactly as they were and the
 * caller reports the degraded state as before.
 */

import type { HistoryState } from '@/state/history';

import {
  contextRestoreTabSession,
  planContextRestore,
  type ContextRestoreCheckpoint,
  type ContextRestoreRefusal,
  type ContextRestoreTab,
} from './contextRestorePlan';

export interface ContextRestoreCheckpointRecord<Snapshot, Tab extends ContextRestoreTab> extends ContextRestoreCheckpoint<Tab> {
  readonly snapshot: Snapshot;
}

export interface ContextRestoreTarget<Snapshot, PagedOwner> {
  restoreResourceSnapshot(snapshot: Snapshot): void;
  /** Moves cold (paged) tab resources from the lost manager to the new one. */
  adoptPagedResources(owner: PagedOwner): void;
  /**
   * Frees whatever a snapshot restore put on the new context. Called when a
   * later step refuses, so the degraded compositor never holds the
   * checkpoint's pixels under the live documents.
   */
  clearRestoredResources(): void;
}

type TabSession<Tab extends ContextRestoreTab> = NonNullable<Tab['session']>;

export interface ContextRestoreRequest<Snapshot, PagedOwner, Tab extends ContextRestoreTab> {
  readonly checkpoint: ContextRestoreCheckpointRecord<Snapshot, Tab> | null;
  readonly resourceOwner: (PagedOwner & { pagedResourceSignature(): string }) | null;
  readonly target: ContextRestoreTarget<Snapshot, PagedOwner>;
  readonly currentSignature: string;
  readonly currentTabs: readonly Tab[];
  readonly currentActiveTabId: string;
  readonly currentActiveHistory: HistoryState | null;
  readonly currentActiveDocument?: { readonly id: string } | null;
  readonly currentSavedSelections?: unknown;
  /** A tab change in flight owns the tab list; falling back underneath it is refused. */
  readonly tabTransitionActive: boolean;
  /** An unsettled opacity/effect draft or a held document-isolation lease owns the store. */
  readonly storeBusy?: boolean;
  readonly publishActiveSession: (session: TabSession<Tab>) => void;
  /**
   * The store's live active session. Taken before planning (it flushes a pending
   * raster commit) and put back if any later step refuses.
   */
  readonly captureActiveSession?: () => TabSession<Tab>;
  readonly publishTabs: (tabs: Tab[], activeTabId: string) => void;
}

export type ContextRestoreOutcome =
  | { readonly kind: 'exact' }
  | { readonly kind: 'checkpoint'; readonly undoCleared: boolean }
  | { readonly kind: 'none'; readonly reason: ContextRestoreRefusal | 'tab-transition' | 'store-busy' | 'restore-failed' };

/**
 * A checkpoint captured while an opacity or effect preview was open holds that
 * preview as a conflict draft; publishing it would block every later edit. The
 * checkpoint's document is what the person sees, so it resumes without the draft.
 * (CanvasView no longer captures a checkpoint while a draft is open.)
 */
function withoutDrafts<Session>(session: Session): Session {
  const drafts = session as { opacityDraft?: unknown; effectDraft?: unknown };
  if (!drafts.opacityDraft && !drafts.effectDraft) return session;
  return { ...session, opacityDraft: null, effectDraft: null };
}

export function restoreContextFromCheckpoint<Snapshot, PagedOwner, Tab extends ContextRestoreTab>(
  request: ContextRestoreRequest<Snapshot, PagedOwner, Tab>,
): ContextRestoreOutcome {
  // A tab change or a busy store (open draft, automation isolation) owns the
  // live session; nothing may be published underneath either.
  if (request.tabTransitionActive) return { kind: 'none', reason: 'tab-transition' };
  if (request.storeBusy) return { kind: 'none', reason: 'store-busy' };

  // Capture the live session before planning: capturing flushes a pending
  // raster commit, which can push a step and dispose the redo branch. The plan
  // must judge the history as it is after that flush.
  let liveActiveSession = null as TabSession<Tab> | null;
  try {
    liveActiveSession = request.captureActiveSession?.() ?? null;
  } catch {
    return { kind: 'none', reason: 'restore-failed' };
  }
  const liveHistory = liveActiveSession ? (liveActiveSession as { history: HistoryState }).history : request.currentActiveHistory;
  const liveDocument = liveActiveSession
    ? (liveActiveSession as { document: { readonly id: string } | null }).document
    : request.currentActiveDocument;

  const owner = request.resourceOwner;
  const plan = planContextRestore<Tab>({
    checkpoint: request.checkpoint,
    hasResourceOwner: owner !== null,
    currentSignature: request.currentSignature,
    currentPagedSignature: owner ? owner.pagedResourceSignature() : null,
    currentTabs: request.currentTabs,
    currentActiveTabId: request.currentActiveTabId,
    currentActiveHistory: liveHistory,
    ...(liveDocument !== undefined ? { currentActiveDocument: liveDocument } : {}),
    currentSavedSelections: request.currentSavedSelections,
  });
  if (plan.kind === 'none') return plan;

  const clearTarget = () => {
    try { request.target.clearRestoredResources(); } catch { /* Degraded either way; the context stays halted. */ }
  };
  try {
    request.target.restoreResourceSnapshot(request.checkpoint!.snapshot);
  } catch {
    // A partial restore may have installed some resources before refusing.
    clearTarget();
    return { kind: 'none', reason: 'restore-failed' };
  }
  if (plan.kind === 'exact') {
    try {
      request.target.adoptPagedResources(owner!);
    } catch {
      clearTarget();
      return { kind: 'none', reason: 'restore-failed' };
    }
    return plan;
  }

  const fresh = new Set(plan.freshHistoryTabIds);
  const tabs = plan.tabs.map((tab): Tab => {
    if (!tab.session) return tab;
    const session = withoutDrafts(contextRestoreTabSession(tab.session as TabSession<Tab>, fresh.has(tab.id)));
    return session === tab.session ? tab : { ...tab, session };
  });
  const active = tabs.find((tab) => tab.id === plan.activeTabId);

  // All or nothing. The store's session goes first because it is the write most
  // likely to refuse (a lease or draft check runs before it changes anything);
  // the tab list second; cold pages move last, so a refusal anywhere leaves the
  // old owner holding them. Every catch puts back whatever was attempted, both
  // stores, and the session put-back failing never skips the tab put-back.
  // Without a captured live session, the live tab's own session is the put-back.
  const rollbackSession = liveActiveSession
    ?? (request.currentTabs.find((tab) => tab.id === request.currentActiveTabId)?.session as TabSession<Tab> | null | undefined)
    ?? null;
  let sessionAttempted = false;
  let tabsAttempted = false;
  const rollback = (): ContextRestoreOutcome => {
    if (sessionAttempted && rollbackSession) {
      try { request.publishActiveSession(rollbackSession); } catch { /* The tab list is still put back. */ }
    }
    if (tabsAttempted) {
      try { request.publishTabs([...request.currentTabs], request.currentActiveTabId); } catch { /* Degraded either way. */ }
    }
    clearTarget();
    return { kind: 'none', reason: 'restore-failed' };
  };
  try {
    if (active?.session) {
      sessionAttempted = true;
      request.publishActiveSession(active.session as TabSession<Tab>);
    }
    tabsAttempted = true;
    request.publishTabs(tabs, plan.activeTabId);
    // transferPagedResourcesTo checks for overlap before it moves anything.
    request.target.adoptPagedResources(owner!);
  } catch {
    return rollback();
  }
  return { kind: 'checkpoint', undoCleared: fresh.size > 0 };
}
