import { flushRecoveryCheckpoint } from './recoveryCheckpointPort';
import { hasActiveUnloadGuard } from './unloadGuard';

/** The same string as in desktop/src/main.ts. */
const KEEP_EDITS_EVENT = 'gimpshop-desktop-keep-edits';

/**
 * The Mac app asks this before its one question about closing with unsaved edits. The answer is yes only when a recovery
 * copy now holds every edit: work the copies cannot hold (words still being typed, a draft note, an import) is a no.
 */
export function answerKeepEdits(editInHand: () => boolean): () => void {
  const answer = (event: Event) => {
    const { detail } = event as CustomEvent<{ kept?: Promise<boolean> }>;
    detail.kept = (async () => {
      const heldElsewhere = () => editInHand() || hasActiveUnloadGuard();
      if (heldElsewhere()) return false;
      const copies = await flushRecoveryCheckpoint();
      return copies.ok && copies.failed.length === 0 && !heldElsewhere();
    })();
  };
  window.addEventListener(KEEP_EDITS_EVENT, answer);
  return () => window.removeEventListener(KEEP_EDITS_EVENT, answer);
}
