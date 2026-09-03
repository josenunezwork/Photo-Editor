import type { ReadbackPixels } from '@/engine/Compositor';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import {
  type SpatialContentAwareFillLease,
  type SpatialContentAwareFillRequest,
  type SpatialContentAwareFillRequestSnapshot,
} from './spatialContentAwareFill';

/**
 * Opaque cover deliberately shares the reviewed-mask request authority with
 * Content-Aware Fill.  It differs only in its deterministic local treatment.
 */
export type SpatialOpaqueCoverRequest = SpatialContentAwareFillRequest;
export type SpatialOpaqueCoverLease = SpatialContentAwareFillLease;
export type SpatialOpaqueCoverRequestSnapshot = SpatialContentAwareFillRequestSnapshot;

export type SpatialOpaqueCoverResult =
  | { ok: true; output: Uint8Array; selectedPixels: number }
  | { ok: false; reason: string };

/**
 * Maps the exact reviewed document mask back to source pixels. Pixel centres
 * are transformed through the same source-to-document geometry used by canvas
 * tools, so scaled, rotated, and offset raster layers remain deterministic.
 */
export function opaqueCoverReviewedMask(
  layer: Layer,
  sourcePixels: ReadbackPixels,
  request: SpatialOpaqueCoverRequestSnapshot,
): SpatialOpaqueCoverResult {
  if (layer.type !== 'raster' || sourcePixels.width <= 0 || sourcePixels.height <= 0
    || sourcePixels.data.length !== sourcePixels.width * sourcePixels.height * 4
    || request.alpha8.length !== request.width * request.height) {
    return { ok: false, reason: 'Could not read the active layer.' };
  }

  const output = new Uint8Array(sourcePixels.data);
  let selectedPixels = 0;
  for (let y = 0; y < sourcePixels.height; y += 1) {
    for (let x = 0; x < sourcePixels.width; x += 1) {
      const point = sourceToDocumentPoint(layer, { x: x + 0.5, y: y + 0.5 });
      const docX = Math.floor(point.x);
      const docY = Math.floor(point.y);
      if (docX < 0 || docY < 0 || docX >= request.width || docY >= request.height) continue;
      // Normalized alpha > 0.5 is exactly alpha8 > 127.
      if ((request.alpha8[docY * request.width + docX] ?? 0) <= 127) continue;
      const index = (y * sourcePixels.width + x) * 4;
      output[index] = 0;
      output[index + 1] = 0;
      output[index + 2] = 0;
      output[index + 3] = 255;
      selectedPixels += 1;
    }
  }

  if (selectedPixels === 0) {
    return { ok: false, reason: 'No reviewed pixels overlap the active layer.' };
  }
  return { ok: true, output, selectedPixels };
}

export function opaqueCoverReadbackMatches(expected: ReadbackPixels, actual: ReadbackPixels | null): boolean {
  if (!actual || actual.width !== expected.width || actual.height !== expected.height
    || actual.data.length !== expected.data.length) {
    return false;
  }
  for (let index = 0; index < expected.data.length; index += 1) {
    if (actual.data[index] !== expected.data[index]) return false;
  }
  return true;
}

export interface SpatialOpaqueCoverResourceTransaction {
  backupId: string;
  finalId: string;
  layerId: string;
  /** Exact pre-upload raster used to prove a rollback restored all bytes. */
  original: ReadbackPixels;
  expected: ReadbackPixels;
  copyLayer: (sourceId: string, targetId: string) => boolean;
  upload: () => void;
  readback: () => ReadbackPixels | null;
  restoreLayer: (sourceId: string, targetId: string) => boolean;
  disposeBackup: (backupId: string) => void;
  commit: () => void;
}

export class SpatialOpaqueCoverIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpatialOpaqueCoverIntegrityError';
  }
}

/**
 * Commit only after the GPU round-trip proves every byte. Any failure after an
 * upload must restore the checked pre-mutation backup, otherwise the caller
 * gets an integrity error rather than a misleading successful edit.
 */
export function commitSpatialOpaqueCoverResourceTransaction(
  transaction: SpatialOpaqueCoverResourceTransaction,
): void {
  let backupAttempted = false;
  let finalAttempted = false;
  let uploadAttempted = false;

  try {
    backupAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.backupId)) {
      throw new Error('Could not create a verified pre-cover backup.');
    }
    uploadAttempted = true;
    transaction.upload();
    if (!opaqueCoverReadbackMatches(transaction.expected, transaction.readback())) {
      throw new Error('Opaque cover readback did not match the expected pixels.');
    }
    finalAttempted = true;
    if (!transaction.copyLayer(transaction.layerId, transaction.finalId)) {
      throw new Error('Could not create a verified post-cover snapshot.');
    }
    transaction.commit();
  } catch (error) {
    let rollbackConfirmed = !uploadAttempted;
    if (uploadAttempted) {
      try {
        rollbackConfirmed = transaction.restoreLayer(transaction.backupId, transaction.layerId)
          && opaqueCoverReadbackMatches(transaction.original, transaction.readback());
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
      throw new SpatialOpaqueCoverIntegrityError('Opaque cover could not confirm rollback after a partial pixel mutation.');
    }
    throw error;
  }
}
