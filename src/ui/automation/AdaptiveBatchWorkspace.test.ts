import { describe, expect, it } from 'vitest';
import { adaptiveOrderedTargetSubset } from './AdaptiveBatchWorkspace';

describe('adaptive ordered target subset', () => {
  it('restores project order after an item is unchecked and rechecked', () => {
    const withoutFirst = adaptiveOrderedTargetSubset(['a', 'b', 'c'], ['a', 'b', 'c'], 'a', false);
    expect(withoutFirst).toEqual(['b', 'c']);
    expect(adaptiveOrderedTargetSubset(['a', 'b', 'c'], withoutFirst, 'a', true)).toEqual(['a', 'b', 'c']);
  });
});
