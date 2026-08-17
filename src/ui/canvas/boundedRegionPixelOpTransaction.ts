import type { ReadbackPixels } from '@/engine/Compositor';
import { pruneIdenticalRawTextureTilePairs, rawTextureTilesByteLength, type RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import type { DocumentCommitWitness } from '@/state/editorStore';

export interface BoundedRegionTileDiff { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[]; bytes: number; }

/** Exact byte witness for a tightly packed, bounded drawable region. */
export function boundedRegionReadbackMatches(expected: ReadbackPixels, actual: ReadbackPixels | null): boolean {
  if (!actual || actual.width !== expected.width || actual.height !== expected.height || actual.data.length !== expected.data.length) return false;
  for (let index = 0; index < expected.data.length; index += 1) if (actual.data[index] !== expected.data[index]) return false;
  return true;
}

/** A failure which leaves live pixels or history state uncertain. */
export class BoundedRegionPixelOpIntegrityError extends Error {
  readonly cause: unknown;
  constructor(message: string, cause: unknown) { super(message); this.name = 'BoundedRegionPixelOpIntegrityError'; this.cause = cause; }
}

export interface BoundedRegionPixelOpTransaction {
  expectedDocumentId: string;
  expectedRevision: number;
  original: ReadbackPixels;
  expected: ReadbackPixels;
  /** Exact 256px tile grid covering the upload rectangle. */
  rects: readonly { x: number; y: number; width: number; height: number }[];
  captureTiles: (rects: readonly { x: number; y: number; width: number; height: number }[]) => RawTextureTileSnapshot[];
  uploadReplaceRegion: () => boolean;
  readbackRegion: () => ReadbackPixels | null;
  restoreTilesChecked: (desired: readonly RawTextureTileSnapshot[], expectedCurrent: readonly RawTextureTileSnapshot[]) => void;
  commit: (diff: BoundedRegionTileDiff) => DocumentCommitWitness | null;
}

/**
 * Atomic bounded mutation using exact tile pairs. It retains neither whole-layer
 * RGBA16F snapshots nor a whole-layer staging texture. A normal failed upload
 * restores the captured grid; uncertainty after publication or rollback is an
 * integrity error so callers cannot misreport it as a harmless no-op.
 */
export function commitBoundedRegionPixelOpTransaction(transaction: BoundedRegionPixelOpTransaction): DocumentCommitWitness {
  let before: RawTextureTileSnapshot[] = [];
  let liveAfter: RawTextureTileSnapshot[] = [];
  let uploaded = false;
  let published = false;
  try {
    before = transaction.captureTiles(transaction.rects);
    if (before.length !== transaction.rects.length || before.length === 0) throw new Error('Could not capture the pre-operation regional tile grid.');
    uploaded = true;
    if (!transaction.uploadReplaceRegion()) throw new Error('The bounded regional upload was not applied.');
    if (!boundedRegionReadbackMatches(transaction.expected, transaction.readbackRegion())) throw new Error('Bounded regional upload readback did not match the expected pixels.');
    liveAfter = transaction.captureTiles(transaction.rects);
    if (liveAfter.length !== before.length) throw new Error('Could not capture the post-operation regional tile grid.');
    const pruned = pruneIdenticalRawTextureTilePairs(before, liveAfter);
    if (pruned.before.length === 0) throw new Error('Bounded regional upload had no retained pixel change.');
    const diff: BoundedRegionTileDiff = { before: pruned.before, after: pruned.after, bytes: rawTextureTilesByteLength(pruned.before) + rawTextureTilesByteLength(pruned.after) };
    const witness = transaction.commit(diff);
    if (!witness) throw new Error('Could not confirm the bounded regional operation history commit.');
    published = true;
    if (witness.documentId !== transaction.expectedDocumentId || witness.revision !== transaction.expectedRevision) throw new Error('Bounded regional operation history commit did not match the fenced document revision.');
    return witness;
  } catch (error) {
    if (published) throw new BoundedRegionPixelOpIntegrityError('Bounded regional operation commit state is uncertain after history publication.', error);
    if (uploaded) {
      try {
        const current = liveAfter.length === before.length && liveAfter.length > 0 ? liveAfter : transaction.captureTiles(transaction.rects);
        transaction.restoreTilesChecked(before, current);
        if (!boundedRegionReadbackMatches(transaction.original, transaction.readbackRegion())) throw new Error('Rollback readback did not match the original bounded pixels.');
      } catch (rollbackError) {
        throw new BoundedRegionPixelOpIntegrityError('Bounded regional operation could not confirm rollback after a partial pixel mutation.', rollbackError);
      }
    }
    throw error;
  }
}
