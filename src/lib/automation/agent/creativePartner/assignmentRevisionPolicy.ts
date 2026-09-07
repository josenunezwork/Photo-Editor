import type {
  CreativeAssignmentAllowanceV1, CreativeAssignmentAttemptV1, CreativeAssignmentBriefV1,
  CreativeAssignmentDecisionV1, CreativeAssignmentDraftV1, CreativeAssignmentEvaluationV1,
} from './assignmentTypes';
import { projectCreativeAssignmentEvidenceV1 } from './assignmentEvidence';
import { projectCreativeAssignmentCompletenessV1 } from './assignmentCompleteness';
import { canonicalCreativeAssignmentGraphV1 } from './assignmentCanonical';
import { parseCreativeAssignmentDraftV1 } from './assignmentValidation';

type EvidenceInput = Parameters<typeof projectCreativeAssignmentEvidenceV1>[0];
type RetainedInput = Omit<EvidenceInput, 'currentAttempt' | 'contextManifestDigest'>;
type SelectionInput = Readonly<{
  brief: CreativeAssignmentBriefV1;
  currentAttempt: CreativeAssignmentAttemptV1;
  candidates: readonly RetainedInput[];
  incumbentBranchId: string | null;
}>;

/** Checked candidates are compared by disclosed clause fulfillment, never an aesthetic score. */
export function selectCreativeAssignmentRetainedDraftV1(input: SelectionInput) {
  const invalid = input.candidates.length > 3
    || new Set(input.candidates.map(candidate => candidate.draft.branchId)).size !== input.candidates.length;
  const candidates = invalid ? [] : input.candidates.map(candidate => {
    const evidence = projectCreativeAssignmentEvidenceV1({ ...candidate, currentAttempt: input.currentAttempt,
      contextManifestDigest: input.brief.context?.manifestDigest ?? null });
    const completeness = projectCreativeAssignmentCompletenessV1(input.brief, evidence);
    const favorite = evidence.human.some(row => row.kind === 'selected' && row.clauseIds.length === 0);
    const rejected = evidence.human.some(row => (row.kind === 'rejected' || row.kind === 'veto') && row.clauseIds.length === 0);
    return Object.freeze({ draft: parseCreativeAssignmentDraftV1(candidate.draft) ?? candidate.draft, evidence, completeness, favorite, rejected });
  }).filter(candidate => candidate.evidence.status === 'checked' && !candidate.rejected);
  const incumbent = candidates.find(candidate => candidate.draft.branchId === input.incumbentBranchId) ?? candidates[0] ?? null;
  const favorites = candidates.filter(candidate => candidate.favorite);
  let selected = favorites.length === 1 ? favorites[0]! : incumbent;
  let needsChoice = favorites.length > 1;
  if (favorites.length === 0 && selected) {
    for (const candidate of candidates) {
      const held = selected.completeness.fulfilledClauseIds;
      const offered = candidate.completeness.fulfilledClauseIds;
      if (offered.length > held.length && held.every(id => offered.includes(id))) selected = candidate;
    }
    needsChoice = candidates.some(candidate => {
      const held = selected!.completeness.fulfilledClauseIds;
      const offered = candidate.completeness.fulfilledClauseIds;
      return offered.some(id => !held.includes(id)) && held.some(id => !offered.includes(id));
    });
  }
  return Object.freeze({
    status: selected ? needsChoice ? 'needs-choice' as const : 'selected' as const : 'unavailable' as const,
    selected,
    candidateBranchIds: Object.freeze(candidates.map(candidate => candidate.draft.branchId)),
  });
}

type StopReason = 'cancelled' | 'source-stale' | 'context-stale' | 'technical-failure'
  | 'essential-evidence-missing' | 'protection-conflict' | 'duplicate-render' | 'unhelpful-review'
  | 'revision-limit' | 'allowance-exhausted' | 'invalid-input';
type RevisionProposal = Readonly<{
  draft: CreativeAssignmentDraftV1;
  clauseId: string;
  evidenceIds: readonly string[];
  /** CP06's local capability admission; a typed graph alone is insufficient. */
  capability: 'admitted' | 'refused';
  protection: 'compatible' | 'conflict' | 'unavailable';
  expectedChange: 'semantic-support';
  /** Already-authored revision needs the final review; otherwise author plus final review. */
  remainingProviderRequests: 1 | 2;
  /** Only CP07’s exact unrendered dispatched-revision ticket may supply true. */
  alreadyCharged?: boolean;
}>;
type PolicyInput = SelectionInput & Readonly<{
  allowance: CreativeAssignmentAllowanceV1;
  now: number;
  decisionId: string;
  stopReason: 'cancelled' | 'source-stale' | 'context-stale' | 'technical-failure' | null;
  revision: RevisionProposal | null;
  attemptedGraphDigests: readonly string[];
  reviewHistory: readonly Readonly<{ clauseId: string; graphDigest: string; verdict: 'supports' | 'tradeoff' | 'uncertain' }>[];
  /** Exact admitted commit-anchor graph, supplied by the host, never a model claim. */
  unchangedFromGraphDigest: string | null;
}>;

