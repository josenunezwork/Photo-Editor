import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';
import { describe, expect, it } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MODEL_REFUSAL_CAUSES } from '@/lib/automation/generalImage/errors';
import { currentGeneralImageWorkingResult, generalImageRecoveryGuidance, isCurrentGeneralImageReview } from './generalImageRecoveryContext';

// These helpers read only the candidate evidence and current intent fields below.
const candidate = { id: 'incumbent', hardChecks: 'passed', review: 'accepted', reviewRevision: 3 } as GeneralImageCandidate;
const view = { incumbentCandidateId: candidate.id, candidates: [candidate], intentRevision: 3, pendingDirection: null } as unknown as GeneralImageTaskView;

describe('current General Image recovery evidence', () => {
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
    ['failed', COPY.guidance.incomplete], ['partial', COPY.guidance.incomplete],
  ] as const)('uses the host %s phase', (phase, expected) => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase })).toBe(expected);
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
    expect(generalImageRecoveryGuidance({ ...recoveryView, modelAllowanceMicros: 0 })).toBe(COPY.guidance.incomplete);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'ready', modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls })).toBeNull();
  });

  it('offers held-state guidance while retaining transition and publication precedence', () => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'held' })).toBe(COPY.guidance.held);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'held', transitionPending: true })).toBe(COPY.guidance.transitionPending);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'held', notice: { kind: 'publication-uncertain', text: '' } })).toBe(COPY.guidance.publicationUncertain);
  });

  it('does not diagnose target discovery, missing SAM, budgets or provider failures from arbitrary text', () => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, error: 'Enable SAM; image budget exhausted; ambiguous target; provider blocked', summary: 'Retry with another provider' })).toBe(COPY.guidance.incomplete);
  });

  it.each(['idle', 'planning', 'experimenting', 'reviewing', 'ready', 'publishing', 'published'] as const)('adds no restart advice during %s', phase => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase })).toBeNull();
  });
});

describe('refused model turn guidance', () => {
  it.each(GENERAL_IMAGE_MODEL_REFUSAL_CAUSES)('names the next step for %s once the task has stopped', cause => {
    for (const phase of ['failed', 'partial'] as const) expect(generalImageRecoveryGuidance({ ...recoveryView, phase, modelRefusalCause: cause })).toBe(COPY.guidance.modelRefusal[cause]);
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'planning', modelRefusalCause: cause, canProceed: false })).toBeNull();
    expect(generalImageRecoveryGuidance({ ...recoveryView, phase: 'stopped', modelRefusalCause: cause, canContinue: false })).toBe(COPY.guidance.stopped);
  });
  it('keeps the general advice when no cause was named', () => {
    expect(generalImageRecoveryGuidance({ ...recoveryView, modelRefusalCause: null, canProceed: false })).toBe(COPY.guidance.incomplete);
  });
  it('words every next step for a person, with no internal role names', () => {
    for (const text of Object.values(COPY.guidance.modelRefusal)) expect(text).not.toMatch(/provider|planner|critic|worker|HTTP|\b4\d\d\b|\b5\d\d\b/i);
    expect(Object.keys(COPY.guidance.modelRefusal).sort()).toEqual([...GENERAL_IMAGE_MODEL_REFUSAL_CAUSES].sort());
  });
});
