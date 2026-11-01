import { describe, expect, it } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { currentGeneralImageWorkingResult, isCurrentGeneralImageReview } from './generalImageRecovery';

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
