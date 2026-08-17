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
import { readExactDataRecord } from '../../core';
import { createVerifiedCandidateMaterializationRequestV1, type CompiledDesignCandidateV1, type VerifiedCandidateMaterializationRequestV1 } from './compiler';

export const CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1 = 512;
export const CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_BYTES_V1 = 350_000;

interface MaterializedCandidateArtifactV1 extends DesignCandidateArtifactV1 {
  readonly materializationDigest: string;
}

export interface CreativeStudioReadOnlyCandidatePortV1 extends StudioIsolatedRenderPortV1 {
  readonly readCurrentSource: () => StudioSourceBindingV1 | null;
  /** The disposable renderer receives only a verified closed materialization plan. */
  readonly renderMaterialization: (input: Readonly<{ compiled: VerifiedCandidateMaterializationRequestV1; expectedSource: StudioSourceBindingV1; maxPreviewEdge: number; maxPreviewBytes: number }>) => Promise<MaterializedCandidateArtifactV1 | null>;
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

function validateArtifact(value: unknown, candidateDigest: string, materializationDigest: string, source: StudioSourceBindingV1): DesignCandidateArtifactV1 | null {
  const record = readExactDataRecord(value, { required: ['version', 'kind', 'candidateDigest', 'materializationDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength'] });
  const artifact = record && parseDesignCandidateArtifactV1({ version: record.version, kind: record.kind, candidateDigest: record.candidateDigest, source: record.source, previewDigest: record.previewDigest, previewWidth: record.previewWidth, previewHeight: record.previewHeight, previewByteLength: record.previewByteLength });
  if (!artifact || record.materializationDigest !== materializationDigest || artifact.candidateDigest !== candidateDigest || !sameSource(artifact.source, source)) return null;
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
    const materialization = await createVerifiedCandidateMaterializationRequestV1(candidate.compiled);
    if (!spec || !materialization || !sameSource(spec.source, input.source) || !sameSource(materialization.source, spec.source) || !sameSource(materialization.source, input.source)) return Object.freeze({ code: 'artifact-invalid' });
    const candidateDigest = await digestCreativeStudioArtifactV1(spec);
    if (candidateDigest !== materialization.candidateDigest || !sameSource(input.port.readCurrentSource(), input.source)) return Object.freeze({ code: 'source-stale' });
    let value: MaterializedCandidateArtifactV1 | null;
    try {
      value = await input.port.renderMaterialization({ compiled: materialization, expectedSource: input.source, maxPreviewEdge: CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1, maxPreviewBytes: CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_BYTES_V1 });
    } catch {
      return Object.freeze({ code: 'render-failed' });
    }
    if (!sameSource(input.port.readCurrentSource(), input.source)) return Object.freeze({ code: 'restore-mismatch' });
    const artifact = validateArtifact(value, candidateDigest, materialization.materializationDigest, input.source);
    if (!artifact) {
      const record = readExactDataRecord(value, { required: ['version', 'kind', 'candidateDigest', 'materializationDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength'] });
      const parsed = record && parseDesignCandidateArtifactV1({ version: record.version, kind: record.kind, candidateDigest: record.candidateDigest, source: record.source, previewDigest: record.previewDigest, previewWidth: record.previewWidth, previewHeight: record.previewHeight, previewByteLength: record.previewByteLength });
      return Object.freeze({ code: parsed && (parsed.previewWidth > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1 || parsed.previewHeight > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_EDGE_V1 || parsed.previewByteLength > CREATIVE_STUDIO_CANDIDATE_PREVIEW_MAX_BYTES_V1) ? 'preview-over-budget' : 'artifact-invalid' });
    }
    rendered.push(Object.freeze({ compiled: materialization, spec, artifact }));
  }
  const tuple: readonly [RenderedCreativeStudioCandidateV1, RenderedCreativeStudioCandidateV1, RenderedCreativeStudioCandidateV1] = Object.freeze([rendered[0]!, rendered[1]!, rendered[2]!]);
  return Object.freeze({ code: 'rendered' as const, candidates: tuple });
}
