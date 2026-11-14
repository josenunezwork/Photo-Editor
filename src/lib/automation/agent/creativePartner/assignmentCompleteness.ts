import type { CreativeAssignmentAssessmentV1, CreativeAssignmentBriefV1 } from './assignmentTypes';
import type { projectCreativeAssignmentEvidenceV1 } from './assignmentEvidence';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1 } from './assignmentValidation';

type Projection = ReturnType<typeof projectCreativeAssignmentEvidenceV1>;
type ClauseReason = 'supported' | 'unsupported' | 'needs-target' | 'needs-clarification' | 'guided'
  | 'native-evidence-missing' | 'native-evidence-failed' | 'semantic-review-missing'
  | 'semantic-tradeoff' | 'semantic-uncertain' | 'human-judgment-required' | 'human-concern'
  | 'dependency-unmet' | 'constraint-conflict' | 'context-changed' | 'invalid-brief';

const PROVEN_ASSESSMENTS: ReadonlySet<CreativeAssignmentAssessmentV1> = new Set(['mechanically-verified', 'visually-supported', 'human-confirmed']);

/**
 * A partial draft may be published only when the supported subset it would publish is itself
 * exhaustively proven: every executable clause carries a current fulfilled disposition, and what
 * remains unserved is work this workflow could not execute. It stays Partial Draft after Keep —
 * this predicate authorises reviewing the proven subset, never upgrading the unserved remainder.
 */
export function creativeAssignmentPartialPublicationSupportedV1(brief: CreativeAssignmentBriefV1): boolean {
  const executable = brief.clauses.filter(clause => clause.support === 'executable');
  return executable.length > 0
    && executable.every(clause => PROVEN_ASSESSMENTS.has(clause.assessment))
    && brief.clauses.some(clause => !PROVEN_ASSESSMENTS.has(clause.assessment));
}

