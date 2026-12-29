/**
 * What a stored recovery copy says about itself, answered at once from the record. The storage it came from is
 * `sessionRecovery.ts`, which loads after the first screen; nothing here may import it for more than types.
 */
import type { RecoveryCheckpointWitness, StoredSession, StoredTiledSession } from './sessionRecovery';

const TILED_DOCUMENT_PREFIX = 'recovery-v2/';
export const TILED_PAYLOAD_KIND = 'tiled-v2';
/** Starts the tab id of unsaved edits that a safety copy brought from another computer. */
export const BROUGHT_TAB_PREFIX = 'moved-';

export function recoveryTileDocumentId(tabId: string): string {
  return TILED_DOCUMENT_PREFIX + encodeURIComponent(tabId);
}

export function isTiledRecoverySession(session: StoredSession): session is StoredTiledSession {
  return 'kind' in session && session.kind === TILED_PAYLOAD_KIND;
}

/** A checkpoint written after a save of the same tab holds edits newer than that save. */
export function recoveryCheckpointNewerThanSave(session: StoredSession): boolean {
  return isTiledRecoverySession(session)
    && typeof session.lastDocumentSaveAt === 'number'
    && Number.isFinite(session.lastDocumentSaveAt)
    && session.savedAt >= session.lastDocumentSaveAt;
}

/** Reads only the offered identity; this never adopts a checkpoint from storage. */
export function recoveryCheckpointWitnessFromOffer(session: StoredSession): RecoveryCheckpointWitness | null {
  if (!isTiledRecoverySession(session) || typeof session.checkpointId !== 'string'
    || session.checkpointId.length === 0) return null;
  try {
    if (session.tileDocumentId !== recoveryTileDocumentId(session.tabId)) return null;
  } catch {
    return null;
  }
  return { tabId: session.tabId, checkpointId: session.checkpointId, tileDocumentId: session.tileDocumentId };
}
