/** Fixed local comparison-ladder proof; it never renders, calls providers, or selects a winner. */
import { CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1, verifyCompiledCandidateMaterializationDigestV1, type CompiledDesignCandidateV1 } from './candidates/compiler';
import { createVerifiedCandidateMaterializationRequestV1 } from './candidates/compiler';
import { readDenseDataArray } from '../core/exactData';
export interface StudioEvidenceLadderReportV1 { readonly version: 'studio-evidence-ladder-v1'; readonly executedCaseCount: number; readonly pendingSchemaOnlyCaseCount: number; readonly status: 'passed' | 'failed'; readonly exclusions: readonly ['human-visual-quality', 'provider-quality', 'publication']; }
export async function evaluateStudioEvidenceLadderV1(candidates: unknown): Promise<StudioEvidenceLadderReportV1> {
  const values = readDenseDataArray(candidates, 3);
  const rebuilt: CompiledDesignCandidateV1[] = [];
  if (values && values.length === 3) for (let index = 0; index < values.length; index += 1) { const candidate = await createVerifiedCandidateMaterializationRequestV1(values[index]); if (!candidate) { rebuilt.length = 0; break; } Object.defineProperty(rebuilt, String(index), { value: candidate, enumerable: true, writable: false, configurable: false }); }
  const exact = rebuilt.length === 3 && rebuilt.every((candidate, index) => candidate.preset === CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1[index]);
  const digests = exact ? await Promise.all(rebuilt.map(verifyCompiledCandidateMaterializationDigestV1)) : [];
  // Materialization digest proof is schema validation, not rendered evidence.
  // Until a local renderer returns a verified StudioEvidencePackV1, this rung
  // remains honestly pending and receives no execution credit.
  return Object.freeze({ version: 'studio-evidence-ladder-v1', executedCaseCount: 0, pendingSchemaOnlyCaseCount: exact && digests.every(Boolean) ? 1 : 0, status: exact && digests.every(Boolean) ? 'passed' : 'failed', exclusions: Object.freeze(['human-visual-quality', 'provider-quality', 'publication'] as const) });
}
