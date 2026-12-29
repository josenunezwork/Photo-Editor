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

import { planContextReopen, type ContextReopenDocument, type ContextReopenEntry, type ContextReopenPlan, type ContextReopenRefusal } from './contextReopenPlan';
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

type LiveSession = { readonly document: unknown; readonly dirty?: boolean };

/** What each tab shows now; for the one in front the store knows better than the tab list, which lags it. */
const liveSessions = (tabs: readonly ContextRestoreTab[], activeTabId: string, active: unknown, activeDocument: unknown) => (id: string): LiveSession | null => {
  const listed: LiveSession | null = tabs.find((tab) => tab.id === id)?.session ?? null;
  if (id !== activeTabId) return listed;
  return active as LiveSession | null ?? (activeDocument === undefined ? listed : { ...listed, document: activeDocument });
};

/**
 * The tab as it was at the checkpoint. When its photo has moved on since, the newer state may be what a file, a project or
 * nothing at all holds, so the older one that came back is unsaved, whatever it was then.
 */
function tabAtCheckpoint<Tab extends ContextRestoreTab>(tab: Tab, freshHistory: boolean, live: LiveSession | null): Tab {
  if (!tab.session) return tab;
  const session = withoutDrafts(contextRestoreTabSession(tab.session as TabSession<Tab>, freshHistory));
  const unsaved = tab.session.document !== null && live !== null && (live.document !== tab.session.document || live.dirty === true);
  if (unsaved) return { ...tab, dirty: true, session: { ...session, dirty: true } };
  return session === tab.session ? tab : { ...tab, session };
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
  const liveOf = liveSessions(request.currentTabs, request.currentActiveTabId, liveActiveSession, liveDocument);
  const tabs = plan.tabs.map((tab) => tabAtCheckpoint(tab, fresh.has(tab.id), liveOf(tab.id)));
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

/** The live state a re-open reads, taken fresh before and again after its await. */
export interface ContextReopenState<Snapshot, Tab extends ContextRestoreTab> {
  readonly checkpoint: ContextRestoreCheckpointRecord<Snapshot, Tab> | null;
  /** The live tab signature; it must not move across the await. */
  readonly signature: string;
  readonly currentTabs: readonly Tab[];
  readonly currentActiveTabId: string;
  readonly currentActiveDocument: ContextReopenDocument | null;
  readonly currentActiveHistory: HistoryState | null;
  readonly currentSavedSelections?: unknown;
  readonly tabTransitionActive: boolean;
  readonly storeBusy: boolean;
}

export interface ContextReopenRequest<Snapshot, PagedOwner, Tab extends ContextRestoreTab, Prepared> {
  readonly readState: () => ContextReopenState<Snapshot, Tab>;
  /**
   * The context the re-open started on is still the live one, not lost again,
   * and still halted under this restore (nothing else resumed or degraded it).
   */
  readonly stillAllowed: () => boolean;
  readonly resourceOwner: (PagedOwner & { pagedResourceSignature(): string }) | null;
  readonly target: ContextRestoreTarget<Snapshot, PagedOwner>;
  readonly reopenSourceRevision: (documentId: string) => number | null;
  /** Decodes a document's recorded source. Awaits only; no GPU writes. */
  readonly prepare: (documentId: string) => Promise<Prepared>;
  /** Uploads a prepared source under the live document's layer ids. Throws on any mismatch. */
  readonly install: (prepared: Prepared, document: ContextReopenDocument) => void;
  readonly release: (prepared: Prepared) => void;
  readonly publishActiveSession: (session: TabSession<Tab>) => void;
  readonly captureActiveSession?: () => TabSession<Tab>;
  readonly publishTabs: (tabs: Tab[], activeTabId: string) => void;
}

export type ContextReopenOutcome =
  | {
    readonly kind: 'reopened';
    readonly reopenedTabIds: readonly string[];
    readonly undoCleared: boolean;
    /** Covered tabs that had moved past the checkpoint were put back at it; the person is told. */
    readonly resumedAtCheckpoint: boolean;
  }
  | { readonly kind: 'none'; readonly reason: ContextReopenRefusal | 'tab-transition' | 'store-busy' | 'superseded' | 'reopen-failed' };

/**
 * The live state with the store's active session captured first. Capturing
 * flushes a pending raster commit, which can push a step (disposing a redo
 * branch, or making a just-opened tab edited); the plan must judge the store
 * as it is after that flush, never the lagging tab list.
 */
function readLiveState<Snapshot, PagedOwner, Tab extends ContextRestoreTab, Prepared>(
  request: ContextReopenRequest<Snapshot, PagedOwner, Tab, Prepared>,
): { state: ContextReopenState<Snapshot, Tab>; liveSession: TabSession<Tab> | null } | null {
  const before = request.readState();
  if (before.tabTransitionActive || before.storeBusy || !request.captureActiveSession) return { state: before, liveSession: null };
  let liveSession = null as TabSession<Tab> | null;
  try {
    liveSession = request.captureActiveSession();
  } catch {
    return null;
  }
  const state = request.readState();
  const live = liveSession as { document: ContextReopenDocument | null; history: HistoryState };
  return { state: { ...state, currentActiveDocument: live.document, currentActiveHistory: live.history }, liveSession };
}

function planReopenFrom<Snapshot, PagedOwner, Tab extends ContextRestoreTab, Prepared>(
  request: ContextReopenRequest<Snapshot, PagedOwner, Tab, Prepared>,
  state: ContextReopenState<Snapshot, Tab>,
): ContextReopenPlan<Tab> | ContextReopenOutcome {
  if (state.tabTransitionActive) return { kind: 'none', reason: 'tab-transition' };
  if (state.storeBusy) return { kind: 'none', reason: 'store-busy' };
  const owner = request.resourceOwner;
  return planContextReopen<Tab>({
    checkpoint: state.checkpoint,
    hasResourceOwner: owner !== null,
    currentPagedSignature: owner ? owner.pagedResourceSignature() : null,
    currentTabs: state.currentTabs,
    currentActiveTabId: state.currentActiveTabId,
    currentActiveDocument: state.currentActiveDocument,
    currentActiveHistory: state.currentActiveHistory,
    currentSavedSelections: state.currentSavedSelections,
    reopenSourceRevision: request.reopenSourceRevision,
  });
}

/** True when the live state would let {@link reopenContextFromSources} start. */
export function contextReopenAvailable<Snapshot, PagedOwner, Tab extends ContextRestoreTab, Prepared>(
  request: ContextReopenRequest<Snapshot, PagedOwner, Tab, Prepared>,
): boolean {
  const live = readLiveState(request);
  return live !== null && planReopenFrom(request, live.state).kind === 'reopen';
}

function sameReopenSet(first: readonly ContextReopenEntry[], second: readonly ContextReopenEntry[]): boolean {
  return first.length === second.length
    && first.every((entry, index) => entry.tabId === second[index]?.tabId && entry.document === second[index]?.document);
}

/**
 * Rebuilds the tabs no checkpoint covers from what they were opened from, and
 * resumes covered tabs from the checkpoint, all or nothing.
 *
 * The only await is the decode, and it writes nothing to the context. After it
 * the request must still be allowed and a fresh plan must name the same tabs,
 * the same live documents and the same tab signature; otherwise nothing is
 * written. The writes then run synchronously: snapshot, re-open uploads, the
 * store session and tab list (only when a covered tab moved past the
 * checkpoint), cold pages last. Any refusal puts back both stores and clears
 * the new context, which the caller reports as the degraded state.
 */
export async function reopenContextFromSources<Snapshot, PagedOwner, Tab extends ContextRestoreTab, Prepared>(
  request: ContextReopenRequest<Snapshot, PagedOwner, Tab, Prepared>,
): Promise<ContextReopenOutcome> {
  const start = readLiveState(request);
  if (!start) return { kind: 'none', reason: 'reopen-failed' };
  const startState = start.state;
  const startPlan = planReopenFrom(request, startState);
  if (startPlan.kind !== 'reopen') return startPlan as ContextReopenOutcome;

  const prepared: Prepared[] = [];
  const releaseAll = () => {
    for (const entry of prepared) {
      try { request.release(entry); } catch { /* Released as far as possible. */ }
    }
  };
  try {
    const settled = await Promise.allSettled(startPlan.reopen.map((entry) => request.prepare(entry.document.id)));
    for (const result of settled) if (result.status === 'fulfilled') prepared.push(result.value);
    if (settled.some((result) => result.status === 'rejected')) return { kind: 'none', reason: 'reopen-failed' };

    // Everything below is synchronous: nothing can move between these checks and the writes.
    if (!request.stillAllowed()) return { kind: 'none', reason: 'superseded' };
    const live = readLiveState(request);
    if (!live) return { kind: 'none', reason: 'reopen-failed' };
    // Capturing may have run store code; the context must still be ours afterwards.
    if (!request.stillAllowed()) return { kind: 'none', reason: 'superseded' };
    const { state, liveSession } = live;
    if (state.signature !== startState.signature) return { kind: 'none', reason: 'superseded' };
    const plan = planReopenFrom(request, state);
    if (plan.kind !== 'reopen') return plan as ContextReopenOutcome;
    if (!sameReopenSet(startPlan.reopen, plan.reopen) || plan.restoreSnapshot !== startPlan.restoreSnapshot) {
      return { kind: 'none', reason: 'superseded' };
    }
    return applyReopenPlan(request, state, plan, prepared, liveSession);
  } finally {
    releaseAll();
  }
}

function applyReopenPlan<Snapshot, PagedOwner, Tab extends ContextRestoreTab, Prepared>(
  request: ContextReopenRequest<Snapshot, PagedOwner, Tab, Prepared>,
  state: ContextReopenState<Snapshot, Tab>,
  plan: Extract<ContextReopenPlan<Tab>, { kind: 'reopen' }>,
  prepared: readonly Prepared[],
  liveSession: TabSession<Tab> | null,
): ContextReopenOutcome {
  const clearTarget = () => {
    try { request.target.clearRestoredResources(); } catch { /* Degraded either way; the context stays halted. */ }
  };
  const fresh = new Set(plan.freshHistoryTabIds);
  // The ids the checkpoint restores, from the plan itself: identity against the
  // tab list would miss an active tab whose edits live only in the store.
  const coveredIds = new Set(plan.coveredTabIds);
  const liveOf = liveSessions(state.currentTabs, state.currentActiveTabId, liveSession, state.currentActiveDocument);
  const tabs = plan.tabs.map((tab) => coveredIds.has(tab.id) ? tabAtCheckpoint(tab, fresh.has(tab.id), liveOf(tab.id)) : tab);
  const activeCovered = coveredIds.has(plan.activeTabId);
  const active = activeCovered ? tabs.find((tab) => tab.id === plan.activeTabId) : undefined;

  let rollbackSession = null as TabSession<Tab> | null;
  let sessionAttempted = false;
  let tabsAttempted = false;
  const rollback = (): ContextReopenOutcome => {
    if (sessionAttempted && rollbackSession) {
      try { request.publishActiveSession(rollbackSession); } catch { /* The tab list is still put back. */ }
    }
    if (tabsAttempted) {
      try { request.publishTabs([...state.currentTabs], state.currentActiveTabId); } catch { /* Degraded either way. */ }
    }
    clearTarget();
    return { kind: 'none', reason: 'reopen-failed' };
  };
  try {
    if (plan.restoreSnapshot) request.target.restoreResourceSnapshot(state.checkpoint!.snapshot);
    plan.reopen.forEach((entry, index) => request.install(prepared[index]!, entry.document));
    if (plan.publish) {
      if (active?.session) {
        rollbackSession = liveSession
          ?? (state.currentTabs.find((tab) => tab.id === state.currentActiveTabId)?.session as TabSession<Tab> | null | undefined)
          ?? null;
        sessionAttempted = true;
        request.publishActiveSession(active.session as TabSession<Tab>);
      }
      tabsAttempted = true;
      request.publishTabs(tabs, plan.activeTabId);
    }
    if (request.resourceOwner) request.target.adoptPagedResources(request.resourceOwner);
  } catch {
    return rollback();
  }
  return { kind: 'reopened', reopenedTabIds: plan.reopen.map((entry) => entry.tabId), undoCleared: fresh.size > 0, resumedAtCheckpoint: plan.publish };
}
