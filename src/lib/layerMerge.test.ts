import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer } from '@/model/Layer';

import { layerMergeDownActionMeta, layerMergeDownSummary } from './layerMerge';

describe('layerMergeDownActionMeta', () => {
  it('explains when a layer can or cannot merge down from contextual UI', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const upper = createRasterLayer({ id: 'upper', name: 'Upper', width: 10, height: 10 });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, group, child, upper] });

    expect(layerMergeDownActionMeta(null, upper)).toEqual({
      disabled: true,
      disabledReason: 'Open a document and select a layer first',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, createRasterLayer({ id: 'missing', name: 'Missing', width: 10, height: 10 }))).toEqual({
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
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, group, child] });

    expect(layerMergeDownSummary(null, base.id)).toBeNull();
    expect(layerMergeDownSummary(doc, null)).toBeNull();
    expect(layerMergeDownSummary(doc, 'missing')).toBeNull();
    expect(layerMergeDownSummary(doc, base.id)).toBeNull();
    expect(layerMergeDownSummary(doc, group.id)).toBeNull();
    expect(layerMergeDownSummary(doc, child.id)).toBeNull();
  });

  it('describes the active and lower layer names for a basic merge', () => {
    const base = createRasterLayer({ id: 'base', name: 'Retouch Base', width: 10, height: 10 });
    const dodge = createRasterLayer({ id: 'dodge', name: 'Dodge', width: 10, height: 10 });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, dodge], activeLayerId: dodge.id });

    expect(layerMergeDownSummary(doc, dodge.id)).toEqual({
      activeLayerId: dodge.id,
      activeLayerName: dodge.name,
      body: 'Merge "Dodge" down into "Retouch Base"? The current visible composite of the two layers will be rasterized into "Retouch Base merged". This can be undone from History.',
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
    const hiddenLower = createRasterLayer({
      id: 'hidden',
      name: 'Hidden Notes',
      width: 10,
      height: 10,
      visible: false,
      hasMask: true,
    });
    const adjustment = {
      ...createAdjustmentLayer({ id: 'adjustment', name: 'Color Grade', width: 10, height: 10, effects: [effect] }),
      styles: [createLayerStyle('outer-glow')],
    };
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [hiddenLower, adjustment], activeLayerId: adjustment.id });

    expect(layerMergeDownSummary(doc, adjustment.id)).toEqual({
      activeLayerId: adjustment.id,
      activeLayerName: adjustment.name,
      body: 'Merge "Color Grade" down into "Hidden Notes"? The current visible composite of the two layers will be rasterized into "Hidden Notes merged". This bakes 1 live effect and 1 layer style into pixels. 1 hidden source layer will be discarded without contributing visible pixels. This can be undone from History.',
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
});
