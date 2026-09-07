import type { CreativeAssignmentDraftV1, SeriesDraftManifestV1, SeriesPreparedEvidenceV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentDraftV1, parseSeriesDraftManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { verifyCreativeAssignmentDraftV1, verifySeriesDraftManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';

export const SERIES_ARTIFACT_LIMITS_V1 = Object.freeze({ targets: 23, previewBytes: 256 * 1024, totalPreviewBytes: 4 * 1024 * 1024 });
export type SeriesArtifactTokenV1 = object;
export interface SeriesNativeArtifactEvidenceV1 {
  readonly sourceDigest: string; readonly graphDigest: string; readonly outputDigest: string; readonly proofDigest: string;
  readonly previewUrl: string; readonly previewBytes: number;
}
export interface SeriesRetainedArtifactV1 {
  readonly manifestId: string; readonly manifestDigest: string; readonly documentRefId: string;
  readonly draft: CreativeAssignmentDraftV1; readonly evidence: SeriesPreparedEvidenceV1;
  readonly previewUrl: string; readonly previewBytes: number;
}
export interface SeriesArtifactRegistryV1 {
  /** The trusted detached host owns this writer; UI receives only handles and projections. */
  retain(manifest: SeriesDraftManifestV1, documentRefId: string, draft: CreativeAssignmentDraftV1, nativeTicket: object): Promise<SeriesArtifactTokenV1 | null>;
  read(token: SeriesArtifactTokenV1): SeriesRetainedArtifactV1 | null;
  release(token: SeriesArtifactTokenV1): void;
  dispose(): void;
}

/** Native membership is private. Serialized descriptors and cloned handles cannot restore it. */
export function createSeriesArtifactRegistryV1(native: Readonly<{
  read(ticket: object): SeriesNativeArtifactEvidenceV1 | null;
  release(ticket: object): void;
}>): SeriesArtifactRegistryV1 {
  let disposed = false;
  let retainedBytes = 0;
  const entries = new Map<object, { artifact: SeriesRetainedArtifactV1; nativeTicket: object }>();
  const ownsNative = (ticket: object) => [...entries.values()].some(entry => entry.nativeTicket === ticket);
  const nativeMatches = (entry: SeriesRetainedArtifactV1, ticket: object): boolean => {
    const proof = native.read(ticket);
    return !!proof && proof.sourceDigest === entry.evidence.sourceDigest && proof.graphDigest === entry.evidence.graphDigest
      && proof.outputDigest === entry.evidence.outputDigest && proof.proofDigest === entry.evidence.proofDigest
      && proof.previewUrl === entry.previewUrl && proof.previewBytes === entry.previewBytes;
  };
  const release = (token: object): void => {
    const entry = entries.get(token);
    if (!entry) return;
    entries.delete(token); retainedBytes -= entry.artifact.previewBytes;
    native.release(entry.nativeTicket);
  };
  return {
    async retain(manifestValue, documentRefId, draftValue, nativeTicket) {
      // Snapshot both caller-controlled graphs before hashing yields.
      const manifestSnapshot = parseSeriesDraftManifestV1(manifestValue);
      const draftSnapshot = parseCreativeAssignmentDraftV1(draftValue);
      if (disposed || !manifestSnapshot || !draftSnapshot || ownsNative(nativeTicket)) return null;
      const [manifest, draft] = await Promise.all([verifySeriesDraftManifestV1(manifestSnapshot), verifyCreativeAssignmentDraftV1(draftSnapshot)]);
      if (disposed || !manifest || !draft || ownsNative(nativeTicket) || entries.size >= SERIES_ARTIFACT_LIMITS_V1.targets) return null;
      const target = manifest.targets.find(entry => entry.documentRefId === documentRefId);
      if (!target || target.disposition !== 'ready' && target.disposition !== 'unchanged'
        || draft.assignmentId !== manifest.scope.assignmentId || draft.branchId !== target.evidence.draftId
        || draft.graphDigest !== target.evidence.graphDigest || draft.sourceDigest !== target.evidence.sourceDigest) return null;
      if ([...entries.values()].some(entry => entry.artifact.documentRefId === documentRefId
        && entry.artifact.manifestId === manifest.manifestId)) return null;
      const proof = native.read(nativeTicket);
      if (!proof || !Number.isSafeInteger(proof.previewBytes) || proof.previewBytes <= 0
        || proof.previewBytes > SERIES_ARTIFACT_LIMITS_V1.previewBytes || retainedBytes + proof.previewBytes > SERIES_ARTIFACT_LIMITS_V1.totalPreviewBytes
        || !proof.previewUrl.startsWith('blob:') || proof.previewUrl.length > 2048) return null;
      const artifact = Object.freeze({ manifestId: manifest.manifestId, manifestDigest: manifest.manifestDigest,
        documentRefId, draft, evidence: target.evidence, previewUrl: proof.previewUrl, previewBytes: proof.previewBytes });
      if (!nativeMatches(artifact, nativeTicket)) return null;
      const token = Object.freeze({});
      entries.set(token, { artifact, nativeTicket }); retainedBytes += artifact.previewBytes;
      return token;
    },
    read(token) {
      const entry = entries.get(token);
      return !disposed && entry && nativeMatches(entry.artifact, entry.nativeTicket) ? entry.artifact : null;
    },
    release,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const token of [...entries.keys()]) release(token);
    },
  };
}
