/**
 * Tabs whose file the browser may have emptied. Until a write lands for such a tab its recovery copy may be
 * the only copy of the work, so it is written even while the tab counts as saved, and nothing deletes it:
 * not the clean-tab sweep, not a finished save's cleanup, not closing the tab.
 */
const heldTabs = new Set<string>();

export function holdRecoveryCopy(tabId: string): void {
  heldTabs.add(tabId);
}

export function releaseRecoveryCopy(tabId: string): void {
  heldTabs.delete(tabId);
}

export function recoveryCopyIsHeld(tabId: string): boolean {
  return heldTabs.has(tabId);
}
