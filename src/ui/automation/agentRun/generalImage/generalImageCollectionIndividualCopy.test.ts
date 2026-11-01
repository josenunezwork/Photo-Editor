import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_COLLECTION_INDIVIDUAL_COPY as COPY, collectionIndividualRequestGoal } from './generalImageCollectionIndividualCopy';

describe('individual collection request drafts', () => {
  it('preserves the exact original goal when criteria are empty', () => {
    expect(collectionIndividualRequestGoal('  Original goal  ', '')).toBe('  Original goal  ');
  });
  it('compiles edited criteria into ordinary request text without recorded outcome context', () => {
    expect(collectionIndividualRequestGoal('Original goal', 'Keep lettering\nKeep wheels')).toBe(`Original goal\n\n${COPY.requestCriteria}\nKeep lettering\nKeep wheels`);
    expect(collectionIndividualRequestGoal('Original goal', 'Keep lettering')).not.toContain(COPY.outcomes.unresolved);
  });
});
