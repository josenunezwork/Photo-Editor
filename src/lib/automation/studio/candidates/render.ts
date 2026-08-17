/**
 * Read-only disposable candidate rendering. This deliberately stops before
 * selection, activation, or publication; those capabilities are owned by the
 * hardened contract boundary rather than the candidate renderer.
 */
import {
  digestCreativeStudioArtifactV1,
  parseDesignCandidateArtifactV1,
  parseDesignCandidateSpecV1,
  type DesignCandidateArtifactV1,
  type DesignCandidateSpecV1,
  type StudioIsolatedRenderPortV1,
  type StudioSourceBindingV1,
} from '../contracts';
import type { CompiledDesignCandidateV1 } from './compiler';

export const CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1 = 512;
export const CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_BYTES_V1 = 350_000;

export interface CreativeStudioReadOnlyCandidatePortV1 extends StudioIsolatedRenderPortV1 {
  readonly readCurrentSource: () => StudioSourceBindingV1 | null;
}

export interface RenderedCreativeStudioCandidateV1 {
  readonly compiled: CompiledDesignCandidateV1;
  readonly spec: DesignCandidateSpecV1;
  readonly artifact: DesignCandidateArtifactV1;
}

export type RenderCreativeStudioCandidatesResultV1 =
  | Readonly<{ code: 'rendered'; candidates: readonly [RenderedCreativeStudioCandidateV1, RenderedCreativeStudioCandidateV1, RenderedCreativeStudioCandidateV1] }>
  | Readonly<{ code: 'source-stale' | 'render-failed' | 'artifact-invalid' | 'restore-mismatch' | 'preview-over-budget' }>;

function sameSource(left: StudioSourceBindingV1 | null, right: StudioSourceBindingV1): boolean {
  return left !== null && left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
}

function validateArtifact(value: unknown, candidateDigest: string, source: StudioSourceBindingV1): DesignCandidateArtifactV1 | null {
  const artifact = parseDesignCandidateArtifactV1(value);
  if (!artifact || artifact.candidateDigest !== candidateDigest || !sameSource(artifact.source, source)) return null;
  if (artifact.previewWidth > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1 || artifact.previewHeight > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1 || artifact.previewByteLength > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_BYTES_V1) return null;
  return artifact;
}

/**
 * FIFO is a correctness property: the port may use a single reverted canvas
 * branch and must restore it before the following direction begins.
 */
export async function renderCreativeStudioDirectionsReadOnlyV1(input: Readonly<{
  readonly source: StudioSourceBindingV1;
  readonly candidates: readonly [
    Readonly<{ compiled: CompiledDesignCandidateV1; spec: DesignCandidateSpecV1 }>,
    Readonly<{ compiled: CompiledDesignCandidateV1; spec: DesignCandidateSpecV1 }>,
    Readonly<{ compiled: CompiledDesignCandidateV1; spec: DesignCandidateSpecV1 }>,
  ];
  readonly port: CreativeStudioReadOnlyCandidatePortV1;
}>): Promise<RenderCreativeStudioCandidatesResultV1> {
  if (!sameSource(input.port.readCurrentSource(), input.source)) return Object.freeze({ code: 'source-stale' });
  const rendered: RenderedCreativeStudioCandidateV1[] = [];
  for (const candidate of input.candidates) {
    const spec = parseDesignCandidateSpecV1(candidate.spec);
    if (!spec || !sameSource(spec.source, input.source)) return Object.freeze({ code: 'artifact-invalid' });
    const candidateDigest = await digestCreativeStudioArtifactV1(spec);
    if (candidateDigest !== candidate.compiled.candidateDigest || !sameSource(input.port.readCurrentSource(), input.source)) return Object.freeze({ code: 'source-stale' });
    let value: DesignCandidateArtifactV1 | null;
    try {
      value = await input.port.render({ spec, expectedSource: input.source, maxPreviewEdge: CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1, maxPreviewBytes: CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_BYTES_V1 });
    } catch {
      return Object.freeze({ code: 'render-failed' });
    }
    if (!sameSource(input.port.readCurrentSource(), input.source)) return Object.freeze({ code: 'restore-mismatch' });
    const artifact = validateArtifact(value, candidateDigest, input.source);
    if (!artifact) {
      const parsed = parseDesignCandidateArtifactV1(value);
      return Object.freeze({ code: parsed && (parsed.previewWidth > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1 || parsed.previewHeight > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1 || parsed.previewByteLength > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_BYTES_V1) ? 'preview-over-budget' : 'artifact-invalid' });
    }
    rendered.push(Object.freeze({ compiled: candidate.compiled, spec, artifact }));
  }
  const tuple: readonly [RenderedCreativeStudioCandidateV1, RenderedCreativeStudioCandidateV1, RenderedCreativeStudioCandidateV1] = Object.freeze([rendered[0]!, rendered[1]!, rendered[2]!]);
  return Object.freeze({ code: 'rendered' as const, candidates: tuple });
}
