import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { buildLayerPhotographicMergeReview } from './layerPhotographicMergeReviewModel';
import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY as COPY } from './layerPhotographicMergeReviewCopy';

function source() {
  return createDocument({ name: 'Complete selection', width: 4, height: 3, layers: [
    createRasterLayer({ id: 'bottom', name: 'Bottom', width: 4, height: 3, parentId: 'group' }),
    createRasterLayer({ id: 'top', name: 'Top', width: 4, height: 3, parentId: 'group', locked: true, hasMask: true, maskEnabled: false, clipToBelow: true }),
    createGroupLayer({ id: 'group', name: 'Hidden collapsed group', width: 4, height: 3, collapsed: true, visible: false }),
  ] });
}

describe('photographic merge complete selection review', () => {
  it('retains filtered and collapsed members and discloses isolated input semantics without changing the selection', () => {
    const document = source();
    const layers = [...document.layers];
    const ids = ['bottom', 'top'];
    const review = buildLayerPhotographicMergeReview(document, ids, new Set(['bottom']));
    expect(review.reason).toBeNull();
    expect(review.members.map(member => member.id)).toEqual(ids);
    expect(review.members[0]).toMatchObject({ inputIndex: 1, filtered: false, collapsed: true, ancestorHidden: true, block: null });
    expect(review.members[1]).toMatchObject({ inputIndex: 2, filtered: true, collapsed: true, ancestorHidden: true,
      locked: true, mask: true, maskEnabled: false, clipped: true, block: null });
    expect(review.proposals['exposure-fusion']).toMatchObject({ above: review.members[1]?.path });
    expect(review.proposals['focus-stack']?.parent).not.toBe(COPY.root);
    expect(document.layers).toEqual(layers);
    document.layers.forEach((layer, index) => expect(layer).toBe(layers[index]));
    expect(ids).toEqual(['bottom', 'top']);
  });

  it('keeps a hidden input in the inventory and blocks the whole review', () => {
    const document = source();
    document.layers[1] = { ...document.layers[1]!, visible: false };
    const review = buildLayerPhotographicMergeReview(document, ['bottom', 'top'], new Set());
    expect(review.members).toHaveLength(2);
    expect(review.members[1]).toMatchObject({ id: 'top', block: COPY.hidden, inputIndex: null });
    expect(review.reason).toBe(COPY.blocked);
  });

  it('does not quietly remove an explicitly selected group from two eligible inputs', () => {
    const review = buildLayerPhotographicMergeReview(source(), ['bottom', 'top', 'group'], new Set());
    expect(review.members.map(member => member.id)).toEqual(['bottom', 'top', 'group']);
    expect(review.members[2]?.block).toBe(COPY.unsupported);
    expect(review.reason).toBe(COPY.blocked);
  });

  it.each([['bottom', 'bottom'], ['bottom', 'missing']])('refuses invalid explicit membership %j', (...ids) => {
    const review = buildLayerPhotographicMergeReview(source(), ids, new Set());
    expect(review.reason).not.toBeNull();
    expect(review.members.map(member => member.id)).toEqual(ids);
  });

  it('rejects cyclic ancestry while retaining the complete detached inventory', () => {
    const document = source();
    document.layers[2] = { ...document.layers[2]!, parentId: 'group' };
    const review = buildLayerPhotographicMergeReview(document, ['bottom', 'top'], new Set());
    expect(review.reason).toBe(COPY.invalid);
    expect(review.members).toHaveLength(2);
  });

  it('discloses both byte budgets and refuses an oversized working set', () => {
    const document = { ...source(), width: 6000, height: 6000 };
    const review = buildLayerPhotographicMergeReview(document, ['bottom', 'top'], new Set());
    expect(review.inputBytes).toBeLessThan(review.inputLimit);
    expect(review.workingBytes).toBeGreaterThan(review.workingLimit);
    expect(review.reason).toBe(COPY.memoryLimit);
  });
});
