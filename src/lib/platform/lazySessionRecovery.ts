/**
 * Crash recovery for code that loads with the page: the same calls as `sessionRecovery.ts`, whose storage code loads at the
 * first of them (the Hub's look for waiting copies, right after the first screen). Once it is there a call goes straight
 * through, so a capture still happens in the call that asked for it. Calls made earlier keep their order. A failed load
 * answers as failed storage does, and the next call tries again.
 */
import type { RecoveryCheckpointWitness } from './sessionRecovery';

export type * from './sessionRecovery';
export { hasRecoverySavepoint, noteRecoverySavepoint, recoverySavepointCovers } from './recoverySavepoints';
export { BROUGHT_TAB_PREFIX, isTiledRecoverySession, recoveryCheckpointNewerThanSave, recoveryCheckpointWitnessFromOffer } from './recoverySessionOffer';

type SessionRecovery = typeof import('./sessionRecovery');

let loaded: SessionRecovery | null = null;
let loading: Promise<SessionRecovery> | null = null;

function loadSessionRecovery(): Promise<SessionRecovery> {
  loading ??= import('./sessionRecovery').then(
    (module) => (loaded = module),
    (error: unknown) => { loading = null; throw error; },
  );
  return loading;
}

function withRecovery<T>(call: (recovery: SessionRecovery) => Promise<T>, whenNotLoaded?: () => T): Promise<T> {
  return loaded ? call(loaded) : loadSessionRecovery().then(call, whenNotLoaded && (() => whenNotLoaded()));
}

export const readRecoveryInventory: SessionRecovery['readRecoveryInventory'] = (options) =>
  withRecovery((recovery) => recovery.readRecoveryInventory(options), () => ({ status: 'unconfirmed' }));

/** A failed load rejects; the checkpoint writer reports the tab as not protected and tries again. */
export const saveTiledRecoverySession: SessionRecovery['saveTiledRecoverySession'] = (options) =>
  withRecovery((recovery) => recovery.saveTiledRecoverySession(options));

export const keepRecoveryPicture: SessionRecovery['keepRecoveryPicture'] = (tabId, document, picture) =>
  withRecovery((recovery) => recovery.keepRecoveryPicture(tabId, document, picture), () => undefined);

export const confirmUnchangedRecoveryCheckpoint: SessionRecovery['confirmUnchangedRecoveryCheckpoint'] = (identity) =>
  withRecovery((recovery) => recovery.confirmUnchangedRecoveryCheckpoint(identity), () => null);

export const loadTiledRecoverySnapshot: SessionRecovery['loadTiledRecoverySnapshot'] = (offered) =>
  withRecovery((recovery) => recovery.loadTiledRecoverySnapshot(offered));

export const loadTiledRecoveryPixels: SessionRecovery['loadTiledRecoveryPixels'] = (snapshot, reference) =>
  withRecovery((recovery) => recovery.loadTiledRecoveryPixels(snapshot, reference));

export const loadTiledRecoveryDepth: SessionRecovery['loadTiledRecoveryDepth'] = (snapshot, reference) =>
  withRecovery((recovery) => recovery.loadTiledRecoveryDepth(snapshot, reference));

export const loadTiledRecoveryMaskFloat32: SessionRecovery['loadTiledRecoveryMaskFloat32'] = (snapshot, reference) =>
  withRecovery((recovery) => recovery.loadTiledRecoveryMaskFloat32(snapshot, reference));

export const loadRecoveryLayerMasks: SessionRecovery['loadRecoveryLayerMasks'] = (tabId, documentId, layers) =>
  withRecovery((recovery) => recovery.loadRecoveryLayerMasks(tabId, documentId, layers));

export const loadUnreadRecoveryMasks: SessionRecovery['loadUnreadRecoveryMasks'] = (session) =>
  withRecovery((recovery) => recovery.loadUnreadRecoveryMasks(session));

/** Always with `admit`: a deletion the person reviewed. A failed load rejects, which its caller lists as failed. */
export const clearReviewedRecoverySession = (witness: RecoveryCheckpointWitness, admit: () => boolean) =>
  withRecovery((recovery) => recovery.clearRecoverySessionIfCurrent(witness, admit));

export const cleanupRecoveryCheckpoint: SessionRecovery['cleanupRecoveryCheckpoint'] = (tabId, previousWitness = null, admit) =>
  withRecovery((recovery) => recovery.cleanupRecoveryCheckpoint(tabId, previousWitness, admit),
    () => ({ outcome: 'failed', witness: previousWitness }));

export const clearRecoverySession: SessionRecovery['clearRecoverySession'] = (tabId) =>
  withRecovery((recovery) => recovery.clearRecoverySession(tabId), () => false);

/** Nothing can change before the storage code is there, so listening starts with it. */
export function onRecoveryInventoryChange(listener: () => void): () => void {
  if (loaded) return loaded.onRecoveryInventoryChange(listener);
  let stop: (() => void) | null = null;
  let stopped = false;
  void loadSessionRecovery().then((recovery) => { if (!stopped) stop = recovery.onRecoveryInventoryChange(listener); }, () => undefined);
  return () => { stopped = true; stop?.(); };
}

/** Answered while the page is leaving. With no storage code yet, this page captured nothing. */
export const recoveryCheckpointIdsForDeparture: SessionRecovery['recoveryCheckpointIdsForDeparture'] = (...capture) =>
  loaded?.recoveryCheckpointIdsForDeparture(...capture) ?? [];

/** With no storage code yet, nothing was written by this page. */
export const recoveryCopyIsStored: SessionRecovery['recoveryCopyIsStored'] = (...state) => loaded?.recoveryCopyIsStored(...state) ?? false;
export const recoveryCopyIsWhole: SessionRecovery['recoveryCopyIsWhole'] = (tabId) => loaded?.recoveryCopyIsWhole(tabId) ?? false;

/** For a stored copy already read, which only the loaded storage code can have done. */
function readerOfStoredCopies(): SessionRecovery {
  if (!loaded) throw new Error('No recovery copy has been read yet.');
  return loaded;
}

export const migrateRecoveryDocumentMetadata: SessionRecovery['migrateRecoveryDocumentMetadata'] = (document) =>
  readerOfStoredCopies().migrateRecoveryDocumentMetadata(document);

export const recoverySummary: SessionRecovery['recoverySummary'] = (meta) => readerOfStoredCopies().recoverySummary(meta);

export const recoveryAgeLabel: SessionRecovery['recoveryAgeLabel'] = (savedAt, now) => readerOfStoredCopies().recoveryAgeLabel(savedAt, now);
