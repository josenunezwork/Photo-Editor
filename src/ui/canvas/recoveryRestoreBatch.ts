import { canAddDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { StoredSession } from '@/lib/platform/sessionRecovery';

/** `kept`: not tried because every tab is in use; the copy is untouched. */
export type RecoveryRestoreStatus = 'waiting' | 'restoring' | 'restored' | 'skipped' | 'kept' | 'unconfirmed' | 'unattempted';

/** Why this copy must not be opened now, or null to restore it. Like the tab opener, a lone empty tab counts as free. */
export function recoveryRestoreRefusal(
  session: StoredSession, tabs: readonly DocumentTabSession[], activeTabId: string, documentOpen: boolean,
): 'skipped' | 'kept' | null {
  if (tabs.some((tab) => tab.id === (session.tabId ?? 'current'))) return 'skipped';
  const reusesEmptyTab = !documentOpen && tabs.some((tab) => tab.id === activeTabId && tab.kind === 'empty');
  return reusesEmptyTab || canAddDocumentTab(tabs) ? null : 'kept';
}

export interface RecoveryRestoreBatchControls {
  shouldContinue: () => boolean;
  canPresent: () => boolean;
  onProgress: (statuses: readonly RecoveryRestoreStatus[]) => void;
}

export interface RecoveryRestoreBatchReview {
  identity: object;
  rows: { key: string; summary: string; age: string; picture?: string; status: RecoveryRestoreStatus }[];
  stopRequested: boolean;
  settled: boolean;
  summary: string;
}

/**
 * Serial scheduling only: the Canvas adapter owns each native restore and cleanup.
 * Retirement is checked between transactions, never inside an admitted restore.
 * A thrown transaction is unconfirmed and prevents further dispatch; it proves
 * neither rollback nor success. See useRecoveryReview for visit and Stop ownership.
 */
export async function restoreRecoveryBatch(
  sessions: readonly StoredSession[],
  restore: (session: StoredSession) => Promise<'restored' | 'skipped' | 'kept' | 'unconfirmed'>,
  controls: RecoveryRestoreBatchControls,
): Promise<{ retained: StoredSession[]; unattempted: StoredSession[]; statuses: RecoveryRestoreStatus[] }> {
  const statuses: RecoveryRestoreStatus[] = sessions.map(() => 'waiting');
  const retained: StoredSession[] = [];
  const unattempted: StoredSession[] = [];
  const publish = () => controls.onProgress([...statuses]);
  let index = 0;
  for (; index < sessions.length; index += 1) {
    if (!controls.shouldContinue()) break;
    const session = sessions[index]!;
    statuses[index] = 'restoring';
    publish();
    let threw = false;
    try {
      statuses[index] = await restore(session);
    } catch {
      statuses[index] = 'unconfirmed';
      threw = true;
    }
    if (statuses[index] === 'unconfirmed') retained.push(session);
    if (statuses[index] === 'kept') unattempted.push(session);
    publish();
    if (threw) {
      index += 1;
      break;
    }
  }
  for (; index < sessions.length; index += 1) {
    statuses[index] = 'unattempted';
    unattempted.push(sessions[index]!);
  }
  publish();
  return { retained, unattempted, statuses };
}
