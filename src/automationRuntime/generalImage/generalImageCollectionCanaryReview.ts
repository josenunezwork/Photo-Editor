import type { GeneralImageCollectionSnapshot } from '@/lib/automation/generalImage/collection/collectionStoreTypes';

/** Metadata offers review recovery only; the controller still requires current checked retained pixels. */
export function isGeneralImageCollectionCanaryReviewResumeCandidate(snapshot: GeneralImageCollectionSnapshot | null): boolean {
  const parent = snapshot?.parentReceipt;
  if (!snapshot || !parent || parent.continued || !parent.canaryMemberId || parent.collectionId !== snapshot.fence.collectionId || parent.manifestDigest !== snapshot.manifestDigest
    || snapshot.counts.images !== 1 || snapshot.counts.unattempted !== 0 || snapshot.counts.active !== 0 || snapshot.counts.ready !== 1) return false;
  const images = snapshot.manifest.members.filter(member => member.kind === 'image');
  return images.length === 1 && images[0]?.memberId === parent.canaryMemberId;
}