/** Every clause is projected afresh; incoming assessment or publication status is never success evidence. */
export function projectCreativeAssignmentCompletenessV1(brief: CreativeAssignmentBriefV1, evidence: Projection | null) {
  const known = new Set(brief.clauses.map(clause => clause.clauseId));
  const cycle = (id: string, path: readonly string[]): boolean => path.includes(id)
    || (brief.clauses.find(clause => clause.clauseId === id)?.dependsOn.some(next => cycle(next, [...path, id])) ?? false);
  // The list bound is the parser's (sixteen: eight current plus eight carried), never the
  // per-submission eight — refusing to project a legitimate brief would erase proof it has (R111).
  const invalid = brief.clauses.length === 0 || brief.clauses.length > CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1 || known.size !== brief.clauses.length
    || (evidence !== null && (brief.assignmentId !== evidence.assignmentId || brief.intentRevision !== evidence.intentRevision))
    || brief.clauses.some(clause => clause.dependsOn.some(id => !known.has(id) || id === clause.clauseId)
      || clause.conflictsWith.some(id => !known.has(id) || id === clause.clauseId))
    || brief.clauses.some(clause => cycle(clause.clauseId, []));
  const contextChanged = evidence !== null && (brief.context?.manifestDigest ?? null) !== evidence.contextManifestDigest;
  const rows = brief.clauses.map(clause => {
    const absentVignette = clause.operation?.kind === 'vignette' && clause.operation.vignettePermille === 0
      && clause.scope.kind === 'whole-photo' && evidence !== null
      && !evidence.operations.some(operation => operation.kind === 'vignette' && operation.scope.kind === 'whole-photo');
    const operationMatched = absentVignette || clause.operation !== null && evidence?.operations.some(operation => {
      const { instanceId: _instanceId, scope, ...value } = operation;
      return scope.kind === clause.scope.kind && (scope.kind !== 'region'
        || clause.scope.kind === 'region' && scope.regionId === clause.scope.regionId)
        && canonicalStableJson(value, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)
          === canonicalStableJson(clause.operation, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
    }) === true;
    // Zero vignette is identity, so exact whole-photo absence also proves its removal.
    // Native hosts prove graph content, not natural language. A closed mechanical clause may
    // be linked to that proof only by exact operation+scope matching in the proved graph.
    const mechanical = evidence?.mechanical.filter(row => row.clauseIds.includes(clause.clauseId)
      || operationMatched && (row.kind === 'whole-photo-exact' || row.kind === 'native-operations')) ?? [];
    const semantic = evidence?.semantic.filter(row => row.clauseIds.includes(clause.clauseId)) ?? [];
    const human = evidence?.human.filter(row => row.clauseIds.includes(clause.clauseId)) ?? [];
    let assessment: CreativeAssignmentAssessmentV1 = 'unattempted';
    let fulfilled = false;
    let reason: ClauseReason = 'native-evidence-missing';
    if (invalid) reason = 'invalid-brief';
    else if (contextChanged) reason = 'context-changed';
    else if (clause.support !== 'executable' && clause.support !== 'already-satisfied') {
      assessment = 'unserved';
      reason = clause.support;
    } else if (evidence?.status !== 'checked') {
      assessment = evidence?.status === 'failed' ? 'contradicted' : 'unattempted';
      reason = evidence?.status === 'failed' ? 'native-evidence-failed' : 'native-evidence-missing';
    } else if (human.some(row => row.kind !== 'selected')) {
      assessment = human.some(row => row.kind === 'rejected' || row.kind === 'veto') ? 'contradicted' : 'needs-human-judgment';
      reason = 'human-concern';
    } else if (clause.acceptanceMethod === 'mechanical') {
      fulfilled = operationMatched && mechanical.some(row => row.status === 'proven');
      assessment = fulfilled ? 'mechanically-verified' : 'unattempted';
      reason = fulfilled ? 'supported' : 'native-evidence-missing';
    } else if (clause.acceptanceMethod === 'human') {
      fulfilled = human.some(row => row.kind === 'selected');
      assessment = fulfilled ? 'human-confirmed' : 'needs-human-judgment';
      reason = fulfilled ? 'supported' : 'human-judgment-required';
    } else if (semantic.length === 1 && semantic[0]!.verdict === 'supports') {
      fulfilled = true;
      assessment = 'visually-supported';
      reason = 'supported';
    } else {
      assessment = 'needs-human-judgment';
      reason = semantic.some(row => row.verdict === 'tradeoff') ? 'semantic-tradeoff'
        : semantic.length > 0 ? 'semantic-uncertain' : 'semantic-review-missing';
    }
    return {
      clauseId: clause.clauseId, required: clause.required, support: clause.support,
      acceptanceMethod: clause.acceptanceMethod, assessment, fulfilled, reason: reason as ClauseReason,
      evidenceIds: Object.freeze([...mechanical, ...semantic, ...human].map(row => row.evidenceId)),
    };
  });
  const conflicting = new Set<string>();
  for (const clause of brief.clauses) {
    if (!rows.find(row => row.clauseId === clause.clauseId)?.fulfilled) continue;
    for (const other of clause.conflictsWith) {
      if (rows.find(row => row.clauseId === other)?.fulfilled) { conflicting.add(clause.clauseId); conflicting.add(other); }
    }
  }
  for (const row of rows) {
    if (conflicting.has(row.clauseId)) {
      row.fulfilled = false;
      row.assessment = 'needs-human-judgment';
      row.reason = 'constraint-conflict';
    }
  }
  // Dependencies are conjunctive. Iterate to a fixed point, preserving rows for cycles and chains.
  for (let pass = 0; pass < rows.length; pass += 1) {
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index]!;
      if (row.fulfilled && brief.clauses[index]!.dependsOn.some(id => !rows.find(item => item.clauseId === id)?.fulfilled)) {
        row.fulfilled = false;
        row.assessment = 'unserved';
        row.reason = 'dependency-unmet';
      }
    }
  }
  const unresolved = rows.filter(row => row.required && !row.fulfilled).map(row => row.clauseId);
  const status = invalid || contextChanged || evidence?.status !== 'checked' ? 'unevaluated' as const
    : unresolved.length > 0 ? 'partial' as const : 'supported' as const;
  return Object.freeze({
    status,
    branchId: evidence?.branchId ?? null,
    frameId: evidence?.frameId ?? null,
    clauses: Object.freeze(rows.map(row => Object.freeze(row))),
    unresolvedRequiredClauseIds: Object.freeze(unresolved),
    // Kept is an independent host fact, not an input that can upgrade these dispositions.
    fulfilledClauseIds: Object.freeze(rows.filter(row => row.fulfilled).map(row => row.clauseId)),
  });
}
