import type {
  CreativeSeriesExceptionCodeV1,
  CreativeSeriesTargetHeadV1,
  CreativeSeriesTargetDecisionV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';

/** The request names one immutable saved head and only ADR 0079's two values. */
export interface CreativeSeriesRenderRequestV1 {
  readonly projectId: string;
  readonly head: CreativeSeriesTargetHeadV1;
  readonly exposureMilliEv: number;
  readonly temperatureOffsetPermille: number;
  /** Probes are disposable measurement attempts and cannot enter an approval. */
  readonly purpose: 'probe' | 'reference' | 'candidate';
}

/** Opaque identity checked in the host's private registry, never serialized. */
export type CreativeSeriesArtifactTokenV1 = object;

export type CreativeSeriesRenderResultV1 =
  | Readonly<{
      status: 'rendered';
      width: number;
      height: number;
      /** Owned copy for numerical checks; mutating it cannot change host evidence. */
      pixels: Uint8Array;
      previewUrl: string;
      candidateDigest: string;
      proofDigest: string;
      previewDigest: string;
      token: CreativeSeriesArtifactTokenV1;
    }>
  | Readonly<{ status: 'refused'; reason: CreativeSeriesExceptionCodeV1 }>;

/** One full-size render at a time, <=3 MP, with explicit disposal of every probe. */
export interface CreativeSeriesRenderPortV1 {
  render(request: CreativeSeriesRenderRequestV1, signal: AbortSignal): Promise<CreativeSeriesRenderResultV1>;
  release(token: CreativeSeriesArtifactTokenV1): void;
  dispose(): void;
}

/** Host-owned metadata after actual full-size rendering and proof, not a wire receipt. */
export interface CreativeSeriesVerifiedArtifactV1 {
  readonly request: CreativeSeriesRenderRequestV1;
  readonly width: number;
  readonly height: number;
  readonly sourcePixelDigest: string;
  readonly outputPixelDigest: string;
  readonly candidateDigest: string;
  readonly proofDigest: string;
  readonly previewDigest: string;
  readonly previewUrl: string;
}

export interface CreativeSeriesArtifactRegistryV1 {
  /** Only the real render host receives this writer; UI receives opaque tokens. */
  retain(artifact: CreativeSeriesVerifiedArtifactV1, releasePreview: () => void): CreativeSeriesArtifactTokenV1 | null;
  lookup(projectId: string, decision: Extract<CreativeSeriesTargetDecisionV1, { disposition: 'candidate' }>): CreativeSeriesVerifiedArtifactV1 | null;
  read(token: CreativeSeriesArtifactTokenV1): CreativeSeriesVerifiedArtifactV1 | null;
  release(token: CreativeSeriesArtifactTokenV1): void;
  clear(): void;
}

/** No durable record or copied digest can recreate membership in this registry. */
export function createCreativeSeriesArtifactRegistryV1(): CreativeSeriesArtifactRegistryV1 {
  const entries = new Map<CreativeSeriesArtifactTokenV1, { artifact: CreativeSeriesVerifiedArtifactV1; release: () => void }>();
  const release = (token: CreativeSeriesArtifactTokenV1): void => {
    const entry = entries.get(token);
    if (!entry) return;
    entries.delete(token);
    entry.release();
  };
  return {
    retain(artifact, releasePreview) {
      const { request } = artifact;
      if (entries.size >= 25 || !Number.isSafeInteger(artifact.width) || !Number.isSafeInteger(artifact.height)
        || artifact.width < 1 || artifact.height < 1 || artifact.width * artifact.height > 3_000_000
        || !Number.isInteger(request.exposureMilliEv) || Math.abs(request.exposureMilliEv) > 750 || request.exposureMilliEv % 50 !== 0
        || !Number.isInteger(request.temperatureOffsetPermille) || Math.abs(request.temperatureOffsetPermille) > 100 || request.temperatureOffsetPermille % 10 !== 0
        || [artifact.sourcePixelDigest, artifact.outputPixelDigest, artifact.candidateDigest, artifact.proofDigest, artifact.previewDigest].some((digest) => !/^[a-f0-9]{64}$/.test(digest))) return null;
      if (request.purpose === 'reference' && (request.exposureMilliEv !== 0 || request.temperatureOffsetPermille !== 0)) return null;
      if (request.purpose === 'candidate' && request.exposureMilliEv === 0 && request.temperatureOffsetPermille === 0) return null;
      const current = [...entries.values()].map((entry) => entry.artifact.request);
      if (request.purpose === 'probe' && current.some((value) => value.purpose === 'probe')) return null;
      if (request.purpose === 'candidate' && current.filter((value) => value.purpose === 'candidate').length >= 23) return null;
      if (request.purpose !== 'probe' && new Set([...current.filter((value) => value.purpose !== 'probe').map((value) => `${value.projectId}\0${value.head.documentRefId}`), `${request.projectId}\0${request.head.documentRefId}`]).size > 24) return null;
      const owned = Object.freeze({ ...artifact, request: Object.freeze({ ...request, head: Object.freeze({ ...request.head }) }) });
      const token = Object.freeze({});
      entries.set(token, { artifact: owned, release: releasePreview });
      return token;
    },
    lookup(projectId, decision) {
      for (const { artifact } of entries.values()) {
        const { request } = artifact; const { head } = request;
        if (request.purpose === 'candidate' && request.projectId === projectId
          && head.documentRefId === decision.documentRefId && head.headTileId === decision.headTileId
          && head.snapshotRevision === decision.snapshotRevision && head.groupId === decision.groupId && head.anchorRefId === decision.anchorRefId
          && request.exposureMilliEv === decision.exposureMilliEv && request.temperatureOffsetPermille === decision.temperatureOffsetPermille
          && artifact.candidateDigest === decision.candidateDigest && artifact.proofDigest === decision.proofDigest && artifact.previewDigest === decision.previewDigest) return artifact;
      }
      return null;
    },
    read: (token) => entries.get(token)?.artifact ?? null,
    release,
    clear: () => { for (const token of entries.keys()) release(token); },
  };
}
