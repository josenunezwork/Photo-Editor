/**
 * Tabs whose file the browser may have emptied. Until a write lands for such a tab its recovery copy may be
 * the only copy of the work, so it is written even while the tab counts as saved, and nothing deletes it:
 * not the clean-tab sweep, not a finished save's cleanup, not closing the tab.
 *
 * Every hold names its reason and ends alone: `file-lost` when the tab's file was emptied or overwritten, and
 * one symbol per open Save dialog, whose choice may turn out to be the tab's file. Closing a dialog must never
 * end the hold of a file that was lost while it was open.
 */
export type RecoveryHoldReason = 'file-lost' | symbol;

const heldTabs = new Map<string, Set<RecoveryHoldReason>>();

export function holdRecoveryCopy(tabId: string, reason: RecoveryHoldReason): void {
  heldTabs.set(tabId, (heldTabs.get(tabId) ?? new Set()).add(reason));
}

export function releaseRecoveryCopy(tabId: string, reason: RecoveryHoldReason): void {
  const reasons = heldTabs.get(tabId);
  if (reasons?.delete(reason) && reasons.size === 0) heldTabs.delete(tabId);
}

/** Held for any reason, or for the one named. */
export function recoveryCopyIsHeld(tabId: string, reason?: RecoveryHoldReason): boolean {
  const reasons = heldTabs.get(tabId);
  return reasons !== undefined && (reason === undefined || reasons.has(reason));
}
