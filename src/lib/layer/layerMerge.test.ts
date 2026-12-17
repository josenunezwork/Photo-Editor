import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createLayerStyle } from '@/model/Layer';
import { makeAdjustmentLayer, makeGroupLayer, makeRasterLayer } from '@/test/factories';

import { layerMergeDownActionMeta, layerMergeDownSummary } from './layerMerge';

describe('layerMergeDownActionMeta', () => {
  it('explains when a layer can or cannot merge down from contextual UI', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const group = makeGroupLayer({ id: 'group', name: 'Group' });
    const child = makeRasterLayer({ id: 'child', name: 'Child', parentId: group.id });
    const upper = makeRasterLayer({ id: 'upper', name: 'Upper' });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, group, child, upper] });

    expect(layerMergeDownActionMeta(null, upper)).toEqual({
      disabled: true,
      disabledReason: 'Open or create a document first',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(null, null)).toEqual({
      disabled: true,
      disabledReason: 'Open or create a document first',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, null)).toEqual({
      disabled: true,
      disabledReason: 'Select a layer first',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, makeRasterLayer({ id: 'missing', name: 'Missing' }))).toEqual({
      disabled: true,
      disabledReason: 'Layer is not in the current document',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, base)).toEqual({
      disabled: true,
      disabledReason: 'No same-level layer below',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, group)).toEqual({
      disabled: true,
      disabledReason: 'Group layers cannot merge down directly',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, child)).toEqual({
      disabled: true,
      disabledReason: 'No same-level layer below',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, upper)).toEqual({
      disabled: true,
      disabledReason: 'Layer below is a group',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(createDocument({ name: 'Pair', width: 10, height: 10, layers: [base, upper] }), upper)).toEqual({
      disabled: false,
      label: 'Merge Down',
    });
  });
});

describe('layerMergeDownSummary', () => {
  it('returns null without a valid mergeable active/lower layer pair', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const group = makeGroupLayer({ id: 'group', name: 'Group' });
    const child = makeRasterLayer({ id: 'child', name: 'Child', parentId: group.id });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, group, child] });

    expect(layerMergeDownSummary(null, base.id)).toBeNull();
    expect(layerMergeDownSummary(doc, null)).toBeNull();
    expect(layerMergeDownSummary(doc, 'missing')).toBeNull();
    expect(layerMergeDownSummary(doc, base.id)).toBeNull();
    expect(layerMergeDownSummary(doc, group.id)).toBeNull();
    expect(layerMergeDownSummary(doc, child.id)).toBeNull();
  });

  it('describes the active and lower layer names for a basic merge', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Retouch Base' });
    const dodge = makeRasterLayer({ id: 'dodge', name: 'Dodge' });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, dodge], activeLayerId: dodge.id });

    expect(layerMergeDownSummary(doc, dodge.id)).toEqual({
      activeLayerId: dodge.id,
      activeLayerName: dodge.name,
      body: 'Merge “Dodge” down into “Retouch Base”? The current visible composite of the two layers will be rasterized into “Retouch Base merged”. This can be undone from History.',
      confirmLabel: 'Merge Down',
      effectCount: 0,
      hiddenSourceCount: 0,
      lowerLayerId: base.id,
      lowerLayerName: base.name,
      maskCount: 0,
      mergedLayerName: 'Retouch Base merged',
      styleCount: 0,
      title: 'Merge Down',
      visibleSourceCount: 2,
    });
  });

  it('counts only visible source masks, effects, and styles while warning about hidden sources', () => {
    const effect = {
      id: 'effect-1',
      type: 'levels',
      params: {},
      enabled: true,
    } satisfies AdjustmentNode;
    const hiddenLower = makeRasterLayer({
      id: 'hidden',
      name: 'Hidden Notes',
      visible: false,
      hasMask: true,
    });
    const adjustment = {
      ...makeAdjustmentLayer({ id: 'adjustment', name: 'Color Grade', effects: [effect] }),
      styles: [createLayerStyle('outer-glow')],
    };
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [hiddenLower, adjustment], activeLayerId: adjustment.id });

    expect(layerMergeDownSummary(doc, adjustment.id)).toEqual({
      activeLayerId: adjustment.id,
      activeLayerName: adjustment.name,
      body: 'Merge “Color Grade” down into “Hidden Notes”? The current visible composite of the two layers will be rasterized into “Hidden Notes merged”. This bakes 1 live effect and 1 layer style into pixels. 1 hidden source layer will be discarded without contributing visible pixels. This can be undone from History.',
      confirmLabel: 'Merge Down',
      effectCount: 1,
      hiddenSourceCount: 1,
      lowerLayerId: hiddenLower.id,
      lowerLayerName: hiddenLower.name,
      maskCount: 0,
      mergedLayerName: 'Hidden Notes merged',
      styleCount: 1,
      title: 'Merge Down',
      visibleSourceCount: 1,
    });
  });

  it('does not claim disabled masks, effects, or styles are baked; reports them as discarded', () => {
    const effect = { id: 'effect-off', type: 'levels', params: {}, enabled: false } satisfies AdjustmentNode;
    const lower = makeRasterLayer({ id: 'lower', name: 'Lower' });
    const upper = {
      ...makeAdjustmentLayer({ id: 'upper', name: 'Upper', effects: [effect] }),
      hasMask: true,
      maskEnabled: false,
    };
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [lower, upper], activeLayerId: upper.id });
    const summary = layerMergeDownSummary(doc, upper.id);

    expect(summary?.maskCount).toBe(0);
    expect(summary?.effectCount).toBe(0);
    expect(summary?.body).not.toContain('bakes');
    expect(summary?.body).toContain('1 disabled mask and 1 disabled live effect will be discarded');
  });
});
