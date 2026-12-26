import type { SpeckPatchPlan } from '@/lib/specks/speckPatches';
import {
  commitCleanedRegionPatches,
  type CleanedRegionPorts,
} from '@/ui/canvas/pixelOps/commitCleanedRegionPatches';

/** Small tiles: specks lie far apart, and Undo keeps every tile one touches. */
const TILE = 64;

export interface CleanedPatch {
  readonly plan: SpeckPatchPlan;
  /** The bytes of `plan.rect` as they were read before the fill, and as they are to be. */
  readonly before: Uint8Array;
  readonly after: Uint8Array;
}

export type CleanedSpecksPorts = CleanedRegionPorts;

/**
 * Writes every patch as one History step, or none of them. No await may come between the caller's check of the live photo
 * and this. Throws after putting the pixels back; a throw out of the putting back itself leaves the pixels uncertain.
 */
export function commitCleanedSpecks(patches: readonly CleanedPatch[], ports: CleanedSpecksPorts): void {
  commitCleanedRegionPatches(
    patches.map(({ plan, before, after }) => ({ rect: plan.rect, mask: plan.mask, before, after })),
    ports,
    TILE,
  );
}
