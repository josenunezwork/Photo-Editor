import { describe, expect, it } from 'vitest';
import { createCreativeRetainedDirectionsV1, reduceCreativeRetainedDirectionsV1 } from './creativeRetainedDirections';

describe('creative retained directions', () => {
  it('retains three alternatives beside the frozen reference without hidden eviction', () => {
    let state = createCreativeRetainedDirectionsV1('reference')!;
    for (let i = 1; i <= 3; i++) state = reduceCreativeRetainedDirectionsV1(state, { type: 'retain', direction: { candidateId: `candidate-${i}`, referenceCandidateId: 'reference', parentCandidateId: 'reference', directionId: 'warm-color', sequence: i } });
    expect(state.items).toHaveLength(3);
    const full = state;
    expect(reduceCreativeRetainedDirectionsV1(state, { type: 'retain', direction: { candidateId: 'candidate-4', referenceCandidateId: 'reference', parentCandidateId: 'reference', directionId: 'soft-detail', sequence: 4 } })).toBe(full);
    state = reduceCreativeRetainedDirectionsV1(state, { type: 'select', candidateId: 'candidate-2' });
    expect(state.referenceCandidateId).toBe('reference'); expect(state.selectedCandidateId).toBe('candidate-2');
    state = reduceCreativeRetainedDirectionsV1(state, { type: 'remove', candidateId: 'candidate-2' });
    expect(state.items).toHaveLength(2); expect(state.selectedCandidateId).toBeNull();
  });
  it('refuses unrelated lineage and stale selection without rewriting an existing candidate', () => {
    const state = createCreativeRetainedDirectionsV1('reference')!;
    expect(reduceCreativeRetainedDirectionsV1(state, { type: 'retain', direction: { candidateId: 'candidate', referenceCandidateId: 'other', parentCandidateId: 'other', directionId: 'warm-color', sequence: 1 } })).toBe(state);
    expect(reduceCreativeRetainedDirectionsV1(state, { type: 'select', candidateId: 'unknown' })).toBe(state);
  });
});
