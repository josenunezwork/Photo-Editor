import { freezeDto, readDenseDataArray, readExactDataRecord } from '@/lib/automation/agent/trust/agentAuthorityProfile';
import type { CreativeAssignmentAllowanceV1, CreativeAssignmentAttemptV1, CreativeAssignmentEvidenceV1, CreativeAssignmentFrameV1 } from './assignmentTypes';
import { creativeAssignmentFrameMatchesWorkV1 } from './assignmentEvidence';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentEvidenceV1 } from './assignmentValidation';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { CreativeAssignmentStagePortsV1 } from './assignmentPorts';
import { creativePartnerSubmittedClausesV1, creativePartnerSubmittedTextV1, type CreativePartnerSemanticTransportResultV1 } from './providerStageComposition';
import { decideCreativeAssignmentRevisionV1 } from './assignmentRevisionPolicy';

/** CP07 projects an already-dispatched exact request here; this shape conveys no permission. */
type ReviewRequest = Readonly<{
  requestId: string;
  frame: CreativeAssignmentFrameV1;
  contextManifestDigest: string | null;
  clauseIds: readonly string[];
  imageParts: readonly Readonly<{
    partId: string; role: 'reference' | 'candidate'; branchId: string | null; frameId: string | null; digest: string;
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
      || request.imageParts.some(part => !identifier(part.partId)
        || (part.branchId !== null && !identifier(part.branchId))
        || (part.frameId !== null && !identifier(part.frameId)) || !identifier(part.digest)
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

type EvaluateRequest = Parameters<CreativeAssignmentStagePortsV1['evaluate']>[0];
type EvaluateResult = Awaited<ReturnType<CreativeAssignmentStagePortsV1['evaluate']>>;

function sameData(a: unknown, b: unknown): boolean {
  return canonicalStableJson(a, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)
    === canonicalStableJson(b, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
}

/**
 * CP19's pure model-stage composition. CP07 supplies its retained dispatched descriptor;
 * the native host supplies the actual frame/proof. Neither a reply nor an image descriptor
 * supplies native proof or a render generation. A review cannot author a revision graph:
 * CP03 separately seeks one through CP07 and applies the bounded revision policy.
 */
export async function evaluateCreativeAssignmentModelV1(request: EvaluateRequest,
  semantic: CreativePartnerSemanticTransportResultV1, allowance: CreativeAssignmentAllowanceV1): Promise<EvaluateResult> {
  // `.codex/cp1-ask-experience.md` § 5 / R109: the brief also lists clauses carried in from earlier
  // submissions. This review is
  // about the work this submission asked for, so the subset the request was dispatched with is the
  // subset the review may settle and the subset that decides this evaluation. R112: that subset is
  // the one the interpretation stated — not the brief minus its carried-unmet ids, which kept every
  // carried clause the workflow had already executed and was bounded by nothing.
  const submitted = creativePartnerSubmittedClausesV1(request);
  let admitted: readonly SemanticEvidence[] = [];
  try {
    if (semantic.code === 'received') {
      const sent = semantic.request;
      const before = sent.images[0], after = sent.images[1];
      if (sent.version === 'creative-partner-provider-request-v1' && sent.purpose === 'review'
        && sameData(sent.attempt, request.attempt) && sameData(request.frame.attempt, request.attempt)
        && sent.graphDigest === request.frame.graphDigest && sent.frameId === request.frame.frameId
        && request.frame.branchId === request.draft.branchId && request.frame.graphDigest === request.draft.graphDigest
        && sameData(sent.context, request.brief.context) && sameData(sent.scope, request.scope)
        // CP1 §5: `originalText` is the assignment's first request, kept as history. A correction
        // dispatches its own wording, so correlate against the words this submission sent.
        && sent.text === creativePartnerSubmittedTextV1(request)
        && sameData(sent.clauses, submitted.map(clause => ({ clauseId: clause.clauseId, text: clause.wording })))
        && sent.images.length === 2 && before?.role === 'reference' && after?.role === 'derived'
        && before.source.sourceDigest === request.draft.sourceDigest
        && before.source.documentId === request.attempt.source.documentId
        && before.source.width === request.attempt.source.width && before.source.height === request.attempt.source.height
        && sameData(after.source, request.attempt.source)
        && after.branchId === request.frame.branchId && after.frameId === request.frame.frameId) {
        const result = admitCreativeAssignmentSemanticReviewV1({ requestId: sent.requestId, frame: request.frame,
          contextManifestDigest: request.brief.context?.manifestDigest ?? null,
          clauseIds: submitted.map(clause => clause.clauseId), imageParts: [
            { partId: before.partId, role: 'reference', branchId: before.branchId, frameId: before.frameId, digest: before.digest },
            { partId: after.partId, role: 'candidate', branchId: after.branchId, frameId: after.frameId, digest: after.digest },
          ] }, semantic.reply, { attempt: request.attempt, contextManifestDigest: request.brief.context?.manifestDigest ?? null });
        if (result.code === 'admitted') admitted = result.evidence;
      }
    }
  } catch { /* An invalid descriptor leaves semantic review unavailable; native facts remain separate. */ }
  // R70: a carried clause stays listed and stays unmet, but it is not work this submission left
  // behind. It may not raise its own question here, withhold this result as evidence essential to a
  // review nobody asked for, or crowd out this submission's clauses in the disclosed outcome. The
  // brief keeps every clause and the runtime still assesses all of them; only the decision narrows.
  const result = decideCreativeAssignmentRevisionV1({ brief: Object.freeze({ ...request.brief, clauses: submitted }), currentAttempt: request.attempt,
    candidates: [{ draft: request.draft, frame: request.frame,
      evidence: [...request.evidence.filter(row => row.channel !== 'semantic'), ...admitted] }],
    incumbentBranchId: request.draft.branchId, allowance,
    // No revision is proposed by a review, so the clock/cap branch is unreachable here.
    now: 0, decisionId: request.attempt.attemptId, stopReason: null, revision: null,
    attemptedGraphDigests: [], reviewHistory: [], unchangedFromGraphDigest: null });
  return Object.freeze({ code: 'evaluated', evaluation: result.evaluation });
}
