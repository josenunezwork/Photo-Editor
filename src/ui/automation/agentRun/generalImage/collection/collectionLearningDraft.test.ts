import { describe, expect, it } from 'vitest';
import { collectionLearningCriteria, collectionLearningChoices } from './collectionLearningDraft';
describe('collection learning intake bounds', () => {
  it('uses the explicit goal as the default criterion without silently truncating it', () => {
    expect(collectionLearningCriteria('Warm the photo', '')).toEqual(['Warm the photo']);
    expect(collectionLearningCriteria('x'.repeat(301), '')).toBeNull();
    expect(collectionLearningCriteria('Goal', Array.from({ length: 7 }, () => 'criterion').join('\n'))).toBeNull();
  });
  it('offers only distinct eligible source entries, preserving explicit selection', () => {
    const ready = { memberId: 'ready', status: 'ready' } as never;
    expect(collectionLearningChoices([ready, { memberId: 'duplicate', status: 'duplicate' } as never, { memberId: 'failed', status: 'failed' } as never])).toEqual([ready]);
  });
});
