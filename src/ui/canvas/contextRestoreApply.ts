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
  /** A tab change in flight owns the tab list; falling back underneath it is refused. */
  readonly tabTransitionActive: boolean;
  readonly publishActiveSession: (session: TabSession<Tab>) => void;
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
  });
  if (plan.kind === 'none') return plan;
  if (plan.kind === 'checkpoint' && request.tabTransitionActive) return { kind: 'none', reason: 'tab-transition' };

  try {
    request.target.restoreResourceSnapshot(request.checkpoint!.snapshot);
    request.target.adoptPagedResources(owner!);
  } catch {
    return { kind: 'none', reason: 'restore-failed' };
  }
  if (plan.kind === 'exact') return plan;

  const fresh = new Set(plan.freshHistoryTabIds);
  const tabs = plan.tabs.map((tab): Tab => (
    tab.session && fresh.has(tab.id)
      ? { ...tab, session: contextRestoreTabSession(tab.session as TabSession<Tab>, true) }
      : tab
  ));
  const active = tabs.find((tab) => tab.id === plan.activeTabId);
  try {
    if (active?.session) request.publishActiveSession(active.session as TabSession<Tab>);
    request.publishTabs(tabs, plan.activeTabId);
  } catch {
    return { kind: 'none', reason: 'restore-failed' };
  }
  return { kind: 'checkpoint', undoCleared: fresh.size > 0 };
}
