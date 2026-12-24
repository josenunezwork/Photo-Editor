import { useEffect, useState } from 'react';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import { onRecoveryInventoryChange, readRecoveryInventory } from '@/lib/platform/lazySessionRecovery';

/** Re-reads after mount for a reload, whose previous page can still hold a checkpoint's owner lock. */
export const RECOVERY_REREAD_DELAYS_MS = [1000, 4000] as const;

/**
 * Whether Review Recovery Checkpoints has something to offer (the hub button, File menu and
 * Command Search): a stored checkpoint for a tab that is not open, or an inventory that could not be confirmed (a failed read is shown,
 * never hidden). No IndexedDB means no checkpoints. Rereads when the open tabs change, when this
 * window saves or deletes a checkpoint, when the window regains focus or visibility (another
 * window may have closed), and at `RECOVERY_REREAD_DELAYS_MS`; the latest read decides.
 */
export function useRecoveryCheckpointsWaiting(enabled: boolean, tabs: readonly DocumentTabSummary[]): boolean {
  const [waiting, setWaiting] = useState(false);
  const tabKey = tabs.map((tab) => tab.id).join('\n');

  useEffect(() => {
    if (!enabled) return;
    // Only the latest read may set the state; the cleanup's -1 retires a read still in flight.
    let latest = 0;
    const open = new Set(tabKey.split('\n'));
    const read = (): void => {
      const request = ++latest;
      readRecoveryInventory().then(
        (result) => result.status === 'unconfirmed'
          || (result.status === 'read' && result.sessions.some((session) => !open.has(session.tabId ?? 'current'))),
        () => true,
      ).then((value) => { if (request === latest) setWaiting(value); });
    };
    read();
    const timers = RECOVERY_REREAD_DELAYS_MS.map((delay) => setTimeout(read, delay));
    const stopListening = onRecoveryInventoryChange(read);
    addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      latest = -1;
      timers.forEach(clearTimeout);
      stopListening();
      removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [enabled, tabKey]);

  return enabled && waiting;
}
