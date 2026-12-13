import { expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { buildGroupingReview } from './layerGroupingReviewModel';

/** A product shot: backdrop, a Product group holding a shadow, the bottle and a tone fix clipped to the bottle. */
function productShot() {
  const size = { width: 40, height: 30 };
  const layers = [
    createRasterLayer({ id: 'bg', name: 'Backdrop photo', ...size }),
    createGroupLayer({ id: 'product', name: 'Product', ...size }),
    createRasterLayer({ id: 'shadow', name: 'Shadow', parentId: 'product', ...size }),
    createRasterLayer({ id: 'bottle', name: 'Bottle', parentId: 'product', ...size }),
    createAdjustmentLayer({ id: 'tone', name: 'Tone', parentId: 'product', clipToBelow: true, effects: [], ...size }),
    createRasterLayer({ id: 'label', name: 'Label', parentId: 'product', ...size }),
  ];
  return createDocument({ name: 'Bottle shot', ...size, layers, activeLayerId: 'bottle' });
}

function occurrences(text: string, part: string): number {
  return text.split(part).length - 1;
}

it('names each fact about a changed layer once', () => {
  const review = buildGroupingReview(productShot(), ['bottle']);
  expect(review.reason).toBeNull();
  expect(review.roots.map((row) => row.id)).toEqual(['bottle']);
  expect(review.consequences.map((row) => row.id)).toEqual(['tone']);
  const [tone] = review.consequences;
  // The tone fix is clipped to the bottle and limited to that clip: one fact, not "base · base".
  expect(occurrences(tone!.before, 'Bottle')).toBe(1);
  expect(occurrences(tone!.after, 'New group')).toBe(1);
  expect(tone!.before).not.toBe(tone!.after);
});

it('lists every selected layer once, even when the selection repeats or nests', () => {
  const review = buildGroupingReview(productShot(), ['shadow', 'bottle', 'shadow', 'product']);
  const ids = review.roots.map((row) => row.id);
  expect(new Set(ids).size).toBe(ids.length);
});
