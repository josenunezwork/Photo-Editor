import { describe, expect, it } from 'vitest';
import { nextProposalStep, PROPOSAL_MAX_SIZING_FIXES, PROPOSAL_MAX_SUBSTITUTES, type ProposalStepInputs } from './catalogueLookProposalSteps';

const fresh: ProposalStepInputs = {
  view: 'samples', choosingSizeGroup: false, canTry: true, samplesChecked: true, brandMarksReady: true, tooFewPassed: false,
  tried: false, trying: false, sampleCount: 3, trialCount: 0, previousCount: 0, passedCount: 0, sizingFix: false,
  failedRefId: null, substituteId: null, substituteChecking: false, sizingFixesUsed: 0, substitutesUsed: 0,
};
const tried: ProposalStepInputs = { ...fresh, view: 'proof', tried: true, trialCount: 3 };

describe('nextProposalStep', () => {
  it.each<[string, Partial<ProposalStepInputs>, string]>([
    ['answers the size question with the dialog’s one-size default', { choosingSizeGroup: true }, 'choose-size'],
    ['waits for the sample checks so the margin is measured', { samplesChecked: false }, 'wait'],
    ['waits for the logo pass', { brandMarksReady: false }, 'wait'],
    ['waits for a valid set of samples', { canTry: false }, 'wait'],
    ['says when too few photos can be samples', { tooFewPassed: true }, 'stuck'],
    ['tries the default look once everything is in', {}, 'try'],
  ])('before trying: %s', (_name, change, kind) => {
    expect(nextProposalStep({ ...fresh, ...change }).kind).toBe(kind);
  });

  it.each<[string, Partial<ProposalStepInputs>, string]>([
    ['waits while a trial runs', { trying: true }, 'wait'],
    ['waits until every sample has a result', { trialCount: 2 }, 'wait'],
    ['is ready when all three pass', { passedCount: 3 }, 'ready'],
    ['widens the margin before swapping samples', { sizingFix: true, failedRefId: 'a', substituteId: 'd' }, 'sizing-fix'],
    ['widens the margin once only', { sizingFix: true, sizingFixesUsed: PROPOSAL_MAX_SIZING_FIXES, passedCount: 3 }, 'ready'],
    ['tries samples left on the previous settings', { previousCount: 1, passedCount: 2 }, 'try-remaining'],
    ['replaces a failed sample with a checked one', { passedCount: 2, failedRefId: 'b', substituteId: 'd' }, 'substitute'],
    ['waits for a replacement still being checked', { passedCount: 2, failedRefId: 'b', substituteChecking: true }, 'wait'],
    ['stops replacing at the cap and says so', { passedCount: 2, failedRefId: 'b', substituteId: 'd', substitutesUsed: PROPOSAL_MAX_SUBSTITUTES }, 'stuck'],
    ['leaves a failed fourth sample out when three pass and no replacement is checked', { sampleCount: 4, trialCount: 4, passedCount: 3, failedRefId: 'b' }, 'ready'],
    ['proves on three when no replacement is left', { sampleCount: 4, trialCount: 4, passedCount: 3, failedRefId: 'b', substitutesUsed: PROPOSAL_MAX_SUBSTITUTES }, 'ready'],
  ])('after trying: %s', (_name, change, kind) => {
    expect(nextProposalStep({ ...tried, ...change }).kind).toBe(kind);
  });

  it.each<[string, Partial<ProposalStepInputs>, string]>([
    ['waits while a change is tried', { adjusted: true, stale: true, trying: true, passedCount: 3 }, 'wait'],
    ['never offers samples tried with other settings than the ones shown', { adjusted: true, stale: true, passedCount: 3 }, 'stuck'],
    ['is ready once the change passes on all three', { adjusted: true, passedCount: 3 }, 'ready'],
    ['does not widen the margin back over the person\'s change', { adjusted: true, sizingFix: true, passedCount: 2, failedRefId: 'a', substituteId: 'd' }, 'stuck'],
    ['does not swap samples after the person\'s change', { adjusted: true, passedCount: 2, failedRefId: 'b', substituteId: 'd' }, 'stuck'],
  ])('after a chip change: %s', (_name, change, kind) => {
    expect(nextProposalStep({ ...tried, ...change }).kind).toBe(kind);
  });

  it('says a change that could not be tried apart from samples that failed', () => {
    expect(nextProposalStep({ ...tried, adjusted: true, stale: true, passedCount: 3 })).toEqual({ kind: 'stuck', reason: 'not-tried' });
    expect(nextProposalStep({ ...tried, adjusted: true, passedCount: 2, failedRefId: 'b' })).toEqual({ kind: 'stuck', reason: 'failed-samples' });
  });

  it('names the sample and its replacement', () => {
    expect(nextProposalStep({ ...tried, passedCount: 2, failedRefId: 'b', substituteId: 'd' })).toEqual({ kind: 'substitute', refId: 'b', replacementId: 'd' });
  });
});
