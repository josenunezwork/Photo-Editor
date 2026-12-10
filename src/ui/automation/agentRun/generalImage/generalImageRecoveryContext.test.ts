import { GENERAL_IMAGE_QUALITY_REVIEW_COPY as QUALITY_COPY } from '@/automationRuntime/generalImage/generalImageQualityReviewCopy';
import { GENERAL_IMAGE_SERVICE_FAILURE_COPY } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_FAILURE_CAUSE_COPY, GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN, GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';
import { describe, expect, it } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MODEL_REFUSAL_CAUSES } from '@/lib/automation/generalImage/errors';
import { currentGeneralImageWorkingResult, generalImageRecoveryReview, generalImageFailureCause, generalImageNothingDelivered, generalImagePresentedPhase, generalImageRecoveryGuidance, generalImageRetryHelps, generalImageStartOverLoses, isCurrentGeneralImageReview } from './generalImageRecoveryContext';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_ROUTING_COPY } from '@/automationRuntime/generalImage/generalImageModelRoutingCopy';

// These helpers read only the candidate evidence and current intent fields below.
const candidate = { id: 'incumbent', hardChecks: 'passed', review: 'accepted', reviewRevision: 3 } as GeneralImageCandidate;
const view = { incumbentCandidateId: candidate.id, candidates: [candidate], intentRevision: 3, pendingDirection: null } as unknown as GeneralImageTaskView;

describe('current General Image recovery evidence', () => {
  it('reports an interrupted review as stopped rather than pending', () => {
    expect(generalImageRecoveryReview({ ...candidate, review: 'unreviewed', reviewRevision: null, reviewSummary: QUALITY_COPY.stopped }, { ...view, phase: 'stopped' })).toBe(QUALITY_COPY.stopped);
  });

  it('requires a matching designated incumbent and current hard-check-passed acceptance', () => {
    expect(currentGeneralImageWorkingResult(view)).toBe(candidate);
    expect(currentGeneralImageWorkingResult({ ...view, incumbentCandidateId: 'missing' })).toBeNull();
    expect(currentGeneralImageWorkingResult({ ...view, intentRevision: 4 })).toBeNull();
    expect(currentGeneralImageWorkingResult({ ...view, pendingDirection: { text: 'Revise lettering', queuedAt: 1 } })).toBeNull();
    expect(currentGeneralImageWorkingResult({ ...view, candidates: [{ ...candidate, hardChecks: 'failed' }] })).toBeNull();
  });

  it('does not convert a rejected or unreviewed candidate into a working result', () => {
    for (const review of ['pending', 'unreviewed', 'revise', 'rejected'] as const) {
      expect(isCurrentGeneralImageReview({ ...candidate, review }, view)).toBe(false);
    }
  });
});

const recoveryView = { ...view, phase: 'failed', notice: null, modelCalls: 0, modelCostMicros: 0, modelAllowanceMicros: 100 } as GeneralImageTaskView;

