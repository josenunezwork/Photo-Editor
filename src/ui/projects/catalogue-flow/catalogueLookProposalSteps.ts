/**
 * What the suggested look does next, decided from the authoring state alone. The page drives the same authoring
 * hook the Make These Consistent dialog uses and takes, on the person's behalf, only the steps the dialog offers as
 * its own primary buttons: Use One Size, Continue, Try on Samples, Use a wider margin, Try Remaining Samples and
 * Try "…" Instead. Each automatic repair has a cap, so a look that cannot pass is shown honestly instead of looping.
 */
export const PROPOSAL_MAX_SUBSTITUTES = 2;
/** While fewer than three samples pass, the good photos of a project may still be ahead: this many are swapped in to find them. */
export const PROPOSAL_MAX_SEARCH = 8;
export const PROPOSAL_MAX_SIZING_FIXES = 1;

export interface ProposalStepInputs {
  readonly view: 'samples' | 'request' | 'proof';
  readonly choosingSizeGroup: boolean;
  /** The chosen samples form a valid set of three to five (the dialog's Continue). */
  readonly canTry: boolean;
  /** Every chosen sample has its subject check, so the measured margin is final. */
  readonly samplesChecked: boolean;
  readonly brandMarksReady: boolean;
  readonly tooFewPassed: boolean;
  readonly tried: boolean;
  readonly trying: boolean;
  readonly sampleCount: number;
  readonly trialCount: number;
  /** Samples whose result came from settings that have since changed. */
  readonly previousCount: number;
  readonly passedCount: number;
  readonly sizingFix: boolean;
  /** The first suggested sample that failed, and the checked photo that would replace it. */
  readonly failedRefId: string | null;
  readonly substituteId: string | null;
  /** A replacement is still being checked: wait for it rather than give up. */
  readonly substituteChecking: boolean;
  readonly sizingFixesUsed: number;
  readonly substitutesUsed: number;
  /** The person changed the look with the chips: no more automatic repairs, which would undo their choice. */
  readonly adjusted?: boolean;
  /** The trial on screen was made with other settings than the ones shown (a change not yet tried). */
  readonly stale?: boolean;
  /** Samples of the last try waited for the look model: it is still not here and the card asks for it, or it has come since. */
  readonly missedModel?: 'asking' | 'here';
}

export type ProposalStep =
  | { readonly kind: 'wait' }
  | { readonly kind: 'choose-size' }
  | { readonly kind: 'try' }
  | { readonly kind: 'try-with-model' }
  | { readonly kind: 'sizing-fix' }
  | { readonly kind: 'try-remaining' }
  | { readonly kind: 'substitute'; readonly refId: string; readonly replacementId: string }
  | { readonly kind: 'ready' }
  | { readonly kind: 'stuck'; readonly reason: 'too-few' | 'failed-samples' | 'not-tried' };

export function nextProposalStep(input: ProposalStepInputs): ProposalStep {
  if (!input.tried) {
    if (input.choosingSizeGroup) return { kind: 'choose-size' };
    if (input.tooFewPassed) return { kind: 'stuck', reason: 'too-few' };
    // The margin is measured from the samples' framing and the logo pass decides Remove; both must be in first.
    return input.canTry && input.samplesChecked && input.brandMarksReady ? { kind: 'try' } : { kind: 'wait' };
  }
  if (input.trying) return { kind: 'wait' };
  // Such a sample says nothing about the look yet, so nothing is swapped or widened for it.
  if (input.missedModel) return { kind: input.missedModel === 'here' ? 'try-with-model' : 'wait' };
  // Never offer a look whose samples were tried with other settings than the ones the line names.
  if (input.adjusted && input.stale) return { kind: 'stuck', reason: 'not-tried' };
  if (input.view !== 'proof' || input.trialCount < input.sampleCount) return { kind: 'wait' };
  // A margin that would enlarge a product fails every sample alike; fix it before swapping samples.
  if (!input.adjusted && input.sizingFix && input.sizingFixesUsed < PROPOSAL_MAX_SIZING_FIXES) return { kind: 'sizing-fix' };
  if (input.previousCount > 0) return { kind: 'try-remaining' };
  if (input.passedCount >= 3 && input.passedCount === input.sampleCount) return { kind: 'ready' };
  if (!input.adjusted && input.failedRefId && input.substitutesUsed < (input.passedCount >= 3 ? PROPOSAL_MAX_SUBSTITUTES : PROPOSAL_MAX_SEARCH)) {
    if (input.substituteId) return { kind: 'substitute', refId: input.failedRefId, replacementId: input.substituteId };
    if (input.substituteChecking) return { kind: 'wait' };
  }
  return input.passedCount >= 3 ? { kind: 'ready' } : { kind: 'stuck', reason: 'failed-samples' };
}
