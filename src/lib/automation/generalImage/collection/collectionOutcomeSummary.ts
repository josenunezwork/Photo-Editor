import type { GeneralImageCollectionCounts } from './collectionStoreTypes';

export type GeneralImageCollectionOutcomeCounts = Pick<GeneralImageCollectionCounts,
  'total' | 'images' | 'unsupported' | 'active' | 'unattempted' | 'ready' | 'needsRepair' | 'unresolved'
  | 'written' | 'awaitingDelivery' | 'deliveryUncertain' | 'handoffRequested'>;

/** Reports existing requirement-verified results and checked writes, never loop phase or critic-response presence. Frozen census entries stay in the denominator. */
export function collectionOutcomeSummary(counts: GeneralImageCollectionOutcomeCounts) {
  const terminal = counts.ready + counts.needsRepair + counts.unresolved;
  const pending = Math.max(0, counts.images - terminal - counts.unattempted);
  const consistent = [counts.total, counts.images, counts.unsupported, counts.active, counts.unattempted, counts.ready,
    counts.needsRepair, counts.unresolved, counts.written, counts.awaitingDelivery, counts.deliveryUncertain, counts.handoffRequested]
    .every(value => Number.isSafeInteger(value) && value >= 0)
    && counts.total === counts.images + counts.unsupported && terminal + counts.unattempted <= counts.images
    && counts.active <= counts.images
    && counts.written + counts.awaitingDelivery + counts.deliveryUncertain + counts.handoffRequested <= counts.images;
  return Object.freeze({
    executionSettled: consistent && counts.images > 0 && counts.active === 0 && counts.unattempted === 0 && terminal === counts.images,
    visualQualification: Object.freeze({
      ready: counts.ready, total: counts.total, needsRepair: counts.needsRepair, unresolved: counts.unresolved,
      unattempted: counts.unattempted, pending, unsupported: counts.unsupported,
      allQualified: consistent && counts.total > 0 && counts.ready === counts.total,
    }),
    deliveryConfirmed: consistent && counts.total > 0 && counts.written === counts.total
      && counts.awaitingDelivery === 0 && counts.deliveryUncertain === 0 && counts.handoffRequested === 0,
  });
}
