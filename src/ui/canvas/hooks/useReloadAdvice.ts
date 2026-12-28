import { useEffect, type Dispatch, type SetStateAction } from 'react';

import { readRecoveryInventory, type RecoveryInventoryReadResult } from '@/lib/platform/lazySessionRecovery';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { promisesRecoveryCopy, withReloadAdvice, type EngineErrorState } from '@/ui/canvas/engineErrorCopy';

function unsavedTabIds(): string[] {
  const { activeTabId, tabs } = useDocumentTabsStore.getState(), live = useEditorStore.getState();
  return tabs.filter(({ id, session }) => (id === activeTabId ? live.document && live.dirty : session?.document && session.dirty)).map(({ id }) => id);
}

/** The panel's words once it is known what a reload finds, or `shown` itself while they are right or nobody can tell. */
export async function reloadAdvised(
  shown: EngineErrorState,
  unsaved: () => readonly string[],
  whenWritten: () => Promise<unknown>,
  readCopies: () => Promise<RecoveryInventoryReadResult>,
): Promise<EngineErrorState> {
  // A copy whose pixels were read before the display went still lands.
  await whenWritten();
  const copies = await readCopies();
  if (copies.status === 'unconfirmed') return shown;
  const stored = new Set(copies.status === 'read' ? copies.sessions.map(({ tabId }) => tabId) : []);
  const ids = unsaved();
  return withReloadAdvice(shown, ids.length, ids.filter((id) => stored.has(id)).length);
}

/** Corrects a panel that sends a person to Reload for a recovery copy when there is none. */
export function useReloadAdvice(shown: EngineErrorState | null, show: Dispatch<SetStateAction<EngineErrorState | null>>, whenWritten: () => Promise<unknown>): void {
  useEffect(() => {
    if (!shown || !promisesRecoveryCopy(shown)) return;
    void reloadAdvised(shown, unsavedTabIds, whenWritten, readRecoveryInventory).then((next) => { show((now) => (now === shown ? next : now)); }, () => undefined);
  }, [show, shown, whenWritten]);
}
