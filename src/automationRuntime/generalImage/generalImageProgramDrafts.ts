import { compareLayerProgramVerdicts } from '@/lib/automation/generalImage/reviewContract';
import type { GeneralImageProgramSession } from './generalImageProgramTask';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';

// What the task and follow-up controllers read of a program run between runs. Kept out of generalImageProgramTask.ts,
// which carries the whole layer-program engine and loads only when a run needs it: import only types from it here.

/**
 * Review is advisory to Keep, but a finished review outranks a pending one when retaining a draft. A picture this request
 * paid for comes before both: a run that stops or fails hands back what was bought, and the free drafts stay beside it.
 */
export function orderLayerProgramDrafts(
  session: GeneralImageProgramSession, candidates: readonly GeneralImageCandidate[], revision: number,
): GeneralImageCandidate[] {
  const reviewedVerdict = (candidate: GeneralImageCandidate) => {
    const draft = session.drafts?.get(candidate.pixels);
    return candidate.reviewRevision === revision && draft?.reviewed ? draft.verdict : null;
  };
  const bought = (candidate: GeneralImageCandidate) => {
    const program = candidate.reviewRevision === revision ? session.drafts?.get(candidate.pixels)?.program : undefined;
    return Number(program !== undefined && [...program.pre, ...program.post].some(layer => layer.kind === 'patch' && 'generative' in layer.source));
  };
  return candidates.filter(candidate => !candidate.localVariant && !session.drafts?.get(candidate.pixels)?.superseded).sort((a, b) => {
    const paidFirst = bought(b) - bought(a);
    if (paidFirst) return paidFirst;
    const first = reviewedVerdict(a), second = reviewedVerdict(b);
    if (first && second) {
      const preferred = session.bestReviewedDraft?.revision === revision ? session.bestReviewedDraft.candidateId : undefined;
      return Number(b.id === preferred) - Number(a.id === preferred) || compareLayerProgramVerdicts(first, second);
    }
    if (first || second) return first ? -1 : 1;
    return candidates.indexOf(b) - candidates.indexOf(a);
  });
}

export function restoreLayerProgramDraft(session: GeneralImageProgramSession, candidate: GeneralImageCandidate): Partial<GeneralImageTaskView> {
  const draft = session.drafts?.get(candidate.pixels);
  if (!draft) return {};
  const program = Object.freeze({ ...draft.program, steerEpoch: session.steerEpoch, attempts: session.program?.attempts ?? draft.program.attempts });
  session.program = program;
  session.groundedDraftLayerIds = draft.groundedLayerIds;
  session.recolorGoals = draft.recolorGoals;
  return {
    layerProgram: program,
    layerProgramVerdict: draft.verdict,
    requirements: Object.freeze(program.intent.map(item => {
      const met = candidate.metRequirementIds.includes(item.id);
      return Object.freeze({ id: item.id, text: item.say, status: met ? 'met' as const : 'open' as const, step: null, basis: met ? 'model' as const : null });
    })),
    incumbentCandidateId: candidate.id,
    groundingQuestion: null,
    // A follow-up that failed did not do what it took up: the restored draft brings back its own list.
    goalCoverage: draft.goalCoverage,
  };
}

/**
 * Follow-up wording that asks to repair the existing removal rather than edit something new. It never admits a
 * full-frame source: the flow sends at most one regional call on the existing removal layer's registered matte.
 */
export function requestsRemovalRepair(text: string): boolean {
  // The whole instruction must be the repair: no second clause, no other edit verb, no new object.
  const request = text.trim().replace(/[.!]+$/u, '').replace(/^please\s+/iu, '');
  return /^(?:preserve|restore|keep|match|rebuild|reconstruct)\s+(?:the\s+)?(?:surrounding|underlying)\s+(?:surface\s+)?(?:texture|grain|surface)$/iu.test(request)
    || /^(?:clean\s+up|fix|tidy\s+up)\s+(?:the\s+)?(?:removal|removed\s+area|leftovers?|residue|remnants?|traces?)(?:\s+(?:left\s+)?(?:behind|from\s+the\s+removal))?$/iu.test(request);
}
