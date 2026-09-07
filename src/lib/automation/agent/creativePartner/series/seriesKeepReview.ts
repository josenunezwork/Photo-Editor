import type { SeriesDraftManifestV1, SeriesKeepReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseSeriesDraftManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { digestSeriesKeepReviewV1, verifySeriesDraftManifestV1, verifySeriesKeepReviewV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import type { SeriesArtifactRegistryV1, SeriesArtifactTokenV1, SeriesRetainedArtifactV1 } from './seriesArtifactRegistry';

export interface SeriesClaimedReviewV1 {
  readonly manifest: SeriesDraftManifestV1;
  readonly review: SeriesKeepReviewV1;
  readonly artifacts: readonly SeriesRetainedArtifactV1[];
}
/** Lifetime owner for one displayed review. No method publishes or writes a version. */
export function createSeriesKeepReviewOwnerV1(deps: Readonly<{
  registry: SeriesArtifactRegistryV1;
  isCurrent(manifest: SeriesDraftManifestV1): Promise<boolean>;
}>) {
  let generation = 0;
  let disposed = false;
  let pending: { token: object; manifest: SeriesDraftManifestV1; review: SeriesKeepReviewV1; handles: readonly object[] } | null = null;
  const currentArtifacts = (manifest: SeriesDraftManifestV1, review: SeriesKeepReviewV1, handles: readonly object[]): readonly SeriesRetainedArtifactV1[] | null => {
    const artifacts = handles.map(handle => deps.registry.read(handle));
    if (artifacts.some((artifact, index) => !artifact || artifact.manifestId !== manifest.manifestId
      || artifact.manifestDigest !== manifest.manifestDigest || artifact.documentRefId !== review.selectedRefIds[index])) return null;
    return artifacts as readonly SeriesRetainedArtifactV1[];
  };
  return {
    async prepare(manifestValue: SeriesDraftManifestV1, reviewId: string, selectedRefIds: readonly string[], handles: readonly SeriesArtifactTokenV1[]): Promise<Readonly<{ token: object; review: SeriesKeepReviewV1 }> | null> {
      pending = null;
      const ownedGeneration = ++generation;
      const manifestSnapshot = parseSeriesDraftManifestV1(manifestValue);
      const selected = [...selectedRefIds]; const ownedHandles = [...handles];
      if (disposed || !manifestSnapshot || selected.length !== ownedHandles.length) return null;
      const manifest = await verifySeriesDraftManifestV1(manifestSnapshot);
      if (!manifest || disposed || ownedGeneration !== generation) return null;
      const candidate: SeriesKeepReviewV1 = { version: 'series-keep-review-v1', reviewId, manifestId: manifest.manifestId,
        manifestDigest: manifest.manifestDigest, seriesId: manifest.scope.seriesId, scopeRevision: manifest.scope.scopeRevision,
        selectedRefIds: selected, reviewDigest: '0'.repeat(64) };
      const digest = await digestSeriesKeepReviewV1(candidate);
      const review = digest && await verifySeriesKeepReviewV1({ ...candidate, reviewDigest: digest }, manifest);
      if (!review || disposed || ownedGeneration !== generation || !currentArtifacts(manifest, review, ownedHandles)) return null;
      if (!await deps.isCurrent(manifest) || disposed || ownedGeneration !== generation || !currentArtifacts(manifest, review, ownedHandles)) return null;
      const token = Object.freeze({});
      pending = { token, manifest, review, handles: ownedHandles };
      return Object.freeze({ token, review });
    },
    async claim(token: object): Promise<SeriesClaimedReviewV1 | null> {
      const review = pending;
      if (disposed || !review || review.token !== token) return null;
      pending = null; // An uncertain await cannot make the same Keep gesture reusable.
      const ownedGeneration = generation;
      if (!await deps.isCurrent(review.manifest) || disposed || ownedGeneration !== generation) return null;
      const artifacts = currentArtifacts(review.manifest, review.review, review.handles);
      return artifacts ? Object.freeze({ manifest: review.manifest, review: review.review, artifacts: Object.freeze(artifacts) }) : null;
    },
    cancel() { generation++; pending = null; },
    dispose() { disposed = true; generation++; pending = null; },
  };
}
