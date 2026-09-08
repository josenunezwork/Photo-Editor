import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentPublicationPhaseV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { withdrawAssignmentPublicationReviewV1 } from './assignmentLifecycle';

describe('withdrawAssignmentPublicationReviewV1', () => {
  it.each([
    ['none', 'none'],
    ['preparing-review', 'none'],
    ['committing', 'committing'],
    ['committed', 'committed'],
    ['refused', 'refused'],
    ['uncertain', 'uncertain'],
  ] as const)('clears a review from %s without changing %s publication truth', (publication, expected) => {
    expect(withdrawAssignmentPublicationReviewV1(publication as CreativeAssignmentPublicationPhaseV1)).toEqual({
      publication: expected,
      publicationReview: null,
    });
  });
});
