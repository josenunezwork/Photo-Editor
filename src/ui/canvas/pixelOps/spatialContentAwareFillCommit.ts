import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { SpatialContentAwareFillResourceTransaction } from '@/ui/canvas/pixelOps/spatialContentAwareFill';


export class SpatialContentAwareFillIntegrityError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause: unknown) {
    super(message);
    this.name = 'SpatialContentAwareFillIntegrityError';
    this.cause = cause;
  }
}
/** A successful restore must reproduce the original raster's dimensions and bytes exactly. */

export function contentAwareFillReadbackMatches(original: ReadbackPixels, actual: ReadbackPixels | null): boolean {
  if (!actual || actual.width !== original.width || actual.height !== original.height || actual.data.length !== original.data.length) {
    return false;
  }
  for (let index = 0; index < original.data.length; index += 1) {
    if (actual.data[index] !== original.data[index]) return false;
  }
  return true;
}
/**
 * Makes the GPU mutation atomic from the adapter's point of view: if final
 * snapshot or history installation fails after an upload attempt, restore the
 * pre-upload pixels, prove their exact readback, and free every temporary
 * resource that did not reach history.
 */

export function commitSpatialContentAwareFillResourceTransaction(
  transaction: SpatialContentAwareFillResourceTransaction
): void {
  let backupAttempted = false;
  let finalAttempted = false;
  let uploadAttempted = false;

  try {
    backupAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.backupId)) {
      throw new Error('Could not create a verified pre-fill backup.');
    }
    uploadAttempted = true;
    transaction.upload();
    finalAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.finalId)) {
      throw new Error('Could not create a verified post-fill snapshot.');
    }
    transaction.commit();
  } catch (error) {
    let rollbackConfirmed = !uploadAttempted;
    if (uploadAttempted) {
      try {
        rollbackConfirmed = transaction.restoreLayer(transaction.backupId, transaction.layerId)
          && contentAwareFillReadbackMatches(transaction.original, transaction.readback());
      } catch {
        rollbackConfirmed = false;
      }
    }
    if (finalAttempted) {
      try { transaction.disposeBackup(transaction.finalId); } catch { /* best-effort cleanup */ }
    }
    if (backupAttempted) {
      try { transaction.disposeBackup(transaction.backupId); } catch { /* best-effort cleanup */ }
    }
    if (!rollbackConfirmed) {
      throw new SpatialContentAwareFillIntegrityError(
        'Content-Aware Fill could not confirm rollback after a partial pixel mutation.',
        error
      );
    }
    throw error;
  }
}