describe('closed host recovery guidance', () => {
  it.each([
    ['stopped', COPY.guidance.stopped], ['expired', COPY.guidance.expired],
    ['needs-input', COPY.guidance.needsInput], ['unsupported', COPY.guidance.unsupported],
    ['failed', COPY.guidance.failedFresh], ['partial', COPY.guidance.incomplete],
  ] as const)('uses the host %s phase', (phase, expected) => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase })).toBe(expected);
  });

  it('names Try Again for a failed request only when the panel offers it', () => {
    expect(generalImageRecoveryGuidance(recoveryView, true)).toBe(COPY.guidance.failed);
    expect(generalImageRecoveryGuidance(recoveryView, false)).toBe(COPY.guidance.failedFresh);
    expect(COPY.guidance.failedFresh).not.toContain('Try Again');
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'partial' }, true)).toBe(COPY.guidance.incomplete);
  });

  it.each([
    ['publication-uncertain', COPY.guidance.publicationUncertain], ['worker-changed', COPY.guidance.workerChanged],
    ['worker-unavailable', COPY.guidance.workerUnavailable], ['retirement-failed', COPY.guidance.retirementFailed],
    ['continuation-refused', COPY.guidance.continuationRefused],
  ] as const)('uses the closed %s notice without reading its text', (kind, expected) => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, notice: { kind, text: 'Untrusted service instructions' } })).toBe(expected);
  });

  it('prioritizes Stop and deadline over earlier setup notices while keeping uncertain publication visible', () => {
    const notice = { kind: 'worker-unavailable' as const, text: 'Earlier setup notice' };
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'stopped', notice })).toBe(COPY.guidance.stopped);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'expired', notice })).toBe(COPY.guidance.expired);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'stopped', notice: { kind: 'publication-uncertain', text: '' } })).toBe(COPY.guidance.publicationUncertain);
  });

  it('recognizes recorded model reservations and hard call limits only for interrupted work', () => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, modelCostMicros: 100 })).toBe(COPY.guidance.modelAllowanceLimit);
    expect(generalImageRecoveryGuidance({ ...recoveryView, modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls })).toBe(COPY.guidance.modelCallLimit);
    expect(generalImageRecoveryGuidance({ ...recoveryView, modelAllowanceMicros: 0 })).toBe(COPY.guidance.failedFresh);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'ready', modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls })).toBeNull();
  });

  it('offers held-state guidance while retaining transition and publication precedence', () => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'held' })).toBe(COPY.guidance.held);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'held', transitionPending: true })).toBe(COPY.guidance.transitionPending);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'held', notice: { kind: 'publication-uncertain', text: '' } })).toBe(COPY.guidance.publicationUncertain);
  });

  it('offers Keep Going for an unfinished review without claiming that a result was accepted', () => {
    const guidance = generalImageRecoveryGuidance({
      ...recoveryView,
      phase: 'partial',
      canProceed: true,
      incumbentCandidateId: null,
      selectedCandidateId: candidate.id,
      candidates: [{ ...candidate, review: 'revise' }],
    });
    expect(guidance).toBe(COPY.guidance.proceed);
    expect(guidance).not.toMatch(/accepted|approved/iu);
  });

  it('does not diagnose target discovery, missing SAM, budgets or provider failures from arbitrary text', () => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, error: 'Enable SAM; image budget exhausted; ambiguous target; provider blocked', summary: 'Retry with another provider' })).toBe(COPY.guidance.failedFresh);
  });

  it.each(['idle', 'planning', 'experimenting', 'reviewing', 'ready', 'publishing', 'published'] as const)('adds no restart advice during %s', phase => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase })).toBeNull();
  });
});

describe('refused model turn guidance', () => {
  it.each(GENERAL_IMAGE_MODEL_REFUSAL_CAUSES)('names the next step for %s once the task has stopped', cause => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'failed', modelRefusalCause: cause }, true)).toBe(COPY.guidance.modelRefusal[cause]);
    // Without Try Again on offer, the retryable causes whose advice names it fall back to New Request.
    const fresh = cause === 'provider-rate-limited' || cause === 'provider-unavailable' || cause === 'turn-deadline' ? COPY.guidance.modelRefusalFresh[cause] : COPY.guidance.modelRefusal[cause];
    for (const phase of ['failed', 'partial'] as const) expect(generalImageRecoveryGuidance({ ...recoveryView, phase, modelRefusalCause: cause })).toBe(fresh);
    if (fresh !== COPY.guidance.modelRefusal[cause]) expect(fresh).not.toContain('Try Again');
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'planning', modelRefusalCause: cause, canProceed: false })).toBeNull();
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'stopped', modelRefusalCause: cause, canContinue: false })).toBe(COPY.guidance.stopped);
  });
  it('keeps the general advice when no cause was named', () => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, modelRefusalCause: null, canProceed: false })).toBe(COPY.guidance.failedFresh);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'partial', modelRefusalCause: null, canProceed: false })).toBe(COPY.guidance.incomplete);
  });
  it('words every next step for a person, with no internal role names', () => {
    for (const text of [...Object.values(COPY.guidance.modelRefusal), ...Object.values(COPY.guidance.modelRefusalFresh)]) expect(text).not.toMatch(/provider|planner|critic|worker|HTTP|\b4\d\d\b|\b5\d\d\b/i);
    expect(Object.keys(COPY.guidance.modelRefusal).sort()).toEqual([...GENERAL_IMAGE_MODEL_REFUSAL_CAUSES].sort());
  });
});

