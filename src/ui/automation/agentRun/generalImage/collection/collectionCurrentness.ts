import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';

/** UI async work follows one lifecycle; item and pixel authority remain in checked store readers. */
export function sameCollectionUiContext(left: GeneralImageCollectionSnapshot | null, right: GeneralImageCollectionSnapshot): boolean {
  if (!left) return false;
  const a = left.fence; const b = right.fence;
  return left.manifestDigest === right.manifestDigest && a.projectId === b.projectId && a.collectionId === b.collectionId
    && a.projectIncarnation === b.projectIncarnation && a.collectionEpoch === b.collectionEpoch && a.generation === b.generation
    && a.forgetEpoch === b.forgetEpoch && a.eraseEpoch === b.eraseEpoch;
}
