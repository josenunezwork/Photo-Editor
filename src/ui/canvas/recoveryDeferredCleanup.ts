import {
  BROUGHT_TAB_PREFIX,
  cleanupRecoveryCheckpoint,
  clearRecoverySession,
  recoveryCheckpointWitnessFromOffer,
  type RecoveryCheckpointCleanupAttempt,
  type RecoveryCheckpointWitness,
  type StoredSession,
} from '@/lib/platform/lazySessionRecovery';

export interface DeferredRecoveryCleanupEntry {
  readonly tabId: string;
  /** Null for edits brought from another computer: a whole project file, which no tab writes again. */
  readonly witness: RecoveryCheckpointWitness | null;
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
    && a.witness?.checkpointId === b.witness?.checkpointId
    && a.witness?.tileDocumentId === b.witness?.tileDocumentId;
}

/** What to remove once a restored copy is safe in its new tab. Null keeps it: an old whole file is only removed by hand. */
export function cleanupEntryFor(session: StoredSession): DeferredRecoveryCleanupEntry | null {
  const witness = recoveryCheckpointWitnessFromOffer(session);
  if (witness) return { tabId: witness.tabId, witness };
  return session.tabId?.startsWith(BROUGHT_TAB_PREFIX) ? { tabId: session.tabId, witness: null } : null;
}

export async function cleanUpRestoredCopy(tabId: string, witness: RecoveryCheckpointWitness | null): Promise<RecoveryCheckpointCleanupAttempt> {
  if (witness || !tabId.startsWith(BROUGHT_TAB_PREFIX)) return cleanupRecoveryCheckpoint(tabId, witness);
  return { outcome: await clearRecoverySession(tabId) ? 'cleared' : 'failed', witness: null };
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
