/** Fixed local comparison-ladder proof; it never renders, calls providers, or selects a winner. */
import { verifyCompiledCandidateMaterializationDigestV1, type CompiledDesignCandidateV1 } from './candidates/compiler';
import { createVerifiedCandidateMaterializationRequestV1 } from './candidates/compiler';
import { digestCreativeStudioArtifactV1 } from './contracts';
import { readDenseDataArray } from '@/lib/automation/core/exactData';
export interface StudioEvidenceLadderReportV1 { readonly version: 'studio-evidence-ladder-v1'; readonly executedCaseCount: number; readonly pendingSchemaOnlyCaseCount: number; readonly status: 'passed' | 'failed'; readonly exclusions: readonly ['human-visual-quality', 'provider-quality', 'publication']; }
export async function evaluateStudioEvidenceLadderV1(candidates: unknown): Promise<StudioEvidenceLadderReportV1> {
  const values = readDenseDataArray(candidates, 3);
  const rebuilt: CompiledDesignCandidateV1[] = [];
  if (values && values.length === 3) for (let index = 0; index < values.length; index += 1) { const candidate = await createVerifiedCandidateMaterializationRequestV1(values[index]); if (!candidate) { rebuilt.length = 0; break; } Object.defineProperty(rebuilt, String(index), { value: candidate, enumerable: true, writable: false, configurable: false }); }
  // Identity is by digest, not by array position: layouts are authored, so
  // there is no canonical preset order left to assert. What must hold is that
  // each candidate carries the layout its digest names, and that the three
  // layouts are actually different from one another.
  const layoutDigests = rebuilt.length === 3 ? await Promise.all(rebuilt.map((candidate) => digestCreativeStudioArtifactV1(candidate.layout))) : [];
  const exact = rebuilt.length === 3 && layoutDigests.every((digest, index) => digest === rebuilt[index]!.layoutDigest) && new Set(layoutDigests).size === 3;
  const digests = exact ? await Promise.all(rebuilt.map(verifyCompiledCandidateMaterializationDigestV1)) : [];
  // Materialization digest proof is schema validation, not rendered evidence.
  // Until a local renderer returns a verified StudioEvidencePackV1, this rung
  // remains honestly pending and receives no execution credit.
  return Object.freeze({ version: 'studio-evidence-ladder-v1', executedCaseCount: 0, pendingSchemaOnlyCaseCount: exact && digests.every(Boolean) ? 1 : 0, status: exact && digests.every(Boolean) ? 'passed' : 'failed', exclusions: Object.freeze(['human-visual-quality', 'provider-quality', 'publication'] as const) });
}