function allowanceAvailable(allowance: CreativeAssignmentAllowanceV1, now: number, requests: number, alreadyCharged = false): boolean {
  const values = [now, allowance.requestsSpent, allowance.requestsLimit, allowance.modelAttemptsSpent,
    allowance.modelAttemptsLimit, allowance.automaticRevisionsSpent, allowance.automaticRevisionsLimit,
    allowance.activeMillisecondsSpent, allowance.activeMillisecondsLimit, allowance.expiresAt];
  return allowance.status === 'current' && allowance.allowanceId !== null
    && values.every(value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    && now < allowance.expiresAt! && requests >= 1 && requests <= 2
    && allowance.requestsSpent + requests <= Math.min(6, allowance.requestsLimit)
    && allowance.modelAttemptsSpent < Math.min(3, allowance.modelAttemptsLimit)
    && (alreadyCharged
      ? allowance.automaticRevisionsSpent === 1 && allowance.automaticRevisionsLimit >= 1
      : allowance.automaticRevisionsSpent < Math.min(1, allowance.automaticRevisionsLimit))
    && allowance.activeMillisecondsSpent < Math.min(120_000, allowance.activeMillisecondsLimit);
}

function protectionMatches(a: CreativeAssignmentDraftV1, b: CreativeAssignmentDraftV1): boolean {
  const left = a.graph.protection, right = b.graph.protection;
  return left === null ? right === null : right !== null && left.regionId === right.regionId
    && left.referenceBranchId === right.referenceBranchId && left.referenceFrameId === right.referenceFrameId
    && left.referenceGraphDigest === right.referenceGraphDigest;
}

/**
 * An inert recommendation only. CP03 applies cadence/currentness and CP07 alone admits/spends.
 * There is deliberately no Keep, dispatch, grant, clock read, refund or history callback here.
 */
export function decideCreativeAssignmentRevisionV1(input: PolicyInput) {
  const retained = selectCreativeAssignmentRetainedDraftV1(input);
  const selected = input.stopReason === 'source-stale' || input.stopReason === 'context-stale' ? null : retained.selected;
  const evidence = selected?.evidence.evidence ?? Object.freeze([]);
  const completeness = selected?.completeness ?? projectCreativeAssignmentCompletenessV1(input.brief, null);
  const branchId = selected?.draft.branchId ?? null;
  const clauseIds = completeness.unresolvedRequiredClauseIds;
  const finish = (evaluation: CreativeAssignmentEvaluationV1, reason: StopReason | 'supported' | 'partial' | 'no-change' | 'decision' | 'revision') =>
    Object.freeze({ evaluation: Object.freeze(evaluation), reason, completeness, bestBranchId: branchId });
  const stop = (reason: StopReason) => finish({ disposition: 'stop', branchId, clauseIds, evidence }, reason);
  const ask = (kind: CreativeAssignmentDecisionV1['kind'], ids: readonly string[]) => finish({
    disposition: 'ask', evidence,
    decision: Object.freeze({ decisionId: input.decisionId, kind,
      attempt: Object.freeze({ ...input.currentAttempt, source: Object.freeze({ ...input.currentAttempt.source }) }),
      branchIds: retained.candidateBranchIds, clauseIds: ids, delegatedResolutionAllowed: kind === 'taste' }),
  }, 'decision');
  if (input.stopReason) return stop(input.stopReason);
  if (!selected) return stop('essential-evidence-missing');
  if (completeness?.status === 'unevaluated') return stop('essential-evidence-missing');
  const conflicts = completeness.clauses.filter(clause => clause.reason === 'constraint-conflict').map(clause => clause.clauseId);
  if (conflicts.length > 0) return ask('constraint', conflicts);
  if (retained.status === 'needs-choice') return ask('taste', clauseIds);
  if (input.unchangedFromGraphDigest !== null && input.unchangedFromGraphDigest === selected.draft.graphDigest) {
    return finish({ disposition: 'no-change', branchId, clauseIds, evidence }, 'no-change');
  }
  const revision = input.revision;
  if (!revision) {
    const target = input.brief.clauses.find(clause => clause.required && clauseIds.includes(clause.clauseId)
      && (clause.support === 'needs-target' || clause.support === 'needs-clarification'));
    if (target) return ask(target.support === 'needs-target' ? 'target' : 'clarification', [target.clauseId]);
    const missingReview = completeness?.clauses.some(clause => clause.required
      && clause.reason === 'semantic-review-missing');
    if (missingReview) return stop('essential-evidence-missing');
    return finish({ disposition: 'present', branchId, clauseIds, evidence }, completeness?.status === 'partial' ? 'partial' : 'supported');
  }
  if (input.allowance.automaticRevisionsSpent >= 1
    && !(revision.alreadyCharged === true && input.allowance.automaticRevisionsSpent === 1)) return stop('revision-limit');
  if (revision.alreadyCharged === true && revision.remainingProviderRequests !== 1) return stop('invalid-input');
  if (!allowanceAvailable(input.allowance, input.now, revision.remainingProviderRequests, revision.alreadyCharged === true)) return stop('allowance-exhausted');
  if (revision.protection !== 'compatible' || !protectionMatches(selected.draft, revision.draft)) return stop('protection-conflict');
  const proposedGraph = canonicalCreativeAssignmentGraphV1(revision.draft.graph);
  const parsedRevision = parseCreativeAssignmentDraftV1(revision.draft);
  if (!parsedRevision || proposedGraph === null) return stop('invalid-input');
  if (input.attemptedGraphDigests.includes(revision.draft.graphDigest)
    || input.candidates.some(candidate => candidate.draft.graphDigest === revision.draft.graphDigest
      || canonicalCreativeAssignmentGraphV1(candidate.draft.graph) === proposedGraph)) return stop('duplicate-render');
  const clause = input.brief.clauses.find(item => item.clauseId === revision.clauseId);
  const assessment = completeness?.clauses.find(item => item.clauseId === revision.clauseId);
  if (!clause || clause.support !== 'executable' || assessment?.fulfilled || revision.capability !== 'admitted'
    || revision.draft.assignmentId !== input.currentAttempt.assignmentId
    || revision.draft.intentRevision !== input.currentAttempt.intentRevision
    || revision.draft.sourceDigest !== selected.draft.sourceDigest
    || revision.draft.graph.sourceDigest !== revision.draft.sourceDigest
    || revision.draft.parentBranchId !== selected.draft.branchId || !revision.draft.graphDigest
    || revision.evidenceIds.length === 0 || new Set(revision.evidenceIds).size !== revision.evidenceIds.length) return stop('invalid-input');
  const reasons = evidence.filter(row => revision.evidenceIds.includes(row.evidenceId) && row.clauseIds.includes(clause.clauseId));
  if (revision.expectedChange !== 'semantic-support' || reasons.length !== revision.evidenceIds.length
    || reasons.some(row => row.channel !== 'semantic' || row.verdict === 'supports')) return stop('unhelpful-review');
  if (reasons.some(row => row.channel === 'semantic' && input.reviewHistory.some(prior =>
    prior.clauseId === clause.clauseId && prior.graphDigest !== selected.draft.graphDigest && prior.verdict === row.verdict))) return stop('unhelpful-review');
  return finish({ disposition: 'revise', branchId: selected.draft.branchId,
    clauseIds: Object.freeze([clause.clauseId]), graph: parsedRevision.graph, evidence }, 'revision');
}

/** Non-spending preflight before CP07 authors a revision. No candidate graph is invented here. */
export function seekCreativeAssignmentRevisionV1(input: Omit<PolicyInput, 'revision'>) {
  const stopped = () => Object.freeze({ code: 'retain' as const });
  if (input.currentAttempt.origin !== 'model' || input.stopReason
    || !allowanceAvailable(input.allowance, input.now, 2)) return stopped();
  const selection = selectCreativeAssignmentRetainedDraftV1(input);
  const held = selection.selected;
  if (selection.status !== 'selected' || !held || held.favorite
    || input.unchangedFromGraphDigest === held.draft.graphDigest
    || held.completeness.status !== 'partial'
    || held.completeness.unresolvedRequiredClauseIds.length !== 1) return stopped();
  const clauseId = held.completeness.unresolvedRequiredClauseIds[0]!;
  const clause = input.brief.clauses.find(row => row.clauseId === clauseId);
  const assessment = held.completeness.clauses.find(row => row.clauseId === clauseId);
  if (!clause || clause.acceptanceMethod !== 'semantic-advisory' || clause.support !== 'executable'
    || clause.operation === null
    || (assessment?.reason !== 'semantic-tradeoff' && assessment?.reason !== 'semantic-uncertain')
    || clause.dependsOn.some(id => !held.completeness.fulfilledClauseIds.includes(id))
    || clause.conflictsWith.some(id => held.completeness.fulfilledClauseIds.includes(id))) return stopped();
  const observations = held.evidence.semantic.filter(row => row.clauseIds.includes(clauseId));
  if (observations.length !== 1 || observations[0]!.verdict === 'supports'
    || input.reviewHistory.some(prior => prior.clauseId === clauseId
      && prior.graphDigest !== held.draft.graphDigest && prior.verdict === observations[0]!.verdict)) return stopped();
  return Object.freeze({ code: 'seek-revision' as const, branchId: held.draft.branchId, clauseId,
    evidenceIds: Object.freeze(observations.map(row => row.evidenceId)) });
}
