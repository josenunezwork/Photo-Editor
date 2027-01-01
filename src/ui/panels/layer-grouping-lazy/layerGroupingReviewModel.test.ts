import { describe, expect, it } from 'vitest';

import { planLayerGrouping, projectLayerGrouping } from '@/lib/layer/layerGrouping';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import { buildGroupingReview, groupingSuccessorMatches } from './layerGroupingReviewModel';

const size = { height: 4, width: 4 };
const layer = (id: string, clipToBelow = false) => createRasterLayer({ ...size, clipToBelow, id, name: id });
const document = createDocument({ ...size, activeLayerId: 'c', layers: [layer('base'), layer('a', true), layer('b', true), layer('c')], name: 'Clipped' });

function grouped(chosen: readonly string[]): Document {
  const before = { ...document, activeLayerId: chosen.at(-1)! };
  return projectLayerGrouping(before, planLayerGrouping(before, chosen)!, createGroupLayer({ ...size, id: 'group', name: 'Group' }));
}

describe('grouping layers that share a clipping base', () => {
  it('takes the clipped group as the one that was asked for, and no group with another clip', () => {
    const before = { ...document, activeLayerId: 'b' }, after = grouped(['a', 'b']);
    expect(after.layers.find(({ id }) => id === 'group')?.clipToBelow).toBe(true);
    expect(groupingSuccessorMatches(before, after, ['a', 'b'], 'Group')).toBe(true);
    const unclipped = { ...after, layers: after.layers.map((entry) => (entry.id === 'group' ? { ...entry, clipToBelow: false } : entry)) };
    expect(groupingSuccessorMatches(before, unclipped, ['a', 'b'], 'Group')).toBe(false);
  });

  it('says nothing changes for them, and names a layer that does lose its base', () => {
    expect(buildGroupingReview({ ...document, activeLayerId: 'b' }, ['a', 'b'])).toMatchObject({ consequences: [], reason: null });
    expect(buildGroupingReview(document, ['b', 'c']).consequences.map(({ id }) => id)).toEqual(['b']);
  });
});
