import type { ReadbackPixels } from '@/engine/Compositor';
import type { DocumentCommitWitness } from '@/state/editorStore';

/**
 * Exact byte witness for a tightly packed, bounded drawable region. The caller
 * supplies a region readback port: this helper deliberately cannot fall back
 * to a whole-layer readback after a regional operation.
 */
export function boundedRegionReadbackMatches(expected: ReadbackPixels, actual: ReadbackPixels | null): boolean {
  if (!actual || actual.width !== expected.width || actual.height !== expected.height
    || actual.data.length !== expected.data.length) {
    return false;
  }
  for (let index = 0; index < expected.data.length; index += 1) {
    if (actual.data[index] !== expected.data[index]) return false;
  }
  return true;
}

export interface BoundedRegionPixelOpTransaction {
  backupId: string;
  finalId: string;
  layerId: string;
  expectedDocumentId: string;
  expectedRevision: number;
  /** Pre-operation bytes for precisely the region which upload may change. */
  original: ReadbackPixels;
  /** Exact post-operation bytes for precisely that same region. */
  expected: ReadbackPixels;
  /** Must create a recoverable resource or return false. */
  copyLayer: (sourceId: string, targetId: string) => boolean;
  /** Must use a replace regional upload and return false when it was not applied. */
  uploadReplaceRegion: () => boolean;
  /** Bounded readback of the upload rectangle, tightly packed. */
  readbackRegion: () => ReadbackPixels | null;
  /** Must restore the backup resource or return false. */
  restoreLayer: (sourceId: string, targetId: string) => boolean;
  disposeBackup: (backupId: string) => void;
  /** Synchronous history publication returning the authoritative witness. */
  commit: () => DocumentCommitWitness | null;
}

export class BoundedRegionPixelOpIntegrityError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause: unknown) {
    super(message);
    this.name = 'BoundedRegionPixelOpIntegrityError';
    this.cause = cause;
  }
}

/**
 * Checked atomic publication for a bounded destructive raster operation.
 *
 * The only mutation is the injected regional replace upload. Before it runs,
 * a checked resource backup is required. The region is read back after upload,
 * then a checked final snapshot is retained by the one history command. A
 * failed upload, readback, final snapshot, or pre-publication commit restores
 * the backup and proves the affected region has its original bytes again.
 *
 * Callers establish document/layer/resource identity fences immediately before
 * this synchronous function. It contains no async boundary by design.
 */
export function commitBoundedRegionPixelOpTransaction(
  transaction: BoundedRegionPixelOpTransaction,
): DocumentCommitWitness {
  let backupAttempted = false;
  let finalAttempted = false;
  let uploadAttempted = false;
  let publicationWitnessObserved = false;

  try {
    backupAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.backupId)) {
      throw new Error('Could not create a verified pre-operation backup.');
    }
    uploadAttempted = true;
    if (!transaction.uploadReplaceRegion()) {
      throw new Error('The bounded regional upload was not applied.');
    }
    if (!boundedRegionReadbackMatches(transaction.expected, transaction.readbackRegion())) {
      throw new Error('Bounded regional upload readback did not match the expected pixels.');
    }
    finalAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.finalId)) {
      throw new Error('Could not create a verified post-operation snapshot.');
    }
    const witness = transaction.commit();
    if (!witness) {
      throw new Error('Could not confirm the bounded regional operation history commit.');
    }
    publicationWitnessObserved = true;
    if (witness.documentId !== transaction.expectedDocumentId || witness.revision !== transaction.expectedRevision) {
      throw new Error('Bounded regional operation history commit did not match the fenced document revision.');
    }
    return witness;
  } catch (error) {
    if (publicationWitnessObserved) {
      throw new BoundedRegionPixelOpIntegrityError(
        'Bounded regional operation commit state is uncertain after history publication.',
        error,
      );
    }
    let rollbackConfirmed = !uploadAttempted;
    if (uploadAttempted) {
      try {
        rollbackConfirmed = transaction.restoreLayer(transaction.backupId, transaction.layerId)
          && boundedRegionReadbackMatches(transaction.original, transaction.readbackRegion());
      } catch {
        rollbackConfirmed = false;
      }
    }
    if (finalAttempted) {
      try { transaction.disposeBackup(transaction.finalId); } catch { /* best effort cleanup */ }
    }
    if (backupAttempted) {
      try { transaction.disposeBackup(transaction.backupId); } catch { /* best effort cleanup */ }
    }
    if (!rollbackConfirmed) {
      throw new BoundedRegionPixelOpIntegrityError(
        'Bounded regional operation could not confirm rollback after a partial pixel mutation.',
        error,
      );
    }
    throw error;
  }
}
