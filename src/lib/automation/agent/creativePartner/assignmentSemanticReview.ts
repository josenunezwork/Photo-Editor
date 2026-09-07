import { freezeDto, readDenseDataArray, readExactDataRecord } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1 } from './assignmentTypes';
import { creativeAssignmentFrameMatchesWorkV1 } from './assignmentEvidence';
import { parseCreativeAssignmentEvidenceV1 } from './assignmentValidation';

/** CP07 projects an already-dispatched exact request here; this shape conveys no permission. */
type ReviewRequest = Readonly<{
  requestId: string;
  frame: CreativeAssignmentFrameV1;
  contextManifestDigest: string | null;
  clauseIds: readonly string[];
  imageParts: readonly Readonly<{
    partId: string; role: 'reference' | 'candidate'; branchId: string; frameId: string; digest: string;
  }>[];
}>;
type CurrentReview = Readonly<{ attempt: CreativeAssignmentAttemptV1; contextManifestDigest: string | null }>;
type SemanticEvidence = Extract<CreativeAssignmentEvidenceV1, { channel: 'semantic' }>;
type Refusal = 'stale-request' | 'progressive-frame' | 'invalid-request' | 'invalid-reply'
  | 'incomplete-review' | 'invalid-image-parts';
type Result = Readonly<{ code: 'admitted'; evidence: readonly SemanticEvidence[] }>
  | Readonly<{ code: 'unavailable'; reason: Refusal }>;

const identifier = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;
const unavailable = (reason: Refusal): Result => Object.freeze({ code: 'unavailable', reason });

/**
 * Pure admission of advisory observations, not a model call or a native success check.
 * The request contains the brief's clauses and actual image parts, never generator rationale.
 * Missing rows refuse the whole review so omission cannot quietly count as support.
 */
export function admitCreativeAssignmentSemanticReviewV1(request: ReviewRequest, reply: unknown, current: CurrentReview): Result {
  try {
    if (!creativeAssignmentFrameMatchesWorkV1(request.frame, current.attempt)
      || request.contextManifestDigest !== current.contextManifestDigest) return unavailable('stale-request');
    if (request.frame.quality !== 'exact') return unavailable('progressive-frame');
    if (!identifier(request.requestId) || request.clauseIds.length === 0 || request.clauseIds.length > 8
      || !request.clauseIds.every(identifier) || new Set(request.clauseIds).size !== request.clauseIds.length
      || request.imageParts.length < 2 || request.imageParts.length > 16
      || new Set(request.imageParts.map(part => part.partId)).size !== request.imageParts.length
      || request.imageParts.some(part => !identifier(part.partId) || !identifier(part.branchId)
        || !identifier(part.frameId) || !identifier(part.digest)
        || (part.role !== 'reference' && part.role !== 'candidate')
        || (part.role === 'candidate' && (part.frameId !== request.frame.frameId || part.branchId !== request.frame.branchId)))
      || !request.imageParts.some(part => part.role === 'reference')
      || !request.imageParts.some(part => part.role === 'candidate')) return unavailable('invalid-request');
    const root = readExactDataRecord(reply, ['version', 'requestId', 'judgments']);
    if (!root || root.version !== 'creative-partner-semantic-review-v1' || root.requestId !== request.requestId) return unavailable('invalid-reply');
    const rows = readDenseDataArray(root.judgments, 8);
    if (!rows || rows.length !== request.clauseIds.length) return unavailable('incomplete-review');
    const seen = new Set<string>();
    const evidence: SemanticEvidence[] = [];
    for (const value of rows) {
      const row = readExactDataRecord(value, ['clauseId', 'verdict', 'inspectedPartIds', 'observation']);
      if (!row || !identifier(row.clauseId) || !request.clauseIds.includes(row.clauseId) || seen.has(row.clauseId)
        || (row.verdict !== 'supports' && row.verdict !== 'tradeoff' && row.verdict !== 'uncertain')
        || typeof row.observation !== 'string' || row.observation.trim().length === 0 || row.observation.length > 500) return unavailable('invalid-reply');
      const parts = readDenseDataArray(row.inspectedPartIds, request.imageParts.length);
      if (!parts || !parts.every(identifier) || new Set(parts).size !== parts.length
        || parts.some(id => !request.imageParts.some(part => part.partId === id))
        || !request.imageParts.some(part => part.role === 'reference' && parts.includes(part.partId))
        || !request.imageParts.some(part => part.role === 'candidate' && parts.includes(part.partId))) return unavailable('invalid-image-parts');
      seen.add(row.clauseId);
      const admitted = parseCreativeAssignmentEvidenceV1(freezeDto({
        channel: 'semantic',
        evidenceId: `${request.requestId}:${evidence.length}`,
        binding: {
          attempt: { ...request.frame.attempt, source: { ...request.frame.attempt.source } },
          branchId: request.frame.branchId, graphDigest: request.frame.graphDigest, frameId: request.frame.frameId,
          renderGeneration: request.frame.renderGeneration, quality: request.frame.quality,
          contextManifestDigest: request.contextManifestDigest,
        },
        clauseIds: [row.clauseId], requestId: request.requestId,
        verdict: row.verdict, inspectedPartIds: parts, observation: row.observation,
      }));
      if (!admitted || admitted.channel !== 'semantic') return unavailable('invalid-request');
      evidence.push(admitted);
    }
    return Object.freeze({ code: 'admitted', evidence: Object.freeze(evidence) });
  } catch { return unavailable('invalid-reply'); }
}