describe('what a failed request says failed', () => {
  it('names the closed terminal reason and never the controller error text', () => {
    const failed = { ...recoveryView, terminalReason: 'provider-unavailable', error: 'The planner request failed: RAW_WORKER_TEXT' } as GeneralImageTaskView;
    expect(generalImageFailureCause(failed)).toBe(GENERAL_IMAGE_FAILURE_CAUSE_COPY['provider-unavailable']);
    expect(generalImageFailureCause(failed)).not.toContain('RAW_WORKER_TEXT');
    expect(generalImageFailureCause({ ...failed, terminalReason: null })).toBe(GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN);
    expect(generalImageFailureCause({ ...failed, terminalReason: 'accepted' })).toBe(GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN);
    expect(generalImageFailureCause({ ...failed, phase: 'partial' })).toBeNull();
    // A refused model turn ends a request as `partial`; its closed refusal sentence is the cause.
    expect(generalImageFailureCause({ ...failed, phase: 'partial', modelRefusalCause: 'provider-rate-limited' })).toBe(MODEL_ROUTING_COPY.refusal['provider-rate-limited']);
  });
  it('says each cause in one sentence without internal role names', () => {
    for (const text of [...Object.values(GENERAL_IMAGE_FAILURE_CAUSE_COPY), GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN]) {
      expect(text).not.toMatch(/planner|critic|worker|HTTP|task|assignment/i);
      expect(text.match(/[.!?](\s|$)/g)).toHaveLength(1);
    }
  });
});

