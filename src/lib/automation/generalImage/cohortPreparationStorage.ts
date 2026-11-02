import type { GeneralImageStoredCohortManifest } from './cohortTypes';
import type { GeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationTypes';
import { parseGeneralImageMethodRegionPreparationSummary } from './methodRegionPreparationProtocol';

export function sameStoredCohortPreparation(left: GeneralImageMethodRegionPreparationSummary | undefined, right: GeneralImageMethodRegionPreparationSummary | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  const a = parseGeneralImageMethodRegionPreparationSummary(left); const b = parseGeneralImageMethodRegionPreparationSummary(right);
  return a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b);
}

/** Persisted provenance binds the frozen original invocation, never its former task handle. */
export function validStoredCohortPreparation(manifest: GeneralImageStoredCohortManifest, itemId: string, value: GeneralImageMethodRegionPreparationSummary | undefined): boolean {
  const recipe = manifest.method.definition.regionPreparation;
  if (!recipe) return value === undefined;
  if (manifest.method.definition.schema !== 'general-image-method-v3' || recipe.kind !== 'sam-text') return false;
  const summary = parseGeneralImageMethodRegionPreparationSummary(value);
  const item = manifest.items.find(item => item.itemId === itemId);
  const minimum = recipe.target === 'outside' ? 2 : 1;
  const maximum = minimum + (recipe.matches === 'all-complete' ? 1 : 0);
  return !!summary && !!item && summary.methodContentDigest === manifest.method.contentDigest && summary.sourceDigest === item.sourcePixelDigest && summary.sourceSha256 === item.sourcePixelDigest
    && summary.originalInvocationDigest === item.invocationDigest && summary.protectionDigest === null
    && summary.model.modelId === recipe.model.modelId && summary.model.checkpointSha256 === recipe.model.checkpointSha256
    && summary.model.executionRevision === recipe.model.executionRevision && summary.completedOperations >= minimum && summary.completedOperations <= maximum;
}
