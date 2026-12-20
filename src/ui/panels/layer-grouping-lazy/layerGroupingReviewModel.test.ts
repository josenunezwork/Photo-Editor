import { expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { planLayerGrouping, projectLayerGrouping } from '@/lib/layer/layerGrouping';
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

function stack(layers: ReturnType<typeof createRasterLayer>[], activeLayerId: string) {
  return createDocument({ name: 'Stack', width: 40, height: 30, layers, activeLayerId });
}

function layer(id: string, parentId: string | null = null) {
  return createRasterLayer({ id, name: id, width: 40, height: 30, parentId });
}

function folder(id: string, parentId: string | null = null) {
  return createGroupLayer({ id, name: id, width: 40, height: 30, parentId });
}

const newGroup = folder('g');

it('groups non-adjacent layers where the topmost one was, so nothing drops behind an unselected layer', () => {
  const before = stack([layer('bg'), layer('subject'), layer('overlay'), layer('logo')], 'logo');
  const plan = planLayerGrouping(before, ['subject', 'logo'])!;
  const after = projectLayerGrouping(before, plan, newGroup);
  expect(after.layers.map((entry) => [entry.id, entry.parentId])).toEqual([
    ['bg', null], ['overlay', null], ['g', null], ['subject', 'g'], ['logo', 'g'],
  ]);
  const review = buildGroupingReview(before, ['subject', 'logo']);
  expect([review.above, review.below, review.position, review.siblings]).toEqual([null, 'overlay', 1, 3]);
});

it('keeps a group made from a nested layer inside its parent group', () => {
  const before = stack([layer('outside'), folder('a'), layer('child', 'a')], 'child');
  const after = projectLayerGrouping(before, planLayerGrouping(before, ['outside', 'child'])!, { ...newGroup, parentId: 'a' });
  expect(after.layers.map((entry) => [entry.id, entry.parentId])).toEqual([
    ['a', null], ['g', 'a'], ['outside', 'g'], ['child', 'g'],
  ]);
});

it('groups adjacent layers in place and carries their subtrees along in order', () => {
  const before = stack([layer('bg'), folder('a'), layer('a1', 'a'), layer('b'), layer('top')], 'b');
  const after = projectLayerGrouping(before, planLayerGrouping(before, ['a', 'b'])!, newGroup);
  expect(after.layers.map((entry) => [entry.id, entry.parentId])).toEqual([
    ['bg', null], ['g', null], ['a', 'g'], ['a1', 'a'], ['b', 'g'], ['top', null],
  ]);
});
