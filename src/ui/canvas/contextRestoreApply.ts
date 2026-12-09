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
  readonly publishActiveSession: (session: TabSession<Tab>) => void;
  /** The store's live active session, taken before publication so a late refusal can put it back. */
  readonly captureActiveSession?: () => TabSession<Tab>;
  readonly publishTabs: (tabs: Tab[], activeTabId: string) => void;
}

export type ContextRestoreOutcome =
  | { readonly kind: 'exact' }
  | { readonly kind: 'checkpoint'; readonly undoCleared: boolean }
  | { readonly kind: 'none'; readonly reason: ContextRestoreRefusal | 'tab-transition' | 'restore-failed' };

export function restoreContextFromCheckpoint<Snapshot, PagedOwner, Tab extends ContextRestoreTab>(
  request: ContextRestoreRequest<Snapshot, PagedOwner, Tab>,
): ContextRestoreOutcome {
  const owner = request.resourceOwner;
  const plan = planContextRestore<Tab>({
    checkpoint: request.checkpoint,
    hasResourceOwner: owner !== null,
    currentSignature: request.currentSignature,
    currentPagedSignature: owner ? owner.pagedResourceSignature() : null,
    currentTabs: request.currentTabs,
    currentActiveTabId: request.currentActiveTabId,
    currentActiveHistory: request.currentActiveHistory,
    ...(request.currentActiveDocument !== undefined ? { currentActiveDocument: request.currentActiveDocument } : {}),
    currentSavedSelections: request.currentSavedSelections,
  });
  if (plan.kind === 'none') return plan;
  // A tab change in flight owns the tab list and the store; neither path may run under it.
  if (request.tabTransitionActive) return { kind: 'none', reason: 'tab-transition' };

  try {
    request.target.restoreResourceSnapshot(request.checkpoint!.snapshot);
  } catch {
    return { kind: 'none', reason: 'restore-failed' };
  }
  if (plan.kind === 'exact') {
    try {
      request.target.adoptPagedResources(owner!);
    } catch {
      return { kind: 'none', reason: 'restore-failed' };
    }
    return plan;
  }

  const fresh = new Set(plan.freshHistoryTabIds);
  const tabs = plan.tabs.map((tab): Tab => (
    tab.session && fresh.has(tab.id)
      ? { ...tab, session: contextRestoreTabSession(tab.session as TabSession<Tab>, true) }
      : tab
  ));
  const active = tabs.find((tab) => tab.id === plan.activeTabId);
  // All or nothing. The tab list goes first because it is the one write that
  // can be put back exactly; the store's session is published second, and cold
  // pages move last, so a refusal anywhere leaves the old owner holding them.
  const rollbackTabs = () => {
    try { request.publishTabs([...request.currentTabs], request.currentActiveTabId); } catch { /* Degraded either way. */ }
  };
  const liveActiveSession = request.captureActiveSession?.() ?? null;
  try {
    request.publishTabs(tabs, plan.activeTabId);
  } catch {
    rollbackTabs();
    return { kind: 'none', reason: 'restore-failed' };
  }
  try {
    if (active?.session) request.publishActiveSession(active.session as TabSession<Tab>);
  } catch {
    rollbackTabs();
    return { kind: 'none', reason: 'restore-failed' };
  }
  // transferPagedResourcesTo checks for overlap before it moves anything, so a
  // refusal here leaves every cold page with the old owner; put the sessions back.
  try {
    request.target.adoptPagedResources(owner!);
  } catch {
    try { if (liveActiveSession && active?.session) request.publishActiveSession(liveActiveSession); } catch { /* Degraded either way. */ }
    rollbackTabs();
    return { kind: 'none', reason: 'restore-failed' };
  }
  return { kind: 'checkpoint', undoCleared: fresh.size > 0 };
}
