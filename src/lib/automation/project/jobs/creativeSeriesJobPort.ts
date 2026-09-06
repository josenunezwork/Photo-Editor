import type {
  CreativeSeriesExceptionCodeV1,
  CreativeSeriesTargetHeadV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';

/** The request names one immutable saved head and only ADR 0079's two values. */
export interface CreativeSeriesRenderRequestV1 {
  readonly projectId: string;
  readonly head: CreativeSeriesTargetHeadV1;
  readonly exposureMilliEv: number;
  readonly temperatureOffsetPermille: number;
  /** Probes are disposable measurement attempts and cannot enter an approval. */
  readonly purpose: 'probe' | 'candidate';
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
