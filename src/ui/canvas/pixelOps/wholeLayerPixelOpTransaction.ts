import type { ReadbackPixels } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { DocumentCommitWitness } from '@/state/editorStore';
import type { Command } from '@/state/history';

/** Every channel and dimension must round-trip before a raster mutation is published. */
export function wholeLayerPixelOpReadbackMatches(expected: ReadbackPixels, actual: ReadbackPixels | null): boolean {
  if (!actual || actual.width !== expected.width || actual.height !== expected.height
    || actual.data.length !== expected.data.length) {
    return false;
  }
  const byteLength = expected.data.byteLength;
  if ((expected.data.byteOffset & 3) === 0 && (actual.data.byteOffset & 3) === 0 && byteLength >= 4) {
    const wordCount = byteLength >>> 2;
    const expectedWords = new Uint32Array(expected.data.buffer, expected.data.byteOffset, wordCount);
    const actualWords = new Uint32Array(actual.data.buffer, actual.data.byteOffset, wordCount);
    for (let index = 0; index < wordCount; index += 1) {
      if (actualWords[index] !== expectedWords[index]) return false;
    }
    for (let index = wordCount << 2; index < byteLength; index += 1) {
      if (actual.data[index] !== expected.data[index]) return false;
    }
    return true;
  }
  for (let index = 0; index < byteLength; index += 1) {
    if (actual.data[index] !== expected.data[index]) return false;
  }
  return true;
}

/**
 * A numeric witness is insufficient after synchronous store subscribers run.
 * Bind the exact current document to the exact command that published it so a
 * same-id/revision replacement can never inherit whole-layer authority.
 */
export function wholeLayerPixelOpPublicationIsExact(input: Readonly<{
  witness: DocumentCommitWitness;
  published: Document | null;
  publishedCommand: Command | null;
  topUndoCommand: Command | undefined;
}>): input is Readonly<{
  witness: DocumentCommitWitness;
  published: Document;
  publishedCommand: Command;
  topUndoCommand: Command;
}> {
  return input.published !== null
    && input.published.id === input.witness.documentId
    && input.published.revision === input.witness.revision
    && input.publishedCommand !== null
    && input.publishedCommand === input.topUndoCommand;
}

export interface WholeLayerPixelOpTransaction {
  backupId: string;
  finalId: string;
  layerId: string;
  /** The history publication must witness this exact deferred document revision. */
  expectedDocumentId: string;
  expectedRevision: number;
  /**
   * Exact readback made after the deferred document/resource fence, or `null`
   * when its bytes were handed to a worker. Read only when `verifyRollback` is
   * omitted; without either, a rollback cannot be confirmed.
   */
  original: ReadbackPixels | null;
  expected: ReadbackPixels;
  copyLayer: (sourceId: string, targetId: string) => boolean;
  upload: () => void;
  readback: () => ReadbackPixels | null;
  /**
   * Optional exhaustive GPU-side upload + `linear_to_srgb` round-trip check.
   * Avoids a full-document synchronous CPU `readPixels` + byte scan on large
   * layers while preserving the exact single-turn synchronous publication fence.
   */
  uploadAndVerify?: () => boolean;
  /**
   * Optional exhaustive GPU-side bit-exact rollback verification against `backupId`.
   * Falls back to `wholeLayerPixelOpReadbackMatches(original, readback())` when omitted.
   */
  verifyRollback?: () => boolean;
  restoreLayer: (sourceId: string, targetId: string) => boolean;
  disposeBackup: (backupId: string) => void;
  /** Synchronous history publication, returning its authoritative revision witness. */
  commit: () => DocumentCommitWitness | null;
}

export class WholeLayerPixelOpIntegrityError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause: unknown) {
    super(message);
    this.name = 'WholeLayerPixelOpIntegrityError';
    this.cause = cause;
  }
}

/**
 * Applies a whole-layer CPU result as a small synchronous transaction.  The
 * caller must establish its document/resource fence directly before calling
 * this function; this function deliberately contains no await or event yield
 * between that fence, upload, final snapshot, and history publication.
 */
export function commitWholeLayerPixelOpTransaction(
  transaction: WholeLayerPixelOpTransaction,
): DocumentCommitWitness {
  let backupAttempted = false;
  let finalAttempted = false;
  let uploadAttempted = false;
  // A non-null witness is the publication boundary. Even an invalid witness
  // can mean history now owns both snapshots, so rollback/cleanup would risk
  // corrupting a published command.
  let publicationWitnessObserved = false;

  try {
    backupAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.backupId)) {
      throw new Error('Could not create a verified pre-operation backup.');
    }
    uploadAttempted = true;
    if (transaction.uploadAndVerify) {
      if (!transaction.uploadAndVerify()) {
        throw new Error('Whole-layer operation readback did not match the expected pixels.');
      }
    } else {
      transaction.upload();
      if (!wholeLayerPixelOpReadbackMatches(transaction.expected, transaction.readback())) {
        throw new Error('Whole-layer operation readback did not match the expected pixels.');
      }
    }
    finalAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.finalId)) {
      throw new Error('Could not create a verified post-operation snapshot.');
    }
    const witness = transaction.commit();
    if (!witness) {
      throw new Error('Could not confirm the whole-layer operation history commit.');
    }
    publicationWitnessObserved = true;
    if (witness.documentId !== transaction.expectedDocumentId || witness.revision !== transaction.expectedRevision) {
      throw new Error('Whole-layer operation history commit did not match the fenced document revision.');
    }
    return witness;
  } catch (error) {
    if (publicationWitnessObserved) {
      throw new WholeLayerPixelOpIntegrityError(
        'Whole-layer operation commit state is uncertain after history publication.',
        error,
      );
    }
    let rollbackConfirmed = !uploadAttempted;
    if (uploadAttempted) {
      try {
        rollbackConfirmed = transaction.restoreLayer(transaction.backupId, transaction.layerId)
          && (transaction.verifyRollback
            ? transaction.verifyRollback()
            : transaction.original !== null && wholeLayerPixelOpReadbackMatches(transaction.original, transaction.readback()));
      } catch {
        rollbackConfirmed = false;
      }
    }
    // No witness was returned, so history has not established ownership of
    // either snapshot. Always attempt every cleanup.
    if (finalAttempted) {
      try { transaction.disposeBackup(transaction.finalId); } catch { /* best-effort cleanup */ }
    }
    if (backupAttempted) {
      try { transaction.disposeBackup(transaction.backupId); } catch { /* best-effort cleanup */ }
    }
    if (!rollbackConfirmed) {
      throw new WholeLayerPixelOpIntegrityError(
        'Whole-layer operation could not confirm rollback after a partial pixel mutation.',
        error,
      );
    }
    throw error;
  }
}
