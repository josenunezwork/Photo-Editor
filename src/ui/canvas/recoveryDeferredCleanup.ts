import type { RecoveryCheckpointWitness } from '@/lib/platform/sessionRecovery';

export interface DeferredRecoveryCleanupEntry {
  readonly tabId: string;
  readonly witness: RecoveryCheckpointWitness;
}

export interface DeferredRecoveryTabState {
  readonly id: string;
  readonly kind: string;
  readonly dirty: boolean;
}

export type DeferredRecoveryCleanupRunner = (entry: DeferredRecoveryCleanupEntry) => void;

export interface RecoveryDeferredCleanupCoordinator {
  enqueue(restoredTabId: string, entry: DeferredRecoveryCleanupEntry): void;
  drain(restoredTabId: string, run: DeferredRecoveryCleanupRunner): number;
  drainTabs(restoredTabIds: Iterable<string>, run: DeferredRecoveryCleanupRunner): number;
  reconcileTabs(
    liveTabs: readonly DeferredRecoveryTabState[],
    hasConfirmedSave: (tabId: string) => boolean,
    run: DeferredRecoveryCleanupRunner,
  ): number;
  pendingCount(restoredTabId?: string): number;
  peek(restoredTabId: string): readonly DeferredRecoveryCleanupEntry[];
}

function sameEntry(a: DeferredRecoveryCleanupEntry, b: DeferredRecoveryCleanupEntry): boolean {
  return a.tabId === b.tabId
    && a.witness.checkpointId === b.witness.checkpointId
    && a.witness.tileDocumentId === b.witness.tileDocumentId;
}

/**
 * Holds restored recovery-checkpoint cleanup witnesses per restored tab until
 * the new tab stores its own checkpoint, is explicitly saved, or is cleanly
 * closed. Entries are queued without overwriting so multiple restores or
 * retries never drop an earlier pending witness.
 */
export function createRecoveryDeferredCleanup(): RecoveryDeferredCleanupCoordinator {
  const pendingByRestoredTab = new Map<string, DeferredRecoveryCleanupEntry[]>();

  const enqueue = (restoredTabId: string, entry: DeferredRecoveryCleanupEntry): void => {
    const queue = pendingByRestoredTab.get(restoredTabId);
    if (queue) {
      if (!queue.some((existing) => sameEntry(existing, entry))) {
        queue.push(entry);
      }
      return;
    }
    pendingByRestoredTab.set(restoredTabId, [entry]);
  };

  const drain = (restoredTabId: string, run: DeferredRecoveryCleanupRunner): number => {
    const entries = pendingByRestoredTab.get(restoredTabId);
    if (!entries || entries.length === 0) return 0;
    pendingByRestoredTab.delete(restoredTabId);
    for (const entry of entries) {
      run(entry);
    }
    return entries.length;
  };

  const drainTabs = (restoredTabIds: Iterable<string>, run: DeferredRecoveryCleanupRunner): number => {
    let drained = 0;
    for (const tabId of restoredTabIds) {
      drained += drain(tabId, run);
    }
    return drained;
  };

  const reconcileTabs = (
    liveTabs: readonly DeferredRecoveryTabState[],
    hasConfirmedSave: (tabId: string) => boolean,
    run: DeferredRecoveryCleanupRunner,
  ): number => {
    if (pendingByRestoredTab.size === 0) return 0;
    const byId = new Map(liveTabs.map((tab) => [tab.id, tab]));
    const readyToDrain: string[] = [];
    for (const restoredTabId of pendingByRestoredTab.keys()) {
      const tab = byId.get(restoredTabId);
      if (!tab || tab.kind === 'empty' || !tab.dirty || hasConfirmedSave(restoredTabId)) {
        readyToDrain.push(restoredTabId);
      }
    }
    return drainTabs(readyToDrain, run);
  };

  const pendingCount = (restoredTabId?: string): number => {
    if (restoredTabId !== undefined) {
      return pendingByRestoredTab.get(restoredTabId)?.length ?? 0;
    }
    let total = 0;
    for (const queue of pendingByRestoredTab.values()) {
      total += queue.length;
    }
    return total;
  };

  const peek = (restoredTabId: string): readonly DeferredRecoveryCleanupEntry[] =>
    [...(pendingByRestoredTab.get(restoredTabId) ?? [])];

  return { enqueue, drain, drainTabs, reconcileTabs, pendingCount, peek };
}