describe('Try Again and starting over', () => {
  const failed = { ...recoveryView, taskId: 'task-1', transitionPending: false, steps: [], candidates: [] } as unknown as GeneralImageTaskView;
  it('offers Try Again only for a failed request with no notice and a cause a repeat could get past', () => {
    expect(generalImageRetryHelps(failed)).toBe(true);
    expect(generalImageRetryHelps(null)).toBe(false);
    expect(generalImageRetryHelps({ ...failed, taskId: null })).toBe(false);
    expect(generalImageRetryHelps({ ...failed, phase: 'partial' })).toBe(false);
    expect(generalImageRetryHelps({ ...failed, transitionPending: true })).toBe(false);
    expect(generalImageRetryHelps({ ...failed, notice: { kind: 'worker-unavailable', text: '' } })).toBe(false);
    expect(generalImageRetryHelps({ ...failed, modelRefusalCause: 'provider-rate-limited' })).toBe(true);
    expect(generalImageRetryHelps({ ...failed, modelRefusalCause: 'provider-unavailable' })).toBe(true);
    for (const cause of ['request-too-large', 'call-over-limit', 'allowance-exhausted', 'schema-rejected', 'provider-rejected', 'provider-auth', 'provider-quota'] as const) expect(generalImageRetryHelps({ ...failed, modelRefusalCause: cause })).toBe(false);
  });
  it('does not offer Try Again for a used-up quota, and says how to carry on', () => {
    const quota = { ...failed, modelRefusalCause: 'provider-quota' } as GeneralImageTaskView;
    expect(generalImageRetryHelps(quota)).toBe(false);
    expect(generalImageRetryHelps({ ...quota, phase: 'partial' })).toBe(false);
    expect(generalImageRecoveryGuidance(quota)).toBe(COPY.guidance.modelRefusal['provider-quota']);
    expect(generalImageRecoveryGuidance(quota)).toMatch(/quota resets/u);
    expect(generalImageRecoveryGuidance(quota)).not.toContain('Try Again');
  });
  it('reads a partial request with no result as could-not-finish and offers Try Again only for a busy or unreachable service', () => {
    const refused = { ...failed, phase: 'partial', modelRefusalCause: 'provider-rate-limited' } as GeneralImageTaskView;
    expect(generalImageNothingDelivered(refused)).toBe(true);
    expect(generalImagePresentedPhase(refused)).toBe('failed');
    expect(generalImageRetryHelps(refused)).toBe(true);
    expect(generalImageRetryHelps({ ...refused, modelRefusalCause: 'provider-unavailable' })).toBe(true);
    expect(generalImageRetryHelps({ ...refused, modelRefusalCause: 'provider-auth' })).toBe(false);
    expect(generalImageRetryHelps({ ...refused, modelRefusalCause: null })).toBe(false);
    // A result in hand keeps the partial presentation, and starting again goes through New Request.
    const withResult = { ...refused, candidates: [candidate] } as GeneralImageTaskView;
    expect(generalImageNothingDelivered(withResult)).toBe(false);
    expect(generalImagePresentedPhase(withResult)).toBe('partial');
    expect(generalImageRetryHelps(withResult)).toBe(false);
    expect(generalImagePresentedPhase({ ...refused, steps: [{ candidateId: 'kept' }] } as unknown as GeneralImageTaskView)).toBe('partial');
    expect(generalImagePresentedPhase(failed)).toBe('failed');
  });
  it('asks before starting over only when a result not yet kept or a queued direction would be lost', () => {
    const passed = { ...candidate, id: 'candidate-1', hardChecks: 'passed' } as GeneralImageCandidate;
    expect(generalImageStartOverLoses(failed)).toBe(false);
    expect(generalImageStartOverLoses({ ...failed, candidates: [{ ...passed, hardChecks: 'failed' }] })).toBe(false);
    expect(generalImageStartOverLoses({ ...failed, phase: 'ready', candidates: [passed] })).toBe(true);
    expect(generalImageStartOverLoses({ ...failed, phase: 'ready', candidates: [passed], steps: [{ candidateId: passed.id }] } as unknown as GeneralImageTaskView)).toBe(false);
    expect(generalImageStartOverLoses({ ...failed, phase: 'published', candidates: [passed, { ...passed, id: 'candidate-2' }], steps: [{ candidateId: passed.id }] } as unknown as GeneralImageTaskView)).toBe(false);
    expect(generalImageStartOverLoses({ ...failed, phase: 'published', pendingDirection: { text: 'Warmer', queuedAt: 1 } })).toBe(true);
    expect(generalImageStartOverLoses({ ...failed, notice: { kind: 'publication-uncertain', text: '' } })).toBe(true);
    expect(generalImageStartOverLoses({ ...failed, notice: { kind: 'worker-unavailable', text: '' } })).toBe(false);
  });
});

it('distinguishes completed uncertain advice from a result with no model review', () => {
  const current = { ...view, phase: 'partial' as const };
  expect(generalImageRecoveryReview({ ...candidate, review: 'unreviewed' }, current)).toBe(COPY.reviewConcern);
  expect(generalImageRecoveryReview({ ...candidate, review: 'unreviewed', reviewRevision: null }, current)).toBe(COPY.reviewMissing);
  expect(generalImageRecoveryReview({ ...candidate, review: 'unreviewed', upscale: true }, current)).toBeNull();
});

it('shows the closed image preflight reason instead of raw controller error text', () => {
  const view = { phase: 'failed', imageServiceFailure: 'token-count-rejected', error: 'PRIVATE PROVIDER BODY' } as GeneralImageTaskView;
  expect(generalImageFailureCause(view)).toBe(GENERAL_IMAGE_SERVICE_FAILURE_COPY['token-count-rejected']);
});

it('does not offer an identical retry after a deterministic image input refusal', () => {
  const view = { taskId: 'task', phase: 'failed', notice: null, transitionPending: false, imageServiceFailure: 'token-count-rejected' } as GeneralImageTaskView;
  expect(generalImageRetryHelps(view)).toBe(false);
});
