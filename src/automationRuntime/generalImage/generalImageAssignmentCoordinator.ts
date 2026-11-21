import { GENERAL_IMAGE_COLLECTION_LIMITS, type GeneralImageCollectionBudgets } from '@/lib/automation/generalImage/collection/collectionTypes';

/** Each admitted photo holds its full conservative allowance until its worker settlement arrives. */
export function computeEngineBatchConcurrency(
  remaining: GeneralImageCollectionBudgets,
  perPhoto: GeneralImageCollectionBudgets,
): number {
  const capacity = (available: number, hold: number) => hold === 0 ? GENERAL_IMAGE_COLLECTION_LIMITS.activeItems : Math.floor(available / hold);
  return Math.max(0, Math.min(
    GENERAL_IMAGE_COLLECTION_LIMITS.activeItems,
    capacity(remaining.modelMicros, perPhoto.modelMicros),
    capacity(remaining.imageMicros, perPhoto.imageMicros),
    capacity(remaining.totalMicros, perPhoto.totalMicros),
  ));
}
