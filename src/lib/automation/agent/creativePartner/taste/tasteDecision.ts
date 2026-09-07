import type { CreativeAssignmentDecisionV1, CreativeAssignmentInputContextV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentEvaluationV1, parseCreativeAssignmentInputContextV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';

export type TasteAnswerV1 = 'prefer-a' | 'prefer-b' | 'neither' | 'too-similar';
export interface TasteQuestionV1 {
  readonly decision: CreativeAssignmentDecisionV1;
  readonly context: CreativeAssignmentInputContextV1;
}
export interface TasteDecisionRecordV1 { readonly question: TasteQuestionV1; readonly answer: TasteAnswerV1 }
/** Private, ephemeral activity state; never contains or modifies the provider allowance. */
export interface TasteActivityV1 {
  readonly activityId: string;
  readonly favoriteBranchId: string;
  readonly answered: readonly TasteDecisionRecordV1[];
  readonly question: TasteQuestionV1 | null;
  readonly supersededDecisionIds: readonly string[];
  readonly widened: boolean;
  readonly status: 'ready' | 'awaiting-answer' | 'finished' | 'stopped';
}
export function createTasteActivityV1(activityId: string, favoriteBranchId: string): TasteActivityV1 | null {
  const identifier = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
  return identifier.test(activityId) && identifier.test(favoriteBranchId)
    ? Object.freeze({ activityId, favoriteBranchId, answered: Object.freeze([]), question: null,
      supersededDecisionIds: Object.freeze([]), widened: false, status: 'ready' }) : null;
}
export function tasteContextsMatchV1(left: CreativeAssignmentInputContextV1, right: CreativeAssignmentInputContextV1): boolean {
  return left.sourceDigest === right.sourceDigest && left.intentRevision === right.intentRevision
    && left.workEpoch === right.workEpoch && left.parentBranchId === right.parentBranchId && left.decisionId === right.decisionId;
}
/** Host supplies a screened pair. A question never authorizes a render or publication. */
export function offerTasteQuestionV1(state: TasteActivityV1, input: TasteQuestionV1): TasteActivityV1 | null {
  const context = parseCreativeAssignmentInputContextV1(input.context);
  const evaluation = parseCreativeAssignmentEvaluationV1({ disposition: 'ask', decision: input.decision, evidence: [] });
  if (!evaluation || evaluation.disposition !== 'ask') return null;
  const decision = evaluation.decision, attempt = decision.attempt;
  const firstAttempt = state.answered[0]?.question.decision.attempt;
  if (!context || attempt.origin !== 'local' || state.status !== 'ready' || state.answered.length >= 3
    || firstAttempt && (firstAttempt.sessionId !== attempt.sessionId || firstAttempt.assignmentId !== attempt.assignmentId
      || firstAttempt.source.sourceDigest !== attempt.source.sourceDigest)
    || decision.kind !== 'taste' || decision.delegatedResolutionAllowed || decision.branchIds.length !== 2
    || new Set(decision.branchIds).size !== 2 || context.decisionId !== decision.decisionId
    || context.sourceDigest !== attempt.source.sourceDigest || context.intentRevision !== attempt.intentRevision
    || context.workEpoch !== attempt.workEpoch || context.parentBranchId !== attempt.parentBranchId
    || state.answered.some(item => item.question.decision.decisionId === decision.decisionId)) return null;
  // Copy all nested input before retaining it, including the caller-owned branch list.
  const question: TasteQuestionV1 = Object.freeze({ context, decision: Object.freeze({ ...decision, attempt,
    branchIds: Object.freeze([...decision.branchIds]), clauseIds: Object.freeze([...decision.clauseIds]) }) });
  return Object.freeze({ ...state, question, status: 'awaiting-answer' });
}
export function answerTasteQuestionV1(state: TasteActivityV1, answer: TasteAnswerV1,
  current: CreativeAssignmentInputContextV1): TasteActivityV1 | null {
  const question = state.question;
  if (!question || state.status !== 'awaiting-answer' || state.answered.length >= 3
    || !['prefer-a', 'prefer-b', 'neither', 'too-similar'].includes(answer)
    || !tasteContextsMatchV1(question.context, current)) return null;
  const answered = Object.freeze([...state.answered, Object.freeze({ question, answer })]);
  const favoriteBranchId = answer === 'prefer-a' ? question.decision.branchIds[0]!
    : answer === 'prefer-b' ? question.decision.branchIds[1]! : state.favoriteBranchId;
  return Object.freeze({ ...state, favoriteBranchId, answered, question: null,
    status: answered.length === 3 || answer === 'too-similar' && state.widened ? 'finished' : 'ready' });
}
/** Called only to resolve the immediately preceding Too Similar answer; one widening per activity. */
export function widenTasteActivityV1(state: TasteActivityV1): TasteActivityV1 | null {
  return state.status === 'ready' && !state.widened && state.answered[state.answered.length - 1]?.answer === 'too-similar'
    ? Object.freeze({ ...state, widened: true }) : null;
}
export function finishTasteActivityV1(state: TasteActivityV1, stopped = false): TasteActivityV1 {
  return Object.freeze({ ...state, question: null, status: stopped ? 'stopped' : 'finished' });
}

/** A fresh probe starts from the earlier parent. Recorded answers and spent questions remain intact. */
export function revisitTasteDecisionV1(state: TasteActivityV1, decisionId: string):
  Readonly<{ activity: TasteActivityV1; baseBranchId: string; invalidatedBranchIds: readonly string[] }> | null {
  if (state.status === 'stopped' || state.status === 'finished' || state.answered.length >= 3
    || state.supersededDecisionIds.includes(decisionId)) return null;
  const index = state.answered.findIndex(record => record.question.decision.decisionId === decisionId);
  if (index < 0) return null;
  const baseBranchId = state.answered[index]!.question.context.parentBranchId;
  if (baseBranchId === null) return null;
  const dependents = state.answered.slice(index);
  const invalidatedBranchIds = [...new Set([...dependents.flatMap(record => record.question.decision.branchIds),
    ...(state.question?.decision.branchIds ?? [])])].filter(id => id !== baseBranchId);
  return Object.freeze({ baseBranchId, invalidatedBranchIds: Object.freeze(invalidatedBranchIds),
    activity: Object.freeze({ ...state, favoriteBranchId: baseBranchId, question: null, status: 'ready',
      supersededDecisionIds: Object.freeze([...new Set([...state.supersededDecisionIds,
        ...dependents.map(record => record.question.decision.decisionId)])]) }) });
}
