import type { GeneralImageCohortSnapshot, GeneralImageCohortStorePort, GeneralImageCohortStoredItem } from '@/lib/automation/generalImage/cohortStoreTypes';

export type CohortPreparationPreview = NonNullable<Awaited<ReturnType<GeneralImageCohortStorePort['readPreparation']>>>;
export function needsCohortPreparationPreview(snapshot: GeneralImageCohortSnapshot): boolean {
  return snapshot.manifest.method.definition.schema === 'general-image-method-v3';
}

/** Only a checked current reader supplies the quota-backed localization thumbnail. */
export async function readCohortPreparationPreview(store: GeneralImageCohortStorePort, snapshot: GeneralImageCohortSnapshot, item: GeneralImageCohortStoredItem): Promise<CohortPreparationPreview | null> {
  if (!needsCohortPreparationPreview(snapshot)) return null;
  const preview = await store.readPreparation({ fence: snapshot.fence, itemId: item.itemId, expectedRevision: item.revision });
  return preview && await store.isPreparationCurrent(preview) ? preview : null;
}

/** A fresh read must describe the same support the user inspected at the canary checkpoint. */
export function sameCohortPreparationPreview(left: CohortPreparationPreview, right: CohortPreparationPreview): boolean {
  const a = left.preparation;
  const b = right.preparation;
  return left.itemId === right.itemId && left.expectedRevision === right.expectedRevision && left.overlayPngDigest === right.overlayPngDigest
    && a.methodContentDigest === b.methodContentDigest && a.originalInvocationDigest === b.originalInvocationDigest
    && a.resolvedInvocationDigest === b.resolvedInvocationDigest && a.sourceDigest === b.sourceDigest && a.sourceSha256 === b.sourceSha256
    && a.protectionDigest === b.protectionDigest && a.effectiveMaskSha256 === b.effectiveMaskSha256
    && a.proofRevision === b.proofRevision && a.logicalOperations === b.logicalOperations
    && a.supportOrigin === b.supportOrigin && a.originPreparationId === b.originPreparationId && a.supportKey === b.supportKey
    && a.completedOperations === b.completedOperations && a.model.modelId === b.model.modelId
    && a.model.checkpointSha256 === b.model.checkpointSha256 && a.model.executionRevision === b.model.executionRevision;
}
